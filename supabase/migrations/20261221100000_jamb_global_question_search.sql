-- Cross-subject JAMB question search in one protected request.
--
-- The past-questions page used to fan out one search_jamb_past_questions RPC
-- per subject for global search (25 parallel requests per debounced query).
-- One request keeps mobile connections light and lets PostgreSQL use the
-- existing trigram index on COALESCE(question, '') once for the whole bank.

CREATE OR REPLACE FUNCTION public.search_jamb_past_questions_global(
  p_search text,
  p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 60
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
  v_limit integer := least(greatest(coalesce(p_limit, 60), 1), 100);
  v_count bigint;
  v_questions jsonb;
BEGIN
  PERFORM public.assert_jamb_study_access();

  IF v_search IS NULL THEN
    RAISE EXCEPTION 'A search term is required.'
      USING ERRCODE = '22023';
  END IF;

  IF length(v_search) > 200 THEN
    v_search := left(v_search, 200);
  END IF;

  -- Preserve literal search semantics for %, _ and backslash.
  v_escaped_search := replace(
    replace(
      replace(v_search, E'\\', E'\\\\'),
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
    AND coalesce(q.question, '') ILIKE '%' || v_escaped_search || '%' ESCAPE E'\\';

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
      AND coalesce(q.question, '') ILIKE '%' || v_escaped_search || '%' ESCAPE E'\\'
    ORDER BY
      q.year DESC,
      q.subject ASC,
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

REVOKE ALL ON FUNCTION public.search_jamb_past_questions_global(text, integer, integer) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.search_jamb_past_questions_global(text, integer, integer) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
