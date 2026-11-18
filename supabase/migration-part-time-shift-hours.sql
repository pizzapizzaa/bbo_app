-- Atomically update claimed part-time shift hours and return any time removed
-- from the original interval to the open-shift pool.
CREATE OR REPLACE FUNCTION public.update_claimed_part_time_shift_hours(
  p_shift_id UUID,
  p_claimed_by_account TEXT,
  p_start_time TEXT,
  p_end_time TEXT,
  p_today DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  original_shift public.schedule_entries;
  updated_shift public.schedule_entries;
  opening_entries JSONB := '[]'::JSONB;
  opening_entry public.schedule_entries;
  old_start TIME;
  old_end TIME;
  new_start TIME;
  new_end TIME;
  opening_start TIME;
  opening_end TIME;
BEGIN
  SELECT * INTO original_shift
    FROM public.schedule_entries
   WHERE id = p_shift_id
     AND shift_type = 'part_time'
     AND claimed_by_account = p_claimed_by_account
     AND date >= p_today
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  old_start := original_shift.start_time::TIME;
  old_end := original_shift.end_time::TIME;
  new_start := p_start_time::TIME;
  new_end := p_end_time::TIME;

  IF new_start >= new_end THEN
    RAISE EXCEPTION 'End time must be after start time.';
  END IF;

  UPDATE public.schedule_entries
     SET start_time = p_start_time, end_time = p_end_time
   WHERE id = p_shift_id
   RETURNING * INTO updated_shift;

  opening_start := old_start;
  opening_end := LEAST(old_end, new_start);
  IF opening_start < opening_end THEN
    INSERT INTO public.schedule_entries (
      staff_name, date, start_time, end_time, notes, shift_type
    ) VALUES (
      '', original_shift.date, to_char(opening_start, 'HH24:MI'),
      to_char(opening_end, 'HH24:MI'), original_shift.notes, 'part_time'
    ) RETURNING * INTO opening_entry;
    opening_entries := opening_entries || jsonb_build_array(to_jsonb(opening_entry));
  END IF;

  opening_start := GREATEST(old_start, new_end);
  opening_end := old_end;
  IF opening_start < opening_end THEN
    INSERT INTO public.schedule_entries (
      staff_name, date, start_time, end_time, notes, shift_type
    ) VALUES (
      '', original_shift.date, to_char(opening_start, 'HH24:MI'),
      to_char(opening_end, 'HH24:MI'), original_shift.notes, 'part_time'
    ) RETURNING * INTO opening_entry;
    opening_entries := opening_entries || jsonb_build_array(to_jsonb(opening_entry));
  END IF;

  RETURN jsonb_build_object(
    'entry', to_jsonb(updated_shift),
    'opening_entries', opening_entries
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_claimed_part_time_shift_hours(UUID, TEXT, TEXT, TEXT, DATE)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_claimed_part_time_shift_hours(UUID, TEXT, TEXT, TEXT, DATE)
  TO service_role;
