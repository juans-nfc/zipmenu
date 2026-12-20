// Restaurant owners: claim a listing by receiving a code on the restaurant's public phone,
// then manage details, template, text ordering, menu lock and the menu itself.
const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { q } = require('./db');
const phone = require('./phone');
const { TEMPLATES, restaurantUrl } = require('./util');
const { sanitizeRestaurant } = require('./menu');
const geo = require('./geocode');
const { sanitizeMenu } = require('./menu');
const { addIds } = require('./extract');
const { syncLanguages } = require('./translate');
const { publishDraft } = require('./publish');
const R = require('./render');

const router = express.Router();
const TEMPLATE_IDS = new Set(TEMPLATES.map(t => t.id));
const ADMIN = process.env.ADMIN_EMAIL || 'admin@zipmenu.com';
const fail = (res, status, error) => res.status(status).json({ error });
const send = (res, { status, html }) => res.status(status).type('html').send(html);
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const verifyErr = (res, e) => { if (e instanceof phone.VerifyError) return fail(res, e.status, e.message); throw e; };

const getRestaurant = async id => (await q('SELECT * FROM restaurants WHERE id = $1 AND NOT is_hidden', [+id || 0])).rows[0];

// ---------- Claim ----------
// Instant claim: a code goes to the restaurant's public phone, and only when that phone came from imported/seed
// data. A phone that a diner typed proves nothing (they could have typed their own), so those listings, and ones
// with no usable phone, go to a request that an admin approves.
const instantOk = r => r.phone_source === 'import' && !!phone.normalize(r.phone);
const claimLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Too many tries. Try again in an hour.' } });

router.get('/claim/:id', wrap(async (req, res) => {
  const r = await getRestaurant(req.params.id);
  if (!r) return send(res, R.message({ title: 'Not found', text: 'That restaurant isn’t on ZipMenu.', status: 404 }));
  const p = await phone.currentPhone(req);
  if (!p) return res.redirect('/add?next=' + encodeURIComponent('/claim/' + r.id));
  if (r.owner_phone_id === p.id) return res.redirect('/owner/' + r.id);
  const pending = (await q(`SELECT id, created_at FROM claims WHERE restaurant_id = $1 AND phone_id = $2 AND status = 'pending'`, [r.id, p.id])).rows[0];
  const mode = r.claimed ? 'claimed' : pending ? 'pending' : instantOk(r) ? 'instant' : 'request';
  res.type('html').send(R.claimPage({ r, mode, maskedPhone: instantOk(r) ? phone.mask(phone.normalize(r.phone)) : '', admin: ADMIN }));
}));

async function claimable(req, res) {
  const p = await phone.currentPhone(req);
  if (!p) { fail(res, 401, 'Verify your mobile number first.'); return null; }
  const r = await getRestaurant(req.params.id);
  if (!r) { fail(res, 404, 'Restaurant not found.'); return null; }
  if (r.claimed) { fail(res, 409, 'This restaurant is already claimed.'); return null; }
  return { p, r };
}

router.post('/api/claim/:id/start', claimLimit, express.json(), wrap(async (req, res) => {
  const c = await claimable(req, res); if (!c) return;
  if (!instantOk(c.r)) return fail(res, 403, 'This listing needs a quick manual check. Send a claim request instead.');
  try { res.json(await phone.startClaim(c.r.phone, req.body.channel, c.p.id, c.r.id, req.ip)); } catch (e) { verifyErr(res, e); }
}));

router.post('/api/claim/:id/check', claimLimit, express.json(), wrap(async (req, res) => {
  const c = await claimable(req, res); if (!c) return;
  if (!instantOk(c.r)) return fail(res, 403, 'This listing needs a quick manual check. Send a claim request instead.');
  try { await phone.checkClaim(c.r.phone, req.body.code, c.p.id, c.r.id); } catch (e) { return verifyErr(res, e); }
  const done = await q(`UPDATE restaurants SET claimed = true, owner_phone_id = $2, claimed_at = now(), updated_at = now()
                        WHERE id = $1 AND NOT claimed RETURNING id`, [c.r.id, c.p.id]);
  if (!done.rowCount) return fail(res, 409, 'This restaurant was just claimed by someone else.');
  await q(`UPDATE claims SET status = 'rejected', decided_at = now() WHERE restaurant_id = $1 AND status = 'pending'`, [c.r.id]);
  // If the new owner is the person who uploaded the current menu, it is now an owner's menu
  await q(`UPDATE menus SET source = 'owner' WHERE id = (SELECT current_menu_id FROM restaurants WHERE id = $1) AND uploader_phone_id = $2 AND source = 'diner'`, [c.r.id, c.p.id]);
  console.log(`[claim] restaurant ${c.r.id} (${c.r.name}) claimed by phone ${c.p.id}`);
  res.json({ ok: true, next: '/owner/' + c.r.id });
}));

// Claim request for an admin to approve
router.post('/api/claim/:id/request', claimLimit, express.json(), wrap(async (req, res) => {
  const c = await claimable(req, res); if (!c) return;
  const note = typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 600) : '';
  if (note.length < 10) return fail(res, 400, 'Tell us your role at the restaurant and the best way to confirm it (a few words is fine).');
  const today = +(await q(`SELECT count(*) c FROM claims WHERE phone_id = $1 AND created_at > now() - interval '1 day'`, [c.p.id])).rows[0].c;
  if (today >= 5) return fail(res, 429, 'Too many claim requests today. Try again tomorrow.');
  await q(`INSERT INTO claims (restaurant_id, phone_id, note) VALUES ($1,$2,$3) ON CONFLICT (restaurant_id, phone_id) WHERE status = 'pending' DO UPDATE SET note = $3`, [c.r.id, c.p.id, note]);
  console.log(`[claim] request for restaurant ${c.r.id} (${c.r.name}) from phone ${c.p.id}: waiting for approval`);
  res.json({ ok: true });
}));

// ---------- Owner dashboard ----------
async function ownerOf(req, res, json) {
  const p = await phone.currentPhone(req);
  const r = await getRestaurant(req.params.id);
  if (!p || !r || r.owner_phone_id !== p.id) {
    if (json) fail(res, 403, 'Only the restaurant’s owner can do that.');
    else if (!p) res.redirect('/add?next=' + encodeURIComponent('/owner/' + req.params.id));
    else send(res, R.message({ title: 'Owners only', text: 'This page is for the restaurant’s verified owner.', status: 403 }));
    return null;
  }
  return { p, r };
}

router.get('/owner/:id', wrap(async (req, res) => {
  const o = await ownerOf(req, res); if (!o) return;
  const stats = (await q(`SELECT count(*) FILTER (WHERE NOT hidden) n, round(avg(rating) FILTER (WHERE NOT hidden)::numeric, 1) avg,
                          count(*) FILTER (WHERE NOT hidden AND owner_reply IS NULL) unanswered FROM reviews WHERE restaurant_id = $1`, [o.r.id])).rows[0];
  res.type('html').send(R.ownerPage({ r: o.r, stats, saved: req.query.saved === '1' }));
}));

router.post('/api/owner/:id/details', express.json(), wrap(async (req, res) => {
  const o = await ownerOf(req, res, true); if (!o) return;
  const d = sanitizeRestaurant({ ...req.body, name: o.r.name, city: o.r.city, state: o.r.state });
  const moved = (o.r.address || '') !== d.address || (o.r.zip || '') !== d.zip;
  const keys = ['address', 'zip', 'phone', 'website', 'cuisine', 'hours', 'tagline'];
  const before = Object.fromEntries(keys.map(k => [k, o.r[k] ?? null])), after = Object.fromEntries(keys.map(k => [k, d[k]]));
  await q(`UPDATE restaurants SET address = $2, zip = $3, phone = $4, website = $5, cuisine = $6, hours = $7, tagline = $8,
             phone_set_by = NULL, phone_source = 'owner',
             phone_changed_at = CASE WHEN phone IS DISTINCT FROM $4 THEN now() ELSE phone_changed_at END,
             lat = CASE WHEN $9 THEN NULL ELSE lat END, lng = CASE WHEN $9 THEN NULL ELSE lng END,
             updated_at = now() WHERE id = $1`,
    [o.r.id, d.address, d.zip, d.phone, d.website, d.cuisine, d.hours, d.tagline, moved]);
  if (JSON.stringify(before) !== JSON.stringify(after))
    await q(`INSERT INTO listing_changes (restaurant_id, phone_id, kind, before, after) VALUES ($1,$2,'details',$3,$4)`, [o.r.id, o.p.id, before, after]);
  if (moved) geo.enqueue(o.r.id);   // only look the address up again when it changed
  res.json({ ok: true });
}));

router.post('/api/owner/:id/settings', express.json(), wrap(async (req, res) => {
  const o = await ownerOf(req, res, true); if (!o) return;
  const template = TEMPLATE_IDS.has(req.body.template) ? req.body.template : o.r.template;
  const textOrders = !!req.body.text_orders;
  const sms = textOrders ? phone.normalize(req.body.sms_number) : null;
  if (textOrders && !sms) return fail(res, 400, 'Enter the mobile number that should receive text orders.');
  await q(`UPDATE restaurants SET template = $2, text_orders = $3, sms_number = $4, menu_locked = $5, updated_at = now() WHERE id = $1`,
    [o.r.id, template, textOrders, sms, !!req.body.menu_locked]);
  res.json({ ok: true });
}));

// Start editing: copy the current menu into a draft and open the normal review editor
router.post('/api/owner/:id/edit-menu', wrap(async (req, res) => {
  const o = await ownerOf(req, res, true); if (!o) return;
  const cur = o.r.current_menu_id ? (await q('SELECT data FROM menus WHERE id = $1', [o.r.current_menu_id])).rows[0] : null;
  const data = cur ? { ...cur.data } : { sections: [{ name: { en: 'Menu', es: 'Menú' }, note: { en: '', es: '' }, items: [] }] };
  data.found = []; data.warnings = [];
  const key = crypto.randomBytes(12).toString('base64url');
  await q(`INSERT INTO menus (draft_key, restaurant_id, data, source, uploader_phone_id, ai_model) VALUES ($1,$2,$3,'owner',$4,'edit')`,
    [key, o.r.id, data, o.p.id]);
  res.json({ review: '/review/' + key });
}));

// Quick edit: save small changes straight from the menu page and publish them right away
router.post('/api/owner/:id/menu', express.json({ limit: '1mb' }), wrap(async (req, res) => {
  const o = await ownerOf(req, res, true); if (!o) return;
  const lang = req.body.lang === 'es' ? 'es' : 'en';
  const menu = addIds(sanitizeMenu({ sections: req.body.sections }));
  if (!menu.sections.length) return fail(res, 400, 'The menu needs at least one section with an item.');
  const cur = o.r.current_menu_id ? (await q('SELECT data FROM menus WHERE id = $1', [o.r.current_menu_id])).rows[0]?.data : null;
  const translated = await syncLanguages(menu, cur, lang);
  const key = crypto.randomBytes(12).toString('base64url');
  await q(`INSERT INTO menus (draft_key, restaurant_id, data, source, uploader_phone_id, ai_model) VALUES ($1,$2,$3,'owner',$4,'quick-edit')`,
    [key, o.r.id, menu, o.p.id]);
  await publishDraft(key, menu, {}, { actor: o.p.id });
  res.json({ ok: true, translated });
}));

router.post('/api/owner/:id/release', wrap(async (req, res) => {
  const o = await ownerOf(req, res, true); if (!o) return;
  await q(`UPDATE restaurants SET claimed = false, owner_phone_id = NULL, claimed_at = NULL, menu_locked = false, text_orders = false WHERE id = $1`, [o.r.id]);
  res.json({ ok: true, next: restaurantUrl(o.r) });
}));

module.exports = { router };
