-- ZipMenu schema (idempotent; runs on every start)

CREATE TABLE IF NOT EXISTS restaurants (
  id              SERIAL PRIMARY KEY,
  slug            TEXT NOT NULL,
  name            TEXT NOT NULL,
  state           TEXT NOT NULL,            -- 2-letter, lower case: wa
  city            TEXT NOT NULL,            -- display: Wenatchee
  city_slug       TEXT NOT NULL,            -- wenatchee
  address         TEXT,
  phone           TEXT,
  website         TEXT,
  cuisine         TEXT,
  hours           JSONB,                    -- {"en": "...", "es": "..."}
  tagline         JSONB,
  template        TEXT NOT NULL DEFAULT 'classic',
  text_orders     BOOLEAN NOT NULL DEFAULT FALSE,
  sms_number      TEXT,                     -- E.164, owner-set only
  claimed         BOOLEAN NOT NULL DEFAULT FALSE,
  owner_id        INTEGER,                  -- filled by the claim flow (next phase)
  current_menu_id INTEGER,
  is_hidden       BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (state, city_slug, slug)
);

CREATE TABLE IF NOT EXISTS menus (
  id             SERIAL PRIMARY KEY,
  draft_key      TEXT UNIQUE NOT NULL,      -- unguessable id for the review link
  restaurant_id  INTEGER REFERENCES restaurants(id) ON DELETE CASCADE,
  status         TEXT NOT NULL DEFAULT 'draft',   -- draft | published | replaced
  source         TEXT NOT NULL DEFAULT 'diner',   -- diner | owner
  data           JSONB NOT NULL,            -- the menu JSON (see README)
  photos         TEXT[] NOT NULL DEFAULT '{}',
  uploader_ip    TEXT,
  ai_model       TEXT,
  ai_input_tokens  INTEGER,
  ai_output_tokens INTEGER,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at   TIMESTAMPTZ
);

ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS zip TEXT;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS geo_precision TEXT;      -- street | city | none
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS geocoded_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS restaurants_geo_idx ON restaurants (lat, lng);

CREATE INDEX IF NOT EXISTS restaurants_city_idx ON restaurants (state, city_slug);
CREATE INDEX IF NOT EXISTS restaurants_cuisine_idx ON restaurants (lower(cuisine));
CREATE INDEX IF NOT EXISTS menus_restaurant_idx ON menus (restaurant_id, status);

ALTER TABLE menus ADD COLUMN IF NOT EXISTS source_url TEXT;   -- where a web-imported menu came from

-- Uploaders verify a mobile number by text before they can add menus
CREATE TABLE IF NOT EXISTS phones (
  id          SERIAL PRIMARY KEY,
  e164        TEXT UNIQUE NOT NULL,          -- +15095550142
  verified_at TIMESTAMPTZ,
  blocked     BOOLEAN NOT NULL DEFAULT FALSE,
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS phone_codes (
  id          SERIAL PRIMARY KEY,
  phone       TEXT NOT NULL,
  code_hash   TEXT,                          -- null when the SMS provider checks the code (Twilio/Telnyx Verify)
  ip          TEXT,
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS phone_codes_phone_idx ON phone_codes (phone, created_at);
ALTER TABLE menus ADD COLUMN IF NOT EXISTS uploader_phone_id INTEGER REFERENCES phones(id);

-- Owners: claimed by proving access to the restaurant's public phone
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS owner_phone_id INTEGER REFERENCES phones(id);
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS menu_locked BOOLEAN NOT NULL DEFAULT FALSE;   -- only the owner can change the menu
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS phone_set_by INTEGER;                          -- which verified phone last set the listing's phone (anti-hijack)
ALTER TABLE phone_codes ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'login';         -- login | claim:<restaurant id>
ALTER TABLE phone_codes ADD COLUMN IF NOT EXISTS requested_by INTEGER;                          -- phone id that asked for a claim code

-- Reviews: one per verified phone per restaurant
CREATE TABLE IF NOT EXISTS reviews (
  id            SERIAL PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  phone_id      INTEGER NOT NULL REFERENCES phones(id),
  rating        SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body          TEXT NOT NULL DEFAULT '',
  display_name  TEXT NOT NULL,
  owner_reply   TEXT,
  replied_at    TIMESTAMPTZ,
  hidden        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (restaurant_id, phone_id)
);
CREATE INDEX IF NOT EXISTS reviews_restaurant_idx ON reviews (restaurant_id, hidden, created_at DESC);

-- ---------- v0.2: ownership, moderation, search, background reading ----------
-- Where the listing's phone came from (import | diner | owner) and when it last changed.
-- Instant claims are only allowed when the phone came from imported/seed data.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS phone_source TEXT;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS phone_changed_at TIMESTAMPTZ;
UPDATE restaurants SET phone_source = CASE WHEN claimed THEN 'owner' WHEN phone_set_by IS NULL THEN 'import' ELSE 'diner' END
  WHERE phone_source IS NULL AND COALESCE(phone, '') <> '';

-- Text that search looks at: section names, item names and descriptions (not the JSON field names)
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS menu_text TEXT;

-- Background menu reading: status is now processing | failed | draft | published | replaced
ALTER TABLE menus ADD COLUMN IF NOT EXISTS error TEXT;
ALTER TABLE menus ADD COLUMN IF NOT EXISTS pending_info JSONB;   -- what the uploader typed (name/city/state) while the AI reads
CREATE INDEX IF NOT EXISTS menus_uploader_idx ON menus (uploader_phone_id, created_at);
CREATE INDEX IF NOT EXISTS menus_status_idx ON menus (status, created_at);
CREATE INDEX IF NOT EXISTS phone_codes_ip_idx ON phone_codes (ip, created_at);
CREATE INDEX IF NOT EXISTS reviews_phone_idx ON reviews (phone_id, updated_at);
CREATE INDEX IF NOT EXISTS restaurants_owner_idx ON restaurants (owner_phone_id);

-- Claims that need a person to approve them (phone on the listing was added by a diner, or there is none)
CREATE TABLE IF NOT EXISTS claims (
  id            SERIAL PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  phone_id      INTEGER NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
  note          TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | rejected
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at    TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS claims_one_pending_idx ON claims (restaurant_id, phone_id) WHERE status = 'pending';

-- Every change to a listing's details, so it can be reviewed and put back
CREATE TABLE IF NOT EXISTS listing_changes (
  id            SERIAL PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  phone_id      INTEGER,                           -- who made it (null = importer/admin)
  kind          TEXT NOT NULL,                     -- details | phone_suggestion | revert
  before        JSONB NOT NULL DEFAULT '{}',
  after         JSONB NOT NULL DEFAULT '{}',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS listing_changes_idx ON listing_changes (restaurant_id, created_at DESC);

-- Reports and removal requests from the public
CREATE TABLE IF NOT EXISTS reports (
  id            SERIAL PRIMARY KEY,
  kind          TEXT NOT NULL,                     -- menu | review | listing | removal
  restaurant_id INTEGER REFERENCES restaurants(id) ON DELETE CASCADE,
  review_id     INTEGER REFERENCES reviews(id) ON DELETE CASCADE,
  phone_id      INTEGER,
  ip            TEXT,
  contact       TEXT NOT NULL DEFAULT '',
  body          TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'open',      -- open | closed
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reports_status_idx ON reports (status, created_at DESC);

-- A claimed restaurant whose current menu was uploaded by its owner is an owner's menu
UPDATE menus m SET source = 'owner' FROM restaurants r
  WHERE r.current_menu_id = m.id AND r.claimed AND r.owner_phone_id = m.uploader_phone_id AND m.source = 'diner';

-- v0.3: drafts are saved while being edited; keep them for DRAFT_DAYS after the last save
ALTER TABLE menus ADD COLUMN IF NOT EXISTS saved_at TIMESTAMPTZ;

-- v0.10: one text per restaurant inviting its owner to claim the listing (see src/invites.js)
CREATE TABLE IF NOT EXISTS claim_invites (
  id            SERIAL PRIMARY KEY,
  restaurant_id INTEGER NOT NULL UNIQUE REFERENCES restaurants(id) ON DELETE CASCADE,
  phone         TEXT NOT NULL,                     -- E.164 number the text went to (the restaurant's public phone)
  token         TEXT NOT NULL UNIQUE,              -- the short link in the text: /c/<token>
  status        TEXT NOT NULL DEFAULT 'sent',      -- sent | failed
  error         TEXT,
  opened_at     TIMESTAMPTZ,                       -- first time the link was opened (link previews can count)
  opted_out     BOOLEAN NOT NULL DEFAULT FALSE,    -- never text this number again
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS claim_invites_phone_idx ON claim_invites (phone);
CREATE INDEX IF NOT EXISTS claim_invites_created_idx ON claim_invites (created_at);

-- v0.11: listings loaded from an open places dataset (Overture Maps). They start without a menu.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS data_source TEXT;            -- e.g. overture (null = added by a person)
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS source_id TEXT;              -- the dataset's own id, so a re-run never doubles a place
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS source_confidence REAL;      -- 0..1 "this place exists" score from the dataset
CREATE UNIQUE INDEX IF NOT EXISTS restaurants_source_idx ON restaurants (data_source, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS restaurants_menu_city_idx ON restaurants (state, city_slug) WHERE current_menu_id IS NOT NULL;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS hidden_reason TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS reports_gone_once ON reports (restaurant_id, phone_id) WHERE kind = 'gone' AND phone_id IS NOT NULL;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS menu_fetch_at TIMESTAMPTZ;      -- when the bulk job last tried this restaurant's website
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS menu_fetch_status TEXT;           -- published | draft | none | mismatch | thin | error
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS menu_fetch_note TEXT;
ALTER TABLE menus ADD COLUMN IF NOT EXISTS batch TEXT;                              -- which bulk run created it (for --revert)
CREATE INDEX IF NOT EXISTS restaurants_fetch_idx ON restaurants (menu_fetch_at) WHERE current_menu_id IS NULL AND website <> '';
