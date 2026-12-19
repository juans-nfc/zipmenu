// Turns restaurant addresses into map coordinates.
// 1) US Census geocoder (free, no key) for street addresses.
// 2) OpenStreetMap Nominatim for city-only listings (max 1 request/second, per its usage policy).
// Runs as a slow background queue so it never delays a page or a publish.
const { q } = require('./db');

const UA = `ZipMenu/1.0 (${process.env.GEOCODE_CONTACT || 'https://zipmenu.com'})`;
const ENABLED = process.env.GEOCODE !== '0';
const queue = [];
let running = false;

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function census(r) {
  const line = `${r.address}, ${r.city}, ${r.state.toUpperCase()}${r.zip ? ' ' + r.zip : ''}`;
  const url = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=' + encodeURIComponent(line);
  const m = (await getJson(url))?.result?.addressMatches?.[0];
  return m ? { lat: m.coordinates.y, lng: m.coordinates.x, precision: 'street' } : null;
}

async function nominatim(params, precision) {
  const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&' + new URLSearchParams(params);
  const hit = (await getJson(url))[0];
  return hit ? { lat: +hit.lat, lng: +hit.lon, precision } : null;
}

// City-level points would stack on one spot, so spread them a little, stable per restaurant
function spread(pt, id) {
  const a = (id * 137.508) % 360 * Math.PI / 180, d = 0.002 + (id % 7) * 0.0006;
  return { ...pt, lat: pt.lat + d * Math.sin(a), lng: pt.lng + d * Math.cos(a) * 1.3 };
}

async function locate(r) {
  if (r.address) {
    try { const p = await census(r); if (p) return p; } catch (e) { console.warn('census geocode:', e.message); }
    await sleep(1100);
    try {
      const p = await nominatim({ street: r.address, city: r.city, state: r.state, postalcode: r.zip || '' }, 'street');
      if (p) return p;
    } catch (e) { console.warn('nominatim street:', e.message); }
    await sleep(1100);
  }
  const p = await nominatim({ city: r.city, state: r.state }, 'city');
  return p ? spread(p, r.id) : null;
}

async function work() {
  if (running) return;
  running = true;
  while (queue.length) {
    const id = queue.shift();
    try {
      const r = (await q('SELECT id, address, city, state, zip FROM restaurants WHERE id = $1', [id])).rows[0];
      if (!r) continue;
      const p = await locate(r);
      await q(`UPDATE restaurants SET lat = $2, lng = $3, geo_precision = $4, geocoded_at = now() WHERE id = $1`,
        [id, p?.lat ?? null, p?.lng ?? null, p?.precision ?? 'none']);
    } catch (e) {
      console.warn('geocode failed for', id, e.message);
    }
    await sleep(1100);
  }
  running = false;
}

function enqueue(id) {
  if (!ENABLED || queue.includes(id)) return;
  queue.push(id);
  work();
}

// On startup: anything never geocoded, or that failed more than a day ago
async function backfill() {
  if (!ENABLED) return;
  const { rows } = await q(`SELECT id FROM restaurants WHERE current_menu_id IS NOT NULL AND lat IS NULL
    AND (geocoded_at IS NULL OR geocoded_at < now() - interval '1 day') ORDER BY id LIMIT 500`);
  rows.forEach(r => enqueue(r.id));
  if (rows.length) console.log(`Geocoding ${rows.length} restaurant(s) in the background`);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

module.exports = { enqueue, backfill };
