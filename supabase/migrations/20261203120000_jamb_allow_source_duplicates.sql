-- The verified JAMB source intentionally repeats some questions across years
-- and within a subject/year. Keep every source row, but keep imports
-- idempotent by keying on the source reference instead of question content.
--
-- A non-unique content-hash index remains for image/explanation linking, which
-- intentionally resolves a repeated question to every matching source row.

DROP INDEX IF EXISTS public.study_questions_program_content_hash_uidx;

CREATE UNIQUE INDEX IF NOT EXISTS study_questions_program_source_ref_uidx
  ON public.study_questions (exam_program_id, source_ref)
  WHERE source_ref IS NOT NULL;

CREATE INDEX IF NOT EXISTS study_questions_program_content_hash_idx
  ON public.study_questions (exam_program_id, subject, content_hash)
  WHERE content_hash IS NOT NULL;
