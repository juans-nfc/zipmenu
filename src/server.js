const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');

const { q, pool, migrate } = require('./db');
const { extractMenu, prepareImage, addIds } = require('./extract');
const { sanitizeMenu, sanitizeRestaurant } = require('./menu');
const { STATES, TEMPLATES, slugify, restaurantUrl } = require('./util');
const R = require('./render');
const geo = require('./geocode');

const PORT = +process.env.PORT || 3000;
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads');
const MAX_PHOTOS = +process.env.MAX_PHOTOS || 6;
const MAX_MB = +process.env.MAX_PHOTO_MB || 15;
const TEMPLATE_IDS = new Set(TEMPLATES.map(t => t.id));

const app = express();
app.set('trust proxy', 1); // behind nginx / Cloudflare
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN' });
  next();
});
app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d', fallthrough: false }));

const send = (res, { status, html }) => res.status(status).type('html').send(html);
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Directory ----------
function readFilters(src, fixed = {}) {
  return {
    q: String(src.q || '').trim().slice(0, 80),
    state: String(fixed.state || src.state || '').toLowerCase().slice(0, 2),
    city: String(fixed.city || src.city || '').toLowerCase().slice(0, 80),
    cuisine: String(src.cuisine || '').toLowerCase().slice(0, 40)
  };
}

// One search used by the list, the map and the map API. bbox = [west, south, east, north]
async function search(f, bbox, limit = 60) {
  const like = '%' + f.q.replace(/[%_\\]/g, '\\$&') + '%';
  const b = bbox || [null, null, null, null];
  const { rows } = await q(
    `SELECT r.id, r.slug, r.name, r.city, r.city_slug, r.state, r.cuisine, r.claimed, r.lat, r.lng, m.published_at
     FROM restaurants r JOIN menus m ON m.id = r.current_menu_id
     WHERE NOT r.is_hidden
       AND ($1 = '' OR r.name ILIKE $2 OR r.cuisine ILIKE $2 OR r.city ILIKE $2 OR m.data::text ILIKE $2)
       AND ($3 = '' OR r.state = $3)
       AND ($4 = '' OR r.city_slug = $4)
       AND ($5 = '' OR lower(r.cuisine) = $5)
       AND ($6::float8 IS NULL OR (r.lng BETWEEN $6 AND $8 AND r.lat BETWEEN $7 AND $9))
     ORDER BY (lower(r.name) LIKE lower($1) || '%') DESC, m.published_at DESC LIMIT $10`,
    [f.q, like, f.state, f.city, f.cuisine, b[0], b[1], b[2], b[3], limit]);
  return rows;
}

const toPoint = r => ({ id: r.id, name: r.name, cuisine: r.cuisine || '', city: r.city, state: r.state, url: restaurantUrl(r),
  claimed: r.claimed, updated: r.published_at, lat: r.lat, lng: r.lng });

async function renderDirectory(req, res, fixed = {}) {
  const f = readFilters(req.query, fixed);
  const rows = await search(f, null, 200);
  const cities = (await q(
    `SELECT DISTINCT city, city_slug, state FROM restaurants WHERE current_menu_id IS NOT NULL AND NOT is_hidden
     AND ($1 = '' OR state = $1) ORDER BY city LIMIT 300`, [f.state])).rows;
  const cuisines = (await q(
    `SELECT DISTINCT lower(cuisine) c FROM restaurants WHERE cuisine <> '' AND current_menu_id IS NOT NULL AND NOT is_hidden ORDER BY 1 LIMIT 100`)).rows.map(r => r.c);
  const heading = fixed.cityName ? `${fixed.cityName}, ${fixed.state.toUpperCase()}` : '';
  res.type('html').send(R.directory({ rows: rows.map(toPoint), filters: f, cities, cuisines, heading }));
}

// Map API: restaurants inside the visible map area, with the same filters as the list
app.get('/api/map', wrap(async (req, res) => {
  const bbox = String(req.query.bbox || '').split(',').map(Number);
  if (bbox.length !== 4 || bbox.some(n => !isFinite(n))) return res.status(400).json({ error: 'bbox=west,south,east,north' });
  const rows = await search(readFilters(req.query), bbox, 300);
  res.set('Cache-Control', 'public, max-age=60').json({ rows: rows.map(toPoint) });
}));

app.get('/', wrap((req, res) => renderDirectory(req, res)));

// ---------- Add a menu ----------
app.get('/add', wrap(async (req, res) => {
  let restaurant = null;
  if (req.query.r) restaurant = (await q('SELECT * FROM restaurants WHERE id = $1', [+req.query.r || 0])).rows[0] || null;
  res.type('html').send(R.addPage({ restaurant }));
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

app.post('/api/extract', extractLimit, (req, res, next) => {
  upload.array('photos', MAX_PHOTOS)(req, res, err => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Each photo must be under ${MAX_MB} MB.` : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? `Up to ${MAX_PHOTOS} photos.` : 'Upload failed.' });
    next();
  });
}, wrap(async (req, res) => {
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: 'Add at least one JPG, PNG or WebP photo of the menu.' });

  let restaurant = null;
  if (req.body.restaurant_id) {
    restaurant = (await q('SELECT * FROM restaurants WHERE id = $1', [+req.body.restaurant_id || 0])).rows[0];
    if (!restaurant) return res.status(400).json({ error: 'Restaurant not found.' });
  }

  let jpegs;
  try { jpegs = await Promise.all(files.map(f => prepareImage(f.buffer))); }
  catch { return res.status(400).json({ error: "We couldn't open one of those photos. Try JPG or PNG." }); }

  let result;
  try { result = await extractMenu(jpegs); }
  catch (e) {
    console.error('extract failed:', e.status || '', e.message);
    return res.status(502).json({ error: 'The menu reader is busy or failed. Please try again in a minute.' });
  }
  const data = result.menu;
  if (data.is_menu === false || !(data.sections || []).length) return res.status(422).json({ error: "That doesn't look like a menu we can read. Try a sharper, straight-on photo." });

  // What the AI read from the photo, overridden by anything the diner typed
  const ai = data.restaurant || {};
  const aiState = String(ai.state || '').trim().toLowerCase();
  ai.state = STATES[aiState] ? aiState : '';
  data.found = ['name', 'address', 'city', 'state', 'zip', 'phone', 'website', 'hours']
    .filter(k => k === 'hours' ? !!(ai.hours?.en || ai.hours?.es) : !!String(ai[k] || '').trim());
  const typed = k => String(req.body[k] || '').trim();
  data.restaurant = Object.assign({}, ai,
    typed('name') ? { name: typed('name').slice(0, 120) } : {},
    typed('city') ? { city: typed('city').slice(0, 80) } : {},
    STATES[typed('state').toLowerCase()] ? { state: typed('state').toLowerCase() } : {});

  const key = crypto.randomBytes(12).toString('base64url');
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  const photos = [];
  for (let i = 0; i < jpegs.length; i++) {
    const name = `${key}-${i + 1}.jpg`;
    await fs.writeFile(path.join(UPLOAD_DIR, name), jpegs[i]);
    photos.push(name);
  }
  await q(`INSERT INTO menus (draft_key, restaurant_id, data, photos, uploader_ip, ai_model, ai_input_tokens, ai_output_tokens)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [key, restaurant?.id || null, data, photos, req.ip, result.model, result.usage?.input_tokens || 0, result.usage?.output_tokens || 0]);
  res.json({ review: '/review/' + key });
}));

// ---------- Review & publish ----------
app.get('/review/:key', wrap(async (req, res) => {
  const draft = (await q(`SELECT * FROM menus WHERE draft_key = $1`, [req.params.key])).rows[0];
  if (!draft) return send(res, R.message({ title: 'Draft not found', text: 'This review link has expired or never existed.', status: 404 }));
  if (draft.status !== 'draft') {
    const r = (await q('SELECT * FROM restaurants WHERE id = $1', [draft.restaurant_id])).rows[0];
    return res.redirect(r ? restaurantUrl(r) : '/');
  }
  const restaurant = draft.restaurant_id ? (await q('SELECT * FROM restaurants WHERE id = $1', [draft.restaurant_id])).rows[0] : null;
  res.type('html').send(R.reviewPage({ draft, restaurant }));
}));

app.post('/api/review/:key/publish', express.json({ limit: '1mb' }), wrap(async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const draft = (await client.query(`SELECT * FROM menus WHERE draft_key = $1 FOR UPDATE`, [req.params.key])).rows[0];
    if (!draft || draft.status !== 'draft') { await client.query('ROLLBACK'); return res.status(404).json({ error: 'This draft was already published or has expired.' }); }

    const menu = addIds(sanitizeMenu(req.body.menu));
    if (!menu.sections.length) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'The menu is empty.' }); }

    const info = sanitizeRestaurant(req.body.restaurant);
    let r;
    if (draft.restaurant_id) {
      r = (await client.query('SELECT * FROM restaurants WHERE id = $1 FOR UPDATE', [draft.restaurant_id])).rows[0];
    } else {
      if (!info.name) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Add the restaurant name.' }); }
      if (!STATES[info.state] || !info.city) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Add the city and state.' }); }
      const key = [info.state, slugify(info.city), slugify(info.name)];
      r = (await client.query('SELECT * FROM restaurants WHERE state=$1 AND city_slug=$2 AND slug=$3 FOR UPDATE', key)).rows[0];
      if (!r) {
        r = (await client.query(
          `INSERT INTO restaurants (state, city_slug, slug, name, city, address, zip, phone, website, cuisine, hours, tagline)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
          [...key, info.name, info.city, info.address, info.zip, info.phone, info.website, info.cuisine, info.hours, info.tagline])).rows[0];
      }
    }
    if (!r.claimed) {
      // Unclaimed: the newest upload fills in or corrects contact details. Claimed: owner's details are never touched.
      r = (await client.query(
        `UPDATE restaurants SET address = COALESCE(NULLIF($2,''), address), zip = COALESCE(NULLIF($3,''), zip),
           phone = COALESCE(NULLIF($4,''), phone), website = COALESCE(NULLIF($5,''), website),
           cuisine = COALESCE(NULLIF($6,''), cuisine),
           hours = CASE WHEN ($7::jsonb->>'en') <> '' OR ($7::jsonb->>'es') <> '' THEN $7::jsonb ELSE hours END,
           tagline = CASE WHEN ($8::jsonb->>'en') <> '' OR ($8::jsonb->>'es') <> '' THEN $8::jsonb ELSE tagline END,
           updated_at = now() WHERE id = $1 RETURNING *`,
        [r.id, info.address, info.zip, info.phone, info.website, info.cuisine, info.hours, info.tagline])).rows[0];
    }

    await client.query(`UPDATE menus SET status = 'replaced' WHERE restaurant_id = $1 AND status = 'published'`, [r.id]);
    await client.query(`UPDATE menus SET status = 'published', restaurant_id = $2, data = $3, published_at = now() WHERE id = $1`, [draft.id, r.id, menu]);
    await client.query(`UPDATE restaurants SET current_menu_id = $2, updated_at = now() WHERE id = $1`, [r.id, draft.id]);
    await client.query('COMMIT');
    geo.enqueue(r.id);
    res.json({ url: restaurantUrl(r) });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}));

// ---------- Claim (next phase) ----------
app.get('/claim/:id', wrap(async (req, res) => {
  send(res, R.message({ title: 'Claiming is coming soon', text: 'Owners will be able to verify by phone, then edit the menu, pick a template and turn on text orders.' }));
}));

// ---------- City and restaurant pages ----------
app.get('/:state/:city', wrap(async (req, res, next) => {
  const state = req.params.state.toLowerCase();
  if (!STATES[state]) return next();
  const c = (await q('SELECT city FROM restaurants WHERE state=$1 AND city_slug=$2 LIMIT 1', [state, req.params.city.toLowerCase()])).rows[0];
  if (!c) return next();
  return renderDirectory(req, res, { state, city: req.params.city.toLowerCase(), cityName: c.city });
}));

app.get('/:state/:city/:slug', wrap(async (req, res, next) => {
  const r = (await q('SELECT * FROM restaurants WHERE state=$1 AND city_slug=$2 AND slug=$3 AND NOT is_hidden',
    [req.params.state.toLowerCase(), req.params.city.toLowerCase(), req.params.slug.toLowerCase()])).rows[0];
  if (!r || !r.current_menu_id) return next();
  const menu = (await q('SELECT * FROM menus WHERE id = $1', [r.current_menu_id])).rows[0];
  const lang = req.query.lang === 'es' ? 'es' : 'en';
  const template = TEMPLATE_IDS.has(req.query.t) ? req.query.t : (TEMPLATE_IDS.has(r.template) ? r.template : 'classic');
  res.type('html').send(R.menuPage({ r, menu, lang, template }));
}));

app.get('/healthz', (req, res) => res.send('ok'));

app.use((req, res) => send(res, R.message({ title: 'Not found', text: "We couldn't find that page.", status: 404 })));
app.use((err, req, res, next) => {
  console.error(err);
  if (req.path.startsWith('/api/')) return res.status(500).json({ error: 'Something went wrong.' });
  send(res, R.message({ title: 'Something went wrong', text: 'Please try again.', status: 500 }));
});

migrate().then(() => { app.listen(PORT, () => console.log(`ZipMenu on :${PORT}`)); geo.backfill().catch(e => console.warn('geocode backfill:', e.message)); })
  .catch(e => { console.error('Startup failed:', e); process.exit(1); });
