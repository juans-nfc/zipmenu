#!/usr/bin/env node
// Load restaurants from an Overture Maps export (made by tools/overture_export.py) as listings WITHOUT menus.
// They show up on the map and in search, and every one is a "this menu is missing, add it" page for diners and owners.
//
//   docker compose cp places-wa-or.csv app:/tmp/places.csv
//   docker compose exec app node src/import-places.js /tmp/places.csv --dry-run     # count only, change nothing
//   docker compose exec app node src/import-places.js /tmp/places.csv               # do it (safe to run again)
//   options: --min-confidence 0.55   --limit 500   --states wa,or   --show 8 (sample names skipped per reason)
//
// Option --require-contact: also skip places with neither a phone number nor a website (these are the ones most often long gone).
// Rules: no chains, no closed places, no low-confidence guesses, no non-food places. A place already on ZipMenu (same
// phone, or same name and street) is never duplicated or overwritten; at most its map location is filled in.
// Phone numbers from a dataset are NOT trusted for instant claims (phone_source = 'dataset'): an admin approves claims.
const fs = require('fs');
const { q, pool, migrate } = require('./db');
const { parseCsv } = require('./csv');
const { STATES, slugify } = require('./util');
const { sanitizeRestaurant } = require('./menu');
const { isChain } = require('./chains');

const ACCEPT = /restaurant|diner|eatery|pizz|food_truck|cafe|coffee|bakery|bistro|grill|taqueria|bbq|barbecue|burger|sandwich|deli\b|buffet|steakhouse|sushi|noodle|taco|gastropub|\bpub\b|tavern/i;
const REJECT = /gas_station|grocery|convenience|supermarket|liquor|school|hospital|hotel|casino|catering|food_court|wholesale|vending|winery|cannabis|lodging/i;
const THIRD_PARTY = /(facebook|instagram|yelp|doordash|ubereats|grubhub|tripadvisor|google|toasttab|order\.online|menufy|seamless|postmates|linktr\.ee|opentable)\./i;

// Cuisine label from the dataset's category (kept to a short list so the cuisine pages stay useful)
const CUISINES = [[/mexican|taco|taqueria|burrito|tex_mex/, 'Mexican'], [/pizz/, 'Pizza'], [/chinese|dim_sum|cantonese|szechuan|sichuan/, 'Chinese'],
  [/sushi|japanese|ramen|teriyaki|izakaya/, 'Japanese'], [/thai/, 'Thai'], [/vietnamese|pho/, 'Vietnamese'], [/korean/, 'Korean'], [/indian|pakistani|nepal/, 'Indian'],
  [/italian|pasta/, 'Italian'], [/mediterranean|greek|middle_eastern|lebanese|turkish|falafel/, 'Mediterranean'], [/seafood|fish|oyster|crab/, 'Seafood'],
  [/barbecue|bbq|smokehouse/, 'BBQ'], [/burger/, 'Burgers'], [/steak/, 'Steakhouse'], [/breakfast|brunch|diner|pancake/, 'Breakfast'],
  [/sandwich|deli/, 'Sandwiches'], [/chicken|wings/, 'Chicken'], [/bakery|donut|doughnut|pastry/, 'Bakery'], [/cafe|coffee|tea_room/, 'Cafe'],
  [/ice_cream|dessert|gelato|frozen_yogurt/, 'Dessert'], [/vegan|vegetarian/, 'Vegetarian'], [/american/, 'American'], [/french/, 'French'],
  [/pub|tavern|bar_and_grill|gastropub|sports_bar/, 'Pub']];
const cuisineOf = text => (CUISINES.find(([re]) => re.test(text)) || [])[1] || '';

const titleCase = s => (/[a-z]/.test(s) || s.length < 4 ? s : s.toLowerCase().replace(/(^|[\s\-/(])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/'S\b/g, "'s"));
const digits = s => { const d = String(s || '').replace(/\D/g, ''); return d.length === 11 && d[0] === '1' ? d.slice(1) : d.length === 10 ? d : ''; };
const fmtPhone = s => { const d = digits(s); return d ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : ''; };
const streetKey = a => { const m = String(a || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').match(/^\s*(\d+)\s+(?:[nsew]{1,2}\s+)?([a-z0-9]+)/); return m ? m[1] + ' ' + m[2] : ''; };
const cleanSite = u => {
  u = String(u || '').trim(); if (!u || THIRD_PARTY.test(u)) return '';
  return u.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/[?#].*$/, '').replace(/\/$/, '').slice(0, 200);
};
const cleanCity = c => titleCase(String(c || '').trim());

function judge(row, minConf, states) {
  const name = (row.name || '').trim(), state = (row.state || '').toLowerCase().replace(/^us-/, ''), city = (row.city || '').trim();
  const cat = `${row.category || ''} ${row.hierarchy || ''}`.toLowerCase();
  if (!name || name.length < 2) return 'no name';
  if (!city || !STATES[state] || (states.length && !states.includes(state))) return 'no city or wrong state';
  if (row.status && !/^open$/i.test(row.status.trim())) return 'closed';
  if (+row.confidence < minConf) return 'low confidence';
  if (REJECT.test(cat) || !(/(^|>)restaurant(>|$)/.test(cat.replace(/\s+/g, '>')) || ACCEPT.test(cat))) return 'not a restaurant';
  if (row.brand || isChain(name) || /(#|no\.?\s?)\d{2,}\s*$/i.test(name)) return 'chain';
  return '';
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const file = args.find((a, i) => !a.startsWith('--') && !['--min-confidence', '--limit', '--states', '--show'].includes(args[i - 1]));
  if (!file) { console.log('Usage: node src/import-places.js <places.csv> [--dry-run] [--min-confidence 0.55] [--require-contact] [--states wa,or] [--limit N] [--show 8]'); process.exit(1); }
  const dry = args.includes('--dry-run'), minConf = +opt('--min-confidence', 0.55), limit = +opt('--limit', 0) || Infinity, show = +opt('--show', 5);
  const needContact = args.includes('--require-contact');
  const states = String(opt('--states', '')).toLowerCase().split(',').filter(Boolean);

  await migrate();
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  // What is already listed: look-ups in memory so a 30,000-row file stays fast
  const have = (await q(`SELECT id, state, city_slug, slug, phone, address, lat, source_id, data_source FROM restaurants`)).rows;
  const bySrc = new Set(have.filter(r => r.source_id).map(r => r.data_source + ':' + r.source_id));
  const byKey = new Map(have.map(r => [`${r.state}/${r.city_slug}/${r.slug}`, r]));
  const byPhone = new Map(have.filter(r => digits(r.phone)).map(r => [r.state + ':' + digits(r.phone), r]));

  const skipped = {}, samples = {}, perState = {};
  const skip = (why, name) => { skipped[why] = (skipped[why] || 0) + 1; (samples[why] = samples[why] || []).length < show && samples[why].push(name); };
  let inserted = 0, located = 0, seen = 0;

  for (const row of rows) {
    if (inserted >= limit) break;
    seen++;
    const why = judge(row, minConf, states);
    if (why) { skip(why, row.name); continue; }
    const state = row.state.toLowerCase().replace(/^us-/, '');
    if (needContact && !digits(row.phone) && !cleanSite(row.website)) { skip('no phone or website', row.name); continue; }
    if (bySrc.has('overture:' + row.id)) { skip('already imported', row.name); continue; }

    const i = sanitizeRestaurant({ name: titleCase(row.name.trim()), city: cleanCity(row.city), state, address: row.address, zip: row.zip,
      phone: fmtPhone(row.phone), website: cleanSite(row.website), cuisine: cuisineOf(`${row.category} ${row.hierarchy}`), hours: {}, tagline: {} });
    const citySlug = slugify(i.city), pk = digits(i.phone) ? state + ':' + digits(i.phone) : '';
    const lat = isFinite(+row.lat) && row.lat !== '' ? +row.lat : null, lng = isFinite(+row.lng) && row.lng !== '' ? +row.lng : null;

    // Same place already listed? (same phone, or same name at the same street address)
    let key = `${state}/${citySlug}/${slugify(i.name)}`;
    let dup = (pk && byPhone.get(pk)) || null;
    const clash = byKey.get(key);
    if (!dup && clash && (!clash.address || !streetKey(i.address) || streetKey(clash.address) === streetKey(i.address))) dup = clash;
    if (dup) {
      skip('already listed', i.name);
      if (!dry && dup.lat == null && lat != null) { await q(`UPDATE restaurants SET lat = $2, lng = $3, geo_precision = 'street', geocoded_at = now() WHERE id = $1 AND lat IS NULL`, [dup.id, lat, lng]); dup.lat = lat; located++; }
      continue;
    }
    // A different place that happens to share the name: give it its own page address
    if (clash) {
      const st = slugify(String(i.address).replace(/\b(suite|ste|unit|#).*$/i, '')).slice(0, 30);
      const tries = [...(i.address ? [`${slugify(i.name).slice(0, 44)}-${st}`] : []), ...Array.from({ length: 30 }, (_, n) => `${slugify(i.name).slice(0, 70)}-${n + 2}`)];
      const free = tries.find(s => !byKey.has(`${state}/${citySlug}/${s}`));
      if (!free) { skip('too many with this name', i.name); continue; }
      key = `${state}/${citySlug}/${free}`;
    }
    const slug = key.split('/')[2];
    if (!dry) {
      const r = (await q(`INSERT INTO restaurants (state, city_slug, slug, name, city, address, zip, phone, website, cuisine, lat, lng, geo_precision, geocoded_at,
                                                   phone_source, phone_changed_at, data_source, source_id, source_confidence)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, CASE WHEN $11::float8 IS NOT NULL THEN 'street' END, CASE WHEN $11::float8 IS NOT NULL THEN now() END,
                CASE WHEN $8 <> '' THEN 'dataset' END, CASE WHEN $8 <> '' THEN now() END, 'overture', $13, $14)
        ON CONFLICT DO NOTHING RETURNING id`,
        [state, citySlug, slug, i.name, i.city, i.address, i.zip, i.phone, i.website, i.cuisine, lat, lng, row.id, +row.confidence || null])).rows[0];
      if (!r) { skip('conflict (left alone)', i.name); continue; }
    }
    inserted++; perState[state] = (perState[state] || 0) + 1;
    const rec = { id: 0, state, city_slug: citySlug, slug, phone: i.phone, address: i.address, lat };
    byKey.set(key, rec); if (pk) byPhone.set(pk, rec); bySrc.add('overture:' + row.id);
  }

  console.log(`\n${dry ? 'DRY RUN (nothing changed)' : 'Done'}: read ${seen} of ${rows.length} rows (min confidence ${minConf}${states.length ? ', states ' + states.join(',') : ''})`);
  console.log(`  ${dry ? 'would add' : 'added'}: ${inserted} listings ${Object.entries(perState).map(([s, n]) => `${s.toUpperCase()} ${n}`).join(', ')}`);
  if (located) console.log(`  map location filled in for ${located} existing listings`);
  console.log('  skipped:');
  for (const [why, n] of Object.entries(skipped).sort((a, b) => b[1] - a[1])) console.log(`    ${String(n).padStart(6)}  ${why}${samples[why]?.length ? '   e.g. ' + samples[why].join(' · ') : ''}`);
  await pool.end();
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = { judge, cuisineOf, titleCase, streetKey };
