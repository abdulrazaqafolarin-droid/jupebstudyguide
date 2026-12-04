-- Admin-only aggregate for the shared JUPEB + JAMB control centre.
-- Uses programme-scoped entitlements and complete database aggregates rather
-- than profile-wide legacy flags or a client-side limited code sample.

CREATE OR REPLACE FUNCTION public.get_multi_program_admin_dashboard_stats()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_user_email text;
  v_admin_email text;
  v_result jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501';
  END IF;

  SELECT
    COALESCE(p.is_admin, false),
    pg_catalog.lower(pg_catalog.btrim(au.email)),
    pg_catalog.lower(pg_catalog.btrim(config.value))
  INTO v_is_admin, v_user_email, v_admin_email
  FROM public.profiles AS p
  JOIN auth.users AS au ON au.id = p.user_id
  LEFT JOIN public.ai_api_keys_config AS config ON config.key = 'admin_email'
  WHERE p.user_id = v_user_id
  LIMIT 1;

  IF NOT COALESCE(v_is_admin, false)
     AND (v_admin_email IS NULL OR v_user_email IS DISTINCT FROM v_admin_email) THEN
    RAISE EXCEPTION 'Only admins can access dashboard stats'
      USING ERRCODE = '42501';
  END IF;

  WITH
  programme_list(program_id) AS (
    VALUES ('jupeb'::text), ('jamb'::text)
  ),
  programme_members AS (
    SELECT p.user_id, p.selected_exam_program AS programme_id
    FROM public.profiles AS p
    WHERE p.selected_exam_program IN ('jupeb', 'jamb')
    UNION
    SELECT e.user_id, e.exam_program_id
    FROM public.exam_program_entitlements AS e
    WHERE e.exam_program_id IN ('jupeb', 'jamb')
    UNION
    SELECT c.used_by AS user_id, c.exam_program_id AS programme_id
    FROM public.activation_codes AS c
    WHERE c.used_by IS NOT NULL
      AND c.exam_program_id IN ('jupeb', 'jamb')
  ),
  programme_summary AS (
    SELECT
      pl.program_id,
      pg_catalog.count(DISTINCT pm.user_id)::integer AS total_users,
      pg_catalog.count(DISTINCT pm.user_id) FILTER (
        WHERE e.subscription_expires_at > pg_catalog.now()
      )::integer AS activated_users,
      pg_catalog.count(DISTINCT pm.user_id) FILTER (
        WHERE e.trial_expires_at > pg_catalog.now()
          AND (e.subscription_expires_at IS NULL OR e.subscription_expires_at <= pg_catalog.now())
      )::integer AS trial_users,
      pg_catalog.count(DISTINCT pm.user_id) FILTER (
        WHERE e.subscription_expires_at IS NOT NULL
          AND e.subscription_expires_at <= pg_catalog.now()
          AND (e.trial_expires_at IS NULL OR e.trial_expires_at <= pg_catalog.now())
      )::integer AS expired_users,
      pg_catalog.count(c.id)::integer AS total_codes,
      pg_catalog.count(c.id) FILTER (WHERE c.is_used)::integer AS used_codes,
      pg_catalog.count(c.id) FILTER (WHERE NOT c.is_used)::integer AS available_codes
    FROM programme_list AS pl
    LEFT JOIN programme_members AS pm ON pm.programme_id = pl.program_id
    LEFT JOIN public.exam_program_entitlements AS e
      ON e.user_id = pm.user_id AND e.exam_program_id = pl.program_id
    LEFT JOIN public.activation_codes AS c ON c.exam_program_id = pl.program_id
    GROUP BY pl.program_id
  ),
  -- Aggregate codes separately to avoid multiplying code counts by member rows.
  code_summary AS (
    SELECT
      pl.program_id,
      pg_catalog.count(c.id)::integer AS total_codes,
      pg_catalog.count(c.id) FILTER (WHERE c.is_used)::integer AS used_codes,
      pg_catalog.count(c.id) FILTER (WHERE NOT c.is_used)::integer AS available_codes
    FROM programme_list AS pl
    LEFT JOIN public.activation_codes AS c ON c.exam_program_id = pl.program_id
    GROUP BY pl.program_id
  ),
  programme_users AS (
    SELECT
      pl.program_id,
      pg_catalog.count(DISTINCT pm.user_id)::integer AS total_users,
      pg_catalog.count(DISTINCT pm.user_id) FILTER (
        WHERE e.subscription_expires_at > pg_catalog.now()
      )::integer AS activated_users,
      pg_catalog.count(DISTINCT pm.user_id) FILTER (
        WHERE e.trial_expires_at > pg_catalog.now()
          AND (e.subscription_expires_at IS NULL OR e.subscription_expires_at <= pg_catalog.now())
      )::integer AS trial_users,
      pg_catalog.count(DISTINCT pm.user_id) FILTER (
        WHERE e.subscription_expires_at IS NOT NULL
          AND e.subscription_expires_at <= pg_catalog.now()
          AND (e.trial_expires_at IS NULL OR e.trial_expires_at <= pg_catalog.now())
      )::integer AS expired_users
    FROM programme_list AS pl
    LEFT JOIN programme_members AS pm ON pm.programme_id = pl.program_id
    LEFT JOIN public.exam_program_entitlements AS e
      ON e.user_id = pm.user_id AND e.exam_program_id = pl.program_id
    GROUP BY pl.program_id
  ),
  programme_rows AS (
    SELECT
      pu.program_id,
      pu.total_users,
      pu.activated_users,
      pu.trial_users,
      pu.expired_users,
      pg_catalog.greatest(
        0,
        pu.total_users - pu.activated_users - pu.trial_users - pu.expired_users
      )::integer AS inactive_users,
      cs.total_codes,
      cs.used_codes,
      cs.available_codes,
      CASE WHEN cs.total_codes > 0
        THEN pg_catalog.round((cs.used_codes::numeric / cs.total_codes::numeric) * 100, 1)
        ELSE 0
      END AS conversion_rate
    FROM programme_users AS pu
    JOIN code_summary AS cs ON cs.program_id = pu.program_id
  ),
  daily_signups AS (
    SELECT
      d.day::date AS signup_date,
      pg_catalog.count(DISTINCT p.user_id)::integer AS total_count,
      pg_catalog.count(DISTINCT p.user_id) FILTER (WHERE pm.programme_id = 'jupeb')::integer AS jupeb_count,
      pg_catalog.count(DISTINCT p.user_id) FILTER (WHERE pm.programme_id = 'jamb')::integer AS jamb_count
    FROM pg_catalog.generate_series(
      (CURRENT_DATE - INTERVAL '29 days')::date,
      CURRENT_DATE,
      INTERVAL '1 day'
    ) AS d(day)
    LEFT JOIN public.profiles AS p ON p.created_at::date = d.day::date
    LEFT JOIN programme_members AS pm ON pm.user_id = p.user_id
    GROUP BY d.day::date
  ),
  plan_distribution AS (
    SELECT
      c.exam_program_id AS program_id,
      CASE
        WHEN c.duration_days IN (7, 30, 90) THEN c.duration_days::text || ' days'
        WHEN c.duration_days IS NULL THEN 'Legacy / no term'
        ELSE 'Other (' || c.duration_days::text || ' days)'
      END AS name,
      pg_catalog.count(*)::integer AS value
    FROM public.activation_codes AS c
    WHERE c.exam_program_id IN ('jupeb', 'jamb')
    GROUP BY c.exam_program_id,
      CASE
        WHEN c.duration_days IN (7, 30, 90) THEN c.duration_days::text || ' days'
        WHEN c.duration_days IS NULL THEN 'Legacy / no term'
        ELSE 'Other (' || c.duration_days::text || ' days)'
      END
  ),
  global_activation AS (
    SELECT
      (SELECT pg_catalog.count(DISTINCT e.user_id)::integer
       FROM public.exam_program_entitlements AS e
       WHERE e.subscription_expires_at > pg_catalog.now()) AS activated_users,
      (SELECT pg_catalog.count(DISTINCT e.user_id)::integer
       FROM public.exam_program_entitlements AS e
       WHERE e.trial_expires_at > pg_catalog.now()
         AND NOT EXISTS (
           SELECT 1
           FROM public.exam_program_entitlements AS paid
           WHERE paid.user_id = e.user_id
             AND paid.subscription_expires_at > pg_catalog.now()
         )) AS trial_users,
      (SELECT pg_catalog.count(DISTINCT e.user_id)::integer
       FROM public.exam_program_entitlements AS e
       WHERE e.subscription_expires_at IS NOT NULL
         AND e.subscription_expires_at <= pg_catalog.now()
         AND (e.trial_expires_at IS NULL OR e.trial_expires_at <= pg_catalog.now())
         AND NOT EXISTS (
           SELECT 1
           FROM public.exam_program_entitlements AS current_access
           WHERE current_access.user_id = e.user_id
             AND (
               current_access.subscription_expires_at > pg_catalog.now()
               OR current_access.trial_expires_at > pg_catalog.now()
             )
         )) AS expired_users
  )
  SELECT pg_catalog.jsonb_build_object(
    'total_users', (SELECT pg_catalog.count(*)::integer FROM public.profiles),
    'activated_users', (SELECT activated_users FROM global_activation),
    'trial_users', (SELECT trial_users FROM global_activation),
    'expired_users', (SELECT expired_users FROM global_activation),
    'inactive_users', pg_catalog.greatest(
      0,
      (SELECT pg_catalog.count(*)::integer FROM public.profiles)
        - (SELECT activated_users FROM global_activation)
        - (SELECT trial_users FROM global_activation)
        - (SELECT expired_users FROM global_activation)
    ),
    'total_codes', (SELECT pg_catalog.count(*)::integer FROM public.activation_codes),
    'used_codes', (SELECT pg_catalog.count(*)::integer FROM public.activation_codes WHERE is_used),
    'available_codes', (SELECT pg_catalog.count(*)::integer FROM public.activation_codes WHERE NOT is_used),
    'conversion_rate', CASE
      WHEN (SELECT pg_catalog.count(*) FROM public.activation_codes) > 0
      THEN pg_catalog.round(
        ((SELECT pg_catalog.count(*) FROM public.activation_codes WHERE is_used)::numeric
          / (SELECT pg_catalog.count(*) FROM public.activation_codes)::numeric) * 100,
        1
      )
      ELSE 0
    END,
    'recent_signups', COALESCE(
      (SELECT pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'date', signup_date,
          'count', total_count,
          'jupeb_count', jupeb_count,
          'jamb_count', jamb_count
        ) ORDER BY signup_date
      ) FROM daily_signups),
      '[]'::jsonb
    ),
    'plan_distribution', COALESCE(
      (SELECT pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'program_id', program_id,
          'name', name,
          'value', value
        ) ORDER BY program_id, name
      ) FROM plan_distribution),
      '[]'::jsonb
    ),
    'programs', COALESCE(
      (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(program_rows) ORDER BY program_id)
       FROM programme_rows AS program_rows),
      '[]'::jsonb
    )
  )
  INTO v_result;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_multi_program_admin_dashboard_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_multi_program_admin_dashboard_stats() TO authenticated;

COMMENT ON FUNCTION public.get_multi_program_admin_dashboard_stats() IS
  'Admin-only, programme-aware JUPEB and JAMB aggregates for the Rutex Master universal admin dashboard.';
