-- Run before deploying the roster editor. Historical names and rates are kept
-- because schedule entries and leaderboard signatures store names as text.
-- Hourly rates are intentionally not seeded here. On a new installation,
-- enter each historical rate and its effective date through the admin editor.
-- Re-running this migration does not change any rates already in the database.
CREATE TABLE IF NOT EXISTS public.part_timer_roster (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  aliases TEXT[] NOT NULL DEFAULT '{}',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.part_timer_rates (
  part_timer_id UUID NOT NULL REFERENCES public.part_timer_roster(id),
  effective_from DATE NOT NULL,
  rate INTEGER NOT NULL CHECK (rate > 0),
  PRIMARY KEY (part_timer_id, effective_from)
);

ALTER TABLE public.part_timer_roster ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.part_timer_rates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.part_timer_roster, public.part_timer_rates FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.part_timer_roster, public.part_timer_rates TO service_role;

-- Fixed IDs make this seed safe to re-run even if an administrator renames someone.
INSERT INTO public.part_timer_roster (id, name, active) VALUES
  ('00000000-0000-4000-8000-000000000001', 'Bao Anh', true),
  ('00000000-0000-4000-8000-000000000002', 'Danny', true),
  ('00000000-0000-4000-8000-000000000003', 'Minh Chau', true),
  ('00000000-0000-4000-8000-000000000004', 'Le Nghia', true),
  ('00000000-0000-4000-8000-000000000005', 'Kim An', true),
  ('00000000-0000-4000-8000-000000000006', 'Bich Van', true),
  ('00000000-0000-4000-8000-000000000007', 'Thuy Vy', true),
  ('00000000-0000-4000-8000-000000000008', 'Hong Hanh', false),
  ('00000000-0000-4000-8000-000000000009', 'Xuan Tung', true)
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.save_part_timer(
  p_id UUID, p_name TEXT, p_active BOOLEAN, p_rate INTEGER, p_effective_from DATE
) RETURNS public.part_timer_roster
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  existing public.part_timer_roster;
  saved public.part_timer_roster;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('part_timer_roster'));
  p_name := regexp_replace(trim(p_name), '\s+', ' ', 'g');
  IF p_name = '' OR length(p_name) > 100 OR lower(p_name) IN ('temp', '__other__', 'huyen', 'duyen ha')
     OR p_active IS NULL THEN
    RAISE EXCEPTION 'Invalid name or active status' USING ERRCODE = '22023';
  END IF;
  IF (p_rate IS NULL) <> (p_effective_from IS NULL) OR (p_rate IS NOT NULL AND p_rate <= 0) THEN
    RAISE EXCEPTION 'A positive rate and effective date are required together' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.part_timer_roster r
    WHERE r.id IS DISTINCT FROM p_id
      AND EXISTS (SELECT 1 FROM unnest(array_prepend(r.name, r.aliases)) n
                  WHERE lower(n) = lower(p_name))
  ) THEN
    RAISE EXCEPTION 'Name is already used by another part-timer' USING ERRCODE = '23505';
  END IF;
  IF p_id IS NULL THEN
    IF p_rate IS NULL THEN
      RAISE EXCEPTION 'A rate is required for a new part-timer' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.part_timer_roster (name, active) VALUES (p_name, p_active) RETURNING * INTO saved;
  ELSE
    SELECT * INTO existing FROM public.part_timer_roster WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Part-timer not found' USING ERRCODE = 'P0002'; END IF;
    UPDATE public.part_timer_roster
      SET name = p_name, active = p_active,
          aliases = CASE WHEN existing.name <> p_name AND NOT existing.name = ANY(existing.aliases)
                    THEN array_append(existing.aliases, existing.name) ELSE existing.aliases END
      WHERE id = p_id RETURNING * INTO saved;
  END IF;
  IF p_rate IS NOT NULL THEN
    INSERT INTO public.part_timer_rates (part_timer_id, effective_from, rate)
      VALUES (saved.id, p_effective_from, p_rate);
  END IF;
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.save_part_timer(UUID, TEXT, BOOLEAN, INTEGER, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_part_timer(UUID, TEXT, BOOLEAN, INTEGER, DATE) TO service_role;
