-- ============================================================
-- Shared CBT / Quick Quiz practices
-- ============================================================
-- A learner can snapshot a completed objective quiz (JUPEB Quick Quiz or
-- JAMB CBT practice) and share it as a timed, server-graded CBT. The snapshot
-- contains the answer key, so the tables are service-role only and are
-- accessed exclusively through the shared-quizzes Edge Function. Attempts are
-- graded server-side and the sharer can see every attendee's score.

CREATE TABLE IF NOT EXISTS public.shared_quizzes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  exam_program_id text NOT NULL REFERENCES public.exam_programs(id),
  subject text NOT NULL,
  subject_label text NOT NULL,
  title text NOT NULL,
  duration_minutes integer,
  question_count integer NOT NULL,
  snapshot jsonb NOT NULL,
  share_token text NOT NULL UNIQUE DEFAULT (
    replace(gen_random_uuid()::text, '-', '') ||
    replace(gen_random_uuid()::text, '-', '')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shared_quizzes_snapshot_object
    CHECK (jsonb_typeof(snapshot) = 'object'),
  CONSTRAINT shared_quizzes_title_length
    CHECK (char_length(title) BETWEEN 1 AND 160),
  CONSTRAINT shared_quizzes_subject_not_blank
    CHECK (char_length(btrim(subject)) BETWEEN 1 AND 80),
  CONSTRAINT shared_quizzes_subject_label_not_blank
    CHECK (char_length(btrim(subject_label)) BETWEEN 1 AND 80),
  CONSTRAINT shared_quizzes_question_count_range
    CHECK (question_count BETWEEN 1 AND 200),
  CONSTRAINT shared_quizzes_duration_range
    CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 1 AND 240)
);

CREATE INDEX IF NOT EXISTS shared_quizzes_owner_created_idx
  ON public.shared_quizzes (owner_id, created_at DESC);

ALTER TABLE public.shared_quizzes ENABLE ROW LEVEL SECURITY;

-- No direct client access: every read/write goes through the Edge Function so
-- answer keys and other learners' scores can never be queried directly.
REVOKE ALL ON TABLE public.shared_quizzes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.shared_quizzes TO service_role;

CREATE TABLE IF NOT EXISTS public.shared_quiz_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id uuid NOT NULL REFERENCES public.shared_quizzes(id) ON DELETE CASCADE,
  attendee_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'submitted', 'expired')),
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  submitted_at timestamptz,
  answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shared_quiz_attempts_answers_object
    CHECK (jsonb_typeof(answers) = 'object'),
  CONSTRAINT shared_quiz_attempts_result_object
    CHECK (result IS NULL OR jsonb_typeof(result) = 'object'),
  CONSTRAINT shared_quiz_attempts_one_per_attendee
    UNIQUE (quiz_id, attendee_id)
);

CREATE INDEX IF NOT EXISTS shared_quiz_attempts_quiz_status_idx
  ON public.shared_quiz_attempts (quiz_id, status, submitted_at DESC);

CREATE INDEX IF NOT EXISTS shared_quiz_attempts_attendee_idx
  ON public.shared_quiz_attempts (attendee_id, created_at DESC);

ALTER TABLE public.shared_quiz_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shared_quiz_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.shared_quiz_attempts TO service_role;

-- Attach a shared quiz to a chat message.
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS shared_quiz_id uuid
    REFERENCES public.shared_quizzes(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS messages_shared_quiz_idx
  ON public.messages (shared_quiz_id)
  WHERE shared_quiz_id IS NOT NULL;

ALTER TABLE public.messages
  DROP CONSTRAINT IF EXISTS messages_message_type_check;

ALTER TABLE public.messages
  ADD CONSTRAINT messages_message_type_check
  CHECK (message_type IN (
    'text', 'image', 'video', 'audio', 'file', 'location',
    'contact', 'system', 'forwarded', 'vn',
    'group_created', 'group_member_added', 'group_member_removed',
    'group_member_left', 'group_name_changed', 'group_photo_changed',
    'group_admin_promoted', 'group_admin_demoted',
    'shared_activity', 'shared_quiz'
  ));
