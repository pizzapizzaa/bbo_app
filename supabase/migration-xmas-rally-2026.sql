-- Run before enabling the Xmas Rally '26 leaderboard and staff registration.
CREATE TABLE IF NOT EXISTS xmas_rally_2026_participants (
  customer_id UUID PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('beginner', 'open')),
  division TEXT NOT NULL CHECK (division IN ('male', 'female')),
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE xmas_rally_2026_participants ENABLE ROW LEVEL SECURITY;
