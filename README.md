# ZipMenu (zipmenu.com) — v0.1

Free AI menus and a directory for small, local restaurants. Anyone snaps a photo of a menu, Claude reads it into structured JSON (English + Spanish), the uploader checks it, and it goes live at `zipmenu.com/<state>/<city>/<restaurant>` in one of four templates.

## What's in v0.1

| Page | What it does |
|---|---|
| `/` | Directory: search (name, cuisine, city, **any dish on any menu**), filter by state / city / cuisine, **list + map** with “Search this area” and “Near me” |
| `/api/map?bbox=w,s,e,n` | Restaurants inside a map area (same `q` / `cuisine` filters) |
| `/<state>/<city>` | City directory page (SEO landing page) |
| `/add` | Upload 1–6 menu photos + city/state; `/add?r=<id>` uploads a newer menu for an existing restaurant |
| `/review/<key>` | Edit what the AI read (EN/ES names, descriptions, prices, sections) beside the photos, then publish |
| `/<state>/<city>/<slug>` | Public menu. `?lang=es` Spanish, `?t=cantina` previews a template. schema.org Menu JSON-LD, hreflang |
| `/claim/<id>` | Placeholder for the owner claim flow (next phase) |

**Text orders:** when a restaurant has `text_orders = true` and an `sms_number`, items become tappable and a bar builds an SMS on the diner's own phone (`sms:` link). No texting service, no 10DLC. Only owners will be able to turn this on.

**Templates:** `classic` (default), `cantina`, `chalk`, `modern` — all in `public/templates.css`, all styling the same markup. Add one = add a CSS block + an entry in `TEMPLATES` in `src/util.js`.

## Run it

```bash
cp .env.example .env      # set ANTHROPIC_API_KEY and POSTGRES_PASSWORD
docker compose up -d --build
# app on 127.0.0.1:3010 (APP_PORT in .env) — Apache proxies zipmenu.com to it
```

Update to the latest version from GitHub:

```bash
./deploy.sh
```

Local test without an API key: set `MOCK_EXTRACT=1` and every upload returns a sample menu.

The schema in `src/schema.sql` is applied automatically on every start (idempotent).

## Menu JSON

```json
{
  "source_language": "es",
  "sections": [{
    "id": "s1",
    "name": {"en": "Tacos", "es": "Tacos"},
    "note": {"en": "Corn tortillas", "es": "Tortilla de maíz"},
    "items": [{
      "id": "91e45ac2",
      "name": {"en": "Al Pastor", "es": "Al Pastor"},
      "desc": {"en": "Marinated pork, pineapple", "es": "Cerdo adobado con piña"},
      "price": 2.75,
      "price_text": "",            // "S 8 / L 12", "Market price" when not one number
      "options": {"en": "", "es": ""},
      "tags": ["spicy"]            // spicy | veg | vegan | gf | new | popular
    }]
  }]
}
```

Restaurant details (name, address, phone, hours, cuisine, tagline) live on the `restaurants` row. Each upload is a row in `menus`; publishing marks the previous menu `replaced`, so history is kept.

## How the AI step works

`src/extract.js` resizes photos to ≤1600 px JPEG (sharp, EXIF-rotated), sends all pages in one request with a forced `save_menu` tool call, so the output always matches the schema. Model is `ANTHROPIC_MODEL` (default Sonnet). Token counts are saved per menu (`ai_input_tokens`, `ai_output_tokens`) so you can watch cost. Uploads are rate-limited per IP (`UPLOADS_PER_HOUR`).

## Phone verification (anti-spam)

Uploading and publishing need a verified US mobile number: the diner gets a 6-digit code by text, and a signed cookie keeps them verified for 30 days on that device. Limits: codes expire in 10 min, 5 wrong tries, 3 codes/number/hour, 6 codes/IP/hour, `UPLOADS_PER_PHONE_DAY` uploads per number. Only the uploader's number can publish their draft. Numbers are never shown publicly.

Set `SMS_PROVIDER` in `.env` — `log` (testing: code appears in `docker compose logs app`), `textbee`, `twilio` (Verify) or `telnyx` (Verify) — plus `SESSION_SECRET`.

Block a spammer and hide what they uploaded:

```bash
docker compose exec db psql -U zipmenu -c "select p.id, p.e164, count(m.*) uploads from phones p left join menus m on m.uploader_phone_id = p.id group by p.id order by uploads desc limit 20;"
docker compose exec db psql -U zipmenu -c "update phones set blocked = true where e164 = '+15095550142';"
docker compose exec db psql -U zipmenu -c "update restaurants set is_hidden = true where current_menu_id in (select m.id from menus m join phones p on p.id = m.uploader_phone_id where p.e164 = '+15095550142');"
```

## Restaurant listings, owners and reviews

- **Listings without a menu** show in the directory and on the map as “Menu needed”, with an *Add this menu* button. The importer lists any row without a website (or whose menu couldn't be read).
- **Claiming** (`/claim/<id>`): a phone-verified person gets a 6-digit code **called or texted to the restaurant's public phone number** on the listing. Anti-hijack: a person can't claim with a phone number they added to the listing themselves; failures point to `ADMIN_EMAIL`. With Twilio, turn on the **Voice** channel in the Verify service so calls work (landlines).
- **Owner tools** (`/owner/<id>`): edit menu (opens the editor), upload new photos, template, text orders (+ receiving number), lock menu (diners can't upload new versions), details, give up ownership. Owners reply to reviews on the restaurant page.
- **Reviews**: 1–5 stars + comment, verified phone required, one per phone per restaurant (editable/deletable), 5/day per phone, owners can't review their own place. Shown with averages on cards, map popups and as schema.org `AggregateRating`.

Admin SQL:

```bash
# hide a review
docker compose exec db psql -U zipmenu -c "update reviews set hidden = true where id = 123;"
# see claims
docker compose exec db psql -U zipmenu -c "select id, name, claimed_at from restaurants where claimed order by claimed_at desc;"
# undo a claim
docker compose exec db psql -U zipmenu -c "update restaurants set claimed = false, owner_phone_id = null, menu_locked = false where id = 123;"
```

## Import menus from restaurant websites

`src/import.js` reads a CSV of restaurants (`name,city,state,zip,address,phone,website,menu_url,cuisine`), finds each menu on the
restaurant's **own website** (menu page text, linked menu PDFs, menu images), reads it with Claude and saves it.

```bash
docker compose exec app node src/import.js seed/wenatchee-98801-98802.csv             # drafts → prints a review link for each
docker compose exec app node src/import.js seed/wenatchee-98801-98802.csv --publish   # publish without review
docker compose exec app node src/import.js seed/wenatchee-98801-98802.csv --only "shakti"
docker compose exec app node src/import.js seed/wenatchee-batch2.csv                  # 26 more Wenatchee-area places
```

- Only the restaurant's own site is used; links to Facebook, Toast, DoorDash, Yelp, OpenTable etc. are skipped. `robots.txt` is respected.
- Imported menus show “Menu from the restaurant's website” with a link to the source. Claimed restaurants are never overwritten, and restaurants that already have a menu are skipped unless you add `--refresh`.
- Sites that build the menu with JavaScript (some Wix/Squarespace/Toast pages) show no text to read; the row fails with a clear message. Give that row a `menu_url` pointing at a PDF, or add the menu by photo.

## Map

- Pins are placed from each restaurant's address after publish, in a slow background queue: **US Census geocoder** (free, no key) for street addresses, then **OpenStreetMap Nominatim** (1 request/second, contact in `GEOCODE_CONTACT`). City-only listings get a city point, spread slightly so pins don't stack. Anything missing is retried on startup.
- Map tiles: **CARTO Voyager** over OpenStreetMap data, via Leaflet 1.9.4 from cdnjs. Needs `CARTO_KEY` in `.env` (free from carto.com/basemaps/apikey; free tier is 1M tile requests/month for commercial use). The key is sent to browsers — restrict it to zipmenu.com in the CARTO dashboard.
- Logo: `public/logo.svg` (Local pin). Favicons and the home-screen icon are in `public/`.

## Rules that protect the data

- Diner uploads never overwrite a **claimed** restaurant's details — only the menu (and owners will get the option to lock that too).
- Everything the browser sends back is re-validated (`src/menu.js`): lengths capped, prices parsed, unknown fields dropped.
- All text is HTML-escaped on render; JSON in pages is `<`-escaped.

## Next phases

1. **Claim by phone** — call/text a code to the restaurant's public number; owner account; then the owner dashboard: edit menu, pick template, hours, text orders, lock menu.
2. **Seed restaurants** from OpenStreetMap/Overture for the Wenatchee Valley; auto-hide chains via `brand:wikidata`.
3. **Moderation** — "report this menu", admin hide (`is_hidden`), purge unpublished drafts + photos after 7 days.
4. **Search** — Postgres full-text (tsvector) once there are a few thousand menus.
5. QR code poster per restaurant ("Scan for our menu").
