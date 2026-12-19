-- Auth email hardening + durable rate limiting (2026-12-19)
--
-- Adds:
--   * canonical_email(text): lower/trim + strip +tags + strip Gmail dots and
--     unify googlemail.com with gmail.com.
--   * canonical_email_claims + account_email_identities: one canonical address
--     can only ever create one account (blocks trial farming through aliases).
--   * enforce_signup_email_policy trigger on auth.users: blocks disposable
--     domains from the bundled list and rejects duplicate canonical addresses,
--     including OAuth / legacy clients that bypass the web form.
--   * consume_rate_limit(): generic, atomic, database-backed rate limiter for
--     edge functions (per-IP, per-user, per-email buckets survive cold starts).
--
-- Existing duplicate legacy accounts are preserved; the earliest account owns
-- the canonical claim, and login resolves aliases through the identity table.

-- 1. Canonicalization helper.
CREATE OR REPLACE FUNCTION public.canonical_email(p_email text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $function$
DECLARE
  v_email text;
  v_local text;
  v_domain text;
BEGIN
  IF p_email IS NULL THEN
    RETURN NULL;
  END IF;

  v_email := lower(btrim(p_email));
  IF position('@' IN v_email) = 0 THEN
    RETURN v_email;
  END IF;

  v_local := split_part(v_email, '@', 1);
  v_domain := split_part(v_email, '@', 2);
  v_local := regexp_replace(v_local, '\+.*$', '');

  -- Gmail ignores dots and googlemail.com is the same mailbox as gmail.com.
  IF v_domain IN ('gmail.com', 'googlemail.com') THEN
    v_local := replace(v_local, '.', '');
    v_domain := 'gmail.com';
  END IF;

  -- Guard against an address that was only "+tag" in the local part.
  IF v_local = '' THEN
    v_local := split_part(v_email, '@', 1);
  END IF;

  RETURN v_local || '@' || v_domain;
END;
$function$;

REVOKE ALL ON FUNCTION public.canonical_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.canonical_email(text) TO service_role;

-- 2. Identity + claim tables (service-role only).
CREATE TABLE IF NOT EXISTS public.account_email_identities (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  canonical_email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_account_email_identities_canonical
  ON public.account_email_identities (canonical_email);
CREATE INDEX IF NOT EXISTS idx_account_email_identities_email_lower
  ON public.account_email_identities (lower(email));
ALTER TABLE public.account_email_identities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.account_email_identities FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.account_email_identities TO service_role;

CREATE TABLE IF NOT EXISTS public.canonical_email_claims (
  canonical_email text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.canonical_email_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.canonical_email_claims FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.canonical_email_claims TO service_role;

-- Seed existing accounts. Earliest account wins the canonical claim.
INSERT INTO public.account_email_identities (user_id, email, canonical_email)
SELECT
  u.id,
  lower(btrim(u.email)),
  public.canonical_email(u.email)
FROM auth.users AS u
WHERE u.email IS NOT NULL
  AND btrim(u.email) <> ''
ON CONFLICT (user_id) DO UPDATE
  SET email = EXCLUDED.email,
      canonical_email = EXCLUDED.canonical_email;

INSERT INTO public.canonical_email_claims (canonical_email, user_id)
SELECT DISTINCT ON (public.canonical_email(u.email))
  public.canonical_email(u.email),
  u.id
FROM auth.users AS u
WHERE u.email IS NOT NULL
  AND btrim(u.email) <> ''
ORDER BY public.canonical_email(u.email), u.created_at ASC, u.id ASC
ON CONFLICT (canonical_email) DO NOTHING;

-- 3. Signup / email-change enforcement on auth.users.
CREATE OR REPLACE FUNCTION public.enforce_signup_email_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_email text;
  v_domain text;
  v_canonical text;
BEGIN
  IF NEW.email IS NULL OR btrim(NEW.email) = '' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.email IS NOT DISTINCT FROM OLD.email THEN
    RETURN NEW;
  END IF;

  v_email := lower(btrim(NEW.email));
  v_domain := lower(split_part(v_email, '@', 2));

  IF EXISTS (
    SELECT 1 FROM public.disposable_email_domains AS d
    WHERE d.domain = v_domain
  ) THEN
    RAISE EXCEPTION
      'Disposable email addresses are not allowed. Please sign up with a permanent email address.'
      USING ERRCODE = '22023';
  END IF;

  v_canonical := public.canonical_email(v_email);
  IF v_canonical IS NULL OR v_canonical = '' THEN
    RAISE EXCEPTION 'A valid email address is required.' USING ERRCODE = '22023';
  END IF;

  -- Preserve the stored address (GoTrue keeps identities consistent) but only
  -- lowercase it; alias uniqueness is enforced through the canonical claim.
  NEW.email := v_email;

  IF TG_OP = 'UPDATE' THEN
    DELETE FROM public.canonical_email_claims AS c
    WHERE c.user_id = NEW.id;
  END IF;

  INSERT INTO public.canonical_email_claims (canonical_email, user_id)
  VALUES (v_canonical, NEW.id)
  ON CONFLICT (canonical_email) DO NOTHING;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'An account with this email address already exists. Try signing in instead.'
      USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_signup_email_policy() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_signup_email_policy ON auth.users;
CREATE TRIGGER enforce_signup_email_policy
  BEFORE INSERT OR UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.enforce_signup_email_policy();

CREATE OR REPLACE FUNCTION public.record_account_email_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.email IS NOT NULL AND btrim(NEW.email) <> '' THEN
    INSERT INTO public.account_email_identities (user_id, email, canonical_email)
    VALUES (
      NEW.id,
      lower(btrim(NEW.email)),
      public.canonical_email(NEW.email)
    )
    ON CONFLICT (user_id) DO UPDATE
      SET email = EXCLUDED.email,
          canonical_email = EXCLUDED.canonical_email;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_account_email_identity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS record_account_email_identity ON auth.users;
CREATE TRIGGER record_account_email_identity
  AFTER INSERT OR UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.record_account_email_identity();

-- 4. Generic durable rate limiter for edge functions.
CREATE TABLE IF NOT EXISTS public.rate_limit_counters (
  bucket text NOT NULL,
  subject text NOT NULL,
  window_started_at timestamptz NOT NULL,
  hits integer NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (bucket, subject)
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_counters_expires_at
  ON public.rate_limit_counters (expires_at);
ALTER TABLE public.rate_limit_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.rate_limit_counters FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.rate_limit_counters TO service_role;

CREATE OR REPLACE FUNCTION public.consume_rate_limit(
  p_bucket text,
  p_subject text,
  p_max integer,
  p_window_seconds integer
)
RETURNS TABLE(allowed boolean, remaining integer, retry_after integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_subject text;
  v_row public.rate_limit_counters%ROWTYPE;
BEGIN
  IF p_bucket IS NULL OR p_subject IS NULL OR p_max IS NULL OR p_max < 1
     OR p_window_seconds IS NULL OR p_window_seconds < 1 THEN
    RAISE EXCEPTION 'Invalid rate limit parameters' USING ERRCODE = '22023';
  END IF;

  v_subject := left(p_subject, 200);

  INSERT INTO public.rate_limit_counters (bucket, subject, window_started_at, hits, expires_at)
  VALUES (p_bucket, v_subject, v_now, 1, v_now + make_interval(secs => p_window_seconds))
  ON CONFLICT (bucket, subject) DO UPDATE
    SET window_started_at = CASE
          WHEN public.rate_limit_counters.expires_at <= v_now THEN v_now
          ELSE public.rate_limit_counters.window_started_at
        END,
        hits = CASE
          WHEN public.rate_limit_counters.expires_at <= v_now THEN 1
          ELSE public.rate_limit_counters.hits + 1
        END,
        expires_at = CASE
          WHEN public.rate_limit_counters.expires_at <= v_now
            THEN v_now + make_interval(secs => p_window_seconds)
          ELSE public.rate_limit_counters.expires_at
        END
  RETURNING * INTO v_row;

  -- Opportunistic cleanup keeps the table bounded without a cron dependency.
  IF random() < 0.005 THEN
    DELETE FROM public.rate_limit_counters AS r
    WHERE r.expires_at < v_now - interval '1 day';
  END IF;

  allowed := v_row.hits <= p_max;
  remaining := GREATEST(p_max - v_row.hits, 0);
  retry_after := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.expires_at - v_now)))::integer);
  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_rate_limit(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_rate_limit(text, text, integer, integer) TO service_role;

-- 5. Remove alias farming across programme trials: ensure the trial-creation
--    RPCs see the same canonical account? Already keyed by auth.uid(); the
--    claim trigger prevents multiple accounts for one mailbox, which is the
--    root enabler of repeated trials.

NOTIFY pgrst, 'reload schema';
