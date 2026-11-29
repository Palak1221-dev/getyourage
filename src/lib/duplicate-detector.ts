// Local Duplicate-Content Detection for Smart Document Studio.
//
// Pure, deterministic, dependency-free. Detects EXACT duplicates (identical
// text after normalization) and NEAR duplicates (lightly-edited text) among the
// document's paragraphs and list items, using a local word-shingle Jaccard
// similarity algorithm. Runs 100% in the browser — no API, no external
// service. The detector only REPORTS matches; it never edits or deletes
// anything. All thresholds below are documented so behavior is predictable.

import type { GeneratedDocument } from './document-schema.ts';

export type DuplicateKind = 'exact' | 'near';

export interface DuplicateOccurrence {
  id: string; // stable, e.g. 'p3' or 'l2-1'
  kind: 'paragraph' | 'list_item';
  location: string; // human label, e.g. 'Paragraph 3' or 'Bullet 2 of 5'
  context: string; // nearest heading (or doc title) the unit appears under
  text: string; // the full unit text (never modified)
}

export interface DuplicateGroup {
  id: string; // 'dup-1', 'dup-2', ...
  kind: DuplicateKind;
  similarity: number; // 1 for exact; shingle containment for near (0.6..1)
  snippet: string; // short preview of the first occurrence
  occurrences: DuplicateOccurrence[];
}

export interface DuplicateReport {
  groups: DuplicateGroup[];
  totalOccurrences: number;
  exactGroups: number;
  nearGroups: number;
}

// ---------------------------------------------------------------------------
// Thresholds
// ---------------------------------------------------------------------------

// Minimum unit size before it can even be considered a duplicate. This keeps
// short generic lines ("Conclusion", "Page 2", "—") from being flagged.
const EXACT_MIN_CHARS = 16;
const EXACT_MIN_WORDS = 4;
const NEAR_MIN_CHARS = 40;
const NEAR_MIN_WORDS = 8;

// Word-shingle size and similarity cutoff for near-duplicate detection.
// Similarity is the shingle containment (overlap) coefficient |A∩B|/max(|A|,|B|):
// the fraction of the longer text's shingles that appear in the shorter one.
// This rewards a large shared core, penalizes length mismatch (so a short
// excerpt embedded in a longer paragraph is NOT flagged), and stays below 0.6
// for paragraphs that only share a common opening/boilerplate sentence.
const SHINGLE_SIZE = 3;
const NEAR_SIMILARITY = 0.6;

// Performance guard: near-duplicate scanning is pairwise; beyond this many
// content units we keep exact detection (O(n)) but skip the O(n^2) scan so a
// 500k-char document never freezes the page. Exact groups always work.
const NEAR_MAX_UNITS = 3000;

// Cap on pairwise similarity computations for near detection. Real duplicates
// share many shingles, so they land in the largest buckets; processing buckets
// in descending-size order up to this budget catches the biggest clusters
// first. The budget is only ever reached on pathological inputs (thousands of
// near-identical paragraphs), where it bounds work instead of freezing the UI.
const NEAR_PAIR_BUDGET = 150000;

// Near-duplicate units must have similar lengths; units whose word counts
// differ by more than 50% are never compared (the containment metric cannot
// exceed ~0.6 for them anyway). This drastically cuts candidate pairs.
const NEAR_LENGTH_RATIO = 0.5;

// Each unit is indexed by up to this many shingles, sampled evenly across its
// text, so candidate buckets stay small while duplicates (which share most of
// the text) are still found. Shorter units index all of their shingles.
const INDEX_SHINGLE_CAP = 8;

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

export function normalizeUnitText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function wordCount(norm: string): number {
  return norm ? norm.split(' ').length : 0;
}

function wordShingles(norm: string, size: number): string[] {
  const words = norm.split(' ');
  if (words.length < size) return [];
  const out: string[] = [];
  for (let i = 0; i <= words.length - size; i++) {
    out.push(words.slice(i, i + size).join(' '));
  }
  return out;
}

// Shingle containment coefficient: |A∩B| / max(|A|,|B|). Iterates the smaller
// set so the common case (one short, one long) is cheap.
function shingleContainment(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  const small = a.size <= b.size ? a : b;
  const big = small === a ? b : a;
  let inter = 0;
  for (const s of small) if (big.has(s)) inter++;
  const denom = Math.max(a.size, b.size);
  return denom ? inter / denom : 0;
}

// ---------------------------------------------------------------------------
// Content-unit extraction
// ---------------------------------------------------------------------------

interface Unit {
  id: string;
  kind: 'paragraph' | 'list_item';
  location: string;
  context: string;
  text: string;
  norm: string;
}

function extractUnits(doc: GeneratedDocument): Unit[] {
  const sections = doc?.sections ?? [];
  const title = (doc?.metadata?.title || '').trim();
  const units: Unit[] = [];
  let paragraphNo = 0;
  let listNo = 0;
  let context = title || 'Document';

  for (const s of sections) {
    if (s.type === 'heading') {
      context = s.content.trim() || context;
      continue;
    }
    if (s.type === 'paragraph') {
      paragraphNo++;
      const text = s.content;
      const norm = normalizeUnitText(text);
      units.push({ id: `p${paragraphNo}`, kind: 'paragraph', location: `Paragraph ${paragraphNo}`, context, text, norm });
      continue;
    }
    if (s.type === 'bullet_list' || s.type === 'numbered_list') {
      listNo++;
      const label = s.type === 'bullet_list' ? 'Bullet' : 'Numbered item';
      s.items.forEach((item, i) => {
        const text = item;
        const norm = normalizeUnitText(text);
        units.push({ id: `l${listNo}-${i + 1}`, kind: 'list_item', location: `${label} ${i + 1} of ${s.items.length}`, context, text, norm });
      });
    }
  }
  return units;
}

// ---------------------------------------------------------------------------
// Union-find (used to cluster near-duplicate units into groups)
// ---------------------------------------------------------------------------

class UnionFind {
  parent: number[];

  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }

  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }

  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[ra] = rb;
  }
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export function detectDuplicates(doc: GeneratedDocument): DuplicateReport {
  const units = extractUnits(doc);
  const eligible = units.filter((u) => u.norm.length >= EXACT_MIN_CHARS && wordCount(u.norm) >= EXACT_MIN_WORDS);
  const groups: DuplicateGroup[] = [];

  // --- Exact duplicates (normalized hash map, O(n)) ---
  const exactByNorm = new Map<string, number[]>();
  for (let i = 0; i < eligible.length; i++) {
    const u = eligible[i];
    const key = u.norm;
    const list = exactByNorm.get(key);
    if (list) list.push(i);
    else exactByNorm.set(key, [i]);
  }
  for (const [, idxs] of exactByNorm) {
    if (idxs.length < 2) continue;
    const occ = idxs.map((i) => eligible[i]);
    groups.push({
      id: `dup-${groups.length + 1}`,
      kind: 'exact',
      similarity: 1,
      snippet: occ[0].text.trim().slice(0, 140),
      occurrences: occ.map((o) => ({ id: o.id, kind: o.kind, location: o.location, context: o.context, text: o.text })),
    });
  }

  // --- Near duplicates (sampled-shingle inverted index + containment) ---
  // Units are deduped to one representative per normalized text: exact
  // duplicates are already reported as groups, and using one representative
  // lets near-variants (which may only match the duplicated text) still be
  // found without producing redundant near-groups of the exact pair itself.
  const nearMap = new Map<string, Unit>();
  for (const u of eligible) {
    if (u.norm.length < NEAR_MIN_CHARS || wordCount(u.norm) < NEAR_MIN_WORDS) continue;
    if (nearMap.has(u.norm)) continue;
    nearMap.set(u.norm, u);
  }
  const nearUnits: Unit[] = Array.from(nearMap.values());
  if (nearUnits.length >= 2 && nearUnits.length <= NEAR_MAX_UNITS) {
    const shingleArrs: string[][] = nearUnits.map((u) => wordShingles(u.norm, SHINGLE_SIZE));
    const shingleSets: Set<string>[] = shingleArrs.map((a) => new Set(a));
    const wordCounts = nearUnits.map((u) => wordCount(u.norm));

    // Sample index shingles evenly across each unit's text (bounded), so
    // buckets stay small and candidate generation stays cheap.
    const indexShingles = (arr: string[]): string[] => {
      if (arr.length <= INDEX_SHINGLE_CAP) return arr;
      const out: string[] = [];
      const step = (arr.length - 1) / (INDEX_SHINGLE_CAP - 1);
      for (let k = 0; k < INDEX_SHINGLE_CAP; k++) {
        const idx = Math.round(k * step);
        if (idx >= 0 && idx < arr.length) out.push(arr[idx]);
      }
      return out;
    };

    const byShingle = new Map<string, number[]>();
    for (let i = 0; i < nearUnits.length; i++) {
      for (const sh of indexShingles(shingleArrs[i])) {
        const list = byShingle.get(sh);
        if (list) list.push(i);
        else byShingle.set(sh, [i]);
      }
    }

    const uf = new UnionFind(nearUnits.length);
    const pairSim = new Map<string, number>();
    const checked = new Set<string>();
    let computed = 0;

    // Buckets in descending size order: the biggest clusters are found first,
    // so the pair budget (if ever hit) catches the most important matches.
    const buckets = Array.from(byShingle.entries()).filter(([, idxs]) => idxs.length >= 2);
    buckets.sort((a, b) => b[1].length - a[1].length);

    for (const [, idxs] of buckets) {
      if (computed >= NEAR_PAIR_BUDGET) break;
      for (let a = 0; a < idxs.length; a++) {
        for (let b = a + 1; b < idxs.length; b++) {
          const i = idxs[a];
          const j = idxs[b];
          if (i === j) continue;
          const key = i < j ? `${i},${j}` : `${j},${i}`;
          if (checked.has(key)) continue;
          checked.add(key);
          // Length guard: skip pairs with very different sizes.
          const wi = wordCounts[i];
          const wj = wordCounts[j];
          if (Math.abs(wi - wj) > Math.max(wi, wj) * NEAR_LENGTH_RATIO) continue;
          const sim = shingleContainment(shingleSets[i], shingleSets[j]);
          computed++;
          if (sim >= NEAR_SIMILARITY) {
            uf.union(i, j);
            pairSim.set(key, Math.max(pairSim.get(key) ?? 0, sim));
          }
          if (computed >= NEAR_PAIR_BUDGET) break;
        }
        if (computed >= NEAR_PAIR_BUDGET) break;
      }
    }

    // Collect union-find components (with >= 2 units) into groups.
    const byRoot = new Map<number, number[]>();
    for (let i = 0; i < nearUnits.length; i++) {
      const r = uf.find(i);
      const list = byRoot.get(r);
      if (list) list.push(i);
      else byRoot.set(r, [i]);
    }
    for (const idxs of byRoot.values()) {
      if (idxs.length < 2) continue;
      const occ = idxs.map((i) => nearUnits[i]);
      let maxSim = 0;
      for (let a = 0; a < idxs.length; a++) {
        for (let b = a + 1; b < idxs.length; b++) {
          const key = idxs[a] < idxs[b] ? `${idxs[a]},${idxs[b]}` : `${idxs[b]},${idxs[a]}`;
          maxSim = Math.max(maxSim, pairSim.get(key) ?? 0);
        }
      }
      groups.push({
        id: `dup-${groups.length + 1}`,
        kind: 'near',
        similarity: Math.round(maxSim * 100) / 100,
        snippet: occ[0].text.trim().slice(0, 140),
        occurrences: occ.map((o) => ({ id: o.id, kind: o.kind, location: o.location, context: o.context, text: o.text })),
      });
    }
  }

  // Stable, human-friendly order: most occurrences first, then first-seen.
  groups.sort((a, b) => b.occurrences.length - a.occurrences.length || a.snippet.localeCompare(b.snippet));
  groups.forEach((g, i) => {
    g.id = `dup-${i + 1}`;
  });

  const exactGroups = groups.filter((g) => g.kind === 'exact').length;
  const nearGroups = groups.filter((g) => g.kind === 'near').length;
  return {
    groups,
    totalOccurrences: groups.reduce((s, g) => s + g.occurrences.length, 0),
    exactGroups,
    nearGroups,
  };
}