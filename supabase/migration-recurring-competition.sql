-- Run once in the Supabase SQL Editor before deploying recurring competition
-- registration and leaderboard pages. Safe to re-run.
--
-- This table is separate from xmas_rally_2026_participants so the historical
-- Xmas Rally registrations and results remain unchanged.
CREATE TABLE IF NOT EXISTS recurring_competition_participants (
  customer_id UUID PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('beginner', 'intermediate', 'open')),
  division TEXT NOT NULL CHECK (division IN ('female', 'male')),
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE recurring_competition_participants ENABLE ROW LEVEL SECURITY;
-- No anon-key policies: public rankings are served through the server API.
