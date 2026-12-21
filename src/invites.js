// "Claim your menu" texts. When a diner publishes a menu for a restaurant nobody owns yet, the restaurant's public
// phone gets ONE text with a link to claim the listing. Off unless CLAIM_TEXTS=1.
//
// Safety rules (each one is on purpose):
//  - one text per restaurant, ever (claim_invites.restaurant_id is unique)
//  - never to the person who just uploaded the menu, never to a number marked opted-out
//  - a daily ceiling (CLAIM_TEXTS_PER_DAY, default 20) so one busy day can't send a burst
//  - the text only carries a link: owning the listing still needs the normal claim check (a code to that same phone,
//    or an admin approval), so a forwarded link claims nothing
//  - bulk imports and admin publishes never text anyone
const crypto = require('crypto');
const express = require('express');
const { q } = require('./db');
const phone = require('./phone');

const SITE = (process.env.PUBLIC_URL || 'https://zipmenu.com').replace(/\/$/, '');
const ON = process.env.CLAIM_TEXTS === '1';
const PER_DAY = +process.env.CLAIM_TEXTS_PER_DAY || 20;
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Plain GSM characters only, so the text stays 1–2 segments (accents would double the cost)
const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim();
const body = (name, token) => `ZipMenu: ${plain(name).slice(0, 32)}'s menu is now online. Own it? Claim it free to keep it right: ${SITE}/c/${token} `
  + `(Es suyo? Reclame gratis.) Reply STOP to opt out.`;

/** Called after a diner publishes. Never throws: a failed text must not fail the publish. */
async function maybeInvite(r, uploaderE164) {
  try {
    if (!ON || !r || r.claimed || r.is_hidden) return null;
    const to = phone.normalize(r.phone);
    if (!to || to === uploaderE164) return null;
    if ((await q('SELECT 1 FROM claim_invites WHERE phone = $1 AND opted_out LIMIT 1', [to])).rowCount) return null;
    const today = +(await q(`SELECT count(*) c FROM claim_invites WHERE created_at > now() - interval '1 day'`)).rows[0].c;
    if (today >= PER_DAY) { console.log(`[invite] daily ceiling (${PER_DAY}) reached, not texting ${r.name}`); return null; }
    const token = crypto.randomBytes(6).toString('base64url');
    const row = (await q(`INSERT INTO claim_invites (restaurant_id, phone, token) VALUES ($1,$2,$3) ON CONFLICT (restaurant_id) DO NOTHING RETURNING id`, [r.id, to, token])).rows[0];
    if (!row) return null;   // already invited once
    try { await phone.sendText(to, body(r.name, token)); console.log(`[invite] texted owner of restaurant ${r.id} (${r.name})`); }
    catch (e) { await q(`UPDATE claim_invites SET status = 'failed', error = $2 WHERE id = $1`, [row.id, String(e.message).slice(0, 300)]); console.error('[invite] text failed:', e.message); }
    return row.id;
  } catch (e) { console.error('[invite] error:', e.message); return null; }
}

// The link in the text: remember it was opened, then send the person to the normal claim page
const router = express.Router();
router.get('/c/:token', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const inv = (await q(`UPDATE claim_invites SET opened_at = COALESCE(opened_at, now()) WHERE token = $1 RETURNING restaurant_id`, [String(req.params.token).slice(0, 32)])).rows[0];
  res.redirect(inv ? '/claim/' + inv.restaurant_id : '/owners');
}));

module.exports = { maybeInvite, router, ON, PER_DAY };
