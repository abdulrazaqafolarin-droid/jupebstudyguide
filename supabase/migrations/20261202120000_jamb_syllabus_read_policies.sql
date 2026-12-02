-- Learner read access for the verified JAMB syllabus catalogue.
-- The version and topic tables were created without read policies, so the
-- learner client could not load the published syllabus at all.
BEGIN;

ALTER TABLE public.exam_syllabus_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_syllabus_topics ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.exam_syllabus_versions TO authenticated;
GRANT SELECT ON TABLE public.exam_syllabus_topics TO authenticated;

DROP POLICY IF EXISTS exam_syllabus_versions_read_published ON public.exam_syllabus_versions;
CREATE POLICY exam_syllabus_versions_read_published
  ON public.exam_syllabus_versions
  FOR SELECT
  TO authenticated
  USING (status = 'published');

DROP POLICY IF EXISTS exam_syllabus_topics_read_published ON public.exam_syllabus_topics;
CREATE POLICY exam_syllabus_topics_read_published
  ON public.exam_syllabus_topics
  FOR SELECT
  TO authenticated
  USING (
    status = 'published'
    AND EXISTS (
      SELECT 1
        FROM public.exam_syllabus_versions AS version
       WHERE version.id = exam_syllabus_topics.syllabus_version_id
         AND version.status = 'published'
    )
  );

COMMIT;
