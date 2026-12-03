-- The verified JAMB source intentionally repeats questions and includes a
-- small number of ungraded rows for manual repair. Batch publication must not
-- reject a row merely because its content hash matches another source row, and
-- it must accept every verified subject, including ungraded items.

CREATE OR REPLACE FUNCTION public.publish_jamb_question_batch(p_batch_id uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_batch public.question_import_batches%ROWTYPE;
  v_item RECORD;
  v_payload JSONB;
  v_options JSONB;
  v_question_id TEXT;
  v_subject TEXT;
  v_year INTEGER;
  v_answer TEXT;
  v_answer_verified BOOLEAN;
  v_published INTEGER := 0;
  v_ungraded INTEGER := 0;
BEGIN
  SELECT * INTO v_batch
  FROM public.question_import_batches
  WHERE id = p_batch_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Import batch not found';
  END IF;
  IF v_batch.exam_program_id <> 'jamb' THEN
    RAISE EXCEPTION 'Only JAMB batches can be published through this operation';
  END IF;
  IF v_batch.status = 'published' THEN
    RETURN jsonb_build_object(
      'batch_id', p_batch_id,
      'status', 'published',
      'published_count', v_batch.published_count,
      'idempotent_replay', true
    );
  END IF;
  IF v_batch.rights_confirmed IS NOT TRUE THEN
    RAISE EXCEPTION 'Source-use permission must be confirmed before publication';
  END IF;
  IF v_batch.status NOT IN ('staged', 'reviewing', 'approved') THEN
    RAISE EXCEPTION 'Batch is not in a publishable state';
  END IF;
  IF v_batch.total_items <> v_batch.expected_items THEN
    RAISE EXCEPTION 'Not all source candidates have been staged (expected %, staged %)', v_batch.expected_items, v_batch.total_items;
  END IF;
  IF EXISTS (SELECT 1 FROM public.question_import_items WHERE batch_id = p_batch_id AND status = 'needs_review') THEN
    RAISE EXCEPTION 'Every staged item must be reviewed before batch publication';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE user_id = p_actor AND is_admin IS TRUE
  ) THEN
    RAISE EXCEPTION 'Administrator permission required';
  END IF;


  FOR v_item IN
    SELECT * FROM public.question_import_items
    WHERE batch_id = p_batch_id
      AND status IN ('approved', 'approved_ungraded')
    ORDER BY item_number
  LOOP
    v_payload := v_item.normalized_payload;
    v_subject := v_payload->>'subject';
    v_year := nullif(v_payload->>'year', '')::INTEGER;
    v_options := v_payload->'options';
    v_answer := nullif(upper(btrim(v_payload->>'correct_answer')), '');
    v_answer_verified := coalesce((v_payload->>'answer_key_verified')::BOOLEAN, false);

    IF v_subject NOT IN (
      'mathematics', 'use_of_english', 'chemistry', 'physics', 'biology',
      'geography', 'literature_in_english', 'economics', 'commerce', 'accounts',
      'government', 'crk', 'agricultural_science', 'irk', 'history', 'fine_arts',
      'music', 'french', 'yoruba', 'igbo', 'arabic', 'home_economics', 'hausa',
      'computer_studies', 'physical_education'
    ) THEN
      RAISE EXCEPTION 'Unsupported JAMB subject on item %', v_item.item_number;
    END IF;
    IF v_subject IS DISTINCT FROM v_batch.subject_code THEN
      RAISE EXCEPTION 'Item subject does not match its source batch on item %', v_item.item_number;
    END IF;
    IF v_year IS NULL OR v_year < 1970 OR v_year > 2100 THEN
      RAISE EXCEPTION 'A verified source year is required before publishing item %', v_item.item_number;
    END IF;
    IF length(btrim(coalesce(v_payload->>'question', ''))) < 8 THEN
      RAISE EXCEPTION 'Question text is too short on item %', v_item.item_number;
    END IF;
    -- Ungraded items may be published with a short or empty option list so an
    -- administrator can repair them in the question manager. Graded items keep
    -- the full A-D / A-E contract.
    IF v_item.status = 'approved' THEN
      IF jsonb_typeof(v_options) <> 'array' OR jsonb_array_length(v_options) NOT IN (4, 5) THEN
        RAISE EXCEPTION 'Four or five source options are required before publishing item %', v_item.item_number;
      END IF;
      IF (
        SELECT array_agg(upper(option->>'label') ORDER BY upper(option->>'label'))
        FROM jsonb_array_elements(v_options) AS option
      ) IS DISTINCT FROM ARRAY['A', 'B', 'C', 'D']::TEXT[]
      AND (
        SELECT array_agg(upper(option->>'label') ORDER BY upper(option->>'label'))
        FROM jsonb_array_elements(v_options) AS option
      ) IS DISTINCT FROM ARRAY['A', 'B', 'C', 'D', 'E']::TEXT[] THEN
        RAISE EXCEPTION 'Options A-D or A-E must be present exactly once on item %', v_item.item_number;
      END IF;
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_options) AS option
        WHERE length(btrim(coalesce(option->>'text', ''))) = 0
      ) THEN
        RAISE EXCEPTION 'All four option texts are required on item %', v_item.item_number;
      END IF;
    END IF;
    IF coalesce(jsonb_array_length(v_payload->'figure_descriptions'), 0) > 0
       AND coalesce(jsonb_array_length(v_payload->'image_urls'), 0) = 0 THEN
      RAISE EXCEPTION 'Figure-based item % must have its original image attached and reviewed', v_item.item_number;
    END IF;
    IF v_answer_verified AND (
      v_answer IS NULL
      OR v_answer NOT IN ('A', 'B', 'C', 'D', 'E')
      OR NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_options) AS option
        WHERE upper(option->>'label') = v_answer
      )
    ) THEN
      RAISE EXCEPTION 'Verified answer key must match one of the source options on item %', v_item.item_number;
    END IF;
    IF v_item.status = 'approved' AND NOT v_answer_verified THEN
      RAISE EXCEPTION 'A verified answer key and meaningful explanation are required for every published question (item %)', v_item.item_number;
    END IF;
    IF v_item.status = 'approved_ungraded' AND v_answer_verified THEN
      RAISE EXCEPTION 'An answer-verified item must use approved status (item %)', v_item.item_number;
    END IF;

    v_question_id := 'jamb-' || replace(gen_random_uuid()::TEXT, '-', '');
    INSERT INTO public.study_questions (
      id, exam_program_id, subject, year, category, question, options,
      correct_answer, explanation, difficulty, course, sort_order,
      image_url, image_urls, image_position, hidden, review_status,
      source_batch_id, source_ref, source_document, source_page,
      source_question_number, content_hash, reviewed_by, reviewed_at
    ) VALUES (
      v_question_id,
      'jamb',
      v_subject,
      v_year,
      'objective',
      v_payload->>'question',
      v_options,
      NULL,
      NULL,
      coalesce(v_payload->>'difficulty', 'medium'),
      nullif(v_payload->>'topic', ''),
      v_item.item_number,
      nullif(v_payload->>'image_url', ''),
      coalesce(v_payload->'image_urls', '[]'::jsonb),
      nullif(v_payload->>'image_position', ''),
      false,
      'published',
      p_batch_id,
      nullif(v_payload->>'source_reference', ''),
      coalesce(nullif(v_payload->>'source_document', ''), v_batch.source_document),
      nullif(v_payload->>'source_page', '')::INTEGER,
      nullif(v_payload->>'source_question_number', ''),
      nullif(v_payload->>'content_hash', ''),
      p_actor,
      now()
    );

    IF v_answer_verified THEN
      INSERT INTO public.study_question_answer_keys (
        question_id, correct_answer, explanation, review_status,
        source_ref, reviewed_by, reviewed_at
      ) VALUES (
        v_question_id,
        v_answer,
        nullif(v_payload->>'explanation', ''),
        'approved',
        nullif(v_payload->>'source_reference', ''),
        p_actor,
        now()
      );
    ELSE
      v_ungraded := v_ungraded + 1;
    END IF;

    UPDATE public.question_import_items
    SET status = 'published',
        published_question_id = v_question_id,
        reviewed_by = p_actor,
        reviewed_at = coalesce(reviewed_at, now()),
        updated_at = now()
    WHERE id = v_item.id;

    v_published := v_published + 1;
  END LOOP;

  IF v_published = 0 THEN
    RAISE EXCEPTION 'There are no approved items in this batch';
  END IF;

  UPDATE public.question_import_batches
  SET status = 'published',
      published_count = v_published,
      approved_count = (
        SELECT count(*) FROM public.question_import_items
        WHERE batch_id = p_batch_id AND status = 'published'
      ),
      approved_by = p_actor,
      approved_at = now(),
      published_at = now(),
      updated_at = now()
  WHERE id = p_batch_id;

  RETURN jsonb_build_object(
    'batch_id', p_batch_id,
    'status', 'published',
    'published_count', v_published,
    'ungraded_count', v_ungraded,
    'idempotent_replay', false
  );
END;
$function$

