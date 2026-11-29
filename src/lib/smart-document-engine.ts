// Shared document structure detection — pure local text analysis.
// No AI, no external APIs, no server calls.
// Analyzes raw text and returns a structured document model matching the
// existing DocSection / DocMetadata schema.

import { MAX_INPUT_CHARS } from './document-schema.ts';
import type { DocSection, DocType, DocStyle, AiOptions, DocMetadata, GeneratedDocument } from './document-schema.ts';

// ---------------------------------------------------------------
// Regex helpers — always assigned to variables, never inline in if()
// ---------------------------------------------------------------

// Title detection patterns
const RE_SENTENCE_PERIOD = /\.+$/;
const RE_SENTENCE_EXCLAMATION = /!/;
const RE_SENTENCE_QUESTION = /\?/;
const RE_TITLE_CASE = /^[A-Z][a-z]+(\s[A-Z][a-z]+)*$/;
const RE_ALL_CAPS = /^[A-Z\s\d\:\-]+$/;
const RE_HEADING_MARKDOWN = /^#{1,6}\s/;
const RE_NUMBERED_HEADING = /^[0-9]\./;

// Heading detection patterns
const RE_NUMBERED_HEADING_DETAILED = /^(\d+)(\.\d+)*\s/;
const RE_COLON = /:$/;
const RE_ALL_CAPS_SHORT = /^[A-Z\s\:\-]+$/;
const RE_SINGLE_LEVEL_NUMBER = /^(\d+)\.\s+(.+)$/;
const RE_HIERARCHICAL_NUMBER = /^(\d+(?:\.\d+)+)\.?\s+(.+)$/;
const RE_STARTS_LOWERCASE = /^[a-z]/;

// Section labels (title-case single words that are almost always headings,
// never document titles): used to avoid promoting them to a document title.
const RE_SECTION_LABEL =
  /^(introduction|background|methodology|methods?|results|findings|discussion|conclusion|conclusions|summary|abstract|overview|appendix|acknowledgments?|acknowledgements?|references|bibliography|literature\s+review|related\s+work|objectives?|recommendations?|limitations)$/i;

// Numbered heading content that starts with a noun-phrase section word is a
// strong heading signal (e.g. "1. Introduction to Data", "2. Overview of ...").
const RE_HEADING_NOUN_START =
  /^(introduction|overview|background|methods?|methodology|results|findings|discussion|conclusions?|summary|abstract|appendix|references|bibliography|literature|related|study|analysis|research|aims?|objectives?|scope|design|participants|procedure|materials|limitations|recommendations?|acknowledg(e)?ments?|chapter|part|section|key|main|important)\b/i;

// Imperative verbs that typically start numbered/bullet list instructions
// (e.g. "1. Open the app", "2. Click Save") rather than headings.
const RE_IMPERATIVE_START =
  /^(open|close|click|select|enter|press|go|save|run|type|add|remove|check|choose|download|upload|create|delete|rename|copy|paste|set|enable|disable|turn|start|stop|use|visit|read|write|place|insert|submit|confirm|cancel|review|update|install|configure|setup)\b/i;

// List detection patterns
const RE_BULLET_MARKER = /^\s*[-*•▪◦·+]\s/;
const RE_NUMBERED_MARKER = /^\s*\d+[.)]\s/;

// Table detection patterns
const RE_PIPE = /\|/;
const RE_TABLE_GAP = / {2,}/;

// Quote detection pattern ("> text" and markdown-style ">text").
const RE_QUOTE = /^>\s?/;

// Chapter detection pattern
const RE_CHAPTER = /^chapter\s+\d+/i;

// Front-matter byline/date patterns (cover-page metadata — never invented).
// Author detection is limited to explicit markers because a bare capitalized
// line is indistinguishable from a heading.
const RE_BYLINE_MARKER =
  /^(?:by|author|written by|prepared by|authored by|submitted by|presented by|edited by|translated by|compiled by)\s*:?\s+(.+)$/i;
const RE_DATE_MARKER = /^(?:date|dated|published)\s*:?\s*(.+)$/i;
const RE_STANDALONE_DATE =
  /^(?:'?\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{2,4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{2,4}|\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})$/i;

// ---------------------------------------------------------------
// TITLE DETECTION
// ---------------------------------------------------------------

function looksLikeATitle(line: string, followingLine: string | null): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (trimmed.length > 120) return false;

  // A single-hash Markdown H1 ("# Kubernetes Interview Notes") is the document
  // title: strip the marker and apply the normal title heuristics. Deeper ATX
  // headings (## / ###) are section headings, never titles.
  const atx = trimmed.match(/^#\s+(.+)$/);
  if (atx) {
    const rest = atx[1].trim();
    if (!rest || rest.length > 120) return false;
    return looksLikeATitle(rest, followingLine);
  }

  // A single-word section label ("Introduction", "Methodology", "Results")
  // or a chapter line ("CHAPTER 1", "Chapter 2") is a heading, never a title.
  if (RE_SECTION_LABEL.test(trimmed) || RE_CHAPTER.test(trimmed)) return false;

  // Runs of 2+ spaces indicate aligned table formatting, not a title.
  if (RE_TABLE_GAP.test(trimmed)) return false;

  const isAllCaps = RE_ALL_CAPS.test(trimmed);
  const isTitleCase = RE_TITLE_CASE.test(trimmed);
  const hasSentencePunctuation = RE_SENTENCE_PERIOD.test(trimmed);
  const hasExclamation = RE_SENTENCE_EXCLAMATION.test(trimmed);
  const hasQuestion = RE_SENTENCE_QUESTION.test(trimmed);

  // A title is typically short, not a full sentence, and either all-caps or title-case
  const isShortAndStructured = trimmed.length < 80 && (!hasSentencePunctuation || isAllCaps);
  const looksLikeAHeading = RE_NUMBERED_HEADING.test(trimmed) || RE_HEADING_MARKDOWN.test(trimmed);

  if (looksLikeAHeading) return false;

  // If the line has a sentence ending and is long enough, it's probably body text
  if (hasSentencePunctuation && trimmed.length > 60) return false;

  // If the following line is a paragraph (longer, normal sentence), this is likely a title
  if (followingLine) {
    const nextTrimmed = followingLine.trim();
    if (nextTrimmed && nextTrimmed.length > 40 && !RE_NUMBERED_HEADING.test(nextTrimmed) && !RE_HEADING_MARKDOWN.test(nextTrimmed)) {
      // Next line looks like body text — this line is likely a title
      return isShortAndStructured || isTitleCase || isAllCaps;
    }
  }

  return isShortAndStructured || isTitleCase || isAllCaps;
}

// ---------------------------------------------------------------------------
// HEADING DETECTION
// ---------------------------------------------------------------------------

function parseHeadingLevel(line: string): 1 | 2 | 3 {
  // Markdown style ## Heading — level from hash count (capped at H3)
  const m1 = line.match(RE_HEADING_MARKDOWN);
  if (m1) {
    const hashes = m1[0].trim().length;
    return (hashes >= 3 ? 3 : hashes) as 1 | 2 | 3;
  }

  // Numbered: "1. Introduction" → H1, "1.1 Background" → H2, "1.1.1 Research" → H3
  const m2 = line.match(RE_NUMBERED_HEADING_DETAILED);
  if (m2) {
    const dots = (m2[0].match(/\./g) || []).length;
    if (dots === 0) return 1;
    if (dots === 1) return 2;
    if (dots >= 2) return 3;
    return 1;
  }

  // All-caps short line
  if (RE_ALL_CAPS_SHORT.test(line.trim()) && line.trim().length < 80 && line.trim().length > 3) {
    return 2;
  }

  return 1;
}

// Strip leading symbols/emoji ("⭐ Final ..." → "Final ...") so heading
// classification sees the words, not the decoration.
function stripLeadingSymbols(s: string): string {
  return s.replace(/^[^\w]+/, '').trim();
}

// ---------------------------------------------------------------------------
// MARKDOWN SYNTAX HELPERS
// ATX headings ("# Foo"), fenced code blocks (```text / ```yaml / ```) and
// horizontal rules ("---") are stripped so the rendered PDF never shows raw
// Markdown markers — only real styled structure.
// ---------------------------------------------------------------------------

const RE_ATX_MARKER = /^#{1,6}\s+/;

function stripMarkdownHeadingMarker(s: string): string {
  return s.replace(RE_ATX_MARKER, '').trim();
}

// Fence openers/closers: ``` or ~~~, optionally followed by a language tag.
const RE_FENCE_OPEN = /^(`{3,}|~{3,})[ \t]*([A-Za-z0-9_+-]*)[ \t]*$/;
const RE_FENCE_CLOSE = /^(`{3,}|~{3,})[ \t]*$/;

function isFenceLine(line: string): boolean {
  const t = line.trim();
  return RE_FENCE_OPEN.test(t) || RE_FENCE_CLOSE.test(t);
}

// Collect a fenced code block starting at `start`. Preserves every interior
// line verbatim (indentation + line breaks). Returns null when the line is not
// a fence opener. If the fence never closes, the remainder is consumed so the
// opener marker is never leaked as prose.
function collectFencedBlock(lines: string[], start: number, max = 500): { lines: string[]; count: number; lang: string } | null {
  const m = lines[start].trim().match(RE_FENCE_OPEN);
  if (!m) return null;
  const lang = (m[2] || '').toLowerCase();
  const out: string[] = [];
  let i = start + 1;
  while (i < lines.length && out.length < max) {
    const raw = lines[i];
    if (RE_FENCE_CLOSE.test(raw.trim())) {
      i++;
      return { lines: out, count: i - start, lang };
    }
    out.push(raw);
    i++;
  }
  return { lines: out, count: i - start, lang };
}

// A fenced block is rendered as a diagram when its content looks like ASCII art
// (box/arrow cores, or a stack of repeated / prefix-shared labels); otherwise it
// is a plain monospace code block.
function fencedContentLooksLikeDiagram(lines: string[]): boolean {
  const ls = lines.map((l) => l.trim()).filter(Boolean);
  if (!ls.length) return false;
  if (ls.some((l) => isDiagramCoreLine(l))) return true;
  if (ls.length >= 2) {
    const counts = new Map<string, number>();
    for (const l of ls) counts.set(l, (counts.get(l) || 0) + 1);
    if (Math.max(...counts.values()) >= 2) return true;
    const first = ls[0];
    let prefix = first.length;
    for (const l of ls.slice(1)) {
      let k = 0;
      while (k < Math.min(prefix, l.length) && first[k] === l[k]) k++;
      prefix = k;
    }
    if (prefix >= 4) return true;
  }
  return false;
}

// A standalone "---" / "***" / "___" line is a Markdown horizontal rule. It is
// skipped (never rendered) unless it sits next to diagram box/arrow lines,
// where it is a connector that diagram detection must keep.
function isHorizontalRule(line: string, prevLine: string | null, nextLine: string | null): boolean {
  const t = line.trim();
  if (!/^(-{3,}|\*{3,}|_{3,})$/.test(t)) return false;
  const prev = prevLine ? prevLine.trim() : null;
  const next = nextLine ? nextLine.trim() : null;
  // A `---` is only diagram content when BOTH neighbors are diagram-ish (a line
  // inside a box). If one side is prose/a heading/a blank, it is a markdown
  // horizontal rule — e.g. `...diagram...` / `---` / `35. DaemonSet`.
  if (prev && next && isDiagramCoreLine(prev) && isDiagramCoreLine(next)) return false;
  return true;
}

// Numbered-line heading signals: "1. Introduction" (heading) vs "1. First,
// gather the materials" or "1. Open the app" (list item). Uses content shape
// (capitalization, length, sentence punctuation), imperative verbs, question
// phrasing, and the following line to decide. Hierarchical numbering (1.1,
// 1.1.1) is treated as a heading outright — numbered lists almost never use
// dotted numbers.
function numberedItemIsHeadingLike(content: string): boolean {
  if (!content) return false;
  const raw = stripLeadingSymbols(content);
  if (!raw || raw.length > 90) return false;
  // Drop trailing sentence punctuation, but remember question phrasing.
  const wasQuestion = /[?]$/.test(raw);
  const stripped = raw.replace(/[.!?]+$/, '').trim();
  if (!stripped) return false;
  // Lowercase start → list item ("1. apples")
  if (/^[a-z]/.test(stripped)) return false;
  // Imperative instruction → list item ("1. Open the app")
  if (RE_IMPERATIVE_START.test(stripped)) return false;
  // All-caps content ("1. INSTALLATION") → heading
  if (
    stripped.length > 2 &&
    stripped === stripped.toUpperCase() &&
    /^[A-Z0-9][A-Z0-9\s&.\-:,']+$/.test(stripped)
  ) {
    return true;
  }
  // Question phrasing ("1. What is Kubernetes?", "1. Why Do We Need It?") →
  // heading when short ("1. What color is it?" stays a list item if long).
  if (wasQuestion && /^(what|why|how|when|where|who|which|is|are|can|could|do|does|should|will|would|did)\b/i.test(stripped)) {
    return stripped.length <= 70;
  }
  // Multi-word Title Case ("1. Research Questions", "1. Section Number 1") → heading
  if (/^[A-Z][a-z]+(\s[A-Z][a-z]+){1,5}(\s\d+)?$/.test(stripped)) return true;
  // "X vs Y" comparisons ("1. Kubernetes vs Docker", "1. Desired State vs Actual
  // State") → heading when short — the lowercase "vs" breaks Title-Case rules.
  if (/^[A-Z][A-Za-z0-9 &.,'\-]+ vs [A-Za-z]/.test(stripped) && stripped.length <= 40) return true;
  // Mixed Title + ALL-CAPS acronym ("Kubernetes YAML", "Ingress TLS") → heading
  if (/^[A-Z][a-z]+(\s+[A-Z]{2,}){1,3}$/.test(stripped) && stripped.length <= 40) return true;
  // ALL-CAPS acronym + Title ("API Server", "HPA Controller") → heading
  if (/^[A-Z]{2,}(\s+[A-Z][a-z]+){1,3}$/.test(stripped) && stripped.length <= 40) return true;
  // Single capitalized word → heading only if it is a section-style noun
  // ("Introduction", "Methods", "Results") — "Apples"/"Oranges" are list items.
  if (/^[A-Z][a-z]+$/.test(stripped)) return RE_HEADING_NOUN_START.test(stripped);
  // Mixed case that starts with a known section noun, kept short
  if (RE_HEADING_NOUN_START.test(stripped)) return stripped.length <= 50;
  return false;
}

function looksLikeNumberedHeading(line: string, followingLine: string | null): boolean {
  const trimmed = line.trim();
  // Hierarchical "1.1 Background" / "1.1.1 Research Questions" → heading
  const mh = trimmed.match(RE_HIERARCHICAL_NUMBER);
  if (mh) return mh[2].length <= 100;
  // Single-level "1. Introduction"
  const m = trimmed.match(RE_SINGLE_LEVEL_NUMBER);
  if (!m) return false;
  const content = m[2];
  // Strong signal: a numbered topic followed immediately by a semantic label
  // ("4. Pod" → "Definition") is a section heading even for single-word topics
  // like "Pod" / "Node" / "ReplicaSet" that would otherwise stay list items.
  if (followingLine && matchSemanticLabel(followingLine.trim())) {
    return content.length <= 40;
  }
  if (!numberedItemIsHeadingLike(content)) return false;
  // Surrounding-content signal: if the next line continues a numbered run, the
  // run is a heading outline only if the next item is also heading-like.
  if (followingLine) {
    const next = followingLine.trim();
    if (RE_NUMBERED_MARKER.test(next)) {
      const nm = next.match(RE_SINGLE_LEVEL_NUMBER);
      if (nm && !numberedItemIsHeadingLike(nm[2])) return false;
    }
  }
  return true;
}

function isHeadingCandidate(line: string, followingLine: string | null, prevLine: string | null): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 120) return false;
  const norm = stripLeadingSymbols(trimmed).replace(/:$/, '').trim();
  if (!norm) return false;

  // Bullet markers are never headings.
  if (RE_BULLET_MARKER.test(trimmed)) return false;

  // A numbered line is a heading only when its content looks heading-like
  // ("1. Introduction") — otherwise it is a numbered list item.
  const isNumbered = RE_NUMBERED_MARKER.test(trimmed);
  if (isNumbered) {
    return looksLikeNumberedHeading(trimmed, followingLine);
  }

  // Skip if it looks like a list item — but allow hierarchical numbered
  // headings ("2.1 Participants" right after "2. Methods") through.
  if (prevLine) {
    const p = prevLine.trim();
    const prevIsMarker = RE_BULLET_MARKER.test(p) || RE_NUMBERED_MARKER.test(p);
    if (prevIsMarker && !RE_HIERARCHICAL_NUMBER.test(trimmed)) return false;
  }

  // Markdown headings
  if (RE_HEADING_MARKDOWN.test(trimmed)) return true;

  // Numbered headings: hierarchical "1.1" / "1.1.1" always; single-level "1."
  // only when the content looks like a heading rather than a list item.
  if (RE_HIERARCHICAL_NUMBER.test(trimmed)) return true;
  if (RE_SINGLE_LEVEL_NUMBER.test(trimmed) || /^\d+\.\s/.test(trimmed)) {
    return looksLikeNumberedHeading(trimmed, followingLine);
  }

  // All-caps short line (likely a heading)
  if (RE_ALL_CAPS_SHORT.test(norm) && norm.length < 80 && norm.length > 3) {
    // But not if the following line is a long paragraph
    if (followingLine) {
      const next = followingLine.trim();
      if (next.length > 60) return false;
    }
    return true;
  }

  // A short "section label" line ("Methodology", "Methodology:", "Results",
  // "Summary") is a heading, never a paragraph or title.
  if (RE_SECTION_LABEL.test(norm) && norm.length <= 60) return true;

  // A Title-Case line (Introduction, Results, Main Findings, Section One, …)
  // is almost always a heading — whether it stands alone or introduces a body
  // paragraph, list, or table on the next line. Also matches headings with
  // trailing numbers like "Section Number 1" or "Part 3" and hyphenated words
  // like "One-Line Summary".
  const singleWord = !/\s/.test(norm) && !/-/.test(norm);
  if (singleWord) {
    // A single capitalized word is ambiguous ("Before", "After", "Pod" can all
    // be diagram labels or lead-ins). It is a heading only when it is a
    // section-style noun ("Background", "Overview") or it introduces a long
    // body paragraph on the next line ("Research" followed by prose).
    if (RE_HEADING_NOUN_START.test(norm)) return norm.length <= 30;
    if (followingLine) {
      const next = followingLine.trim();
      if (next.length > 60 && /[.!?]/.test(next)) return true;
    }
    return false;
  }
  // Multi-word headings must be Title-Case ("Main Findings", "One-Line Summary",
  // "Section Number 1") — a lowercase line that merely ends with a period
  // ("monitor containerized applications.") is prose, never a heading.
  if (
    /^[A-Z][A-Za-z-]+(\s[A-Z][a-z]+){0,4}$/.test(norm) ||
    (/^[A-Z][a-z]+(\s[A-Z][a-z]+){0,4}(\s\d+)?$/.test(norm) && norm.length <= 60)
  ) {
    if (norm.length >= 3 && norm.length <= 60) return true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// LIST DETECTION
// ---------------------------------------------------------------------------

function isBulletMarker(line: string): boolean {
  return RE_BULLET_MARKER.test(line);
}

function isNumberedMarker(line: string): boolean {
  return RE_NUMBERED_MARKER.test(line);
}

function parseListItemContent(line: string): string {
  const m = line.match(RE_BULLET_MARKER);
  if (m) return line.substring(m[0].length).trim();
  const n = line.match(RE_NUMBERED_MARKER);
  if (n) return line.substring(n[0].length).trim();
  return line.trim();
}

function detectListStructure(lines: string[]): { type: 'bullet_list' | 'numbered_list'; items: string[] } | null {
  let listKind: 'bullet_list' | 'numbered_list' | null = null;
  const items: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }

    if (isBulletMarker(line)) {
      if (listKind === null) listKind = 'bullet_list';
      items.push(parseListItemContent(line));
      i++;
      // Collect nested bullet items (indented)
      while (i < lines.length) {
        const next = lines[i].trim();
        if (!next) break;
        if (isBulletMarker(next) || isNumberedMarker(next)) break;
        // Check indentation for continuation
        const indent = next.slice(0, 4);
        if (indent !== '    ' && !/^\s*\d+[.)]/.test(next)) break;
        items.push(parseListItemContent(next));
        i++;
      }
      continue;
    }

    if (isNumberedMarker(line)) {
      if (listKind === null) listKind = 'numbered_list';
      items.push(parseListItemContent(line));
      i++;
      // Collect nested numbered items
      while (i < lines.length) {
        const next = lines[i].trim();
        if (!next) break;
        if (isBulletMarker(next) || isNumberedMarker(next)) break;
        const indent = next.slice(0, 4);
        if (indent !== '    ' && !/^\s*\d+[.)]/.test(next)) break;
        items.push(parseListItemContent(next));
        i++;
      }
      continue;
    }

    i++;
  }

  if (!items.length || listKind === null) return null;
  return { type: listKind, items };
}

// ---------------------------------------------------------------------------
// TABLE DETECTION
// ---------------------------------------------------------------------------

function isMarkdownSeparatorRow(line: string): boolean {
  const t = line.trim();
  if (!t.includes('-')) return false;
  return /^[|:-\s]+$/.test(t) && /---/.test(t);
}

function looksLikeTable(lines: string[]): boolean {
  if (lines.length < 2) return false;

  // Check if first line has | delimiters
  const first = lines[0].trim();
  if (!first.includes('|')) return false;

  // Markdown style: header row + separator row (|---|---|)
  const second = lines[1].trim();
  if (isMarkdownSeparatorRow(second)) {
    const pipeCount = (first.match(/\|/g) || []).length;
    return pipeCount >= 2 && pipeCount <= 8;
  }

  // Plain pipe-separated table: every line must contain | and the number of
  // pipes must be consistent across lines (2..8 pipes each).
  let pipeCount: number | null = null;
  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    const pipes = (lines[i].match(/\|/g) || []).length;
    if (pipes < 2 || pipes > 8) return false;
    if (pipeCount === null) pipeCount = pipes;
    else if (pipes !== pipeCount) return false;
  }
  return true;
}

function splitPipeRow(line: string): string[] {
  const t = line.trim();
  const trimmed = t.replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function parseTable(lines: string[]): { headers: string[]; rows: string[][] } | null {
  if (lines.length < 2 || !lines[0].trim().includes('|')) return null;

  const headers = splitPipeRow(lines[0]);
  if (headers.length < 2) return null;

  let dataStart = 1;
  if (lines.length > 1 && isMarkdownSeparatorRow(lines[1].trim())) {
    dataStart = 2;
  }

  const rows: string[][] = [];
  for (let i = dataStart; i < lines.length; i++) {
    const cells = splitPipeRow(lines[i]);
    if (cells.length < headers.length) continue;
    const row: string[] = [];
    for (let j = 0; j < headers.length; j++) {
      row.push(j < cells.length ? cells[j] : '');
    }
    rows.push(row);
  }

  if (rows.length === 0) return null;

  return { headers, rows };
}

// ---------------------------------------------------------------------------
// ALIGNED (WHITESPACE) TABLE DETECTION
// ---------------------------------------------------------------------------

// Detect "simple aligned" text tables where columns are separated by runs of
// 2+ spaces and line up across rows, e.g.:
//
//   Name       Age    City
//   John       25     New York
//   Jane       30     London
//
// Returns a table only when the alignment is consistent across the whole
// block, so ordinary paragraphs (single-space prose) are never converted.

function detectAlignedTable(block: string[]): { headers: string[]; rows: string[][] } | null {
  if (block.length < 2) return null;

  const rows: string[][] = [];
  const colStarts: number[][] = [];

  for (const raw of block) {
    const line = raw.replace(/^\s+|\s+$/g, '');
    if (!line) return null;

    // Split into cells on runs of 2+ spaces.
    const parts = line.split(RE_TABLE_GAP);
    if (parts.some((p) => p.length === 0)) return null;

    const cells: string[] = [];
    const starts: number[] = [];
    let searchFrom = 0;
    for (const part of parts) {
      const at = line.indexOf(part, searchFrom);
      if (at < 0) return null;
      starts.push(at);
      cells.push(part.trim());
      searchFrom = at + part.length;
    }
    if (cells.length < 2) return null;
    rows.push(cells);
    colStarts.push(starts);
  }

  const colCount = rows[0].length;
  if (colCount < 2 || colCount > 8) return null;
  if (!rows.every((r) => r.length === colCount)) return null;

  // Column alignment: column k must start at nearly the same offset across
  // every row (tolerance of 1 char). Wrapped prose never aligns this tightly.
  for (let k = 1; k < colCount; k++) {
    const offsets = colStarts.map((s) => s[k]);
    const min = Math.min(...offsets);
    const max = Math.max(...offsets);
    if (max - min > 1) return null;
  }

  // Cell sanity: a real cell is a short fragment, not a sentence or long prose.
  for (const r of rows) {
    if (r.some((c) => c.length > 50)) return null;
    // A cell that is a full sentence (ends with .!? and is long) is prose.
    if (r.some((c) => /^[A-Za-z][^.!?\n]*[.!?]$/.test(c) && c.length > 15)) return null;
  }

  // Header row must look like a header (short cells).
  const headers = rows[0];
  if (headers.some((c) => c.length > 40)) return null;

  return { headers, rows: rows.slice(1) };
}

// Collect consecutive non-blank lines starting at `start` that could belong to
// an aligned table block: stops at blank lines, list markers, quotes, markdown
// headings, and pipe-separated lines (handled separately).
function collectAlignedTableBlock(lines: string[], start: number, max = 20): string[] {
  const out: string[] = [];
  let i = start;
  while (i < lines.length && out.length < max) {
    const t = lines[i].trim();
    if (!t) break;
    if (RE_BULLET_MARKER.test(t) || RE_NUMBERED_MARKER.test(t)) break;
    if (isQuoteLine(t) || RE_HEADING_MARKDOWN.test(t)) break;
    if (t.includes('|')) break;
    out.push(t);
    i++;
  }
  return out;
}

// ---------------------------------------------------------------------------
// QUOTE DETECTION
// ---------------------------------------------------------------------------

function isQuoteLine(line: string): boolean {
  const t = line.trim();
  return RE_QUOTE.test(t);
}

function extractQuoteContent(line: string): string {
  const t = line.trim();
  // Strip the leading ">" (and any whitespace after it) from the LINE itself,
  // not from the regex match — matching on the match array would drop the
  // entire quote body.
  return t.replace(/^>\s*/, '').trim();
}

// ---------------------------------------------------------------------------
// CHAPTER DETECTION
// ---------------------------------------------------------------------------

function isChapterLine(line: string): boolean {
  const t = line.trim();
  return RE_CHAPTER.test(t);
}

// ---------------------------------------------------------------------------
// REFERENCES DETECTION
// ---------------------------------------------------------------------------

function looksLikeReferencesSection(lines: string[], fromIndex: number): boolean {
  if (fromIndex >= lines.length) return false;
  const line = lines[fromIndex].trim();
  if (!line || line.length > 80) return false;
  const lower = line.toLowerCase();
  if (!(lower.includes('references') || lower.includes('bibliography') || lower.includes('works cited'))) {
    return false;
  }
  // Only treat short, heading-like lines as a references header, so a
  // paragraph that merely mentions "references" is not split.
  const markdownMatch = line.match(RE_HEADING_MARKDOWN);
  const stripped = markdownMatch ? line.slice(markdownMatch[0].length).trim() : line;
  const noPunctuation = RE_SENTENCE_PERIOD.test(stripped) || stripped.endsWith(':');
  return stripped.length <= 60 || noPunctuation;
}

// ---------------------------------------------------------------------------
// SEMANTIC LABEL DETECTION
// "Definition", "Simple Explanation", "Example", "Interview Answer",
// "Remember", "Easy Memory Trick", ... — these are emphasized inline labels,
// never headings (they do not appear in the outline / TOC and are never
// numbered). A trailing colon is allowed ("Example:", "Common uses:").
// ---------------------------------------------------------------------------

const SEMANTIC_LABELS = new Set([
  'definition',
  'simple explanation',
  'example',
  'interview answer',
  'important relationship',
  'remember',
  'easy memory trick',
  'easy difference',
  'easy explanation',
  'common uses',
  'common use',
  'common examples',
  'common example',
  'important commands',
  'important fields',
  'important components',
  'important component',
  'important',
  'key point',
  'note',
  'tip',
  'warning',
  'caution',
  'summary',
  'conclusion',
  'request',
  'limit',
  'label',
  'selector',
  'command',
]);

function matchSemanticLabel(line: string): string | null {
  const t = line.trim().replace(/^[\s\-*•◦]+/, '').replace(/:\s*$/, '').replace(/\.$/, '').trim();
  if (!t) return null;
  if (SEMANTIC_LABELS.has(t.toLowerCase())) return t;
  return null;
}

// ---------------------------------------------------------------------------
// CODE / YAML BLOCK DETECTION
// YAML resources ("apiVersion: apps/v1", "spec:", "- name: nginx") and shell
// commands ("kubectl get pods") are rendered as monospace blocks that preserve
// every line break and indentation. Detection is conservative: a line must be
// a short "key: <primitive value>" / dash item / known command to be code.
// ---------------------------------------------------------------------------

const RE_YAML_VALUE = /^(?:$|[-+.\d]+$|"[^"]*"$|'[^']*'$|[A-Za-z0-9_./~:@-]+$)/;

function isYamlLikeLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 80) return false;
  const m = t.match(/^([a-zA-Z][a-zA-Z0-9_.-]*):\s*(.*)$/);
  // A bare key ("spec:") has no value and never STARTS a code block — but see
  // collectCodeBlock, where bare keys continue an already-open YAML block.
  if (m && m[2].trim() && RE_YAML_VALUE.test(m[2].trim())) return true;
  const dm = t.match(/^-\s+([a-zA-Z][a-zA-Z0-9_.-]*):\s*(.*)$/);
  if (dm && dm[2].trim() && RE_YAML_VALUE.test(dm[2].trim())) return true;
  return false;
}

const RE_COMMAND_START =
  /^(kubectl|docker|docker-compose|npm|yarn|npx|pip|python|node|git|curl|wget|ssh|helm|grep|ls|cat|ps|kill|systemctl|apt|brew|cargo|go |mvn|gradle|terraform|sed|awk|find|touch|mkdir|rm)\b/;

function isCommandLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 60) return false;
  // A sentence that merely starts with a command word ("kubectl is the
  // command-line tool used to …") is prose, not a command.
  if (/[.!?]$/.test(t)) return false;
  if (/\s(is|are|was|were|used|can|cannot|should|will|has|have)\s/.test(t)) return false;
  return RE_COMMAND_START.test(t);
}

function collectCodeBlock(lines: string[], start: number, max = 80): { lines: string[]; count: number } | null {
  const out: string[] = [];
  let i = start;
  while (i < lines.length && out.length < max) {
    const raw = lines[i];
    const t = raw.trim();
    if (!t) break;
    if (isFenceLine(t)) break;
    if (isQuoteLine(t)) break;
    if (RE_HEADING_MARKDOWN.test(t)) break;
    if (isHorizontalRule(t, lines[i - 1] ? lines[i - 1].trim() : null, lines[i + 1] ? lines[i + 1].trim() : null)) break;
    if (isYamlLikeLine(t)) { out.push(raw); i++; continue; }
    if (isCommandLine(t)) { out.push(raw); i++; continue; }
    // Plain YAML dash item ("- nginx") continues a block already in progress.
    if (out.length && /^-\s+[A-Za-z0-9_./:@~-]+$/.test(t)) { out.push(raw); i++; continue; }
    // Bare YAML key ("spec:", "metadata:") continues a block already in progress
    // (it never starts one — a lone "Before:" is a lead-in label, not code).
    // Checked BEFORE the semantic-label break so "selector:" inside YAML is not
    // mistaken for a "Selector" label.
    if (out.length && /^[\s-]*[a-zA-Z][a-zA-Z0-9_.-]*:\s*$/.test(t)) { out.push(raw); i++; continue; }
    if (matchSemanticLabel(t)) break;
    break;
  }
  if (!out.length) return null;
  const hasYaml = out.some((l) => isYamlLikeLine(l.trim()));
  const hasCmd = out.some((l) => isCommandLine(l.trim()));
  if (!hasYaml && !hasCmd) return null;
  return { lines: out, count: out.length };
}

// ---------------------------------------------------------------------------
// ASCII DIAGRAM DETECTION
// Box-drawing trees, "label | v label" flows, arrow mappings ("A → B"),
// and stacks of repeated box labels are preserved as monospace blocks.
// ---------------------------------------------------------------------------

const RE_BOX_CHAR = /[│├└┌┐┘─▀▄█]/;
const RE_ARROW_CHAR = /[→↓↑←↔➜]/;

function isDiagramCoreLine(line: string): boolean {
  const t = line.trim();
  if (RE_BOX_CHAR.test(t)) return true;
  if (RE_ARROW_CHAR.test(t)) return true;
  if (/^[|v^<>+*=-]{1,3}$/.test(t)) return true;
  if (/^->+$/.test(t) || /^\+-+$/.test(t) || /^`-+$/.test(t) || /^\.{2,}$/.test(t)) return true;
  if (/^[+`|]\s*-+/.test(t)) return true;
  return false;
}

// A short, non-sentence, non-lead-in line that can act as a diagram box label.
function isDiagramLabelLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 36) return false;
  if (t.includes('  ')) return false; // aligned multi-column → likely a table
  if (t.endsWith(':')) return false;  // lead-in ("Normal traffic:") stays a paragraph
  if (/^[-*•]/.test(t)) return false; // list marker
  if (/^\s*\d+[.)]/.test(t)) return false; // numbered heading/list ("31. Startup Probe")
  if (matchSemanticLabel(t)) return false;
  return true;
}

function collectDiagramBlock(lines: string[], start: number, max = 60): { lines: string[]; count: number } | null {
  const out: string[] = [];
  let i = start;
  let prevCore = false;
  while (i < lines.length && out.length < max) {
    const raw = lines[i];
    const t = raw.trim();
    if (!t) break;
    if (isFenceLine(t)) break;
    if (isQuoteLine(t)) break;
    if (matchSemanticLabel(t)) break;
    if (RE_HEADING_MARKDOWN.test(t)) break;
    if (isHorizontalRule(t, lines[i - 1] ? lines[i - 1].trim() : null, lines[i + 1] ? lines[i + 1].trim() : null)) break;
    if (isDiagramCoreLine(t)) {
      out.push(raw);
      i++;
      prevCore = true;
      continue;
    }
    if (isDiagramLabelLine(t) && (prevCore || (i + 1 < lines.length && isDiagramCoreLine(lines[i + 1].trim())))) {
      out.push(raw);
      i++;
      prevCore = false;
      continue;
    }
    break;
  }
  if (out.length < 2) return null;
  if (!out.some((l) => isDiagramCoreLine(l.trim()))) return null;
  return { lines: out, count: out.length };
}

// ---------------------------------------------------------------------------
// SHORT-LINE RUN CLASSIFICATION
// Consecutive short non-sentence lines ("Start containers", "Stop containers")
// that are not lists/tables/code/diagrams become bullet lists; runs of repeated
// or prefix-shared labels become diagrams; runs of pure Title-Case noun phrases
// become headings.
// ---------------------------------------------------------------------------

function collectShortLineRun(lines: string[], start: number, max = 40): { lines: string[]; count: number } | null {
  const out: string[] = [];
  let i = start;
  while (i < lines.length && out.length < max) {
    const raw = lines[i];
    const t = raw.trim();
    if (!t || t.length < 2 || t.length > 40) break;
    if (/[.!?]$/.test(t)) break;
    if (t.endsWith(':')) break;
    if (matchSemanticLabel(t)) break;
    if (isQuoteLine(t)) break;
    if (isFenceLine(t)) break;
    if (isDiagramCoreLine(t)) break;
    if (RE_HEADING_MARKDOWN.test(t)) break;
    if (isHorizontalRule(t, lines[i - 1] ? lines[i - 1].trim() : null, lines[i + 1] ? lines[i + 1].trim() : null)) break;
    if (isBulletMarker(t) || isNumberedMarker(t)) break;
    if (isYamlLikeLine(t) || isCommandLine(t)) break;
    if (t.includes('|')) break;
    if (/^Q\d+[.)]\s/i.test(t)) break;
    out.push(t);
    i++;
  }
  if (out.length < 2) return null;
  return { lines: out, count: out.length };
}

function classifyShortLineRun(lines: string[]): 'list' | 'diagram' | 'headings' {
  if (lines.some((l) => isDiagramCoreLine(l))) return 'diagram';
  // Repeated labels → stacked boxes ("Backend Pod / Backend Pod / Backend Pod").
  const counts = new Map<string, number>();
  for (const l of lines) counts.set(l, (counts.get(l) || 0) + 1);
  if (Math.max(...counts.values()) >= 2) return 'diagram';
  // Shared prefix across all lines → repeated label boxes ("Pod 1", "Pod 2").
  const first = lines[0];
  let prefixLen = first.length;
  for (const l of lines.slice(1)) {
    let k = 0;
    while (k < Math.min(prefixLen, l.length) && first[k] === l[k]) k++;
    prefixLen = k;
  }
  if (prefixLen >= 4) return 'diagram';
  // All strict Title-Case noun phrases → headings ("Architecture", "Application Flow").
  const isTitleCase = (l: string) => /^[A-Z][a-z]+(\s[A-Z][a-z]+){0,3}$/.test(l);
  if (lines.every(isTitleCase) && !lines.some((l) => l.length > 25)) return 'headings';
  return 'list';
}

// ---------------------------------------------------------------------------
// FRONT-MATTER DETECTION (author/date for the cover page)
// ---------------------------------------------------------------------------

// Scan the lines immediately after the title for an author and a date. Only
// information already present in the document is used — nothing is invented.
// Author detection is deliberately limited to explicit byline markers ("By
// John Smith", "Author: …") because a bare capitalized line ("Market Overview")
// is indistinguishable from a heading. Detected lines are added to `skip` so
// they are not repeated as body content (they live on the cover / in the
// metadata byline instead).
function detectFrontMatter(
  lines: string[],
  titleEnd: number,
  subtitle: string
): { author: string; date: string; skip: Set<number> } {
  const skip = new Set<number>();
  let author = '';
  let date = '';
  let nonEmptySeen = 0;
  const limit = Math.min(titleEnd + 14, lines.length);

  // Only scan front matter when a title was actually located in the text.
  if (titleEnd <= 0) return { author, date, skip };

  for (let i = titleEnd; i < limit && nonEmptySeen < 6; i++) {
    const s = lines[i].trim();
    if (!s) continue;
    if (subtitle && s === subtitle.trim()) continue;
    nonEmptySeen++;

    // Explicit "By …" / "Author: …" / "Written by …" marker.
    const bm = s.match(RE_BYLINE_MARKER);
    if (bm && !author) {
      const cleaned = bm[1].trim().replace(/[.;,]+$/, '');
      if (cleaned && cleaned.length <= 60) {
        author = cleaned;
        skip.add(i);
      }
      continue;
    }

    // Explicit "Date: …" / "Dated: …" marker.
    const dm = s.match(RE_DATE_MARKER);
    if (dm && !date) {
      const d = dm[1].trim().replace(/[.;,]+$/, '');
      if (d && d.length <= 30) {
        date = d;
        skip.add(i);
      }
      continue;
    }

    // Standalone date line ("January 5, 2026", "05.01.2026", "2026-01-05").
    if (!date && RE_STANDALONE_DATE.test(s) && s.length <= 30) {
      date = s;
      skip.add(i);
    }
  }

  return { author, date, skip };
}

// ---------------------------------------------------------------------------
// MAIN ENGINE
// ---------------------------------------------------------------------------

export function analyzeDocument(
  text: string,
  docType: DocType = 'general',
  options: AiOptions = { organize: true, headings: true, grammar: true, toc: true, lists: true, tables: false }
): { title: string; subtitle: string; author: string; date: string; sections: DocSection[] } {
  if (!text || !text.trim()) {
    return {
      title: 'Untitled Document',
      subtitle: '',
      author: '',
      date: '',
      sections: [],
    };
  }

  // Normalize line endings
  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  // --- Detect title ---
  let title = 'Untitled Document';
  let subtitle = '';
  let titleEnd = 0;

  for (let i = 0; i < lines.length; i++) {
    const followingLine = lines[i + 1] ?? null;
    const prevLine = lines[i - 1] ?? null;
    const line = lines[i];

    if (looksLikeATitle(line, followingLine)) {
      title = stripMarkdownHeadingMarker(line.trim());
      // Title should not be followed by a very long paragraph (would be body text)
      if (followingLine && followingLine.trim().length > 80) {
        title = '';
      } else {
        titleEnd = i + 1;
        break;
      }
    }
  }

  if (!title || title === 'Untitled Document') {
    // Fallback: guess from first meaningful line
    title = guessTitleFromTextFallback(text);
  }

  // --- Detect subtitle (first meaningful line after title that's short) ---
  const titleLines = title.split('\n').length;
  if (!titleEnd) {
    // Find title in lines and mark its position (markdown-aware: "# Title"
    // matches the stored stripped title).
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim() === title || stripMarkdownHeadingMarker(lines[i].trim()) === title) {
        titleEnd = i + 1;
        break;
      }
      if (lines[i].includes(title) && i > 0) {
        titleEnd = i + 1;
        break;
      }
    }
  }

  // Look for subtitle directly after the title — only the first non-empty line
  // qualifies, and only if it does not look like a heading. A subtitle is a
  // multi-word phrase; a short heading-like line means there is no subtitle.
  for (let i = titleEnd; i < Math.min(titleEnd + 3, lines.length); i++) {
    const s = lines[i].trim();
    if (!s) continue;
    // Byline/date marker lines ("By John Smith", "Date: 2026-01-05") and
    // standalone date lines are front-matter metadata, never subtitles.
    if (RE_BYLINE_MARKER.test(s) || RE_DATE_MARKER.test(s) || RE_STANDALONE_DATE.test(s)) continue;
    if (s.length < 5 || s.length >= 100) break;
    if (RE_HEADING_MARKDOWN.test(s) || /^\d+[.)]\s/.test(s) || RE_NUMBERED_HEADING_DETAILED.test(s)) break;
    if (RE_ALL_CAPS_SHORT.test(s) && s.length < 80) break;
    if (isHeadingCandidate(s, lines[i + 1] ?? null, lines[i - 1] ?? null)) break;
    // A subtitle is rarely a single word — single-word lines after a title are
    // far more likely to be the first section heading.
    if (!s.includes(' ')) break;
    subtitle = s;
    break;
  }

  // --- Front-matter author/date (for the optional cover page) ---
  const frontMatter = detectFrontMatter(lines, titleEnd, subtitle);
  const skipIndices = frontMatter.skip;

  // --- Parse all lines into blocks ---
  const sections: DocSection[] = [];
  let i = 0;

  // Skip title line(s) from parsing
  const skipLines = titleEnd > 0 ? titleEnd : 0;
  i = skipLines;

  // Track if we're in a list for continuation handling
  let inList: 'bullet_list' | 'numbered_list' | null = null;
  let listAccumulator: string[] = [];
  // Level of the most recent numbered heading — unnumbered Title-Case headings
  // that follow one (e.g. "ClusterIP" after "10. Service Types") become the
  // next level down instead of a flat H1.
  let lastNumberedLevel = 0;

  const flushList = () => {
    if (inList) {
      const items = listAccumulator.map((it: string) => it.trim()).filter(Boolean);
      if (items.length) {
        sections.push({ type: inList === 'bullet_list' ? 'bullet_list' : 'numbered_list', items });
      }
      inList = null;
      listAccumulator = [];
    }
  };

  const pushHeading = (level: number, content: string) => {
    // Markdown ATX markers are presentation, not content: "## Architecture"
    // becomes the heading "Architecture" (level 2 comes from parseHeadingLevel).
    const clean = stripMarkdownHeadingMarker(content);
    // A markdown heading whose text is a semantic label ("### Definition",
    // "## Interview Answer") is a styled semantic block, NOT a structural
    // heading — it must never appear in the TOC/outline.
    const label = matchSemanticLabel(clean);
    if (label && RE_ATX_MARKER.test(content)) {
      sections.push({ type: 'semantic_label', label });
      return;
    }
    let finalLevel = level;
    const numbered = /^\s*\d/.test(clean);
    if (!numbered && level === 1 && lastNumberedLevel >= 1 && !RE_HEADING_MARKDOWN.test(content)) {
      finalLevel = Math.min(3, lastNumberedLevel + 1);
    }
    if (numbered) lastNumberedLevel = Math.min(3, level);
    sections.push({ type: 'heading', level: finalLevel as 1 | 2 | 3, content: clean });
  };

  while (i < lines.length) {
    // Front-matter byline/date lines are represented in the metadata (cover +
    // title block) instead of the body.
    if (skipIndices.has(i)) {
      i++;
      continue;
    }

    const line = lines[i].trim();
    const followingLine = lines[i + 1] ? lines[i + 1].trim() : null;
    const prevLine = i > 0 ? lines[i - 1].trim() : null;

    if (!line) {
      // A blank line ends any in-progress list
      flushList();
      i++;
      continue;
    }

    // --- Markdown horizontal rules ("---", "***", "___") are skipped ---
    if (isHorizontalRule(line, prevLine, followingLine)) {
      flushList();
      i++;
      continue;
    }

    // --- Markdown fenced code blocks (```text / ```yaml / ```) ---
    // Consumed verbatim as ONE monospace block so fence markers never leak as
    // prose. Runs before quotes/labels so content inside fences is never parsed
    // as paragraphs, headings, or semantic labels.
    if (RE_FENCE_OPEN.test(line)) {
      const fenced = collectFencedBlock(lines, i);
      if (fenced) {
        flushList();
        const isCodeLang = /^(yaml|yml|json|bash|sh|shell|zsh|text|txt|plain|python|py|js|ts|go|sql|dockerfile|properties|ini|xml|html|css|javascript|typescript|java|cpp|c)$/.test(fenced.lang);
        const kind = !isCodeLang && fencedContentLooksLikeDiagram(fenced.lines) ? 'diagram' : 'code_block';
        sections.push({ type: kind, content: fenced.lines.join('\n') });
        i += fenced.count;
        continue;
      }
    }

    // --- Quotes ---
    if (isQuoteLine(line)) {
      flushList();
      sections.push({ type: 'quote', content: extractQuoteContent(line) });
      i++;
      continue;
    }

    // --- Semantic labels (Definition, Example, Interview Answer, ...) ---
    const label = matchSemanticLabel(line);
    if (label) {
      flushList();
      sections.push({ type: 'semantic_label', label });
      i++;
      continue;
    }

    // --- Pipe-table detection (consumed only when it is a real table) ---
    if (line.includes('|')) {
      const tableLines: string[] = [line];
      let k = i + 1;
      while (k < lines.length) {
        const next = lines[k].trim();
        if (!next) { k++; continue; }
        if (next.includes('|')) { tableLines.push(next); k++; }
        else break;
      }
      if (tableLines.length >= 2 && looksLikeTable(tableLines)) {
        const parsed = parseTable(tableLines);
        if (parsed) {
          flushList();
          sections.push({ type: 'table', headers: parsed.headers, rows: parsed.rows });
          i = k;
          continue;
        }
      }
      // Not a table — fall through (the line may be a diagram glyph / prose).
    }

    // --- Aligned (whitespace) table detection ---
    // Runs before heading detection so aligned header rows ("Name   Age   City")
    // are not consumed as headings, and before paragraph accumulation so table
    // lines are not merged into a single paragraph.
    {
      const block = collectAlignedTableBlock(lines, i);
      if (block.length >= 2) {
        const aligned = detectAlignedTable(block);
        if (aligned) {
          flushList();
          sections.push({ type: 'table', headers: aligned.headers, rows: aligned.rows });
          i += block.length;
          continue;
        }
      }
    }

    // --- ASCII diagram blocks (box-drawing trees, arrow flows) ---
    // Runs BEFORE code detection so a diagram label that is also a command word
    // ("kubectl" in a "kubectl | v API Server" flow) is not eaten as a command.
    const diagramBlock = collectDiagramBlock(lines, i);
    if (diagramBlock) {
      flushList();
      sections.push({ type: 'diagram', content: diagramBlock.lines.join('\n') });
      i += diagramBlock.count;
      continue;
    }

    // --- Code / YAML blocks (monospace, indentation preserved) ---
    const codeBlock = collectCodeBlock(lines, i);
    if (codeBlock) {
      flushList();
      sections.push({ type: 'code_block', content: codeBlock.lines.join('\n') });
      i += codeBlock.count;
      continue;
    }

    // --- Bullet / numbered list detection ---
    if (isBulletMarker(line) || isNumberedMarker(line)) {
      // A numbered line whose content looks like a heading ("1. Introduction",
      // "1.1 Background", "1. What is Kubernetes?") is a heading, not a list
      // item. Route it to heading handling so H1/H2/H3 hierarchy is preserved.
      if (isNumberedMarker(line) && !isBulletMarker(line) && looksLikeNumberedHeading(line, followingLine)) {
        flushList();
        pushHeading(parseHeadingLevel(line), line);
        i++;
        continue;
      }
      flushList();
      const isBullet = isBulletMarker(line);
      inList = isBullet ? 'bullet_list' : 'numbered_list';
      listAccumulator = [parseListItemContent(line)];
      i++;
      // Collect list items (including continuation lines and consecutive markers)
      while (i < lines.length) {
        const next = lines[i].trim();
        if (!next) break;
        // A different kind of marker (bullet vs numbered) ends the current list
        if (isBulletMarker(next) !== isBullet) {
          if (isBulletMarker(next) || isNumberedMarker(next)) break;
        }
        if (isBulletMarker(next) || isNumberedMarker(next)) {
          listAccumulator.push(parseListItemContent(next));
          i++;
          continue;
        }
        // A numbered heading-like line ends the list (e.g. "2.1 Participants"
        // or "2. Methods" after a bullet list) so it can become a heading.
        if (!isBullet && looksLikeNumberedHeading(next, lines[i + 1] ? lines[i + 1].trim() : null)) {
          break;
        }
        // Check if it's a continuation (indented or part of same list item)
        const indent = next.slice(0, 4);
        if (indent === '    ' || /^\s*\d+[.)]/.test(next) || /^[-*•]/.test(next)) {
          listAccumulator.push(parseListItemContent(next));
          i++;
        } else {
          break;
        }
      }
      continue;
    }

    // --- Short-line run → bullet list / diagram / headings ---
    // Consecutive short lines with no sentence punctuation ("Start containers",
    // "Stop containers", …). Classified by repetition / prefix (diagram boxes),
    // pure Title-Case noun phrases (headings), or anything else (bullet list).
    {
      const shortRun = collectShortLineRun(lines, i);
      if (shortRun) {
        const kind = classifyShortLineRun(shortRun.lines);
        if (kind === 'diagram') {
          flushList();
          sections.push({ type: 'diagram', content: shortRun.lines.join('\n') });
          i += shortRun.count;
          continue;
        }
        if (kind === 'headings') {
          flushList();
          for (const h of shortRun.lines) pushHeading(1, h);
          i += shortRun.count;
          continue;
        }
        flushList();
        sections.push({ type: 'bullet_list', items: shortRun.lines.slice() });
        i += shortRun.count;
        continue;
      }
    }

    // --- References / Bibliography / Works Cited detection ---
    // "References" / "Bibliography" / "Works Cited" headers become a heading
    // followed by numbered reference entries. Entries are never rewritten.
    // Checked before generic heading detection so the header is not consumed
    // as a plain heading without collecting its entries.
    if (looksLikeReferencesSection(lines, i)) {
      flushList();
      sections.push({ type: 'heading', level: 1, content: stripMarkdownHeadingMarker(line) });
      i++;
      const refs: string[] = [];
      // Skip up to one blank line right after the header
      while (i < lines.length && !lines[i].trim()) i++;
      while (i < lines.length) {
        const next = lines[i].trim();
        if (!next) break; // blank line ends the reference block
        // A new heading/table/list starts a new block
        if (isHeadingCandidate(next, lines[i + 1] ?? null, lines[i - 1] ?? null)) break;
        if (next.includes('|')) break;
        refs.push(next);
        i++;
      }
      if (refs.length) {
        sections.push({ type: 'numbered_list', items: refs });
      }
      continue;
    }

    // --- Heading detection ---
    if (isHeadingCandidate(line, followingLine, prevLine)) {
      flushList();
      pushHeading(parseHeadingLevel(line), line);
      i++;
      continue;
    }

    // --- Chapter detection (add as heading) ---
    if (isChapterLine(line)) {
      flushList();
      pushHeading(parseHeadingLevel(line), line);
      i++;
      continue;
    }

    // --- Standalone interview question ("Q1. What is Kubernetes?") ---
    if (/^Q\d+[.)]\s/i.test(line)) {
      flushList();
      sections.push({ type: 'paragraph', content: line });
      i++;
      continue;
    }

    // --- Accumulate into paragraph ---
    if (inList) {
      // Adding text while in a list — treat as continuation of current item
      listAccumulator.push(line);
      i++;
      continue;
    }

    // Start or continue a paragraph
    const paraLines: string[] = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (!next) {
        i++;
        break; // blank line ends paragraph
      }
      // Stop if we hit a heading candidate
      if (isHeadingCandidate(next, lines[i + 1] ?? null, lines[i - 1] ?? null)) break;
      // Stop if we hit a semantic label
      if (matchSemanticLabel(next)) break;
      // Stop if we hit a list marker
      if (isBulletMarker(next) || isNumberedMarker(next)) break;
      // Stop if we hit a markdown fence or horizontal rule
      if (isFenceLine(next) || isHorizontalRule(next, lines[i - 1] ? lines[i - 1].trim() : null, lines[i + 1] ? lines[i + 1].trim() : null)) break;
      // Stop if we hit a table pipe
      if (next.includes('|')) break;
      // Stop if a code/YAML block starts here
      if (isYamlLikeLine(next) || isCommandLine(next)) break;
      // Stop if a diagram line starts here
      if (isDiagramCoreLine(next)) break;
      // Stop if an aligned (whitespace) table starts here so its rows are not
      // merged into the paragraph.
      {
        const tblBlock = collectAlignedTableBlock(lines, i);
        if (tblBlock.length >= 2 && detectAlignedTable(tblBlock)) break;
      }
      // Stop if a new interview question starts here
      if (/^Q\d+[.)]\s/i.test(next)) break;
      // Stop if very short (could be a list item, label, or heading) — the line
      // is NOT consumed here so the outer loop re-classifies it.
      if (next.length < 3 || (next.length < 60 && !RE_SENTENCE_PERIOD.test(next))) break;
      paraLines.push(next);
      i++;
    }

    const paraContent = paraLines.join(' ').replace(/\s+/g, ' ').trim();
    if (paraContent) {
      sections.push({ type: 'paragraph', content: paraContent });
    }
  }

  // Flush any remaining list
  flushList();

  // --- Post-processing: if no sections detected, treat all as paragraphs ---
  if (!sections.length) {
    // Simple fallback: treat the whole text as paragraphs
    const paraGroups = normalized.split(/\n\n/).filter((g: string) => g.trim().length > 0);
    for (const g of paraGroups) {
      sections.push({ type: 'paragraph', content: g.trim() });
    }
    if (sections.length === 0) {
      sections.push({ type: 'paragraph', content: normalized.trim() });
    }
  }

  return { title, subtitle, author: frontMatter.author, date: frontMatter.date, sections };
}

// ---------------------------------------------------------------------------
// FALLBACK — pure local paragraph/list/table detection for any text
// ---------------------------------------------------------------------------

export function fallbackSectionsFromText(text: string): DocSection[] {
  if (!text || !text.trim()) return [];

  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  const sections: DocSection[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }

    // Markdown horizontal rules ("---", "***", "___") are skipped.
    if (isHorizontalRule(line, i > 0 ? lines[i - 1].trim() : null, i + 1 < lines.length ? lines[i + 1].trim() : null)) {
      i++;
      continue;
    }

    // Markdown fenced code blocks (```text / ```yaml / ```) → ONE monospace block.
    if (RE_FENCE_OPEN.test(line)) {
      const fenced = collectFencedBlock(lines, i);
      if (fenced) {
        const isCodeLang = /^(yaml|yml|json|bash|sh|shell|zsh|text|txt|plain|python|py|js|ts|go|sql|dockerfile|properties|ini|xml|html|css|javascript|typescript|java|cpp|c)$/.test(fenced.lang);
        const kind = !isCodeLang && fencedContentLooksLikeDiagram(fenced.lines) ? 'diagram' : 'code_block';
        sections.push({ type: kind, content: fenced.lines.join('\n') });
        i += fenced.count;
        continue;
      }
    }

    // Quotes
    if (isQuoteLine(line)) {
      sections.push({ type: 'quote', content: extractQuoteContent(line) });
      i++;
      continue;
    }

    // Tables
    if (line.includes('|')) {
      const tableLines: string[] = [line];
      i++;
      while (i < lines.length) {
        const next = lines[i].trim();
        if (!next) { i++; break; }
        if (next.includes('|')) {
          tableLines.push(next);
          i++;
        } else break;
      }
      if (tableLines.length >= 2 && looksLikeTable(tableLines)) {
        const parsed = parseTable(tableLines);
        if (parsed) {
          sections.push({ type: 'table', headers: parsed.headers, rows: parsed.rows });
          continue;
        }
      }
      sections.push({ type: 'paragraph', content: line });
      continue;
    }

    // Aligned (whitespace) tables
    {
      const block = collectAlignedTableBlock(lines, i);
      if (block.length >= 2) {
        const aligned = detectAlignedTable(block);
        if (aligned) {
          sections.push({ type: 'table', headers: aligned.headers, rows: aligned.rows });
          i += block.length;
          continue;
        }
      }
    }

    // Lists
    if (isBulletMarker(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const next = lines[i].trim();
        if (!next) break;
        if (isBulletMarker(next)) {
          items.push(parseListItemContent(next).trim());
          i++;
        } else if (isNumberedMarker(next)) {
          // Mixed list, stop bullet list
          break;
        } else {
          // Continuation of current item
          const last = items[items.length - 1];
          if (last) items[items.length - 1] = last + ' ' + next.trim();
          else items.push(next.trim());
          i++;
        }
      }
      if (items.length) {
        sections.push({ type: 'bullet_list', items });
      }
      continue;
    }

    if (isNumberedMarker(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const next = lines[i].trim();
        if (!next) break;
        if (isNumberedMarker(next)) {
          items.push(parseListItemContent(next).trim());
          i++;
        } else {
          // Continuation
          const last = items[items.length - 1];
          if (last) items[items.length - 1] = last + ' ' + next.trim();
          else items.push(next.trim());
          i++;
        }
      }
      if (items.length) {
        sections.push({ type: 'numbered_list', items });
      }
      continue;
    }

    // Headings (simple heuristic: short line, all caps, or numbered)
    if (line.length < 100 && (line === line.toUpperCase() || /^\d+[.)]\s/.test(line) || RE_HEADING_MARKDOWN.test(line))) {
      let level: 1 | 2 | 3 = 1;
      if (RE_HEADING_MARKDOWN.test(line)) {
        const m = line.match(RE_HEADING_MARKDOWN);
        level = Math.min(3, m ? m[1].length : 1);
      } else if (/^\d+\.\s/.test(line)) {
        level = 1;
      } else if (/^\d+[.)]\s/.test(line)) {
        level = 2;
      }
      // Markdown markers are stripped; a markdown heading whose text is a
      // semantic label ("### Definition") becomes a styled label, not a heading.
      const clean = stripMarkdownHeadingMarker(line);
      const label = matchSemanticLabel(clean);
      if (label && RE_ATX_MARKER.test(line)) {
        sections.push({ type: 'semantic_label', label });
      } else {
        sections.push({ type: 'heading', level, content: clean });
      }
      i++;
      continue;
    }

    // Default: paragraph
    const paraLines: string[] = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (!next) { i++; break; }
      if (isBulletMarker(next) || isNumberedMarker(next) || RE_HEADING_MARKDOWN.test(next)) break;
      if (isFenceLine(next) || isHorizontalRule(next, lines[i - 1] ? lines[i - 1].trim() : null, lines[i + 1] ? lines[i + 1].trim() : null)) break;
      if (next.length > 120) break;
      paraLines.push(next);
      i++;
    }
    const paraContent = paraLines.join(' ').replace(/\s+/g, ' ').trim();
    if (paraContent) sections.push({ type: 'paragraph', content: paraContent });
  }

  return sections;
}

// ---------------------------------------------------------------------------
// TITLE GUESS FALLBACK
// ---------------------------------------------------------------------------

function guessTitleFromTextFallback(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  // A title, when present, is the first meaningful line. If that line is a
  // heading of any kind, the document has no title — do not reach into the
  // body to grab a sentence.
  if (!lines.length) return 'Untitled Document';
  const first = lines[0];
  // A single-hash Markdown H1 ("# Kubernetes Interview Notes") is the title.
  const atx = first.match(/^#\s+(.+)$/);
  if (atx) {
    const rest = atx[1].trim();
    if (rest && rest.length > 3 && rest.length <= 120) return rest;
    return 'Untitled Document';
  }
  if (first.length > 120 || first.length <= 3) return 'Untitled Document';
  if (RE_SECTION_LABEL.test(first) || RE_CHAPTER.test(first)) return 'Untitled Document';
  if (RE_HEADING_MARKDOWN.test(first) || RE_NUMBERED_HEADING_DETAILED.test(first)) return 'Untitled Document';
  if (RE_SINGLE_LEVEL_NUMBER.test(first) || RE_HIERARCHICAL_NUMBER.test(first)) return 'Untitled Document';
  return first;
}

// ---------------------------------------------------------------------------
// NORMALIZATION PIPELINE
// ---------------------------------------------------------------------------

export function normalizeText(text: string): string {
  if (!text) return '';
  // Normalize line endings
  let result = text.replace(/\r\n?/g, '\n');
  // Collapse multiple blank lines to at most one
  result = result.replace(/\n{3,}/g, '\n\n');
  // Trim trailing whitespace on each line
  result = result.replace(/^\s+|\s+$/gm, (m) => m.trim());
  return result;
}

// ---------------------------------------------------------------------------
// DOCUMENT SCORING HELPERS (internal, not user-facing)
// ---------------------------------------------------------------------------

function headingConfidence(line: string, followingLine: string | null, prevLine: string | null): number {
  let score = 0;
  const trimmed = line.trim();

  // Numbered heading
  if (/^\d+[.)]\s/.test(trimmed)) score += 30;
  if (/^\d+\.\d+[.)]\s /.test(trimmed)) score += 20;
  if (/^\d+\.\d+\.\d+[.)]\s /.test(trimmed)) score += 10;

  // Short line
  if (trimmed.length < 80) score += 10;

  // Blank line after
  if (followingLine && followingLine.trim() === '') score += 10;

  // Capitalized (title case or all caps)
  if (/^[A-Z]/.test(trimmed)) score += 10;

  // No sentence punctuation
  if (!/\.$/.test(trimmed)) score += 10;

  // Colon at end (e.g., "Methodology:")
  if (trimmed.endsWith(':')) score += 5;

  return score;
}

// Export the DocSection type for consumers
export type { DocSection };