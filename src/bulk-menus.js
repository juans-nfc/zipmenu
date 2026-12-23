#!/usr/bin/env node
// Read menus from the websites of listed restaurants that have none yet, and publish them as
// "Menu from the restaurant's website" (the page shows where it came from). Slow on purpose: polite to sites, capped per day.
//
//   docker compose exec app node src/bulk-menus.js --limit 25 --publish          # first batch: look at what it publishes
//   docker compose exec app node src/bulk-menus.js --limit 100 --publish --state wa --city wenatchee
//   docker compose exec app node src/bulk-menus.js --limit 25                    # only saves drafts (review at the printed /review links as admin)
//   docker compose exec app node src/bulk-menus.js --dry-run                     # how many restaurants are waiting
//   docker compose exec app node src/bulk-menus.js --revert 20261221T1030        # take back everything one run published
//   options: --min-items 6  --daily 150 (max reads per 24 h, or BULK_MENU_DAILY)  --minutes 60 (stop after)  --pause 2000  --no-precheck
//
// Chains: restaurants that share one website address are read once. If that fails, the other locations inherit the result
// (so a chain with 20 listings costs one attempt, not 20); if it works, each location gets the menu (after its own name check).
// Pre-check: a page that is only text and shows fewer than 3 prices is not sent to the AI (saves the call); photos and PDFs always are.
//
// Skipped on purpose: claimed or locked restaurants, ones that already have a menu, social/ordering-site addresses,
// private network addresses, sites whose robots.txt says no. Each restaurant is tried once, then again after 90 days.
const crypto = require('crypto');
const { q, pool, migrate } = require('./db');
const { extractMenu } = require('./extract');
const { collectMenu } = require('./web');
const { publishDraft } = require('./publish');
const { restaurantUrl } = require('./util');

const THIRD_PARTY = /(facebook|instagram|yelp|doordash|ubereats|grubhub|tripadvisor|google|toasttab|order\.online|menufy|seamless|postmates|linktr\.ee|opentable|squareup|clover\.com|wixsite|business\.site)\./i;
const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const GENERIC = new Set(['the', 'and', 'restaurant', 'cafe', 'grill', 'bar', 'kitchen', 'house', 'bistro', 'pizza', 'pizzeria', 'taqueria', 'las', 'los', 'del', 'de', 'la', 'el', 'cantina', 'food', 'truck', 'bakery', 'coffee', 'tavern', 'pub', 'mexican', 'chinese', 'thai', 'sushi', 'bbq']);
// Does the page we read look like it belongs to this restaurant? (a wrong website in a dataset must not give it someone else's menu)
function nameMatches(dbName, pageText, aiName) {
  const hay = fold(pageText) + ' ' + fold(aiName);
  const toks = fold(dbName).split(' ').filter(t => t.length >= 3);
  const strong = toks.filter(t => !GENERIC.has(t));
  const use = strong.length ? strong : toks;
  return use.length > 0 && use.some(t => hay.includes(t));
}
const countItems = m => (m.sections || []).reduce((n, s) => n + (s.items || []).length, 0);
const pricedShare = m => { const all = (m.sections || []).flatMap(s => s.items || []); return all.length ? all.filter(i => i.price != null || i.price_text).length / all.length : 0; };
// Same website? (host + path, no www / scheme / query / trailing slash)
const keyOf = w => { try { const u = new URL(/^https?:\/\//i.test(w) ? w : 'https://' + w); return u.hostname.replace(/^www\./, '').toLowerCase() + u.pathname.replace(/\/+$/, '').toLowerCase(); } catch { return ''; } };
// Does text-only content show prices at all? Pages with none are not worth an AI call.
const priceHits = t => (String(t || '').match(/\$\s?\d|\b\d{1,3}\.\d{2}\b/g) || []).length;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  await migrate();

  if (args.includes('--revert')) {
    const batch = opt('--revert', '');
    const ids = (await q(`SELECT id, restaurant_id FROM menus WHERE batch = $1 AND status = 'published'`, [batch])).rows;
    for (const m of ids) {
      await q(`UPDATE menus SET status = 'replaced' WHERE id = $1`, [m.id]);
      await q(`UPDATE restaurants SET current_menu_id = NULL, menu_text = '', menu_fetch_status = 'reverted', updated_at = now() WHERE id = $1 AND current_menu_id = $2`, [m.restaurant_id, m.id]);
    }
    console.log(`Took back ${ids.length} menu(s) from run ${batch}.`);
    return pool.end();
  }

  const publish = args.includes('--publish'), dry = args.includes('--dry-run');
  const limit = +opt('--limit', 25), minItems = +opt('--min-items', 6), daily = +opt('--daily', process.env.BULK_MENU_DAILY || 150);
  const minutes = +opt('--minutes', 0), pause = +opt('--pause', 2000);
  const state = String(opt('--state', '')).toLowerCase(), city = String(opt('--city', '')).toLowerCase();
  const batch = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);
  const site = process.env.PUBLIC_URL || '';

  const where = `NOT is_hidden AND NOT claimed AND NOT menu_locked AND current_menu_id IS NULL AND website <> ''
    AND (menu_fetch_at IS NULL OR menu_fetch_at < now() - interval '90 days') AND ($1 = '' OR state = $1) AND ($2 = '' OR city_slug = $2)`;
  const waiting = +(await q(`SELECT count(*) n FROM restaurants WHERE ${where}`, [state, city])).rows[0].n;
  const usedToday = +(await q(`SELECT count(*) n FROM menus WHERE source = 'web' AND batch IS NOT NULL AND created_at > now() - interval '24 hours'`)).rows[0].n;
  console.log(`${waiting} restaurant(s) with a website and no menu are waiting. Reads in the last 24 h: ${usedToday} of ${daily}.`);
  if (dry) return pool.end();

  const todo = Math.min(limit, Math.max(0, daily - usedToday));
  if (!todo) { console.log('Daily limit reached. Raise it with --daily or BULK_MENU_DAILY if you mean to.'); return pool.end(); }
  const rows = (await q(`SELECT * FROM restaurants WHERE ${where} ORDER BY source_confidence DESC NULLS LAST, id LIMIT $3`, [state, city, todo])).rows;
  console.log(`Run ${batch}: trying ${rows.length}${publish ? ' (publishing)' : ' (drafts only)'}\n`);

  const stats = {}, started = Date.now(), published = [];
  const precheck = !args.includes('--no-precheck');
  const failed = new Map(), worked = new Map();   // website key -> result of the first location tried this run
  const mark = async (r, status, note) => { stats[status] = (stats[status] || 0) + 1; await q(`UPDATE restaurants SET menu_fetch_at = now(), menu_fetch_status = $2, menu_fetch_note = $3 WHERE id = $1`, [r.id, status, String(note || '').slice(0, 300)]); };
  // A website that gave nothing: its other waiting locations (even beyond this run's limit) get the same result instead of being retried one by one
  const failSite = async (r, status, note) => {
    const key = keyOf(r.website); if (!key || THIRD_PARTY.test(r.website)) return;
    failed.set(key, { status, note });
    const host = key.split('/')[0];
    const sib = (await q(`SELECT id, website FROM restaurants WHERE ${where} AND id <> $3 AND lower(website) LIKE $4`, [state, city, r.id, '%' + host + '%'])).rows.filter(x => keyOf(x.website) === key);
    if (sib.length) await q(`UPDATE restaurants SET menu_fetch_at = now(), menu_fetch_status = $2, menu_fetch_note = $3 WHERE id = ANY($1)`, [sib.map(x => x.id), status, ('same website as ' + r.name + ': ' + note).slice(0, 300)]);
  };

  for (const r of rows) {
    if (minutes && Date.now() - started > minutes * 60000) { console.log('Time limit reached.'); break; }
    console.log(`▶ ${r.name} (${r.city}, ${r.state.toUpperCase()}) ${r.website}`);
    const wkey = keyOf(r.website);
    if (failed.has(wkey)) { const f = failed.get(wkey); await mark(r, f.status, 'same website as another listing: ' + f.note); console.log('  skipped: same website already tried (' + f.note + ')'); continue; }
    try {
      if (THIRD_PARTY.test(r.website)) { await mark(r, 'none', 'website is a social or ordering page'); console.log('  skipped: not the restaurant’s own site'); continue; }
      const url = /^https?:\/\//i.test(r.website) ? r.website : 'https://' + r.website;
      let content, pageText, menu, usage, model, items;
      if (worked.has(wkey)) {   // another location of the same chain already gave a menu: reuse it, no new read or AI call
        const w = worked.get(wkey);
        if (!nameMatches(r.name, w.pageText, w.menu.restaurant?.name)) { await mark(r, 'mismatch', 'site is for another name'); console.log(`  not published: the site does not mention "${r.name}"`); continue; }
        content = { sources: w.sources }; pageText = w.pageText; menu = JSON.parse(JSON.stringify(w.menu)); usage = {}; model = w.model + ' (reused)'; items = countItems(menu);
      } else {
      content = await collectMenu(url, '');
      if (!(content.texts.length + content.pdfs.length + content.images.length)) { await mark(r, 'none', 'no readable menu on the website'); await failSite(r, 'none', 'no readable menu on the website'); console.log('  no menu found'); await sleep(pause); continue; }
      pageText = content.texts.map(t => t.text).join(' ') + ' ' + (content.seenText || '');
      if (precheck && !content.pdfs.length && !content.images.length && priceHits(pageText) < 3) {
        await mark(r, 'thin', 'page text shows no prices (AI not called)'); await failSite(r, 'thin', 'page text shows no prices (AI not called)'); console.log('  not sent to the AI: the page shows no prices'); await sleep(pause); continue;
      }
      ({ menu, usage, model } = await extractMenu({ texts: content.texts, pdfs: content.pdfs.map(p => p.buf), images: content.images.map(i => i.buf) }));
      items = countItems(menu);
      if (menu.is_menu === false || items < minItems || pricedShare(menu) < 0.5) {
        const why = `${items} items, ${Math.round(pricedShare(menu) * 100)}% priced`;
        await mark(r, 'thin', why); await failSite(r, 'thin', why); console.log(`  not published: only ${items} items / ${Math.round(pricedShare(menu) * 100)}% with prices`); await sleep(pause); continue;
      }
      if (!nameMatches(r.name, pageText, menu.restaurant?.name)) {
        await mark(r, 'mismatch', `site seems to be for "${menu.restaurant?.name || '?'}"`); console.log(`  not published: the site does not mention "${r.name}"`); await sleep(pause); continue;
      }
      worked.set(wkey, { menu: JSON.parse(JSON.stringify(menu)), pageText, sources: content.sources, model });
      }
      menu.found = [];
      // The listing stays the source of truth for name, address and phone; only the menu comes from the website
      menu.restaurant = { name: r.name, city: r.city, state: r.state, zip: r.zip || '', address: r.address || '', phone: r.phone || '', website: r.website, cuisine: r.cuisine || '' };
      const key = crypto.randomBytes(12).toString('base64url');
      await q(`INSERT INTO menus (draft_key, restaurant_id, data, photos, source, source_url, ai_model, ai_input_tokens, ai_output_tokens, batch)
               VALUES ($1,$2,$3,'{}','web',$4,$5,$6,$7,$8)`, [key, r.id, menu, content.sources[0], model, usage?.input_tokens || 0, usage?.output_tokens || 0, batch]);
      if (publish) {
        const { url: path } = await publishDraft(key, menu, menu.restaurant, { trusted: true });
        await mark(r, 'published', `${items} items from ${content.sources[0]}`); published.push(site + path); console.log(`  ✓ published ${items} items → ${site + path}`);
      } else {
        await mark(r, 'draft', `review ${key}`); console.log(`  ✓ draft (${items} items) → ${site}/review/${key}`);
      }
    } catch (e) {
      await mark(r, 'error', e.message).catch(() => {}); await failSite(r, 'error', e.message).catch(() => {}); console.log('  ✗', e.message);
    }
    await sleep(pause);
  }
  console.log(`\nRun ${batch} finished: ${Object.entries(stats).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing tried'}`);
  if (published.length) console.log(`To take this run back: node src/bulk-menus.js --revert ${batch}`);
  await pool.end();
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = { nameMatches, pricedShare, countItems, keyOf, priceHits };
