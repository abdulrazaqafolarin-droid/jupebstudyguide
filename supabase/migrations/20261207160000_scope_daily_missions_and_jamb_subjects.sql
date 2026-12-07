-- Daily missions belong to a study plan, not just a calendar date.
--
-- The original key (user_id, local_date) meant two active 30-day plans could
-- not each keep their own mission for the same day: the second plan reused or
-- overwrote the first plan's mission, and completing one plan could advance
-- the other. Scope the durable row by the session id that already lived in the
-- mission JSON, and backfill existing rows before tightening the key.
BEGIN;

ALTER TABLE public.daily_missions
  ADD COLUMN IF NOT EXISTS session_id TEXT;

UPDATE public.daily_missions
SET session_id = COALESCE(NULLIF(mission->>'sessionId', ''), 'legacy')
WHERE session_id IS NULL OR session_id = '';

ALTER TABLE public.daily_missions
  ALTER COLUMN session_id SET DEFAULT 'legacy';

ALTER TABLE public.daily_missions
  ALTER COLUMN session_id SET NOT NULL;

ALTER TABLE public.daily_missions
  DROP CONSTRAINT IF EXISTS daily_missions_user_local_date_key;

ALTER TABLE public.daily_missions
  DROP CONSTRAINT IF EXISTS daily_missions_pkey;

ALTER TABLE public.daily_missions
  ADD CONSTRAINT daily_missions_pkey PRIMARY KEY (user_id, local_date, session_id);

CREATE INDEX IF NOT EXISTS daily_missions_user_date_idx
  ON public.daily_missions (user_id, local_date DESC);

-- JAMB daily missions are offered for every catalogue subject, but the first
-- table only allowed the three science subjects. Any other subject was saved
-- locally and then rejected by this check constraint on every sync attempt.
ALTER TABLE public.jamb_daily_missions
  DROP CONSTRAINT IF EXISTS jamb_daily_missions_subject_check;

ALTER TABLE public.jamb_daily_missions
  ADD CONSTRAINT jamb_daily_missions_subject_check
  CHECK (
    subject = ANY (ARRAY[
      'mathematics',
      'use_of_english',
      'chemistry',
      'physics',
      'biology',
      'geography',
      'literature_in_english',
      'economics',
      'commerce',
      'accounts',
      'government',
      'crk',
      'agricultural_science',
      'irk',
      'history',
      'fine_arts',
      'music',
      'french',
      'yoruba',
      'igbo',
      'arabic',
      'home_economics',
      'hausa',
      'computer_studies',
      'physical_education'
    ]::TEXT[])
  );

COMMIT;
