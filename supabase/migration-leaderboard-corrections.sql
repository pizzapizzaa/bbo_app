-- Apply before deploying the admin send manager.
-- Original signed sends are never changed; every correction is retained.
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

-- A batch is one transaction: either every send and its audit entry is saved, or none is.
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
