-- JAMB RAG + practice support.
--
-- 1. Extend textbook retrieval so the JAMB tutor can retrieve only JAMB-tagged
--    syllabus chunks while still supporting arbitrary subject filters.
-- 2. Provide one aggregate query that counts reviewed, gradable JAMB questions
--    per subject, so quick-practice availability does not fan out per subject.

CREATE OR REPLACE FUNCTION public.match_textbook_chunks(
  query_embedding vector,
  match_threshold double precision,
  match_count integer,
  filter_subject text DEFAULT NULL::text,
  filter_subject_prefix text DEFAULT NULL::text
)
RETURNS TABLE(id uuid, textbook_id uuid, textbook_title text, content text, similarity double precision)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  RETURN QUERY
  SELECT
    tc.id,
    tc.textbook_id,
    t.title,
    tc.content,
    1 - (tc.embedding OPERATOR(extensions.<=>) query_embedding) AS similarity
  FROM public.textbook_chunks AS tc
  JOIN public.textbooks AS t ON t.id = tc.textbook_id
  WHERE tc.embedding IS NOT NULL
    AND (filter_subject IS NULL OR t.subject = filter_subject)
    AND (filter_subject_prefix IS NULL OR t.subject LIKE filter_subject_prefix || '%')
    AND 1 - (tc.embedding OPERATOR(extensions.<=>) query_embedding) > match_threshold
  ORDER BY tc.embedding OPERATOR(extensions.<=>) query_embedding
  LIMIT LEAST(GREATEST(match_count, 1), 20);
END;
$function$;

-- The old four-argument signature would be ambiguous with the extended
-- defaults above, so remove it explicitly.
DROP FUNCTION IF EXISTS public.match_textbook_chunks(vector, double precision, integer, text);

CREATE OR REPLACE FUNCTION public.jamb_gradable_question_counts()
RETURNS TABLE(subject text, gradable_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT
    question.subject,
    count(DISTINCT question.id)::bigint AS gradable_count
  FROM public.study_questions AS question
  JOIN public.study_question_answer_keys AS answer_key
    ON answer_key.question_id = question.id
   AND answer_key.review_status = 'approved'
  WHERE question.exam_program_id = 'jamb'
    AND question.review_status = 'published'
    AND question.hidden IS NOT TRUE
    AND question.category = 'objective'
    AND upper(answer_key.correct_answer) ~ '^[A-E]$'
    AND question.options @> jsonb_build_array(
      jsonb_build_object('label', upper(answer_key.correct_answer))
    )
  GROUP BY question.subject;
$function$;

GRANT EXECUTE ON FUNCTION public.jamb_gradable_question_counts() TO authenticated, service_role, anon;
