-- Durable, user-owned Whiteboard Tutor sessions and per-turn journal.
--
-- Local storage remains the offline fallback. These tables let a student
-- resume sessions on another device and let chat-proxy keep a complete raw
-- reply even when the browser disconnects mid-stream. Composite (user_id, id)
-- keys scope every row to its owner; RLS enforces ownership on every command.
-- No table is required for the tutor to function: missing/unavailable tables
-- are handled as non-fatal by the client and chat-proxy.

CREATE TABLE IF NOT EXISTS public.whiteboard_sessions (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id text NOT NULL,
  title text NOT NULL DEFAULT 'Whiteboard lesson',
  subject text,
  mode text NOT NULL DEFAULT 'live' CHECK (mode IN ('live', 'notes')),
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS whiteboard_sessions_user_updated_idx
  ON public.whiteboard_sessions (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.whiteboard_turns (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id text NOT NULL,
  session_id text NOT NULL,
  user_message_id text NOT NULL,
  assistant_message_id text NOT NULL,
  user_prompt text NOT NULL DEFAULT '',
  raw_reply text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'complete', 'failed', 'incomplete')),
  error_detail text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id),
  CONSTRAINT whiteboard_turns_session_fk
    FOREIGN KEY (user_id, session_id)
    REFERENCES public.whiteboard_sessions (user_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS whiteboard_turns_user_session_idx
  ON public.whiteboard_turns (user_id, session_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS whiteboard_turns_user_status_idx
  ON public.whiteboard_turns (user_id, status, updated_at DESC);

ALTER TABLE public.whiteboard_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whiteboard_turns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "whiteboard_sessions_select_own" ON public.whiteboard_sessions;
CREATE POLICY "whiteboard_sessions_select_own"
  ON public.whiteboard_sessions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "whiteboard_sessions_insert_own" ON public.whiteboard_sessions;
CREATE POLICY "whiteboard_sessions_insert_own"
  ON public.whiteboard_sessions FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "whiteboard_sessions_update_own" ON public.whiteboard_sessions;
CREATE POLICY "whiteboard_sessions_update_own"
  ON public.whiteboard_sessions FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "whiteboard_sessions_delete_own" ON public.whiteboard_sessions;
CREATE POLICY "whiteboard_sessions_delete_own"
  ON public.whiteboard_sessions FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "whiteboard_turns_select_own" ON public.whiteboard_turns;
CREATE POLICY "whiteboard_turns_select_own"
  ON public.whiteboard_turns FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "whiteboard_turns_insert_own" ON public.whiteboard_turns;
CREATE POLICY "whiteboard_turns_insert_own"
  ON public.whiteboard_turns FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "whiteboard_turns_update_own" ON public.whiteboard_turns;
CREATE POLICY "whiteboard_turns_update_own"
  ON public.whiteboard_turns FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "whiteboard_turns_delete_own" ON public.whiteboard_turns;
CREATE POLICY "whiteboard_turns_delete_own"
  ON public.whiteboard_turns FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.whiteboard_sessions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whiteboard_turns TO authenticated;
GRANT ALL ON public.whiteboard_sessions TO service_role;
GRANT ALL ON public.whiteboard_turns TO service_role;
REVOKE ALL ON public.whiteboard_sessions FROM anon;
REVOKE ALL ON public.whiteboard_turns FROM anon;

NOTIFY pgrst, 'reload schema';
