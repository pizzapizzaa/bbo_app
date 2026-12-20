-- Apply after migration-leaderboard-corrections.sql.
-- Table edits are atomic, and signed original sends are retained.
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
