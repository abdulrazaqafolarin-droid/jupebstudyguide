-- Allow the invite flow to emit its own group lifecycle event without
-- relaxing the admins-only message policy for ordinary member messages.
CREATE OR REPLACE FUNCTION public.check_message_permission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_policy TEXT;
BEGIN
  IF (auth.jwt() ->> 'role') = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NEW.message_type = 'group_member_added'
     AND current_setting('app.group_invite_insert', true) = '1' THEN
    RETURN NEW;
  END IF;

  IF NEW.message_type = 'system'
     AND current_setting('app.system_insert', true) = '1' THEN
    RETURN NEW;
  END IF;

  SELECT messages_policy
    INTO v_policy
    FROM public.conversations
    WHERE id = NEW.conversation_id;

  IF v_policy = 'admins' AND NOT EXISTS (
    SELECT 1
      FROM public.conversation_participants
      WHERE conversation_id = NEW.conversation_id
        AND user_id = auth.uid()
        AND is_admin = true
  ) THEN
    RAISE EXCEPTION 'Only admins can send messages in this group';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.join_group_by_invite(p_token TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_conversation_id UUID;
  v_display_name TEXT;
  v_inserted_count INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in before joining this group';
  END IF;

  IF p_token IS NULL OR length(trim(p_token)) <> 64
     OR trim(p_token) !~ '^[a-fA-F0-9]{64}$' THEN
    RAISE EXCEPTION 'This group invite link is invalid or expired';
  END IF;

  SELECT gi.conversation_id
    INTO v_conversation_id
    FROM private.group_invites gi
    JOIN public.conversations c ON c.id = gi.conversation_id
    WHERE gi.token = lower(trim(p_token))
      AND gi.revoked_at IS NULL
      AND (gi.expires_at IS NULL OR gi.expires_at > now())
      AND c.group_name IS NOT NULL
    LIMIT 1;

  IF v_conversation_id IS NULL THEN
    RAISE EXCEPTION 'This group invite link is invalid or expired';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.conversation_participants cp
      WHERE cp.conversation_id = v_conversation_id
        AND cp.user_id = v_user_id
  ) THEN
    RETURN v_conversation_id;
  END IF;

  INSERT INTO public.conversation_participants (
    conversation_id,
    user_id,
    last_read_at
  )
  VALUES (v_conversation_id, v_user_id, now())
  ON CONFLICT (conversation_id, user_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted_count = ROW_COUNT;

  IF v_inserted_count > 0 THEN
    SELECT COALESCE(NULLIF(trim(p.display_name), ''), 'A member')
      INTO v_display_name
      FROM public.profiles p
      WHERE p.user_id = v_user_id;

    PERFORM set_config('app.group_invite_insert', '1', true);
    INSERT INTO public.messages (
      conversation_id,
      sender_id,
      content,
      message_type
    )
    VALUES (
      v_conversation_id,
      v_user_id,
      COALESCE(v_display_name, 'A member') || ' joined using the group invite link',
      'group_member_added'
    );
    PERFORM set_config('app.group_invite_insert', '', true);
  END IF;

  RETURN v_conversation_id;
END;
$$;

REVOKE ALL ON FUNCTION private.join_group_by_invite(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.join_group_by_invite(TEXT) TO authenticated;
