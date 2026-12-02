-- JAMB answer keys are protected and the question row must keep
-- correct_answer/explanation NULL, so reviewed explanation diagrams need their
-- own additive column. They are only rendered after an answer is revealed.

ALTER TABLE public.study_questions
  ADD COLUMN IF NOT EXISTS explanation_image_urls jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.study_questions.explanation_image_urls IS
  'Reviewed explanation diagrams. Never render before the answer is revealed.';
