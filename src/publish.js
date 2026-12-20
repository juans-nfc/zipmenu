// Publishing a draft menu: find or create the restaurant, refresh its details (unless claimed),
// retire the previous menu and make this one current. Used by the review page, owner tools and the web importer.
const { pool } = require('./db');
const { addIds } = require('./extract');
const { sanitizeMenu, sanitizeRestaurant } = require('./menu');
const { STATES, slugify, restaurantUrl } = require('./util');
const geo = require('./geocode');

class PublishError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }

// Phone numbers are compared as digits, so "(509) 555-0142" and "509-555-0142" are the same number
const digits = s => { const d = String(s || '').replace(/\D/g, ''); return d.length === 11 && d[0] === '1' ? d.slice(1) : d; };
const samePhone = (a, b) => digits(a) === digits(b);

// The words search looks at: section names, item names, descriptions and options in every language
function menuText(menu) {
  const out = [];
  const add = v => { if (v && typeof v === 'object') for (const t of Object.values(v)) if (t) out.push(t); };
  for (const s of menu?.sections || []) {
    add(s.name);
    for (const it of s.items || []) { add(it.name); add(it.desc); add(it.options); }
  }
  return [...new Set(out)].join(' \n').slice(0, 200000);
}

async function uniqueSlug(client, state, citySlug, base, address) {
  const street = slugify(String(address || '').replace(/\b(suite|ste|unit|#).*$/i, '')).slice(0, 30);
  const tries = [...(address && street !== 'restaurant' ? [`${base}-${street}`.slice(0, 80)] : []), ...Array.from({ length: 50 }, (_, i) => `${base.slice(0, 76)}-${i + 2}`)];
  for (const slug of tries) {
    if (!(await client.query('SELECT 1 FROM restaurants WHERE state=$1 AND city_slug=$2 AND slug=$3', [state, citySlug, slug])).rowCount) return slug;
  }
  throw new PublishError(409, 'Too many restaurants with this name in this city. Add the street address and try again.');
}

/**
 * Find the restaurant a brand-new upload belongs to, or create it.
 * samePlace: true  = the uploader confirmed it is the listing that already has this name
 *            false = a different restaurant with the same name: gets its own page
 *            undefined + a match = ask (PublishError 409 with the existing listing)
 */
async function findOrCreateRestaurant(client, info, { actor = null, trusted = false, samePlace } = {}) {
  if (!info.name) throw new PublishError(400, 'Add the restaurant name.');
  if (!STATES[info.state] || !info.city) throw new PublishError(400, 'Add the city and state.');
  const key = [info.state, slugify(info.city), slugify(info.name)];
  const existing = (await client.query('SELECT * FROM restaurants WHERE state=$1 AND city_slug=$2 AND slug=$3 FOR UPDATE', key)).rows[0];
  if (existing && (trusted || samePlace === true)) return { r: existing, created: false };
  if (existing && samePlace !== false) {
    throw new PublishError(409, 'A restaurant with this name is already listed in this city.', {
      conflict: { name: existing.name, address: existing.address || '', city: existing.city, state: existing.state.toUpperCase(), url: restaurantUrl(existing) }
    });
  }
  if (existing) key[2] = await uniqueSlug(client, key[0], key[1], key[2], info.address);
  const r = (await client.query(
    `INSERT INTO restaurants (state, city_slug, slug, name, city, address, zip, phone, website, cuisine, hours, tagline, phone_set_by, phone_source, phone_changed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, CASE WHEN $8 <> '' THEN now() END) RETURNING *`,
    [...key, info.name, info.city, info.address, info.zip, info.phone, info.website, info.cuisine, info.hours, info.tagline,
      info.phone && !trusted ? actor : null, info.phone ? (trusted ? 'import' : 'diner') : null])).rows[0];
  return { r, created: true };
}

const DETAIL_KEYS = ['address', 'zip', 'phone', 'website', 'cuisine', 'hours', 'tagline'];
const snapshot = r => Object.fromEntries(DETAIL_KEYS.map(k => [k, r[k] ?? null]));

/**
 * @param {string} draftKey
 * @param {object} menuIn        menu JSON (sections…)
 * @param {object} restaurantIn  name/city/state/address/… (ignored for an existing claimed restaurant)
 * @param {object} [opts]        actor: phone id publishing · trusted: importer/admin · samePlace: see findOrCreateRestaurant
 * @returns {Promise<{restaurant: object, url: string}>}
 */
async function publishDraft(draftKey, menuIn, restaurantIn, opts = {}) {
  const { actor = null, trusted = false, samePlace } = opts;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const draft = (await client.query(`SELECT * FROM menus WHERE draft_key = $1 FOR UPDATE`, [draftKey])).rows[0];
    if (!draft || draft.status !== 'draft') throw new PublishError(404, 'This draft was already published or has expired.');

    const menu = addIds(sanitizeMenu(menuIn));
    if (!menu.sections.length) throw new PublishError(400, 'The menu is empty.');

    const info = sanitizeRestaurant(restaurantIn);
    let r, created = false;
    if (draft.restaurant_id) r = (await client.query('SELECT * FROM restaurants WHERE id = $1 FOR UPDATE', [draft.restaurant_id])).rows[0];
    else ({ r, created } = await findOrCreateRestaurant(client, info, { actor, trusted, samePlace }));
    if (!r) throw new PublishError(404, 'That restaurant is no longer listed.');

    // The lock is checked HERE, against the restaurant the menu will really land on
    const isOwner = !!actor && r.owner_phone_id === actor;
    if (r.menu_locked && !isOwner && !trusted) throw new PublishError(403, 'The owner manages this menu, so it can’t be replaced.');

    if (!r.claimed && !created) {
      // Unclaimed: an upload fills in or corrects contact details, and every change is logged so it can be put back.
      // The phone is special: it is what proves ownership, so a diner can add a missing one but never replace one.
      const before = snapshot(r);
      const hasPhone = !!String(r.phone || '').trim();
      const phoneDiffers = !!info.phone && !samePhone(info.phone, r.phone);
      const setPhone = phoneDiffers && (!hasPhone || trusted);
      if (phoneDiffers && hasPhone && !trusted) {
        await client.query(`INSERT INTO listing_changes (restaurant_id, phone_id, kind, before, after) VALUES ($1,$2,'phone_suggestion',$3,$4)`,
          [r.id, actor, { phone: r.phone }, { phone: info.phone }]);
      }
      r = (await client.query(
        `UPDATE restaurants SET address = COALESCE(NULLIF($2,''), address), zip = COALESCE(NULLIF($3,''), zip),
           phone = CASE WHEN $10 THEN $4 ELSE phone END, website = COALESCE(NULLIF($5,''), website),
           cuisine = COALESCE(NULLIF($6,''), cuisine),
           hours = CASE WHEN ($7::jsonb->>'en') <> '' OR ($7::jsonb->>'es') <> '' THEN $7::jsonb ELSE hours END,
           tagline = CASE WHEN ($8::jsonb->>'en') <> '' OR ($8::jsonb->>'es') <> '' THEN $8::jsonb ELSE tagline END,
           phone_set_by = CASE WHEN $10 THEN $9 ELSE phone_set_by END,
           phone_source = CASE WHEN $10 THEN $11 ELSE phone_source END,
           phone_changed_at = CASE WHEN $10 THEN now() ELSE phone_changed_at END,
           updated_at = now() WHERE id = $1 RETURNING *`,
        [r.id, info.address, info.zip, info.phone, info.website, info.cuisine, info.hours, info.tagline, trusted ? null : actor, setPhone, trusted ? 'import' : 'diner'])).rows[0];
      const after = snapshot(r);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        await client.query(`INSERT INTO listing_changes (restaurant_id, phone_id, kind, before, after) VALUES ($1,$2,'details',$3,$4)`, [r.id, actor, before, after]);
      }
    }

    // Who published it decides the label on the page ("verified by owner" only for the owner's own menus)
    const source = draft.source === 'web' ? 'web' : isOwner ? 'owner' : 'diner';
    await client.query(`UPDATE menus SET status = 'replaced' WHERE restaurant_id = $1 AND status = 'published'`, [r.id]);
    await client.query(`UPDATE menus SET status = 'published', restaurant_id = $2, data = $3, source = $4, published_at = now() WHERE id = $1`, [draft.id, r.id, menu, source]);
    await client.query(`UPDATE restaurants SET current_menu_id = $2, menu_text = $3, updated_at = now() WHERE id = $1`, [r.id, draft.id, menuText(menu)]);
    await client.query('COMMIT');
    geo.enqueue(r.id);
    return { restaurant: r, url: restaurantUrl(r) };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505' && !(e instanceof PublishError)) throw new PublishError(409, 'Someone just added this restaurant. Please try again.');
    throw e;
  } finally { client.release(); }
}

module.exports = { publishDraft, PublishError, findOrCreateRestaurant, menuText, samePhone };
