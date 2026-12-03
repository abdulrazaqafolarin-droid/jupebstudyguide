-- Aggregate JAMB bank summaries in the database.
--
-- The learner client used to fetch raw rows with a 5,000-row limit and count
-- them in JavaScript. PostgREST caps a single response at 1,000 rows, so the
-- year picker silently saw only the newest 1,000 questions. English reported
-- 4,914 questions in total but only 1,000 across the visible years.
--
-- These functions are SECURITY INVOKER on purpose: the existing RLS policy on
-- study_questions still decides which rows the caller may count.

CREATE OR REPLACE FUNCTION public.get_jamb_subject_summaries()
RETURNS TABLE (
  subject TEXT,
  question_count BIGINT,
  years INTEGER[]
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    q.subject,
    count(*)::BIGINT AS question_count,
    array_agg(DISTINCT q.year ORDER BY q.year DESC)::INTEGER[] AS years
  FROM public.study_questions AS q
  WHERE q.exam_program_id = 'jamb'
    AND q.review_status = 'published'
    AND q.hidden IS FALSE
    AND q.category = 'objective'
  GROUP BY q.subject
  ORDER BY q.subject;
$$;

CREATE OR REPLACE FUNCTION public.get_jamb_question_year_summaries(p_subject TEXT)
RETURNS TABLE (
  year INTEGER,
  question_count BIGINT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    q.year,
    count(*)::BIGINT AS question_count
  FROM public.study_questions AS q
  WHERE q.exam_program_id = 'jamb'
    AND q.review_status = 'published'
    AND q.hidden IS FALSE
    AND q.category = 'objective'
    AND q.subject = p_subject
  GROUP BY q.year
  ORDER BY q.year DESC;
$$;

REVOKE ALL ON FUNCTION public.get_jamb_subject_summaries() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_jamb_question_year_summaries(TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_jamb_subject_summaries() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_jamb_question_year_summaries(TEXT) TO authenticated, service_role;
