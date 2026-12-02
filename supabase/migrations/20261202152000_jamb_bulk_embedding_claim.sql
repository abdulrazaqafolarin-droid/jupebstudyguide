-- Allow the internal JAMB backfill worker to claim larger embedding pages.
-- The interactive question-rag-index still passes a batch size of 10, so its
-- behaviour is unchanged; the ceiling only grows for the service-role worker.

CREATE OR REPLACE FUNCTION public.claim_study_question_embedding_jobs(p_limit integer DEFAULT 5)
RETURNS TABLE(question_id text, requested_at timestamp with time zone, attempts integer)
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  WITH candidates AS (
    SELECT j.question_id
    FROM public.study_question_embedding_jobs AS j
    JOIN public.study_questions AS q ON q.id = j.question_id
    WHERE q.hidden IS NOT TRUE
      AND j.next_attempt_at <= now()
      AND (j.locked_at IS NULL OR j.locked_at < now() - interval '10 minutes')
    ORDER BY j.requested_at, j.question_id
    FOR UPDATE OF j SKIP LOCKED
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 5), 1), 200)
  )
  UPDATE public.study_question_embedding_jobs AS j
  SET locked_at = now(),
      attempts = j.attempts + 1
  FROM candidates AS c
  WHERE j.question_id = c.question_id
  RETURNING j.question_id, j.requested_at, j.attempts;
$function$;
