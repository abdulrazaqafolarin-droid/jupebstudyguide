-- AI key vault + telemetry hardening (2026-12-19)
--
-- Addresses findings from the AI stress-test swarm:
--   * ai_api_keys state changes were racy read-modify-writes from edge isolates
--     (concurrent quota failures undercounted, causing keys never to exhaust).
--   * cooldown_until could be shortened by a later transient/fatal write or by
--     another isolate's stale read.
--   * auto-recovery re-armed any exhausted key after 24h, even auth/manual
--     exhausted ones, and was fire-and-forget from the hot path.
--   * reorder-keys issued per-row priority updates against a non-deferrable
--     unique (provider, priority) index, so most real swaps failed.
--   * admin usage summary RPC checked auth.uid() only, breaking service-role
--     edge callers, and was slow (many sequential subqueries).
--   * get-key-health pulled 20k raw rows into the edge isolate; recent logs
--     used an INNER join and dropped env-fallback rows.
--   * ai_usage_log had no attempt-level dimensions (latency, TTFT, provider,
--     error kind, http status, streaming flag, token source).
--   * ai_usage_log allowed authenticated admins to INSERT/UPDATE/DELETE rows
--     directly; it should be an append-only audit trail written by edge code.

-- ------------------------------------------------------------
-- 1. Key state machine columns
-- ------------------------------------------------------------
ALTER TABLE public.ai_api_keys
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN IF NOT EXISTS consecutive_failures integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cooldown_until timestamptz,
  ADD COLUMN IF NOT EXISTS exhausted_cause text NOT NULL DEFAULT 'quota',
  ADD COLUMN IF NOT EXISTS revive_source text,
  ADD COLUMN IF NOT EXISTS revive_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_revival_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_success_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_failure_at timestamptz,
  ADD COLUMN IF NOT EXISTS failure_streak_kind text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_api_keys_exhausted_cause_check'
      AND conrelid = 'public.ai_api_keys'::regclass
  ) THEN
    ALTER TABLE public.ai_api_keys
      ADD CONSTRAINT ai_api_keys_exhausted_cause_check
      CHECK (exhausted_cause IN ('quota', 'auth', 'manual'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_api_keys_revive_source_check'
      AND conrelid = 'public.ai_api_keys'::regclass
  ) THEN
    ALTER TABLE public.ai_api_keys
      ADD CONSTRAINT ai_api_keys_revive_source_check
      CHECK (revive_source IS NULL OR revive_source IN ('auto', 'manual'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_api_keys_failure_streak_kind_check'
      AND conrelid = 'public.ai_api_keys'::regclass
  ) THEN
    ALTER TABLE public.ai_api_keys
      ADD CONSTRAINT ai_api_keys_failure_streak_kind_check
      CHECK (failure_streak_kind IS NULL OR failure_streak_kind IN ('quota', 'transient', 'fatal'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ai_api_keys_provider_active_priority
  ON public.ai_api_keys (provider, priority)
  WHERE is_active = true;

-- ------------------------------------------------------------
-- 2. Attempt-level telemetry columns on ai_usage_log
-- ------------------------------------------------------------
ALTER TABLE public.ai_usage_log
  ADD COLUMN IF NOT EXISTS request_id text,
  ADD COLUMN IF NOT EXISTS attempt_index smallint,
  ADD COLUMN IF NOT EXISTS provider text,
  ADD COLUMN IF NOT EXISTS key_source text,
  ADD COLUMN IF NOT EXISTS error_kind text,
  ADD COLUMN IF NOT EXISTS http_status integer,
  ADD COLUMN IF NOT EXISTS latency_ms integer,
  ADD COLUMN IF NOT EXISTS ttft_ms integer,
  ADD COLUMN IF NOT EXISTS streamed boolean,
  ADD COLUMN IF NOT EXISTS usage_source text;

CREATE INDEX IF NOT EXISTS idx_ai_usage_log_key_created
  ON public.ai_usage_log (key_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_log_created_feature
  ON public.ai_usage_log (created_at DESC, feature);
CREATE INDEX IF NOT EXISTS idx_ai_usage_log_status_created
  ON public.ai_usage_log (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_log_request_id
  ON public.ai_usage_log (request_id);

-- ------------------------------------------------------------
-- 3. Atomic key-state RPCs (service_role only)
-- ------------------------------------------------------------

-- Success: reset failure streak and cooldowns, bump counters. Never clear an
-- exhaustion flag from here (a concurrent request may have parked the key;
-- only quota auto-revival / admin reset may clear exhaustion).
CREATE OR REPLACE FUNCTION public.record_key_success(
  p_key_id uuid,
  p_tokens integer DEFAULT 0
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.ai_api_keys
  SET consecutive_failures = 0,
      failure_streak_kind = NULL,
      cooldown_until = CASE WHEN token_exhausted THEN cooldown_until ELSE NULL END,
      last_error = CASE WHEN token_exhausted THEN last_error ELSE NULL END,
      revive_source = CASE WHEN token_exhausted THEN revive_source ELSE NULL END,
      revive_count = CASE WHEN token_exhausted THEN revive_count ELSE 0 END,
      last_success_at = now(),
      last_used_at = now(),
      total_requests = total_requests + 1,
      total_tokens_used = total_tokens_used + GREATEST(0, COALESCE(p_tokens, 0))
  WHERE id = p_key_id;
$$;

-- Quota failure: escalate cooldown monotonically from the consecutive quota
-- streak, and exhaust after 5 consecutive quota failures with cause 'quota'.
CREATE OR REPLACE FUNCTION public.record_key_quota_failure(
  p_key_id uuid,
  p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.ai_api_keys
  SET consecutive_failures =
        CASE WHEN failure_streak_kind = 'quota' THEN consecutive_failures + 1 ELSE 1 END,
      failure_streak_kind = 'quota',
      cooldown_until = GREATEST(
        COALESCE(cooldown_until, '-infinity'::timestamptz),
        now() + make_interval(
          secs => LEAST(
            86400,
            300 * power(
              2,
              LEAST(CASE WHEN failure_streak_kind = 'quota' THEN consecutive_failures ELSE 0 END, 16)
            )
          )::double precision
        )
      ),
      last_failure_at = now(),
      last_error = left(COALESCE(p_error, 'quota failure'), 300),
      exhausted_cause = CASE
        WHEN (CASE WHEN failure_streak_kind = 'quota' THEN consecutive_failures + 1 ELSE 1 END) >= 5
          AND NOT token_exhausted
        THEN 'quota'
        ELSE exhausted_cause
      END,
      exhausted_at = CASE
        WHEN (CASE WHEN failure_streak_kind = 'quota' THEN consecutive_failures + 1 ELSE 1 END) >= 5
          AND exhausted_at IS NULL
        THEN now()
        ELSE exhausted_at
      END,
      token_exhausted =
        (CASE WHEN failure_streak_kind = 'quota' THEN consecutive_failures + 1 ELSE 1 END) >= 5
        OR token_exhausted
  WHERE id = p_key_id;
$$;

-- Transient failure: short cooldown, never shorten an existing longer window.
-- Transient failures have their own streak and never exhaust a key.
CREATE OR REPLACE FUNCTION public.record_key_transient_failure(
  p_key_id uuid,
  p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.ai_api_keys
  SET consecutive_failures =
        CASE WHEN failure_streak_kind = 'transient' THEN consecutive_failures + 1 ELSE 1 END,
      failure_streak_kind = 'transient',
      cooldown_until = GREATEST(
        COALESCE(cooldown_until, '-infinity'::timestamptz),
        now() + interval '60 seconds'
      ),
      last_failure_at = now(),
      last_error = left(COALESCE(p_error, 'transient failure'), 300)
  WHERE id = p_key_id;
$$;

-- Fatal auth/config failure: park for 10 minutes; after 3 consecutive fatal
-- failures exhaust with cause 'auth' so the admin sees it needs a human reset.
CREATE OR REPLACE FUNCTION public.record_key_fatal_failure(
  p_key_id uuid,
  p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.ai_api_keys
  SET consecutive_failures =
        CASE WHEN failure_streak_kind = 'fatal' THEN consecutive_failures + 1 ELSE 1 END,
      failure_streak_kind = 'fatal',
      cooldown_until = GREATEST(
        COALESCE(cooldown_until, '-infinity'::timestamptz),
        now() + interval '10 minutes'
      ),
      last_failure_at = now(),
      last_error = left(COALESCE(p_error, 'fatal failure'), 300),
      exhausted_cause = CASE
        WHEN (CASE WHEN failure_streak_kind = 'fatal' THEN consecutive_failures + 1 ELSE 1 END) >= 3
          AND NOT token_exhausted
        THEN 'auth'
        ELSE exhausted_cause
      END,
      exhausted_at = CASE
        WHEN (CASE WHEN failure_streak_kind = 'fatal' THEN consecutive_failures + 1 ELSE 1 END) >= 3
          AND exhausted_at IS NULL
        THEN now()
        ELSE exhausted_at
      END,
      token_exhausted =
        (CASE WHEN failure_streak_kind = 'fatal' THEN consecutive_failures + 1 ELSE 1 END) >= 3
        OR token_exhausted
  WHERE id = p_key_id;
$$;

-- Conditional daily-quota auto-revival: only quota-exhausted keys, only once
-- they have been parked for 24h, and never more than 3 times without a
-- success in between (a success resets revive_count to 0).
CREATE OR REPLACE FUNCTION public.revive_quota_key(p_key_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  UPDATE public.ai_api_keys
  SET token_exhausted = false,
      exhausted_at = NULL,
      consecutive_failures = 0,
      failure_streak_kind = NULL,
      cooldown_until = NULL,
      last_error = NULL,
      revive_source = 'auto',
      revive_count = COALESCE(revive_count, 0) + 1,
      last_revival_at = now()
  WHERE id = p_key_id
    AND token_exhausted = true
    AND exhausted_cause = 'quota'
    AND COALESCE(revive_count, 0) < 3
    AND COALESCE(exhausted_at, '-infinity'::timestamptz) <= now() - interval '24 hours'
  RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
END;
$$;

-- Manual single-key reset (admin). Stamps revive_source = 'manual' so the
-- audit trail distinguishes human intervention from automatic recovery.
CREATE OR REPLACE FUNCTION public.reset_ai_key(p_key_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.ai_api_keys%ROWTYPE;
BEGIN
  UPDATE public.ai_api_keys
  SET token_exhausted = false,
      exhausted_at = NULL,
      exhausted_cause = 'quota',
      revive_source = 'manual',
      revive_count = 0,
      last_revival_at = now(),
      consecutive_failures = 0,
      failure_streak_kind = NULL,
      cooldown_until = NULL,
      last_error = NULL
  WHERE id = p_key_id
  RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  -- Never send encrypted key material back through the API.
  RETURN to_jsonb(v_row) - 'api_key';
END;
$$;

CREATE OR REPLACE FUNCTION public.reset_all_exhausted_ai_keys()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.ai_api_keys
  SET token_exhausted = false,
      exhausted_at = NULL,
      exhausted_cause = 'quota',
      revive_source = 'manual',
      revive_count = 0,
      last_revival_at = now(),
      consecutive_failures = 0,
      failure_streak_kind = NULL,
      cooldown_until = NULL,
      last_error = NULL
  WHERE token_exhausted = true;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- Atomic reorder across providers. The UI sends every visible key ordered by
-- drag/swap; priorities are unique per provider, so we validate that each
-- provider represented in the list is fully covered, shift that provider's
-- priorities into a collision-free range, then assign 1..N in list order.
CREATE OR REPLACE FUNCTION public.reorder_ai_keys(p_ordered_ids uuid[])
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_len integer;
  v_found integer;
  v_provider text;
  v_offset integer;
BEGIN
  v_len := COALESCE(array_length(p_ordered_ids, 1), 0);
  IF v_len = 0 THEN
    RAISE EXCEPTION 'orderedIds is required';
  END IF;
  IF v_len > 500 THEN
    RAISE EXCEPTION 'too many ids in reorder request';
  END IF;
  IF (SELECT count(DISTINCT x.id) FROM unnest(p_ordered_ids) AS x(id)) <> v_len THEN
    RAISE EXCEPTION 'orderedIds contains duplicate ids';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('ai_api_keys_reorder'));

  SELECT count(*) INTO v_found
  FROM public.ai_api_keys
  WHERE id = ANY(p_ordered_ids);
  IF v_found <> v_len THEN
    RAISE EXCEPTION 'one or more keys were not found';
  END IF;

  -- Every provider present in orderedIds must have its complete key list
  -- included; otherwise relative priorities would be ambiguous. Providers
  -- absent from the list (e.g. fish keys when reordering the main pool) are
  -- left untouched.
  SELECT k.provider INTO v_provider
  FROM public.ai_api_keys k
  WHERE k.id = ANY(p_ordered_ids)
  GROUP BY k.provider
  HAVING count(*) <> (
    SELECT count(*) FROM public.ai_api_keys k2 WHERE k2.provider = k.provider
  )
  LIMIT 1;
  IF v_provider IS NOT NULL THEN
    RAISE EXCEPTION 'reorder list must include every key for provider %', v_provider;
  END IF;

  FOR v_provider IN
    SELECT DISTINCT k.provider FROM public.ai_api_keys k WHERE k.id = ANY(p_ordered_ids)
  LOOP
    -- Leave room above every existing priority so assigning 1..N can never
    -- collide with a shifted row, even if live data has unusual priorities.
    SELECT (COALESCE(MAX(ABS(priority)), 0) + count(*) + 1)::integer INTO v_offset
    FROM public.ai_api_keys
    WHERE provider = v_provider;
    UPDATE public.ai_api_keys
    SET priority = priority + v_offset
    WHERE provider = v_provider;
  END LOOP;

  -- Assign contiguous 1..N priorities per provider while preserving the
  -- caller's relative order inside each provider.
  UPDATE public.ai_api_keys k
  SET priority = ordered.new_priority
  FROM (
    SELECT u.id, row_number() OVER (PARTITION BY k2.provider ORDER BY u.ord)::integer AS new_priority
    FROM unnest(p_ordered_ids) WITH ORDINALITY AS u(id, ord)
    JOIN public.ai_api_keys k2 ON k2.id = u.id
  ) ordered
  WHERE k.id = ordered.id;

  RETURN true;
END;
$$;

-- Atomic add-key with safe auto-priority and insert-at-position support.
CREATE OR REPLACE FUNCTION public.insert_ai_key(
  p_label text,
  p_encrypted_key text,
  p_key_preview text,
  p_provider text,
  p_priority integer DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_priority integer;
  v_offset integer;
  v_row public.ai_api_keys%ROWTYPE;
BEGIN
  IF p_provider IS NULL OR p_provider NOT IN ('gemini', 'groq', 'nvidia', 'fish') THEN
    RAISE EXCEPTION 'provider must be one of: gemini, groq, nvidia, fish';
  END IF;
  IF p_label IS NULL OR length(btrim(p_label)) = 0 OR length(p_label) > 80 THEN
    RAISE EXCEPTION 'label must be 1-80 characters';
  END IF;
  IF p_encrypted_key IS NULL OR length(p_encrypted_key) = 0 THEN
    RAISE EXCEPTION 'encrypted key is required';
  END IF;

  -- Same lock as reorder_ai_keys so insert/reorder serialize with each other.
  PERFORM pg_advisory_xact_lock(hashtext('ai_api_keys_reorder'));

  IF p_priority IS NULL THEN
    SELECT COALESCE(MAX(priority), 0) + 1 INTO v_priority
    FROM public.ai_api_keys
    WHERE provider = p_provider;
  ELSE
    IF p_priority < 1 OR p_priority > 100000 THEN
      RAISE EXCEPTION 'priority must be between 1 and 100000';
    END IF;
    v_priority := p_priority;
    SELECT (COALESCE(MAX(ABS(priority)), 0) + count(*) + 1)::integer INTO v_offset
    FROM public.ai_api_keys
    WHERE provider = p_provider;
    -- Two-phase shift avoids transient unique conflicts on (provider, priority).
    UPDATE public.ai_api_keys
    SET priority = priority + v_offset
    WHERE provider = p_provider AND priority >= v_priority;
    UPDATE public.ai_api_keys
    SET priority = priority - v_offset + 1
    WHERE provider = p_provider AND priority >= v_priority + v_offset;
  END IF;

  INSERT INTO public.ai_api_keys (
    label, api_key, key_preview, provider, priority
  )
  VALUES (
    btrim(p_label), p_encrypted_key, COALESCE(p_key_preview, ''), p_provider, v_priority
  )
  RETURNING * INTO v_row;

  -- Never send encrypted key material back through the API.
  RETURN to_jsonb(v_row) - 'api_key';
END;
$$;

-- ------------------------------------------------------------
-- 4. Single-round-trip AI access guard (session check stays separate)
-- ------------------------------------------------------------
-- Mirrors guardAiAccess: profile existence, programme entitlement, then for
-- non-admins the daily 100 cap and minute/hour burst buckets. Returns JSON so
-- the edge function maps the reason to its user-facing status/message.
CREATE OR REPLACE FUNCTION public.guard_ai_access(
  p_user_id uuid,
  p_exam_program_id text,
  p_daily_limit integer DEFAULT 100,
  p_minute_limit integer DEFAULT 20,
  p_hour_limit integer DEFAULT 300
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_is_admin boolean;
  v_trial timestamptz;
  v_subscription timestamptz;
  v_entry record;
BEGIN
  IF p_user_id IS NULL OR p_exam_program_id IS NULL
     OR p_exam_program_id NOT IN ('jupeb', 'jamb') THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'invalid_request');
  END IF;

  SELECT is_admin INTO v_is_admin
  FROM public.profiles
  WHERE user_id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'profile_missing');
  END IF;

  IF COALESCE(v_is_admin, false) THEN
    RETURN jsonb_build_object('allowed', true, 'reason', 'admin', 'is_admin', true);
  END IF;

  SELECT trial_expires_at, subscription_expires_at
  INTO v_trial, v_subscription
  FROM public.exam_program_entitlements
  WHERE user_id = p_user_id AND exam_program_id = p_exam_program_id;

  IF NOT COALESCE(v_trial > now() OR v_subscription > now(), false) THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'entitlement', 'is_admin', false);
  END IF;

  IF NOT public.check_ai_rate_limit(p_user_id, GREATEST(1, COALESCE(p_daily_limit, 100))) THEN
    RETURN jsonb_build_object(
      'allowed', false, 'reason', 'daily_limit', 'retry_after', 86400, 'is_admin', false
    );
  END IF;

  FOR v_entry IN
    SELECT * FROM public.consume_rate_limit(
      'ai_user_minute', p_user_id::text, GREATEST(1, COALESCE(p_minute_limit, 20)), 60
    )
  LOOP
    IF NOT v_entry.allowed THEN
      RETURN jsonb_build_object(
        'allowed', false, 'reason', 'burst',
        'retry_after', GREATEST(1, COALESCE(v_entry.retry_after, 60)),
        'is_admin', false
      );
    END IF;
  END LOOP;

  FOR v_entry IN
    SELECT * FROM public.consume_rate_limit(
      'ai_user_hour', p_user_id::text, GREATEST(1, COALESCE(p_hour_limit, 300)), 3600
    )
  LOOP
    IF NOT v_entry.allowed THEN
      RETURN jsonb_build_object(
        'allowed', false, 'reason', 'burst',
        'retry_after', GREATEST(1, COALESCE(v_entry.retry_after, 3600)),
        'is_admin', false
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object('allowed', true, 'reason', 'ok', 'is_admin', false);
END;
$$;

-- Embedding work (textbook chunk indexing + local-RAG query embeddings) is
-- bounded separately from chat's 100/day cap: a single textbook upload embeds
-- many chunks and must not eat the student's tutor quota or 20/min chat burst.
-- Still entitlement-gated and rate-limited (batches are capped at 25 texts).
CREATE OR REPLACE FUNCTION public.guard_embed_access(
  p_user_id uuid,
  p_exam_program_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_is_admin boolean;
  v_trial timestamptz;
  v_subscription timestamptz;
  v_entry record;
BEGIN
  IF p_user_id IS NULL OR p_exam_program_id IS NULL
     OR p_exam_program_id NOT IN ('jupeb', 'jamb') THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'invalid_request');
  END IF;

  SELECT is_admin INTO v_is_admin
  FROM public.profiles
  WHERE user_id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'profile_missing');
  END IF;

  IF COALESCE(v_is_admin, false) THEN
    RETURN jsonb_build_object('allowed', true, 'reason', 'admin', 'is_admin', true);
  END IF;

  SELECT trial_expires_at, subscription_expires_at
  INTO v_trial, v_subscription
  FROM public.exam_program_entitlements
  WHERE user_id = p_user_id AND exam_program_id = p_exam_program_id;
  IF NOT COALESCE(v_trial > now() OR v_subscription > now(), false) THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'entitlement', 'is_admin', false);
  END IF;

  FOR v_entry IN
    SELECT * FROM public.consume_rate_limit('embed_user_day', p_user_id::text, 1000, 86400)
  LOOP
    IF NOT v_entry.allowed THEN
      RETURN jsonb_build_object(
        'allowed', false, 'reason', 'daily_limit',
        'retry_after', GREATEST(1, COALESCE(v_entry.retry_after, 86400)),
        'is_admin', false
      );
    END IF;
  END LOOP;

  FOR v_entry IN
    SELECT * FROM public.consume_rate_limit('embed_user_minute', p_user_id::text, 40, 60)
  LOOP
    IF NOT v_entry.allowed THEN
      RETURN jsonb_build_object(
        'allowed', false, 'reason', 'burst',
        'retry_after', GREATEST(1, COALESCE(v_entry.retry_after, 60)),
        'is_admin', false
      );
    END IF;
  END LOOP;

  FOR v_entry IN
    SELECT * FROM public.consume_rate_limit('embed_user_hour', p_user_id::text, 600, 3600)
  LOOP
    IF NOT v_entry.allowed THEN
      RETURN jsonb_build_object(
        'allowed', false, 'reason', 'burst',
        'retry_after', GREATEST(1, COALESCE(v_entry.retry_after, 3600)),
        'is_admin', false
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object('allowed', true, 'reason', 'ok', 'is_admin', false);
END;
$$;

-- ------------------------------------------------------------
-- 5. Admin reporting RPCs (aggregate in SQL, service_role only)
-- ------------------------------------------------------------

-- Service-role callers (admin-key-manager edge function) only; execute is
-- revoked from anon/authenticated below. The internal admin/profile check is
-- defense in depth if the grant is ever widened. Rewritten to compute
-- aggregates in SQL and preserve the exact JSON shape consumed by
-- AIKeyVault.tsx.
CREATE OR REPLACE FUNCTION public.get_ai_usage_summary(
  p_admin_email text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  result json;
BEGIN
  IF COALESCE(auth.jwt() ->> 'role', '') <> 'service_role'
     AND NOT EXISTS (
       SELECT 1 FROM public.profiles
       WHERE user_id = auth.uid() AND is_admin = true
     ) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT json_build_object(
    'totalRequests', COALESCE((SELECT SUM(total_requests) FROM public.ai_api_keys), 0),
    'totalTokens', COALESCE((SELECT SUM(total_tokens_used) FROM public.ai_api_keys), 0),
    'activeKeysCount', (
      SELECT COUNT(*) FROM public.ai_api_keys
      WHERE is_active = true AND token_exhausted = false
    ),
    'totalKeysCount', (SELECT COUNT(*) FROM public.ai_api_keys),
    'currentActiveKey', (
      SELECT json_build_object('label', label, 'priority', priority)
      FROM public.ai_api_keys
      WHERE is_active = true AND token_exhausted = false
      ORDER BY priority ASC, provider ASC
      LIMIT 1
    ),
    'byFeature', (
      SELECT COALESCE(json_agg(json_build_object(
        'feature', f.feature,
        'totalTokens', f.total_tokens,
        'totalRequests', f.total_requests
      ) ORDER BY f.total_tokens DESC), '[]'::json)
      FROM (
        SELECT feature,
               COALESCE(SUM(total_tokens), 0) AS total_tokens,
               COUNT(*) AS total_requests
        FROM public.ai_usage_log
        WHERE created_at > now() - interval '30 days'
        GROUP BY feature
      ) f
    ),
    'byKey', (
      SELECT COALESCE(json_agg(json_build_object(
        'keyId', k.id,
        'label', k.label,
        'totalTokens', k.total_tokens_used,
        'totalRequests', k.total_requests,
        'percentageOfLoad', CASE
          WHEN t.total > 0 THEN ROUND(100.0 * k.total_requests / t.total, 1)
          ELSE 0
        END
      ) ORDER BY k.priority ASC, k.created_at ASC), '[]'::json)
      FROM public.ai_api_keys k
      CROSS JOIN (
        SELECT COALESCE(SUM(total_requests), 0) AS total
        FROM public.ai_api_keys
        WHERE total_requests > 0
      ) t
      WHERE k.total_requests > 0
    ),
    'dailyUsage', (
      SELECT COALESCE(json_agg(json_build_object(
        'date', d.date,
        'totalTokens', d.total_tokens,
        'totalRequests', d.total_requests
      ) ORDER BY d.date ASC), '[]'::json)
      FROM (
        SELECT DATE(created_at) AS date,
               COALESCE(SUM(total_tokens), 0) AS total_tokens,
               COUNT(*) AS total_requests
        FROM public.ai_usage_log
        WHERE created_at > now() - interval '30 days'
        GROUP BY DATE(created_at)
      ) d
    )
  ) INTO result;

  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_ai_key_health(p_days integer DEFAULT 7)
RETURNS json
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(json_agg(row_to_json(h)), '[]'::json)
  FROM (
    SELECT
      key_id AS "keyId",
      COUNT(*)::integer AS requests,
      COUNT(*) FILTER (WHERE status = 'success')::integer AS successes,
      COUNT(*) FILTER (WHERE status = 'quota_error')::integer AS "quotaErrors",
      COUNT(*) FILTER (WHERE status NOT IN ('success', 'quota_error'))::integer AS errors,
      ROUND(
        COUNT(*) FILTER (WHERE status = 'success')::numeric / NULLIF(COUNT(*), 0),
        4
      )::double precision AS "successRate"
    FROM public.ai_usage_log
    WHERE created_at >= now() - make_interval(days => GREATEST(1, LEAST(COALESCE(p_days, 7), 30)))
      AND key_id IS NOT NULL
    GROUP BY key_id
  ) h;
$$;

CREATE OR REPLACE FUNCTION public.get_ai_recent_logs(
  p_limit integer DEFAULT 50,
  p_feature text DEFAULT NULL,
  p_status text DEFAULT NULL
)
RETURNS json
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(json_agg(row_to_json(l)), '[]'::json)
  FROM (
    SELECT
      u.id,
      u.key_id,
      u.feature,
      u.prompt_tokens,
      u.completion_tokens,
      u.total_tokens,
      u.model,
      u.status,
      u.error_message,
      u.created_at,
      u.request_id,
      u.attempt_index,
      u.provider,
      u.key_source,
      u.error_kind,
      u.http_status,
      u.latency_ms,
      u.ttft_ms,
      u.streamed,
      u.usage_source,
      CASE WHEN k.id IS NOT NULL THEN json_build_object('label', k.label) ELSE NULL END AS ai_api_keys
    FROM public.ai_usage_log u
    LEFT JOIN public.ai_api_keys k ON k.id = u.key_id
    WHERE (p_feature IS NULL OR u.feature = p_feature)
      AND (p_status IS NULL OR u.status = p_status)
    ORDER BY u.created_at DESC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200))
  ) l;
$$;

-- ------------------------------------------------------------
-- 6. Hardening: grants + append-only audit log
-- ------------------------------------------------------------
REVOKE ALL ON TABLE public.ai_api_keys FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.ai_usage_log FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.ai_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.ai_api_keys TO service_role;
GRANT ALL ON TABLE public.ai_usage_log TO service_role;
GRANT ALL ON TABLE public.ai_rate_limits TO service_role;

-- ai_usage_log is an append-only audit trail written by edge functions.
DROP POLICY IF EXISTS admin_only_insert_ai_usage_log ON public.ai_usage_log;
DROP POLICY IF EXISTS admin_only_update_ai_usage_log ON public.ai_usage_log;
DROP POLICY IF EXISTS admin_only_delete_ai_usage_log ON public.ai_usage_log;

-- Keep admin read policy for ai_api_keys/ai_usage_log (moot while authenticated
-- table privileges are revoked, but harmless defense in depth).

-- Hardened increment_key_stats (kept for backward compatibility).
CREATE OR REPLACE FUNCTION public.increment_key_stats(
  p_key_id uuid,
  p_token_count integer
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.ai_api_keys
  SET total_requests = total_requests + 1,
      total_tokens_used = total_tokens_used + GREATEST(0, COALESCE(p_token_count, 0)),
      last_used_at = now()
  WHERE id = p_key_id;
$$;

REVOKE ALL ON FUNCTION public.record_key_success(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_key_success(uuid, integer) TO service_role;
REVOKE ALL ON FUNCTION public.record_key_quota_failure(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_key_quota_failure(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.record_key_transient_failure(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_key_transient_failure(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.record_key_fatal_failure(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_key_fatal_failure(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.revive_quota_key(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revive_quota_key(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.reset_ai_key(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_ai_key(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.reset_all_exhausted_ai_keys() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_all_exhausted_ai_keys() TO service_role;
REVOKE ALL ON FUNCTION public.reorder_ai_keys(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reorder_ai_keys(uuid[]) TO service_role;
REVOKE ALL ON FUNCTION public.insert_ai_key(text, text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.insert_ai_key(text, text, text, text, integer) TO service_role;
REVOKE ALL ON FUNCTION public.guard_ai_access(uuid, text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_ai_access(uuid, text, integer, integer, integer) TO service_role;
REVOKE ALL ON FUNCTION public.guard_embed_access(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_embed_access(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.get_ai_usage_summary(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ai_usage_summary(text) TO service_role;
REVOKE ALL ON FUNCTION public.get_ai_key_health(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ai_key_health(integer) TO service_role;
REVOKE ALL ON FUNCTION public.get_ai_recent_logs(integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ai_recent_logs(integer, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.increment_key_stats(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_key_stats(uuid, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
