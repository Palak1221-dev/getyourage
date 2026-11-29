// Deterministic document-type detector — pure local heuristics, no AI/APIs.
// Analyzes a sample of the pasted text and recommends a document type plus a
// confidence score. Never mutates content and never sends data anywhere.

import { analyzeDocument } from './smart-document-engine.ts';
import { DOC_TYPE_LABELS } from './document-schema.ts';
import type { DocSection, DocType } from './document-schema.ts';

export interface DocTypeDetection {
  type: DocType;
  label: string;
  confidence: number; // 0..1
  matched: string[]; // signal labels that contributed to the winning type
}

const MAX_SAMPLE_CHARS = 40_000;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// ---------------------------------------------------------------------------
// Structural + lexical feature extraction (pure, fast)
// ---------------------------------------------------------------------------

interface TextFeatures {
  lower: string;
  wordCount: number;
  bulletItems: number;
  numberedItems: number;
  tableCount: number;
  headingCount: number;
  chapterCount: number;
  referenceCount: number;
  citationAuthorYear: number;
  citationNumbered: number;
  citationEtAl: number;
  currencyCount: number;
  percentCount: number;
  dateCount: number;
  avgBulletLen: number;
  title: string;
  subtitle: string;
  headings: string[];
}

function countMatches(re: RegExp, lower: string, max = Infinity): number {
  const m = lower.match(re);
  if (!m) return 0;
  return Math.min(m.length, max);
}

function buildFeatures(text: string): TextFeatures {
  const sample = text.slice(0, MAX_SAMPLE_CHARS);
  const lower = sample.toLowerCase();
  const words = sample.split(/\s+/).filter(Boolean);
  const wordCount = words.length;

  const bullets = sample.split('\n').filter((l) => /^\s*[-*•▪◦·+]\s/.test(l)).map((l) => l.trim());
  const numbered = sample.split('\n').filter((l) => /^\s*\d+[.)]\s/.test(l)).map((l) => l.trim());
  const avgBulletLen = bullets.length
    ? bullets.reduce((n, b) => n + b.replace(/^[-*•▪◦·+]\s/, '').split(/\s+/).length, 0) / bullets.length
    : 0;

  // Structural analysis via the local engine (fast, deterministic)
  let sections: DocSection[] = [];
  let title = '';
  let subtitle = '';
  try {
    const res = analyzeDocument(sample);
    sections = res.sections;
    title = res.title;
    subtitle = res.subtitle;
  } catch {
    sections = [];
  }

  const tableCount = sections.filter((s) => s.type === 'table').length;
  const headingCount = sections.filter((s) => s.type === 'heading').length;
  const chapterCount = sections.filter((s) => s.type === 'heading' && /^chapter\s+\d+/i.test(s.content)).length;
  const referenceCount = sections.filter(
    (s) => s.type === 'heading' && /^(references|bibliography|works cited)$/i.test(s.content.trim())
  ).length;
  const headings = sections.filter((s) => s.type === 'heading').map((s) => s.content.trim().toLowerCase());

  const citationAuthorYear = countMatches(/\([a-z][a-z.'-]*(?: et al\.)?,?\s*(?:19|20)\d{2}\)|\([a-z][a-z.'-]*\s+(?:19|20)\d{2}\)/g, lower, 8);
  const citationNumbered = countMatches(/\[\d+(?:[,–-]\s*\d+)*\]/g, lower, 8);
  const citationEtAl = countMatches(/\bet al\.?/g, lower, 4);
  const currencyCount = countMatches(/[$€£₹]\s?\d/g, lower, 8);
  const percentCount = countMatches(/\d+(?:\.\d+)?\s?%/g, lower, 8);
  const dateCount = countMatches(/\b(?:19|20)\d{2}\b/g, lower, 8);

  return {
    lower,
    wordCount,
    bulletItems: bullets.length,
    numberedItems: numbered.length,
    tableCount,
    headingCount,
    chapterCount,
    referenceCount,
    citationAuthorYear,
    citationNumbered,
    citationEtAl,
    currencyCount,
    percentCount,
    dateCount,
    avgBulletLen,
    title,
    subtitle,
    headings,
  };
}

// ---------------------------------------------------------------------------
// Signal table — each signal contributes weight to one or more types
// ---------------------------------------------------------------------------

interface Signal {
  label: string;
  weight: number;
  types: DocType[];
  test: (f: TextFeatures) => boolean;
}

const SIGNALS: Signal[] = [
  // ---- Study Notes ----
  { label: 'Study vocabulary', weight: 1.5, types: ['study-notes'], test: (f) => /(key point|key concept|key idea|definition|definitions|concept|concepts|revision|study notes|cheat sheet)/.test(f.lower) },
  { label: 'Practice/quiz language', weight: 2, types: ['study-notes'], test: (f) => /(flashcard|practice question|quiz(zes)?\b|exam|test question|memoriz|learning objectives?|revision notes)/.test(f.lower) },
  { label: 'Formula/theorem language', weight: 1.5, types: ['study-notes'], test: (f) => /(formula|theorem|equation|principle|definitions? of)/.test(f.lower) },
  { label: 'Dense short bullets', weight: 2, types: ['study-notes', 'meeting-notes'], test: (f) => f.bulletItems >= 6 && f.avgBulletLen > 0 && f.avgBulletLen <= 14 },
  { label: 'Numbered steps', weight: 1, types: ['study-notes'], test: (f) => f.numberedItems >= 4 },

  // ---- Report ----
  { label: 'Report section language', weight: 2, types: ['report'], test: (f) => /(executive summary|key findings|recommendations?|appendix|methodology|analysis|survey|data collected|conclusion|introduction|results)/.test(f.lower) },
  { label: 'Business/metrics vocabulary', weight: 1.5, types: ['report', 'business-proposal'], test: (f) => /(quarterly|annual|monthly report|metrics?|kpi|dashboard|benchmark|trend|revenue|expense|performance|growth|customer acquisition|retention)/.test(f.lower) },
  { label: 'Data tables', weight: 1.5, types: ['report', 'business-proposal', 'research-paper'], test: (f) => f.tableCount >= 1 },
  { label: 'Statistics/percentages', weight: 1, types: ['report', 'research-paper'], test: (f) => f.percentCount >= 2 },
  { label: 'Structured numbered headings', weight: 1, types: ['report', 'research-paper'], test: (f) => f.headings.filter((h) => /^\d/.test(h)).length >= 2 },

  // ---- Research Paper ----
  { label: 'Academic section headers', weight: 2.5, types: ['research-paper'], test: (f) => /(abstract|literature review|research question|hypothes|sample size|peer.review|methodology|results and discussion|conclusion)/.test(f.lower) },
  { label: 'References section', weight: 3.5, types: ['research-paper'], test: (f) => f.referenceCount >= 1 },
  { label: 'Author-year citations', weight: 2.5, types: ['research-paper'], test: (f) => f.citationAuthorYear >= 1 },
  { label: 'Numbered citations', weight: 2, types: ['research-paper'], test: (f) => f.citationNumbered >= 2 },
  { label: '"et al." citations', weight: 2, types: ['research-paper'], test: (f) => f.citationEtAl >= 1 },
  { label: 'Journal/DOI markers', weight: 2, types: ['research-paper'], test: (f) => /(doi:|journal|isbn|ssrn|arxiv|published in|pp\.\s?\d+)/.test(f.lower) },

  // ---- Business Proposal ----
  { label: 'Proposal vocabulary', weight: 2.5, types: ['business-proposal'], test: (f) => /(value proposition|deliverables|milestones|timeline|scope of work|stakeholders|roi|return on investment|budget breakdown|cost estimate|pricing|payment terms|contract)/.test(f.lower) },
  { label: 'Literal proposal language', weight: 2.5, types: ['business-proposal'], test: (f) => /(proposal|proposal for|we propose|our approach|proposed solution|we recommend|next steps|projected roi)/.test(f.lower) },
  { label: 'Currency amounts', weight: 1.5, types: ['business-proposal', 'report'], test: (f) => f.currencyCount >= 1 },

  // ---- Ebook ----
  { label: 'Chapter headings', weight: 3, types: ['ebook', 'study-notes'], test: (f) => f.chapterCount >= 1 },
  { label: 'Book structure language', weight: 2, types: ['ebook'], test: (f) => /(table of contents|preface|prologue|epilogue|foreword|part one|part two|chapter one|chapter two|book)/.test(f.lower) },
  { label: 'Narrative long-form prose', weight: 1, types: ['ebook', 'article'], test: (f) => f.wordCount >= 800 && f.bulletItems < 4 && f.tableCount === 0 },

  // ---- Article ----
  { label: 'Publication/byline markers', weight: 2, types: ['article'], test: (f) => /(written by|published on|published in|author bio|blog post|magazine|editorial|guest post|feature article|article by|posted on)/.test(f.lower) },
  { label: 'Article framing', weight: 1.5, types: ['article'], test: (f) => /(introduction|conclusion|the article|this article|readers?|read more)/.test(f.lower) },
  { label: 'Scannable subheadings', weight: 1, types: ['article', 'report'], test: (f) => f.headingCount >= 3 && f.referenceCount === 0 },

  // ---- Meeting Notes ----
  { label: 'Meeting vocabulary', weight: 2.5, types: ['meeting-notes'], test: (f) => /(agenda|attendees|action items|next steps|follow-up|follow up|q&a|q & a|decisions?|discussed|meeting minutes|recap|participants|status update|owners?|due date)/.test(f.lower) },
  { label: 'Meeting event words', weight: 1.5, types: ['meeting-notes'], test: (f) => /(meeting|kickoff|sync|standup|retro|brainstorm|demo|handoff|review|call notes|weekly)/.test(f.lower) },
  { label: 'Action-item bullets', weight: 2, types: ['meeting-notes'], test: (f) => f.bulletItems >= 5 && /(owner|action|todo|to do|deadline|by friday|by next)/.test(f.lower) },

  // ---- General ----
  { label: 'Plain prose', weight: 1, types: ['general'], test: (f) => f.wordCount > 40 && f.headingCount === 0 && f.bulletItems < 2 },
];

// ---------------------------------------------------------------------------
// Scoring + confidence
// ---------------------------------------------------------------------------

function confidenceFromScores(scores: Record<DocType, number>, top: DocType, second: DocType): number {
  const topScore = scores[top];
  const secondScore = scores[second];
  // Margin between winner and runner-up drives confidence; absolute signal
  // strength raises the ceiling.
  const margin = topScore - secondScore;
  const strength = Math.min(topScore, 14);
  const confidence = 0.3 + Math.min(strength, 12) * 0.03 + Math.min(Math.max(margin, 0), 12) * 0.045;
  return clamp(confidence, 0.25, 0.97);
}

export function detectDocumentType(text: string): DocTypeDetection {
  if (!text || !text.trim()) {
    return { type: 'general', label: DOC_TYPE_LABELS.general, confidence: 0, matched: [] };
  }

  const features = buildFeatures(text);
  const scores: Record<DocType, number> = {
    general: 0,
    'study-notes': 0,
    report: 0,
    'research-paper': 0,
    'business-proposal': 0,
    ebook: 0,
    article: 0,
    'meeting-notes': 0,
  };

  const matchedByType: Record<DocType, string[]> = {
    general: [],
    'study-notes': [],
    report: [],
    'research-paper': [],
    'business-proposal': [],
    ebook: [],
    article: [],
    'meeting-notes': [],
  };

  for (const sig of SIGNALS) {
    if (!sig.test(features)) continue;
    for (const t of sig.types) {
      scores[t] += sig.weight;
      matchedByType[t].push(sig.label);
    }
  }

  // Normalize: base "general" floor so unknown text doesn't guess wildly.
  if (features.wordCount > 0) scores.general += 0.5;

  const sorted = (Object.entries(scores) as [DocType, number][]).sort((a, b) => b[1] - a[1]);
  const top = sorted[0][0];
  const second = sorted[1][0];

  // If nothing meaningful matched, report general with a low confidence.
  if (scores[top] <= 0.5) {
    return { type: 'general', label: DOC_TYPE_LABELS.general, confidence: 0.3, matched: [] };
  }

  const confidence = confidenceFromScores(scores, top, second);
  const matched = matchedByType[top].filter((v, i, a) => a.indexOf(v) === i);

  return { type: top, label: DOC_TYPE_LABELS[top], confidence, matched };
}
