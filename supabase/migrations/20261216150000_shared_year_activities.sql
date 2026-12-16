-- ============================================================
-- Shared past-question year activities
-- ============================================================
-- A learner can snapshot a year of solved past questions (answers,
-- correctness, explanations and their AI-tutor conversation) and send the
-- snapshot to friends/groups or share a public link. Snapshots are immutable.
-- Each viewer keeps a private continuation thread with the AI tutor.

CREATE TABLE IF NOT EXISTS public.shared_year_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  exam_program_id text NOT NULL REFERENCES public.exam_programs(id),
  subject text NOT NULL,
  year integer,
  category text,
  title text NOT NULL,
  snapshot jsonb NOT NULL,
  share_token text NOT NULL UNIQUE DEFAULT (
    replace(gen_random_uuid()::text, '-', '') ||
    replace(gen_random_uuid()::text, '-', '')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shared_year_activities_snapshot_object
    CHECK (jsonb_typeof(snapshot) = 'object'),
  CONSTRAINT shared_year_activities_title_length
    CHECK (char_length(title) BETWEEN 1 AND 160)
);

CREATE INDEX IF NOT EXISTS shared_year_activities_owner_created_idx
  ON public.shared_year_activities (owner_id, created_at DESC);

ALTER TABLE public.shared_year_activities ENABLE ROW LEVEL SECURITY;

-- Attach a snapshot to a chat message. This must exist before the RLS helper
-- below is compiled, because SQL functions resolve referenced columns at
-- CREATE time.
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS shared_activity_id uuid
    REFERENCES public.shared_year_activities(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS messages_shared_activity_idx
  ON public.messages (shared_activity_id)
  WHERE shared_activity_id IS NOT NULL;

-- Recipients can read a snapshot only when it arrived in a conversation they
-- belong to. The owner always sees their own snapshots.
CREATE OR REPLACE FUNCTION public.can_view_shared_activity(p_activity_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    EXISTS (
      SELECT 1
      FROM public.shared_year_activities AS activity
      WHERE activity.id = p_activity_id
        AND activity.owner_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1
      FROM public.messages AS message
      JOIN public.conversation_participants AS participant
        ON participant.conversation_id = message.conversation_id
      WHERE message.shared_activity_id = p_activity_id
        AND participant.user_id = auth.uid()
    );
$function$;

REVOKE ALL ON FUNCTION public.can_view_shared_activity(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_shared_activity(uuid) TO authenticated;

DROP POLICY IF EXISTS "Owners create shared activities" ON public.shared_year_activities;
CREATE POLICY "Owners create shared activities"
  ON public.shared_year_activities
  FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "Owners and recipients read shared activities" ON public.shared_year_activities;
CREATE POLICY "Owners and recipients read shared activities"
  ON public.shared_year_activities
  FOR SELECT
  TO authenticated
  USING (
    owner_id = auth.uid()
    OR public.can_view_shared_activity(id)
  );

DROP POLICY IF EXISTS "Owners delete shared activities" ON public.shared_year_activities;
CREATE POLICY "Owners delete shared activities"
  ON public.shared_year_activities
  FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- Public link resolver. Anyone holding the unguessable token can read the
-- snapshot, which is exactly what a WhatsApp/browser recipient needs.
CREATE OR REPLACE FUNCTION public.get_shared_year_activity_by_token(p_token text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT to_jsonb(activity)
  FROM public.shared_year_activities AS activity
  WHERE activity.share_token = lower(btrim(coalesce(p_token, '')))
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.get_shared_year_activity_by_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shared_year_activity_by_token(text)
  TO anon, authenticated;

-- Private AI continuation messages. A viewer can only read/write their own
-- thread; the sharer and other recipients never see it.
CREATE TABLE IF NOT EXISTS public.shared_activity_ai_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shared_activity_id uuid NOT NULL
    REFERENCES public.shared_year_activities(id) ON DELETE CASCADE,
  viewer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shared_activity_ai_messages_thread_idx
  ON public.shared_activity_ai_messages (shared_activity_id, viewer_id, created_at);

ALTER TABLE public.shared_activity_ai_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Viewers read their own shared activity chat" ON public.shared_activity_ai_messages;
CREATE POLICY "Viewers read their own shared activity chat"
  ON public.shared_activity_ai_messages
  FOR SELECT
  TO authenticated
  USING (viewer_id = auth.uid());

DROP POLICY IF EXISTS "Viewers write their own shared activity chat" ON public.shared_activity_ai_messages;
CREATE POLICY "Viewers write their own shared activity chat"
  ON public.shared_activity_ai_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (viewer_id = auth.uid());

DROP POLICY IF EXISTS "Viewers delete their own shared activity chat" ON public.shared_activity_ai_messages;
CREATE POLICY "Viewers delete their own shared activity chat"
  ON public.shared_activity_ai_messages
  FOR DELETE
  TO authenticated
  USING (viewer_id = auth.uid());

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
    'shared_activity'
  ));
