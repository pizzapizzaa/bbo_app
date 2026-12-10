-- Run after migration-part-timer-roster.sql before deploying roster deletion.
-- Deletion permanently removes rates; schedule entries remain as text.
GRANT DELETE ON public.part_timer_roster, public.part_timer_rates TO service_role;

CREATE OR REPLACE FUNCTION public.delete_part_timer(p_id UUID)
RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('part_timer_roster'));
  PERFORM 1 FROM public.part_timer_roster WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Part-timer not found' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM public.part_timer_rates WHERE part_timer_id = p_id;
  DELETE FROM public.part_timer_roster WHERE id = p_id;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_part_timer(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_part_timer(UUID) TO service_role;
