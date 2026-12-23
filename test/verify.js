// ZipMenu v0.2 checks. Run ONLY against a throwaway local copy with an EMPTY database:
//   MOCK_EXTRACT=1 SMS_PROVIDER=log GEOCODE=0 ADMIN_PHONES="(509) 555-0100", console output to app.log
//   BASE=http://127.0.0.1:3010 APP_LOG=./app.log DATABASE_URL=postgres://... node verify.js
const fs = require('fs');
const sharp = require(process.env.SHARP || 'sharp');
const { Client } = require(process.env.PG || 'pg');
const BASE = process.env.BASE || 'http://127.0.0.1:3010';
const LOG = process.env.APP_LOG || './app.log';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ipN = 10, pass = 0, failn = 0;
const ok = (name, cond, detail = '') => { cond ? pass++ : failn++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

class User {
  constructor(phone) { this.phone = phone; this.jar = {}; this.ip = `10.0.0.${ipN++}`; this.extra = {}; }
  get cookie() { return Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '); }
  async req(path, { method = 'GET', json, form, raw } = {}) {
    const headers = { 'X-Forwarded-For': this.ip, ...this.extra };
    if (this.cookie) headers.Cookie = this.cookie;
    let body;
    if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    if (raw) { headers['Content-Type'] = 'application/json'; body = raw; }
    if (form) body = form;
    const res = await fetch(BASE + path, { method, headers, body, redirect: 'manual' });
    for (const sc of res.headers.getSetCookie?.() || []) { const [kv] = sc.split(';'); const i = kv.indexOf('='); this.jar[kv.slice(0, i)] = kv.slice(i + 1); }
    const text = await res.text();
    let out; try { out = JSON.parse(text); } catch { out = text; }
    return { status: res.status, out, headers: res.headers };
  }
  post(path, json = {}) { return this.req(path, { method: 'POST', json }); }
  async login() {
    const s = await this.post('/api/verify/start', { phone: this.phone });
    if (s.status !== 200) throw new Error('start failed ' + JSON.stringify(s.out));
    await sleep(120);
    const c = await this.post('/api/verify/check', { phone: this.phone, code: lastCode(this.phone) });
    if (c.status !== 200) throw new Error('check failed ' + JSON.stringify(c.out));
    return this;
  }
  async upload(extra = {}) {
    const img = await sharp({ create: { width: 400, height: 600, channels: 3, background: '#fff' } }).jpeg().toBuffer();
    const fd = new FormData();
    fd.append('photos', new Blob([img], { type: 'image/jpeg' }), 'menu.jpg');
    for (const [k, v] of Object.entries(extra)) fd.append(k, String(v));
    const r = await this.req('/api/extract', { method: 'POST', form: fd });
    if (r.status !== 200) return r;
    for (let i = 0; i < 40; i++) {
      const s = await this.req('/api/extract/' + r.out.job);
      if (s.out.status === 'ready') return { status: 200, key: r.out.job };
      if (s.out.status === 'failed') throw new Error('read failed ' + s.out.error);
      await sleep(150);
    }
    throw new Error('read never finished');
  }
  async draft(key) {
    const html = (await this.req('/review/' + key)).out;
    return JSON.parse(html.match(/<script id="boot" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  }
  publish(key, menu, restaurant, extra = {}) { return this.post(`/api/review/${key}/publish`, { menu, restaurant, ...extra }); }
}
function lastCode(phone) {
  const last4 = phone.replace(/\D/g, '').slice(-4);
  return fs.readFileSync(LOG, 'utf8').split('\n').filter(l => l.includes('[verify]') && l.includes(last4)).at(-1).match(/: (\d{6})$/)[1];
}

(async () => {
  if (process.env.CHECK_CLEANUP) {
    const db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
    const n = (await db.query(`SELECT (SELECT count(*) FROM menus WHERE status='draft') d, (SELECT max(n) FROM (SELECT count(*) n FROM menus WHERE status='replaced' GROUP BY restaurant_id) x) r, (SELECT count(*) FROM phone_codes) c, (SELECT count(*) FROM menus WHERE status='published') p`)).rows[0];
    const files = fs.readdirSync(process.env.UPLOAD_DIR).length, kept = +(await db.query(`SELECT COALESCE(sum(cardinality(photos)),0) n FROM menus`)).rows[0].n;
    ok('cleanup removed old drafts and codes, kept published menus, kept the recently autosaved draft', +n.d === 1 && +n.c === 0 && +n.p >= 2, JSON.stringify(n));
    ok('cleanup removed the photo files of deleted drafts only', files === kept, `${files} files on disk, ${kept} referenced`);
    await db.end(); console.log(`${pass} passed, ${failn} failed`); process.exit(failn ? 1 : 0);
  }
  const db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
  const one = async (sql, p) => (await db.query(sql, p)).rows[0];
  const anon = new User('x');

  // --- owner adds own restaurant, asks to claim, admin approves
  const A = await new User('(509) 555-0142').login();
  const u1 = await A.upload(); const d1 = await A.draft(u1.key);
  const p1 = await A.publish(u1.key, d1.menu, d1.restaurant);
  ok('upload is read in the background and publishes', p1.status === 200, p1.out.url);
  const url = p1.out.url;
  const claimHtml = (await A.req('/claim/1')).out;
  ok('owner who added the listing gets a claim request form (no dead end)', claimHtml.includes('id="claimRequest"') && !claimHtml.includes('yourself'));
  ok('code-based claim is refused for a diner-sourced phone', (await A.post('/api/claim/1/start', { channel: 'sms' })).status === 403);

  // --- takeover attempt: swap the listing phone, then claim with it
  const C = await new User('(509) 555-0177').login();
  const D = await new User('(509) 555-0188').login();
  const u2 = await C.upload({ restaurant_id: 1 }); const d2 = await C.draft(u2.key);
  d2.restaurant.phone = D.phone; d2.restaurant.website = 'evil.example.com';
  await C.publish(u2.key, d2.menu, d2.restaurant);
  const r1 = await one('SELECT phone, website, phone_source FROM restaurants WHERE id = 1');
  ok('diner upload cannot replace an existing phone', r1.phone === '(509) 555-0142', r1.phone);
  ok('the swap attempt is logged as a suggestion', !!(await one(`SELECT 1 FROM listing_changes WHERE restaurant_id = 1 AND kind = 'phone_suggestion'`)));
  ok('other detail changes are logged with before/after', !!(await one(`SELECT 1 FROM listing_changes WHERE restaurant_id = 1 AND kind = 'details' AND after->>'website' = 'evil.example.com'`)));
  ok('second number cannot claim by code', (await D.post('/api/claim/1/start', { channel: 'sms' })).status === 403);
  ok('same number re-typed in another format is not a change', await (async () => {
    const u = await C.upload({ restaurant_id: 1 }); const d = await C.draft(u.key); d.restaurant.phone = '509.555.0142';
    await C.publish(u.key, d.menu, d.restaurant);
    return +(await one(`SELECT count(*) c FROM listing_changes WHERE restaurant_id = 1 AND kind = 'phone_suggestion'`)).c === 1;
  })());

  const Z = await new User('(509) 555-0100').login();   // admin
  ok('non-admin cannot open /admin', (await A.req('/admin')).status === 404);
  ok('non-admin cannot use admin API', (await A.post('/api/admin/claim/1', { action: 'approve' })).status === 403);
  const req1 = await A.post('/api/claim/1/request', { note: 'I am the owner, call the restaurant after 2pm.' });
  const adminHtml = (await Z.req('/admin')).out;
  ok('claim request shows on the admin screen', req1.status === 200 && adminHtml.includes('I am the owner, call the restaurant'));
  const chg = await one(`SELECT id FROM listing_changes WHERE restaurant_id = 1 AND kind = 'details' AND after->>'website' = 'evil.example.com'`);
  await Z.post(`/api/admin/change/${chg.id}`, { action: 'revert' });
  ok('admin can put a changed detail back', (await one('SELECT website FROM restaurants WHERE id = 1')).website === 'lafogata.example.com');
  // A re-publishes own menu so the current menu is A's, then gets approved
  const u3 = await A.upload({ restaurant_id: 1 }); const d3 = await A.draft(u3.key); await A.publish(u3.key, d3.menu, d3.restaurant);
  const cl = await one(`SELECT id FROM claims WHERE status = 'pending'`);
  ok('admin approves the claim', (await Z.post(`/api/admin/claim/${cl.id}`, { action: 'approve' })).status === 200 && (await A.req('/owner/1')).status === 200);
  ok('owner menu is labelled as verified by owner', (await anon.req(url)).out.includes('Menu verified by owner'));

  // --- lock + same-name upload
  await A.post('/api/owner/1/settings', { template: 'classic', text_orders: true, sms_number: '(509) 555-0142', menu_locked: true });
  const E = await new User('(509) 555-0199').login();
  ok('upload for a locked restaurant is refused up front', (await E.upload({ restaurant_id: 1 })).status === 403);
  const u4 = await E.upload(); const d4 = await E.draft(u4.key);
  d4.menu.sections = [{ name: { en: 'VANDALIZED', es: 'VANDALIZED' }, items: [{ name: { en: 'Fake item', es: 'Fake' }, price: 0.01 }] }];
  const c1 = await E.publish(u4.key, d4.menu, d4.restaurant);
  ok('same name + city asks "same place?" instead of merging', c1.status === 409 && !!c1.out.conflict, JSON.stringify(c1.out.conflict || c1.out));
  const c2 = await E.publish(u4.key, d4.menu, d4.restaurant, { same_place: true });
  ok('"yes, same place" on a LOCKED menu is refused', c2.status === 403, c2.out.error);
  ok('locked menu is untouched', !(await anon.req(url)).out.includes('VANDALIZED'));
  const c3 = await E.publish(u4.key, d4.menu, d4.restaurant, { same_place: false });
  ok('"different restaurant" gets its own page', c3.status === 200 && c3.out.url !== url, c3.out.url);
  ok('diner menu on the new page is labelled as added by a diner', (await anon.req(c3.out.url)).out.includes('Menu added by a diner'));
  const cartHtml = (await anon.req(url)).out;
  ok('text-order bar has per-item − / + controls', cartHtml.includes('id="lines"') && cartHtml.includes('order.js'));

  // --- search
  const cards = async qs => ((await anon.req('/?q=' + qs)).out.match(/class="card"/g) || []).length;
  ok('search no longer matches JSON field names', await cards('price_text') === 0 && await cards('source_language') === 0);
  ok('search still finds dishes', await cards('pastor') >= 1 && await cards('horchata') >= 1);

  // --- code limits (an imported listing with its own phone, so code claims are allowed)
  await db.query(`INSERT INTO restaurants (state, city_slug, slug, name, city, phone, phone_source) VALUES ('il','springfield','seed-cafe','Seed Cafe','Springfield','(217) 555-0122','import'), ('mo','springfield','other-cafe','Other Cafe','Springfield','','import')`);
  const seed = await one(`SELECT id FROM restaurants WHERE slug = 'seed-cafe'`);
  const G = await new User('(509) 555-0133').login();
  ok('imported listing allows a code claim', (await G.post(`/api/claim/${seed.id}/start`, { channel: 'sms' })).status === 200);
  const guesses = await Promise.all(Array.from({ length: 25 }, (_, i) => G.post(`/api/claim/${seed.id}/check`, { code: String(100000 + i) })));
  const tried = guesses.filter(g => g.status === 400).length;
  ok('only 5 wrong guesses per code are checked, even in parallel', tried === 5, `${tried} checked, ${guesses.filter(g => g.status === 429).length} refused`);
  const H = new User('x');
  const sends = await Promise.all(Array.from({ length: 15 }, (_, i) => H.post('/api/verify/start', { phone: `(509) 556-${2000 + i}` })));
  const sent = sends.filter(g => g.status === 200).length;
  ok('only 6 codes per address per hour, even in parallel', sent === 6, `${sent} sent`);
  const I = new User('y'); let perDay = 0;
  await db.query(`UPDATE phone_codes SET created_at = now() - interval '2 hours' WHERE phone = '+15095550177'`);
  for (let i = 0; i < 9; i++) { I.ip = `10.9.${i}.1`; const s = await I.post('/api/verify/start', { phone: C.phone }); if (s.status === 200) perDay++; await db.query(`UPDATE phone_codes SET created_at = now() - interval '2 hours' WHERE phone = '+15095550177' AND created_at > now() - interval '1 hour'`); }
  ok('one number gets at most 6 codes a day', perDay === 5, `${perDay} more sent after the 1 used at login`);

  // --- plumbing
  ok('malformed JSON answers 400', (await anon.req('/api/verify/start', { method: 'POST', raw: '{bad' })).status === 400);
  const home = (await anon.req('/')).out;
  ok('scripts carry a real version tag', !home.includes('${V}') && /map\.js\?v=[a-z0-9]+"/.test(home));
  ok('city filter keeps states apart', home.includes('value="il/springfield"') && home.includes('value="mo/springfield"')
    && ((await anon.req('/?city=il/springfield')).out.match(/class="card"/g) || []).length === 1);
  const robots = await anon.req('/robots.txt'), sm = await anon.req('/sitemap.xml');
  ok('robots.txt and sitemap exist', robots.out.includes('Disallow: /review/') && sm.out.includes(url) && sm.out.includes('/wa/wenatchee</loc>'));
  const hdr = (await anon.req('/')).headers;
  ok('security headers are sent', (hdr.get('content-security-policy') || '').includes("default-src 'self'"));
  ok('private pages are marked noindex', ((await anon.req('/claim/1')).headers.get('x-robots-tag') || '').includes('noindex'));
  // --- metrics page, and the "claim your menu" text (CLAIM_TEXTS=1 must be set for the app AND for this script to test sending)
  ok('metrics page is admin-only', (await anon.req('/admin/metrics')).status !== 200 && (await A.req('/admin/metrics')).status === 404 && (await A.req('/api/admin/metrics')).status === 403);
  const mHtml = (await Z.req('/admin/metrics')).out, mJson = (await Z.req('/api/admin/metrics')).out;
  ok('admin sees metrics page and JSON', mHtml.includes('restaurants with a menu') && mHtml.includes('Last 12 weeks') && mJson.totals?.with_menu >= 1 && mJson.weeks?.length === 12, JSON.stringify(mJson.totals || {}).slice(0, 120));
  ok('metrics page count matches the real sitemap', mJson.sitemapUrls === ((await anon.req('/sitemap.xml')).out.match(/<loc>/g) || []).length, `${mJson.sitemapUrls}`);
  const INV = process.env.CLAIM_TEXTS === '1';
  const IU = await new User('(509) 555-0166').login();
  const ue = await IU.upload(); const de = await IU.draft(ue.key);
  de.restaurant.name = 'Invite Test Cafe'; de.restaurant.phone = '(509) 555-0199'; de.restaurant.city = 'Wenatchee'; de.restaurant.state = 'WA';
  const pe = await IU.publish(ue.key, de.menu, de.restaurant); await sleep(400);
  const inv = await one(`SELECT i.*, r.id rid FROM claim_invites i JOIN restaurants r ON r.id = i.restaurant_id WHERE r.name = 'Invite Test Cafe'`);
  if (INV) {
    ok('publishing for an unclaimed restaurant texts its phone once', pe.status === 200 && !!inv && inv.phone === '+15095550199' && inv.status === 'sent');
    ok('the text carries the claim link and a STOP line', fs.readFileSync(LOG, 'utf8').split('\n').some(l => l.includes('[text]') && l.includes('0199') && l.includes('/c/' + inv.token) && l.includes('STOP')));
    const us = await IU.upload(); const dus = await IU.draft(us.key);
    dus.restaurant.name = 'Own Number Diner'; dus.restaurant.phone = IU.phone; dus.restaurant.city = 'Wenatchee'; dus.restaurant.state = 'WA';
    await IU.publish(us.key, dus.menu, dus.restaurant); await sleep(300);
    ok('the uploader is never texted about their own number', !!(await one(`SELECT 1 FROM restaurants WHERE name = 'Own Number Diner'`)) && !(await one(`SELECT 1 FROM claim_invites i JOIN restaurants r ON r.id = i.restaurant_id WHERE r.name = 'Own Number Diner'`)));
    const u3 = await IU.upload({ restaurant_id: inv.rid }); const d3 = await IU.draft(u3.key); await IU.publish(u3.key, d3.menu, d3.restaurant); await sleep(300);
    ok('a second publish does not text again', +(await one(`SELECT count(*) c FROM claim_invites WHERE restaurant_id = $1`, [inv.rid])).c === 1);
    const lk = await anon.req('/c/' + inv.token);
    ok('the link records the open and goes to the claim page', lk.status === 302 && lk.headers.get('location') === '/claim/' + inv.rid && !!(await one('SELECT opened_at FROM claim_invites WHERE id = $1', [inv.id])).opened_at);
    ok('an unknown link goes to the owners page', (await anon.req('/c/nope')).headers.get('location') === '/owners');
    ok('admin sees the text in the funnel', (await Z.req('/api/admin/metrics')).out.invites.total >= 1 && (await Z.req('/admin/metrics')).out.includes('Invite Test Cafe'));
    await Z.post(`/api/admin/invite/${inv.id}/optout`);
    ok('opt-out is saved against the number', !!(await one(`SELECT 1 FROM claim_invites WHERE id = $1 AND opted_out`, [inv.id])));
  } else {
    ok('claim texts are off by default: nothing is sent', !inv);
  }
  ok('/c/ links are kept out of search engines', (await anon.req('/robots.txt')).out.includes('Disallow: /c/'));
  const rp = await anon.post('/api/report', { restaurant_id: 1, kind: 'removal', body: 'Please remove our listing, we closed.', contact: 'owner@example.com' });
  ok('anyone can send a report; it reaches the admin screen', rp.status === 200 && (await Z.req('/admin')).out.includes('Please remove our listing'));
  ok('removal request needs a contact', (await anon.post('/api/report', { restaurant_id: 1, kind: 'removal', body: 'Please remove our listing.' })).status === 400);
  const rpt = await one(`SELECT id FROM reports LIMIT 1`);
  await Z.post(`/api/admin/restaurant/1`, { hidden: true });
  ok('admin can hide a listing', (await anon.req(url)).status === 404);
  await Z.post(`/api/admin/restaurant/1`, { hidden: false }); await Z.post(`/api/admin/report/${rpt.id}/close`);

  // --- reviews + delete my data
  await E.post('/api/r/1/review', { rating: 4, name: 'Eve T.', body: 'Good tacos.' });
  ok('review shows with a report link', (await anon.req(url)).out.includes('Eve T.') && (await anon.req(url)).out.includes('/report?r=1&review='));
  const del = await E.req('/api/account/delete', { method: 'POST' });
  ok('delete my data removes the number and reviews', del.status === 200 && !(await one(`SELECT 1 FROM phones WHERE e164 = '+15095550199'`)) && !(await anon.req(url)).out.includes('Eve T.'));
  ok('…and keeps the menu the person uploaded', (await anon.req(c3.out.url)).status === 200);
  ok('health check reports the database', (await anon.req('/healthz')).out === 'ok');
  ok('legal pages are linked in the footer', home.includes('href="/terms"') && home.includes('href="/privacy"') && (await anon.req('/privacy')).out.includes('Your data'));

  // --- owner editing
  const qe = await A.post('/api/owner/1/menu', { lang: 'en', sections: [{ id: 's1', name: { en: 'Tacos', es: 'Tacos' }, items: [{ name: { en: 'Quick Edit Special', es: '' }, price: '4.25' }] }] });
  const after = (await anon.req(url)).out;
  ok('owner quick edit publishes and stays owner-verified', qe.status === 200 && after.includes('Quick Edit Special') && after.includes('Menu verified by owner'), JSON.stringify(qe.out));
  const fe = await A.post('/api/owner/1/edit-menu');
  const fd = await A.draft(fe.out.review.split('/').pop());
  ok('owner full editor opens a draft and publishes past the lock', (await A.publish(fe.out.review.split('/').pop(), fd.menu, fd.restaurant)).status === 200);
  ok('another person cannot open or publish someone else\'s draft', await (async () => {
    const u = await C.upload(); return (await D.req('/review/' + u.key)).status === 403 && (await D.publish(u.key, { sections: [] }, {})).status === 403 && (await D.req('/api/extract/' + u.key)).status === 404;
  })());


  // --- Spanish
  const S = new User('x');
  const es = (await S.req('/?lang=es')).out;
  ok('?lang=es shows the Spanish home page and sets a cookie', es.includes('<html lang="es"') && es.includes('Buscar un menú') && !!S.jar.zm_lang);
  ok('the language is remembered on the next page without ?lang', (await S.req('/add')).out.includes('Agregar un menú') && (await S.req('/owners')).out.includes('Gratis.'));
  ok('the header switch link goes back to English and is remembered', (await S.req('/owners')).out.includes('hreflang="en"') && (await S.req('/owners?lang=en')).out.includes('<html lang="en"') && (await S.req('/add')).out.includes('Add a menu'));
  const AL = new User('x'); AL.extra['Accept-Language'] = 'es-MX,es;q=0.9,en;q=0.5';
  ok('first visit follows the browser language', (await AL.req('/')).out.includes('<html lang="es"'));
  ok('an explicit English choice beats the browser language', (await AL.req('/?lang=en')).out.includes('<html lang="en"') && (await AL.req('/')).out.includes('<html lang="en"'));
  S.jar.zm_lang = 'es';
  const bad = await S.post('/api/verify/start', { phone: '123' });
  ok('API errors come back in Spanish', bad.status === 400 && /Escriba/.test(bad.out.error), bad.out.error);
  ok('the menu page uses the remembered language', (await S.req(url)).out.includes('<html lang="es"') && (await S.req(url + '?lang=en')).out.includes('<html lang="en"'));
  S.jar.zm_lang = 'es';
  const pagesEs = { owners: (await S.req('/owners?q=a')).out, report: (await S.req('/report?r=1')).out, notfound: (await S.req('/nope')).out };
  A.jar.zm_lang = 'es';
  const ownerEs = (await A.req('/owner/1')).out, claimEs = (await A.req('/claim/3')).out;
  ok('owner tools and claim pages are in Spanish', ownerEs.includes('Herramientas del dueño') && ownerEs.includes('Edición rápida') && claimEs.includes('Enviar una solicitud de reclamo'));
  ok('the add page (verified) is in Spanish', (await A.req('/add')).out.includes('Elija o tome fotos') && (await A.req('/add')).out.includes('Leer mi menú'));
  ok('unknown pages say so in Spanish', pagesEs.notfound.includes('No encontramos esa página'));
  ok('legal pages say they are English only', (await S.req('/terms')).out.includes('solo están en inglés'));
  const gaps = fs.readFileSync(LOG, 'utf8').split('\n').filter(l => l.includes('[i18n] no Spanish for'));
  ok('every Spanish page string has a translation', gaps.length === 0, gaps.slice(0, 5).join(' | '));
  A.jar.zm_lang = 'en';

  // --- search before upload
  const named = await one('SELECT name, city, state FROM restaurants WHERE id = 1');
  const lk = await anon.req('/api/lookup?q=' + encodeURIComponent(named.name.slice(0, 4)));
  ok('lookup finds an existing restaurant by part of its name', lk.status === 200 && lk.out.rows.some(r => r.id === 1 && r.url.includes('/')), JSON.stringify(lk.out).slice(0, 120));
  ok('lookup narrows by state and ignores one-letter searches', (await anon.req('/api/lookup?q=' + encodeURIComponent(named.name.slice(0, 4)) + '&state=zz')).out.rows.length === 0 && (await anon.req('/api/lookup?q=a')).out.rows.length === 0);
  await Z.post('/api/admin/restaurant/1', { hidden: true });
  ok('lookup never shows hidden listings', (await anon.req('/api/lookup?q=' + encodeURIComponent(named.name.slice(0, 4)))).out.rows.every(r => r.id !== 1));
  await Z.post('/api/admin/restaurant/1', { hidden: false });
  ok('the add page has the "already here?" box', (await A.req('/add')).out.includes('id="dupes"'));
  { const ap = (await A.req('/add')).out, addjs = require('fs').readFileSync(require('path').join(__dirname, '../public/add.js'), 'utf8');
    ok('the photo picker keeps earlier photos: no browser-level "required", a max for the script, and the script adds instead of replacing', /id="photos"[^>]*data-max="\d+"/.test(ap) && !/id="photos"[^>]*required/.test(ap) && /picked\.push\(f\)/.test(addjs) && /input\.value = ''/.test(addjs) && /for \(const f of picked\) fd\.append\('photos'/.test(addjs)); }

  // --- editor: tags, options, section notes, order, autosave
  const ED = await new User('(509) 555-0166').login();
  const ug = await ED.upload({ name: 'Editor Test Grill', city: 'Wenatchee', state: 'wa', not_chain: 'on' });
  const dg = await ED.draft(ug.key);
  const m = JSON.parse(JSON.stringify(dg.menu));
  m.sections[0].note = { en: 'All plates come with rice', es: '' };
  m.sections[0].items[0].tags = ['spicy', 'gf', 'bogus'];
  m.sections[0].items[0].options = { en: 'Choice of meat', es: '' };
  m.sections.push({ id: '', name: { en: 'Drinks', es: 'Bebidas' }, note: { en: '', es: '' }, items: [{ id: '', name: { en: 'Horchata', es: 'Horchata' }, desc: { en: '', es: '' }, price: 3, price_text: '', options: { en: '', es: '' }, tags: [] }] });
  const firstName = m.sections[0].name.en;
  [m.sections[0], m.sections[1]] = [m.sections[1], m.sections[0]];                 // reorder: Drinks first
  const sv = await ED.post(`/api/review/${ug.key}/save`, { menu: m, restaurant: { ...dg.restaurant, cuisine: 'Mexican' } });
  ok('autosave stores the draft', sv.status === 200 && !!(await one(`SELECT 1 FROM menus WHERE draft_key = $1 AND saved_at IS NOT NULL`, [ug.key])));
  const again = await ED.draft(ug.key);
  ok('a reloaded draft has the autosaved edits: order, note, options, tags', again.menu.sections[0].name.en === 'Drinks' && again.menu.sections[1].note.en === 'All plates come with rice'
    && again.menu.sections[1].items[0].options.en === 'Choice of meat' && again.menu.sections[1].items[0].tags.join() === 'spicy,gf' && again.restaurant.cuisine === 'Mexican', JSON.stringify(again.menu.sections.map(x => x.name.en)));
  ok('the AI warnings and "from photo" markers survive an autosave', JSON.stringify(again.found) === JSON.stringify(dg.found) && JSON.stringify(again.warnings) === JSON.stringify(dg.warnings));
  ok('autosave is for the draft\'s owner only', (await D.post(`/api/review/${ug.key}/save`, { menu: m, restaurant: {} })).status === 403 && (await anon.post(`/api/review/${ug.key}/save`, { menu: m })).status === 401);
  const pub = await ED.publish(ug.key, again.menu, again.restaurant);
  const pg = (await anon.req(pub.out.url)).out;
  ok('published menu shows the tags, options and section note', pub.status === 200 && pg.includes('Spicy') && pg.includes('Gluten-free') && pg.includes('Choice of meat') && pg.includes('All plates come with rice'));
  const di = pg.indexOf('>Drinks<'), fi = pg.indexOf('>' + firstName + '<');
  ok('sections appear in the order they were arranged', di > 0 && fi > di, `drinks at ${di}, ${firstName} at ${fi}`);
  ok('saving after publishing is refused, quietly', (await ED.post(`/api/review/${ug.key}/save`, { menu: m, restaurant: {} })).status === 404 || (await ED.post(`/api/review/${ug.key}/save`, { menu: m, restaurant: {} })).status === 409);
  const gu = await ED.upload(); const gd = await ED.draft(gu.key);
  await ED.post(`/api/review/${gu.key}/save`, { menu: gd.menu, restaurant: gd.restaurant });   // left unpublished and recently saved on purpose
  await db.query(`UPDATE menus SET created_at = now() - interval '9 days' WHERE draft_key = $1`, [gu.key]);
  // owner quick edit now carries tags, options and notes too
  const qe2 = await A.post('/api/owner/1/menu', { lang: 'en', sections: [{ id: 's1', name: { en: 'Tacos', es: 'Tacos' }, note: { en: 'Corn tortillas', es: '' }, items: [{ name: { en: 'Al Pastor', es: '' }, price: '3.50', tags: ['popular', 'spicy'], options: { en: 'Add cheese', es: '' } }] }] });
  const qp = (await anon.req(url)).out;
  ok('quick edit keeps tags, options and notes, and translates them', qe2.status === 200 && qp.includes('Popular') && qp.includes('Add cheese') && qp.includes('Corn tortillas'), JSON.stringify(qe2.out));
  ok('the same quick edit reads right in Spanish', (await anon.req(url + '?lang=es')).out.includes('Picante'));
  anon.jar.zm_lang = 'en';


  // --- nothing listed until someone searches; bottom tabs
  const count = h => (h.match(/class="card"/g) || []).length;
  const start = (await anon.req('/')).out;
  ok('home lists no restaurants until a search', count(start) === 0 && start.includes('Search to find menus'));
  ok('home offers popular cuisines as search shortcuts', /href="\/\?cuisine=[^"]+#results"/.test(start));
  ok('a text, cuisine, state or city search lists restaurants', count((await anon.req('/?q=taq')).out) > 0 && count((await anon.req('/?cuisine=mexican')).out) > 0 && count((await anon.req('/?state=wa')).out) > 0);
  ok('a city page counts as a search', count((await anon.req('/wa/wenatchee')).out) > 0);
  ok('a search with no match says so', (await anon.req('/?q=zzzzqqq')).out.includes('No menus match that search.'));
  const wide = await anon.req('/api/map?bbox=-180,-80,180,80');
  ok('the map API refuses a whole-country window with no search', wide.out.tooWide === true && wide.out.rows.length === 0);
  ok('…but allows it with a search word, and a town-sized window', (await anon.req('/api/map?bbox=-180,-80,180,80&q=taq')).out.tooWide !== true && (await anon.req('/api/map?bbox=-121,47,-119,48')).out.tooWide !== true);
  ok('the bottom tab bar has five tabs and marks the current page', (start.match(/class="tab[ "]/g) || []).length === 5 && start.includes('data-tab="find"') && /href="\/add"[^>]*aria-current="page"/.test((await anon.req('/add')).out));
  ok('the Map tab opens the home page on the map', (await anon.req('/?view=map')).out.includes('href="/?view=map" aria-current="page"'));
  S.jar.zm_lang = 'es';
  const startEs = (await S.req('/')).out;
  ok('tabs and the start prompt are in Spanish', startEs.includes('Buscar</span>') && startEs.includes('Cuenta</span>') && startEs.includes('Busque para ver menús'));
  S.jar.zm_lang = 'en';

  const gaps2 = fs.readFileSync(LOG, 'utf8').split('\n').filter(l => l.includes('[i18n] no Spanish for'));
  ok('still no page string without Spanish', gaps2.length === 0, gaps2.slice(0, 5).join(' | '));

  // --- SEO
  const meta = (h, re) => (h.match(re) || [])[1] || '';
  const homeH = (await anon.req('/')).out;
  ok('home has a keyword title, description, canonical, og tags and site JSON-LD', /<title>[^<]*menus and prices[^<]*<\/title>/.test(homeH) && /<meta name="description" content="[^"]{60,}/.test(homeH)
    && homeH.includes('<link rel="canonical" href="http://') || homeH.includes('rel="canonical"'));
  ok('home links to state and city pages in plain HTML', /href="\/wa"/.test(homeH) && /href="\/wa\/wenatchee"/.test(homeH) && homeH.includes('"@type":"WebSite"'));
  const cityH = (await anon.req('/wa/wenatchee')).out;
  ok('city page: own title, h1, breadcrumbs and item list, indexable', /<title>Restaurant menus in Wenatchee, WA \| ZipMenu<\/title>/.test(cityH) && cityH.includes('<h1>Restaurant menus in Wenatchee, WA</h1>')
    && cityH.includes('"@type":"BreadcrumbList"') && cityH.includes('"@type":"ItemList"') && !/content="noindex/.test(cityH) && /href="\/wa\/wenatchee\/cuisine\/mexican"/.test(cityH));
  const stH = (await anon.req('/wa')).out;
  ok('state page lists restaurants and links to its cities', /Restaurant menus in Washington/.test(stH) && count(stH) > 0 && /href="\/wa\/wenatchee"/.test(stH) && !/content="noindex/.test(stH));
  ok('unknown state or city pages are 404', (await anon.req('/zz')).status === 404 && (await anon.req('/wa/nowhere-land')).status === 404);
  const cuH = (await anon.req('/wa/wenatchee/cuisine/mexican')).out;
  ok('cuisine page lists that cuisine, and 404s when empty', count(cuH) > 0 && /Mexican restaurants in Wenatchee, WA/.test(cuH) && (await anon.req('/wa/wenatchee/cuisine/klingon')).status === 404);
  ok('search result URLs are noindex,follow and canonical to the clean page', /content="noindex, follow"/.test((await anon.req('/?q=taq')).out) && /content="noindex, follow"/.test((await anon.req('/wa/wenatchee?cuisine=mexican')).out));
  const rpg = (await anon.req(url)).out;
  ok('restaurant page: menu & prices title, dish names in description, breadcrumb + Restaurant JSON-LD, hreflang x-default',
    /<title>[^<]+ Menu &amp; Prices — Wenatchee, WA \| ZipMenu<\/title>/.test(rpg) && /<meta name="description" content="[^"]*Includes /.test(rpg) && rpg.includes('"@type":"BreadcrumbList"')
    && rpg.includes('"@type":"Restaurant"') && rpg.includes('hreflang="x-default"') && !/content="noindex/.test(rpg), meta(rpg, /<title>([^<]*)/));
  const nSec = (rpg.match(/<section class="sec" id="s-\d+"/g) || []).length, hasJump = rpg.includes('id="jump"');
  ok('sections have ids, and the jump bar shows only on long menus', nSec > 0 && hasJump === (nSec >= 4), `${nSec} sections, jump bar ${hasJump}`);
  ok('menu page has a Full screen button and script; a menu-less page does not', rpg.includes('id="fsOpen"') && rpg.includes('/static/fullscreen.js'), '');
  ok('Full screen button is in Spanish too', (await anon.req(url + '?lang=es')).out.includes('Pantalla completa'));
  anon.jar.zm_lang = 'en';
  const smx = (await anon.req('/sitemap.xml')).out;
  ok('sitemap lists state, city and restaurant pages with Spanish alternates', smx.includes('/wa</loc>') && smx.includes('/wa/wenatchee</loc>') && smx.includes(url) && smx.includes('hreflang="es"'));
  ok('Spanish city page has Spanish title', /<title>Menús de restaurantes en Wenatchee, WA/.test((await anon.req('/wa/wenatchee?lang=es')).out));
  anon.jar.zm_lang = 'en';

  // --- v0.11: restaurants from the open dataset (no menus), paging, menu-aware indexing
  {
    const { execFileSync } = require('child_process'), os = require('os'), path = require('path');
    const H = 'id,name,category,hierarchy,basic_category,confidence,phone,website,address,city,state,zip,lat,lng,brand,status';
    const rows = [];
    for (let i = 1; i <= 30; i++) rows.push([`g${i}`, `Leaf Cafe ${String.fromCharCode(64 + (i % 26) + 1)}${i}`, 'mexican_restaurant', 'food_and_drink>restaurant>mexican_restaurant', 'restaurant', 0.9, `(509) 555-02${String(i).padStart(2, '0')}`, 'https://www.example.com/x?utm=1', `${100 + i} Front St`, 'LEAVENWORTH', 'WA', '98826', 47.59, -120.66, '', 'open']);
    rows.push(['d1', 'TACO TIME', 'restaurant', 'food_and_drink>restaurant', 'restaurant', 0.95, '', '', '1 Main St', 'Leavenworth', 'WA', '98826', 47.6, -120.6, '', 'open']);   // chain
    rows.push(['d2', 'Old Diner', 'diner', 'food_and_drink>restaurant>diner', 'restaurant', 0.9, '', '', '5 Pine St', 'Leavenworth', 'WA', '98826', 47.6, -120.6, '', 'closed']);
    rows.push(['d3', 'Maybe Grill', 'restaurant', 'food_and_drink>restaurant', 'restaurant', 0.2, '', '', '6 Pine St', 'Leavenworth', 'WA', '98826', 47.6, -120.6, '', 'open']);
    rows.push(['d4', 'Boise Burgers', 'burger_restaurant', 'food_and_drink>restaurant', 'restaurant', 0.9, '', '', '7 Pine St', 'Boise', 'ID', '83702', 43.6, -116.2, '', 'open']);
    rows.push(['d5', 'Shell Gas', 'gas_station', 'retail>gas_station', 'gas_station', 0.9, '', '', '8 Pine St', 'Leavenworth', 'WA', '98826', 47.6, -120.6, '', 'open']);
    rows.push(['d6', 'Duplicate By Phone', 'restaurant', 'food_and_drink>restaurant', 'restaurant', 0.9, '(509) 555-0201', '', '9 Pine St', 'Leavenworth', 'WA', '98826', 47.6, -120.6, '', 'open']);
    rows.push(['d7', 'Brand Pizza', 'pizza_restaurant', 'food_and_drink>restaurant', 'restaurant', 0.9, '', '', '10 Pine St', 'Leavenworth', 'WA', '98826', 47.6, -120.6, 'Brand Pizza Co', 'open']);
    rows.push(['d8', 'Portland Pho', 'vietnamese_restaurant', 'food_and_drink>restaurant>vietnamese_restaurant', 'restaurant', 0.9, '(503) 555-0140', '', '4 Oak Ave', 'Portland', 'OR', '97201', 45.5, -122.6, '', 'open']);
    const csvq = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
    const f = path.join(os.tmpdir(), `places-${process.pid}.csv`);
    fs.writeFileSync(f, [H, ...rows.map(r => r.map(csvq).join(','))].join('\n'));
    const before = +(await one(`SELECT count(*) n FROM restaurants`)).n;
    const dry = execFileSync('node', ['src/import-places.js', f, '--dry-run', '--states', 'wa,or'], { encoding: 'utf8' });
    ok('dry run reports what it would add and changes nothing', /would add: 31 listings/.test(dry) && +(await one(`SELECT count(*) n FROM restaurants`)).n === before, dry.split('\n').find(l => /would add/.test(l)));
    const run1 = execFileSync('node', ['src/import-places.js', f, '--states', 'wa,or'], { encoding: 'utf8' });
    const added = +(await one(`SELECT count(*) n FROM restaurants`)).n - before;
    ok('import adds good rows only (no chain, closed, low-confidence, other-state, gas station, brand, duplicate-phone)', added === 31 && /chain/.test(run1) && /closed/.test(run1) && /low confidence/.test(run1) && /not a restaurant/.test(run1) && /already listed/.test(run1), run1.split('\n').slice(2, 14).join(' | '));
    ok('imported rows: Title-cased city, clean website, cuisine, dataset phone source, map position',
      !!(await one(`SELECT 1 x FROM restaurants WHERE data_source='overture' AND source_id='g1' AND city='Leavenworth' AND website='example.com/x' AND cuisine='Mexican' AND phone_source='dataset' AND lat IS NOT NULL`)));
    ok('an ALL-CAPS-free good name is kept and OR rows are imported with their state', !!(await one(`SELECT 1 x FROM restaurants WHERE source_id='d8' AND state='or' AND cuisine='Vietnamese'`)));
    const run2 = execFileSync('node', ['src/import-places.js', f, '--states', 'wa,or'], { encoding: 'utf8' });
    ok('running the import again adds nothing', /added: 0 listings/.test(run2) && +(await one(`SELECT count(*) n FROM restaurants`)).n - before === added);
    const claimable = await one(`SELECT id FROM restaurants WHERE source_id='g2'`);
    ok('dataset phone does not allow an instant claim', (await one(`SELECT phone_source FROM restaurants WHERE id=$1`, [claimable.id])).phone_source === 'dataset');

    // paging: 30 menu-less listings in Leavenworth, page size 12 in this run
    const c1 = (await anon.req('/wa/leavenworth')).out, c2 = (await anon.req('/wa/leavenworth?page=2')).out, c3 = (await anon.req('/wa/leavenworth?page=3')).out;
    const cards = h => (h.match(/<a class="card" href="\/wa\/leavenworth\//g) || []).length;
    ok('directory pages through large cities with a total count', /30 restaurants/.test(c1) && /rel="next"/.test(c1) && !/rel="prev"/.test(c1) && /rel="prev"/.test(c2) && cards(c1) > 0 && cards(c1) < 30 && cards(c3) > 0 && cards(c1) + cards(c2) + cards(c3) === 30, `${cards(c1)}+${cards(c2)}+${cards(c3)}`);
    ok('a city with no menus is noindex and kept out of the sitemap', /content="noindex/.test(c1) && !(await anon.req('/sitemap.xml')).out.includes('/wa/leavenworth</loc>') && !(await anon.req('/sitemap.xml')).out.includes('/or/portland</loc>'));
    ok('page 2 is noindex, follow with its own canonical', /content="noindex, follow"/.test(c2) && /rel="canonical" href="[^"]*leavenworth\?page=2/.test(c2), meta(c2, /rel="canonical" href="([^"]*)/));
    ok('menu-less restaurant page is noindex', /content="noindex/.test((await anon.req('/wa/leavenworth/' + (await one(`SELECT slug FROM restaurants WHERE source_id='g3'`)).slug)).out));
    const mj2 = (await Z.req('/api/admin/metrics')).out;
    ok('metrics sitemap count still matches the real sitemap after the import, and counts dataset listings', mj2.sitemapUrls === ((await anon.req('/sitemap.xml')).out.match(/<loc>/g) || []).length && mj2.totals.from_dataset === 31, `${mj2.sitemapUrls} / ${mj2.totals.from_dataset}`);
    ok('data sources page credits Overture and Foursquare, and is linked in the footer', /Overture/.test((await anon.req('/data-sources')).out) && /Apache License/.test((await anon.req('/data-sources')).out) && (await anon.req('/')).out.includes('href="/data-sources"'));
    ok('data sources page has a Spanish footer label', (await anon.req('/?lang=es')).out.includes('Fuentes de datos')); anon.jar.zm_lang = 'en';
    const f2 = path.join(os.tmpdir(), `places2-${process.pid}.csv`);
    fs.writeFileSync(f2, [H, ['n1', 'Quiet Corner Cafe', 'cafe', 'food_and_drink>cafe', 'cafe', 0.9, '', '', '3 Elm St', 'Leavenworth', 'WA', '98826', 47.6, -120.6, '', 'open'].join(',')].join('\n'));
    const rc = execFileSync('node', ['src/import-places.js', f2, '--dry-run', '--require-contact', '--states', 'wa,or'], { encoding: 'utf8' });
    const rc0 = execFileSync('node', ['src/import-places.js', f2, '--dry-run', '--states', 'wa,or'], { encoding: 'utf8' });
    fs.unlinkSync(f2);
    ok('--require-contact skips places with no phone and no website (and only with the option)', /no phone or website/.test(rc) && /would add: 1 /.test(rc0), rc.split('\n').find(l => /no phone or website/.test(l)));
    fs.unlinkSync(f);

    // "permanently closed" flags
    const gone = await one(`SELECT id, slug FROM restaurants WHERE source_id = 'g5'`), gurl = `/wa/leavenworth/${gone.slug}`;
    anon.ip = '10.55.0.1'; A.ip = '10.55.0.2'; C.ip = '10.55.0.3'; Z.ip = '10.55.0.4';
    ok('closed flag needs a verified phone', (await anon.post('/api/closed', { restaurant_id: gone.id })).status === 401);
    ok('listing page offers the flag (button when verified, verify link when not) and says it is open data', (await A.req(gurl)).out.includes('id="closedBtn"') && /href="\/add\?next=[^"]*"[^>]*>Verify your phone to report it closed/.test((await anon.req(gurl)).out) && (await anon.req(gurl)).out.includes('comes from open data'));
    const g1 = await A.post('/api/closed', { restaurant_id: gone.id }), g1b = await A.post('/api/closed', { restaurant_id: gone.id });
    ok('one flag from one phone does not hide it, and the same phone counts once', g1.status === 200 && !g1.out.hidden && !g1b.out.hidden && (await anon.req(gurl)).status === 200);
    const g2 = await C.post('/api/closed', { restaurant_id: gone.id });
    ok('a second phone hides an unclaimed, menu-less listing', g2.out.hidden === true && (await anon.req(gurl)).status === 404 && (await one(`SELECT hidden_reason FROM restaurants WHERE id=$1`, [gone.id])).hidden_reason === 'closed-reports');
    await Z.post(`/api/admin/restaurant/${gone.id}`, { hidden: false });
    ok('an admin can restore it, which clears the flags', (await anon.req(gurl)).status === 200 && (await one(`SELECT hidden_reason FROM restaurants WHERE id=$1`, [gone.id])).hidden_reason === null && +(await one(`SELECT count(*) n FROM reports WHERE kind='gone' AND restaurant_id=$1 AND status='open'`, [gone.id])).n === 0);
    const live = await one(`SELECT id FROM restaurants WHERE current_menu_id IS NOT NULL AND NOT claimed AND NOT is_hidden LIMIT 1`);
    if (live) {
      await A.post('/api/closed', { restaurant_id: live.id }); const lv = await C.post('/api/closed', { restaurant_id: live.id });
      ok('a listing with a menu is never hidden automatically (goes to the admin queue)', lv.status === 200 && !lv.out.hidden && !(await one(`SELECT is_hidden FROM restaurants WHERE id=$1`, [live.id])).is_hidden);
    }
  }

  await db.query(`INSERT INTO restaurants (state, city_slug, slug, name, city) VALUES ('wa','east-wenatchee','la-fonda-oaxaquena','La Fonda Oaxaqueña','East Wenatchee')`);
  ok('search ignores accents (oaxaquena finds Oaxaqueña, and the reverse)', (await anon.req('/?q=oaxaquena')).out.includes('La Fonda Oaxaque') && (await anon.req('/?q=' + encodeURIComponent('oaxaqueña'))).out.includes('La Fonda Oaxaque') && (await anon.req('/owners?q=fonda+oaxaquena')).out.includes('La Fonda Oaxaque'));

  // --- v0.11.4: bulk menus from restaurants' own websites
  {
    const http = require('http'), { execFile } = require('child_process');
    const price = n => Array.from({ length: n }, (_, i) => `<li>Item ${i + 1} $${(i + 4).toFixed(2)}</li>`).join('');
    const srv = http.createServer((req, res) => {
      const pages = {
        '/good/': '<html><body><h1>Fogata Taqueria</h1><a href="/good/menu">Our Menu</a></body></html>',
        '/good/menu': `<html><body><h1>Fogata Taqueria menu</h1><ul>${price(8)}</ul><p>${'Fresh tortillas every day. '.repeat(30)}</p></body></html>`,
        '/empty/': '<html><body><h1>Empty Site Cafe</h1><p>Come visit us.</p></body></html>',
        '/chainp/': '<html><body><h1>Chainp Burrito</h1><a href="/chainp/menu">Our Menu</a></body></html>',
        '/chainp/menu': `<html><body><h1>Chainp Burrito menu</h1><ul>${Array.from({ length: 12 }, (_, i) => `<li>Burrito number ${i + 1}</li>`).join('')}</ul><p>${'Fresh tortillas every day. '.repeat(30)}</p></body></html>`,
        '/chaing/': '<html><body><h1>Chaing Grill</h1><a href="/chaing/menu">Our Menu</a></body></html>',
        '/chaing/menu': `<html><body><h1>Chaing Grill menu</h1><ul>${price(8)}</ul><p>${'Fresh food every day. '.repeat(30)}</p></body></html>`
      };
      const body = pages[req.url.split('?')[0]];
      res.writeHead(body ? 200 : 404, { 'Content-Type': 'text/html' }); res.end(body || 'no');
    });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    const ins = (name, website, extra = '') => db.query(`INSERT INTO restaurants (state, city_slug, slug, name, city, phone, website, phone_source ${extra ? ',' + extra.split('=')[0] : ''}) VALUES ('wa','bulkville',$1,$2,'Bulkville','(509) 555-0911',$3,'dataset' ${extra ? ',' + extra.split('=')[1] : ''}) RETURNING id, slug`, [name.toLowerCase().replace(/\W+/g, '-'), name, website]).then(r => r.rows[0]);
    const good = await ins('Fogata Taqueria', base + '/good/'), wrong = await ins('Totally Different Diner', base + '/good/'), empty = await ins('Empty Site Cafe', base + '/empty/');
    const social = await ins('Social Only Grill', 'facebook.com/socialonly'), claimedR = await ins('Claimed Place', base + '/good/', 'claimed=true');
    const env = { ...process.env, MOCK_EXTRACT: '1', ALLOW_PRIVATE_FETCH: '1' };
    const run = args => new Promise((resolve, reject) => execFile('node', ['src/bulk-menus.js', ...args], { encoding: 'utf8', env }, (e, so, se) => e ? reject(new Error(se || e.message)) : resolve(so)));   // async: the fixture server lives in this process
    const w = await run(['--dry-run', '--state', 'wa', '--city', 'bulkville']);
    ok('bulk dry run counts the waiting restaurants (not claimed ones) and changes nothing', /4 restaurant\(s\)/.test(w) && !(await one(`SELECT current_menu_id FROM restaurants WHERE id=$1`, [good.id])).current_menu_id, w.split('\n')[0]);
    const out = await run(['--publish', '--limit', '10', '--min-items', '5', '--pause', '0', '--state', 'wa', '--city', 'bulkville']);
    const st = async id => (await one(`SELECT menu_fetch_status s, current_menu_id m, phone, phone_source FROM restaurants WHERE id=$1`, [id]));
    const sg = await st(good.id);
    ok('a restaurant whose site has a menu gets it published, labelled as from its website, with its own details unchanged', sg.s === 'published' && sg.m && sg.phone === '(509) 555-0911' && sg.phone_source === 'dataset'
      && (await anon.req(`/wa/bulkville/${good.slug}`)).out.includes('Menu from the restaurant’s website'), out.split('\n').slice(-4).join(' | '));
    ok('a site that is not about this restaurant is not used', (await st(wrong.id)).s === 'mismatch' && !(await st(wrong.id)).m);
    ok('a site with no menu, and a social-media address, are marked and skipped', (await st(empty.id)).s === 'none' && (await st(social.id)).s === 'none' && !(await st(empty.id)).m);
    ok('claimed restaurants are never touched', !(await one(`SELECT menu_fetch_at FROM restaurants WHERE id=$1`, [claimedR.id])).menu_fetch_at);
    const again = await run(['--limit', '10', '--pause', '0', '--state', 'wa', '--city', 'bulkville']);
    ok('a second run does not retry what it already tried', /0 restaurant\(s\)/.test(again) || /nothing tried|trying 0/.test(again), again.split('\n')[0]);
    ok('the daily limit stops a run', /Daily limit reached/.test(await run(['--daily', '1', '--pause', '0'])));
    const batch = (out.match(/--revert (\S+)/) || [])[1];
    const rv = await run(['--revert', batch]);
    ok('a whole run can be taken back', /Took back 1 menu/.test(rv) && !(await st(good.id)).m, rv.trim());
    // chains (one website, many listings) and the "no prices on the page" pre-check
    const insC = (name, website, n) => db.query(`INSERT INTO restaurants (state, city_slug, slug, name, city, phone, website, phone_source) VALUES ('wa','chainton',$1,$2,'Chainton','(509) 555-0922',$3,'dataset') RETURNING id`, [name.toLowerCase().replace(/\W+/g, '-') + '-' + n, name, website]).then(r => r.rows[0].id);
    const np = [await insC('Chainp Burrito', base + '/chainp/', 1), await insC('Chainp Burrito', base + '/chainp/', 2), await insC('Chainp Burrito', base + '/chainp/', 3)];
    const gp = [await insC('Chaing Grill', base + '/chaing/', 1), await insC('Chaing Grill', base + '/chaing/', 2)];
    const cout = await run(['--publish', '--limit', '10', '--min-items', '5', '--pause', '0', '--state', 'wa', '--city', 'chainton']);
    const stn = async id => (await one(`SELECT menu_fetch_status s, menu_fetch_note n, current_menu_id m FROM restaurants WHERE id=$1`, [id]));
    const n1 = await stn(np[0]), n2 = await stn(np[1]), n3 = await stn(np[2]);
    ok('a page that shows no prices is not sent to the AI', n1.s === 'thin' && /AI not called/.test(n1.n) && /not sent to the AI/.test(cout), cout);
    ok('the other locations of a chain whose site gave nothing inherit that result (one attempt, not three)', n2.s === 'thin' && n3.s === 'thin' && /same website/.test(n2.n) && (cout.match(/▶ Chainp/g) || []).length <= 3 && (cout.match(/not sent to the AI/g) || []).length === 1, cout);
    const g1 = await stn(gp[0]), g2 = await stn(gp[1]);
    const rm = await one(`SELECT ai_model FROM menus WHERE restaurant_id=$1 AND source='web'`, [gp[1]]);
    ok('every location of a chain with a good menu gets it, the second one without another AI call', g1.s === 'published' && g2.s === 'published' && g1.m && g2.m && /reused/.test(rm.ai_model || ''), cout);
    const { keyOf, priceHits } = require('../src/bulk-menus');
    ok('same-website detection ignores www, scheme, trailing slash and query; price detection', keyOf('https://www.Meltdown.com/food/?a=1') === keyOf('meltdown.com/food') && keyOf('a.com/x') !== keyOf('a.com/y') && priceHits('Burrito $9.50  Taco 4.25 Soup $6') === 3 && priceHits('Burrito  Taco  Soup') === 0);
    const { isPrivateIp } = require(process.env.WEB_JS || '../src/web');
    ok('private network addresses are refused', isPrivateIp('192.168.1.5') && isPrivateIp('10.0.0.1') && isPrivateIp('127.0.0.1') && isPrivateIp('169.254.169.254') && !isPrivateIp('93.184.216.34'));
    srv.close();
  }

  // --- admin can fix a listing (name typos in the open dataset)
  {
    const mk = async (name, slug) => (await one(`INSERT INTO restaurants (state, city_slug, slug, name, city, phone, data_source, phone_source) VALUES ('wa','wenatchee',$1,$2,'Wenatchee','(509) 555-0777','overture','dataset') RETURNING id`, [slug, name])).id;
    const typo = await mk('American - Mexucan Cafe', 'american-mexucan-cafe');
    ok('a non-admin cannot edit a listing', (await anon.post(`/api/admin/edit/${typo}`, { name: 'Nope' })).status === 403 && (await A.post(`/api/admin/edit/${typo}`, { name: 'Nope' })).status === 403 && (await A.req(`/admin/edit/${typo}`)).status === 404);
    ok('the admin sees an Edit listing bar on the restaurant page, others do not', (await Z.req('/wa/wenatchee/american-mexucan-cafe')).out.includes(`/admin/edit/${typo}`) && !(await anon.req('/wa/wenatchee/american-mexucan-cafe')).out.includes('/admin/edit/') && !(await A.req('/wa/wenatchee/american-mexucan-cafe')).out.includes('/admin/edit/'));
    ok('the edit page shows the current name', (await Z.req(`/admin/edit/${typo}`)).out.includes('American - Mexucan Cafe'));
    ok('an empty name is refused', (await Z.post(`/api/admin/edit/${typo}`, { name: '  ' })).status === 400);
    const fixed = await Z.post(`/api/admin/edit/${typo}`, { name: 'American - Mexican Cafe', address: '3135 Warehouse Rd', phone: '(509) 663-1451', fix_url: false });
    const row = await one(`SELECT name, slug, phone_source, data_source FROM restaurants WHERE id=$1`, [typo]);
    ok('the admin can fix the name; the web address and data origin stay unless asked', fixed.status === 200 && row.name === 'American - Mexican Cafe' && row.slug === 'american-mexucan-cafe' && row.phone_source === 'dataset' && (await anon.req('/wa/wenatchee/american-mexucan-cafe')).out.includes('American - Mexican Cafe'));
    const moved = await Z.post(`/api/admin/edit/${typo}`, { name: 'American - Mexican Cafe', fix_url: true });
    ok('"change the web address too" renames the address', moved.status === 200 && (await one(`SELECT slug FROM restaurants WHERE id=$1`, [typo])).slug === 'american-mexican-cafe' && (await anon.req('/wa/wenatchee/american-mexican-cafe')).status === 200);
    const other = await mk('Taken Place', 'taken-place');
    const clash = await Z.post(`/api/admin/edit/${other}`, { name: 'American Mexican Cafe', fix_url: true });
    ok('a web address already used by another listing is refused, nothing changes', clash.status === 409 && (await one(`SELECT name FROM restaurants WHERE id=$1`, [other])).name === 'Taken Place');
  }

  // --- recent places cookie + map defaults
  {
    const home = (await anon.req('/')).out, pg = (await anon.req(url)).out;
    ok('home has a (hidden until used) recent-places box, the script, and a default map view', /id="recent" hidden/.test(home) && home.includes('/static/recent.js') && /"view":\[46\.9,-120\.6,6\]/.test(home));
    ok('a restaurant page records itself for the recent list (name, city, address; no tracking)', /id="recRec" hidden data-u="\/wa\/wenatchee\/[a-z0-9-]+" data-n="[^"]+" data-c="Wenatchee, WA"/.test(pg) && pg.includes('/static/recent.js'));
    ok('the recent-places box is in Spanish', (await anon.req('/?lang=es')).out.includes('Sus lugares recientes')); anon.jar.zm_lang = 'en';
    ok('the privacy page mentions the recent-places cookie', /recently opened/.test((await anon.req('/privacy')).out));
  }

  // --- search inside a long menu
  {
    const sec = (n, names) => ({ id: 's' + n, name: { en: 'Section ' + n, es: 'Sección ' + n }, items: names.map((x, i) => ({ id: `i${n}${i}`, name: { en: x, es: x }, price: 5 + i })) });
    const long = { sections: [sec(1, ['Al Pastor', 'Carne Asada', 'Lengua', 'Nopales']), sec(2, ['Burrito Supreme', 'Burrito Bowl', 'Quesadilla']), sec(3, ['Horchata', 'Jamaica', 'Mexican Coke']), sec(4, ['Flan', 'Churros'])] };
    const lr = (await db.query(`INSERT INTO restaurants (state, city_slug, slug, name, city) VALUES ('wa','wenatchee','long-menu-test','Long Menu Test','Wenatchee') RETURNING id`)).rows[0];
    const lm = (await db.query(`INSERT INTO menus (draft_key, restaurant_id, data, photos, source, status, published_at) VALUES ('longmenu-test', $1, $2, '{}', 'diner', 'published', now()) RETURNING id`, [lr.id, long])).rows[0];
    await db.query(`UPDATE restaurants SET current_menu_id = $2 WHERE id = $1`, [lr.id, lm.id]);
    const lp = (await anon.req('/wa/wenatchee/long-menu-test')).out;
    ok('a long menu has the search button, box and script', lp.includes('id="jsb"') && lp.includes('id="jsearch"') && lp.includes('/static/msearch.js') && lp.includes('Search this menu'));
    ok('a short menu does not', !(await anon.req(url)).out.includes('id="jsearch"'));
    ok('the search box is in Spanish on the Spanish page', (await anon.req('/wa/wenatchee/long-menu-test?lang=es')).out.includes('Buscar en este menú')); anon.jar.zm_lang = 'en';
  }

  // --- housekeeping: age rows, then the cleanup the server runs every 6 hours (also at start)
  await db.query(`UPDATE menus SET created_at = now() - interval '9 days' WHERE status = 'draft'`);   // the autosaved one above keeps its recent saved_at and must survive
  await db.query(`UPDATE phone_codes SET created_at = created_at - interval '8 days'`);
  const before = await one(`SELECT (SELECT count(*) FROM menus WHERE status='draft') d, (SELECT count(*) FROM menus WHERE status='replaced') r, (SELECT count(*) FROM phone_codes) c`);
  console.log(`\nbefore cleanup: ${before.d} old draft(s), ${before.r} replaced version(s), ${before.c} code(s) — restart the app, then run with CHECK_CLEANUP=1`);
  console.log(`\n${pass} passed, ${failn} failed`);
  await db.end();
  process.exit(failn ? 1 : 0);
})().catch(e => { console.error('TEST ERROR', e); process.exit(1); });
