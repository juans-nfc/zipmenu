// Phone verification for uploaders: text a 6-digit code, verify it, then keep a signed cookie for 30 days.
// SMS_PROVIDER picks how codes are sent:
//   log     – print the code in the server log (testing only)
//   textbee – your own Android phone as an SMS gateway (textbee.dev)
//   twilio  – Twilio Verify (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SID)
//   telnyx  – Telnyx Verify (TELNYX_API_KEY, TELNYX_VERIFY_PROFILE_ID)
const crypto = require('crypto');
const { q, pool } = require('./db');

const PROVIDER = (process.env.SMS_PROVIDER || 'log').toLowerCase();
const SECRET = process.env.SESSION_SECRET || (() => {
  if (process.env.NODE_ENV === 'production' && process.env.MOCK_EXTRACT !== '1') {
    console.error('SESSION_SECRET is not set. Add one to .env (openssl rand -hex 32). Refusing to start: without it every restart signs everyone out.');
    process.exit(1);
  }
  console.warn('SESSION_SECRET is not set: verified-phone cookies will reset on every restart. Add one to .env.');
  return crypto.randomBytes(32).toString('hex');
})();
const COOKIE = 'zm_phone';
const COOKIE_DAYS = 30;
const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const CODES_PER_PHONE_HOUR = 3;
const CODES_PER_IP_HOUR = 6;
const CODES_PER_PHONE_DAY = +process.env.CODES_PER_PHONE_DAY || 6;
// Site-wide ceilings so a bot can't run up the SMS or AI bill. 0 = no ceiling.
const SMS_DAILY_BUDGET = process.env.SMS_DAILY_BUDGET === undefined ? 300 : +process.env.SMS_DAILY_BUDGET;
const AI_DAILY_BUDGET = process.env.AI_DAILY_BUDGET === undefined ? 200 : +process.env.AI_DAILY_BUDGET;
const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET || '';
const SECURE_COOKIE = /^https:/i.test(process.env.PUBLIC_URL || '');
// Admins are verified phones listed in ADMIN_PHONES (comma separated)
const ADMIN_SET = new Set(String(process.env.ADMIN_PHONES || '').split(',').map(x => normalize(x)).filter(Boolean));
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

// Plain text messages (not codes), used for the one "claim your menu" text. Verify services can't send these,
// so Twilio needs a number or Messaging Service (TWILIO_FROM / TWILIO_MESSAGING_SID), Telnyx needs TELNYX_FROM.
const texters = {
  log: async (to, body) => { console.log(`[text] to ${mask(to)}: ${body}`); },
  textbee: async (to, body) => {
    await post(`https://api.textbee.dev/api/v1/gateway/devices/${process.env.TEXTBEE_DEVICE_ID}/send-sms`, {
      headers: { 'x-api-key': process.env.TEXTBEE_API_KEY }, json: { recipients: [to], message: body } });
  },
  twilio: async (to, body) => {
    const from = process.env.TWILIO_MESSAGING_SID ? { MessagingServiceSid: process.env.TWILIO_MESSAGING_SID } : process.env.TWILIO_FROM ? { From: process.env.TWILIO_FROM } : null;
    if (!from) throw new Error('Set TWILIO_FROM or TWILIO_MESSAGING_SID in .env to send claim texts (Twilio Verify can only send codes).');
    await post(`https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Messages.json`, {
      auth: `${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`, form: { To: to, Body: body, ...from } });
  },
  telnyx: async (to, body) => {
    if (!process.env.TELNYX_FROM) throw new Error('Set TELNYX_FROM in .env to send claim texts.');
    await post('https://api.telnyx.com/v2/messages', { headers: { Authorization: `Bearer ${process.env.TELNYX_API_KEY}` },
      json: { from: process.env.TELNYX_FROM, to, text: body } });
  }
};
const sendText = (to, body) => (texters[PROVIDER] || texters.log)(to, body);

// ---------- flow ----------
const sameHash = (a, b) => { const x = Buffer.from(a || ''), y = Buffer.from(b || ''); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// Bot check (Cloudflare Turnstile). Off unless TURNSTILE_SECRET is set.
async function checkHuman(token, ip) {
  if (!TURNSTILE_SECRET) return;
  if (!token) throw new VerifyError(400, 'Please complete the “I’m human” check.');
  let ok = false;
  try {
    const out = await post('https://challenges.cloudflare.com/turnstile/v0/siteverify', { form: { secret: TURNSTILE_SECRET, response: String(token), remoteip: ip || '' } });
    ok = !!out.success;
  } catch (e) { console.error('Turnstile check failed:', e.message); throw new VerifyError(502, 'We couldn’t run the bot check. Please try again.'); }
  if (!ok) throw new VerifyError(400, 'The bot check didn’t pass. Please try again.');
}

// Count and record a code in ONE step (a lock makes parallel requests wait their turn), so limits can't be raced.
// `limits(counts)` throws a VerifyError when a limit is reached. Returns the new row id.
async function reserveCode({ phone, ip, purpose = 'login', requestedBy = null, codeHash = null, limits }) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(741100)');
    const counts = (await c.query(`SELECT
        count(*) FILTER (WHERE phone = $1 AND created_at > now() - interval '1 hour') AS phone_hour,
        count(*) FILTER (WHERE phone = $1) AS phone_day,
        count(*) FILTER (WHERE ip = $2 AND created_at > now() - interval '1 hour') AS ip_hour,
        count(*) FILTER (WHERE purpose = $3) AS purpose_day,
        count(*) FILTER (WHERE requested_by = $4 AND purpose LIKE 'claim:%') AS requester_day,
        count(*) AS site_day
      FROM phone_codes WHERE created_at > now() - interval '1 day'`, [phone, ip, purpose, requestedBy])).rows[0];
    for (const k of Object.keys(counts)) counts[k] = +counts[k];
    if (SMS_DAILY_BUDGET && counts.site_day >= SMS_DAILY_BUDGET) {
      console.error(`[budget] SMS daily ceiling reached (${SMS_DAILY_BUDGET}). Raise SMS_DAILY_BUDGET if this is real traffic.`);
      throw new VerifyError(503, 'We’re sending a lot of codes right now. Please try again later.');
    }
    limits(counts);
    const id = (await c.query(`INSERT INTO phone_codes (phone, code_hash, ip, purpose, requested_by, expires_at)
      VALUES ($1,$2,$3,$4,$5, now() + interval '${CODE_MINUTES} minutes') RETURNING id`, [phone, codeHash, ip, purpose, requestedBy])).rows[0].id;
    await c.query('COMMIT');
    return id;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}

// One wrong-or-right try against a code row. The count goes up in the same statement that checks the limit.
async function useAttempt(rowId) {
  return (await q('UPDATE phone_codes SET attempts = attempts + 1 WHERE id = $1 AND attempts < $2 RETURNING id', [rowId, MAX_ATTEMPTS])).rowCount === 1;
}

async function startVerification(input, ip, token) {
  const phone = normalize(input);
  if (!phone) throw new VerifyError(400, 'Enter a 10-digit US mobile number.');
  const p = (await q('SELECT * FROM phones WHERE e164 = $1', [phone])).rows[0];
  if (p?.blocked) throw new VerifyError(403, 'This number can’t add menus.');
  await checkHuman(token, ip);

  const code = provider.hosted ? null : String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  const rowId = await reserveCode({ phone, ip, codeHash: code ? hash(phone + ':' + code) : null, limits: n => {
    if (n.phone_hour >= CODES_PER_PHONE_HOUR) throw new VerifyError(429, 'Too many codes for this number. Try again in an hour.');
    if (n.phone_day >= CODES_PER_PHONE_DAY) throw new VerifyError(429, 'Too many codes for this number today. Try again tomorrow.');
    if (n.ip_hour >= CODES_PER_IP_HOUR) throw new VerifyError(429, 'Too many codes from this connection. Try again in an hour.');
  } });
  try {
    if (provider.hosted) await provider.start(phone); else await provider.send(phone, code);
  } catch (e) {
    console.error('SMS send failed:', e.message);
    await q('DELETE FROM phone_codes WHERE id = $1', [rowId]).catch(() => {});
    throw new VerifyError(502, 'We couldn’t send a text right now. Please try again shortly.');
  }
  return { phone: mask(phone) };
}

async function checkVerification(input, code) {
  const phone = normalize(input);
  code = String(code || '').replace(/\D/g, '');
  if (!phone || code.length < 4) throw new VerifyError(400, 'Enter the code from the text.');
  const row = (await q(`SELECT * FROM phone_codes WHERE phone = $1 AND purpose = 'login' AND used_at IS NULL AND expires_at > now()
                        ORDER BY created_at DESC LIMIT 1`, [phone])).rows[0];
  if (!row) throw new VerifyError(400, 'That code expired. Send a new one.');
  if (!(await useAttempt(row.id))) throw new VerifyError(429, 'Too many wrong tries. Send a new code.');

  const ok = provider.hosted ? await provider.check(phone, code) : sameHash(row.code_hash, hash(phone + ':' + code));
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
  const code = provider.hosted ? null : String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  const rowId = await reserveCode({ phone, ip, purpose, requestedBy: requesterId, codeHash: code ? hash(phone + ':' + code) : null, limits: n => {
    if (n.purpose_day >= 4) throw new VerifyError(429, 'Too many tries for this restaurant today. Try again tomorrow.');
    if (n.requester_day >= 6) throw new VerifyError(429, 'Too many claim tries today. Try again tomorrow.');
  } });
  try {
    if (provider.hosted) await provider.start(phone, channel); else await provider.send(phone, code, channel);
  } catch (e) {
    console.error('Claim code send failed:', e.message);
    await q('DELETE FROM phone_codes WHERE id = $1', [rowId]).catch(() => {});
    throw new VerifyError(502, channel === 'call' ? 'We couldn’t place the call. Try a text instead, or try again shortly.' : 'We couldn’t send the text. Try a call instead, or try again shortly.');
  }
  return { phone: mask(phone), channel };
}

async function checkClaim(listingPhone, code, requesterId, restaurantId) {
  const phone = normalize(listingPhone);
  code = String(code || '').replace(/\D/g, '');
  if (!phone || code.length < 4) throw new VerifyError(400, 'Enter the code.');
  const row = (await q(`SELECT * FROM phone_codes WHERE phone = $1 AND purpose = $2 AND requested_by = $3 AND used_at IS NULL AND expires_at > now()
                        ORDER BY created_at DESC LIMIT 1`, [phone, 'claim:' + restaurantId, requesterId])).rows[0];
  if (!row) throw new VerifyError(400, 'That code expired. Request a new one.');
  if (!(await useAttempt(row.id))) throw new VerifyError(429, 'Too many wrong tries. Request a new code.');
  const ok = provider.hosted ? await provider.check(phone, code) : sameHash(row.code_hash, hash(phone + ':' + code));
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
  const secure = SECURE_COOKIE || req.secure ? '; Secure' : '';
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
  return p && !p.blocked ? { ...p, masked: mask(p.e164), isAdmin: ADMIN_SET.has(p.e164) } : null;
}

async function checkUploadQuota(phoneId) {
  const n = (await q(`SELECT count(*) FILTER (WHERE uploader_phone_id = $1) mine,
                             count(*) FILTER (WHERE ai_model IS DISTINCT FROM 'edit' AND ai_model IS DISTINCT FROM 'quick-edit') site
                      FROM menus WHERE created_at > now() - interval '1 day'`, [phoneId])).rows[0];
  if (+n.mine >= UPLOADS_PER_PHONE_DAY) throw new VerifyError(429, `Daily limit reached (${UPLOADS_PER_PHONE_DAY} uploads). Try again tomorrow.`);
  if (AI_DAILY_BUDGET && +n.site >= AI_DAILY_BUDGET) {
    console.error(`[budget] AI daily ceiling reached (${AI_DAILY_BUDGET} menu reads). Raise AI_DAILY_BUDGET if this is real traffic.`);
    throw new VerifyError(503, 'The menu reader is at its limit for today. Please try again tomorrow.');
  }
}

module.exports = { startVerification, checkVerification, startClaim, checkClaim, mask, setCookie, clearCookie, currentPhone, checkUploadQuota, normalize, sendText, VerifyError, PROVIDER,
  budgets: { sms: SMS_DAILY_BUDGET, ai: AI_DAILY_BUDGET }, TURNSTILE_ON: !!TURNSTILE_SECRET };
