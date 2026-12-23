// Moderation: the admin screen, public reports and removal requests, and "delete my data".
// Admins are the verified phones listed in ADMIN_PHONES in .env.
const express = require('express');
const rateLimit = require('express-rate-limit');
const { q, pool } = require('./db');
const phone = require('./phone');
const geo = require('./geocode');
const R = require('./render');
const { slugify } = require('./util');
const { sanitizeRestaurant } = require('./menu');

const router = express.Router();
const fail = (res, status, error) => res.status(status).json({ error });
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const send = (res, { status, html }) => res.status(status).type('html').send(html);
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

// ---------- Admin screen ----------
async function adminOnly(req, res, json) {
  const p = await phone.currentPhone(req);
  if (p?.isAdmin) return p;
  if (json) fail(res, 403, 'Admins only.');
  else if (!p) res.redirect('/add?next=' + encodeURIComponent('/admin'));
  else send(res, R.message({ title: 'Not found', text: "We couldn't find that page.", status: 404 }));
  return null;
}

router.get('/admin', wrap(async (req, res) => {
  if (!(await adminOnly(req, res))) return;
  const [claims, reports, uploads, changes, spend, hidden] = await Promise.all([
    q(`SELECT c.id, c.note, c.created_at, r.id rid, r.name, r.city, r.state, r.city_slug, r.slug, r.phone, r.phone_source, p.e164,
              (SELECT count(*) FROM menus m WHERE m.uploader_phone_id = p.id) uploads
       FROM claims c JOIN restaurants r ON r.id = c.restaurant_id JOIN phones p ON p.id = c.phone_id
       WHERE c.status = 'pending' AND NOT r.claimed ORDER BY c.created_at LIMIT 100`),
    q(`SELECT rp.id, rp.kind, rp.body, rp.contact, rp.created_at, rp.review_id, r.id rid, r.name, r.city, r.state, r.city_slug, r.slug, r.is_hidden,
              rv.body review_body, rv.display_name, rv.rating, rv.hidden review_hidden
       FROM reports rp LEFT JOIN restaurants r ON r.id = rp.restaurant_id LEFT JOIN reviews rv ON rv.id = rp.review_id
       WHERE rp.status = 'open' ORDER BY rp.created_at LIMIT 100`),
    q(`SELECT m.id, m.status, m.source, m.created_at, m.ai_input_tokens, m.ai_output_tokens, p.id pid, p.e164, p.blocked,
              r.id rid, r.name, r.city, r.state, r.city_slug, r.slug, r.is_hidden, r.claimed
       FROM menus m LEFT JOIN phones p ON p.id = m.uploader_phone_id LEFT JOIN restaurants r ON r.id = m.restaurant_id
       WHERE m.ai_model IS DISTINCT FROM 'quick-edit' ORDER BY m.created_at DESC LIMIT 40`),
    q(`SELECT c.id, c.kind, c.before, c.after, c.created_at, p.e164, r.id rid, r.name, r.city, r.state, r.city_slug, r.slug
       FROM listing_changes c JOIN restaurants r ON r.id = c.restaurant_id LEFT JOIN phones p ON p.id = c.phone_id
       ORDER BY c.created_at DESC LIMIT 40`),
    q(`SELECT (SELECT count(*) FROM phone_codes WHERE created_at > now() - interval '1 day') texts,
              count(*) FILTER (WHERE ai_model IS DISTINCT FROM 'edit' AND ai_model IS DISTINCT FROM 'quick-edit') reads,
              COALESCE(sum(ai_input_tokens), 0) tin, COALESCE(sum(ai_output_tokens), 0) tout
       FROM menus WHERE created_at > now() - interval '1 day'`),
    q(`SELECT id, name, city, state FROM restaurants WHERE is_hidden ORDER BY updated_at DESC LIMIT 50`)
  ]);
  res.type('html').send(R.adminPage({ claims: claims.rows, reports: reports.rows, uploads: uploads.rows, changes: changes.rows,
    spend: spend.rows[0], hidden: hidden.rows, budgets: phone.budgets }));
}));

// ---------- Metrics: the numbers a buyer, investor or you will ask for ----------
async function loadMetrics() {
  const one = async (sql, p) => (await q(sql, p)).rows[0];
  const t = await one(`
    SELECT count(*) FILTER (WHERE NOT r.is_hidden) listings,
           count(*) FILTER (WHERE NOT r.is_hidden AND r.current_menu_id IS NOT NULL) with_menu,
           count(*) FILTER (WHERE NOT r.is_hidden AND r.claimed) claimed,
           count(*) FILTER (WHERE NOT r.is_hidden AND r.claimed AND r.current_menu_id IS NOT NULL) claimed_with_menu,
           count(*) FILTER (WHERE NOT r.is_hidden AND r.data_source IS NOT NULL) from_dataset,
           count(DISTINCT r.owner_phone_id) FILTER (WHERE NOT r.is_hidden AND r.claimed) owners,
           count(*) FILTER (WHERE NOT r.is_hidden AND m.source = 'owner') owner_menus,
           count(*) FILTER (WHERE NOT r.is_hidden AND m.source = 'diner') diner_menus,
           count(*) FILTER (WHERE NOT r.is_hidden AND m.source = 'web') web_menus,
           count(*) FILTER (WHERE NOT r.is_hidden AND m.published_at > now() - interval '30 days') fresh30,
           count(*) FILTER (WHERE NOT r.is_hidden AND m.published_at > now() - interval '90 days') fresh90,
           count(*) FILTER (WHERE NOT r.is_hidden AND m.published_at <= now() - interval '365 days') stale365,
           count(*) FILTER (WHERE NOT r.is_hidden AND r.current_menu_id IS NOT NULL AND COALESCE(r.phone, '') <> '') with_phone,
           count(*) FILTER (WHERE NOT r.is_hidden AND r.current_menu_id IS NOT NULL AND COALESCE(r.address, '') <> '') with_address,
           count(*) FILTER (WHERE NOT r.is_hidden AND r.current_menu_id IS NOT NULL AND r.lat IS NOT NULL) located,
           count(DISTINCT (r.state, r.city_slug)) FILTER (WHERE NOT r.is_hidden AND r.current_menu_id IS NOT NULL) cities,
           count(DISTINCT r.state) FILTER (WHERE NOT r.is_hidden AND r.current_menu_id IS NOT NULL) states
    FROM restaurants r LEFT JOIN menus m ON m.id = r.current_menu_id`);
  const x = await one(`SELECT (SELECT count(*) FROM menus WHERE status IN ('published','replaced')) menu_versions,
                              (SELECT count(*) FROM reviews WHERE NOT hidden) reviews,
                              (SELECT count(*) FROM restaurants WHERE NOT is_hidden AND NOT claimed AND current_menu_id IS NULL AND website <> '' AND menu_fetch_at IS NULL) web_waiting,
                              (SELECT count(*) FROM restaurants WHERE NOT is_hidden AND menu_fetch_status IN ('none','thin','mismatch','error') AND current_menu_id IS NULL) web_failed,
                              (SELECT count(DISTINCT uploader_phone_id) FROM menus WHERE status IN ('published','replaced') AND uploader_phone_id IS NOT NULL) contributors,
                              (SELECT count(*) FROM (SELECT 1 FROM restaurants WHERE NOT is_hidden AND current_menu_id IS NOT NULL AND cuisine <> '' GROUP BY state, city_slug, lower(cuisine) HAVING count(*) >= 2) z) cuisine_pages`);
  const weeks = (await q(`
    SELECT to_char(w, 'Mon DD') label,
      (SELECT count(*) FROM restaurants r WHERE NOT r.is_hidden AND r.created_at >= w AND r.created_at < w + interval '7 days') added,
      (SELECT count(*) FROM menus m WHERE m.status IN ('published','replaced') AND m.published_at >= w AND m.published_at < w + interval '7 days') menus,
      (SELECT count(*) FROM restaurants r WHERE NOT r.is_hidden AND r.claimed_at >= w AND r.claimed_at < w + interval '7 days') claimed
    FROM generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') w ORDER BY w`)).rows;
  const cities = (await q(`
    SELECT city, state, count(*) listings, count(*) FILTER (WHERE current_menu_id IS NOT NULL) with_menu, count(*) FILTER (WHERE claimed) claimed
    FROM restaurants WHERE NOT is_hidden GROUP BY city, state ORDER BY with_menu DESC, listings DESC LIMIT 15`)).rows;
  const inv = await one(`SELECT count(*) total, count(*) FILTER (WHERE status = 'sent') sent, count(*) FILTER (WHERE status = 'failed') failed,
                                count(*) FILTER (WHERE opened_at IS NOT NULL) opened, count(*) FILTER (WHERE opted_out) opted_out,
                                count(*) FILTER (WHERE i.created_at > now() - interval '1 day') today,
                                count(*) FILTER (WHERE r.claimed AND r.claimed_at >= i.created_at) claimed
                         FROM claim_invites i JOIN restaurants r ON r.id = i.restaurant_id`);
  const recent = (await q(`SELECT i.id, i.status, i.error, i.opened_at, i.opted_out, i.created_at, i.phone, r.id rid, r.name, r.city, r.state, r.city_slug, r.slug,
                                  (r.claimed AND r.claimed_at >= i.created_at) claimed
                           FROM claim_invites i JOIN restaurants r ON r.id = i.restaurant_id ORDER BY i.created_at DESC LIMIT 20`)).rows;
  const n = v => +v || 0;
  // same rules as /sitemap.xml: restaurant, city, state and cuisine pages are listed only where a menu exists
  const sitemapUrls = 2 + n(t.states) + n(t.cities) + n(x.cuisine_pages) + n(t.with_menu);
  return { totals: Object.fromEntries(Object.entries({ ...t, ...x }).map(([k, v]) => [k, n(v)])), sitemapUrls, weeks, cities, invites: Object.fromEntries(Object.entries(inv).map(([k, v]) => [k, n(v)])), recent };
}

router.get('/admin/metrics', wrap(async (req, res) => {
  if (!(await adminOnly(req, res))) return;
  res.type('html').send(R.metricsPage({ ...(await loadMetrics()), claimTexts: require('./invites').ON, perDay: require('./invites').PER_DAY }));
}));
router.get('/api/admin/metrics', wrap(async (req, res) => {
  if (!(await adminOnly(req, res, true))) return;
  const { recent, ...m } = await loadMetrics();
  res.json({ asOf: new Date().toISOString(), ...m });
}));

// Never text this restaurant's number again
router.post('/api/admin/invite/:id/optout', express.json(), wrap(async (req, res) => {
  if (!(await adminOnly(req, res, true))) return;
  const i = (await q('SELECT phone FROM claim_invites WHERE id = $1', [+req.params.id || 0])).rows[0];
  if (!i) return fail(res, 404, 'Not found.');
  await q('UPDATE claim_invites SET opted_out = true WHERE phone = $1', [i.phone]);
  res.json({ ok: true });
}));

router.post('/api/admin/claim/:id', express.json(), wrap(async (req, res) => {
  if (!(await adminOnly(req, res, true))) return;
  const c = (await q(`SELECT * FROM claims WHERE id = $1 AND status = 'pending'`, [+req.params.id || 0])).rows[0];
  if (!c) return fail(res, 404, 'That request is no longer open.');
  if (req.body.action === 'approve') {
    const done = await q(`UPDATE restaurants SET claimed = true, owner_phone_id = $2, claimed_at = now(), phone_source = 'owner', updated_at = now()
                          WHERE id = $1 AND NOT claimed RETURNING id`, [c.restaurant_id, c.phone_id]);
    if (!done.rowCount) return fail(res, 409, 'This restaurant is already claimed.');
    await q(`UPDATE claims SET status = CASE WHEN id = $1 THEN 'approved' ELSE 'rejected' END, decided_at = now() WHERE restaurant_id = $2 AND status = 'pending'`, [c.id, c.restaurant_id]);
    // If the new owner is the person who uploaded the current menu, it is now an owner's menu
    await q(`UPDATE menus SET source = 'owner' WHERE id = (SELECT current_menu_id FROM restaurants WHERE id = $1) AND uploader_phone_id = $2 AND source = 'diner'`, [c.restaurant_id, c.phone_id]);
    console.log(`[claim] admin approved claim ${c.id}: restaurant ${c.restaurant_id} -> phone ${c.phone_id}`);
  } else {
    await q(`UPDATE claims SET status = 'rejected', decided_at = now() WHERE id = $1`, [c.id]);
  }
  res.json({ ok: true });
}));

router.post('/api/admin/report/:id/close', wrap(async (req, res) => {
  if (!(await adminOnly(req, res, true))) return;
  await q(`UPDATE reports SET status = 'closed' WHERE id = $1`, [+req.params.id || 0]);
  res.json({ ok: true });
}));

router.post('/api/admin/review/:id', express.json(), wrap(async (req, res) => {
  if (!(await adminOnly(req, res, true))) return;
  await q('UPDATE reviews SET hidden = $2 WHERE id = $1', [+req.params.id || 0, req.body.hidden !== false]);
  res.json({ ok: true });
}));

// hidden: true/false · unclaim: true (removes the owner and the lock)
router.post('/api/admin/restaurant/:id', express.json(), wrap(async (req, res) => {
  if (!(await adminOnly(req, res, true))) return;
  const id = +req.params.id || 0;
  if (typeof req.body.hidden === 'boolean') {
    await q('UPDATE restaurants SET is_hidden = $2, hidden_reason = CASE WHEN $2 THEN hidden_reason ELSE NULL END WHERE id = $1', [id, req.body.hidden]);
    if (!req.body.hidden) await q(`UPDATE reports SET status = 'closed' WHERE kind = 'gone' AND restaurant_id = $1`, [id]);   // restoring a place wipes the closed-flags against it
  }
  if (req.body.unclaim === true) await q(`UPDATE restaurants SET claimed = false, owner_phone_id = NULL, claimed_at = NULL, menu_locked = false, text_orders = false WHERE id = $1`, [id]);
  res.json({ ok: true });
}));

// Fix a listing's details (typos in the dataset's name, a wrong address…). Admin only; the owner tools leave the name alone on purpose.
router.get('/admin/edit/:id', wrap(async (req, res) => {
  if (!(await adminOnly(req, res, false))) return;
  const r = (await q('SELECT * FROM restaurants WHERE id = $1', [+req.params.id || 0])).rows[0];
  if (!r) return send(res, R.message({ title: 'Not found', text: "We couldn't find that restaurant.", status: 404 }));
  res.type('html').send(R.adminEditPage({ r }));
}));

router.post('/api/admin/edit/:id', express.json(), wrap(async (req, res) => {
  if (!(await adminOnly(req, res, true))) return;
  const r = (await q('SELECT * FROM restaurants WHERE id = $1', [+req.params.id || 0])).rows[0];
  if (!r) return fail(res, 404, 'Restaurant not found.');
  const d = sanitizeRestaurant({ ...req.body, city: r.city, state: r.state });
  if (!d.name) return fail(res, 400, 'The name can’t be empty.');
  let slug = r.slug;
  if (req.body.fix_url === true) {
    slug = slugify(d.name);
    if (slug !== r.slug && (await q('SELECT 1 FROM restaurants WHERE state = $1 AND city_slug = $2 AND slug = $3 AND id <> $4', [r.state, r.city_slug, slug, r.id])).rows.length)
      return fail(res, 409, `The address /${r.state}/${r.city_slug}/${slug} is already used by another listing. Keep the old address or change the name a little.`);
  }
  const moved = (r.address || '') !== d.address || (r.zip || '') !== d.zip;
  await q(`UPDATE restaurants SET name = $2, slug = $3, address = $4, zip = $5, phone = $6, website = $7, cuisine = $8,
             phone_changed_at = CASE WHEN phone IS DISTINCT FROM $6 THEN now() ELSE phone_changed_at END,
             lat = CASE WHEN $9 THEN NULL ELSE lat END, lng = CASE WHEN $9 THEN NULL ELSE lng END, updated_at = now() WHERE id = $1`,
    [r.id, d.name, slug, d.address, d.zip, d.phone, d.website, d.cuisine, moved]);
  if (moved) geo.enqueue(r.id);
  console.log(`[admin] edited listing ${r.id}: "${r.name}" -> "${d.name}"${slug !== r.slug ? ` (address ${r.slug} -> ${slug})` : ''}`);
  res.json({ ok: true, url: `/${r.state}/${r.city_slug}/${slug}` });
}));

// Block a number; hide_uploads also hides the unclaimed restaurants whose current menu it uploaded
router.post('/api/admin/phone/:id', express.json(), wrap(async (req, res) => {
  if (!(await adminOnly(req, res, true))) return;
  const id = +req.params.id || 0;
  await q('UPDATE phones SET blocked = $2 WHERE id = $1', [id, req.body.blocked !== false]);
  if (req.body.hide_uploads === true)
    await q(`UPDATE restaurants SET is_hidden = true WHERE NOT claimed AND current_menu_id IN (SELECT id FROM menus WHERE uploader_phone_id = $1)`, [id]);
  res.json({ ok: true });
}));

// Put a listing's details back to how they were before a change, or accept a suggested phone number
const DETAILS = ['address', 'zip', 'phone', 'website', 'cuisine', 'hours', 'tagline'];
router.post('/api/admin/change/:id', express.json(), wrap(async (req, res) => {
  if (!(await adminOnly(req, res, true))) return;
  const c = (await q('SELECT * FROM listing_changes WHERE id = $1', [+req.params.id || 0])).rows[0];
  if (!c) return fail(res, 404, 'Change not found.');
  const r = (await q('SELECT * FROM restaurants WHERE id = $1', [c.restaurant_id])).rows[0];
  const apply = c.kind === 'phone_suggestion' && req.body.action === 'apply' ? { phone: c.after.phone }
    : req.body.action === 'revert' && c.kind !== 'phone_suggestion' ? c.before : null;
  if (!apply) return fail(res, 400, 'Nothing to do for this change.');
  const next = Object.fromEntries(DETAILS.map(k => [k, k in apply ? apply[k] : r[k]]));
  const moved = (next.address || '') !== (r.address || '') || (next.zip || '') !== (r.zip || '');
  // A phone an admin sets counts as trusted data, like an imported one
  await q(`UPDATE restaurants SET address = $2, zip = $3, phone = $4, website = $5, cuisine = $6, hours = $7, tagline = $8,
             phone_source = CASE WHEN phone IS DISTINCT FROM $4 THEN 'import' ELSE phone_source END,
             phone_set_by = CASE WHEN phone IS DISTINCT FROM $4 THEN NULL ELSE phone_set_by END,
             phone_changed_at = CASE WHEN phone IS DISTINCT FROM $4 THEN now() ELSE phone_changed_at END,
             lat = CASE WHEN $9 THEN NULL ELSE lat END, lng = CASE WHEN $9 THEN NULL ELSE lng END, updated_at = now() WHERE id = $1`,
    [r.id, next.address, next.zip, next.phone, next.website, next.cuisine, next.hours, next.tagline, moved]);
  await q(`INSERT INTO listing_changes (restaurant_id, kind, before, after) VALUES ($1,'revert',$2,$3)`,
    [r.id, Object.fromEntries(DETAILS.map(k => [k, r[k] ?? null])), next]);
  if (moved) geo.enqueue(r.id);
  res.json({ ok: true });
}));

// ---------- Reports and removal requests (anyone, no account needed) ----------
const KINDS = new Set(['menu', 'review', 'listing', 'removal']);
// "Permanently closed" flags: this many different verified phones hide an unclaimed, menu-less listing by themselves
const GONE_TO_HIDE = Math.max(1, +process.env.CLOSED_REPORTS_TO_HIDE || 2);
const reportLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 8, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Too many reports from this connection. Try again in an hour.' } });

router.get('/report', wrap(async (req, res) => {
  const r = (await q('SELECT id, name, city, state, city_slug, slug FROM restaurants WHERE id = $1 AND NOT is_hidden', [+req.query.r || 0])).rows[0];
  if (!r) return send(res, R.message({ title: 'Not found', text: 'That restaurant isn’t on ZipMenu.', status: 404 }));
  const review = req.query.review ? (await q('SELECT id, display_name, body FROM reviews WHERE id = $1 AND restaurant_id = $2 AND NOT hidden', [+req.query.review || 0, r.id])).rows[0] : null;
  const kind = review ? 'review' : KINDS.has(req.query.kind) ? req.query.kind : 'menu';
  res.type('html').send(R.reportPage({ r, review, kind }));
}));

router.post('/api/report', reportLimit, express.json(), wrap(async (req, res) => {
  const kind = KINDS.has(req.body.kind) ? req.body.kind : 'menu';
  const r = (await q('SELECT id FROM restaurants WHERE id = $1', [+req.body.restaurant_id || 0])).rows[0];
  if (!r) return fail(res, 404, 'Restaurant not found.');
  const body = str(req.body.body, 2000), contact = str(req.body.contact, 200);
  if (body.length < 10) return fail(res, 400, 'Tell us what is wrong in a sentence or two.');
  if (kind === 'removal' && contact.length < 5) return fail(res, 400, 'Add a phone number or email so we can confirm the request with the restaurant.');
  let reviewId = null;
  if (kind === 'review') reviewId = (await q('SELECT id FROM reviews WHERE id = $1 AND restaurant_id = $2', [+req.body.review_id || 0, r.id])).rows[0]?.id || null;
  const p = await phone.currentPhone(req);
  await q(`INSERT INTO reports (kind, restaurant_id, review_id, phone_id, ip, contact, body) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [kind, r.id, reviewId, p?.id || null, req.ip, contact, body]);
  console.log(`[report] ${kind} report for restaurant ${r.id}`);
  res.json({ ok: true });
}));

// "This place has closed": one flag per verified phone. Unclaimed listings with no menu hide themselves after GONE_TO_HIDE flags;
// anything claimed or with a menu goes to the admin queue instead (an admin can restore a hidden listing; that also clears its flags)
router.post('/api/closed', reportLimit, express.json(), wrap(async (req, res) => {
  const p = await phone.currentPhone(req);
  if (!p) return fail(res, 401, 'Verify your phone number first, so one person cannot report a place twice.');
  const r = (await q('SELECT id, claimed, owner_phone_id, current_menu_id, is_hidden FROM restaurants WHERE id = $1', [+req.body.restaurant_id || 0])).rows[0];
  if (!r || r.is_hidden) return fail(res, 404, 'Restaurant not found.');
  if (r.owner_phone_id === p.id) return fail(res, 403, 'You manage this restaurant. Use the owner tools to change it.');
  await q(`INSERT INTO reports (kind, restaurant_id, phone_id, ip, body) VALUES ('gone', $1, $2, $3, 'Reported permanently closed')
           ON CONFLICT (restaurant_id, phone_id) WHERE kind = 'gone' AND phone_id IS NOT NULL DO NOTHING`, [r.id, p.id, req.ip]);
  const n = +(await q(`SELECT count(DISTINCT phone_id) n FROM reports WHERE kind = 'gone' AND restaurant_id = $1 AND status = 'open'`, [r.id])).rows[0].n;
  let hidden = false;
  if (n >= GONE_TO_HIDE && !r.claimed && !r.current_menu_id) {
    await q(`UPDATE restaurants SET is_hidden = true, hidden_reason = 'closed-reports' WHERE id = $1`, [r.id]);
    await q(`UPDATE reports SET status = 'closed' WHERE kind = 'gone' AND restaurant_id = $1`, [r.id]);
    hidden = true;
  }
  console.log(`[report] gone report ${n} for restaurant ${r.id}${hidden ? ' (hidden)' : ''}`);
  res.json({ ok: true, hidden });
}));

// ---------- Your data ----------
router.get('/account', wrap(async (req, res) => {
  const p = await phone.currentPhone(req);
  if (!p) return res.redirect('/add?next=' + encodeURIComponent('/account'));
  const n = (await q(`SELECT (SELECT count(*) FROM reviews WHERE phone_id = $1) reviews,
                             (SELECT count(*) FROM menus WHERE uploader_phone_id = $1) uploads,
                             (SELECT count(*) FROM restaurants WHERE owner_phone_id = $1) owned`, [p.id])).rows[0];
  const owned = (await q('SELECT id, name, city, state FROM restaurants WHERE owner_phone_id = $1 ORDER BY name', [p.id])).rows;
  res.type('html').send(R.accountPage({ phone: p, counts: n, owned }));
}));

// Removes the number and everything tied to it: reviews, claim requests, ownership. Menus the person uploaded stay
// (they describe a restaurant, not the person) but no longer point at the number.
router.post('/api/account/delete', wrap(async (req, res) => {
  const p = await phone.currentPhone(req);
  if (!p) return fail(res, 401, 'Verify your mobile number first.');
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('DELETE FROM reviews WHERE phone_id = $1', [p.id]);
    await c.query(`UPDATE restaurants SET claimed = false, owner_phone_id = NULL, claimed_at = NULL, menu_locked = false, text_orders = false, sms_number = NULL WHERE owner_phone_id = $1`, [p.id]);
    await c.query('UPDATE restaurants SET phone_set_by = NULL WHERE phone_set_by = $1', [p.id]);
    await c.query('UPDATE menus SET uploader_phone_id = NULL, uploader_ip = NULL WHERE uploader_phone_id = $1', [p.id]);
    await c.query(`DELETE FROM menus WHERE uploader_phone_id IS NULL AND status IN ('draft','failed','processing') AND source <> 'web'`);
    await c.query('UPDATE listing_changes SET phone_id = NULL WHERE phone_id = $1', [p.id]);
    await c.query('UPDATE reports SET phone_id = NULL WHERE phone_id = $1', [p.id]);
    await c.query('DELETE FROM phone_codes WHERE phone = $1 OR requested_by = $2', [p.e164, p.id]);
    await c.query('DELETE FROM phones WHERE id = $1', [p.id]);   // claim requests go with it
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
  phone.clearCookie(res);
  res.json({ ok: true });
}));

module.exports = { router };
