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
