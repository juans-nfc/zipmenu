#!/usr/bin/env node
// Import menus from restaurants' own websites.
//
//   docker compose exec app node src/import.js seed/wenatchee-98801-98802.csv            # make drafts to review
//   docker compose exec app node src/import.js seed/wenatchee-98801-98802.csv --publish  # publish directly
//   ... --only "Shakti"                                                                    # just matching rows
//   ... --refresh                                                                         # also re-read restaurants that already have a menu
//   ... --debug                                                                           # save page text to /tmp/zipmenu-import/
//
// CSV columns: name,city,state,zip,address,phone,website,menu_url,cuisine
// menu_url is optional; without it the menu page/PDF is found from the website's links.
const fs = require('fs');
const crypto = require('crypto');
const { q, pool, migrate } = require('./db');
const { extractMenu } = require('./extract');
const { collectMenu } = require('./web');
const { publishDraft } = require('./publish');
const { STATES, slugify, restaurantUrl } = require('./util');
const { sanitizeRestaurant } = require('./menu');

// Make sure the restaurant is listed (map + directory) even when we have no menu for it yet
async function ensureListing(row, state) {
  const i = sanitizeRestaurant({ ...row, state, hours: {}, tagline: {} });
  const key = [state, slugify(row.city), slugify(row.name)];
  const r = (await q(`INSERT INTO restaurants (state, city_slug, slug, name, city, address, zip, phone, website, cuisine, phone_source, phone_changed_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, CASE WHEN $8 <> '' THEN 'import' END, CASE WHEN $8 <> '' THEN now() END) ON CONFLICT (state, city_slug, slug) DO UPDATE SET updated_at = restaurants.updated_at RETURNING *`,
    [...key, i.name, i.city, i.address, i.zip, i.phone, i.website, i.cuisine])).rows[0];
  return r;
}

function parseCsv(text) {
  const rows = []; let row = [], cell = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') inQ = false; else cell += c; }
    else if (c === '"') inQ = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(v => v.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some(v => v.trim())) rows.push(row);
  const head = rows.shift().map(h => h.trim().toLowerCase());
  return rows.map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const args = process.argv.slice(2);
  const file = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--only');
  const publish = args.includes('--publish');
  const debug = args.includes('--debug');
  const refresh = args.includes('--refresh');
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1].toLowerCase() : '';
  if (!file) { console.log('Usage: node src/import.js <file.csv> [--publish] [--only "name"] [--debug]'); process.exit(1); }

  await migrate();
  const rows = parseCsv(fs.readFileSync(file, 'utf8')).filter(r => !only || r.name.toLowerCase().includes(only));
  const site = process.env.PUBLIC_URL || '';
  const results = [];

  for (const row of rows) {
    const state = row.state.toLowerCase();
    console.log(`\n▶ ${row.name} (${row.city}, ${row.state})`);
    try {
      if (!row.name || !row.city || !STATES[state]) throw new Error('needs name, city and state');
      if (!row.website) {
        const r = await ensureListing(row, state);
        console.log('  listed without a menu (no website):', site + restaurantUrl(r));
        results.push([row.name, 'listed, menu needed ' + site + restaurantUrl(r)]);
        continue;
      }
      const existing = (await q('SELECT * FROM restaurants WHERE state=$1 AND city_slug=$2 AND slug=$3', [state, slugify(row.city), slugify(row.name)])).rows[0];
      if (existing?.claimed) { console.log('  skipped: claimed by its owner'); results.push([row.name, 'skipped (claimed)']); continue; }
      if (existing?.current_menu_id && !refresh) { console.log('  skipped: already has a menu (use --refresh to read it again)'); results.push([row.name, 'skipped (already has a menu)']); continue; }

      const content = await collectMenu(row.website, row.menu_url || '');
      const found = content.texts.length + content.pdfs.length + content.images.length;
      if (!found) throw new Error('no readable menu found on the website (it may load with JavaScript or live on an ordering site)');
      console.log(`  found: ${content.texts.length} page(s) of text, ${content.pdfs.length} PDF(s), ${content.images.length} image(s)`);
      content.sources.forEach(s => console.log('   ·', s));

      if (debug) {
        fs.mkdirSync('/tmp/zipmenu-import', { recursive: true });
        const f = `/tmp/zipmenu-import/${slugify(row.name)}.txt`;
        fs.writeFileSync(f, content.seenText || '(no page text)');
        console.log('  debug: page text saved to', f);
      }
      const { menu, usage, model } = await extractMenu({ texts: content.texts, pdfs: content.pdfs.map(p => p.buf), images: content.images.map(i => i.buf) });
      const items = (menu.sections || []).reduce((n, s) => n + (s.items || []).length, 0);
      (menu.warnings || []).forEach(w => console.log('  AI note:', w));
      if (!items) throw new Error('the AI found no menu items in that content' + (debug ? '' : ' (rerun with --debug to see the page text)'));
      console.log(`  read ${menu.sections.length} sections, ${items} items (${usage?.input_tokens || 0} in / ${usage?.output_tokens || 0} out tokens)`);

      // The CSV is the source of truth for name and location; the AI fills the gaps
      const ai = menu.restaurant || {};
      menu.restaurant = {
        ...ai, name: row.name, city: row.city, state, zip: row.zip || ai.zip || '',
        address: row.address || ai.address || '', phone: row.phone || ai.phone || '',
        website: row.website.replace(/^https?:\/\//, '').replace(/\/$/, ''), cuisine: row.cuisine || ai.cuisine || ''
      };
      menu.found = [];

      const key = crypto.randomBytes(12).toString('base64url');
      await q(`INSERT INTO menus (draft_key, restaurant_id, data, photos, source, source_url, ai_model, ai_input_tokens, ai_output_tokens)
               VALUES ($1,$2,$3,'{}','web',$4,$5,$6,$7)`,
        [key, existing?.id || null, menu, content.sources[0], model, usage?.input_tokens || 0, usage?.output_tokens || 0]);

      if (publish) {
        const { url } = await publishDraft(key, menu, menu.restaurant, { trusted: true });
        console.log('  ✓ published', site + url);
        results.push([row.name, 'published ' + site + url]);
      } else {
        console.log('  ✓ draft ready — review (signed in as an ADMIN_PHONES number):', `${site}/review/${key}`);
        results.push([row.name, `review ${site}/review/${key}`]);
      }
    } catch (e) {
      console.log('  ✗', e.message);
      let listed = '';
      if (row.name && row.city && STATES[state]) {
        try { const r = await ensureListing(row, state); listed = ` (listed without a menu: ${site + restaurantUrl(r)})`; } catch {}
      }
      results.push([row.name, 'failed: ' + e.message + listed]);
    }
    await sleep(2000);
  }

  console.log('\n──────── Summary ────────');
  for (const [n, r] of results) console.log(`${n}: ${r}`);
  await pool.end();
}

main().catch(e => { console.error(e); process.exit(1); });
