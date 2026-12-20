// Reviews: star rating + comment, one per verified phone per restaurant. Owners can reply.
const express = require('express');
const { q } = require('./db');
const phone = require('./phone');

const PER_DAY = 5;
const str = (v, n) => (typeof v === 'string' ? v.trim().replace(/\s+\n/g, '\n').slice(0, n) : '');

async function forRestaurant(restaurantId) {
  const { rows } = await q(
    `SELECT id, phone_id, rating, body, display_name, owner_reply, replied_at, created_at, updated_at
     FROM reviews WHERE restaurant_id = $1 AND NOT hidden ORDER BY created_at DESC LIMIT 100`, [restaurantId]);
  // Count and average come from ALL reviews (the list shows the newest 100), same as the directory cards
  const t = (await q(`SELECT count(*) n, round(avg(rating)::numeric, 1) avg FROM reviews WHERE restaurant_id = $1 AND NOT hidden`, [restaurantId])).rows[0];
  return { rows, count: +t.n, avg: t.avg === null ? null : +t.avg };
}

const router = express.Router();
const fail = (res, status, error) => res.status(status).json({ error });

router.post('/api/r/:id/review', express.json(), async (req, res, next) => {
  try {
    const p = await phone.currentPhone(req);
    if (!p) return fail(res, 401, 'Verify your mobile number to leave a review.');
    const r = (await q('SELECT id, owner_phone_id FROM restaurants WHERE id = $1 AND NOT is_hidden', [+req.params.id || 0])).rows[0];
    if (!r) return fail(res, 404, 'Restaurant not found.');
    if (r.owner_phone_id === p.id) return fail(res, 403, 'Owners can reply to reviews but can’t review their own restaurant.');
    const rating = parseInt(req.body.rating, 10);
    if (!(rating >= 1 && rating <= 5)) return fail(res, 400, 'Pick 1 to 5 stars.');
    const name = str(req.body.name, 40);
    if (name.length < 2) return fail(res, 400, 'Add the name to show with your review.');
    const body = str(req.body.body, 1500);
    const recent = +(await q(`SELECT count(*) c FROM reviews WHERE phone_id = $1 AND updated_at > now() - interval '1 day'`, [p.id])).rows[0].c;
    if (recent >= PER_DAY) return fail(res, 429, 'You’ve reviewed a lot today. Try again tomorrow.');
    await q(`INSERT INTO reviews (restaurant_id, phone_id, rating, body, display_name) VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (restaurant_id, phone_id) DO UPDATE SET rating = $3, body = $4, display_name = $5, updated_at = now()`,
      [r.id, p.id, rating, body, name]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/api/r/:id/review/delete', async (req, res, next) => {
  try {
    const p = await phone.currentPhone(req);
    if (!p) return fail(res, 401, 'Verify your mobile number first.');
    await q('DELETE FROM reviews WHERE restaurant_id = $1 AND phone_id = $2', [+req.params.id || 0, p.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/api/reviews/:rid/reply', express.json(), async (req, res, next) => {
  try {
    const p = await phone.currentPhone(req);
    if (!p) return fail(res, 401, 'Verify your mobile number first.');
    const rv = (await q(`SELECT rv.id FROM reviews rv JOIN restaurants r ON r.id = rv.restaurant_id
                         WHERE rv.id = $1 AND r.owner_phone_id = $2`, [+req.params.rid || 0, p.id])).rows[0];
    if (!rv) return fail(res, 403, 'Only the restaurant’s owner can reply.');
    const text = str(req.body.text, 1000);
    await q('UPDATE reviews SET owner_reply = $2, replied_at = CASE WHEN $2::text IS NULL THEN NULL ELSE now() END WHERE id = $1', [rv.id, text || null]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = { router, forRestaurant };
