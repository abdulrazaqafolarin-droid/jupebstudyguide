-- Harden Rutex Master subscription security and displaced-device access.
-- Existing trials, subscription dates, activation-code history, and countdowns
-- are intentionally preserved. The one established administrator is defined
-- by both the trusted Auth email and its protected profiles.is_admin flag.

CREATE OR REPLACE FUNCTION public.is_established_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT COALESCE(
    auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM auth.users AS u
      JOIN public.profiles AS p ON p.user_id = u.id
      WHERE u.id = auth.uid()
        AND lower(u.email) = 'abdulrazaqafolarin@gmail.com'
        AND p.is_admin IS TRUE
    ),
    false
  );
$function$;

REVOKE ALL ON FUNCTION public.is_established_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_established_admin() TO authenticated;

-- Keep the established administrator enabled, and remove the accidental
-- extra global admin flag without changing any student's entitlement data.
SELECT set_config('request.jwt.claim', '{"role":"service_role"}', true);
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

UPDATE public.profiles AS p
SET is_admin = (lower(u.email) = 'abdulrazaqafolarin@gmail.com')
FROM auth.users AS u
WHERE u.id = p.user_id
  AND p.is_admin IS DISTINCT FROM (lower(u.email) = 'abdulrazaqafolarin@gmail.com');

-- Global administrator-only tables and question-bank management operations
-- must check both the actual Auth account and the protected admin flag.
DROP POLICY IF EXISTS "Admins can insert activation codes" ON public.activation_codes;
CREATE POLICY "Admins can insert activation codes"
ON public.activation_codes
FOR INSERT
TO authenticated
WITH CHECK (public.is_established_admin());

DROP POLICY IF EXISTS "Users can view their own used codes" ON public.activation_codes;
CREATE POLICY "Users can view their own used codes"
ON public.activation_codes
FOR SELECT
TO authenticated
USING (
  used_by = (SELECT auth.uid())
  OR created_by = (SELECT auth.uid())
  OR public.is_established_admin()
);

DROP POLICY IF EXISTS ai_config_admin_all ON public.ai_api_keys_config;
CREATE POLICY ai_config_admin_all
ON public.ai_api_keys_config
FOR ALL
TO authenticated
USING (public.is_established_admin())
WITH CHECK (public.is_established_admin());

DROP POLICY IF EXISTS study_questions_select_policy ON public.study_questions;
CREATE POLICY study_questions_select_policy
ON public.study_questions
FOR SELECT
TO authenticated
USING (
  public.current_auth_session_is_active()
  AND EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.user_id = (SELECT auth.uid())
      AND (
        public.is_established_admin()
        OR (
          public.study_questions.hidden IS FALSE
          AND public.study_questions.review_status = 'published'
          AND EXISTS (
            SELECT 1
            FROM public.exam_program_entitlements AS e
            WHERE e.user_id = p.user_id
              AND e.exam_program_id = COALESCE(public.study_questions.exam_program_id, 'jupeb')
              AND (
                e.trial_expires_at > statement_timestamp()
                OR e.subscription_expires_at > statement_timestamp()
              )
          )
        )
      )
  )
);

DROP POLICY IF EXISTS study_questions_insert_policy ON public.study_questions;
CREATE POLICY study_questions_insert_policy
ON public.study_questions
FOR INSERT
TO authenticated
WITH CHECK (
  COALESCE(exam_program_id, 'jupeb') = 'jupeb'
  AND public.is_established_admin()
);

DROP POLICY IF EXISTS study_questions_update_policy ON public.study_questions;
CREATE POLICY study_questions_update_policy
ON public.study_questions
FOR UPDATE
TO authenticated
USING (exam_program_id = 'jupeb' AND public.is_established_admin())
WITH CHECK (exam_program_id = 'jupeb' AND public.is_established_admin());

DROP POLICY IF EXISTS study_questions_delete_policy ON public.study_questions;
CREATE POLICY study_questions_delete_policy
ON public.study_questions
FOR DELETE
TO authenticated
USING (exam_program_id = 'jupeb' AND public.is_established_admin());

DROP POLICY IF EXISTS study_question_embeddings_select_admin ON public.study_question_embeddings;
CREATE POLICY study_question_embeddings_select_admin
ON public.study_question_embeddings
FOR SELECT
TO authenticated
USING (
  public.current_auth_session_is_active()
  AND public.is_established_admin()
);

DROP POLICY IF EXISTS study_question_embeddings_insert_admin ON public.study_question_embeddings;
CREATE POLICY study_question_embeddings_insert_admin
ON public.study_question_embeddings
FOR INSERT
TO authenticated
WITH CHECK (public.is_established_admin());

DROP POLICY IF EXISTS study_question_embeddings_update_admin ON public.study_question_embeddings;
CREATE POLICY study_question_embeddings_update_admin
ON public.study_question_embeddings
FOR UPDATE
TO authenticated
USING (public.is_established_admin())
WITH CHECK (public.is_established_admin());

DROP POLICY IF EXISTS textbooks_insert_admin ON public.textbooks;
CREATE POLICY textbooks_insert_admin
ON public.textbooks
FOR INSERT
TO authenticated
WITH CHECK (public.is_established_admin());

DROP POLICY IF EXISTS textbook_chunks_insert_admin ON public.textbook_chunks;
CREATE POLICY textbook_chunks_insert_admin
ON public.textbook_chunks
FOR INSERT
TO authenticated
WITH CHECK (public.is_established_admin());

-- Add a restrictive session-validity policy to every exposed user-scoped table
-- whose existing RLS policy uses the signed-in user identity. Restrictive
-- policies are ANDed with each table's existing ownership/permission rules.
-- This makes a revoked JWT unusable immediately rather than waiting for expiry.
DO $$
DECLARE
  target record;
  policy_name constant text := 'active_session_required';
BEGIN
  FOR target IN
    SELECT DISTINCT n.nspname, c.relname
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND c.relrowsecurity IS TRUE
      AND EXISTS (
        SELECT 1
        FROM pg_policies AS p
        WHERE p.schemaname = n.nspname
          AND p.tablename = c.relname
          AND ('authenticated' = ANY(p.roles) OR 'public' = ANY(p.roles))
          AND concat_ws(' ', p.qual, p.with_check)
            ~* '(auth[.]uid[(][)]|auth[.]role[(][)]|is_conversation_participant[(])'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_policies AS p
        WHERE p.schemaname = n.nspname
          AND p.tablename = c.relname
          AND p.policyname = policy_name
      )
  LOOP
    EXECUTE format(
      'CREATE POLICY %I ON %I.%I AS RESTRICTIVE FOR ALL TO authenticated USING (public.current_auth_session_is_active()) WITH CHECK (public.current_auth_session_is_active())',
      policy_name,
      target.nspname,
      target.relname
    );
  END LOOP;
END;
$$;

-- The old text-based overload is no longer callable by client roles. The
-- programme-aware integer overload remains available only to the server.
REVOKE ALL ON FUNCTION public.generate_activation_codes(uuid, integer, text)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.generate_activation_codes(uuid, integer, integer, text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_activation_codes(uuid, integer, integer, text)
TO service_role;

COMMENT ON FUNCTION public.is_established_admin() IS
  'True only for the configured Rutex owner Auth account while its protected profile admin flag remains enabled.';
