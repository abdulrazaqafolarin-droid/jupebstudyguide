-- Owner-controlled global Android screenshot and screen-recording protection.
-- Protection remains ON by default; only the established owner admin can change it.

CREATE TABLE IF NOT EXISTS public.app_capture_protection_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton IS TRUE),
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

INSERT INTO public.app_capture_protection_settings (singleton, enabled)
VALUES (true, true)
ON CONFLICT (singleton) DO NOTHING;

ALTER TABLE public.app_capture_protection_settings ENABLE ROW LEVEL SECURITY;

-- The table is private to SECURITY DEFINER RPCs; clients cannot read or write it directly.
REVOKE ALL ON TABLE public.app_capture_protection_settings FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_capture_protection_enabled()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_enabled boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_auth_session_is_active() THEN
    RAISE EXCEPTION 'An active authenticated session is required'
      USING ERRCODE = '28000';
  END IF;

  SELECT s.enabled
  INTO v_enabled
  FROM public.app_capture_protection_settings AS s
  WHERE s.singleton IS TRUE;

  RETURN COALESCE(v_enabled, true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_capture_protection_enabled(p_enabled boolean)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'A boolean protection setting is required'
      USING ERRCODE = '22023';
  END IF;

  IF auth.uid() IS NULL
     OR NOT public.current_auth_session_is_active()
     OR NOT public.is_established_admin() THEN
    RAISE EXCEPTION 'Established owner administrator access is required'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.app_capture_protection_settings (
    singleton,
    enabled,
    updated_at,
    updated_by
  )
  VALUES (
    true,
    p_enabled,
    statement_timestamp(),
    auth.uid()
  )
  ON CONFLICT (singleton) DO UPDATE
  SET
    enabled = EXCLUDED.enabled,
    updated_at = EXCLUDED.updated_at,
    updated_by = EXCLUDED.updated_by;

  RETURN p_enabled;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_capture_protection_enabled() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_capture_protection_enabled(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_capture_protection_enabled() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_capture_protection_enabled(boolean) TO authenticated;

COMMENT ON TABLE public.app_capture_protection_settings IS
  'Global Android screenshot and screen-recording protection, changed only through the established-admin RPC.';
COMMENT ON FUNCTION public.get_capture_protection_enabled() IS
  'Returns the global Android capture-protection setting to authenticated active sessions.';
COMMENT ON FUNCTION public.set_capture_protection_enabled(boolean) IS
  'Changes global Android capture protection; only public.is_established_admin() may call successfully.';
