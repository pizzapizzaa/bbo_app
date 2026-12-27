-- Apply after migration-recurring-competition.sql.
-- Adds assignment history, strict registration timestamps and opt-in public
-- display consent. Existing participants become eligible from this migration
-- cutover only; their current category is NOT backfilled into earlier history.
-- Safe to rerun.

ALTER TABLE recurring_competition_participants
  ADD COLUMN IF NOT EXISTS registration_id UUID,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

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
  division TEXT NOT NULL CHECK (division IN ('female', 'male')),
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

-- Existing assignments have no change history. Start tracking them now and
-- require new sends from this point forward; do not infer earlier assignments.
UPDATE recurring_competition_participants p
SET registration_id = gen_random_uuid(),
    registered_at = cfg.history_available_from,
    updated_at = cfg.history_available_from
FROM recurring_competition_config cfg
WHERE cfg.id = 1
  AND p.registration_id IS NULL;

ALTER TABLE recurring_competition_participants
  ALTER COLUMN registration_id SET DEFAULT gen_random_uuid(),
  ALTER COLUMN registration_id SET NOT NULL;

INSERT INTO recurring_competition_assignment_history
  (registration_id, customer_id, category, division, registered_at, effective_from, assigned_by)
SELECT p.registration_id, p.customer_id, p.category, p.division,
       p.registered_at, p.registered_at, 'migration-cutover'
FROM recurring_competition_participants p
WHERE NOT EXISTS (
  SELECT 1
  FROM recurring_competition_assignment_history h
  WHERE h.customer_id = p.customer_id
    AND h.effective_to IS NULL
);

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
    OR p_division NOT IN ('female', 'male')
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
  VALUES
    (p_customer_id, p_category, p_division, v_now, v_registration_id, v_now);
  INSERT INTO recurring_competition_assignment_history
    (registration_id, customer_id, category, division, registered_at,
     effective_from, assigned_by)
  VALUES
    (v_registration_id, p_customer_id, p_category, p_division, v_now,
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
DECLARE
  v_now TIMESTAMPTZ := clock_timestamp();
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
  p_customer_id UUID,
  p_consent_scope TEXT,
  p_guardian_confirmed BOOLEAN,
  p_child_assent_confirmed BOOLEAN,
  p_actor TEXT
) RETURNS TIMESTAMPTZ
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_customer_id IS NULL
    OR coalesce(trim(p_actor), '') = ''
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
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Register the climber before recording publication consent';
  END IF;

  INSERT INTO recurring_competition_publication_consents
    (customer_id, consent_scope, guardian_confirmed, child_assent_confirmed,
     granted_at, granted_by, withdrawn_at, withdrawn_by)
  VALUES
    (p_customer_id, p_consent_scope, p_guardian_confirmed, p_child_assent_confirmed,
     v_now, p_actor, NULL, NULL)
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
  VALUES
    (p_customer_id, 'granted', p_consent_scope, p_guardian_confirmed,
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
DECLARE
  v_now TIMESTAMPTZ := clock_timestamp();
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
