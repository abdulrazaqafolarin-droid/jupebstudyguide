-- Security audit hardening, part 2 (2026-12-19)
--
-- Follow-ups verified in the live catalog after part 1:
--   * textbooks / textbook_chunks were world-readable (SELECT USING true for
--     anon + authenticated) and the 5-arg match_textbook_chunks overload kept
--     default PUBLIC EXECUTE. All reads happen through edge functions with the
--     service role, so the tables and RPC can be server-only.
--   * score_events leaked every user's activity via USING(true).
--   * get_weekly_leaderboard returned every ranked user with no bound and was
--     anonymously executable.
--   * get_or_create_direct_conversation trusted arbitrary participant pairs;
--     get_unread_count trusted a caller-supplied user id;
--     delete_expired_messages was callable by any signed-in user;
--     jamb_gradable_question_counts was anonymously executable.
--   * shared_year_activities / shared_activity_ai_messages skipped the active
--     session predicate (created after the Dec 5 session-policy migration).
--   * Public storage buckets had bucket-wide SELECT policies, letting any
--     signed-in user list every user's chat media/answer sheets.
--   * award_score allowed up to unlimited question rewards per day without
--     proof of an answer; daily caps bound the leaderboard exploit.
--   * Hot query paths lacked indexes and the JAMB ILIKE search had no trigram
--     index.

-- 1. Textbook corpus + retrieval RPC become service-role only.
REVOKE ALL ON TABLE public.textbooks FROM anon, authenticated;
REVOKE ALL ON TABLE public.textbook_chunks FROM anon, authenticated;
DROP POLICY IF EXISTS textbooks_select_all ON public.textbooks;
DROP POLICY IF EXISTS textbook_chunks_select_all ON public.textbook_chunks;

DO $mig$
DECLARE
  fn regprocedure;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'match_textbook_chunks'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END
$mig$;

-- 2. Score events: each user reads only their own rows during an active session.
DROP POLICY IF EXISTS "Score events viewable by authenticated" ON public.score_events;
CREATE POLICY "Score events viewable by authenticated" ON public.score_events
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND public.current_auth_session_is_active());

-- 3. Bounded leaderboard RPC (top N + always include the caller's row).
--    SECURITY DEFINER so it can aggregate across all score_events while the
--    table itself is own-rows-only; it exposes only the public leaderboard
--    columns and a bounded number of rows.
DROP FUNCTION IF EXISTS public.get_weekly_leaderboard(date);
CREATE OR REPLACE FUNCTION public.get_weekly_leaderboard(
  p_week_start date DEFAULT NULL::date,
  p_limit integer DEFAULT 200
)
RETURNS TABLE(
  user_id uuid,
  week_score bigint,
  event_count bigint,
  display_name text,
  avatar_url text,
  rank bigint,
  total_users bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  WITH bounds AS (
    SELECT COALESCE(p_week_start, public.current_week_start()::date) AS week_start
  ),
  scores AS (
    SELECT
      se.user_id,
      SUM(se.amount)::bigint AS week_score,
      COUNT(*)::bigint AS event_count
    FROM public.score_events AS se, bounds AS b
    WHERE se.created_at >= b.week_start::timestamptz
      AND se.created_at < (b.week_start + interval '7 days')::timestamptz
    GROUP BY se.user_id
  ),
  ranked AS (
    SELECT
      s.user_id,
      s.week_score,
      s.event_count,
      ROW_NUMBER() OVER (ORDER BY s.week_score DESC, s.user_id) AS rank,
      COUNT(*) OVER () AS total_users
    FROM scores AS s
  )
  SELECT
    r.user_id,
    r.week_score,
    r.event_count,
    p.display_name,
    p.avatar_url,
    r.rank,
    r.total_users
  FROM ranked AS r
  LEFT JOIN public.profiles AS p ON p.user_id = r.user_id
  WHERE r.rank <= GREATEST(1, LEAST(COALESCE(p_limit, 200), 500))
     OR r.user_id = auth.uid()
  ORDER BY r.week_score DESC, r.user_id;
$function$;

REVOKE ALL ON FUNCTION public.get_weekly_leaderboard(date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_weekly_leaderboard(date, integer) TO authenticated, service_role;

-- 4. Active-session enforcement on the shared-activity tables created after
--    the Dec 5 session-policy loop.
DROP POLICY IF EXISTS active_session_required_shared_year_activities ON public.shared_year_activities;
CREATE POLICY active_session_required_shared_year_activities ON public.shared_year_activities
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.current_auth_session_is_active())
  WITH CHECK (public.current_auth_session_is_active());

DROP POLICY IF EXISTS active_session_required_shared_activity_ai_messages ON public.shared_activity_ai_messages;
CREATE POLICY active_session_required_shared_activity_ai_messages ON public.shared_activity_ai_messages
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.current_auth_session_is_active())
  WITH CHECK (public.current_auth_session_is_active());

-- 5. Storage: replace bucket-wide listing policies with own-folder scoping
--    (public direct URLs continue to work because the buckets stay public),
--    give admins their own list policy for question images, and cap the
--    unbounded image buckets at 10 MB.
DROP POLICY IF EXISTS "Anyone can view answer images" ON storage.objects;
DROP POLICY IF EXISTS "Anyone can view chat files" ON storage.objects;
DROP POLICY IF EXISTS "Anyone can view chat images" ON storage.objects;
DROP POLICY IF EXISTS "Avatars are publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Question images are publicly readable" ON storage.objects;

DROP POLICY IF EXISTS "Users can list own chat media" ON storage.objects;
CREATE POLICY "Users can list own chat media" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id IN ('chat-files', 'chat-images', 'answer-images')
    AND (auth.uid())::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Users can list own avatars" ON storage.objects;
CREATE POLICY "Users can list own avatars" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (auth.uid())::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Admins can list question images" ON storage.objects;
CREATE POLICY "Admins can list question images" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'question-images'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid() AND p.is_admin IS TRUE
    )
  );

UPDATE storage.buckets
SET file_size_limit = 10485760
WHERE id IN ('avatars', 'chat-images', 'answer-images')
  AND (file_size_limit IS NULL OR file_size_limit > 10485760);

-- 6. Direct-conversation helper: caller must be one of the two participants.
CREATE OR REPLACE FUNCTION public.get_or_create_direct_conversation(p_user_a uuid, p_user_b uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_conv_id uuid;
  v_a uuid;
  v_b uuid;
  v_uid uuid := auth.uid();
BEGIN
  IF COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    IF v_uid IS NULL OR (v_uid IS DISTINCT FROM p_user_a AND v_uid IS DISTINCT FROM p_user_b) THEN
      RAISE EXCEPTION 'Not allowed to create a conversation for other users' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_user_a IS NULL OR p_user_b IS NULL OR p_user_a = p_user_b THEN
    RAISE EXCEPTION 'Invalid conversation participants' USING ERRCODE = '22023';
  END IF;

  v_a := LEAST(p_user_a, p_user_b);
  v_b := GREATEST(p_user_a, p_user_b);

  SELECT dc.id INTO v_conv_id
  FROM public.direct_conversations AS dc
  WHERE dc.participant_a = v_a AND dc.participant_b = v_b;

  IF v_conv_id IS NULL THEN
    INSERT INTO public.direct_conversations (participant_a, participant_b)
    VALUES (v_a, v_b)
    RETURNING id INTO v_conv_id;
  END IF;

  RETURN v_conv_id;
END;
$function$;

-- 7. Unread-count helper: non-service callers can only count their own unread.
CREATE OR REPLACE FUNCTION public.get_unread_count(p_conversation_id uuid, p_user_id uuid)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid;
BEGIN
  IF COALESCE(auth.jwt() ->> 'role', '') = 'service_role' THEN
    v_uid := p_user_id;
  ELSE
    v_uid := auth.uid();
  END IF;
  IF v_uid IS NULL THEN
    RETURN 0;
  END IF;
  RETURN (
    SELECT COUNT(*)::bigint
    FROM public.direct_messages AS dm
    WHERE dm.conversation_id = p_conversation_id
      AND dm.sender_id <> v_uid
      AND dm.state <> 'read'
      AND dm.is_deleted = false
  );
END;
$function$;

-- 8. Internal maintenance RPC and server-only JAMB counts.
REVOKE ALL ON FUNCTION public.delete_expired_messages() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_expired_messages() TO service_role;

REVOKE ALL ON FUNCTION public.jamb_gradable_question_counts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.jamb_gradable_question_counts() TO service_role;

-- 9. Definer view should honor the querying user's RLS.
ALTER VIEW public.current_leaderboard SET (security_invoker = true);

-- 10. Missing hot-path indexes.
CREATE INDEX IF NOT EXISTS idx_ai_chat_messages_user_id
  ON public.ai_chat_messages (user_id);
CREATE INDEX IF NOT EXISTS idx_messages_sender_id
  ON public.messages (sender_id);
CREATE INDEX IF NOT EXISTS idx_study_question_answer_keys_created_at
  ON public.study_question_answer_keys (created_at);
CREATE INDEX IF NOT EXISTS idx_study_questions_created_at
  ON public.study_questions (created_at);
CREATE INDEX IF NOT EXISTS idx_textbook_chunks_created_at
  ON public.textbook_chunks (created_at);
CREATE INDEX IF NOT EXISTS idx_score_events_user_reason_created
  ON public.score_events (user_id, reason, created_at DESC);

-- JAMB admin search uses ILIKE '%term%' over coalesce(question, '').
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE INDEX IF NOT EXISTS idx_study_questions_question_trgm
  ON public.study_questions
  USING gin ((COALESCE(question, '')::text) extensions.gin_trgm_ops);

-- 11. Messages RLS: evaluate the participant set once per statement instead of
--     a security-definer function call per candidate row.
DROP POLICY IF EXISTS "Users can view messages in their conversations" ON public.messages;
CREATE POLICY "Users can view messages in their conversations" ON public.messages
  FOR SELECT TO authenticated
  USING (
    conversation_id IN (
      SELECT cp.conversation_id
      FROM public.conversation_participants AS cp
      WHERE cp.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "Users can send messages to their conversations" ON public.messages;
CREATE POLICY "Users can send messages to their conversations" ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    conversation_id IN (
      SELECT cp.conversation_id
      FROM public.conversation_participants AS cp
      WHERE cp.user_id = (SELECT auth.uid())
    )
  );

-- 12. Bound standalone question-reward farming: no row can be inserted past
--     the daily cap even though award_score is callable by authenticated users.
CREATE OR REPLACE FUNCTION public.enforce_question_reward_daily_cap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_daily integer;
  v_cap integer;
BEGIN
  IF NEW.reason NOT IN ('correct_answer', 'answered_question') THEN
    RETURN NEW;
  END IF;

  v_cap := CASE NEW.reason
    WHEN 'correct_answer' THEN 300
    WHEN 'answered_question' THEN 600
  END;

  SELECT COUNT(*)::integer INTO v_daily
  FROM public.score_events AS se
  WHERE se.user_id = NEW.user_id
    AND se.reason = NEW.reason
    AND se.created_at >= now() - interval '24 hours';

  IF v_daily >= v_cap THEN
    RAISE EXCEPTION 'Daily question reward limit reached' USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS enforce_question_reward_daily_cap ON public.score_events;
CREATE TRIGGER enforce_question_reward_daily_cap
  BEFORE INSERT ON public.score_events
  FOR EACH ROW EXECUTE FUNCTION public.enforce_question_reward_daily_cap();

REVOKE ALL ON FUNCTION public.enforce_question_reward_daily_cap() FROM PUBLIC, anon, authenticated;

-- 13. New telemetry rows cannot carry oversized event names or payloads.
DO $size$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'client_telemetry_size_guard'
      AND conrelid = 'public.client_telemetry'::regclass
  ) THEN
    ALTER TABLE public.client_telemetry
      ADD CONSTRAINT client_telemetry_size_guard
      CHECK (length(event) <= 100 AND pg_column_size(payload) <= 16384) NOT VALID;
  END IF;
END
$size$;

NOTIFY pgrst, 'reload schema';
