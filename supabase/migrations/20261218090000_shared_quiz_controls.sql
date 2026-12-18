-- ============================================================
-- Shared CBT controls, notifications and management metadata
-- ============================================================
-- Adds owner controls (close/reopen submissions, archive/restore, rotate
-- link), an idempotency marker for owner push notifications, and a trigger
-- that notifies the sharer whenever an attendee's attempt finalises.

ALTER TABLE public.shared_quizzes
  ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.shared_quiz_attempts
  ADD COLUMN IF NOT EXISTS owner_notified_at timestamptz;

-- Keep updated_at fresh on every quiz update.
CREATE OR REPLACE FUNCTION public.touch_shared_quiz_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS touch_shared_quiz_updated_at ON public.shared_quizzes;
CREATE TRIGGER touch_shared_quiz_updated_at
BEFORE UPDATE ON public.shared_quizzes
FOR EACH ROW EXECUTE FUNCTION public.touch_shared_quiz_updated_at();

-- Notify the owner exactly when an attempt moves out of in_progress.
-- pg_net posts asynchronously so submit/results latency is unaffected; the
-- push function claims owner_notified_at atomically so a retried trigger or
-- public replay can never send duplicate notifications.
CREATE OR REPLACE FUNCTION public.dispatch_shared_quiz_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'in_progress'
     AND NEW.status IN ('submitted', 'expired') THEN
    PERFORM net.http_post(
      url := 'https://gzyczowqqywesqhqqpdi.supabase.co/functions/v1/push-shared-quiz',
      body := jsonb_build_object('attempt_id', NEW.id),
      params := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json'),
      timeout_milliseconds := 8000
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS dispatch_shared_quiz_push ON public.shared_quiz_attempts;
CREATE TRIGGER dispatch_shared_quiz_push
AFTER UPDATE OF status ON public.shared_quiz_attempts
FOR EACH ROW EXECUTE FUNCTION public.dispatch_shared_quiz_push();

GRANT USAGE ON SCHEMA net TO postgres;
GRANT EXECUTE ON FUNCTION net.http_post(text, jsonb, jsonb, jsonb, integer) TO postgres;

CREATE INDEX IF NOT EXISTS shared_quizzes_owner_updated_idx
  ON public.shared_quizzes (owner_id, updated_at DESC);
