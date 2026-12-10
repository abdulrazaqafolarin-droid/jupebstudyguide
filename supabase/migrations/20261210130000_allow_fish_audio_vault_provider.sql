-- Allow Fish Audio TTS as a first-class AI vault provider.
--
-- The Edge Function accepts provider = 'fish', but the live table still had the
-- legacy CHECK constraint (gemini, groq, nvidia), so inserts failed with
-- "violates check constraint ai_api_keys_provider_check".
--
-- Keep priorities unique per provider rather than globally so a Fish key can
-- use priority 1 while another provider also has a priority-1 key.

ALTER TABLE public.ai_api_keys
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'gemini';

ALTER TABLE public.ai_api_keys
  DROP CONSTRAINT IF EXISTS ai_api_keys_provider_check;

ALTER TABLE public.ai_api_keys
  ADD CONSTRAINT ai_api_keys_provider_check
  CHECK (provider IN ('gemini', 'groq', 'nvidia', 'fish'));

DROP INDEX IF EXISTS public.idx_ai_api_keys_priority;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_api_keys_provider_priority
  ON public.ai_api_keys (provider, priority);
