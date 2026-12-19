-- Group invite links expire (2026-12-19)
--
-- private.group_invites already enforced expires_at in join/create but never
-- set a value, so share links remained valid forever until manually revoked.

UPDATE private.group_invites
SET expires_at = now() + interval '14 days'
WHERE expires_at IS NULL
  AND revoked_at IS NULL;

CREATE OR REPLACE FUNCTION private.create_group_invite(p_conversation_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_group_name text;
  v_token text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to share a group';
  END IF;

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
  v_token := lower(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

  INSERT INTO private.group_invites (conversation_id, token, created_by, expires_at)
    VALUES (p_conversation_id, v_token, v_user_id, now() + interval '14 days');

  RETURN v_token;
END;
$$;

NOTIFY pgrst, 'reload schema';
