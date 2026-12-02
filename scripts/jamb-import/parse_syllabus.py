#!/usr/bin/env python3
"""Parse the verified JAMB syllabus text files into a structured catalogue.

The 25 source files mix markdown headings, standalone "Topic(s)" markers,
numbered topics and pipe tables. One state machine handles every combination
and normalises the result into:

    subject -> sections -> topics {title, content, objectives, source_ref}

This feeds the learner-facing syllabus tree, the Supabase
``exam_syllabus_topics`` rows and the RAG chunks.
"""

from __future__ import annotations

import json
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SOURCE_DIR = REPO_ROOT

SUBJECT_BY_FILE = {
    "01_Mathematics.txt": ("mathematics", "Mathematics"),
    "02_English_Language.txt": ("use_of_english", "Use of English"),
    "03_Chemistry.txt": ("chemistry", "Chemistry"),
    "04_Physics.txt": ("physics", "Physics"),
    "05_Biology.txt": ("biology", "Biology"),
    "06_Geography.txt": ("geography", "Geography"),
    "07_Literature_in_English.txt": ("literature_in_english", "Literature in English"),
    "08_Economics.txt": ("economics", "Economics"),
    "09_Commerce.txt": ("commerce", "Commerce"),
    "10_Accounts_Principles_of_Accounts.txt": ("accounts", "Principles of Accounts"),
    "11_Government.txt": ("government", "Government"),
    "12_Christian_Religious_Knowledge_CRK.txt": ("crk", "Christian Religious Knowledge"),
    "14_Agricultural_Science.txt": ("agricultural_science", "Agricultural Science"),
    "16_Islamic_Religious_Knowledge_IRK.txt": ("irk", "Islamic Religious Knowledge"),
    "17_History.txt": ("history", "History"),
    "22_Fine_Arts.txt": ("fine_arts", "Fine Arts"),
    "23_Music.txt": ("music", "Music"),
    "24_French.txt": ("french", "French"),
    "29_Yoruba.txt": ("yoruba", "Yoruba"),
    "30_Igbo.txt": ("igbo", "Igbo"),
    "31_Arabic.txt": ("arabic", "Arabic"),
    "32_Home_Economics.txt": ("home_economics", "Home Economics"),
    "33_Hausa.txt": ("hausa", "Hausa"),
    "38_Computer_Studies.txt": ("computer_studies", "Computer Studies"),
    "40_Physical_Education.txt": ("physical_education", "Physical Education"),
}

MARKDOWN_HEADING_RE = re.compile(r"^(#{1,4})\s*(.*?)\s*#*\s*$")
SECTION_RE = re.compile(r"^(?:SECTION|PART)\s+[A-Z0-9]+\s*[:.\-]\s*(.+)$", re.IGNORECASE)
SECTION_BARE_RE = re.compile(r"^(?:SECTION|PART)\s+[A-Z0-9]+\s*:?\s*$", re.IGNORECASE)
NUMBERED_SECTION_RE = re.compile(r"^(\d{1,2})\.\s*([A-Z][A-Z0-9 /&,'-]{2,48}):\s*$")
NUMBERED_TOPIC_RE = re.compile(r"^(\d{1,2})[.)]\s*([A-Z][^\n]{2,180})$")
TOPIC_MARKER_RE = re.compile(r"^topics?\s*:?\s*$", re.IGNORECASE)
SINGULAR_TOPIC_MARKER_RE = re.compile(r"^topic\s*:?\s*$", re.IGNORECASE)
PLURAL_TOPIC_MARKER_RE = re.compile(r"^topics\s*:?\s*$", re.IGNORECASE)
STRUCTURE_HEADING_RE = re.compile(
    r"^(?:the\s+)?structure\s+of\s+the\s+examination\b", re.IGNORECASE
)
OBJECTIVE_HEADING_RE = re.compile(r"^(?:general\s+)?objectives?\s*:?\s*$", re.IGNORECASE)
OBJECTIVE_INLINE_RE = re.compile(r"^candidates?\s+should\s+be\s+able\s+to\s*:?\s*(.*)$", re.IGNORECASE)
TOPIC_LIST_ITEM_RE = re.compile(r"^(?:\(([a-h])\)|([a-h])[.)])\s+(.+)$", re.IGNORECASE)
ROMAN_ITEM_RE = re.compile(r"^\(?(?:i{1,3}|iv|vi{0,3}|ix|x)\)?[.)]?\s", re.IGNORECASE)
ANY_LIST_ITEM_RE = re.compile(
    r"^(?:\(?[ivxlcdm]{1,6}\)?[.)]?|\(?[a-h]\)|\(?\d{1,2}[.)])\s*", re.IGNORECASE
)
APPENDIX_RE = re.compile(
    r"^(?:recommended\s+(?:text|texts|textbooks|books)|references?|further\s+reading|"
    r"suggested\s+reading|bibliography)\b",
    re.IGNORECASE,
)
NON_TOPIC_TITLES = {
    "objectives", "objective", "general objectives", "topics", "topics/contents/notes",
    "contents", "notes", "detailed syllabus", "aim", "aims", "preamble",
}


@dataclass
class Topic:
    title: str
    from_heading: bool = False
    content_lines: list[str] = field(default_factory=list)
    objective_lines: list[str] = field(default_factory=list)
    objectives: list[str] = field(default_factory=list)
    source_ref: str = ""
    line_number: int = 0


@dataclass
class Section:
    title: str
    topics: list[Topic] = field(default_factory=list)
    line_number: int = 0
    preamble: list[str] = field(default_factory=list)


def clean_text(value: str) -> str:
    value = value.replace("\u2019", "'").replace("\u2018", "'")
    value = value.replace("\u201c", '"').replace("\u201d", '"')
    value = value.replace("\u2013", "-").replace("\u2014", "-")
    value = re.sub(r"\s+", " ", value)
    return value.strip()


def clean_block(lines: list[str]) -> str:
    text = "\n".join(line.rstrip() for line in lines)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def split_objectives(lines: list[str]) -> tuple[list[str], list[str]]:
    content: list[str] = []
    objectives: list[str] = []
    collecting = False
    for line in lines:
        stripped = line.strip()
        if not collecting:
            if OBJECTIVE_HEADING_RE.match(stripped):
                collecting = True
                continue
            inline = OBJECTIVE_INLINE_RE.match(stripped)
            if inline:
                collecting = True
                if inline.group(1).strip():
                    objectives.append(inline.group(1).strip())
                continue
            content.append(line)
        elif stripped:
            if OBJECTIVE_INLINE_RE.match(stripped):
                continue
            objectives.append(stripped)
    return content, objectives


def normalise_objectives(lines: list[str]) -> list[str]:
    text = "\n".join(lines)
    parts = re.split(
        r"(?=(?:^|\n)\s*(?:\(?[ivxlcdm]{1,6}\)?|\(?[a-h]\)|\(?\d{1,2}[.)])\s+)", text
    )
    items: list[str] = []
    for part in parts:
        cleaned = ANY_LIST_ITEM_RE.sub("", clean_text(part)).strip()
        if cleaned and len(cleaned) > 1:
            items.append(cleaned)
    if not items:
        fallback = clean_text(" ".join(lines))
        if fallback:
            items = [fallback]
    seen: set[str] = set()
    unique: list[str] = []
    for item in items:
        key = item.lower()
        if key not in seen:
            seen.add(key)
            unique.append(item)
    return unique


def extract_general_objectives(lines: list[str]) -> list[str]:
    head: list[str] = []
    for line in lines:
        stripped = line.strip()
        if (
            MARKDOWN_HEADING_RE.match(stripped)
            or SECTION_RE.match(stripped)
            or TOPIC_MARKER_RE.match(stripped)
            or NUMBERED_SECTION_RE.match(stripped)
        ):
            break
        head.append(line)
    collecting = False
    objective_lines: list[str] = []
    for line in head:
        stripped = line.strip()
        if re.match(r"^The aim\b", stripped, re.IGNORECASE):
            collecting = True
            continue
        if collecting:
            if APPENDIX_RE.match(stripped):
                break
            if stripped:
                objective_lines.append(stripped)
    objectives = normalise_objectives(objective_lines)
    return [o for o in objectives if len(o) > 12][:20]


def markdown_heading(line: str) -> tuple[int, str] | None:
    match = MARKDOWN_HEADING_RE.match(line.strip())
    if not match:
        return None
    title = re.sub(r"^#+\s*", "", clean_text(match.group(2))).strip()
    if not title:
        return None
    return len(match.group(1)), title


def section_title_from_heading(level: int, title: str) -> str | None:
    section = SECTION_RE.match(title)
    if section:
        return clean_text(section.group(1))
    if SECTION_BARE_RE.match(title):
        return clean_text(title).rstrip(":")
    if level == 1 and not re.match(r"^\d+[.)]", title):
        return title
    return None


def parse_table(lines: list[str], filename: str) -> list[Section]:
    sections: list[Section] = []
    current: Section | None = None
    for index, line in enumerate(lines, start=1):
        stripped = line.strip()
        section = SECTION_RE.match(stripped)
        if section:
            current = Section(title=clean_text(section.group(1)), line_number=index)
            sections.append(current)
            continue
        if not stripped.startswith("|"):
            continue
        cells = [clean_text(cell) for cell in stripped.strip("|").split("|")]
        if len(cells) < 3 or cells[0].upper().startswith("S/N"):
            continue
        topic_cell, objective_cell = cells[1], cells[2]
        if not topic_cell:
            continue
        title_match = re.match(r"^(.{3,160}?)(?:\s+[a-z]\.\s|\s+-\s|\s*$)", topic_cell)
        title = clean_text(title_match.group(1)) if title_match else clean_text(topic_cell[:160])
        if current is None:
            current = Section(title="Detailed syllabus", line_number=index)
            sections.append(current)
        objectives_marker = re.search(r"Candidates should be able to\s*:?", objective_cell, re.IGNORECASE)
        objective_text = objective_cell[objectives_marker.end():] if objectives_marker else objective_cell
        topic = Topic(title=title, content_lines=[topic_cell], source_ref=f"{filename}:{index}", line_number=index)
        topic.objectives = normalise_objectives([objective_text])
        current.topics.append(topic)
    return [section for section in sections if section.topics]


def parse_unified(lines: list[str], filename: str) -> list[Section]:
    sections: list[Section] = []
    current_section: Section | None = None
    current_topic: Topic | None = None
    block: list[str] = []
    pending_topic = False
    pending_list_topics = False
    saw_structure = False
    skip_until_syllabus = False

    def finish_topic() -> None:
        nonlocal current_topic, block
        if current_topic is not None and current_section is not None:
            content, objective_lines = split_objectives(block)
            current_topic.content_lines = content
            current_topic.objective_lines = objective_lines
            current_topic.objectives = normalise_objectives(objective_lines)
            current_section.topics.append(current_topic)
        current_topic = None
        block = []

    def ensure_section(line_number: int) -> Section:
        nonlocal current_section
        if current_section is None:
            current_section = Section(title="Syllabus", line_number=line_number)
            sections.append(current_section)
        return current_section

    def start_section(title: str, line_number: int) -> None:
        nonlocal current_section, pending_topic, pending_list_topics, saw_structure
        finish_topic()
        current_section = Section(title=title, line_number=line_number)
        sections.append(current_section)
        saw_structure = True
        pending_topic = False
        pending_list_topics = False

    def start_topic(title: str, line_number: int, from_heading: bool) -> None:
        nonlocal current_topic, block, pending_topic, pending_list_topics, saw_structure
        finish_topic()
        ensure_section(line_number)
        current_topic = Topic(
            title=clean_text(title).strip(" .:;"),
            from_heading=from_heading,
            source_ref=f"{filename}:{line_number}",
            line_number=line_number,
        )
        saw_structure = True
        pending_topic = False
        pending_list_topics = False

    for index, line in enumerate(lines, start=1):
        stripped = line.strip()
        bare = re.sub(r"^#+\s*", "", stripped)

        if APPENDIX_RE.match(bare):
            finish_topic()
            break

        heading = markdown_heading(line)
        if heading:
            level, title = heading
            lowered = title.lower().strip(" .:")
            if STRUCTURE_HEADING_RE.match(title):
                finish_topic()
                skip_until_syllabus = True
                continue
            if skip_until_syllabus:
                # English repeats SECTION headings inside its exam-structure
                # block; resume only at a fresh numbered/language section.
                if level == 1 and not SECTION_RE.match(title) and not SECTION_BARE_RE.match(title):
                    skip_until_syllabus = False
                else:
                    continue
            if lowered in NON_TOPIC_TITLES:
                if current_topic is not None:
                    block.append("Objectives:" if "objective" in lowered else "Topics:")
                elif current_section is not None:
                    current_section.preamble.append(
                        "Objectives:" if "objective" in lowered else "Topics:"
                    )
                continue
            section_title = section_title_from_heading(level, title)
            if section_title is not None:
                start_section(section_title, index)
            else:
                start_topic(title, index, from_heading=True)
            skip_until_syllabus = False
            continue

        numbered_section_probe = NUMBERED_SECTION_RE.match(stripped)
        if STRUCTURE_HEADING_RE.match(stripped):
            finish_topic()
            skip_until_syllabus = True
            continue
        if skip_until_syllabus:
            if numbered_section_probe:
                skip_until_syllabus = False
            else:
                continue

        if SECTION_RE.match(stripped):
            start_section(clean_text(SECTION_RE.match(stripped).group(1)), index)
            continue
        if SECTION_BARE_RE.match(stripped):
            start_section(clean_text(stripped).rstrip(":"), index)
            continue

        numbered_section = NUMBERED_SECTION_RE.match(stripped)
        if numbered_section and current_topic is None:
            start_section(clean_text(numbered_section.group(2)), index)
            continue

        if SINGULAR_TOPIC_MARKER_RE.match(stripped):
            finish_topic()
            pending_topic = True
            pending_list_topics = False
            continue
        if PLURAL_TOPIC_MARKER_RE.match(stripped):
            if current_topic is not None and current_topic.from_heading:
                block.append("Topics:")
            else:
                finish_topic()
                pending_topic = True
                pending_list_topics = False
            continue

        if pending_topic or pending_list_topics:
            if not stripped:
                continue
            if pending_list_topics and (
                ROMAN_ITEM_RE.match(stripped)
                or re.match(r"^(?:note|objectives?)\b", stripped, re.IGNORECASE)
            ):
                pending_list_topics = False
            else:
                item = TOPIC_LIST_ITEM_RE.match(stripped)
                if item:
                    start_topic(item.group(3), index, from_heading=False)
                    pending_list_topics = True
                    continue
                if pending_topic:
                    start_topic(stripped, index, from_heading=False)
                    continue

        numbered_topic = NUMBERED_TOPIC_RE.match(stripped)
        if (
            numbered_topic
            and saw_structure
            and not (current_topic is not None and current_topic.from_heading)
            and (index == 1 or not lines[index - 2].strip())
        ):
            start_topic(numbered_topic.group(2), index, from_heading=False)
            continue

        if current_topic is not None:
            block.append(line)
        elif current_section is not None:
            current_section.preamble.append(line)

    finish_topic()

    # Fold substantive section preambles into a topic so no syllabus text is lost.
    for section in sections:
        preamble = clean_block(section.preamble)
        if len(preamble) > 40 and not section.topics:
            section.topics.append(
                Topic(
                    title=section.title,
                    content_lines=[preamble],
                    source_ref=f"{filename}:{section.line_number}",
                    line_number=section.line_number,
                )
            )
    return [section for section in sections if section.topics]


def parse_numbered(lines: list[str], filename: str) -> list[Section]:
    """Last-resort parser: SECTION headings plus numbered topics."""
    sections: list[Section] = []
    current_section: Section | None = None
    current_topic: Topic | None = None
    block: list[str] = []
    saw_structure = False

    def finish_topic() -> None:
        nonlocal current_topic, block
        if current_topic is not None and current_section is not None:
            content, objective_lines = split_objectives(block)
            current_topic.content_lines = content
            current_topic.objective_lines = objective_lines
            current_topic.objectives = normalise_objectives(objective_lines)
            current_section.topics.append(current_topic)
        current_topic = None
        block = []

    for index, line in enumerate(lines, start=1):
        stripped = line.strip()
        if not stripped:
            if current_topic is not None:
                block.append(line)
            continue
        if APPENDIX_RE.match(re.sub(r"^#+\s*", "", stripped)):
            finish_topic()
            break
        section = SECTION_RE.match(stripped)
        if section:
            finish_topic()
            current_section = Section(title=clean_text(section.group(1)), line_number=index)
            sections.append(current_section)
            saw_structure = True
            continue
        if current_section is None:
            continue
        topic_match = NUMBERED_TOPIC_RE.match(stripped)
        if topic_match and saw_structure and (index == 1 or not lines[index - 2].strip()):
            finish_topic()
            current_topic = Topic(
                title=clean_text(topic_match.group(2)),
                source_ref=f"{filename}:{index}",
                line_number=index,
            )
            continue
        if current_topic is not None:
            block.append(line)
    finish_topic()
    return [section for section in sections if section.topics]


def parse_file(filename: str) -> dict:
    path = SOURCE_DIR / filename
    text = path.read_text(encoding="utf-8", errors="replace")
    lines = text.splitlines()
    subject_code, subject_label = SUBJECT_BY_FILE[filename]

    if any("| S/N" in line for line in lines):
        sections, layout = parse_table(lines, filename), "table"
    else:
        sections, layout = parse_unified(lines, filename), "unified"

    if not any(section.topics for section in sections):
        fallback = parse_numbered(lines, filename)
        if fallback:
            sections, layout = fallback, "numbered-fallback"

    serialised_sections = []
    order = 0
    for section in sections:
        topics = []
        seen_titles: set[str] = set()
        for topic in section.topics:
            title = clean_text(topic.title).strip(" .:;")
            if not title:
                continue
            key = title.lower()
            if key in seen_titles:
                continue
            seen_titles.add(key)
            order += 1
            topics.append(
                {
                    "title": title,
                    "content": clean_block(topic.content_lines),
                    "objectives": topic.objectives,
                    "source_ref": topic.source_ref,
                    "sort_order": order,
                }
            )
        if topics:
            serialised_sections.append(
                {"title": clean_text(section.title).strip(" .:;"), "topics": topics}
            )

    return {
        "subject_code": subject_code,
        "subject_label": subject_label,
        "exam_year": 2027,
        "source_file": filename,
        "layout": layout,
        "general_objectives": extract_general_objectives(lines),
        "sections": serialised_sections,
        "topic_count": sum(len(section["topics"]) for section in serialised_sections),
    }


def main() -> int:
    output_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else REPO_ROOT / "private-question-sources" / "jamb-import"
    output_dir.mkdir(parents=True, exist_ok=True)
    subjects = []
    for filename in SUBJECT_BY_FILE:
        if not (SOURCE_DIR / filename).exists():
            print(f"missing syllabus file: {filename}", file=sys.stderr)
            continue
        parsed = parse_file(filename)
        subjects.append(parsed)
        print(
            f"{filename:48s} layout={parsed['layout']:10s} "
            f"sections={len(parsed['sections']):3d} topics={parsed['topic_count']:4d} "
            f"objectives={sum(len(t['objectives']) for s in parsed['sections'] for t in s['topics']):4d} "
            f"general={len(parsed['general_objectives'])}"
        )

    output_path = output_dir / "syllabus.json"
    output_path.write_text(json.dumps(subjects, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\nWrote {output_path} ({len(subjects)} subjects, {sum(s['topic_count'] for s in subjects)} topics)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
