-- Security audit hardening (2026-12-19)
--
-- Live-catalog findings verified against production on 2026-12-19:
--   * A legacy 4-arg overload of match_study_questions(vector, float8, int, text)
--     was still present, SECURITY DEFINER with PUBLIC/anon/authenticated EXECUTE.
--     It returned question text, options, correct_answer and explanation for all
--     published questions while ignoring exam_program_entitlements, bypassing the
--     JUPEB/JAMB paywall and answer-key protection.
--   * study_question_embeddings_select_all (USING true for public) was back.
--   * upload_chat_files let any role (including anon) insert into storage.objects
--     for the chat-files bucket.
--   * insert_group_system_message inserted into any conversation without checking
--     membership (SECURITY DEFINER bypasses messages RLS), letting any signed-in
--     user place system-styled messages in groups they do not belong to.
--   * get_config(text) leaked the admin email through a public RPC.
--   * get_unread_counts(uuid) trusted a caller-supplied user id.
--   * Legacy consume_activation_code(text, uuid) overload skipped the active-session
--     and programme-scope checks of the current 3-arg version.
--   * Internal/trigger helper functions (auto_weekly_champion, etc.) were executable
--     by anon/authenticated.
--   * anon could execute several social/privacy helper RPCs that the client only
--     calls while signed in.

-- 1. Remove the legacy answer-key/content retrieval overload.
DROP FUNCTION IF EXISTS public.match_study_questions(extensions.vector, double precision, integer, text);

-- 2. Question embeddings are service-role only; drop the stale public read policy.
DROP POLICY IF EXISTS study_question_embeddings_select_all ON public.study_question_embeddings;

-- 3. Anonymous/public uploads to chat-files are covered by the folder-scoped policy.
DROP POLICY IF EXISTS upload_chat_files ON storage.objects;

-- 4. Admin-only AI tables: evaluate admin state with the hardened definer helper
--    instead of exposing get_config() to every signed-in client.
DROP POLICY IF EXISTS admin_only_select_ai_api_keys ON public.ai_api_keys;
CREATE POLICY admin_only_select_ai_api_keys ON public.ai_api_keys
  FOR SELECT TO authenticated USING (public.is_established_admin());

DROP POLICY IF EXISTS admin_only_insert_ai_api_keys ON public.ai_api_keys;
CREATE POLICY admin_only_insert_ai_api_keys ON public.ai_api_keys
  FOR INSERT TO authenticated WITH CHECK (public.is_established_admin());

DROP POLICY IF EXISTS admin_only_update_ai_api_keys ON public.ai_api_keys;
CREATE POLICY admin_only_update_ai_api_keys ON public.ai_api_keys
  FOR UPDATE TO authenticated
  USING (public.is_established_admin())
  WITH CHECK (public.is_established_admin());

DROP POLICY IF EXISTS admin_only_delete_ai_api_keys ON public.ai_api_keys;
CREATE POLICY admin_only_delete_ai_api_keys ON public.ai_api_keys
  FOR DELETE TO authenticated USING (public.is_established_admin());

DROP POLICY IF EXISTS admin_only_select_ai_usage_log ON public.ai_usage_log;
CREATE POLICY admin_only_select_ai_usage_log ON public.ai_usage_log
  FOR SELECT TO authenticated USING (public.is_established_admin());

DROP POLICY IF EXISTS admin_only_insert_ai_usage_log ON public.ai_usage_log;
CREATE POLICY admin_only_insert_ai_usage_log ON public.ai_usage_log
  FOR INSERT TO authenticated WITH CHECK (public.is_established_admin());

DROP POLICY IF EXISTS admin_only_update_ai_usage_log ON public.ai_usage_log;
CREATE POLICY admin_only_update_ai_usage_log ON public.ai_usage_log
  FOR UPDATE TO authenticated
  USING (public.is_established_admin())
  WITH CHECK (public.is_established_admin());

DROP POLICY IF EXISTS admin_only_delete_ai_usage_log ON public.ai_usage_log;
CREATE POLICY admin_only_delete_ai_usage_log ON public.ai_usage_log
  FOR DELETE TO authenticated USING (public.is_established_admin());

-- 5. get_config is server-only now that no RLS policy references it.
REVOKE ALL ON FUNCTION public.get_config(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_config(text) TO service_role;

-- 6. Unread counts: callers can only read their own counts (service_role keeps
--    the ability to look up an explicit user id).
CREATE OR REPLACE FUNCTION public.get_unread_counts(p_user_id uuid)
RETURNS TABLE(conversation_id uuid, count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  WITH effective AS (
    SELECT CASE
      WHEN (auth.jwt() ->> 'role') = 'service_role' THEN p_user_id
      ELSE auth.uid()
    END AS uid
  ),
  me AS (SELECT uid FROM effective WHERE uid IS NOT NULL)
  SELECT m.conversation_id, COUNT(*)::bigint
  FROM public.messages AS m
  JOIN public.conversation_participants AS cp
    ON cp.conversation_id = m.conversation_id
   AND cp.user_id = (SELECT uid FROM me)
  WHERE m.sender_id <> (SELECT uid FROM me)
    AND m.created_at > cp.last_read_at
    AND (m.is_deleted IS NULL OR m.is_deleted = false)
    AND m.message_type <> 'system'
  GROUP BY m.conversation_id;
$function$;

REVOKE ALL ON FUNCTION public.get_unread_counts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unread_counts(uuid) TO authenticated, service_role;

-- 7. Remove the legacy activation-code overload that skipped the active-session
--    and programme-scope checks. The client only calls the 3-argument version.
DROP FUNCTION IF EXISTS public.consume_activation_code(text, uuid);

-- 8. Group system messages: require membership and whitelist event types/content.
CREATE OR REPLACE FUNCTION public.insert_group_system_message(
  p_conversation_id uuid,
  p_message_type text,
  p_content text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.conversation_participants AS cp
    WHERE cp.conversation_id = p_conversation_id
      AND cp.user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'Not a participant in this conversation';
  END IF;

  IF p_message_type IS NULL OR p_message_type NOT IN (
    'system',
    'group_created',
    'group_name_changed',
    'group_photo_changed',
    'group_admin_promoted',
    'group_admin_demoted',
    'group_member_added',
    'group_member_removed',
    'group_member_left'
  ) THEN
    RAISE EXCEPTION 'Unsupported group system message type';
  END IF;

  IF p_content IS NULL OR length(btrim(p_content)) = 0 OR length(p_content) > 500 THEN
    RAISE EXCEPTION 'Invalid group system message content';
  END IF;

  PERFORM set_config('app.system_insert', '1', true);
  INSERT INTO public.messages (conversation_id, sender_id, message_type, content)
  VALUES (p_conversation_id, v_uid, p_message_type, p_content);
END;
$function$;

REVOKE ALL ON FUNCTION public.insert_group_system_message(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.insert_group_system_message(uuid, text, text) TO authenticated, service_role;

-- 9. Internal scheduled / trigger helpers must not be callable as RPCs.
REVOKE ALL ON FUNCTION public.auto_weekly_champion() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_weekly_champion() TO service_role;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.force_message_sender_id() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_updated_at_study_sessions() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.maintain_unread_counts() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_message_delivery_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_syllabus_progress_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.touch_shared_quiz_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.touch_direct_conversation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_admin_leave() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.dispatch_push_notification() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.dispatch_shared_quiz_push() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_message_permission() FROM PUBLIC, anon, authenticated;

-- 10. Signed-in-only social/privacy RPCs: drop anonymous EXECUTE (clients only call
--     these after authentication; RLS policy helpers keep authenticated EXECUTE).
REVOKE ALL ON FUNCTION public.block_user(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_add_to_group(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_message_user(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_view_last_seen(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_view_online_status(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_view_profile(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_view_profile_photo(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_view_read_receipts(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_my_account() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.find_or_create_dm(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_blocked_users() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_last_seen(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_muted_conversations() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_mutual_friends(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_relationship_status(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.handle_friend_request(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_blocked(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_conversation_participant(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_muted(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_conversation_read(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.report_user(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.send_friend_request(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.toggle_message_reaction(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.toggle_mute_conversation(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.unblock_user(uuid) FROM PUBLIC, anon;

-- Keep the RLS policy helpers that were only reachable through PUBLIC grants
-- usable by authenticated sessions (some policies evaluate them as the invoker).
GRANT EXECUTE ON FUNCTION public.can_add_to_group(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_message_user(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_view_last_seen(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_view_online_status(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_view_profile(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_view_profile_photo(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_view_read_receipts(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_blocked_users() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_last_seen(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_muted_conversations() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_mutual_friends(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_relationship_status(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_blocked(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_conversation_participant(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_muted(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.block_user(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_my_account() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.find_or_create_dm(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.handle_friend_request(uuid, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mark_conversation_read(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.report_user(uuid, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.send_friend_request(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.toggle_message_reaction(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.toggle_mute_conversation(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.unblock_user(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
