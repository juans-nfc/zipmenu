// Phone verification for uploaders: text a 6-digit code, verify it, then keep a signed cookie for 30 days.
// SMS_PROVIDER picks how codes are sent:
//   log     – print the code in the server log (testing only)
//   textbee – your own Android phone as an SMS gateway (textbee.dev)
//   twilio  – Twilio Verify (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SID)
//   telnyx  – Telnyx Verify (TELNYX_API_KEY, TELNYX_VERIFY_PROFILE_ID)
const crypto = require('crypto');
const { q } = require('./db');

const PROVIDER = (process.env.SMS_PROVIDER || 'log').toLowerCase();
const SECRET = process.env.SESSION_SECRET || (() => {
  console.warn('SESSION_SECRET is not set: verified-phone cookies will reset on every restart. Add one to .env.');
  return crypto.randomBytes(32).toString('hex');
})();
const COOKIE = 'zm_phone';
const COOKIE_DAYS = 30;
const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const CODES_PER_PHONE_HOUR = 3;
const CODES_PER_IP_HOUR = 6;
const UPLOADS_PER_PHONE_DAY = +process.env.UPLOADS_PER_PHONE_DAY || 15;

if (PROVIDER === 'log') console.warn('SMS_PROVIDER=log: verification codes are printed in the server log, not texted.');

class VerifyError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

// US numbers only for now: (509) 555-0142, 509-555-0142, +1 509 555 0142 → +15095550142
function normalize(input) {
  let d = String(input || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  if (d.length !== 10 || /^[01]/.test(d) || /^\d{3}[01]/.test(d)) return null;
  return '+1' + d;
}
const mask = e164 => `(•••) •••-${e164.slice(-4)}`;
const hash = s => crypto.createHmac('sha256', SECRET).update(s).digest('hex');

// ---------- providers ----------
async function post(url, { headers = {}, json, form, auth }) {
  const h = { ...headers };
  let body;
  if (json) { h['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) { h['Content-Type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form); }
  if (auth) h.Authorization = 'Basic ' + Buffer.from(auth).toString('base64');
  const res = await fetch(url, { method: 'POST', headers: h, body, signal: AbortSignal.timeout(15000) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${PROVIDER} HTTP ${res.status}: ${JSON.stringify(out).slice(0, 300)}`);
  return out;
}

const message = code => `Your ZipMenu code is ${code}. It expires in ${CODE_MINUTES} minutes. Don't share it.`;

const providers = {
  // We make and check the code ourselves
  log: {
    async send(phone, code, channel = 'sms') { console.log(`[verify] ${channel} code for ${mask(phone)}: ${code}`); }
  },
  textbee: {
    async send(phone, code, channel = 'sms') {
      if (channel === 'call') throw new Error('textbee can only send texts, not calls');
      await post(`https://api.textbee.dev/api/v1/gateway/devices/${process.env.TEXTBEE_DEVICE_ID}/send-sms`, {
        headers: { 'x-api-key': process.env.TEXTBEE_API_KEY }, json: { recipients: [phone], message: message(code) }
      });
    }
  },
  // The provider makes and checks the code
  twilio: {
    hosted: true,
    async start(phone, channel = 'sms') {
      await post(`https://verify.twilio.com/v2/Services/${process.env.TWILIO_VERIFY_SID}/Verifications`, {
        auth: `${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`, form: { To: phone, Channel: channel === 'call' ? 'call' : 'sms' }
      });
    },
    async check(phone, code) {
      const out = await post(`https://verify.twilio.com/v2/Services/${process.env.TWILIO_VERIFY_SID}/VerificationCheck`, {
        auth: `${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`, form: { To: phone, Code: code }
      }).catch(() => ({}));
      return out.status === 'approved';
    }
  },
  telnyx: {
    hosted: true,
    async start(phone, channel = 'sms') {
      await post(`https://api.telnyx.com/v2/verifications/${channel === 'call' ? 'call' : 'sms'}`, {
        headers: { Authorization: `Bearer ${process.env.TELNYX_API_KEY}` },
        json: { phone_number: phone, verify_profile_id: process.env.TELNYX_VERIFY_PROFILE_ID }
      });
    },
    async check(phone, code) {
      const out = await post(`https://api.telnyx.com/v2/verifications/by_phone_number/${encodeURIComponent(phone)}/actions/verify`, {
        headers: { Authorization: `Bearer ${process.env.TELNYX_API_KEY}` },
        json: { code, verify_profile_id: process.env.TELNYX_VERIFY_PROFILE_ID }
      }).catch(() => ({}));
      return out?.data?.response_code === 'accepted';
    }
  }
};
const provider = providers[PROVIDER] || providers.log;

// ---------- flow ----------
async function startVerification(input, ip) {
  const phone = normalize(input);
  if (!phone) throw new VerifyError(400, 'Enter a 10-digit US mobile number.');
  const p = (await q('SELECT * FROM phones WHERE e164 = $1', [phone])).rows[0];
  if (p?.blocked) throw new VerifyError(403, 'This number can’t add menus.');

  const recent = (await q(`SELECT
      count(*) FILTER (WHERE phone = $1) AS by_phone,
      count(*) FILTER (WHERE ip = $2) AS by_ip
    FROM phone_codes WHERE created_at > now() - interval '1 hour'`, [phone, ip])).rows[0];
  if (+recent.by_phone >= CODES_PER_PHONE_HOUR) throw new VerifyError(429, 'Too many codes for this number. Try again in an hour.');
  if (+recent.by_ip >= CODES_PER_IP_HOUR) throw new VerifyError(429, 'Too many codes from this connection. Try again in an hour.');

  let codeHash = null;
  try {
    if (provider.hosted) await provider.start(phone);
    else {
      const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
      codeHash = hash(phone + ':' + code);
      await provider.send(phone, code);
    }
  } catch (e) {
    console.error('SMS send failed:', e.message);
    throw new VerifyError(502, 'We couldn’t send a text right now. Please try again shortly.');
  }
  await q(`INSERT INTO phone_codes (phone, code_hash, ip, expires_at) VALUES ($1, $2, $3, now() + interval '${CODE_MINUTES} minutes')`, [phone, codeHash, ip]);
  return { phone: mask(phone) };
}

async function checkVerification(input, code) {
  const phone = normalize(input);
  code = String(code || '').replace(/\D/g, '');
  if (!phone || code.length < 4) throw new VerifyError(400, 'Enter the code from the text.');
  const row = (await q(`SELECT * FROM phone_codes WHERE phone = $1 AND purpose = 'login' AND used_at IS NULL AND expires_at > now()
                        ORDER BY created_at DESC LIMIT 1`, [phone])).rows[0];
  if (!row) throw new VerifyError(400, 'That code expired. Send a new one.');
  if (row.attempts >= MAX_ATTEMPTS) throw new VerifyError(429, 'Too many wrong tries. Send a new code.');
  await q('UPDATE phone_codes SET attempts = attempts + 1 WHERE id = $1', [row.id]);

  const ok = provider.hosted ? await provider.check(phone, code)
    : crypto.timingSafeEqual(Buffer.from(row.code_hash || ''), Buffer.from(hash(phone + ':' + code)));
  if (!ok) throw new VerifyError(400, 'That code isn’t right. Check the text and try again.');

  await q('UPDATE phone_codes SET used_at = now() WHERE id = $1', [row.id]);
  const p = (await q(`INSERT INTO phones (e164, verified_at) VALUES ($1, now())
                      ON CONFLICT (e164) DO UPDATE SET verified_at = now() RETURNING *`, [phone])).rows[0];
  if (p.blocked) throw new VerifyError(403, 'This number can’t add menus.');
  return p;
}

// ---------- restaurant claim: code goes to the restaurant's PUBLIC phone, by call or text ----------
async function startClaim(listingPhone, channel, requesterId, restaurantId, ip) {
  const phone = normalize(listingPhone);
  if (!phone) throw new VerifyError(400, 'This listing has no valid US phone number to verify with.');
  channel = channel === 'call' ? 'call' : 'sms';
  const purpose = 'claim:' + restaurantId;
  const recent = (await q(`SELECT count(*) FILTER (WHERE purpose = $1) AS by_restaurant, count(*) FILTER (WHERE requested_by = $2 AND purpose LIKE 'claim:%') AS by_requester
                           FROM phone_codes WHERE created_at > now() - interval '1 day'`, [purpose, requesterId])).rows[0];
  if (+recent.by_restaurant >= 4) throw new VerifyError(429, 'Too many tries for this restaurant today. Try again tomorrow.');
  if (+recent.by_requester >= 6) throw new VerifyError(429, 'Too many claim tries today. Try again tomorrow.');
  let codeHash = null;
  try {
    if (provider.hosted) await provider.start(phone, channel);
    else {
      const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
      codeHash = hash(phone + ':' + code);
      await provider.send(phone, code, channel);
    }
  } catch (e) {
    console.error('Claim code send failed:', e.message);
    throw new VerifyError(502, channel === 'call' ? 'We couldn’t place the call. Try a text instead, or try again shortly.' : 'We couldn’t send the text. Try a call instead, or try again shortly.');
  }
  await q(`INSERT INTO phone_codes (phone, code_hash, ip, purpose, requested_by, expires_at) VALUES ($1,$2,$3,$4,$5, now() + interval '${CODE_MINUTES} minutes')`,
    [phone, codeHash, ip, purpose, requesterId]);
  return { phone: mask(phone), channel };
}

async function checkClaim(listingPhone, code, requesterId, restaurantId) {
  const phone = normalize(listingPhone);
  code = String(code || '').replace(/\D/g, '');
  if (!phone || code.length < 4) throw new VerifyError(400, 'Enter the code.');
  const row = (await q(`SELECT * FROM phone_codes WHERE phone = $1 AND purpose = $2 AND requested_by = $3 AND used_at IS NULL AND expires_at > now()
                        ORDER BY created_at DESC LIMIT 1`, [phone, 'claim:' + restaurantId, requesterId])).rows[0];
  if (!row) throw new VerifyError(400, 'That code expired. Request a new one.');
  if (row.attempts >= MAX_ATTEMPTS) throw new VerifyError(429, 'Too many wrong tries. Request a new code.');
  await q('UPDATE phone_codes SET attempts = attempts + 1 WHERE id = $1', [row.id]);
  const ok = provider.hosted ? await provider.check(phone, code)
    : crypto.timingSafeEqual(Buffer.from(row.code_hash || ''), Buffer.from(hash(phone + ':' + code)));
  if (!ok) throw new VerifyError(400, 'That code isn’t right.');
  await q('UPDATE phone_codes SET used_at = now() WHERE id = $1', [row.id]);
  return true;
}

// ---------- cookie: "<phoneId>.<expires>.<hmac>" ----------
function cookieValue(phoneId) {
  const exp = Date.now() + COOKIE_DAYS * 864e5;
  return `${phoneId}.${exp}.${hash(`${phoneId}.${exp}`)}`;
}
function setCookie(req, res, phoneId) {
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${cookieValue(phoneId)}; Path=/; Max-Age=${COOKIE_DAYS * 86400}; HttpOnly; SameSite=Lax${secure}`);
}
function clearCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
}
function readCookie(req) {
  const raw = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '='));
  if (!raw) return null;
  const [id, exp, sig] = raw.slice(COOKIE.length + 1).split('.');
  if (!id || !exp || !sig || +exp < Date.now()) return null;
  const good = hash(`${id}.${exp}`);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  return +id;
}

// The verified, not-blocked phone for this request, or null
async function currentPhone(req) {
  const id = readCookie(req);
  if (!id) return null;
  const p = (await q('SELECT * FROM phones WHERE id = $1', [id])).rows[0];
  return p && !p.blocked ? { ...p, masked: mask(p.e164) } : null;
}

async function checkUploadQuota(phoneId) {
  const n = +(await q(`SELECT count(*) c FROM menus WHERE uploader_phone_id = $1 AND created_at > now() - interval '1 day'`, [phoneId])).rows[0].c;
  if (n >= UPLOADS_PER_PHONE_DAY) throw new VerifyError(429, `Daily limit reached (${UPLOADS_PER_PHONE_DAY} uploads). Try again tomorrow.`);
}

module.exports = { startVerification, checkVerification, startClaim, checkClaim, mask, setCookie, clearCookie, currentPhone, checkUploadQuota, normalize, VerifyError, PROVIDER };
