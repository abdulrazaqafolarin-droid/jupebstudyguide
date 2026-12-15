-- Secure reusable group invitations.
-- The invite records and SECURITY DEFINER implementations live in a
-- non-exposed schema. Only authenticated callers can reach the thin public
-- SECURITY INVOKER RPC wrappers.

CREATE SCHEMA IF NOT EXISTS private AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE TABLE IF NOT EXISTS private.group_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE CHECK (token ~ '^[a-f0-9]{64}$'),
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS group_invites_one_active_per_group
  ON private.group_invites (conversation_id)
  WHERE revoked_at IS NULL;

ALTER TABLE private.group_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.group_invites FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.create_group_invite(p_conversation_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_group_name TEXT;
  v_token TEXT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to share a group';
  END IF;

  -- Lock the group row so concurrent requests reuse one active invite.
  SELECT c.group_name
    INTO v_group_name
    FROM public.conversations c
    WHERE c.id = p_conversation_id
    FOR UPDATE;

  IF NOT FOUND OR v_group_name IS NULL THEN
    RAISE EXCEPTION 'Group not found';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.conversation_participants cp
      WHERE cp.conversation_id = p_conversation_id
        AND cp.user_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'Only group members can create an invite link';
  END IF;

  SELECT gi.token
    INTO v_token
    FROM private.group_invites gi
    WHERE gi.conversation_id = p_conversation_id
      AND gi.revoked_at IS NULL
      AND (gi.expires_at IS NULL OR gi.expires_at > now())
    LIMIT 1;

  IF v_token IS NOT NULL THEN
    RETURN v_token;
  END IF;

  UPDATE private.group_invites
    SET revoked_at = now()
    WHERE conversation_id = p_conversation_id
      AND revoked_at IS NULL;

  -- Two UUIDs provide a 256-bit hexadecimal capability token.
  v_token := lower(replace(gen_random_uuid()::TEXT || gen_random_uuid()::TEXT, '-', ''));

  INSERT INTO private.group_invites (conversation_id, token, created_by)
    VALUES (p_conversation_id, v_token, v_user_id);

  RETURN v_token;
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

  -- Reopening a link while already in the group is safe and idempotent.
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
  END IF;

  RETURN v_conversation_id;
END;
$$;

REVOKE ALL ON FUNCTION private.create_group_invite(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.join_group_by_invite(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.create_group_invite(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.join_group_by_invite(TEXT) TO authenticated;

-- PostgREST calls these public wrappers. They execute as the caller and
-- delegate to the protected private-schema implementations above.
CREATE OR REPLACE FUNCTION public.create_group_invite(p_conversation_id UUID)
RETURNS TEXT
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT private.create_group_invite(p_conversation_id);
$$;

CREATE OR REPLACE FUNCTION public.join_group_by_invite(p_token TEXT)
RETURNS UUID
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT private.join_group_by_invite(p_token);
$$;

REVOKE ALL ON FUNCTION public.create_group_invite(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.join_group_by_invite(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_group_invite(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_group_by_invite(TEXT) TO authenticated;
