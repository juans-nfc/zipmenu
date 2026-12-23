# ZipMenu (zipmenu.com) — v0.10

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
| `/claim/<id>` | Claim by code to the listing's phone, or by a request an admin approves |
| `/admin` | Moderation screen for the numbers in `ADMIN_PHONES` |
| `/report?r=<id>` | Report a menu, review or listing; removal requests |
| `/account` | Sign out, delete my data |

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

## What changed in v0.10 (metrics and claim texts)

- **Metrics page** (admin only): `/admin/metrics`, linked from `/admin`. Shows restaurants with a menu, owner-claimed %, menu freshness (30/90 days, over a year), who added the menus (owner / diner / web), listing completeness (phone, address, on the map), contributors, pages in the sitemap, the last 12 weeks of growth, top cities, and the claim-text funnel. `/api/admin/metrics` returns the same as JSON for a data room. It does not show web traffic: use Google Search Console for that.
- **Claim-your-menu text.** When a diner publishes a menu for a restaurant nobody owns, the restaurant's public phone gets one text with a link (`/c/<code>`). The link records the open and lands on the normal claim page, so owning the listing still needs the usual check (a code to that phone, or admin approval). **Off by default**: set `CLAIM_TEXTS=1`.
  - Rules built in: one text per restaurant ever, never to the person who uploaded, never to an opted-out number, ceiling `CLAIM_TEXTS_PER_DAY` (default 20), never from bulk imports or admin publishes. Failed sends are recorded and never fail the publish.
  - **Before you turn it on:** Twilio *Verify* (what you use for codes) cannot send ordinary texts. You need a Twilio number or Messaging Service registered for A2P 10DLC, then set `TWILIO_FROM` or `TWILIO_MESSAGING_SID`. Many restaurant numbers are landlines and can't receive texts; those show as sent but are never opened. Twilio handles STOP replies by itself; to suppress a number by hand use "Never text again" on the metrics page. The privacy policy now mentions these texts.
- Tests: 105 checks (`CLAIM_TEXTS=1` on both the app and the test script also tests sending).

## What changed in v0.9 (saffron brand)

- **Saffron instead of green.** Brand color is now saffron (`#f2a900`) with a near-black pin zipper and dark button text, on the dark header. Updated everywhere: logo, favicon, home-screen icons (saffron square, dark pin), map pins, buttons, tab bar, QR posters and share pages.
- Text on light backgrounds uses a darker amber (`#8a5a00`) so links stay readable; on dark surfaces it uses bright saffron. Button text is dark (`--on-zip`) because white on yellow fails contrast.
- All brand colors are variables at the top of `public/site.css` (`--zip`, `--zip-dk`, `--zip-t`, `--zip-hi`, `--on-zip`).

## What changed in v0.7

- **Full screen menu.** A "Full screen" button on every menu page shows only the menu: no site header, footer, reviews or share box. A slim bar at the top has the restaurant name and an **Exit full screen** button (Esc and the browser's Back button also exit). The section tabs stick under that bar, and text ordering still works. On desktop and Android it also uses the browser's real full screen; iPhone Safari can't do that for web pages, so there it fills the screen inside the browser. English and Spanish.

## What changed in v0.6

- **Jump-to-section bar on long menus.** A menu with four or more sections gets a row of tabs inside the menu card, under its header, that sticks under the site bar while you scroll (Appetizers, Tacos, Drinks…). The tabs use each menu style's own font and colors. Tapping one scrolls to that section, and the current section stays highlighted as you scroll. It scrolls sideways on phones, works in English and Spanish, and hides during owner quick edit and when printing.
- The website importer reads up to 12 menu images (`MAX_IMPORT_IMAGES`), and `MAX_PHOTOS` is documented for photo uploads.

## What changed in v0.5 (SEO)

- **Landing pages Google can index:** state pages (`/wa`), city pages (`/wa/wenatchee`) and city + cuisine pages (`/wa/wenatchee/cuisine/mexican`, indexed only when two or more restaurants match). Each has its own title, description, heading, breadcrumb and item-list data.
- **Crawlable links:** the home page links to every state and the biggest cities, state pages link to their cities, city pages link to their cuisines. Search results (`?q=`, `?cuisine=`…) are `noindex, follow` so they don't compete with the clean pages.
- **Restaurant pages:** title "Name Menu & Prices — City, ST", a description that names real dishes, breadcrumb and Restaurant structured data (now with map coordinates), `x-default` language tag. A listing with no menu yet is `noindex` until someone adds one.
- **Sitemap** now lists states, cities, cuisine pages and only restaurants that have a menu, with Spanish alternates. Social tags (`og:url`, `og:type`, Twitter card) added everywhere.

## What changed in v0.4

- **Bottom tab bar on phones** (under 720 px wide): Find, Map, Add, Owners, Account, with the current page highlighted and Spanish labels. It sits above the text-order bar and the editor's publish bar, and hides during owner quick edit. The language link now stays visible in the header on small phones.
- **Nothing is listed until someone searches.** The home page shows a search prompt and a few popular-cuisine shortcuts. Restaurants appear after a text search, a state, city or cuisine filter, **Near me**, or **Search this area** on the map; a city page (`/wa/wenatchee`) counts as a city search. The map starts empty.
- `/api/map` now has a rate limit and refuses a window wider than `MAP_MAX_SPAN` degrees (default 4, roughly a state-sized region) unless a search word or filter comes with it, so it can't be used to list everything at once.
- Restaurant pages, `sitemap.xml` and search-engine listing are unchanged, so Google can still find every menu.

## What changed in v0.3

- **Spanish everywhere a person reads or fills in a form**: header, footer, home, add, review editor, owners page, claim, owner tools, report, your-data, error messages, the map. Legal pages stay English (a note says so). `?lang=es` or `?lang=en` picks the language and a cookie remembers it for a year; the first visit follows the browser's language. A language link sits in the header.
  - Text lives in `src/es.js`, keyed by the English text. A string with no entry falls back to English. Start with `I18N_REPORT=1` to log every string that has no Spanish.
  - Scripts in `public/` carry their own small English/Spanish pairs.
- **Search before upload**: typing a restaurant name on `/add` shows matching restaurants with "See menu", "Update this menu" and "Claim" so people update a page instead of making a duplicate (`GET /api/lookup`).
- **Smaller uploads**: photos over about 1.2 MB are shrunk in the browser (longest side 2400 px, JPEG) before they are sent.
- **Menu editor**: item tags (spicy, vegetarian, vegan, gluten-free, new, popular), options (such as choice of meat), a note under each section, move items and sections up and down, and **autosave**. Drafts are saved two to three seconds after you stop typing (`POST /api/review/:key/save`), the page warns before you leave with unsaved changes, and a draft is kept `DRAFT_DAYS` after its last save. Owner quick edit gained tags, options and section notes too.
- No new settings, and the new column (`menus.saved_at`) is added on start.

## Upgrading from v0.1

Do these **before** `./deploy.sh`, or the site will not start:

1. `.env` must have `SESSION_SECRET` (`openssl rand -hex 32`). The app now refuses to start without it, and `deploy.sh` checks first.
2. Add `ADMIN_PHONES=` with your own mobile number, then verify that number on the site. It opens `/admin`.
3. If zipmenu.com is proxied through Cloudflare (orange cloud) as well as Apache, set `TRUST_PROXY=2`.
4. Optional but recommended before switching on a paid SMS provider: `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET`.

The new tables and columns are added automatically on start. Existing listings are sorted into phone sources: a phone that came from the importer allows instant claims; a phone a diner typed does not.

## What changed in v0.2

- **Claims.** A code is sent to the listing's phone only when that phone came from imported data. Any other listing (phone typed by a diner, or none) uses a **claim request** that you approve on `/admin`. Diner uploads can add a missing phone but never replace one; the attempt is logged as a suggestion.
- **Menu lock** is enforced where the menu is saved, so it cannot be skipped. An upload whose name and city match an existing listing asks "Is this the same place?" and otherwise gets its own page (`name-street` or `name-2`).
- **"Menu verified by owner"** is shown only for menus the owner published.
- **Limits** are counted and recorded in one step, so parallel requests cannot pass them: 5 tries per code, 3 codes per number per hour and `CODES_PER_PHONE_DAY` per day, 6 per address per hour, plus site-wide `SMS_DAILY_BUDGET` and `AI_DAILY_BUDGET`.
- **Menu reading runs in the background.** The upload returns at once and the page polls `/api/extract/<key>`. Reads are streamed with `EXTRACT_MAX_TOKENS` (32,000) and one retry at `EXTRACT_RETRY_MAX_TOKENS`; a menu that is still too long gets a clear "upload it in two parts" message.
- **Search** uses a `menu_text` column (section names, dish names, descriptions), not the raw JSON.
- **`/admin`**: claim requests, reports, listing changes with "put back", recent uploads, hide listing, block number, today's text and AI counts.
- **`/report`**, **`/terms`**, **`/privacy`**, **`/content-policy`**, **`/account`** (sign out, delete my data), **`/robots.txt`**, **`/sitemap.xml`**. The legal pages are starter text in `src/render.js` (`legalPage`); have a lawyer read them.
- **Security headers** (Content-Security-Policy, HSTS when `PUBLIC_URL` is https), Secure cookie, `sharp` 0.35.6.
- **Housekeeping** every 6 hours: unpublished drafts and their photos after `DRAFT_DAYS`, old menu versions beyond `KEEP_VERSIONS`, codes after 7 days.
- **Text orders**: − and + buttons per dish in the order bar; the order survives a reload.
- Imported drafts (`node src/import.js` without `--publish`) can now be reviewed only by an admin number.

## Backups

```bash
./backup.sh                       # database dump + photos into ./backups, newest 14 kept
15 3 * * * /var/www/zipmenu/backup.sh >> /var/log/zipmenu-backup.log 2>&1    # nightly, in crontab
```

Copy `./backups` to another machine or a cloud bucket; a backup on the same disk does not survive that disk. Restore commands are at the bottom of `backup.sh`.

## Checks

`test/verify.js` walks the verify, upload, publish, claim, lock, search, limits, report, delete, Spanish, lookup, editor and autosave flows (93 checks; start the app with `I18N_REPORT=1` so the Spanish check can see missing translations). Run it only against a throwaway copy with an empty database (it creates and overwrites listings):

```bash
MOCK_EXTRACT=1 SMS_PROVIDER=log GEOCODE=0 ADMIN_PHONES="(509) 555-0100" SESSION_SECRET=x DATABASE_URL=postgres://… node src/server.js > app.log 2>&1 &
BASE=http://127.0.0.1:3000 APP_LOG=./app.log DATABASE_URL=postgres://… node test/verify.js
```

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

Block a spammer and hide what they uploaded (or use the buttons on `/admin`):

```bash
docker compose exec db psql -U zipmenu -c "select p.id, p.e164, count(m.*) uploads from phones p left join menus m on m.uploader_phone_id = p.id group by p.id order by uploads desc limit 20;"
docker compose exec db psql -U zipmenu -c "update phones set blocked = true where e164 = '+15095550142';"
docker compose exec db psql -U zipmenu -c "update restaurants set is_hidden = true where current_menu_id in (select m.id from menus m join phones p on p.id = m.uploader_phone_id where p.e164 = '+15095550142');"
```

## Restaurant listings, owners and reviews

- **Listings without a menu** show in the directory and on the map as “Menu needed”, with an *Add this menu* button. The importer lists any row without a website (or whose menu couldn't be read).
- **Claiming** (`/claim/<id>`): when the listing's phone came from imported data, a phone-verified person gets a 6-digit code **called or texted to that number**. Otherwise they send a claim request that an admin approves on `/admin`. With Twilio, turn on the **Voice** channel in the Verify service so calls work (landlines).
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

## Fill Washington and Oregon from an open dataset (v0.11)

Restaurants with no menu yet can be loaded from the Overture Maps Places dataset (CDLA Permissive 2.0 / Apache 2.0; includes Foursquare Open Source Places). Do not use OpenStreetMap data (share-alike) or scrape Google or Yelp.

1. On any machine with Python 3: `pip install duckdb`, then `python3 tools/overture_export.py --list-categories` to see which categories the dataset has, then `python3 tools/overture_export.py` (writes `places-wa-or.csv`; options `--states`, `--release`, `--out`).
2. Copy the CSV into the app container: `docker compose cp places-wa-or.csv app:/tmp/places.csv`.
3. Look first: `docker compose exec app node src/import-places.js /tmp/places.csv --dry-run`. It prints what it would add and what it skipped, with examples.
4. Then run it without `--dry-run`. It is safe to repeat: rows already imported, or already listed (same phone, or same name at the same street), are never duplicated or overwritten.

Rules: no chains (`src/chains.js`, add names there), no closed places, nothing under `--min-confidence` (default 0.55), no non-food places. Dataset phone numbers are saved with `phone_source = 'dataset'`, so they never allow an instant claim; an admin approves those claims.

Search and indexing with many menu-less listings: the directory pages 48 at a time (`PAGE_SIZE`), page 2+ is `noindex, follow`, and a state, city or cuisine page is indexed and put in the sitemap only when it has at least one menu (cuisine pages: two). Listings without a menu stay out of the sitemap and are `noindex`. `/data-sources` carries the license credit and a note that the data was changed; keep it linked in the footer.

Cleaning out places that have closed (v0.11.3): any verified phone can tap "Mark permanently closed" on an unclaimed listing. Each phone counts once. `CLOSED_REPORTS_TO_HIDE` (default 2) different phones hide an unclaimed listing that has no menu; claimed listings and listings with a menu are never hidden automatically and show up as `gone` reports in /admin instead. Restoring a hidden listing in /admin clears its flags. Listings that came from the dataset also say "This listing comes from open data and may be out of date." Importer option `--require-contact` skips places with neither a phone number nor a website, which are the likeliest to be long gone (add `--min-confidence 0.7` for a stricter cut; use `--dry-run` to see how many each setting removes).

## Menus from restaurants' own websites, in bulk (v0.12)

`src/bulk-menus.js` visits the website of each unclaimed listing that has no menu, finds the menu page or PDF (robots.txt respected), has the AI read it, and publishes it as "Menu from the restaurant's website" with a link back to where it came from. The listing's name, address and phone are never changed.

    docker compose exec app node src/bulk-menus.js --dry-run                          # how many are waiting
    docker compose exec app node src/bulk-menus.js --limit 25 --publish               # first batch: open the printed links and look
    docker compose exec app node src/bulk-menus.js --limit 100 --publish --state wa --city wenatchee
    docker compose exec app node src/bulk-menus.js --revert 20261221T1740             # take a whole run back (the run id is printed)

Only menus that pass checks are published: at least `--min-items` items (6), at least half priced, and the page has to mention the restaurant's name (a wrong website in the dataset never gives a restaurant someone else's menu). Everything else is recorded with a reason (`none`, `thin`, `mismatch`, `error`) and not retried for 90 days. `--daily` / `BULK_MENU_DAILY` (default 150) caps AI reads per 24 hours, which is also your cost ceiling. Without `--publish` it only saves drafts to review at the printed `/review/...` links. Run a long batch in the background with `docker compose exec -d app sh -c 'node src/bulk-menus.js --publish --limit 150 > /tmp/bulk.log 2>&1'` and read `/tmp/bulk.log` in the container.

Website fetching refuses private network addresses (including after redirects), so a bad address in the data cannot point the server at your own network. `/admin/metrics` shows menus read from websites, how many are waiting, and how many had no usable menu.

Chains and wasted reads (v0.13.2): restaurants that share one website address (a chain with 20 listings) are read once. If that site gives nothing, every other waiting location inherits the result at once, even ones beyond this run's `--limit`, so a dead or blocked chain site costs one attempt instead of twenty. If it gives a menu, each location gets it after its own name check, without another read or AI call (`ai_model` shows "(reused)"). A page that is only text and shows fewer than 3 prices is not sent to the AI (recorded as `thin`, "AI not called"); photos and PDFs always are. `--no-precheck` turns that off. The first 100-restaurant run of WA published 25, and about a quarter of its slots went to two chains and several price-less pages: this is the fix for that.

Taking menu photos (v0.13.3): the add page keeps a running list of photos. Each camera shot or pick is added to it (a plain file input replaces the earlier choice on phones), duplicates are ignored, there are thumbnails with a remove button, the button reads "Add another photo (2/6)", and `MAX_PHOTOS` is enforced in the browser too.

Fixing a listing as admin (v0.13.4): signed in as an admin, every restaurant page has an "Edit listing" bar that opens `/admin/edit/<id>` to change name, address, ZIP, phone, website and cuisine (city and state stay). Typos from the open dataset are fixed there. The web address stays the same unless you tick "change the web address too" (the old address then stops working; a clash with another listing is refused). Owners still cannot change their listing's name.

Recent places and the map (v0.12.1): `public/recent.js` keeps the last 8 restaurants a visitor opened in a cookie (`zm_recent`: page address, name, city; one year, on their device) and lists them at the top of the home page with a Clear button; nothing about it is sent anywhere or used for tracking (the privacy page says so). The home map opens on Washington and Oregon (`MAP_HOME="lat,lng,zoom"` changes it). "Search this area" needs a town-sized view when nothing is typed (`MAP_MAX_SPAN`, 4 degrees); if the map is zoomed out too far it now says so on the map instead of doing nothing.

Search inside a menu (v0.13): menus with 12+ dishes or 4+ sections get a magnifier in the sticky section bar. Typing (after a short pause, or Enter right away) highlights the matching dishes and scrolls to the first one; ↑ ↓ or Enter step through the rest. It ignores accents and capitals, matches word starts while typing, and forgives a typo or a Spanish spelling slip ("carne azada" finds Carne Asada). It looks at dish names first, then descriptions, then section titles. `?find=word` on any restaurant page opens it pre-filled (`public/msearch.js`).

## Next

Polish and features from the launch-readiness review that are still open: structured hours and "Open now", jump-to-section bar and print layout, stale-menu notice, share-preview image, directory pagination and fuzzy search, owner rename/move, multiple managers, version history, view counts, embeddable menu, specials, print-ready menus, bulk seeding with a chain filter.
