-- Trigger-only function; callers must not invoke it through PostgREST RPC.
REVOKE ALL ON FUNCTION public.check_message_permission() FROM PUBLIC, anon, authenticated;
