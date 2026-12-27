-- ══════════════════════════════════════════════════════════════════════════════
-- BBO Gym POS — Database Schema
-- Run this once in the Supabase SQL Editor (Dashboard → SQL Editor → New Query)
-- Apply migration-part-timer-roster.sql separately for the editable roster.
-- ══════════════════════════════════════════════════════════════════════════════

-- ── Customers ───────────────────────────────────────────────────────────────
-- Holds the gym member database imported from CSV.
-- Columns mirror the standard BBO customer spreadsheet.
CREATE TABLE IF NOT EXISTS customers (
  id                    UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name             TEXT        NOT NULL DEFAULT '',
  dob                   TEXT        NOT NULL DEFAULT '',   -- stored as text (various formats in CSV)
  email                 TEXT        NOT NULL DEFAULT '',
  telephone             TEXT        NOT NULL DEFAULT '',
  emergency_contact     TEXT        NOT NULL DEFAULT '',
  note                  TEXT        NOT NULL DEFAULT '',
  waiver_form           TEXT        NOT NULL DEFAULT '',
  is_punch_card_holder  BOOLEAN     NOT NULL DEFAULT false,
  punches_remaining     INTEGER     NOT NULL DEFAULT 0,
  membership_type       TEXT        NOT NULL DEFAULT '',   -- '' | '1 Month' | '3 Months' | '6 Months' | '12 Months'
  membership_start_date DATE,
  membership_end_date   DATE,
  pt_punches_remaining  INTEGER     NOT NULL DEFAULT 0,
  referral_code         TEXT        NOT NULL DEFAULT '',   -- '' = no affiliated code; stored uppercase
  referral_discount_pct INTEGER     NOT NULL DEFAULT 0,    -- 1..100, discount given to whoever uses the code
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  registration_source   TEXT NOT NULL DEFAULT 'unknown'
                        CHECK (registration_source IN ('unknown', 'self', 'staff', 'import'))
);

CREATE INDEX IF NOT EXISTS idx_customers_full_name ON customers (full_name);
CREATE INDEX IF NOT EXISTS idx_customers_email     ON customers (email);

-- ── Staff Schedule ───────────────────────────────────────────────────────────
-- One row per shift. Either the admin named the person up front (shift_type
-- 'assigned') or the admin posted an open part-time slot ('part_time') that a
-- part-timer later claims. Claiming writes the claimer's name into staff_name,
-- so every hours calculation in the app keys off that one column either way.
-- See supabase/migration-part-time-shifts.sql.
CREATE TABLE IF NOT EXISTS schedule_entries (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_name         TEXT        NOT NULL,  -- '' while a part-time slot is unclaimed
  date               DATE        NOT NULL,
  start_time         TEXT        NOT NULL,  -- stored as HH:MM
  end_time           TEXT        NOT NULL,  -- stored as HH:MM
  notes              TEXT        NOT NULL DEFAULT '',
  shift_type         TEXT        NOT NULL DEFAULT 'assigned',  -- 'assigned' | 'part_time'
  claimed_by         TEXT        NOT NULL DEFAULT '',          -- part-timer who claimed it
  claimed_by_account TEXT        NOT NULL DEFAULT '',          -- login the claim came from
  claimed_at         TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by         TEXT,                              -- username that added it; NULL = admin-only to modify
  CONSTRAINT schedule_entries_shift_type_chk
    CHECK (shift_type IN ('assigned', 'part_time')),
  CONSTRAINT schedule_entries_assigned_has_name_chk
    CHECK (shift_type <> 'assigned' OR staff_name <> '')
);

CREATE INDEX IF NOT EXISTS idx_schedule_date       ON schedule_entries (date);
CREATE INDEX IF NOT EXISTS idx_schedule_staff_date ON schedule_entries (staff_name, date);
CREATE INDEX IF NOT EXISTS idx_schedule_open_shifts ON schedule_entries (date)
  WHERE shift_type = 'part_time' AND staff_name = '';

-- ── Daily Check-ins ──────────────────────────────────────────────────────────
-- One row per customer visit.
CREATE TABLE IF NOT EXISTS checkins (
  id                     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_name          TEXT        NOT NULL,
  date                   DATE        NOT NULL,
  time                   TEXT        NOT NULL,  -- stored as HH:MM:SS
  checked_in_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  payment_method         TEXT        NOT NULL,  -- Cash | Card | Digital Wallet | Complimentary | Punch Card
  amount                 NUMERIC(12,0) NOT NULL DEFAULT 0,  -- VND, no decimals
  notes                  TEXT        NOT NULL DEFAULT '',
  punch_card_holder_id   UUID        REFERENCES customers(id) ON DELETE SET NULL,
  punch_card_holder_name TEXT        NOT NULL DEFAULT '',
  pt_punch_holder_id     UUID        REFERENCES customers(id) ON DELETE SET NULL,
  pt_punch_holder_name   TEXT        NOT NULL DEFAULT '',
  referral_code          TEXT        NOT NULL DEFAULT '',   -- code redeemed on this visit (uppercase)
  referred_by_id         UUID        REFERENCES customers(id) ON DELETE SET NULL,
  referred_by_name       TEXT        NOT NULL DEFAULT '',
  referral_discount_pct  INTEGER     NOT NULL DEFAULT 0,    -- % applied at redemption time
  created_by             TEXT                               -- username that logged it; NULL = admin-only to modify
);

CREATE INDEX IF NOT EXISTS idx_checkins_date ON checkins (date);

-- ── Expenses ────────────────────────────────────────────────────────────────────────────
-- One row per logged expense. Amounts are stored as positive integers (VND).
CREATE TABLE IF NOT EXISTS expenses (
  id          UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
  date        DATE            NOT NULL,
  type        TEXT            NOT NULL,  -- Construction Setup | Construction Material | Holds | Marketing | Rent | Utility | Manpower Cost | Misc
  description TEXT            NOT NULL DEFAULT '',
  location    TEXT            NOT NULL DEFAULT '',
  amount      NUMERIC(15,0)   NOT NULL DEFAULT 0,  -- VND, stored positive, displayed as negative
  comment     TEXT            NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ     NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses (date);
CREATE INDEX IF NOT EXISTS idx_expenses_type ON expenses (type);

-- ══════════════════════════════════════════════════════════════════════════════
-- Row Level Security (RLS)
-- The service key (used only server-side in API routes) bypasses RLS.
-- Enabling RLS and denying the anon key means the database cannot be accessed
-- directly from the browser even if the anon key is discovered.
-- ══════════════════════════════════════════════════════════════════════════════
-- ── Events / Classes Schedule ─────────────────────────────────────────────
-- Public-facing schedule for classes and events.
-- event_type: 'beginner101' | 'pt_classes' | 'jp_classes' | 'other'
CREATE TABLE IF NOT EXISTS event_entries (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type  TEXT        NOT NULL,
  title       TEXT        NOT NULL DEFAULT '',
  date        DATE        NOT NULL,
  start_time  TEXT        NOT NULL,  -- stored as HH:MM
  end_time    TEXT        NOT NULL,  -- stored as HH:MM
  description TEXT        NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_entries_date      ON event_entries (date);
CREATE INDEX IF NOT EXISTS idx_event_entries_type_date ON event_entries (event_type, date);

-- ── Route Setting Schedule ───────────────────────────────────────────────────
-- One row per routesetting session (typically every other Monday).
CREATE TABLE IF NOT EXISTS routesetting_entries (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  date       DATE        NOT NULL,
  walls      TEXT        NOT NULL DEFAULT '[]',    -- JSON array of wall codes e.g. ["W1","W3"]
  setters    TEXT        NOT NULL DEFAULT '[]',    -- JSON array of {name, routes} objects
  styles     TEXT        NOT NULL DEFAULT '[]',    -- JSON array of style strings
  notes      TEXT        NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_routesetting_date ON routesetting_entries (date);
ALTER TABLE routesetting_entries ENABLE ROW LEVEL SECURITY;

-- ── Bouldering Beta Videos ───────────────────────────────────────────────────
-- Stable QR identities redirect to the current video destination. Staff can
-- update the route/video without replacing a QR already posted on the wall.
CREATE TABLE IF NOT EXISTS beta_videos (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  title       TEXT        NOT NULL,
  wall        TEXT        NOT NULL,
  route       TEXT        NOT NULL,
  description TEXT        NOT NULL DEFAULT '',
  video_url   TEXT        NOT NULL,
  is_active   BOOLEAN     NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  TEXT        NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_beta_videos_wall_route ON beta_videos (wall, route);
ALTER TABLE beta_videos ENABLE ROW LEVEL SECURITY;

-- ── Migration: PT Punch support ─────────────────────────────────────────────
-- Run these ALTER statements in Supabase SQL Editor if the tables already exist.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS pt_punches_remaining INTEGER NOT NULL DEFAULT 0;
ALTER TABLE checkins  ADD COLUMN IF NOT EXISTS pt_punch_holder_id   UUID REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE checkins  ADD COLUMN IF NOT EXISTS pt_punch_holder_name TEXT NOT NULL DEFAULT '';

ALTER TABLE customers        ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE checkins         ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses         ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_entries    ENABLE ROW LEVEL SECURITY;

-- Allow public (anon key) SELECT on event_entries so the public schedule page
-- can read events directly. Writes still require the service key (admin only).
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename  = 'event_entries'
      AND policyname = 'public can view events'
  ) THEN
    CREATE POLICY "public can view events"
      ON event_entries FOR SELECT USING (true);
  END IF;
END $$;

-- Deny all access via the anon/public key (service key bypasses RLS entirely)
-- No policies = no access for anon key. This is the correct secure default.

-- ══════════════════════════════════════════════════════════════════════════════
-- Punch Card Migration
-- Run these ALTER TABLE statements when upgrading an existing database.
-- They are safe to run even if the columns already exist (IF NOT EXISTS).
-- ══════════════════════════════════════════════════════════════════════════════
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS is_punch_card_holder BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS punches_remaining    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS membership_type       TEXT    NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS membership_start_date DATE,
  ADD COLUMN IF NOT EXISTS membership_end_date   DATE;

-- ── Check-in Type & Add-ons Migration ────────────────────────────────────────
-- Already applied 2026-03-18. Kept for reference.
ALTER TABLE checkins
  ADD COLUMN IF NOT EXISTS checkin_type TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS addons       TEXT NOT NULL DEFAULT '';

-- ── Referral Code Migration ──────────────────────────────────────────────────
-- Staff assign an affiliated referral code to selected customers, each with its
-- own discount percentage. Anyone else may quote that code at check-in to get
-- the discount; the redemption is recorded against the code owner.
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS referral_code         TEXT    NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS referral_discount_pct INTEGER NOT NULL DEFAULT 0;

-- Case-insensitive uniqueness so "bbo-abc" and "BBO-ABC" can't both exist.
-- Partial index: the '' default (no code) is exempt.
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_referral_code
  ON customers (upper(referral_code)) WHERE referral_code <> '';

ALTER TABLE checkins
  ADD COLUMN IF NOT EXISTS referral_code         TEXT    NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS referred_by_id        UUID REFERENCES customers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS referred_by_name      TEXT    NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS referral_discount_pct INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_checkins_referred_by ON checkins (referred_by_id);

-- ── Multi-Code Referral / Promo Migration ────────────────────────────────────
-- Supersedes the single customers.referral_code column above. A customer may
-- now hold any number of codes, and a code with owner_id = NULL is a universal
-- promo code that belongs to the gym rather than to a customer.
--   owner_id NOT NULL → affiliated referral code (self-referral is blocked)
--   owner_id NULL     → universal promo code (anyone may quote it)
CREATE TABLE IF NOT EXISTS referral_codes (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  code         TEXT        NOT NULL,                 -- stored uppercase
  discount_pct INTEGER     NOT NULL,                 -- 1..100, applied to the base price
  owner_id     UUID        REFERENCES customers(id) ON DELETE CASCADE,
  label        TEXT        NOT NULL DEFAULT '',      -- e.g. 'Summer 2026'
  is_active    BOOLEAN     NOT NULL DEFAULT true,    -- false = paused, kept for history
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Case-insensitive uniqueness across every code, owned or universal.
CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_codes_code ON referral_codes (upper(code));
CREATE INDEX IF NOT EXISTS idx_referral_codes_owner ON referral_codes (owner_id);

ALTER TABLE referral_codes ENABLE ROW LEVEL SECURITY;
-- No anon-key policies → service key only (same pattern as all other tables).

-- Backfill the codes that live on customers.referral_code, once.
INSERT INTO referral_codes (code, discount_pct, owner_id)
SELECT c.referral_code, GREATEST(c.referral_discount_pct, 1), c.id
FROM customers c
WHERE c.referral_code <> ''
  AND NOT EXISTS (
    SELECT 1 FROM referral_codes rc WHERE upper(rc.code) = upper(c.referral_code)
  );

-- ── Rental Discount On Codes ─────────────────────────────────────────────────
-- Some codes also cut the gear rental add-ons (Shoes Rental, Liquid Chalk
-- Rental). 0 = rentals are charged in full, which is the default for every
-- other code. Only the rental add-ons are affected — retail add-ons (chalk
-- balls, drinks, socks) are never discounted.
ALTER TABLE referral_codes
  ADD COLUMN IF NOT EXISTS rental_discount_pct INTEGER NOT NULL DEFAULT 0;

-- Hanie's and Huy Phan's codes give 50% off shoe and chalk rental.
UPDATE referral_codes SET rental_discount_pct = 50
WHERE upper(code) IN ('HANIE10', 'HUYPHAN10');

-- customers.referral_code / referral_discount_pct are no longer read or written
-- by the app. They are kept as a backup of the pre-migration state; drop them
-- once the backfill above has been verified in production:
--   DROP INDEX IF EXISTS idx_customers_referral_code;
--   ALTER TABLE customers DROP COLUMN referral_code, DROP COLUMN referral_discount_pct;

-- ══════════════════════════════════════════════════════════════════════════════
-- Staff Users  (Issue #2 — multi-user auth with roles)
-- Replaces single env-var admin. Bootstrap: if table is empty, the app falls
-- back to ADMIN_USERNAME / ADMIN_PASSWORD env vars so first deploy still works.
-- Passwords are hashed with Node scrypt (salt:hash hex strings).
-- Roles: 'admin' (full access) | 'staff' (check-in / read-only ops).
-- ══════════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS staff_users (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  username      TEXT        NOT NULL UNIQUE,
  password_hash TEXT        NOT NULL,   -- "salt:hash" both hex, scrypt N=32768 r=8 p=1 len=64
  role          TEXT        NOT NULL DEFAULT 'staff',  -- 'admin' | 'staff'
  is_active     BOOLEAN     NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE staff_users ENABLE ROW LEVEL SECURITY;
-- No anon-key policies → service key only (same pattern as all other tables).

-- ══════════════════════════════════════════════════════════════════════════════
-- Revoked Tokens  (Issue #1 — persistent token revocation across cold starts)
-- On logout the token SHA-256 hash + expiry are written here.
-- verifyToken loads all non-expired hashes into memory on cold start, then
-- uses the in-memory set as a fast path for subsequent warm invocations.
-- Expired rows can be purged with:
--   DELETE FROM revoked_tokens WHERE expires_at < now();
-- ══════════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS revoked_tokens (
  token_hash  TEXT        PRIMARY KEY,             -- SHA-256 hex of the raw token string
  expires_at  TIMESTAMPTZ NOT NULL                  -- mirrors the token's own expiry
);

CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON revoked_tokens (expires_at);
ALTER TABLE revoked_tokens ENABLE ROW LEVEL SECURITY;
-- No anon-key policies → service key only.

-- ══════════════════════════════════════════════════════════════════════════════
-- Leaderboard 2026
-- Public leaderboard where customers self-log boulder sends.
-- All reads/writes go through server-side API routes (service key), so
-- RLS is enabled with no anon-key policies (same secure pattern as above).
-- ══════════════════════════════════════════════════════════════════════════════

-- Stores the public display nickname chosen by each customer.
-- One row per customer; upserted on every send submission.
CREATE TABLE IF NOT EXISTS leaderboard_nicknames (
  customer_id  UUID        PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  nickname     TEXT        NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Case-insensitive uniqueness so "RockKing" and "rockking" can't coexist.
CREATE UNIQUE INDEX IF NOT EXISTS idx_leaderboard_nicknames_lower
  ON leaderboard_nicknames (lower(nickname));

-- One row per send submitted through the leaderboard workflow. This schema
-- does not store an individual route identity; staff must prevent duplicate
-- route submissions when recording competition sends.
-- grade: 'V0'|'V1'|'V2'|'V3'|'V4'|'V5'|'V6'|'V7'|'V8'
-- wall:  'W1'|'W2'|'W3'|'W4'|'W5'|'W6'
-- points records the points at submission time for the signed audit trail.
-- Leaderboard totals are recalculated from grade using the current conversion.
CREATE TABLE IF NOT EXISTS leaderboard_sends (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID        NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  wall        TEXT        NOT NULL,
  grade       TEXT        NOT NULL,
  points      INTEGER     NOT NULL,
  logged_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lb_sends_customer ON leaderboard_sends (customer_id);
CREATE INDEX IF NOT EXISTS idx_lb_sends_logged   ON leaderboard_sends (logged_at);

ALTER TABLE leaderboard_nicknames ENABLE ROW LEVEL SECURITY;
ALTER TABLE leaderboard_sends     ENABLE ROW LEVEL SECURITY;
-- No anon-key policies → service key only (reads proxied through /api/public/leaderboard).

CREATE TABLE IF NOT EXISTS xmas_rally_2026_participants (
  customer_id UUID PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('beginner', 'open')),
  division TEXT NOT NULL CHECK (division IN ('male', 'female')),
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE xmas_rally_2026_participants ENABLE ROW LEVEL SECURITY;

-- Recurring competition registration is separate from the historical Xmas
-- Rally participant table and its category assignments.
CREATE TABLE IF NOT EXISTS recurring_competition_participants (
  customer_id UUID PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('beginner', 'intermediate', 'open')),
  division TEXT NOT NULL CHECK (division IN ('male', 'female')),
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  registration_id UUID NOT NULL DEFAULT gen_random_uuid(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE recurring_competition_participants ENABLE ROW LEVEL SECURITY;
-- No anon-key policies → public rankings are served through the server API.

-- Immutable assignment intervals let historical sends keep the category and
-- division that were effective when each send was logged.
CREATE TABLE IF NOT EXISTS recurring_competition_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  history_available_from TIMESTAMPTZ NOT NULL
);
INSERT INTO recurring_competition_config (id, history_available_from)
VALUES (1, now())
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS recurring_competition_assignment_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id UUID NOT NULL,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('beginner', 'intermediate', 'open')),
  division TEXT NOT NULL CHECK (division IN ('male', 'female')),
  registered_at TIMESTAMPTZ NOT NULL,
  effective_from TIMESTAMPTZ NOT NULL,
  effective_to TIMESTAMPTZ,
  assigned_by TEXT NOT NULL,
  closed_by TEXT,
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CHECK (registered_at <= effective_from)
);
CREATE INDEX IF NOT EXISTS idx_recurring_comp_assign_customer_time
  ON recurring_competition_assignment_history (customer_id, effective_from);
CREATE UNIQUE INDEX IF NOT EXISTS idx_recurring_comp_one_current_assignment
  ON recurring_competition_assignment_history (customer_id)
  WHERE effective_to IS NULL;

CREATE TABLE IF NOT EXISTS recurring_competition_publication_consents (
  customer_id UUID PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  consent_scope TEXT NOT NULL CHECK (consent_scope IN ('adult_self', 'guardian_for_minor')),
  guardian_confirmed BOOLEAN NOT NULL DEFAULT false,
  child_assent_confirmed BOOLEAN NOT NULL DEFAULT false,
  granted_at TIMESTAMPTZ NOT NULL,
  granted_by TEXT NOT NULL,
  withdrawn_at TIMESTAMPTZ,
  withdrawn_by TEXT,
  CHECK (
    (consent_scope = 'adult_self' AND NOT guardian_confirmed AND NOT child_assent_confirmed)
    OR
    (consent_scope = 'guardian_for_minor' AND guardian_confirmed AND child_assent_confirmed)
  )
);

CREATE TABLE IF NOT EXISTS recurring_competition_consent_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('granted', 'withdrawn')),
  consent_scope TEXT CHECK (consent_scope IN ('adult_self', 'guardian_for_minor')),
  guardian_confirmed BOOLEAN NOT NULL DEFAULT false,
  child_assent_confirmed BOOLEAN NOT NULL DEFAULT false,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_by TEXT NOT NULL,
  CHECK (
    (event_type = 'withdrawn' AND consent_scope IS NULL
      AND NOT guardian_confirmed AND NOT child_assent_confirmed)
    OR
    (event_type = 'granted' AND consent_scope = 'adult_self'
      AND NOT guardian_confirmed AND NOT child_assent_confirmed)
    OR
    (event_type = 'granted' AND consent_scope = 'guardian_for_minor'
      AND guardian_confirmed AND child_assent_confirmed)
  )
);
CREATE INDEX IF NOT EXISTS idx_recurring_comp_consent_events_customer
  ON recurring_competition_consent_events (customer_id, recorded_at);

ALTER TABLE recurring_competition_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE recurring_competition_assignment_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE recurring_competition_publication_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE recurring_competition_consent_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.set_recurring_competition_assignment(
  p_customer_id UUID, p_category TEXT, p_division TEXT, p_actor TEXT
) RETURNS UUID
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_now TIMESTAMPTZ := clock_timestamp();
  v_registration_id UUID;
  v_registered_at TIMESTAMPTZ;
  v_current_category TEXT;
  v_current_division TEXT;
BEGIN
  IF p_customer_id IS NULL
    OR p_category NOT IN ('beginner', 'intermediate', 'open')
    OR p_division NOT IN ('male', 'female')
    OR coalesce(trim(p_actor), '') = '' THEN
    RAISE EXCEPTION 'Invalid competition assignment';
  END IF;

  PERFORM 1 FROM customers WHERE id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Customer not found' USING ERRCODE = '23503'; END IF;

  SELECT registration_id, registered_at, category, division
    INTO v_registration_id, v_registered_at, v_current_category, v_current_division
    FROM recurring_competition_participants
   WHERE customer_id = p_customer_id
   FOR UPDATE;

  IF FOUND THEN
    IF v_current_category = p_category AND v_current_division = p_division THEN
      RETURN v_registration_id;
    END IF;
    UPDATE recurring_competition_assignment_history
       SET effective_to = v_now, closed_by = p_actor
     WHERE customer_id = p_customer_id AND effective_to IS NULL;
    UPDATE recurring_competition_participants
       SET category = p_category, division = p_division, updated_at = v_now
     WHERE customer_id = p_customer_id;
    INSERT INTO recurring_competition_assignment_history
      (registration_id, customer_id, category, division, registered_at,
       effective_from, assigned_by)
    VALUES
      (v_registration_id, p_customer_id, p_category, p_division, v_registered_at,
       v_now, p_actor);
    RETURN v_registration_id;
  END IF;

  v_registration_id := gen_random_uuid();
  INSERT INTO recurring_competition_participants
    (customer_id, category, division, registered_at, registration_id, updated_at)
  VALUES (p_customer_id, p_category, p_division, v_now, v_registration_id, v_now);
  INSERT INTO recurring_competition_assignment_history
    (registration_id, customer_id, category, division, registered_at,
     effective_from, assigned_by)
  VALUES (v_registration_id, p_customer_id, p_category, p_division, v_now,
       v_now, p_actor);
  RETURN v_registration_id;
END;
$$;
REVOKE ALL ON FUNCTION public.set_recurring_competition_assignment(UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_recurring_competition_assignment(UUID, TEXT, TEXT, TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.end_recurring_competition_registration(
  p_customer_id UUID, p_actor TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_customer_id IS NULL OR coalesce(trim(p_actor), '') = '' THEN
    RAISE EXCEPTION 'Invalid competition registration';
  END IF;
  PERFORM 1 FROM customers WHERE id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM recurring_competition_participants
   WHERE customer_id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE recurring_competition_assignment_history
     SET effective_to = v_now, closed_by = p_actor
   WHERE customer_id = p_customer_id AND effective_to IS NULL;
  DELETE FROM recurring_competition_participants WHERE customer_id = p_customer_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.end_recurring_competition_registration(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.end_recurring_competition_registration(UUID, TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.grant_recurring_competition_publication_consent(
  p_customer_id UUID, p_consent_scope TEXT, p_guardian_confirmed BOOLEAN,
  p_child_assent_confirmed BOOLEAN, p_actor TEXT
) RETURNS TIMESTAMPTZ
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_customer_id IS NULL OR coalesce(trim(p_actor), '') = ''
    OR NOT (
      (p_consent_scope = 'adult_self'
        AND p_guardian_confirmed = false AND p_child_assent_confirmed = false)
      OR
      (p_consent_scope = 'guardian_for_minor'
        AND p_guardian_confirmed = true AND p_child_assent_confirmed = true)
    ) THEN
    RAISE EXCEPTION 'Publication consent confirmation is incomplete';
  END IF;
  PERFORM 1 FROM recurring_competition_participants
   WHERE customer_id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Register the climber before recording publication consent'; END IF;
  INSERT INTO recurring_competition_publication_consents
    (customer_id, consent_scope, guardian_confirmed, child_assent_confirmed,
     granted_at, granted_by, withdrawn_at, withdrawn_by)
  VALUES (p_customer_id, p_consent_scope, p_guardian_confirmed,
      p_child_assent_confirmed, v_now, p_actor, NULL, NULL)
  ON CONFLICT (customer_id) DO UPDATE SET
    consent_scope = EXCLUDED.consent_scope,
    guardian_confirmed = EXCLUDED.guardian_confirmed,
    child_assent_confirmed = EXCLUDED.child_assent_confirmed,
    granted_at = EXCLUDED.granted_at,
    granted_by = EXCLUDED.granted_by,
    withdrawn_at = NULL,
    withdrawn_by = NULL;
  INSERT INTO recurring_competition_consent_events
    (customer_id, event_type, consent_scope, guardian_confirmed,
     child_assent_confirmed, recorded_at, recorded_by)
  VALUES (p_customer_id, 'granted', p_consent_scope, p_guardian_confirmed,
      p_child_assent_confirmed, v_now, p_actor);
  RETURN v_now;
END;
$$;
REVOKE ALL ON FUNCTION public.grant_recurring_competition_publication_consent(UUID, TEXT, BOOLEAN, BOOLEAN, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_recurring_competition_publication_consent(UUID, TEXT, BOOLEAN, BOOLEAN, TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.withdraw_recurring_competition_publication_consent(
  p_customer_id UUID, p_actor TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_customer_id IS NULL OR coalesce(trim(p_actor), '') = '' THEN
    RAISE EXCEPTION 'Invalid consent withdrawal';
  END IF;
  UPDATE recurring_competition_publication_consents
     SET withdrawn_at = v_now, withdrawn_by = p_actor
   WHERE customer_id = p_customer_id AND withdrawn_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO recurring_competition_consent_events
    (customer_id, event_type, consent_scope, recorded_at, recorded_by)
  VALUES (p_customer_id, 'withdrawn', NULL, v_now, p_actor);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.withdraw_recurring_competition_publication_consent(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.withdraw_recurring_competition_publication_consent(UUID, TEXT)
  TO service_role;

-- ══════════════════════════════════════════════════════════════════════════════
-- Wall Route Configuration  (Leaderboard 2026) — SUPERSEDED by wall_resets
-- No longer read by the app. Kept because migration-wall-resets.sql seeds each
-- wall's first reset from it; re-running this seed changes nothing the
-- leaderboard uses.
-- ══════════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS wall_configs (
  wall          TEXT        PRIMARY KEY,            -- 'W1'|'W2'|'W3'|'W4'|'W5'|'W6'
  next_reset    DATE        NOT NULL,               -- next scheduled reset date
  period_weeks  INTEGER     NOT NULL DEFAULT 5,     -- cycle length in weeks
  v0            INTEGER     NOT NULL DEFAULT 0,
  v1            INTEGER     NOT NULL DEFAULT 0,
  v2            INTEGER     NOT NULL DEFAULT 0,
  v3            INTEGER     NOT NULL DEFAULT 0,
  v4            INTEGER     NOT NULL DEFAULT 0,
  v5            INTEGER     NOT NULL DEFAULT 0,
  v6            INTEGER     NOT NULL DEFAULT 0,
  v7            INTEGER     NOT NULL DEFAULT 0,
  v8            INTEGER     NOT NULL DEFAULT 0,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE wall_configs ENABLE ROW LEVEL SECURITY;
-- No anon-key policies → service key only.

-- Seed the initial wall configurations (safe to re-run; upserts on conflict).
INSERT INTO wall_configs (wall, next_reset, period_weeks, v0,v1,v2,v3,v4,v5,v6,v7,v8) VALUES
  ('W1', '2026-09-07', 5,  0,1,2,2,2,1,1,1,1),
  ('W2', '2026-08-10', 5,  2,2,2,2,1,1,1,0,0),
  ('W3', '2026-08-24', 5,  1,1,2,2,2,1,1,1,0),
  ('W4', '2026-08-31', 5,  0,0,2,2,2,1,1,1,1),
  ('W5', '2026-08-17', 5,  0,1,2,2,2,1,1,1,1),
  ('W6', '2026-08-03', 5,  2,2,2,2,2,1,1,1,0)
ON CONFLICT (wall) DO UPDATE SET
  next_reset   = EXCLUDED.next_reset,
  period_weeks = EXCLUDED.period_weeks,
  v0=EXCLUDED.v0, v1=EXCLUDED.v1, v2=EXCLUDED.v2, v3=EXCLUDED.v3,
  v4=EXCLUDED.v4, v5=EXCLUDED.v5, v6=EXCLUDED.v6, v7=EXCLUDED.v7,
  v8=EXCLUDED.v8, updated_at=now();

-- ══════════════════════════════════════════════════════════════════════════════
-- Wall Resets  (Leaderboard 2026)
-- One row per wall reset, entered on the POS Schedule page (Wall Resets tab).
-- A wall's current set is its latest reset whose closes_at has passed; sends
-- count against it from closes_at, and nothing can be logged on the wall until
-- opens_at. See supabase/migration-wall-resets.sql for the full rationale.
-- ══════════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS wall_resets (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  wall        TEXT        NOT NULL CHECK (wall IN ('W1','W2','W3','W4','W5','W6')),
  closes_at   TIMESTAMPTZ NOT NULL,
  opens_at    TIMESTAMPTZ NOT NULL,
  v0          INTEGER     NOT NULL DEFAULT 0,
  v1          INTEGER     NOT NULL DEFAULT 0,
  v2          INTEGER     NOT NULL DEFAULT 0,
  v3          INTEGER     NOT NULL DEFAULT 0,
  v4          INTEGER     NOT NULL DEFAULT 0,
  v5          INTEGER     NOT NULL DEFAULT 0,
  v6          INTEGER     NOT NULL DEFAULT 0,
  v7          INTEGER     NOT NULL DEFAULT 0,
  v8          INTEGER     NOT NULL DEFAULT 0,
  notes       TEXT        NOT NULL DEFAULT '',
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (opens_at >= closes_at),
  CHECK (LEAST(v0,v1,v2,v3,v4,v5,v6,v7,v8) >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_wall_resets_wall_closes
  ON wall_resets (wall, closes_at);

ALTER TABLE wall_resets ENABLE ROW LEVEL SECURITY;
-- No anon-key policies → service key only.

-- First reset per wall, carried over from wall_configs (skipped once a wall has one).
INSERT INTO wall_resets (wall, closes_at, opens_at, v0,v1,v2,v3,v4,v5,v6,v7,v8, notes, created_by)
SELECT c.wall, p.start_at, p.start_at,
       c.v0, c.v1, c.v2, c.v3, c.v4, c.v5, c.v6, c.v7, c.v8,
       'Carried over from wall_configs', 'migration'
FROM wall_configs c
CROSS JOIN LATERAL (
  SELECT (c.next_reset
          + (floor((current_date - c.next_reset)::numeric / (c.period_weeks * 7))
             * c.period_weeks * 7)::int
         )::timestamp AT TIME ZONE 'UTC' AS start_at
) p
WHERE NOT EXISTS (SELECT 1 FROM wall_resets r WHERE r.wall = c.wall);

-- ══════════════════════════════════════════════════════════════════════════════
-- Staff Sign-Off  (Leaderboard 2026)
-- Every submission logged through the public leaderboard must be witnessed by a
-- staff member, who picks their name and signs on the kiosk.
--
-- Each submission is sealed with an HMAC over its facts (see
-- src/lib/leaderboard-sig.ts), so a row cannot be edited afterwards — here, in
-- the dashboard, or through the API — without GET /api/leaderboard/audit
-- flagging it. The seal proves the record is unaltered; it does not prove the
-- person who signed was really staff.
-- ══════════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS leaderboard_submissions (
  id            UUID        PRIMARY KEY,            -- set by the API; it is signed
  customer_id   UUID        NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  wall          TEXT        NOT NULL,               -- 'W1'…'W6'
  grades        JSONB       NOT NULL,               -- {"V3":2,"V5":1}
  sends_count   INTEGER     NOT NULL,
  points        INTEGER     NOT NULL,
  staff_name    TEXT        NOT NULL,               -- roster name, snapshot
  signed_at     TIMESTAMPTZ NOT NULL,
  image_sha256  TEXT        NOT NULL,               -- hex SHA-256 of the signature PNG
  signature     TEXT        NOT NULL,               -- base64url HMAC-SHA256 seal
  sig_version   SMALLINT    NOT NULL DEFAULT 1,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lb_submissions_customer ON leaderboard_submissions (customer_id);
CREATE INDEX IF NOT EXISTS idx_lb_submissions_signed   ON leaderboard_submissions (signed_at);
CREATE INDEX IF NOT EXISTS idx_lb_submissions_staff    ON leaderboard_submissions (staff_name);

-- Signature images live apart from the submission row: at ~8 KB each they would
-- otherwise be dragged into every leaderboard read.
CREATE TABLE IF NOT EXISTS leaderboard_signature_images (
  submission_id UUID PRIMARY KEY REFERENCES leaderboard_submissions(id) ON DELETE CASCADE,
  image         TEXT NOT NULL                       -- data:image/png;base64,…
);

-- Link each send to the submission that authorised it.
-- NULL = logged before staff sign-off existed; still counts, shown as unsigned.
ALTER TABLE leaderboard_sends
  ADD COLUMN IF NOT EXISTS submission_id UUID REFERENCES leaderboard_submissions(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_lb_sends_submission ON leaderboard_sends (submission_id);

-- Apply migration-leaderboard-totals.sql as well on existing databases.
-- Legacy sum of recorded submission-time points, not current leaderboard scores.
CREATE OR REPLACE FUNCTION public.leaderboard_send_totals(
  p_start TIMESTAMPTZ DEFAULT NULL,
  p_end TIMESTAMPTZ DEFAULT NULL
)
RETURNS TABLE (customer_id UUID, total BIGINT, sends BIGINT, signed BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT s.customer_id, SUM(s.points)::BIGINT, COUNT(*), COUNT(s.submission_id)
  FROM public.leaderboard_sends AS s
  WHERE (p_start IS NULL OR s.logged_at >= p_start)
    AND (p_end IS NULL OR s.logged_at < p_end)
  GROUP BY s.customer_id;
$$;
REVOKE ALL ON FUNCTION public.leaderboard_send_totals(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.leaderboard_send_totals(TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;

ALTER TABLE leaderboard_submissions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE leaderboard_signature_images  ENABLE ROW LEVEL SECURITY;
-- No anon-key policies → service key only (same pattern as every other table).

-- ── Staff roster (optional; see supabase/migration-staff-signoff.sql) ────────
-- Mirrors the STAFF_NAMES constant in src/lib/staff.ts so the roster is also
-- queryable from SQL. The app does not read this table yet.
CREATE TABLE IF NOT EXISTS staff_roster (
  name       TEXT        PRIMARY KEY,
  is_active  BOOLEAN     NOT NULL DEFAULT true,
  sort_order INTEGER     NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE staff_roster ENABLE ROW LEVEL SECURITY;

INSERT INTO staff_roster (name, sort_order) VALUES
  ('Huyen', 1), ('Duyen Ha', 2), ('Thanh Tu', 3),
  ('Bao Anh', 4), ('Danny', 5), ('Minh Chau', 6)
ON CONFLICT (name) DO UPDATE SET
  sort_order = EXCLUDED.sort_order,
  is_active  = true;

-- Apply migration-leaderboard-corrections.sql on existing databases.
CREATE TABLE IF NOT EXISTS public.leaderboard_send_corrections (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  send_id UUID NOT NULL REFERENCES public.leaderboard_sends(id) ON DELETE CASCADE,
  wall TEXT NOT NULL CHECK (wall IN ('W1', 'W2', 'W3', 'W4', 'W5', 'W6')),
  grade TEXT NOT NULL CHECK (grade IN ('V0', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8')),
  logged_at TIMESTAMPTZ NOT NULL,
  removed BOOLEAN NOT NULL DEFAULT false,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 1000),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lb_corrections_send ON public.leaderboard_send_corrections (send_id, id DESC);
ALTER TABLE public.leaderboard_send_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.leaderboard_send_corrections FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.leaderboard_send_corrections TO service_role;
GRANT USAGE ON SEQUENCE public.leaderboard_send_corrections_id_seq TO service_role;

CREATE OR REPLACE VIEW public.leaderboard_effective_sends AS
SELECT s.id, s.customer_id,
  COALESCE(c.wall, s.wall) AS wall,
  COALESCE(c.grade, s.grade) AS grade,
  COALESCE(c.logged_at, s.logged_at) AS logged_at,
  CASE WHEN c.id IS NULL OR
    (c.wall = s.wall AND c.grade = s.grade AND c.logged_at = s.logged_at)
    THEN s.submission_id ELSE NULL END AS submission_id,
  COALESCE(c.removed, false) AS removed,
  c.reason AS correction_reason, c.created_by AS corrected_by, c.created_at AS corrected_at
FROM public.leaderboard_sends s
LEFT JOIN LATERAL (
  SELECT * FROM public.leaderboard_send_corrections
  WHERE send_id = s.id ORDER BY id DESC LIMIT 1
) c ON true;
REVOKE ALL ON public.leaderboard_effective_sends FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.leaderboard_effective_sends TO service_role;

CREATE OR REPLACE FUNCTION public.admin_correct_leaderboard_send(
  p_send_id UUID, p_customer_id UUID, p_wall TEXT, p_grade TEXT,
  p_logged_at TIMESTAMPTZ, p_removed BOOLEAN, p_reason TEXT, p_actor TEXT
) RETURNS UUID
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_send_id UUID := p_send_id;
  v_points INTEGER;
BEGIN
  IF p_wall IS NULL OR p_grade IS NULL OR
    p_wall NOT IN ('W1', 'W2', 'W3', 'W4', 'W5', 'W6')
    OR p_grade NOT IN ('V0', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8')
    OR p_logged_at IS NULL OR p_removed IS NULL OR p_reason IS NULL
    OR length(trim(p_reason)) NOT BETWEEN 1 AND 1000 OR coalesce(trim(p_actor), '') = '' THEN
    RAISE EXCEPTION 'Invalid correction';
  END IF;
  IF v_send_id IS NULL THEN
    IF p_removed THEN RAISE EXCEPTION 'Cannot add a removed send'; END IF;
    v_points := (ARRAY[10,20,40,60,80,120,160,200,260])[substring(p_grade from 2)::integer + 1];
    INSERT INTO public.leaderboard_sends (customer_id, wall, grade, points, logged_at)
    VALUES (p_customer_id, p_wall, p_grade, v_points, p_logged_at)
    RETURNING id INTO v_send_id;
  ELSE
    PERFORM 1 FROM public.leaderboard_sends
      WHERE id = v_send_id AND customer_id = p_customer_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Send not found'; END IF;
  END IF;
  INSERT INTO public.leaderboard_send_corrections
    (send_id, wall, grade, logged_at, removed, reason, created_by)
  VALUES (v_send_id, p_wall, p_grade, p_logged_at, p_removed, trim(p_reason), p_actor);
  RETURN v_send_id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_correct_leaderboard_send(UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, BOOLEAN, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_correct_leaderboard_send(UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, BOOLEAN, TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_add_leaderboard_sends(
  p_customer_id UUID, p_sends JSONB, p_logged_at TIMESTAMPTZ, p_reason TEXT, p_actor TEXT
) RETURNS INTEGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  item JSONB;
  n INTEGER;
  total INTEGER := 0;
  points INTEGER;
BEGIN
  IF p_customer_id IS NULL OR p_logged_at IS NULL OR p_reason IS NULL
    OR length(trim(p_reason)) NOT BETWEEN 1 AND 1000 OR coalesce(trim(p_actor), '') = ''
    OR p_sends IS NULL OR jsonb_typeof(p_sends) <> 'array' THEN
    RAISE EXCEPTION 'Invalid batch';
  END IF;
  IF jsonb_array_length(p_sends) NOT BETWEEN 1 AND 54 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_sends) e
    GROUP BY e->>'wall', e->>'grade' HAVING count(*) > 1
  ) THEN RAISE EXCEPTION 'Invalid batch'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_sends) LOOP
    IF jsonb_typeof(item) <> 'object' OR coalesce(item->>'wall', '') NOT IN ('W1','W2','W3','W4','W5','W6')
      OR coalesce(item->>'grade', '') NOT IN ('V0','V1','V2','V3','V4','V5','V6','V7','V8')
      OR coalesce(jsonb_typeof(item->'count'), '') <> 'number'
      OR coalesce(item->>'count', '') !~ '^[1-9][0-9]?$' THEN
      RAISE EXCEPTION 'Invalid batch entry';
    END IF;
    n := (item->>'count')::integer;
    IF n > 50 THEN RAISE EXCEPTION 'Invalid batch count'; END IF;
    points := (ARRAY[10,20,40,60,80,120,160,200,260])[substring(item->>'grade' from 2)::integer + 1];
    WITH added AS (
      INSERT INTO public.leaderboard_sends (customer_id, wall, grade, points, logged_at)
      SELECT p_customer_id, item->>'wall', item->>'grade', points, p_logged_at
      FROM generate_series(1, n)
      RETURNING id
    )
    INSERT INTO public.leaderboard_send_corrections (send_id, wall, grade, logged_at, removed, reason, created_by)
    SELECT id, item->>'wall', item->>'grade', p_logged_at, false, trim(p_reason), p_actor FROM added;
    total := total + n;
  END LOOP;
  RETURN total;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_add_leaderboard_sends(UUID, JSONB, TIMESTAMPTZ, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_add_leaderboard_sends(UUID, JSONB, TIMESTAMPTZ, TEXT, TEXT) TO service_role;

-- Apply migration-leaderboard-grid.sql on existing databases.
CREATE OR REPLACE FUNCTION public.admin_set_leaderboard_grid(
  p_customer_id UUID, p_grid JSONB, p_logged_at TIMESTAMPTZ, p_reason TEXT, p_actor TEXT
) RETURNS INTEGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  item JSONB;
  entry RECORD;
  id_text TEXT;
  send_uuid UUID;
  seen_ids UUID[] := ARRAY[]::UUID[];
  seen_cells TEXT[] := ARRAY[]::TEXT[];
  additions JSONB := '[]'::JSONB;
  old_count INTEGER;
  new_count INTEGER;
  actual_count BIGINT;
  changed INTEGER := 0;
BEGIN
  IF p_customer_id IS NULL OR p_logged_at IS NULL OR p_reason IS NULL
    OR length(trim(p_reason)) NOT BETWEEN 1 AND 1000 OR coalesce(trim(p_actor), '') = ''
    OR p_grid IS NULL OR jsonb_typeof(p_grid) <> 'array' THEN
    RAISE EXCEPTION 'Invalid table changes';
  END IF;
  IF jsonb_array_length(p_grid) NOT BETWEEN 1 AND 54 THEN
    RAISE EXCEPTION 'Invalid table changes';
  END IF;
  PERFORM 1 FROM public.customers WHERE id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Customer not found'; END IF;
  PERFORM id FROM public.leaderboard_sends WHERE customer_id = p_customer_id ORDER BY id FOR UPDATE;

  FOR item IN SELECT value FROM jsonb_array_elements(p_grid) LOOP
    IF jsonb_typeof(item) <> 'object'
      OR coalesce(item->>'wall', '') NOT IN ('W1','W2','W3','W4','W5','W6')
      OR coalesce(item->>'grade', '') NOT IN ('V0','V1','V2','V3','V4','V5','V6','V7','V8')
      OR coalesce(jsonb_typeof(item->'previous'), '') <> 'number'
      OR coalesce(item->>'previous', '') !~ '^(0|[1-9][0-9]{0,8})$'
      OR coalesce(jsonb_typeof(item->'count'), '') <> 'number'
      OR coalesce(item->>'count', '') !~ '^(0|[1-9][0-9]{0,8})$'
      OR coalesce(jsonb_typeof(item->'remove_ids'), '') <> 'array' THEN
      RAISE EXCEPTION 'Invalid table entry';
    END IF;
    IF ((item->>'wall') || ':' || (item->>'grade')) = ANY(seen_cells) THEN
      RAISE EXCEPTION 'Duplicate table entry';
    END IF;
    seen_cells := array_append(seen_cells, (item->>'wall') || ':' || (item->>'grade'));
    old_count := (item->>'previous')::INTEGER;
    new_count := (item->>'count')::INTEGER;
    IF new_count = old_count OR new_count - old_count > 50
      OR jsonb_array_length(item->'remove_ids') <> greatest(0, old_count - new_count) THEN
      RAISE EXCEPTION 'Invalid table count';
    END IF;
    SELECT count(*) INTO actual_count FROM public.leaderboard_effective_sends
      WHERE customer_id = p_customer_id AND wall = item->>'wall'
        AND grade = item->>'grade' AND removed = false;
    IF actual_count <> old_count THEN
      RAISE EXCEPTION 'Leaderboard sends changed. Refresh and try again.';
    END IF;
    IF new_count > old_count THEN
      additions := additions || jsonb_build_array(jsonb_build_object(
        'wall', item->>'wall', 'grade', item->>'grade', 'count', new_count - old_count));
    END IF;
    FOR id_text IN SELECT value FROM jsonb_array_elements_text(item->'remove_ids') LOOP
      IF id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'Invalid send selection';
      END IF;
      send_uuid := id_text::UUID;
      IF send_uuid = ANY(seen_ids) THEN RAISE EXCEPTION 'Duplicate send selection'; END IF;
      seen_ids := array_append(seen_ids, send_uuid);
      SELECT * INTO entry FROM public.leaderboard_effective_sends
        WHERE id = send_uuid AND customer_id = p_customer_id AND wall = item->>'wall'
          AND grade = item->>'grade' AND removed = false;
      IF NOT FOUND THEN RAISE EXCEPTION 'Leaderboard sends changed. Refresh and try again.'; END IF;
      PERFORM public.admin_correct_leaderboard_send(
        send_uuid, p_customer_id, entry.wall, entry.grade, entry.logged_at, true, p_reason, p_actor);
      changed := changed + 1;
    END LOOP;
  END LOOP;
  IF jsonb_array_length(additions) > 0 THEN
    changed := changed + public.admin_add_leaderboard_sends(p_customer_id, additions, p_logged_at, p_reason, p_actor);
  END IF;
  RETURN changed;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_leaderboard_grid(UUID, JSONB, TIMESTAMPTZ, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_leaderboard_grid(UUID, JSONB, TIMESTAMPTZ, TEXT, TEXT) TO service_role;
