// Publishing a draft menu: find or create the restaurant, refresh its details (unless claimed),
// retire the previous menu and make this one current. Used by the review page and the web importer.
const { pool } = require('./db');
const { addIds } = require('./extract');
const { sanitizeMenu, sanitizeRestaurant } = require('./menu');
const { STATES, slugify, restaurantUrl } = require('./util');
const geo = require('./geocode');

class PublishError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function findOrCreateRestaurant(client, info, setBy = null) {
  if (!info.name) throw new PublishError(400, 'Add the restaurant name.');
  if (!STATES[info.state] || !info.city) throw new PublishError(400, 'Add the city and state.');
  const key = [info.state, slugify(info.city), slugify(info.name)];
  let r = (await client.query('SELECT * FROM restaurants WHERE state=$1 AND city_slug=$2 AND slug=$3 FOR UPDATE', key)).rows[0];
  if (!r) {
    r = (await client.query(
      `INSERT INTO restaurants (state, city_slug, slug, name, city, address, zip, phone, website, cuisine, hours, tagline, phone_set_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [...key, info.name, info.city, info.address, info.zip, info.phone, info.website, info.cuisine, info.hours, info.tagline, info.phone ? setBy : null])).rows[0];
  }
  return r;
}

/**
 * @param {string} draftKey
 * @param {object} menuIn        menu JSON (sections…)
 * @param {object} restaurantIn  name/city/state/address/… (ignored fields for an existing claimed restaurant)
 * @returns {Promise<{restaurant: object, url: string}>}
 */
async function publishDraft(draftKey, menuIn, restaurantIn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const draft = (await client.query(`SELECT * FROM menus WHERE draft_key = $1 FOR UPDATE`, [draftKey])).rows[0];
    if (!draft || draft.status !== 'draft') throw new PublishError(404, 'This draft was already published or has expired.');

    const menu = addIds(sanitizeMenu(menuIn));
    if (!menu.sections.length) throw new PublishError(400, 'The menu is empty.');

    const info = sanitizeRestaurant(restaurantIn);
    let r = draft.restaurant_id
      ? (await client.query('SELECT * FROM restaurants WHERE id = $1 FOR UPDATE', [draft.restaurant_id])).rows[0]
      : await findOrCreateRestaurant(client, info, draft.uploader_phone_id);

    if (!r.claimed) {
      // Unclaimed: the newest upload fills in or corrects contact details. Claimed: the owner's details are never touched.
      r = (await client.query(
        `UPDATE restaurants SET address = COALESCE(NULLIF($2,''), address), zip = COALESCE(NULLIF($3,''), zip),
           phone = COALESCE(NULLIF($4,''), phone), website = COALESCE(NULLIF($5,''), website),
           cuisine = COALESCE(NULLIF($6,''), cuisine),
           hours = CASE WHEN ($7::jsonb->>'en') <> '' OR ($7::jsonb->>'es') <> '' THEN $7::jsonb ELSE hours END,
           tagline = CASE WHEN ($8::jsonb->>'en') <> '' OR ($8::jsonb->>'es') <> '' THEN $8::jsonb ELSE tagline END,
           phone_set_by = CASE WHEN NULLIF($4,'') IS NOT NULL AND $4 IS DISTINCT FROM phone THEN $9 ELSE phone_set_by END,
           updated_at = now() WHERE id = $1 RETURNING *`,
        [r.id, info.address, info.zip, info.phone, info.website, info.cuisine, info.hours, info.tagline, draft.uploader_phone_id])).rows[0];
    }

    await client.query(`UPDATE menus SET status = 'replaced' WHERE restaurant_id = $1 AND status = 'published'`, [r.id]);
    await client.query(`UPDATE menus SET status = 'published', restaurant_id = $2, data = $3, published_at = now() WHERE id = $1`, [draft.id, r.id, menu]);
    await client.query(`UPDATE restaurants SET current_menu_id = $2, updated_at = now() WHERE id = $1`, [r.id, draft.id]);
    await client.query('COMMIT');
    geo.enqueue(r.id);
    return { restaurant: r, url: restaurantUrl(r) };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

module.exports = { publishDraft, PublishError, findOrCreateRestaurant };
