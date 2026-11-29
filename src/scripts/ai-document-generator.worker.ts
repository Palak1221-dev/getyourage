// Smart Document Analyzer — Web Worker
//
// The heavy local parsing (structure analysis, document-health scoring and
// duplicate-content detection) runs here so the main thread stays responsive
// while very long documents are analyzed. The worker has no network access of
// any kind — all text stays on the device.
//
// Messages:
//   { id, type: 'analyze', text, docType, style, options }
//     -> { id, ok: true, payload: { doc, health } }        (fast — structure + health)
//   { id, type: 'duplicates', text, docType, style, options }
//     -> { id, ok: true, payload: { duplicates } }          (slow — duplicate detection)
//   { id, type: 'stats', doc, rawText }
//     -> { id, ok: true, payload: { health, duplicates } }  (after inline edits)
//   { id, ok: false, error } on failure.
//
// The slow duplicate-content detection is deliberately a SEPARATE message from
// 'analyze' so the preview can appear as soon as the structure is parsed and
// the duplicate review panel populates afterwards.
//
// Analysis results are cached by (text hash, docType, options) so regenerating
// an unchanged document — or re-rendering after an inline edit that only
// changed presentation (style) — never re-parses or re-runs duplicate
// detection.

import { analyzeDocument, fallbackSectionsFromText } from '../lib/smart-document-engine.ts';
import { filterSectionsByOptions, hashText } from '../lib/document-schema.ts';
import { analyzeDocumentHealth } from '../lib/document-health.ts';
import { detectDuplicates } from '../lib/duplicate-detector.ts';

function optionsKey(options: Record<string, unknown> | null | undefined): string {
  const keys = ['organize', 'headings', 'grammar', 'toc', 'lists', 'tables', 'quotes', 'cover'];
  return keys.map((k) => `${k}:${options && options[k] ? 1 : 0}`).join(',');
}

function buildDoc(text: string, docType: string, style: string, options: any) {
  const result = analyzeDocument(text, docType as any, options);
  const metadata = {
    title: result.title || 'Untitled Document',
    subtitle: result.subtitle || '',
    author: result.author || '',
    date: result.date || '',
    style,
  };
  let sections = filterSectionsByOptions(result.sections, options);
  if (!sections.length) {
    const fallback = fallbackSectionsFromText(text);
    sections = fallback.length > 0 ? fallback : [{ type: 'paragraph', content: text.trim() }];
  }
  return { metadata, sections, allSections: result.sections, options };
}

function cacheKey(text: string, docType: string, options: any): string {
  return hashText(text) + '|' + docType + '|' + optionsKey(options);
}

const CACHE_LIMIT = 4;
function prune<T>(cache: Map<string, T>) {
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

// A duplicate report can contain thousands of occurrences. Truncate the ones we
// ship to the main thread so rendering the review panel never freezes the UI;
// the real total is kept on each group for the summary counts.
const MAX_OCCURRENCES = 25;
function presentableReport(report: any): any {
  const groups = (report.groups || []).map((g: any) => ({
    ...g,
    occurrences: (g.occurrences || []).slice(0, MAX_OCCURRENCES),
    totalCount: (g.occurrences || []).length,
  }));
  return { ...report, groups };
}

const fastCache = new Map<string, { doc: any; health: any }>();
const dupCache = new Map<string, any>();

function analyzeFast(text: string, docType: string, style: string, options: any) {
  const key = cacheKey(text, docType, options);
  let entry = fastCache.get(key);
  if (!entry) {
    const doc = buildDoc(text, docType, style, options);
    entry = { doc, health: analyzeDocumentHealth(doc, text) };
    fastCache.set(key, entry);
    prune(fastCache);
  }
  // Style only affects presentation, never analysis — reuse the cached parse.
  entry.doc.metadata.style = style;
  return { doc: entry.doc, health: entry.health };
}

function duplicatesFor(text: string, docType: string, style: string, options: any) {
  const key = cacheKey(text, docType, options);
  let duplicates = dupCache.get(key);
  if (duplicates === undefined) {
    const fast = analyzeFast(text, docType, style, options);
    duplicates = presentableReport(detectDuplicates(fast.doc));
    dupCache.set(key, duplicates);
    prune(dupCache);
  }
  return { duplicates };
}

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (!msg || typeof msg.id !== 'number') return;
  try {
    if (msg.type === 'analyze') {
      self.postMessage({ id: msg.id, ok: true, payload: analyzeFast(msg.text, msg.docType, msg.style, msg.options) });
    } else if (msg.type === 'duplicates') {
      self.postMessage({ id: msg.id, ok: true, payload: duplicatesFor(msg.text, msg.docType, msg.style, msg.options) });
    } else if (msg.type === 'stats') {
      const health = analyzeDocumentHealth(msg.doc, msg.rawText || '');
      const duplicates = presentableReport(detectDuplicates(msg.doc));
      self.postMessage({ id: msg.id, ok: true, payload: { health, duplicates } });
    } else {
      self.postMessage({ id: msg.id, ok: false, error: 'Unknown worker message type' });
    }
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: String((err as any)?.message || err) });
  }
};
