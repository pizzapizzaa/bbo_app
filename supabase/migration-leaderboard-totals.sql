-- Apply in Supabase SQL Editor to reduce leaderboard database egress.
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
