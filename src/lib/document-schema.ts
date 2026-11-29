// Shared document schema + pure text helpers for Smart Document Studio.
//
// This module is intentionally free of Node-specific APIs so it can be imported
// from BOTH server-side API routes and the client-side bundle (Astro/Vite).
//
// The structured document JSON produced by the AI service is validated against
// this schema before anything is rendered.

export type DocType =
  | 'general'
  | 'study-notes'
  | 'report'
  | 'research-paper'
  | 'business-proposal'
  | 'ebook'
  | 'article'
  | 'meeting-notes';

export type DocStyle = 'academic' | 'professional' | 'minimal' | 'classic' | 'modern';

/** Table of Contents typographic & layout style presets. */
export type TocStylePreset = 'academic' | 'modern' | 'minimal' | 'professional' | 'book';

/** Dotted leader styles connecting headings to right-aligned page numbers. */
export type TocLeaderStyle = 'dots' | 'dashes' | 'line' | 'none';

/** Maximum heading level included in the Table of Contents. */
export type TocMaxLevel = 1 | 2 | 3;

/** Vertical density and item spacing for Table of Contents. */
export type TocDensity = 'compact' | 'normal' | 'relaxed';

/**
 * Individual Table of Contents entry.
 * Separates source heading data from user display overrides and supports manual entries.
 */
export interface TocEntry {
  /** Stable unique identifier for this TOC entry. */
  id: string;
  /** Effective display title shown in the TOC. */
  title: string;
  /** Heading / hierarchy level (1 = H1, 2 = H2, 3 = H3). */
  level: 1 | 2 | 3;
  /** True if this is a manual entry not tied to a source document heading. */
  isManual?: boolean;
  /** Stable ID of the source heading (if linked to a document heading). */
  sourceHeadingId?: string;
  /** Original text content of the source heading for sync and reset. */
  sourceHeadingText?: string;
  /** Original section index in doc.sections. */
  sourceSectionIdx?: number;
  /** User-customized title override (independent of source heading content). */
  customTitle?: string;
  /** Target page number (either user-defined for manual entries or computed by engine). */
  pageNumber?: number;
  /** Whether the user chose to hide/exclude this entry from the rendered TOC. */
  hidden?: boolean;
  /** Target anchor ID for click navigation (e.g. "adg-head-0"). */
  targetId?: string;
}

export interface TocOptions {
  /** Visual style preset for the TOC. */
  style?: TocStylePreset;
  /** Maximum heading level to include (1 = H1 only, 2 = H1+H2, 3 = H1+H2+H3). */
  maxLevel?: TocMaxLevel;
  /** Whether to show hierarchical numbers (e.g. 1, 1.1, 1.1.1). */
  showNumbers?: boolean;
  /** Whether to display right-aligned page numbers. */
  showPageNumbers?: boolean;
  /** Style of the leader between title and page number. */
  leaderStyle?: TocLeaderStyle;
  /** Custom heading title for the TOC (e.g. "Table of Contents", "Contents"). */
  title?: string;
  /** Vertical item spacing and line density. */
  density?: TocDensity;
  /** Custom font family stack for TOC text. */
  fontFamily?: string;
  /** List of custom / overridden / manual entries. */
  entries?: TocEntry[];
  /** Whether auto synchronization is enabled (defaults to true). */
  autoSync?: boolean;
  /** Last synchronization status message (e.g. "Synced with 8 headings"). */
  lastSyncStatus?: string;
  /** Timestamp of last manual or automatic refresh. */
  lastSyncTime?: number;
}

/** Configurable Running Header & Footer presentation options. */
export interface HeaderFooterOptions {
  /** Whether running header is displayed across body pages. */
  showHeader?: boolean;
  /** Whether running footer is displayed across body pages. */
  showFooter?: boolean;
  /** Running header text (defaults to document title). */
  headerText?: string;
  /** Horizontal alignment for running header text. */
  headerAlign?: 'left' | 'center' | 'right';
  /** Running footer text note (e.g. confidentiality, author note). */
  footerText?: string;
  /** Whether to show page numbers in the footer. */
  showPageNumbers?: boolean;
  /** When true, omits running header on the first body page. */
  differentFirstPage?: boolean;
}

export const DEFAULT_HEADER_FOOTER_OPTIONS: Required<HeaderFooterOptions> = {
  showHeader: false,
  showFooter: true,
  headerText: '',
  headerAlign: 'right',
  footerText: '',
  showPageNumbers: true,
  differentFirstPage: true,
};

export function normalizeHeaderFooterOptions(raw?: Partial<HeaderFooterOptions> | null, defaultTitle?: string): Required<HeaderFooterOptions> {
  const o = raw || {};
  const validAligns = ['left', 'center', 'right'];
  const showHeader = typeof o.showHeader === 'boolean' ? o.showHeader : Boolean(o.headerText && o.headerText.trim());
  const showFooter = typeof o.showFooter === 'boolean' ? o.showFooter : DEFAULT_HEADER_FOOTER_OPTIONS.showFooter;
  const headerText = typeof o.headerText === 'string' ? o.headerText : (defaultTitle || '');
  const headerAlign = validAligns.includes(o.headerAlign as any) ? (o.headerAlign as 'left' | 'center' | 'right') : DEFAULT_HEADER_FOOTER_OPTIONS.headerAlign;
  const footerText = typeof o.footerText === 'string' ? o.footerText : '';
  const showPageNumbers = typeof o.showPageNumbers === 'boolean' ? o.showPageNumbers : DEFAULT_HEADER_FOOTER_OPTIONS.showPageNumbers;
  const differentFirstPage = typeof o.differentFirstPage === 'boolean' ? o.differentFirstPage : DEFAULT_HEADER_FOOTER_OPTIONS.differentFirstPage;

  return { showHeader, showFooter, headerText, headerAlign, footerText, showPageNumbers, differentFirstPage };
}

// ---------------------------------------------------------------------------
// Font & Typography system
//
// Document-wide and section typography presentation options stored in
// `metadata.typography`. Overrides template font stacks, scale, line-height,
// and paragraph spacing while preserving document text and structure.
// ---------------------------------------------------------------------------

export type SupportedFontFamily =
  | 'Arial'
  | 'Georgia'
  | 'Times New Roman'
  | 'Calibri'
  | 'Roboto'
  | 'Open Sans'
  | 'Lato'
  | 'Verdana'
  | 'Garamond'
  | 'Cambria';

export interface SupportedFontMeta {
  name: SupportedFontFamily;
  category: 'sans-serif' | 'serif';
  source: 'system' | 'google';
  stack: string;
}

export const SUPPORTED_FONTS: SupportedFontMeta[] = [
  { name: 'Arial', category: 'sans-serif', source: 'system', stack: 'Arial, Helvetica, sans-serif' },
  { name: 'Georgia', category: 'serif', source: 'system', stack: "Georgia, 'Times New Roman', serif" },
  { name: 'Times New Roman', category: 'serif', source: 'system', stack: "'Times New Roman', Times, Georgia, serif" },
  { name: 'Calibri', category: 'sans-serif', source: 'system', stack: "Calibri, Candara, 'Segoe UI', Arial, sans-serif" },
  { name: 'Roboto', category: 'sans-serif', source: 'google', stack: "'Roboto', -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif" },
  { name: 'Open Sans', category: 'sans-serif', source: 'google', stack: "'Open Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" },
  { name: 'Lato', category: 'sans-serif', source: 'google', stack: "'Lato', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" },
  { name: 'Verdana', category: 'sans-serif', source: 'system', stack: 'Verdana, Geneva, sans-serif' },
  { name: 'Garamond', category: 'serif', source: 'system', stack: "Garamond, 'Baskerville', 'Times New Roman', serif" },
  { name: 'Cambria', category: 'serif', source: 'system', stack: "Cambria, Georgia, 'Times New Roman', serif" },
];

export const FONT_NAMES: SupportedFontFamily[] = SUPPORTED_FONTS.map((f) => f.name);

export interface FontPairingPreset {
  id: string;
  name: string;
  headingFont: SupportedFontFamily;
  bodyFont: SupportedFontFamily;
  desc: string;
}

export const FONT_PAIRING_PRESETS: FontPairingPreset[] = [
  {
    id: 'modern-digital',
    name: 'Modern Digital',
    headingFont: 'Open Sans',
    bodyFont: 'Roboto',
    desc: 'Clean, open sans-serif pairing engineered for effortless screen and print readability.',
  },
  {
    id: 'editorial-elegance',
    name: 'Editorial Elegance',
    headingFont: 'Garamond',
    bodyFont: 'Georgia',
    desc: 'Refined literary serif hierarchy with warm letterforms and classical bookish charm.',
  },
  {
    id: 'corporate-executive',
    name: 'Corporate Executive',
    headingFont: 'Arial',
    bodyFont: 'Calibri',
    desc: 'High-contrast modern corporate standard suited for briefings, memos, and executive proposals.',
  },
  {
    id: 'scholarly-formal',
    name: 'Scholarly Formal',
    headingFont: 'Cambria',
    bodyFont: 'Times New Roman',
    desc: 'Traditional academic publishing style matching journals, theses, and formal research.',
  },
  {
    id: 'humanist-friendly',
    name: 'Humanist Friendly',
    headingFont: 'Lato',
    bodyFont: 'Open Sans',
    desc: 'Warm, approachable sans-serif pairing with harmonious proportions and relaxed rhythm.',
  },
  {
    id: 'contemporary-hybrid',
    name: 'Contemporary Hybrid',
    headingFont: 'Georgia',
    bodyFont: 'Verdana',
    desc: 'Expressive serif headers grounded by highly legible, open-aperture body typography.',
  },
];

export interface TypographyOptions {
  headingFont?: SupportedFontFamily | string;
  bodyFont?: SupportedFontFamily | string;
  baseFontSize?: string;
  lineHeight?: string;
  paragraphSpacing?: string;
  letterSpacing?: string;
  headingWeight?: string;
}

export const DEFAULT_TYPOGRAPHY_OPTIONS: Required<TypographyOptions> = {
  headingFont: '',
  bodyFont: '',
  baseFontSize: '11pt',
  lineHeight: '1.6',
  paragraphSpacing: '10pt',
  letterSpacing: 'normal',
  headingWeight: '700',
};

export function normalizeTypographyOptions(raw?: Partial<TypographyOptions> | null): Required<TypographyOptions> {
  const o = raw || {};
  const headingFont = typeof o.headingFont === 'string' ? o.headingFont.trim() : '';
  const bodyFont = typeof o.bodyFont === 'string' ? o.bodyFont.trim() : '';
  const baseFontSize = typeof o.baseFontSize === 'string' && o.baseFontSize.trim() ? o.baseFontSize.trim() : DEFAULT_TYPOGRAPHY_OPTIONS.baseFontSize;
  const lineHeight = typeof o.lineHeight === 'string' && o.lineHeight.trim() ? o.lineHeight.trim() : DEFAULT_TYPOGRAPHY_OPTIONS.lineHeight;
  const paragraphSpacing = typeof o.paragraphSpacing === 'string' && o.paragraphSpacing.trim() ? o.paragraphSpacing.trim() : DEFAULT_TYPOGRAPHY_OPTIONS.paragraphSpacing;
  const letterSpacing = typeof o.letterSpacing === 'string' && o.letterSpacing.trim() ? o.letterSpacing.trim() : DEFAULT_TYPOGRAPHY_OPTIONS.letterSpacing;
  const headingWeight = typeof o.headingWeight === 'string' && o.headingWeight.trim() ? o.headingWeight.trim() : DEFAULT_TYPOGRAPHY_OPTIONS.headingWeight;

  return {
    headingFont,
    bodyFont,
    baseFontSize,
    lineHeight,
    paragraphSpacing,
    letterSpacing,
    headingWeight,
  };
}

// ---------------------------------------------------------------------------
// Page numbering
//
// Page numbers are a presentation concern stored alongside the header/footer
// options in `metadata.pageNumbers`. They are never written into body content.
// The numbering is always recomputed from the ACTUAL rendered page count, so it
// stays in sync with pagination after any edit.
// ---------------------------------------------------------------------------

/** Visual anchor for a page number on the printed page. */
export type PageNumberPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

/** Number sequence style. */
export type PageNumberFormat = 'arabic' | 'lower-roman' | 'upper-roman' | 'alphabetic';

export const PAGE_NUMBER_POSITIONS: PageNumberPosition[] = [
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

export const PAGE_NUMBER_FORMATS: PageNumberFormat[] = ['arabic', 'lower-roman', 'upper-roman', 'alphabetic'];

export const PAGE_NUMBER_FORMAT_LABELS: Record<PageNumberFormat, string> = {
  arabic: '1, 2, 3',
  'lower-roman': 'i, ii, iii',
  'upper-roman': 'I, II, III',
  alphabetic: 'A, B, C',
};

/**
 * A numbering section overrides format/position/restart for a physical page
 * range. Sections are optional; without any, the document uses one sequence.
 */
export interface PageNumberSection {
  /** Stable id (client-generated) so the settings UI can edit rows. */
  id: string;
  /** 1-based physical page where this section starts. */
  startPage: number;
  /** 1-based physical page where it ends (inclusive). Null/undefined = end. */
  endPage?: number | null;
  /** Number format for this section. Falls back to the global format. */
  format?: PageNumberFormat;
  /** Position for this section. Falls back to the global/odd/even position. */
  position?: PageNumberPosition;
  /** Restart the counter at this value on `startPage`. Null = continue. */
  restartAt?: number | null;
  /** Hide numbers inside the section (counter still advances). */
  hide?: boolean;
}

export interface PageNumberOptions {
  /** Master switch. Defaults to true (matching the legacy behaviour). */
  enabled?: boolean;
  /** Default position for every numbered page. */
  position?: PageNumberPosition;
  /** Default number format. */
  format?: PageNumberFormat;
  /** First physical page that carries a number. Null = first body page. */
  startPage?: number | null;
  /** Last physical page that carries a number. Null = last page. */
  endPage?: number | null;
  /** Number to begin counting from on the first numbered page. Defaults to 1. */
  startNumber?: number;
  /** Hide the number on the first numbered page (counter still advances). */
  hideFirstPage?: boolean;
  /** Render the label as "Page X of Y". */
  showOfTotal?: boolean;
  /** Use different positions for odd and even physical pages. */
  differentOddEven?: boolean;
  oddPosition?: PageNumberPosition;
  evenPosition?: PageNumberPosition;
  /** Individual physical pages that should not show a number. */
  hiddenPages?: number[];
  /** Advanced per-range sections (different formats / restarts). */
  sections?: PageNumberSection[];
}

export interface ResolvedPageNumberOptions {
  enabled: boolean;
  position: PageNumberPosition;
  format: PageNumberFormat;
  startPage: number | null;
  endPage: number | null;
  startNumber: number;
  hideFirstPage: boolean;
  showOfTotal: boolean;
  differentOddEven: boolean;
  oddPosition: PageNumberPosition;
  evenPosition: PageNumberPosition;
  hiddenPages: number[];
  sections: PageNumberSection[];
}

export const DEFAULT_PAGE_NUMBER_OPTIONS: ResolvedPageNumberOptions = {
  enabled: true,
  position: 'bottom-right',
  format: 'arabic',
  startPage: null,
  endPage: null,
  startNumber: 1,
  hideFirstPage: false,
  showOfTotal: false,
  differentOddEven: false,
  oddPosition: 'bottom-right',
  evenPosition: 'bottom-left',
  hiddenPages: [],
  sections: [],
};

function isValidPosition(v: unknown): v is PageNumberPosition {
  return typeof v === 'string' && (PAGE_NUMBER_POSITIONS as string[]).includes(v);
}

function isValidFormat(v: unknown): v is PageNumberFormat {
  return typeof v === 'string' && (PAGE_NUMBER_FORMATS as string[]).includes(v);
}

function positiveInt(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : null;
}

export function normalizePageNumberOptions(raw?: Partial<PageNumberOptions> | null): ResolvedPageNumberOptions {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<PageNumberOptions>;
  const sectionsRaw = Array.isArray(o.sections) ? o.sections : [];
  const sections: PageNumberSection[] = [];
  sectionsRaw.forEach((s, i) => {
    if (!s || typeof s !== 'object') return;
    const start = positiveInt((s as any).startPage);
    if (start == null) return;
    const end = positiveInt((s as any).endPage);
    const section: PageNumberSection = {
      id: typeof (s as any).id === 'string' && (s as any).id.trim() ? (s as any).id.trim() : `pn-section-${i + 1}`,
      startPage: start,
      endPage: end != null && end >= start ? end : null,
    };
    if (isValidFormat((s as any).format)) section.format = (s as any).format;
    if (isValidPosition((s as any).position)) section.position = (s as any).position;
    const restart = positiveInt((s as any).restartAt);
    if (restart != null) section.restartAt = restart;
    if ((s as any).hide === true) section.hide = true;
    sections.push(section);
  });
  sections.sort((a, b) => a.startPage - b.startPage);

  const hiddenPages = Array.isArray(o.hiddenPages)
    ? Array.from(new Set(o.hiddenPages.map(positiveInt).filter((n): n is number => n != null))).sort((a, b) => a - b)
    : [];

  return {
    enabled: typeof o.enabled === 'boolean' ? o.enabled : DEFAULT_PAGE_NUMBER_OPTIONS.enabled,
    position: isValidPosition(o.position) ? o.position : DEFAULT_PAGE_NUMBER_OPTIONS.position,
    format: isValidFormat(o.format) ? o.format : DEFAULT_PAGE_NUMBER_OPTIONS.format,
    startPage: positiveInt(o.startPage),
    endPage: positiveInt(o.endPage),
    startNumber: positiveInt(o.startNumber) ?? DEFAULT_PAGE_NUMBER_OPTIONS.startNumber,
    hideFirstPage: typeof o.hideFirstPage === 'boolean' ? o.hideFirstPage : DEFAULT_PAGE_NUMBER_OPTIONS.hideFirstPage,
    showOfTotal: typeof o.showOfTotal === 'boolean' ? o.showOfTotal : DEFAULT_PAGE_NUMBER_OPTIONS.showOfTotal,
    differentOddEven: typeof o.differentOddEven === 'boolean' ? o.differentOddEven : DEFAULT_PAGE_NUMBER_OPTIONS.differentOddEven,
    oddPosition: isValidPosition(o.oddPosition) ? o.oddPosition : DEFAULT_PAGE_NUMBER_OPTIONS.oddPosition,
    evenPosition: isValidPosition(o.evenPosition) ? o.evenPosition : DEFAULT_PAGE_NUMBER_OPTIONS.evenPosition,
    hiddenPages,
    sections,
  };
}

/** Format a positive integer using a page-number format. Returns '' for < 1. */
export function formatPageNumber(value: number, format: PageNumberFormat): string {
  const n = Math.floor(value);
  if (!Number.isFinite(n) || n < 1) return '';
  if (format === 'arabic') return String(n);
  if (format === 'alphabetic') return toAlphabetic(n);
  const roman = toRoman(n);
  return format === 'upper-roman' ? roman : roman.toLowerCase();
}

function toRoman(value: number): string {
  if (value >= 4000) return String(value);
  const table: [number, string][] = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
    [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let n = value;
  let out = '';
  for (const [v, sym] of table) {
    while (n >= v) { out += sym; n -= v; }
  }
  return out;
}

/** 1 -> A, 26 -> Z, 27 -> AA, 28 -> AB (spreadsheet-style). */
function toAlphabetic(value: number): string {
  let n = value;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export interface PageNumberEntry {
  /** 1-based physical page. */
  page: number;
  /** Raw counter value for this page (null when outside the numbered range). */
  number: number | null;
  /** Final display label (already formatted, includes "Page X of Y" if enabled). */
  label: string | null;
  /** Resolved anchor position (null when no number is shown). */
  position: PageNumberPosition | null;
  /** True when a number would exist but is hidden on this page. */
  hidden: boolean;
}

/**
 * Compute the label for every physical page from the ACTUAL page count.
 * Front matter (cover + TOC) is excluded from the default start page, matching
 * the existing renderer behaviour. Hidden pages still advance the counter.
 */
export function computePageNumbering(
  totalPages: number,
  frontCount: number,
  options?: Partial<PageNumberOptions> | null,
): PageNumberEntry[] {
  const total = Math.max(1, Math.floor(totalPages) || 1);
  const front = Math.max(0, Math.floor(frontCount) || 0);
  const o = normalizePageNumberOptions(options);
  const entries: PageNumberEntry[] = [];

  if (!o.enabled) {
    for (let p = 1; p <= total; p++) {
      entries.push({ page: p, number: null, label: null, position: null, hidden: false });
    }
    return entries;
  }

  const rawStart = o.startPage ?? front + 1;
  const start = Math.min(Math.max(1, rawStart), total);
  const rawEnd = o.endPage ?? total;
  const end = Math.min(Math.max(start, rawEnd), total);
  const totalInRange = end - start + 1;
  const hiddenSet = new Set(o.hiddenPages);

  const sectionAt = (page: number): PageNumberSection | null => {
    let found: PageNumberSection | null = null;
    for (const s of o.sections) {
      if (s.startPage > page) break;
      const sEnd = s.endPage == null ? total : s.endPage;
      if (page <= sEnd) found = s;
    }
    return found;
  };

  let counter = 0;
  for (let p = 1; p <= total; p++) {
    if (p < start || p > end) {
      entries.push({ page: p, number: null, label: null, position: null, hidden: false });
      continue;
    }
    const section = sectionAt(p);
    if (counter === 0) counter = o.startNumber ?? 1;
    if (section && section.startPage === p && section.restartAt != null) {
      counter = section.restartAt;
    }
    const format = section?.format || o.format;
    const position = section?.position
      || (o.differentOddEven ? (p % 2 === 1 ? o.oddPosition : o.evenPosition) : o.position);
    const hidden = hiddenSet.has(p) || section?.hide === true || (o.hideFirstPage && p === start);
    const number = counter;
    const formatted = formatPageNumber(counter, format);
    const label = hidden || !formatted
      ? null
      : o.showOfTotal
        ? `Page ${formatted} of ${totalInRange}`
        : formatted;
    entries.push({ page: p, number, label, position: label ? position : null, hidden });
    counter++;
  }
  return entries;
}

export type ResolvedTocOptions = Required<Omit<TocOptions, 'fontFamily' | 'lastSyncTime'>> & {
  fontFamily?: string;
  lastSyncTime?: number;
};

export const DEFAULT_TOC_OPTIONS: ResolvedTocOptions = {
  style: 'professional',
  maxLevel: 3,
  showNumbers: true,
  showPageNumbers: true,
  leaderStyle: 'dots',
  title: 'Table of Contents',
  density: 'normal',
  entries: [],
  autoSync: true,
  lastSyncStatus: 'Synchronized with document headings',
};

export const TOC_STYLE_LABELS: Record<TocStylePreset, { label: string; desc: string }> = {
  academic: {
    label: 'Academic Classic',
    desc: 'Formal scholarly hierarchy with small caps header, classic dot leader, and structured indents.',
  },
  modern: {
    label: 'Modern',
    desc: 'Clean sans-serif layout with airy vertical spacing, subtle leader, and contemporary aesthetic.',
  },
  minimal: {
    label: 'Minimal',
    desc: 'Understated simplicity with subtle hairline dividers, muted leaders, and ultra-clean spacing.',
  },
  professional: {
    label: 'Professional',
    desc: 'Corporate report typesetting with bold accent numbering and prominent dot leaders.',
  },
  book: {
    label: 'Book Style',
    desc: 'Monograph typesetting with generous chapter spacing, elegant serif hierarchy, and spaced dots.',
  },
};

export function normalizeTocOptions(raw?: Partial<TocOptions> | null): ResolvedTocOptions {
  const o = raw || {};
  const validStyles: TocStylePreset[] = ['academic', 'modern', 'minimal', 'professional', 'book'];
  const validLeaders: TocLeaderStyle[] = ['dots', 'dashes', 'line', 'none'];
  const validDensities: TocDensity[] = ['compact', 'normal', 'relaxed'];

  const style = validStyles.includes(o.style as any) ? (o.style as TocStylePreset) : DEFAULT_TOC_OPTIONS.style;
  const maxLevel = o.maxLevel === 1 || o.maxLevel === 2 || o.maxLevel === 3 ? o.maxLevel : DEFAULT_TOC_OPTIONS.maxLevel;
  const showNumbers = typeof o.showNumbers === 'boolean' ? o.showNumbers : DEFAULT_TOC_OPTIONS.showNumbers;
  const showPageNumbers = typeof o.showPageNumbers === 'boolean' ? o.showPageNumbers : DEFAULT_TOC_OPTIONS.showPageNumbers;
  const leaderStyle = validLeaders.includes(o.leaderStyle as any) ? (o.leaderStyle as TocLeaderStyle) : DEFAULT_TOC_OPTIONS.leaderStyle;
  const density = validDensities.includes(o.density as any) ? (o.density as TocDensity) : DEFAULT_TOC_OPTIONS.density;
  const title = typeof o.title === 'string' && o.title.trim() ? o.title.trim() : (style === 'modern' || style === 'minimal' || style === 'book' ? 'Contents' : DEFAULT_TOC_OPTIONS.title);
  const autoSync = typeof o.autoSync === 'boolean' ? o.autoSync : true;
  const lastSyncStatus = typeof o.lastSyncStatus === 'string' && o.lastSyncStatus.trim() ? o.lastSyncStatus.trim() : DEFAULT_TOC_OPTIONS.lastSyncStatus;
  const lastSyncTime = typeof o.lastSyncTime === 'number' ? o.lastSyncTime : undefined;
  const fontFamily = typeof o.fontFamily === 'string' && o.fontFamily.trim() ? o.fontFamily.trim() : undefined;

  const entries: TocEntry[] = Array.isArray(o.entries)
    ? o.entries
        .filter((e): e is Record<string, any> => !!e && typeof e === 'object')
        .map((e, i): TocEntry => {
          const id = typeof e.id === 'string' && e.id.trim() ? e.id.trim() : `toc-entry-${i}`;
          const entTitle = typeof e.title === 'string' ? e.title.trim() : `Entry ${i + 1}`;
          const lvl = e.level === 1 || e.level === 2 || e.level === 3 ? e.level : (1 as const);
          const entry: TocEntry = {
            id,
            title: entTitle,
            level: lvl,
          };
          if (typeof e.isManual === 'boolean') entry.isManual = e.isManual;
          if (typeof e.sourceHeadingId === 'string') entry.sourceHeadingId = e.sourceHeadingId;
          if (typeof e.sourceHeadingText === 'string') entry.sourceHeadingText = e.sourceHeadingText;
          if (typeof e.sourceSectionIdx === 'number') entry.sourceSectionIdx = e.sourceSectionIdx;
          if (typeof e.customTitle === 'string' && e.customTitle.trim()) entry.customTitle = e.customTitle.trim();
          if (typeof e.pageNumber === 'number' && Number.isFinite(e.pageNumber)) entry.pageNumber = e.pageNumber;
          if (typeof e.hidden === 'boolean') entry.hidden = e.hidden;
          if (typeof e.targetId === 'string' && e.targetId.trim()) entry.targetId = e.targetId.trim();
          return entry;
        })
    : [];

  return {
    style,
    maxLevel,
    showNumbers,
    showPageNumbers,
    leaderStyle,
    density,
    title,
    entries,
    autoSync,
    lastSyncStatus,
    lastSyncTime,
    fontFamily,
  };
}

export interface AiOptions {
  organize: boolean;
  headings: boolean;
  grammar: boolean;
  toc: boolean;
  lists: boolean;
  tables: boolean;
  cover?: boolean;
  tocOptions?: TocOptions;
}

/** Horizontal alignment a text block can carry (set from the editor toolbar). */
export type TextAlign = 'left' | 'center' | 'right' | 'justify';

const TEXT_ALIGNS: readonly string[] = ['left', 'center', 'right', 'justify'];

/** Carry a valid `align` (if any) from the raw object onto a normalized section. */
function withAlign<T extends { align?: TextAlign }>(section: T, raw: Record<string, unknown>): T {
  const a = asString(raw.align).trim().toLowerCase();
  if (TEXT_ALIGNS.includes(a)) section.align = a as TextAlign;
  return section;
}

export type DocSection =
  | { type: 'heading'; level: 1 | 2 | 3; content: string; rich?: string; align?: TextAlign; id?: string }
  | { type: 'paragraph'; content: string; rich?: string; align?: TextAlign }
  | { type: 'quote'; content: string; rich?: string; align?: TextAlign }
  | { type: 'bullet_list'; items: string[]; richItems?: string[]; align?: TextAlign }
  | { type: 'numbered_list'; items: string[]; richItems?: string[]; align?: TextAlign }
  | {
      type: 'table';
      headers: string[];
      rows: string[][];
      richHeaders?: string[];
      richRows?: string[][];
      colWidths?: number[];
      alignments?: ('left' | 'center' | 'right')[];
      borders?: 'grid' | 'clean' | 'none';
      cellAligns?: Record<string, 'left' | 'center' | 'right'>;
      cellBgs?: Record<string, string>;
      cellProps?: Record<string, { colspan?: number; rowspan?: number }>;
    }
  // Semantic study/interview labels ("Definition", "Example", "Interview Answer").
  // A label block carries only the label text; the content follows as its own
  // block(s) so pagination can keep the pair together (keep-with-next).
  | { type: 'semantic_label'; label: string; align?: TextAlign }
  // Monospace blocks that must preserve every line break / indentation verbatim.
  | { type: 'code_block'; content: string; align?: TextAlign }
  | { type: 'diagram'; content: string; align?: TextAlign }
  // Imported or user-inserted image (always a local data: URL, never uploaded
  // anywhere). Rendered at max-width so it never overflows a page. `width` is
  // a percentage of the content width; `align` positions the block; `caption`
  // renders as a small line under the image.
  | { type: 'image'; src: string; alt?: string; align?: 'left' | 'center' | 'right'; width?: number; caption?: string }
  | { type: 'page_break' };

export interface DocMetadata {
  title: string;
  subtitle?: string;
  author?: string;
  date?: string;
  /** Output language of the document (e.g. "en", "es"). Drives the lang on the
   *  rendered pages and the print window. Defaults to English. */
  language?: string;
  /** Visual formatting style preset. Defaults to "professional". */
  style?: DocStyle;
  /** Configurable Table of Contents presentation options. */
  tocOptions?: TocOptions;
  /** Configurable Running Header & Footer presentation options. */
  headerFooter?: HeaderFooterOptions;
  /** Configurable Page Numbering presentation options. */
  pageNumbers?: PageNumberOptions;
  /** Configurable Global Typography settings. */
  typography?: TypographyOptions;
}

export interface GeneratedDocument {
  metadata: DocMetadata;
  sections: DocSection[];
  /** Unfiltered sections from the analyzer (before detection toggles are applied). */
  allSections?: DocSection[];
}

export const DOC_TYPES: DocType[] = [
  'general',
  'study-notes',
  'report',
  'research-paper',
  'business-proposal',
  'ebook',
  'article',
  'meeting-notes',
];

export const DOC_STYLES: DocStyle[] = ['academic', 'professional', 'minimal', 'classic', 'modern'];

export const DOC_TYPE_LABELS: Record<DocType, string> = {
  general: 'General Document',
  'study-notes': 'Study Notes',
  report: 'Report',
  'research-paper': 'Research Paper',
  'business-proposal': 'Business Proposal',
  ebook: 'Ebook',
  article: 'Article',
  'meeting-notes': 'Meeting Notes',
};

export const STYLE_LABELS: Record<DocStyle, string> = {
  academic: 'Academic',
  professional: 'Professional',
  minimal: 'Minimal',
  classic: 'Classic',
  modern: 'Modern',
};

export const DOC_TYPE_GUIDES: Record<DocType, string> = {
  general:
    'a clear, well-organized general document. Use headings for the major parts and keep the author\'s original structure where it is already sensible.',
  'study-notes':
    'study notes. Structure them around topics, key concepts, and summaries. Use short bullet lists for key points and numbered steps where order matters.',
  report:
    'a professional report. Structure it with clear sections such as an executive summary, findings, and conclusions when the content supports them.',
  'research-paper':
    'an academic-style research paper. Organize the material into logical sections (for example introduction, methods, results, discussion, references where the content actually provides them) and preserve every citation or reference exactly.',
  'business-proposal':
    'a business proposal. Organize the material around the problem, proposed solution, approach, timeline, and costs when the content actually provides them.',
  ebook:
    'an ebook. Organize it into chapters and subsections. Use level 1 headings for chapters and level 2-3 for subsections.',
  article:
    'an article. Use a clear title and logical sections with subheadings that a reader can scan quickly.',
  'meeting-notes':
    'meeting notes. Structure them around the agenda, decisions, action items, and owners. Use bullet lists for decisions and next steps.',
};

export const MAX_INPUT_CHARS = 500_000;
export const CHUNK_TARGET_CHARS = 12_000;
export const MAX_ANALYZE_CHARS = 40_000;

// ---------------------------------------------------------------------------
// Text statistics (client + server)
// ---------------------------------------------------------------------------

export interface TextStats {
  words: number;
  chars: number;
  charsNoSpaces: number;
  paragraphs: number;
  pages: number;
}

const WORDS_PER_PAGE = 450;

export function textStats(text: string): TextStats {
  const normalized = text.replace(/\u00a0/g, ' ');
  const words = normalized.trim() ? normalized.trim().split(/\s+/).length : 0;
  const chars = text.length;
  const charsNoSpaces = text.replace(/\s/g, '').length;
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean).length;
  const pages = words ? Math.max(1, Math.ceil(words / WORDS_PER_PAGE)) : 0;
  return { words, chars, charsNoSpaces, paragraphs, pages };
}

// ---------------------------------------------------------------------------
// Chunking — long documents are a core feature. We split by paragraph
// boundaries and never cut a paragraph in half unless a single paragraph is
// itself larger than the chunk target.
// ---------------------------------------------------------------------------

export function splitIntoChunks(text: string, target = CHUNK_TARGET_CHARS): string[] {
  const clean = text.replace(/\r\n?/g, '\n');
  // A "paragraph" here is any run of text separated by blank lines. This keeps
  // multi-line list blocks and quoted citations together as a unit.
  const paragraphs = clean.split(/\n\s*\n/).map((p) => p.replace(/\s+$/g, '').trim());

  const chunks: string[] = [];
  let current = '';

  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };

  for (const para of paragraphs) {
    if (!para.trim()) continue;
    if (para.length > target) {
      // Single paragraph larger than the target — split on sentence boundaries.
      flush();
      const pieces = splitLongParagraph(para, target);
      chunks.push(...pieces);
      continue;
    }
    if (current.length + para.length + 2 > target) {
      flush();
    }
    current = current ? current + '\n\n' + para : para;
  }
  flush();

  return chunks.length ? chunks : [clean];
}

function splitLongParagraph(paragraph: string, target: number): string[] {
  const sentences = paragraph
    .replace(/([.!?])\s+(?=[A-Z0-9"'“«])/g, '$1\n')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const pieces: string[] = [];
  let buf = '';
  for (const sentence of sentences) {
    if (buf.length + sentence.length + 1 > target && buf) {
      pieces.push(buf.trim());
      buf = '';
    }
    buf = buf ? buf + ' ' + sentence : sentence;
  }
  if (buf) pieces.push(buf.trim());
  if (!pieces.length) pieces.push(paragraph);
  return pieces;
}

// ---------------------------------------------------------------------------
// Schema normalization — the single gatekeeper that turns raw AI JSON into a
// safe, valid document. It is lenient about malformed blocks (drops them) but
// strict about what passes through, and it never fabricates content.
// ---------------------------------------------------------------------------

function asString(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function clampLevel(level: number): 1 | 2 | 3 {
  if (level >= 3) return 3;
  if (level <= 1) return 1;
  return 2;
}

const MAX_LIST_ITEMS = 200;
const MAX_TABLE_COLS = 20;
const MAX_TABLE_ROWS = 400;

export function normalizeSections(raw: unknown): DocSection[] {
  const list = asArray(raw);
  const out: DocSection[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const type = asString(obj.type);
    if (type === 'heading') {
      const content = asString(obj.content).trim();
      if (!content) continue;
      const headSec: any = { type: 'heading', level: clampLevel(Number(obj.level) || 1), content };
      const secId = asString(obj.id).trim();
      if (secId) headSec.id = secId;
      out.push(withAlign(headSec, obj));
    } else if (type === 'paragraph') {
      const content = asString(obj.content).trim();
      if (content) out.push(withAlign({ type: 'paragraph', content }, obj));
    } else if (type === 'quote') {
      const content = asString(obj.content).trim();
      if (content) out.push(withAlign({ type: 'quote', content }, obj));
    } else if (type === 'bullet_list' || type === 'numbered_list') {
      const items = asArray(obj.items)
        .map(asString)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, MAX_LIST_ITEMS);
      if (items.length) out.push(withAlign({ type, items }, obj));
    } else if (type === 'table') {
      const headers = asArray(obj.headers).map(asString).map((s) => s.trim()).filter(Boolean).slice(0, MAX_TABLE_COLS);
      const rows = asArray(obj.rows)
        .filter((r) => Array.isArray(r))
        .slice(0, MAX_TABLE_ROWS)
        .map((r) => asArray(r).map(asString).map((s) => s.trim()).slice(0, MAX_TABLE_COLS));
      if (headers.length || rows.length) {
        const tableSec: DocSection = { type: 'table', headers, rows };
        if (Array.isArray(obj.richHeaders)) (tableSec as any).richHeaders = obj.richHeaders;
        if (Array.isArray(obj.richRows)) (tableSec as any).richRows = obj.richRows;
        if (Array.isArray(obj.colWidths)) (tableSec as any).colWidths = obj.colWidths;
        if (Array.isArray(obj.alignments)) (tableSec as any).alignments = obj.alignments;
        if (obj.borders === 'grid' || obj.borders === 'clean' || obj.borders === 'none') (tableSec as any).borders = obj.borders;
        if (obj.cellAligns && typeof obj.cellAligns === 'object') (tableSec as any).cellAligns = obj.cellAligns;
        if (obj.cellBgs && typeof obj.cellBgs === 'object') (tableSec as any).cellBgs = obj.cellBgs;
        if (obj.cellProps && typeof obj.cellProps === 'object') (tableSec as any).cellProps = obj.cellProps;
        out.push(tableSec);
      }
    } else if (type === 'semantic_label') {
      const label = asString(obj.label).trim().replace(/:\s*$/, '');
      if (label) out.push(withAlign({ type: 'semantic_label', label }, obj));
    } else if (type === 'code_block' || type === 'diagram') {
      const content = asString(obj.content).trim();
      if (content) out.push(withAlign({ type, content }, obj));
    } else if (type === 'image') {
      // Only accept local data: URLs (imported or user-inserted images).
      const src = asString(obj.src).trim();
      if (/^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=\s]+$/i.test(src) && src.length < 4_000_000) {
        const alt = asString(obj.alt).trim().slice(0, 200);
        const caption = asString(obj.caption).trim().slice(0, 300);
        const alignRaw = asString(obj.align).trim().toLowerCase();
        const align = alignRaw === 'left' || alignRaw === 'right' ? alignRaw : undefined;
        const widthNum = Number(obj.width);
        const width = Number.isFinite(widthNum) && widthNum >= 15 && widthNum <= 100 ? Math.round(widthNum) : undefined;
        const img: { type: 'image'; src: string; alt?: string; caption?: string; align?: 'left' | 'right' | 'center'; width?: number } = { type: 'image', src };
        if (alt) img.alt = alt;
        if (caption) img.caption = caption;
        if (align) img.align = align;
        if (width) img.width = width;
        out.push(img);
      }
    } else if (type === 'page_break') {
      out.push({ type: 'page_break' });
    }
  }
  return out;
}

export function normalizeMetadata(raw: unknown): DocMetadata {
  const meta = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const title = asString(meta.title).trim();
  const subtitle = asString(meta.subtitle).trim();
  const author = asString(meta.author).trim();
  const date = asString(meta.date).trim();
  const style = asString(meta.style).trim().toLowerCase();
  const out: DocMetadata = { title: title || 'Untitled Document' };
  if (subtitle) out.subtitle = subtitle;
  if (author) out.author = author;
  if (date) out.date = date;
  if (DOC_STYLES.includes(style as DocStyle)) out.style = style as DocStyle;
  if (meta.tocOptions && typeof meta.tocOptions === 'object') {
    out.tocOptions = normalizeTocOptions(meta.tocOptions as Partial<TocOptions>);
  }
  if (meta.headerFooter && typeof meta.headerFooter === 'object') {
    out.headerFooter = normalizeHeaderFooterOptions(meta.headerFooter as Partial<HeaderFooterOptions>, title);
  }
  if (meta.pageNumbers && typeof meta.pageNumbers === 'object') {
    out.pageNumbers = normalizePageNumberOptions(meta.pageNumbers as Partial<PageNumberOptions>);
  }
  if (meta.typography && typeof meta.typography === 'object') {
    out.typography = normalizeTypographyOptions(meta.typography as Partial<TypographyOptions>);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Deterministic fallback — if a chunk cannot be processed by the AI (after a
// retry), we fall back to a simple local structuring pass so the author's text
// is never lost. This is intentionally conservative: it preserves wording
// verbatim and only converts clear line markers into lists.
// ---------------------------------------------------------------------------

const BULLET_RE = /^\s*[-*•▪◦·>]\s+/;
const NUMBERED_RE = /^\s*\d+[.)]\s+/;

export function fallbackSectionsFromText(text: string): DocSection[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const sections: DocSection[] = [];
  let buffer: string[] = [];
  let listKind: 'bullet_list' | 'numbered_list' | null = null;

  const flushBuffer = () => {
    const para = buffer.join(' ').replace(/\s+/g, ' ').trim();
    if (para) sections.push({ type: 'paragraph', content: para });
    buffer = [];
  };

  const flushList = () => {
    const items = buffer.map((l) => l.replace(BULLET_RE, '').replace(NUMBERED_RE, '').trim()).filter(Boolean);
    if (items.length) sections.push({ type: listKind!, items });
    buffer = [];
    listKind = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (listKind) flushList();
      else flushBuffer();
      continue;
    }
    if (BULLET_RE.test(line)) {
      if (listKind && listKind !== 'bullet_list') flushList();
      if (!listKind) flushBuffer();
      listKind = 'bullet_list';
      buffer.push(line);
      continue;
    }
    if (NUMBERED_RE.test(line)) {
      if (listKind && listKind !== 'numbered_list') flushList();
      if (!listKind) flushBuffer();
      listKind = 'numbered_list';
      buffer.push(line);
      continue;
    }
    if (listKind) {
      // Indented continuation of a list item, or a new sentence in the item.
      buffer[buffer.length - 1] = buffer[buffer.length - 1] + ' ' + line;
      continue;
    }
    buffer.push(line);
  }
  if (listKind) flushList();
  else flushBuffer();

  return sections;
}

// ---------------------------------------------------------------------------
// Misc helpers used by both sides
// ---------------------------------------------------------------------------

export function guessTitleFromText(text: string, fallback = 'Untitled Document'): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (line.length <= 120) return line;
  }
  return fallback;
}

export function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ---------------------------------------------------------------------------
// Section filtering — applied after analysis so the detection toggles
// (headings / lists / tables / quotes) never require re-parsing the document.
// ---------------------------------------------------------------------------

export function filterSectionsByOptions(sections: DocSection[], options: Partial<AiOptions> | null | undefined): DocSection[] {
  if (!options) return sections;
  const keep = (s: DocSection): boolean => {
    if (!s || typeof s !== 'object') return false;
    switch (s.type) {
      case 'heading': return options.headings !== false;
      case 'bullet_list':
      case 'numbered_list': return options.lists !== false;
      case 'table': return options.tables !== false;
      case 'quote': return options.quotes !== false;
      case 'paragraph': return true;
      default: return true;
    }
  };
  return sections.filter(keep);
}

// Fast non-crypto string hash (FNV-1a over code units with an avalanche pass).
// Only ever used for cache keys — collisions are harmless because the cached
// analysis is validated against the same inputs that produced the key.
export function hashText(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
  }
  return (h1 >>> 0).toString(36) + '-' + (h2 >>> 0).toString(36);
}
