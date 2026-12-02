import { supabase } from "@/integrations/supabase/client";
import {
  JAMB_QUESTION_BANK_SUBJECTS,
  JAMB_SUBJECT_INFO,
  getJambSubjectInfo,
  isJambSubject,
  type JambSubject,
} from "@/lib/jamb-config";

/**
 * Database-backed JAMB syllabus catalogue.
 *
 * The verified 2027 export is stored in exam_syllabus_versions /
 * exam_syllabus_topics, with section rows as parents and topic rows as
 * children. The app never hardcodes syllabus content: what learners see here is
 * exactly what the AI tutor retrieves.
 */

export interface JambSyllabusTopic {
  id: string;
  code: string;
  title: string;
  content: string;
  outline: string[];
  objectives: string[];
  sourceRef: string | null;
  number: string;
}

export interface JambSyllabusSection {
  id: string;
  title: string;
  objectives: string[];
  topics: JambSyllabusTopic[];
}

export interface JambSyllabusSubject {
  id: JambSubject;
  label: string;
  icon: string;
  description: string;
  compulsory: boolean;
  generalObjectives: string[];
  sections: JambSyllabusSection[];
  topicCount: number;
}

export interface JambSyllabusVersionMeta {
  id: string;
  examYear: number;
  version: string;
  sourceTitle: string;
  publishedAt: string | null;
}

export interface JambSyllabusCatalogue {
  version: JambSyllabusVersionMeta | null;
  subjects: JambSyllabusSubject[];
}

type TopicRow = {
  id: string;
  subject_code: string;
  topic_code: string;
  title: string;
  description: string | null;
  objectives: unknown;
  parent_topic_id: string | null;
  sort_order: number;
  source_ref: string | null;
};

const SUBJECT_ORDER = new Map<string, number>(
  JAMB_QUESTION_BANK_SUBJECTS.map((subject, index) => [subject, index]),
);

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter((entry) => entry.length > 0);
}

/**
 * Split a syllabus content block into readable outline lines. The verified
 * export uses (a)/(b) markers and newlines; both are preserved as distinct
 * lines so the page never collapses a topic into one wall of text.
 */
export function splitSyllabusOutline(content: string): string[] {
  if (!content) return [];
  return content
    .split(/\n+/)
    .map((line) => line.replace(/^\s*\(?[a-z0-9]+\)\s*/i, "").trim())
    .filter((line) => line.length > 0);
}

function topicNumber(code: string): string {
  const match = /-t-(\d+)-(\d+)$/.exec(code);
  return match ? `${match[1]}.${match[2]}` : "";
}

/** The verified export repeats the syllabus number inside the title. */
function cleanTopicTitle(title: string): string {
  return title.replace(/^\s*\d+(?:\.\d+)*[.)]?\s*/, "").trim() || title;
}

function buildCatalogue(rows: TopicRow[]): JambSyllabusSubject[] {
  const bySubject = new Map<string, TopicRow[]>();
  for (const row of rows) {
    if (!isJambSubject(row.subject_code)) continue;
    const bucket = bySubject.get(row.subject_code) ?? [];
    bucket.push(row);
    bySubject.set(row.subject_code, bucket);
  }

  const subjects: JambSyllabusSubject[] = [];
  for (const [subjectCode, subjectRows] of bySubject) {
    const subject = subjectCode as JambSubject;
    const info = getJambSubjectInfo(subject);
    const byId = new Map(subjectRows.map((row) => [row.id, row]));
    const sections: JambSyllabusSection[] = [];
    let generalObjectives: string[] = [];

    const ordered = [...subjectRows].sort((a, b) => a.sort_order - b.sort_order);
    for (const row of ordered) {
      if (row.topic_code.endsWith("-overview")) {
        generalObjectives = toStringArray(row.objectives);
        continue;
      }
      if (!row.parent_topic_id) {
        sections.push({
          id: row.id,
          title: row.title,
          objectives: toStringArray(row.objectives),
          topics: [],
        });
      }
    }

    const sectionById = new Map(sections.map((section) => [section.id, section]));
    for (const row of ordered) {
      if (!row.parent_topic_id) continue;
      const section = sectionById.get(row.parent_topic_id);
      if (!section || !byId.has(row.parent_topic_id)) continue;
      const content = row.description ?? "";
      section.topics.push({
        id: row.id,
        code: row.topic_code,
        title: cleanTopicTitle(row.title),
        content,
        outline: splitSyllabusOutline(content),
        objectives: toStringArray(row.objectives),
        sourceRef: row.source_ref,
        number: topicNumber(row.topic_code),
      });
    }

    const topicCount = sections.reduce((total, section) => total + section.topics.length, 0);
    subjects.push({
      id: subject,
      label: info.label,
      icon: info.icon,
      description: info.description,
      compulsory: Boolean(JAMB_SUBJECT_INFO[subject]?.compulsory),
      generalObjectives,
      sections: sections.filter((section) => section.topics.length > 0 || section.objectives.length > 0),
      topicCount,
    });
  }

  return subjects.sort((a, b) =>
    (SUBJECT_ORDER.get(a.id) ?? 999) - (SUBJECT_ORDER.get(b.id) ?? 999) ||
    a.label.localeCompare(b.label),
  );
}

let catalogueCache: { loadedAt: number; data: JambSyllabusCatalogue } | null = null;
const CATALOGUE_TTL_MS = 5 * 60_000;

export async function loadJambSyllabusCatalogue(force = false): Promise<JambSyllabusCatalogue> {
  if (!force && catalogueCache && Date.now() - catalogueCache.loadedAt < CATALOGUE_TTL_MS) {
    return catalogueCache.data;
  }

  const { data: version, error: versionError } = await supabase
    .from("exam_syllabus_versions")
    .select("id,exam_year,version,source_title,published_at")
    .eq("exam_program_id", "jamb")
    .eq("status", "published")
    .order("exam_year", { ascending: false })
    .order("published_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (versionError) throw versionError;
  if (!version) {
    const empty: JambSyllabusCatalogue = { version: null, subjects: [] };
    catalogueCache = { loadedAt: Date.now(), data: empty };
    return empty;
  }

  const { data: rows, error: topicsError } = await supabase
    .from("exam_syllabus_topics")
    .select("id,subject_code,topic_code,title,description,objectives,parent_topic_id,sort_order,source_ref")
    .eq("syllabus_version_id", version.id)
    .eq("status", "published")
    .order("sort_order", { ascending: true });

  if (topicsError) throw topicsError;

  const data: JambSyllabusCatalogue = {
    version: {
      id: version.id,
      examYear: version.exam_year,
      version: version.version,
      sourceTitle: version.source_title,
      publishedAt: version.published_at,
    },
    subjects: buildCatalogue((rows ?? []) as TopicRow[]),
  };
  catalogueCache = { loadedAt: Date.now(), data };
  return data;
}

export async function loadJambSyllabusSubject(subject: JambSubject): Promise<JambSyllabusSubject | null> {
  const catalogue = await loadJambSyllabusCatalogue();
  return catalogue.subjects.find((entry) => entry.id === subject) ?? null;
}

export function clearJambSyllabusCache(): void {
  catalogueCache = null;
}
