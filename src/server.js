const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');

const { q, migrate } = require('./db');
const { extractMenu, prepareImage } = require('./extract');
const { STATES, TEMPLATES, restaurantUrl } = require('./util');
const R = require('./render');
const i18n = require('./i18n');
const geo = require('./geocode');
const { publishDraft, PublishError, menuText } = require('./publish');
const invites = require('./invites');
const { sanitizeMenu, sanitizeRestaurant } = require('./menu');
const phone = require('./phone');
const reviews = require('./reviews');
const owner = require('./owner');
const admin = require('./admin');
const QR = require('qrcode');
const SITE = (process.env.PUBLIC_URL || 'https://zipmenu.com').replace(/\/$/, '');

const PORT = +process.env.PORT || 3000;
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads');
const MAX_PHOTOS = +process.env.MAX_PHOTOS || 6;
const MAX_MB = +process.env.MAX_PHOTO_MB || 15;
const TEMPLATE_IDS = new Set(TEMPLATES.map(t => t.id));

const app = express();
// How many proxies sit in front of the app: 1 = Apache only, 2 = Cloudflare + Apache.
// A wrong number makes every visitor share one address for the rate limits.
app.set('trust proxy', process.env.TRUST_PROXY === undefined ? 1 : (+process.env.TRUST_PROXY || 0));
app.disable('x-powered-by');

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdnjs.cloudflare.com https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.cartocdn.com https://tile.openstreetmap.org https://cdnjs.cloudflare.com",
  "connect-src 'self'",
  "frame-src https://challenges.cloudflare.com",
  "frame-ancestors 'self'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"
].join('; ');
const PRIVATE = /^\/(review|owner|claim|admin|account|report|api)(\/|$)/;
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': CSP });
  if (/^https:/i.test(SITE)) res.set('Strict-Transport-Security', 'max-age=15552000');
  if (PRIVATE.test(req.path) || (req.path === '/add' && req.query.next)) res.set('X-Robots-Tag', 'noindex, nofollow');
  next();
});
app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d', fallthrough: false, setHeaders: res => res.set('X-Robots-Tag', 'noindex') }));
app.use(i18n.middleware);   // picks English or Spanish for every page and API message below

const send = (res, { status, html }) => res.status(status).type('html').send(html);
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Directory ----------
function readFilters(src, fixed = {}) {
  let state = String(fixed.state || src.state || '').toLowerCase().slice(0, 2);
  let city = String(fixed.city || src.city || '').toLowerCase().slice(0, 84);
  // The city menu sends "wa/wenatchee" so Springfield, IL and Springfield, MO stay apart
  if (city.includes('/')) { const [s, c] = city.split('/'); if (STATES[s]) state = s; city = c || ''; }
  return {
    q: String(src.q || '').trim().slice(0, 80),
    state, city: city.slice(0, 80),
    cuisine: String(src.cuisine || '').toLowerCase().slice(0, 40)
  };
}

// One search used by the list, the map and the map API. bbox = [west, south, east, north]
// Accent-insensitive matching: "oaxaquena" finds "Oaxaqueña", "cafe" finds "Café"
const foldJs = v => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const SQLFOLD = x => `translate(lower(${x}),'áàâäãåéèêëíìîïóòôöõúùûüñç','aaaaaaeeeeiiiiooooouuuunc')`;
async function search(f, bbox, limit = 60, offset = 0) {
  const like = '%' + foldJs(f.q).replace(/[%_\\]/g, '\\$&') + '%';
  const b = bbox || [null, null, null, null];
  const { rows } = await q(
    `SELECT r.id, r.slug, r.name, r.city, r.city_slug, r.state, r.cuisine, r.claimed, r.lat, r.lng, r.updated_at,
            m.published_at, rv.avg_rating, rv.review_count
     FROM restaurants r LEFT JOIN menus m ON m.id = r.current_menu_id
     LEFT JOIN LATERAL (SELECT round(avg(rating)::numeric, 1) avg_rating, count(*) review_count
                        FROM reviews WHERE restaurant_id = r.id AND NOT hidden) rv ON true
     WHERE NOT r.is_hidden
       AND ($1 = '' OR ${SQLFOLD('r.name')} LIKE $2 OR ${SQLFOLD('r.cuisine')} LIKE $2 OR ${SQLFOLD('r.city')} LIKE $2 OR ${SQLFOLD('r.menu_text')} LIKE $2)
       AND ($3 = '' OR r.state = $3)
       AND ($4 = '' OR r.city_slug = $4)
       AND ($5 = '' OR lower(r.cuisine) = $5)
       AND ($6::float8 IS NULL OR (r.lng BETWEEN $6 AND $8 AND r.lat BETWEEN $7 AND $9))
     ORDER BY (${SQLFOLD('r.name')} LIKE $11 || '%') DESC, (m.id IS NOT NULL) DESC, m.published_at DESC NULLS LAST, r.name, r.id LIMIT $10 OFFSET $12`,
    [f.q, like, f.state, f.city, f.cuisine, b[0], b[1], b[2], b[3], limit, foldJs(f.q).replace(/[%_\\]/g, '\\$&'), offset]);
  return rows;
}

// How many match (all, and with a menu): drives paging and which landing pages are worth indexing
async function searchCounts(f) {
  const like = '%' + foldJs(f.q).replace(/[%_\\]/g, '\\$&') + '%';
  const r = (await q(
    `SELECT count(*)::int total, count(r.current_menu_id)::int with_menu FROM restaurants r
     WHERE NOT r.is_hidden AND ($1 = '' OR ${SQLFOLD('r.name')} LIKE $2 OR ${SQLFOLD('r.cuisine')} LIKE $2 OR ${SQLFOLD('r.city')} LIKE $2 OR ${SQLFOLD('r.menu_text')} LIKE $2)
       AND ($3 = '' OR r.state = $3) AND ($4 = '' OR r.city_slug = $4) AND ($5 = '' OR lower(r.cuisine) = $5)`,
    [f.q, like, f.state, f.city, f.cuisine])).rows[0];
  return r;
}
const PAGE_SIZE = Math.min(200, Math.max(12, +process.env.PAGE_SIZE || 48));

const toPoint = r => ({ id: r.id, name: r.name, cuisine: r.cuisine || '', city: r.city, state: r.state, url: restaurantUrl(r),
  claimed: r.claimed, updated: r.published_at, hasMenu: !!r.published_at, lat: r.lat, lng: r.lng,
  rating: r.avg_rating ? +r.avg_rating : null, reviews: +r.review_count || 0 });

async function renderDirectory(req, res, fixed = {}) {
  const f = readFilters(fixed.cuisine ? { ...req.query, cuisine: fixed.cuisine } : req.query, fixed);
  // Nothing is listed until someone searches (text, state, city or cuisine; a city page counts as a city search)
  const searched = !!(f.q || f.state || f.city || f.cuisine);
  const counts = searched ? await searchCounts(f) : { total: 0, with_menu: 0 };
  const pages = Math.max(1, Math.ceil(counts.total / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.floor(+req.query.page) || 1));
  const rows = searched ? await search(f, null, PAGE_SIZE, (page - 1) * PAGE_SIZE) : [];
  const kind = fixed.cuisine ? 'cuisine' : fixed.cityName ? 'city' : fixed.stateName ? 'state' : 'home';
  // Only the clean landing pages go in Google. Search results (?q=, ?cuisine=…) are for people: noindex, but let links be followed.
  // Listings without a menu are thin pages, so a landing page is only indexed once it has menus to show (cuisine pages: 2+), and only its first page.
  const clean = Object.keys(req.query).every(k => k === 'lang' || k === 'page');
  const indexable = clean && page === 1 && (kind === 'home' || (kind === 'cuisine' ? counts.with_menu >= 2 : counts.with_menu >= 1));
  const heading = fixed.cityName ? `${fixed.cityName}, ${fixed.state.toUpperCase()}` : '';
  const baseCanonical = kind === 'cuisine' ? `/${f.state}/${f.city}/cuisine/${encodeURIComponent(f.cuisine)}` : kind === 'city' ? `/${f.state}/${f.city}` : kind === 'state' ? `/${f.state}` : '/';
  const canonical = baseCanonical + (page > 1 ? (baseCanonical.includes('?') ? '&' : '?') + 'page=' + page : '');
  const pageUrl = n => { const p = new URLSearchParams(Object.entries(req.query).filter(([k]) => k !== 'page' && typeof req.query[k] === 'string')); if (n > 1) p.set('page', n); const qs = p.toString(); return (fixed.state ? req.path : '/') + (qs ? '?' + qs : '') + '#results'; };
  const popular = searched ? [] : (await q(`SELECT lower(cuisine) c FROM restaurants WHERE cuisine <> '' AND NOT is_hidden GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 8`)).rows.map(r => r.c);
  const cities = (await q(
    `SELECT state, city_slug, min(city) city FROM restaurants WHERE NOT is_hidden AND ($1 = '' OR state = $1)
     GROUP BY 1, 2 ORDER BY count(*) DESC, 3 LIMIT 400`, [f.state])).rows.sort((a, b) => a.city.localeCompare(b.city));
  const cuisines = (await q(
    `SELECT DISTINCT lower(cuisine) c FROM restaurants WHERE cuisine <> '' AND NOT is_hidden ORDER BY 1 LIMIT 100`)).rows.map(r => r.c);
  // Plain links so Google can walk from the home page to every city, and from a city to its cuisines
  const blocks = [];
  const cap = c => c[0].toUpperCase() + c.slice(1);
  if (kind === 'home' && !searched) {
    const st = (await q(`SELECT state, count(*)::int n FROM restaurants WHERE NOT is_hidden AND current_menu_id IS NOT NULL GROUP BY 1 ORDER BY n DESC, 1 LIMIT 60`)).rows;
    const ci = (await q(`SELECT state, city_slug, min(city) city, count(*)::int n FROM restaurants WHERE NOT is_hidden AND current_menu_id IS NOT NULL GROUP BY 1, 2 ORDER BY n DESC, 3 LIMIT 40`)).rows;
    if (st.length) blocks.push({ title: i18n.tt('Browse by state'), links: st.map(x => ({ href: '/' + x.state, label: STATES[x.state] || x.state.toUpperCase(), n: x.n })) });
    if (ci.length) blocks.push({ title: i18n.tt('Browse by city'), links: ci.map(x => ({ href: `/${x.state}/${x.city_slug}`, label: `${x.city}, ${x.state.toUpperCase()}`, n: x.n })) });
  } else if (kind === 'state') {
    const ci = (await q(`SELECT city_slug, min(city) city, count(*)::int n FROM restaurants WHERE NOT is_hidden AND current_menu_id IS NOT NULL AND state = $1 GROUP BY 1 ORDER BY n DESC, 2 LIMIT 200`, [f.state])).rows;
    blocks.push({ title: i18n.tt('Cities in {place}', { place: fixed.stateName }), links: ci.map(x => ({ href: `/${f.state}/${x.city_slug}`, label: x.city, n: x.n })) });
  } else if (kind === 'city') {
    const cu = (await q(`SELECT lower(cuisine) c, count(*)::int n FROM restaurants WHERE NOT is_hidden AND current_menu_id IS NOT NULL AND cuisine <> '' AND state = $1 AND city_slug = $2 GROUP BY 1 ORDER BY n DESC, 1 LIMIT 20`, [f.state, f.city])).rows;
    if (cu.length) blocks.push({ title: i18n.tt('Cuisines in {place}', { place: heading }), links: cu.map(x => ({ href: `/${f.state}/${f.city}/cuisine/${encodeURIComponent(x.c)}`, label: cap(x.c), n: x.n })) });
  } else if (kind === 'cuisine') {
    blocks.push({ title: i18n.tt('More in {place}', { place: heading }), links: [{ href: `/${f.state}/${f.city}`, label: i18n.tt('All restaurants in {place}', { place: heading }) }] });
  }
  res.type('html').send(R.directory({ rows: rows.map(toPoint), total: counts.total, pageNo: page, pages, pageUrl, filters: f, cities, cuisines, heading, popular, searched,
    kind, stateName: fixed.stateName || STATES[f.state] || '', cuisineName: fixed.cuisine || '', canonical,
    robots: indexable ? '' : 'noindex, follow', browse: { blocks } }));
}

// Map API: restaurants inside the visible map area, with the same filters as the list
const mapLimit = rateLimit({ windowMs: 60 * 1000, limit: 90, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many tries. Try again in an hour.' } });
const MAX_SPAN = +process.env.MAP_MAX_SPAN || 4;   // degrees; a bigger window needs a search word, state, city or cuisine too
app.get('/api/map', mapLimit, wrap(async (req, res) => {
  const bbox = String(req.query.bbox || '').split(',').map(Number);
  if (bbox.length !== 4 || bbox.some(n => !isFinite(n))) return res.status(400).json({ error: 'bbox=west,south,east,north' });
  const f = readFilters(req.query);
  if ((bbox[2] - bbox[0] > MAX_SPAN || bbox[3] - bbox[1] > MAX_SPAN) && !(f.q || f.state || f.city || f.cuisine))
    return res.json({ rows: [], tooWide: true });
  const rows = await search(f, bbox, 300);
  res.set('Cache-Control', 'public, max-age=60').json({ rows: rows.map(toPoint) });
}));

app.get('/', wrap((req, res) => renderDirectory(req, res)));

// ---------- Search engines ----------
app.get('/robots.txt', (req, res) => res.type('text/plain').send(
  `User-agent: *\nDisallow: /api/\nDisallow: /review/\nDisallow: /owner/\nDisallow: /claim/\nDisallow: /c/\nDisallow: /admin\nDisallow: /account\nDisallow: /report\nDisallow: /uploads/\n\nSitemap: ${SITE}/sitemap.xml\n`));
app.get('/sitemap.xml', wrap(async (req, res) => {
  const x = v => String(v).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
  const day = d => new Date(d).toISOString().slice(0, 10);
  // Only pages worth showing in Google: restaurants that have a menu, and the state / city / cuisine pages built from them (listings without a menu never count)
  const rows = (await q(`SELECT state, city_slug, slug, updated_at FROM restaurants WHERE NOT is_hidden AND current_menu_id IS NOT NULL ORDER BY updated_at DESC LIMIT 40000`)).rows;
  const cities = (await q(`SELECT state, city_slug, max(updated_at) d FROM restaurants WHERE NOT is_hidden AND current_menu_id IS NOT NULL GROUP BY 1, 2 LIMIT 5000`)).rows;
  const states = (await q(`SELECT state, max(updated_at) d FROM restaurants WHERE NOT is_hidden AND current_menu_id IS NOT NULL GROUP BY 1`)).rows;
  const cuisines = (await q(`SELECT state, city_slug, lower(cuisine) c, max(updated_at) d FROM restaurants WHERE NOT is_hidden AND current_menu_id IS NOT NULL AND cuisine <> '' GROUP BY 1, 2, 3 HAVING count(*) >= 2 LIMIT 5000`)).rows;
  const url = (loc, mod, alt) => `<url><loc>${x(SITE + loc)}</loc>${mod ? `<lastmod>${day(mod)}</lastmod>` : ''}${alt ? `<xhtml:link rel="alternate" hreflang="en" href="${x(SITE + loc)}"/><xhtml:link rel="alternate" hreflang="es" href="${x(SITE + loc + '?lang=es')}"/>` : ''}</url>`;
  res.set('Cache-Control', 'public, max-age=3600').type('application/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n` +
    [url('/'), url('/owners'),
      ...states.map(r => url('/' + r.state, r.d)),
      ...cities.map(r => url(`/${r.state}/${r.city_slug}`, r.d)),
      ...cuisines.map(r => url(`/${r.state}/${r.city_slug}/cuisine/${encodeURIComponent(r.c)}`, r.d)),
      ...rows.map(r => url(restaurantUrl(r), r.updated_at, true))].join('\n') + '\n</urlset>\n');
}));

// ---------- Plain pages ----------
app.get('/terms', (req, res) => res.type('html').send(R.legalPage('terms')));
app.get('/privacy', (req, res) => res.type('html').send(R.legalPage('privacy')));
app.get('/content-policy', (req, res) => res.type('html').send(R.legalPage('content')));
app.get('/data-sources', (req, res) => res.type('html').send(R.legalPage('data')));

// ---------- Add a menu ----------
app.get('/add', wrap(async (req, res) => {
  let restaurant = null;
  if (req.query.r) restaurant = (await q('SELECT * FROM restaurants WHERE id = $1 AND NOT is_hidden', [+req.query.r || 0])).rows[0] || null;
  const next = /^\/(review\/[\w-]+|claim\/\d+|owner\/\d+|admin|account|[a-z]{2}\/[a-z0-9-]+\/[a-z0-9-]+)$/.test(String(req.query.next || '')) ? req.query.next : '';
  const p = await phone.currentPhone(req);
  if (restaurant?.menu_locked && restaurant.owner_phone_id !== p?.id)
    return send(res, R.message({ title: 'Menu managed by the owner', text: 'The owner of this restaurant keeps its menu up to date, so new uploads are turned off.' }));
  res.type('html').send(R.addPage({ restaurant, phone: p, next }));
}));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: MAX_PHOTOS, fileSize: MAX_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(file.mimetype))
});
const extractLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: +process.env.UPLOADS_PER_HOUR || 10,
  standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Too many uploads from this connection. Try again in an hour.' }
});

// ---------- Phone verification ----------
const verifyLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Too many tries. Try again in an hour.' } });
const verifyErr = (res, e) => { if (e instanceof phone.VerifyError) return res.status(e.status).json({ error: e.message }); throw e; };

app.post('/api/verify/start', verifyLimit, express.json(), wrap(async (req, res) => {
  try { res.json(await phone.startVerification(req.body.phone, req.ip, req.body.token)); } catch (e) { verifyErr(res, e); }
}));
app.post('/api/verify/check', verifyLimit, express.json(), wrap(async (req, res) => {
  try {
    const p = await phone.checkVerification(req.body.phone, req.body.code);
    phone.setCookie(req, res, p.id);
    res.json({ ok: true });
  } catch (e) { verifyErr(res, e); }
}));
app.post('/api/verify/forget', (req, res) => { phone.clearCookie(res); res.json({ ok: true }); });

// Uploads need a verified phone (checked before the photos are even read)
const needPhone = wrap(async (req, res, next) => {
  const p = await phone.currentPhone(req);
  if (!p) return res.status(401).json({ error: 'Verify your mobile number first.', needVerify: true });
  try { await phone.checkUploadQuota(p.id); } catch (e) { return verifyErr(res, e); }
  req.phone = p;
  next();
});

// The upload answers right away with a draft key; the AI reads the photos in the background and the page
// polls /api/extract/<key>. A slow read can no longer time out at the proxy or be paid for twice.
app.post('/api/extract', extractLimit, needPhone, (req, res, next) => {
  upload.array('photos', MAX_PHOTOS)(req, res, err => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Each photo must be under ${MAX_MB} MB.` : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? `Up to ${MAX_PHOTOS} photos.` : 'Upload failed.' });
    next();
  });
}, wrap(async (req, res) => {
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: 'Add at least one JPG, PNG or WebP photo of the menu.' });

  let restaurant = null;
  if (req.body.restaurant_id) {
    restaurant = (await q('SELECT * FROM restaurants WHERE id = $1 AND NOT is_hidden', [+req.body.restaurant_id || 0])).rows[0];
    if (!restaurant) return res.status(400).json({ error: 'Restaurant not found.' });
    if (restaurant.menu_locked && restaurant.owner_phone_id !== req.phone.id) return res.status(403).json({ error: 'The owner manages this menu, so new uploads are turned off.' });
  }

  let jpegs;
  try { jpegs = await Promise.all(files.map(f => prepareImage(f.buffer))); }
  catch { return res.status(400).json({ error: "We couldn't open one of those photos. Try JPG or PNG." }); }

  const key = crypto.randomBytes(12).toString('base64url');
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  const photos = [];
  for (let i = 0; i < jpegs.length; i++) {
    const name = `${key}-${i + 1}.jpg`;
    await fs.writeFile(path.join(UPLOAD_DIR, name), jpegs[i]);
    photos.push(name);
  }
  const typed = {};
  for (const k of ['name', 'city', 'state']) typed[k] = String(req.body[k] || '').trim();
  await q(`INSERT INTO menus (draft_key, restaurant_id, status, data, photos, uploader_ip, uploader_phone_id, pending_info)
           VALUES ($1,$2,'processing','{}',$3,$4,$5,$6)`, [key, restaurant?.id || null, photos, req.ip, req.phone.id, typed]);
  readInBackground(key, jpegs, typed);
  res.json({ job: key });
}));

async function readInBackground(key, jpegs, typed) {
  const fail = (msg, model = null, usage = null) => q(`UPDATE menus SET status = 'failed', error = $2, ai_model = $3, ai_input_tokens = $4, ai_output_tokens = $5 WHERE draft_key = $1 AND status = 'processing'`,
    [key, msg, model, usage?.input_tokens || 0, usage?.output_tokens || 0]).catch(e => console.error('could not record failed read:', e.message));
  try {
    let result;
    try { result = await extractMenu(jpegs); }
    catch (e) {
      console.error('extract failed:', e.status || '', e.message);
      return fail(e.tooLong ? 'This menu is too long to read in one go. Upload it in two parts (for example food, then drinks) and add the second part with “Upload a newer menu” after publishing.'
        : 'The menu reader is busy or failed. Please try again in a minute.');
    }
    const data = result.menu;
    if (data.is_menu === false || !(data.sections || []).length) return fail("That doesn't look like a menu we can read. Try a sharper, straight-on photo.", result.model, result.usage);

    // What the AI read from the photo, overridden by anything the diner typed
    const ai = data.restaurant || {};
    const aiState = String(ai.state || '').trim().toLowerCase();
    ai.state = STATES[aiState] ? aiState : '';
    data.found = ['name', 'address', 'city', 'state', 'zip', 'phone', 'website', 'hours']
      .filter(k => k === 'hours' ? !!(ai.hours?.en || ai.hours?.es) : !!String(ai[k] || '').trim());
    data.restaurant = Object.assign({}, ai,
      typed.name ? { name: typed.name.slice(0, 120) } : {},
      typed.city ? { city: typed.city.slice(0, 80) } : {},
      STATES[typed.state.toLowerCase()] ? { state: typed.state.toLowerCase() } : {});
    await q(`UPDATE menus SET status = 'draft', data = $2, ai_model = $3, ai_input_tokens = $4, ai_output_tokens = $5 WHERE draft_key = $1 AND status = 'processing'`,
      [key, data, result.model, result.usage?.input_tokens || 0, result.usage?.output_tokens || 0]);
  } catch (e) {
    console.error('background read crashed:', e);
    fail('Something went wrong reading the menu. Please try again.');
  }
}

app.get('/api/extract/:key', wrap(async (req, res) => {
  const p = await phone.currentPhone(req);
  if (!p) return res.status(401).json({ error: 'Verify your mobile number first.', needVerify: true });
  const m = (await q('SELECT status, error, uploader_phone_id FROM menus WHERE draft_key = $1', [req.params.key])).rows[0];
  if (!m || m.uploader_phone_id !== p.id) return res.status(404).json({ error: 'Upload not found.' });
  res.set('Cache-Control', 'no-store');
  if (m.status === 'processing') return res.json({ status: 'processing' });
  if (m.status === 'failed') return res.json({ status: 'failed', error: m.error || 'The menu could not be read.' });
  res.json({ status: 'ready', review: '/review/' + req.params.key });
}));

// ---------- Review & publish ----------
app.get('/review/:key', wrap(async (req, res) => {
  const draft = (await q(`SELECT * FROM menus WHERE draft_key = $1`, [req.params.key])).rows[0];
  if (!draft) return send(res, R.message({ title: 'Draft not found', text: 'This review link has expired or never existed.', status: 404 }));
  if (draft.status === 'processing') return send(res, R.message({ title: 'Still reading the menu', text: 'Give it a minute, then reload this page.', status: 202 }));
  if (draft.status === 'failed') return send(res, R.message({ title: 'We couldn’t read that menu', text: R.esc(draft.error || 'Please upload it again.'), status: 422 }));
  if (draft.status !== 'draft') {
    const r = (await q('SELECT * FROM restaurants WHERE id = $1', [draft.restaurant_id])).rows[0];
    return res.redirect(r ? restaurantUrl(r) : '/');
  }
  const p = await phone.currentPhone(req);
  if (!p) return res.redirect('/add?next=' + encodeURIComponent('/review/' + draft.draft_key));
  if (draft.uploader_phone_id ? draft.uploader_phone_id !== p.id : !p.isAdmin)
    return send(res, R.message({ title: 'Open this on your phone', text: 'Only the person who uploaded this menu can publish it. Open the link on the phone or computer you used to upload.', status: 403 }));
  const restaurant = draft.restaurant_id ? (await q('SELECT * FROM restaurants WHERE id = $1', [draft.restaurant_id])).rows[0] : null;
  res.type('html').send(R.reviewPage({ draft, restaurant }));
}));

app.post('/api/review/:key/publish', express.json({ limit: '1mb' }), wrap(async (req, res) => {
  const p = await phone.currentPhone(req);
  if (!p) return res.status(401).json({ error: 'Verify your mobile number first.', needVerify: true });
  const d = (await q(`SELECT uploader_phone_id FROM menus WHERE draft_key = $1`, [req.params.key])).rows[0];
  // Imported drafts have no uploader: only an admin can publish those
  if (d && (d.uploader_phone_id ? d.uploader_phone_id !== p.id : !p.isAdmin)) return res.status(403).json({ error: 'Only the person who uploaded this menu can publish it.' });
  try {
    const samePlace = req.body.same_place === true ? true : req.body.same_place === false ? false : undefined;
    const trusted = !d?.uploader_phone_id && p.isAdmin;
    const { url, restaurant } = await publishDraft(req.params.key, req.body.menu, req.body.restaurant, { actor: p.id, trusted, samePlace });
    if (!trusted) invites.maybeInvite(restaurant, p.e164);   // not awaited: a slow text must not slow the publish
    res.json({ url });
  } catch (e) {
    if (e instanceof PublishError) return res.status(e.status).json({ error: e.message, ...(e.extra || {}) });
    throw e;
  }
}));

// Autosave while editing a draft. Only the person who owns the draft can save it, and only until it is published.
app.post('/api/review/:key/save', express.json({ limit: '1mb' }), wrap(async (req, res) => {
  const p = await phone.currentPhone(req);
  if (!p) return res.status(401).json({ error: 'Verify your mobile number first.', needVerify: true });
  const d = (await q(`SELECT id, data, uploader_phone_id, status FROM menus WHERE draft_key = $1`, [req.params.key])).rows[0];
  if (!d) return res.status(404).json({ error: 'This draft was already published or has expired.' });
  if (d.uploader_phone_id ? d.uploader_phone_id !== p.id : !p.isAdmin) return res.status(403).json({ error: 'Only the person who uploaded this menu can publish it.' });
  if (d.status !== 'draft') return res.status(409).json({ error: 'This draft was already published or has expired.' });
  const menu = sanitizeMenu(req.body?.menu);
  const data = { ...d.data, sections: menu.sections, restaurant: sanitizeRestaurant(req.body?.restaurant) };
  await q(`UPDATE menus SET data = $2, saved_at = now() WHERE id = $1 AND status = 'draft'`, [d.id, data]);
  res.json({ ok: true });
}));

// "Is it already here?" while typing a restaurant name on the add page
const lookupLimit = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many tries. Try again in an hour.' } });
app.get('/api/lookup', lookupLimit, wrap(async (req, res) => {
  const name = String(req.query.q || '').trim().slice(0, 80);
  if (name.length < 2) return res.json({ rows: [] });
  const esc = s => s.replace(/[%_\\]/g, '\\$&');
  const state = String(req.query.state || '').toLowerCase().slice(0, 2), city = String(req.query.city || '').trim().slice(0, 80);
  const rows = (await q(
    `SELECT id, slug, name, city, city_slug, state, cuisine, claimed, menu_locked, (current_menu_id IS NOT NULL) AS has_menu
     FROM restaurants WHERE NOT is_hidden AND name ILIKE $1 AND ($2 = '' OR state = $2) AND ($3 = '' OR city ILIKE $4)
     ORDER BY (lower(name) LIKE lower($5) || '%') DESC, (current_menu_id IS NOT NULL) DESC, name LIMIT 6`,
    ['%' + esc(name) + '%', state, city, '%' + esc(city) + '%', esc(name)])).rows;
  res.json({ rows: rows.map(r => ({ id: r.id, name: r.name, city: r.city, state: r.state, cuisine: r.cuisine || '', url: restaurantUrl(r), hasMenu: r.has_menu, claimed: r.claimed, locked: r.menu_locked })) });
}));

app.get('/owners', wrap(async (req, res) => {
  const qs = String(req.query.q || '').trim().slice(0, 80);
  const rows = qs ? (await q(`SELECT id, name, city, state, cuisine, claimed FROM restaurants
    WHERE NOT is_hidden AND ${SQLFOLD('name')} LIKE $1 ORDER BY (${SQLFOLD('name')} LIKE $2 || '%') DESC, name LIMIT 30`,
    ['%' + foldJs(qs).replace(/[%_\\]/g, '\\$&') + '%', foldJs(qs).replace(/[%_\\]/g, '\\$&')])).rows : [];
  res.type('html').send(R.ownersPage({ q: qs, rows }));
}));
app.get('/claim', (req, res) => res.redirect('/owners'));
app.use(reviews.router);
app.use(owner.router);
app.use(invites.router);
app.use(admin.router);

// ---------- City and restaurant pages ----------
app.get('/:state', wrap(async (req, res, next) => {
  const state = req.params.state.toLowerCase();
  if (!/^[a-z]{2}$/.test(state) || !STATES[state]) return next();
  const has = (await q('SELECT 1 FROM restaurants WHERE state=$1 AND NOT is_hidden LIMIT 1', [state])).rows[0];
  if (!has) return next();
  return renderDirectory(req, res, { state, stateName: STATES[state] });
}));
app.get('/:state/:city/cuisine/:cuisine', wrap(async (req, res, next) => {
  const state = req.params.state.toLowerCase(), city = req.params.city.toLowerCase(), cuisine = req.params.cuisine.toLowerCase();
  if (!STATES[state]) return next();
  const c = (await q('SELECT city FROM restaurants WHERE state=$1 AND city_slug=$2 AND lower(cuisine)=$3 AND NOT is_hidden LIMIT 1', [state, city, cuisine])).rows[0];
  if (!c) return next();
  return renderDirectory(req, res, { state, city, cityName: c.city, cuisine });
}));
app.get('/:state/:city', wrap(async (req, res, next) => {
  const state = req.params.state.toLowerCase();
  if (!STATES[state]) return next();
  const c = (await q('SELECT city FROM restaurants WHERE state=$1 AND city_slug=$2 AND NOT is_hidden LIMIT 1', [state, req.params.city.toLowerCase()])).rows[0];
  if (!c) return next();
  return renderDirectory(req, res, { state, city: req.params.city.toLowerCase(), cityName: c.city });
}));

// ---------- QR codes and printable poster ----------
async function findRestaurant(params) {
  return (await q('SELECT * FROM restaurants WHERE state=$1 AND city_slug=$2 AND slug=$3 AND NOT is_hidden',
    [params.state.toLowerCase(), params.city.toLowerCase(), params.slug.toLowerCase()])).rows[0];
}
const qrOpts = { errorCorrectionLevel: 'M', margin: 2, color: { dark: '#17110e', light: '#ffffff' } };

app.get('/:state/:city/:slug/qr.svg', wrap(async (req, res, next) => {
  const r = await findRestaurant(req.params); if (!r) return next();
  res.set('Cache-Control', 'public, max-age=86400').type('image/svg+xml').send(await QR.toString(SITE + restaurantUrl(r), { ...qrOpts, type: 'svg' }));
}));
app.get('/:state/:city/:slug/qr.png', wrap(async (req, res, next) => {
  const r = await findRestaurant(req.params); if (!r) return next();
  res.set({ 'Cache-Control': 'public, max-age=86400', 'Content-Disposition': `attachment; filename="${r.slug}-zipmenu-qr.png"` })
    .type('image/png').send(await QR.toBuffer(SITE + restaurantUrl(r), { ...qrOpts, width: 1200 }));
}));
app.get('/:state/:city/:slug/poster', wrap(async (req, res, next) => {
  const r = await findRestaurant(req.params); if (!r) return next();
  const svg = await QR.toString(SITE + restaurantUrl(r), { ...qrOpts, type: 'svg' });
  res.type('html').send(R.posterPage({ r, svg, url: SITE + restaurantUrl(r) }));
}));

app.get('/:state/:city/:slug', wrap(async (req, res, next) => {
  const r = await findRestaurant(req.params);
  if (!r) return next();
  const menu = r.current_menu_id ? (await q('SELECT * FROM menus WHERE id = $1', [r.current_menu_id])).rows[0] : null;
  const p = await phone.currentPhone(req);
  const rv = await reviews.forRestaurant(r.id);
  const lang = req.lang;
  const template = TEMPLATE_IDS.has(req.query.t) ? req.query.t : (TEMPLATE_IDS.has(r.template) ? r.template : 'classic');
  const qr = await QR.toString(SITE + restaurantUrl(r), { ...qrOpts, type: 'svg' });
  res.type('html').send(R.menuPage({ r, menu, lang, template, qr, reviews: rv, me: p ? { id: p.id, isOwner: r.owner_phone_id === p.id, isAdmin: !!p.isAdmin } : null }));
}));

app.get('/healthz', wrap(async (req, res) => {
  try { await q('SELECT 1'); res.send('ok'); }
  catch (e) { res.status(503).send('database unavailable'); }
}));

app.use((req, res) => send(res, R.message({ title: 'Not found', text: "We couldn't find that page.", status: 404 })));
app.use((err, req, res, next) => {
  const api = req.path.startsWith('/api/');
  // A body that isn't valid JSON, or is too large, is the sender's mistake, not a server error
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large' || err.status === 400 || err.status === 413) {
    const status = err.status || 400;
    return api ? res.status(status).json({ error: status === 413 ? 'That is too large.' : 'That request could not be read.' })
      : send(res, R.message({ title: 'Bad request', text: 'That request could not be read.', status }));
  }
  console.error(err);
  if (api) return res.status(500).json({ error: 'Something went wrong.' });
  send(res, R.message({ title: 'Something went wrong', text: 'Please try again.', status: 500 }));
});

// ---------- Housekeeping ----------
const DRAFT_DAYS = +process.env.DRAFT_DAYS || 7;
const KEEP_VERSIONS = +process.env.KEEP_VERSIONS || 5;
async function cleanup() {
  // Unpublished drafts and failed reads (and their photos) after DRAFT_DAYS; old versions beyond the last KEEP_VERSIONS; used codes
  const dead = (await q(`DELETE FROM menus WHERE status IN ('draft','failed','processing') AND COALESCE(saved_at, created_at) < now() - ($1 || ' days')::interval RETURNING photos`, [DRAFT_DAYS])).rows;
  const old = (await q(`DELETE FROM menus WHERE id IN (
      SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY restaurant_id ORDER BY published_at DESC NULLS LAST, id DESC) n
                      FROM menus WHERE status = 'replaced') x WHERE n > $1) RETURNING photos`, [KEEP_VERSIONS])).rows;
  let files = 0;
  for (const row of [...dead, ...old]) for (const name of row.photos || []) {
    if (/^[\w-]+\.jpg$/.test(name)) { await fs.unlink(path.join(UPLOAD_DIR, name)).then(() => files++).catch(() => {}); }
  }
  const codes = (await q(`DELETE FROM phone_codes WHERE created_at < now() - interval '7 days'`)).rowCount;
  if (dead.length || old.length || codes) console.log(`[cleanup] ${dead.length} old draft(s), ${old.length} old version(s), ${files} photo(s), ${codes} code(s) removed`);
}

async function startup() {
  // Reads that were interrupted by a restart can't finish: tell the uploader to try again
  await q(`UPDATE menus SET status = 'failed', error = 'The site restarted while reading this menu. Please upload it again.' WHERE status = 'processing'`);
  // Search text for menus published before this column existed
  const todo = (await q(`SELECT r.id, m.data FROM restaurants r JOIN menus m ON m.id = r.current_menu_id WHERE r.menu_text IS NULL LIMIT 5000`)).rows;
  for (const row of todo) await q('UPDATE restaurants SET menu_text = $2 WHERE id = $1', [row.id, menuText(row.data)]);
  if (todo.length) console.log(`Search text built for ${todo.length} menu(s)`);
}

migrate().then(startup).then(() => {
  app.listen(PORT, () => console.log(`ZipMenu on :${PORT}`));
  geo.backfill().catch(e => console.warn('geocode backfill:', e.message));
  setInterval(() => geo.backfill().catch(() => {}), 10 * 60 * 1000);
  cleanup().catch(e => console.warn('cleanup:', e.message));
  setInterval(() => cleanup().catch(e => console.warn('cleanup:', e.message)), 6 * 60 * 60 * 1000);
}).catch(e => { console.error('Startup failed:', e); process.exit(1); });
