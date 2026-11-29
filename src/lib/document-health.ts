// Local Document Health analysis for the Smart Document Studio.
//
// Pure, deterministic, dependency-free. Scores a structured document 0-100
// and returns actionable warnings. It only reports problems it can actually
// observe in the document model (or the raw text it is given) — it never
// invents issues. Runs 100% in the browser.

import type { GeneratedDocument, DocSection } from './document-schema.ts';

export type HealthSeverity = 'error' | 'warning' | 'info';

export interface HealthWarning {
  id: string;
  severity: HealthSeverity;
  message: string;
}

export interface HealthMetric {
  id: string;
  label: string;
  status: 'good' | 'warn' | 'bad';
}

export interface DocumentHealth {
  score: number; // 0-100
  warnings: HealthWarning[];
  metrics: HealthMetric[];
}

// Thresholds (documented, so behavior is predictable and testable).
const LONG_PARAGRAPH_CHARS = 1200;
const LONG_HEADING_CHARS = 90;
const LONG_LIST_ITEM_CHARS = 500;
const TOC_MIN_HEADINGS = 5;
const EXCESS_BLANK_LINES = 3;
const EXCESS_SPACES_RUN = 2;

// Score penalties (deducted from a base of 100, floor at 0).
const PEN = {
  noTitle: 15,
  emptySection: 6,
  longParagraph: 5,
  longHeading: 4,
  headingSpacing: 3,
  listConsistency: 4,
  tableStructure: 5,
  excessiveWhitespace: 8,
  hierarchySkip: 5,
  inconsistentHeading: 4,
};

// ---------------------------------------------------------------------------
// Section-level analyses
// ---------------------------------------------------------------------------

function countLongParagraphs(sections: DocSection[]): number {
  return sections.filter((s) => s.type === 'paragraph' && s.content.length > LONG_PARAGRAPH_CHARS).length;
}

function countLongHeadings(sections: DocSection[]): number {
  return sections.filter((s) => s.type === 'heading' && s.content.length > LONG_HEADING_CHARS).length;
}

function countEmptySections(sections: DocSection[]): number {
  // A heading with nothing (no paragraph/list/table) between it and the next
  // heading of the same-or-higher level, or the end of the document, is empty.
  let empty = 0;
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    if (s.type !== 'heading') continue;
    const next = sections[i + 1];
    if (!next) { empty++; continue; }
    // If the next block is a deeper heading, it's a parent with subsections, not empty.
    if (next.type === 'heading' && (next.level ?? 1) <= (s.level ?? 1)) empty++;
  }
  return empty;
}

function countInconsistentListItems(sections: DocSection[]): number {
  let issues = 0;
  for (const s of sections) {
    if (s.type === 'bullet_list' || s.type === 'numbered_list') {
      if (s.items.length === 1) issues++; // single-item lists are usually an error
      for (const item of s.items) {
        if (item.length > LONG_LIST_ITEM_CHARS) issues++;
      }
    }
  }
  return issues;
}

function countInconsistentTables(sections: DocSection[]): number {
  let issues = 0;
  for (const s of sections) {
    if (s.type !== 'table') continue;
    if (s.headers.length === 0 && s.rows.length === 0) { issues++; continue; }
    const cols = s.headers.length || (s.rows[0]?.length ?? 0);
    if (cols < 2) { issues++; continue; }
    // Header count should match every row's column count.
    if (s.headers.length && s.rows.some((r) => r.length !== cols)) issues++;
  }
  return issues;
}

function countExcessiveWhitespace(text: string | undefined): number {
  if (!text) return 0;
  let issues = 0;
  // 3+ consecutive blank lines.
  const blankRuns = text.match(/\n\s*\n\s*\n/g);
  if (blankRuns) issues += blankRuns.length;
  // Runs of 3+ spaces mid-line. Skip lines that look like aligned whitespace
  // tables, so real tables are never flagged.
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/[^ ] {3,}/.test(line) && !tableLikeLine(line, lines, i)) issues++;
  }
  return issues;
}

// A line is table-like when it has 2+ column gaps, or a single gap that lines
// up with a gap on the previous or next non-blank line — i.e. a 2-column
// whitespace table. Flagging those as accidental spacing would be a false
// positive on aligned tables.
function tableLikeLine(line: string, lines: string[], index: number): boolean {
  const gaps = (line.match(/ {2,}/g) || []).length;
  if (gaps >= 2) return true;
  if (gaps !== 1) return false;
  const gapPos = gapStart(line);
  if (gapPos === -1) return false;
  // Look one line up and one down for a gap at the same position.
  for (let d = -1; d <= 1; d += 2) {
    let k = index + d;
    while (k >= 0 && k < lines.length && !lines[k].trim()) k += d;
    if (k >= 0 && k < lines.length) {
      const other = gapStart(lines[k]);
      if (other !== -1 && Math.abs(other - gapPos) <= 1) return true;
    }
  }
  return false;
}

function gapStart(line: string): number {
  const m = line.match(/ {2,}/);
  return m ? line.indexOf(m[0]) : -1;
}

function countHeadingHierarchySkips(sections: DocSection[]): number {
  const levels = sections.filter((s) => s.type === 'heading').map((s) => s.level ?? 1);
  let skips = 0;
  for (let i = 1; i < levels.length; i++) {
    // A jump of more than one level downward is a hierarchy skip (1 -> 3).
    if (levels[i] - levels[i - 1] > 1) skips++;
  }
  return skips;
}

function countInconsistentHeadings(sections: DocSection[]): number {
  // Mixing numbered and unnumbered headings in the same document is
  // inconsistent (e.g. "1. Intro" then "Methods").
  const headings = sections.filter((s) => s.type === 'heading').map((s) => s.content);
  if (headings.length < 2) return 0;
  const numbered = headings.some((h) => /^\d/.test(h));
  const unnumbered = headings.some((h) => !/^\d/.test(h));
  if (numbered && unnumbered) return 1;
  return 0;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export function analyzeDocumentHealth(
  doc: GeneratedDocument,
  rawText?: string
): DocumentHealth {
  const sections = doc?.sections ?? [];
  const title = (doc?.metadata?.title ?? '').trim();

  const metrics: HealthMetric[] = [];
  const warnings: HealthWarning[] = [];
  let score = 100;

  const deduct = (points: number, warning: HealthWarning, metricId: string, metricLabel: string, status: HealthMetric['status']) => {
    score = Math.max(0, score - points);
    warnings.push(warning);
    metrics.push({ id: metricId, label: metricLabel, status });
  };

  // Missing title.
  const noTitle = !title || title === 'Untitled Document';
  if (noTitle) {
    deduct(PEN.noTitle, { id: 'no-title', severity: 'error', message: 'No title detected — add one to improve structure and clarity.' }, 'no-title', 'Title', 'bad');
  } else {
    metrics.push({ id: 'no-title', label: 'Title', status: 'good' });
  }

  // Paragraph length.
  const longParas = countLongParagraphs(sections);
  if (longParas > 0) {
    deduct(
      Math.min(PEN.longParagraph * longParas, 20),
      { id: 'long-paragraphs', severity: 'warning', message: `${longParas} very long paragraph${longParas > 1 ? 's' : ''} — consider breaking them up.` },
      'paragraphs', 'Paragraph length', 'warn'
    );
  } else {
    metrics.push({ id: 'paragraphs', label: 'Paragraph length', status: 'good' });
  }

  // Empty sections.
  const emptySections = countEmptySections(sections);
  if (emptySections > 0) {
    deduct(
      Math.min(PEN.emptySection * emptySections, 18),
      { id: 'empty-sections', severity: 'warning', message: `${emptySections} empty section${emptySections > 1 ? 's' : ''} — headings with no content.` },
      'empty-sections', 'Empty sections', 'warn'
    );
  } else {
    metrics.push({ id: 'empty-sections', label: 'Empty sections', status: 'good' });
  }

  // List consistency.
  const listIssues = countInconsistentListItems(sections);
  if (listIssues > 0) {
    deduct(
      Math.min(PEN.listConsistency * listIssues, 12),
      { id: 'list-consistency', severity: 'warning', message: `${listIssues} list issue${listIssues > 1 ? 's' : ''} — single-item lists or very long items.` },
      'list-consistency', 'List consistency', 'warn'
    );
  } else {
    metrics.push({ id: 'list-consistency', label: 'List consistency', status: 'good' });
  }

  // Table structure.
  const tableIssues = countInconsistentTables(sections);
  if (tableIssues > 0) {
    deduct(
      Math.min(PEN.tableStructure * tableIssues, 15),
      { id: 'table-structure', severity: 'warning', message: `${tableIssues} table issue${tableIssues > 1 ? 's' : ''} — check column counts.` },
      'table-structure', 'Table structure', 'warn'
    );
  } else {
    metrics.push({ id: 'table-structure', label: 'Table structure', status: 'good' });
  }

  // Excessive whitespace (raw text only).
  const wsIssues = countExcessiveWhitespace(rawText);
  if (wsIssues > 0) {
    deduct(
      Math.min(PEN.excessiveWhitespace, 8),
      { id: 'excessive-whitespace', severity: 'warning', message: 'Excessive whitespace detected — extra blank lines or wide spacing.' },
      'whitespace', 'Excessive whitespace', 'warn'
    );
  } else {
    metrics.push({ id: 'whitespace', label: 'Excessive whitespace', status: 'good' });
  }

  // Heading hierarchy.
  const hierarchySkips = countHeadingHierarchySkips(sections);
  if (hierarchySkips > 0) {
    deduct(
      Math.min(PEN.hierarchySkip * hierarchySkips, 15),
      { id: 'heading-hierarchy', severity: 'warning', message: `${hierarchySkips} heading level skip${hierarchySkips > 1 ? 's' : ''} — use headings in order.` },
      'heading-hierarchy', 'Heading hierarchy', 'warn'
    );
  } else {
    metrics.push({ id: 'heading-hierarchy', label: 'Heading hierarchy', status: 'good' });
  }

  // Heading consistency (mixed numbered / unnumbered).
  const headingIssues = countInconsistentHeadings(sections);
  if (headingIssues > 0) {
    deduct(
      PEN.inconsistentHeading,
      { id: 'inconsistent-headings', severity: 'warning', message: '1 inconsistent heading — mix of numbered and unnumbered headings.' },
      'inconsistent-headings', 'Heading consistency', 'warn'
    );
  } else {
    metrics.push({ id: 'inconsistent-headings', label: 'Heading consistency', status: 'good' });
  }

  // Long headings.
  const longHeadings = countLongHeadings(sections);
  if (longHeadings > 0) {
    deduct(
      Math.min(PEN.longHeading * longHeadings, 12),
      { id: 'long-headings', severity: 'info', message: `${longHeadings} long heading${longHeadings > 1 ? 's' : ''} — keep headings concise.` },
      'long-headings', 'Heading length', 'warn'
    );
  } else {
    metrics.push({ id: 'long-headings', label: 'Heading length', status: 'good' });
  }

  // TOC recommendation (info only, no score impact).
  const headingCount = sections.filter((s) => s.type === 'heading').length;
  if (headingCount >= TOC_MIN_HEADINGS) {
    warnings.push({ id: 'toc-recommended', severity: 'info', message: 'TOC recommended — this document has many headings.' });
  }

  // Provide an "info" metric for TOC so the panel stays complete even when good.
  metrics.push({
    id: 'toc-recommended',
    label: 'Table of contents',
    status: headingCount >= TOC_MIN_HEADINGS ? 'info' : 'good',
  });

  return { score, warnings, metrics };
}