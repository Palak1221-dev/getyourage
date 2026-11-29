// Local text-formatting cleaner for Smart Document Studio.
//
// Pure, deterministic, dependency-free text cleanup that runs 100% in the
// browser (or Node for tests). It fixes *formatting* only — whitespace,
// blank lines, bullet markers, list indentation, heading spacing, list
// numbering, and line endings — and never rewrites the author's words.
//
// Every fix is reported in a change summary so the UI can show what was
// cleaned and offer Undo (the caller keeps the pre-clean text).

export interface CleanIssue {
  type: string;
  label: string;
  count: number;
}

export interface CleanResult {
  text: string;
  changes: CleanIssue[];
  changed: boolean;
}

// Recognized bullet markers (kept in sync with the analysis engine).
const BULLET_CHARS = '-*•▪◦·+';
const BULLET_RE = /^(\s*)([-*•▪◦·+])(\s+)(.*)$/;
const NUMBERED_RE = /^(\s*)(\d+)([.)])(\s+)(.*)$/;
const TABLE_GAP_RE = / {2,}/;

// ---------------------------------------------------------------------------
// Aligned-table protection
// ---------------------------------------------------------------------------
// Whitespace-aligned tables ("Name   Age   City") use runs of 2+ spaces as
// column separators. Collapsing those spaces would destroy the table, so
// such lines are detected up front and excluded from space-collapsing.

function detectProtectedLines(lines: string[]): Set<number> {
  const protectedIdx = new Set<number>();
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (!t || !TABLE_GAP_RE.test(t)) { i++; continue; }
    // Collect a candidate block of consecutive lines, each with a gap.
    const block: number[] = [];
    let j = i;
    while (j < lines.length) {
      const l = lines[j].trim();
      if (!l || !TABLE_GAP_RE.test(l)) break;
      if (BULLET_RE.test(l) || NUMBERED_RE.test(l)) break;
      if (l.includes('|')) break;
      block.push(j);
      j++;
    }
    if (block.length >= 2 && looksAligned(block, lines)) {
      block.forEach((idx) => protectedIdx.add(idx));
      i = j;
    } else {
      i++;
    }
  }
  return protectedIdx;
}

function looksAligned(block: number[], lines: string[]): boolean {
  const colStarts: number[][] = [];
  for (const idx of block) {
    const line = lines[idx].replace(/^\s+|\s+$/g, '');
    const parts = line.split(TABLE_GAP_RE);
    if (parts.length < 2 || parts.some((p) => p.length === 0)) return false;
    const starts: number[] = [];
    let from = 0;
    for (const part of parts) {
      const at = line.indexOf(part, from);
      if (at < 0) return false;
      starts.push(at);
      from = at + part.length;
    }
    colStarts.push(starts);
  }
  const colCount = colStarts[0].length;
  if (colCount < 2 || colCount > 8) return false;
  if (!colStarts.every((s) => s.length === colCount)) return false;
  // Column k must start within 1 char across every row.
  for (let k = 1; k < colCount; k++) {
    const offsets = colStarts.map((s) => s[k]);
    if (Math.max(...offsets) - Math.min(...offsets) > 1) return false;
  }
  // Cells should be short fragments, not sentences.
  for (const idx of block) {
    const cells = lines[idx].replace(/^\s+|\s+$/g, '').split(TABLE_GAP_RE);
    if (cells.some((c) => c.length > 50)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Heading-like detection (light, used for heading-spacing fixes only)
// ---------------------------------------------------------------------------

function looksLikeHeading(line: string, protectedIdx: Set<number>, index: number): boolean {
  const t = line.trim();
  if (t.length < 3 || t.length > 80) return false;
  if (BULLET_RE.test(t) || NUMBERED_RE.test(t)) return false;
  if (t.includes('|') || protectedIdx.has(index)) return false;
  // Markdown heading
  if (/^#{1,6}\s/.test(t)) return true;
  // All-caps short line
  if (/^[A-Z0-9][A-Z0-9\s:&\-.'(),]*$/.test(t) && /[A-Z]/.test(t) && !/[a-z]/.test(t)) {
    return t.length <= 60;
  }
  // Numbered heading: "1. Introduction", "1.1 Background"
  if (/^\d+(\.\d+)*\.\s/.test(t)) {
    const content = t.replace(/^\d+(\.\d+)*\.\s+/, '');
    if (/^[a-z]/.test(content)) return false;
    return content.length <= 60;
  }
  // Title-case words
  if (/^[A-Z][a-z]+(\s[A-Z][a-z]+)*$/.test(t)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export function cleanTextFormatting(text: string): CleanResult {
  const changes: CleanIssue[] = [];
  const bump = (type: string, label: string, count: number) => {
    if (!count) return;
    const existing = changes.find((c) => c.type === type);
    if (existing) existing.count += count;
    else changes.push({ type, label, count });
  };

  if (!text) return { text, changes, changed: false };

  // 1. Line endings — normalize \r\n and lone \r to \n.
  const crCount = (text.match(/\r/g) || []).length;
  let working = text.replace(/\r\n?/g, '\n');
  bump('line-endings', 'Normalized line endings', crCount);

  let lines = working.split('\n');

  // 2. Blank lines — collapse 3+ consecutive empty lines to a single one.
  {
    const collapsed: string[] = [];
    let removed = 0;
    for (const line of lines) {
      if (!line.trim()) {
        if (collapsed.length && collapsed[collapsed.length - 1] === '') {
          removed++;
          continue;
        }
        collapsed.push('');
        continue;
      }
      collapsed.push(line);
    }
    // A doc may end with a single trailing blank line — keep at most one.
    bump('blank-lines', 'Removed extra blank lines', removed);
    lines = collapsed;
  }

  // 3. Protect aligned whitespace tables before any space collapsing.
  let protectedIdx = detectProtectedLines(lines);

  // 4. Trailing whitespace.
  {
    let trimmed = 0;
    lines = lines.map((l) => {
      if (/[ \t]+$/.test(l)) trimmed++;
      return l.replace(/[ \t]+$/, '');
    });
    bump('trailing-space', 'Removed trailing whitespace', trimmed);
  }

  // 5. Bullet marker standardization.
  {
    const changed = standardizeBullets(lines);
    bump('bullets', 'Standardized bullet markers', changed);
  }

  // 6. List indentation normalization.
  {
    const changed = normalizeListIndentation(lines);
    bump('indentation', 'Aligned list indentation', changed);
  }

  // 7. Numbered list renumbering (never touches heading-like lines).
  {
    const changed = renumberLists(lines);
    bump('numbering', 'Fixed list numbering', changed);
  }

  // 8. Heading spacing — ensure headings are separated from body text.
  {
    const inserted = fixHeadingSpacing(lines, protectedIdx);
    bump('heading-spacing', 'Fixed heading spacing', inserted);
    // Heading spacing may insert lines — re-protect before collapsing spaces.
    protectedIdx = detectProtectedLines(lines);
  }

  // 9. Excess spaces — collapse runs of 2+ spaces to one, skipping tables.
  {
    const collapsed = collapseExcessSpaces(lines, protectedIdx);
    bump('excess-spaces', 'Collapsed extra spaces', collapsed);
  }

  const result = lines.join('\n');
  return { text: result, changes, changed: changes.length > 0 };
}

// ---------------------------------------------------------------------------
// Individual fixers (pure, operate on the line array in place)
// ---------------------------------------------------------------------------

function standardizeBullets(lines: string[]): number {
  let changed = 0;
  let i = 0;
  while (i < lines.length) {
    const m = BULLET_RE.exec(lines[i]);
    if (!m) { i++; continue; }
    const indent = m[1];
    const marker = m[2];
    // Collect a run of consecutive bullet lines at the same indent level.
    let j = i;
    const run: { idx: number; line: string }[] = [];
    while (j < lines.length) {
      const mm = BULLET_RE.exec(lines[j]);
      if (!mm || mm[1] !== indent) break;
      run.push({ idx: j, line: lines[j] });
      j++;
    }
    if (run.length >= 2) {
      const markers = new Set(run.map((r) => BULLET_RE.exec(r.line)![2]));
      if (markers.size > 1) {
        const target = marker;
        for (const r of run) {
          const rm = BULLET_RE.exec(r.line)!;
          if (rm[2] !== target) {
            lines[r.idx] = `${rm[1]}${target}${rm[3]}${rm[4]}`;
            changed++;
          }
        }
      }
    }
    i = j;
  }
  return changed;
}

function normalizeListIndentation(lines: string[]): number {
  let changed = 0;
  const isMarker = (l: string) => BULLET_RE.test(l) || NUMBERED_RE.test(l);
  let i = 0;
  while (i < lines.length) {
    if (!isMarker(lines[i])) { i++; continue; }
    // Gather a run of consecutive marker lines (same list block).
    let j = i;
    while (j < lines.length && isMarker(lines[j])) j++;
    const run = lines.slice(i, j);
    if (run.length >= 2) {
      // Base indent = indent of the first item.
      const first = markerIndent(run[0]);
      for (let k = 0; k < run.length; k++) {
        const cur = markerIndent(run[k]);
        const level = Math.max(0, Math.round((cur - first) / 2));
        const target = first + level * 2;
        if (cur !== target) {
          lines[i + k] = replaceIndent(lines[i + k], target);
          changed++;
        }
      }
    }
    i = j;
  }
  return changed;
}

function markerIndent(line: string): number {
  const m = BULLET_RE.exec(line) || NUMBERED_RE.exec(line);
  const ind = m ? m[1] : '';
  return ind.replace(/\t/g, '  ').length;
}

function replaceIndent(line: string, spaces: number): string {
  const m = BULLET_RE.exec(line) || NUMBERED_RE.exec(line);
  if (!m) return line;
  return ' '.repeat(spaces) + line.slice(m[1].length);
}

// Section nouns that strongly signal a numbered heading, not a list item.
const RE_SECTION_NOUN =
  /^(introduction|overview|background|methods?|methodology|results|findings|discussion|conclusions?|summary|abstract|appendix|references|bibliography|literature|related|study|analysis|research|aims?|objectives?|scope|design|participants|procedure|materials|limitations|recommendations?|acknowledg(e)?ments?|chapter|part|section|key|main|important)\b/i;

// A numbered line is a heading (and must not be renumbered) when its content
// looks like a section heading rather than a list item. Mirrors the analysis
// engine's numberedItemIsHeadingLike: sentences, lowercase starts, and
// imperative instructions are list items.
function numberedContentIsHeadingLike(content: string): boolean {
  if (!content) return false;
  if (content.length > 80) return false;
  if (/[.!?]$/.test(content)) return false;
  if (/^[a-z]/.test(content)) return false;
  if (/^(open|close|click|select|enter|press|go|save|run|type|add|remove|check|choose|download|upload|create|delete|rename|copy|paste|set|enable|disable|turn|start|stop|use|visit|read|write|place|insert|submit|confirm|cancel|review|update|install|configure|setup)\b/i.test(content)) return false;
  // All-caps → heading
  if (content.length > 2 && content === content.toUpperCase() && /^[A-Z0-9][A-Z0-9\s&.\-:,']+$/.test(content)) return true;
  // Multi-word Title Case → heading
  if (/^[A-Z][a-z]+(\s[A-Z][a-z]+){1,5}(\s\d+)?$/.test(content)) return true;
  // Single capitalized word → heading only if a section noun
  if (/^[A-Z][a-z]+$/.test(content)) return RE_SECTION_NOUN.test(content);
  if (RE_SECTION_NOUN.test(content)) return content.length <= 50;
  return false;
}

function renumberLists(lines: string[]): number {
  let changed = 0;
  let i = 0;
  while (i < lines.length) {
    const m = NUMBERED_RE.exec(lines[i]);
    if (!m) { i++; continue; }
    // Collect a run of consecutive numbered lines.
    let j = i;
    const run: { idx: number; line: string }[] = [];
    while (j < lines.length) {
      const mm = NUMBERED_RE.exec(lines[j]);
      if (!mm) break;
      run.push({ idx: j, line: lines[j] });
      j++;
    }
    if (run.length >= 2) {
      // Skip the run if any line looks like a heading ("1. Introduction").
      const headingLike = run.some((r) => numberedContentIsHeadingLike(NUMBERED_RE.exec(r.line)![5]));
      if (!headingLike) {
        const firstNum = Number(NUMBERED_RE.exec(run[0].line)![2]);
        let num = firstNum;
        for (const r of run) {
          const rm = NUMBERED_RE.exec(r.line)!;
          if (Number(rm[2]) !== num) {
            lines[r.idx] = `${rm[1]}${num}${rm[3]}${rm[4]}${rm[5]}`;
            changed++;
          }
          num++;
        }
      }
    }
    i = j;
  }
  return changed;
}

function fixHeadingSpacing(lines: string[], protectedIdx: Set<number>): number {
  let inserted = 0;
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isHead = !line.trim() ? false : looksLikeHeading(line, protectedIdx, i);
    if (isHead) {
      // Blank line before the heading (skip at the very start, and never
      // between two headings).
      if (out.length > 0 && out[out.length - 1] !== '') {
        const prevNonBlank = lastNonBlank(out);
        const prevIsHead = prevNonBlank !== null && looksLikeHeading(prevNonBlank, protectedIdx, -1);
        if (!prevIsHead && prevNonBlank !== null) {
          out.push('');
          inserted++;
        }
      }
      out.push(line);
      // Blank line after the heading (unless followed by another heading).
      let k = i + 1;
      while (k < lines.length && !lines[k].trim()) k++;
      if (k < lines.length) {
        const next = lines[k];
        const nextIsHead = looksLikeHeading(next, protectedIdx, k);
        if (!nextIsHead && !BULLET_RE.test(next) && !NUMBERED_RE.test(next) && !next.includes('|')) {
          out.push('');
          inserted++;
        }
      }
    } else {
      out.push(line);
    }
  }
  // Copy back, preserving a single trailing newline convention.
  lines.splice(0, lines.length, ...out);
  return inserted;
}

function lastNonBlank(lines: string[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim()) return lines[i];
  }
  return null;
}

function collapseExcessSpaces(lines: string[], protectedIdx: Set<number>): number {
  let changed = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || protectedIdx.has(i)) continue;
    const isList = BULLET_RE.test(line) || NUMBERED_RE.test(line);
    let cleaned: string;
    if (isList) {
      // Preserve leading indentation; collapse internal runs of 2+ spaces.
      cleaned = line.replace(/^(\s*)(.*)$/, (_m: string, ind: string, rest: string) => {
        const collapsedRest = rest.replace(/([^ \t])[ \t]{2,}/g, '$1 ');
        return ind + collapsedRest;
      });
    } else {
      cleaned = line.replace(/[ \t]{2,}/g, ' ').replace(/^ +/, (s: string) => (s.length > 1 ? ' ' : s));
    }
    if (cleaned !== line) {
      lines[i] = cleaned;
      changed++;
    }
  }
  return changed;
}