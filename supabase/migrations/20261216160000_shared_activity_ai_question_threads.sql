-- Keep a viewer's AI continuation isolated per shared question as well as per
-- viewer, so navigating to another question never mixes the two explanations.
ALTER TABLE public.shared_activity_ai_messages
  ADD COLUMN IF NOT EXISTS question_id text NOT NULL DEFAULT '';

DROP INDEX IF EXISTS public.shared_activity_ai_messages_thread_idx;
CREATE INDEX IF NOT EXISTS shared_activity_ai_messages_thread_idx
  ON public.shared_activity_ai_messages
    (shared_activity_id, viewer_id, question_id, created_at);
