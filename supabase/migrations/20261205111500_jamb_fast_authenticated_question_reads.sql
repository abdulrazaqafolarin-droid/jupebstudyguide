-- JAMB past-question RPCs.
--
-- The existing SECURITY INVOKER summary RPCs evaluate study_questions RLS for
-- every row. The session helper was called repeatedly across the whole JAMB
-- bank and caused PostgREST statement timeouts. These narrowly-scoped
-- SECURITY DEFINER read functions perform the session/entitlement check once,
-- then return only published JAMB question data (never answer keys).

CREATE OR REPLACE FUNCTION public.assert_jamb_study_access()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL OR NOT public.current_auth_session_is_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required to read JAMB questions.'
      USING ERRCODE = '42501';
  END IF;

  IF public.is_established_admin() THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.exam_program_entitlements AS e
    WHERE e.user_id = v_user_id
      AND e.exam_program_id = 'jamb'
      AND (
        e.trial_expires_at > statement_timestamp()
        OR e.subscription_expires_at > statement_timestamp()
      )
  ) THEN
    RAISE EXCEPTION 'An active JAMB trial or subscription is required.'
      USING ERRCODE = '42501';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.assert_jamb_study_access() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_jamb_subject_summaries()
RETURNS TABLE(subject text, question_count bigint, years integer[])
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  PERFORM public.assert_jamb_study_access();

  RETURN QUERY
  SELECT
    q.subject,
    count(*)::bigint AS question_count,
    array_agg(DISTINCT q.year ORDER BY q.year)::integer[] AS years
  FROM public.study_questions AS q
  WHERE q.exam_program_id = 'jamb'
    AND q.review_status = 'published'
    AND q.hidden IS FALSE
    AND q.category = 'objective'
  GROUP BY q.subject
  ORDER BY q.subject;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_jamb_question_year_summaries(p_subject text)
RETURNS TABLE(year integer, question_count bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  PERFORM public.assert_jamb_study_access();

  IF p_subject IS NULL OR p_subject NOT IN (
    'mathematics', 'use_of_english', 'chemistry', 'physics', 'biology',
    'geography', 'literature_in_english', 'economics', 'commerce', 'accounts',
    'government', 'crk', 'agricultural_science', 'irk', 'history', 'fine_arts',
    'music', 'french', 'yoruba', 'igbo', 'arabic', 'home_economics', 'hausa',
    'computer_studies', 'physical_education'
  ) THEN
    RAISE EXCEPTION 'Unsupported JAMB subject.'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT q.year, count(*)::bigint AS question_count
  FROM public.study_questions AS q
  WHERE q.exam_program_id = 'jamb'
    AND q.review_status = 'published'
    AND q.hidden IS FALSE
    AND q.category = 'objective'
    AND q.subject = p_subject
  GROUP BY q.year
  ORDER BY q.year ASC;
END;
$function$;

-- Page only the selected subject/year and return a safe public projection.
-- The answer-key table and protected exam-practice endpoint are not queried.
CREATE OR REPLACE FUNCTION public.search_jamb_past_questions(
  p_subject text,
  p_year integer DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_search text := NULLIF(btrim(p_search), '');
  v_escaped_search text;
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 500);
  v_count bigint;
  v_questions jsonb;
BEGIN
  PERFORM public.assert_jamb_study_access();

  IF p_subject IS NULL OR p_subject NOT IN (
    'mathematics', 'use_of_english', 'chemistry', 'physics', 'biology',
    'geography', 'literature_in_english', 'economics', 'commerce', 'accounts',
    'government', 'crk', 'agricultural_science', 'irk', 'history', 'fine_arts',
    'music', 'french', 'yoruba', 'igbo', 'arabic', 'home_economics', 'hausa',
    'computer_studies', 'physical_education'
  ) THEN
    RAISE EXCEPTION 'Unsupported JAMB subject.'
      USING ERRCODE = '22023';
  END IF;

  IF length(v_search) > 200 THEN
    v_search := left(v_search, 200);
  END IF;

  -- Preserve literal search semantics for %, _ and backslash.
  v_escaped_search := replace(
    replace(
      replace(coalesce(v_search, ''), E'\\', E'\\\\'),
      '%', E'\\%'
    ),
    '_', E'\\_'
  );

  SELECT count(*)::bigint
  INTO v_count
  FROM public.study_questions AS q
  WHERE q.exam_program_id = 'jamb'
    AND q.review_status = 'published'
    AND q.hidden IS FALSE
    AND q.category = 'objective'
    AND q.subject = p_subject
    AND (p_year IS NULL OR q.year = p_year)
    AND (
      v_search IS NULL
      OR coalesce(q.question, '') ILIKE '%' || v_escaped_search || '%' ESCAPE E'\\'
    );

  SELECT coalesce(jsonb_agg(to_jsonb(page_row)), '[]'::jsonb)
  INTO v_questions
  FROM (
    SELECT
      q.id,
      q.subject,
      q.year,
      q.category,
      q.question,
      q.options,
      q.course,
      q.sort_order,
      q.image_url,
      q.image_urls,
      q.image_position,
      q.source_ref,
      q.source_document,
      q.source_page,
      q.source_question_number
    FROM public.study_questions AS q
    WHERE q.exam_program_id = 'jamb'
      AND q.review_status = 'published'
      AND q.hidden IS FALSE
      AND q.category = 'objective'
      AND q.subject = p_subject
      AND (p_year IS NULL OR q.year = p_year)
      AND (
        v_search IS NULL
        OR coalesce(q.question, '') ILIKE '%' || v_escaped_search || '%' ESCAPE E'\\'
      )
    ORDER BY
      q.year ASC,
      CASE
        WHEN coalesce(q.sort_order, 0) > 0 THEN q.sort_order
        ELSE coalesce(nullif(substring(q.source_question_number FROM '[0-9]+'), '')::integer, 2147483647)
      END ASC,
      CASE WHEN coalesce(q.sort_order, 0) > 0 THEN 0 ELSE 1 END ASC,
      lower(coalesce(substring(q.source_question_number FROM '[0-9]+([a-z]+)'), '')) ASC,
      coalesce(q.sort_order, 0) ASC,
      q.id ASC
    OFFSET v_offset
    LIMIT v_limit
  ) AS page_row;

  RETURN jsonb_build_object(
    'count', v_count,
    'questions', coalesce(v_questions, '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_jamb_subject_summaries() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_jamb_question_year_summaries(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.search_jamb_past_questions(text, integer, text, integer, integer) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_jamb_subject_summaries() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_jamb_question_year_summaries(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.search_jamb_past_questions(text, integer, text, integer, integer) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
