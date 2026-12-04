-- Detect only untouched Google OAuth accounts that were created by the
-- legacy signup trigger with a JUPEB default, then transfer that same trial
-- if the learner chooses JAMB. Existing users and paid/used accounts stay put.

CREATE OR REPLACE FUNCTION public.should_offer_multi_programme_oauth_selection()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_auth_created_at timestamptz;
  v_selected_program text;
  v_is_admin boolean;
  v_profile_trial_started_at timestamptz;
  v_profile_trial_expires_at timestamptz;
  v_entitlement_count integer;
  v_entitlement_trial_started_at timestamptz;
  v_entitlement_trial_expires_at timestamptz;
  v_selection_required boolean := false;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501';
  END IF;

  SELECT u.created_at, p.selected_exam_program, p.is_admin,
         p.trial_started_at, p.trial_expires_at
  INTO v_auth_created_at, v_selected_program, v_is_admin,
       v_profile_trial_started_at, v_profile_trial_expires_at
  FROM auth.users AS u
  JOIN public.profiles AS p ON p.user_id = u.id
  WHERE u.id = v_user_id
  LIMIT 1;

  IF NOT FOUND
     OR COALESCE(v_is_admin, false)
     OR v_selected_program IS DISTINCT FROM 'jupeb'
     OR v_auth_created_at < pg_catalog.now() - interval '30 minutes'
     OR v_auth_created_at > pg_catalog.now() + interval '1 minute' THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', true,
      'selection_required', false
    );
  END IF;

  SELECT pg_catalog.count(*)::integer,
         pg_catalog.min(e.trial_started_at),
         pg_catalog.min(e.trial_expires_at)
  INTO v_entitlement_count, v_entitlement_trial_started_at, v_entitlement_trial_expires_at
  FROM public.exam_program_entitlements AS e
  WHERE e.user_id = v_user_id;

  v_selection_required :=
    v_entitlement_count = 1
    AND v_entitlement_trial_started_at IS NOT NULL
    AND v_entitlement_trial_expires_at = v_entitlement_trial_started_at + interval '1 day'
    AND v_profile_trial_started_at = v_entitlement_trial_started_at
    AND v_profile_trial_expires_at = v_entitlement_trial_expires_at
    AND v_entitlement_trial_started_at >= v_auth_created_at - interval '1 minute'
    AND v_entitlement_trial_started_at <= pg_catalog.now()
    AND NOT EXISTS (
      SELECT 1
      FROM public.exam_program_entitlements AS e
      WHERE e.user_id = v_user_id
        AND (
          e.exam_program_id <> 'jupeb'
          OR e.subscription_started_at IS NOT NULL
          OR e.subscription_expires_at IS NOT NULL
          OR e.activation_code_id IS NOT NULL
        )
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.exam_program_onboarding AS o
      WHERE o.user_id = v_user_id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.activation_codes AS c
      WHERE c.used_by = v_user_id AND c.is_used
    );

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'selection_required', v_selection_required
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.should_offer_multi_programme_oauth_selection() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.should_offer_multi_programme_oauth_selection() TO authenticated;

CREATE OR REPLACE FUNCTION public.select_exam_program(p_exam_program_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_auth_created_at timestamptz;
  v_previous_program text;
  v_is_admin boolean;
  v_profile_trial_started_at timestamptz;
  v_profile_trial_expires_at timestamptz;
  v_entitlement_count integer;
  v_entitlement_trial_started_at timestamptz;
  v_entitlement_trial_expires_at timestamptz;
  v_trial_expires_at timestamptz;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_exam_program_id IS NULL OR p_exam_program_id NOT IN ('jupeb', 'jamb') THEN
    RAISE EXCEPTION 'Choose JUPEB or JAMB' USING ERRCODE = '22023';
  END IF;
  IF NOT public.current_auth_session_is_active() THEN
    RAISE EXCEPTION 'This device session is no longer active. Please sign in again.'
      USING ERRCODE = '42501';
  END IF;

  SELECT u.created_at, p.selected_exam_program, p.is_admin,
         p.trial_started_at, p.trial_expires_at
  INTO v_auth_created_at, v_previous_program, v_is_admin,
       v_profile_trial_started_at, v_profile_trial_expires_at
  FROM auth.users AS u
  JOIN public.profiles AS p ON p.user_id = u.id
  WHERE u.id = v_user_id
  FOR UPDATE OF p;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account profile not found';
  END IF;

  -- Only the first programme choice earns a signup trial.
  IF v_previous_program IS NULL AND NOT COALESCE(v_is_admin, false) THEN
    INSERT INTO public.exam_program_entitlements (
      user_id, exam_program_id, trial_started_at, trial_expires_at
    )
    VALUES (v_user_id, p_exam_program_id, pg_catalog.now(), pg_catalog.now() + interval '1 day')
    ON CONFLICT (user_id, exam_program_id) DO NOTHING;

  ELSIF v_previous_program = 'jupeb'
        AND p_exam_program_id = 'jamb'
        AND NOT COALESCE(v_is_admin, false)
        AND v_auth_created_at >= pg_catalog.now() - interval '30 minutes'
        AND v_auth_created_at <= pg_catalog.now() + interval '1 minute' THEN
    -- Google OAuth cannot attach raw_user_meta_data before handle_new_user()
    -- runs. If that trigger created the untouched JUPEB compatibility trial,
    -- move that exact trial to the learner's chosen programme. Never mint a
    -- second trial and never move paid, redeemed or already-used access.
    SELECT pg_catalog.count(*)::integer,
           pg_catalog.min(e.trial_started_at),
           pg_catalog.min(e.trial_expires_at)
    INTO v_entitlement_count, v_entitlement_trial_started_at, v_entitlement_trial_expires_at
    FROM public.exam_program_entitlements AS e
    WHERE e.user_id = v_user_id;

    IF v_entitlement_count = 1
       AND v_entitlement_trial_started_at IS NOT NULL
       AND v_entitlement_trial_expires_at = v_entitlement_trial_started_at + interval '1 day'
       AND v_profile_trial_started_at = v_entitlement_trial_started_at
       AND v_profile_trial_expires_at = v_entitlement_trial_expires_at
       AND v_entitlement_trial_started_at >= v_auth_created_at - interval '1 minute'
       AND v_entitlement_trial_started_at <= pg_catalog.now()
       AND NOT EXISTS (
         SELECT 1
         FROM public.exam_program_entitlements AS e
         WHERE e.user_id = v_user_id
           AND (
             e.exam_program_id <> 'jupeb'
             OR e.subscription_started_at IS NOT NULL
             OR e.subscription_expires_at IS NOT NULL
             OR e.activation_code_id IS NOT NULL
           )
       )
       AND NOT EXISTS (
         SELECT 1
         FROM public.exam_program_onboarding AS o
         WHERE o.user_id = v_user_id
       )
       AND NOT EXISTS (
         SELECT 1
         FROM public.activation_codes AS c
         WHERE c.used_by = v_user_id AND c.is_used
       ) THEN
      UPDATE public.exam_program_entitlements
      SET exam_program_id = p_exam_program_id,
          updated_at = pg_catalog.now()
      WHERE user_id = v_user_id
        AND exam_program_id = 'jupeb'
        AND trial_started_at = v_entitlement_trial_started_at
        AND trial_expires_at = v_entitlement_trial_expires_at
        AND subscription_started_at IS NULL
        AND subscription_expires_at IS NULL
        AND activation_code_id IS NULL;
    END IF;
  END IF;

  SELECT e.trial_expires_at
  INTO v_trial_expires_at
  FROM public.exam_program_entitlements AS e
  WHERE e.user_id = v_user_id
    AND e.exam_program_id = p_exam_program_id
  LIMIT 1;

  PERFORM pg_catalog.set_config('app.select_exam_program', 'true', true);
  UPDATE public.profiles
  SET selected_exam_program = p_exam_program_id
  WHERE user_id = v_user_id;
  PERFORM pg_catalog.set_config('app.select_exam_program', 'false', true);

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'exam_program_id', p_exam_program_id,
    'trial_expires_at', v_trial_expires_at
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.select_exam_program(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.select_exam_program(text) TO authenticated;

COMMENT ON FUNCTION public.select_exam_program(text) IS
  'Stores the learner workspace choice and starts one programme-scoped signup trial; transfers only the untouched legacy OAuth signup trial.';
