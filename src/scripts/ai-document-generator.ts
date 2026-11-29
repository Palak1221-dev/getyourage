// Smart Document Analyzer â€” Client Script
// Runs entirely in the browser. No API calls, no external AI,
// no server-side processing. The user's text stays in the browser.

import { analyzeDocument, fallbackSectionsFromText } from '../lib/smart-document-engine.ts';
import { MAX_INPUT_CHARS, guessTitleFromText, textStats, escapeHtml, filterSectionsByOptions, normalizeTocOptions, DEFAULT_TOC_OPTIONS, normalizeHeaderFooterOptions, DEFAULT_HEADER_FOOTER_OPTIONS, normalizePageNumberOptions, computePageNumbering, SUPPORTED_FONTS, FONT_NAMES, FONT_PAIRING_PRESETS, normalizeTypographyOptions, DEFAULT_TYPOGRAPHY_OPTIONS } from '../lib/document-schema.ts';
import { extractTextFromFile, formatBytes, MAX_FILE_BYTES, expandImageMarkers } from '../lib/file-text-extract.ts';
import type { ExtractedImage } from '../lib/file-text-extract.ts';
import { detectDocumentType } from '../lib/document-type-detector.ts';
import { cleanTextFormatting } from '../lib/text-cleaner.ts';
import { initDocHeader, setDocTitle, setSaveState, markDocAvailable, readStoredDocMeta, ADG_DOC_STORAGE_KEY } from './adg-doc-header.ts';
import { analyzeDocumentHealth } from '../lib/document-health.ts';
import { executeDownloadPdf, showDownloadToast } from './pdf-download-manager.ts';
import { detectDuplicates, normalizeUnitText } from '../lib/duplicate-detector.ts';
import type { DocType, DocSection, DocMetadata, GeneratedDocument, TocOptions, TocStylePreset, TocLeaderStyle, TocMaxLevel, TocDensity, TocEntry, ResolvedTocOptions, HeaderFooterOptions, PageNumberOptions, PageNumberEntry, PageNumberPosition, SupportedFontFamily, TypographyOptions, FontPairingPreset } from '../lib/document-schema.ts';

// Resolve human font name to a reliable cross-platform font stack
export function resolveFontStack(fontName?: string): string {
  if (!fontName) return '';
  const clean = fontName.trim().toLowerCase();
  const found = SUPPORTED_FONTS.find((f) => f.name.toLowerCase() === clean);
  if (found) return found.stack;
  return fontName.trim();
}

// Convert doc.metadata.typography settings into inline CSS custom properties
export function getDocTypographyVars(doc?: any): string {
  const typo = doc?.metadata?.typography;
  if (!typo) return '';
  const parts: string[] = [];
  if (typo.bodyFont) {
    const stack = resolveFontStack(typo.bodyFont);
    if (stack) parts.push(`--adg-font:${stack};`);
  }
  if (typo.headingFont) {
    const stack = resolveFontStack(typo.headingFont);
    if (stack) parts.push(`--adg-font-heading:${stack};`);
  }
  if (typo.baseFontSize) {
    parts.push(`--adg-base-fs:${typo.baseFontSize};`);
  }
  if (typo.lineHeight) {
    parts.push(`--adg-base-lh:${typo.lineHeight};`);
  }
  if (typo.paragraphSpacing) {
    parts.push(`--adg-p-mb:${typo.paragraphSpacing};`);
  }
  if (typo.letterSpacing && typo.letterSpacing !== 'normal') {
    parts.push(`--adg-letter-spacing:${typo.letterSpacing};`);
  }
  return parts.join(' ');
}

// --- Template CSS (applied once in the Astro page via injectTemplateCSS) ---
// Reconstructed faithfully from the preserved CSS custom properties, the
// AGENTS.md design notes, the class inventory across buildSectionHTML /
// buildCoverHTML / buildTOCBlocks / renderPagesInto / buildPrintWindow / the
// worker's edit-mode markup, and the buildPrintWindow inline @page rules.
export const templateCSS = `
@import url('https://fonts.googleapis.com/css2?family=Lato:ital,wght@0,300;0,400;0,700;1,400&family=Open+Sans:ital,wght@0,400;0,600;0,700;1,400&family=Roboto:ital,wght@0,400;0,500;0,700;1,400&display=swap');

.adg-doc {
  --adg-accent:#2563eb; --adg-body:#1f2937; --adg-heading:#09090b; --adg-muted:#6b7280;
  --adg-hairline:#e5e7eb; --adg-rule:#d1d5db; --adg-code-bg:#f6f8fa; --adg-diagram-bg:#eff6ff;
  --adg-page-pad:var(--adg-setup-pad-top,22mm) var(--adg-setup-pad-x,22mm) var(--adg-setup-pad-bot,24mm) var(--adg-setup-pad-x,22mm);
  --adg-pad-x:var(--adg-setup-pad-x,22mm);
  --adg-base-fs:11pt; --adg-base-lh:1.6;
  --adg-title-fs:22pt; --adg-title-mb:6pt; --adg-subtitle-mb:10pt; --adg-byline-mb:18pt;
  --adg-h1-fs:17pt; --adg-h1-mt:26pt; --adg-h1-mb:8pt;
  --adg-h2-fs:13.5pt; --adg-h2-mt:18pt; --adg-h2-mb:6pt;
  --adg-h3-fs:11.5pt; --adg-h3-mt:13pt; --adg-h3-mb:4pt;
  --adg-p-mb:10pt; --adg-list-pad:18pt; --adg-list-mb:10pt; --adg-li-mb:4pt;
  --adg-table-fs:9.5pt; --adg-table-pad:6px 9px; --adg-quote-pad:2pt 0 2pt 12pt;
  --adg-template-font:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;
  font-family:var(--adg-font, var(--adg-template-font));
  letter-spacing:var(--adg-letter-spacing, normal);
  font-size:var(--adg-base-fs);
  line-height:var(--adg-base-lh);
  color:var(--adg-body);
  box-sizing:border-box;
}
/* ---- 1. Academic preset (Scholarly research, citations, formal serif) ---- */
.adg-template-academic.adg-doc {
  --adg-accent:#1e293b;
  --adg-setup-pad-top:25mm; --adg-setup-pad-x:25mm; --adg-setup-pad-bot:27mm;
  --adg-base-fs:11pt; --adg-base-lh:1.7;
  --adg-h1-fs:16pt; --adg-h1-mt:24pt; --adg-h1-mb:8pt;
  --adg-h2-fs:13pt; --adg-h2-mt:16pt; --adg-h2-mb:5pt;
  --adg-h3-fs:11.5pt; --adg-h3-mt:12pt; --adg-h3-mb:4pt;
  --adg-p-mb:11pt; --adg-list-pad:22pt; --adg-list-mb:11pt; --adg-li-mb:5pt;
  --adg-table-fs:9.5pt; --adg-table-pad:6px 10px;
  --adg-quote-pad:3pt 0 3pt 16pt;
  --adg-template-font:'Times New Roman',Times,Cambria,Georgia,serif;
  font-family:var(--adg-font, var(--adg-template-font));
}
.adg-template-academic.adg-doc .adg-h1 { border-bottom:1px solid var(--adg-hairline); font-weight:800; }
.adg-template-academic.adg-doc .adg-h3 { font-style:italic; font-weight:600; }
.adg-template-academic.adg-doc .adg-quote { border-left:2.5px solid #1e293b; font-style:italic; }
.adg-template-academic.adg-doc .adg-table th { border-top:1px solid #1e293b; border-bottom:2px solid #1e293b; }

/* ---- 2. Professional preset (Corporate reports, executive proposals) ---- */
.adg-template-professional.adg-doc {
  --adg-accent:#1f2937;
  --adg-base-lh:1.65;
  --adg-h1-fs:18pt; --adg-h1-mt:26pt; --adg-h1-mb:9pt;
  --adg-h2-fs:14pt; --adg-h2-mt:18pt; --adg-h2-mb:6pt;
  --adg-h3-fs:12pt; --adg-h3-mt:13pt; --adg-h3-mb:4pt;
  --adg-p-mb:10pt; --adg-list-pad:18pt; --adg-list-mb:10pt; --adg-li-mb:4pt;
  --adg-table-fs:9.5pt; --adg-table-pad:6px 9px;
  --adg-template-font:Georgia,'Times New Roman',Cambria,serif;
  font-family:var(--adg-font, var(--adg-template-font));
}
.adg-template-professional.adg-doc .adg-h1 { border-bottom:1.5px solid var(--adg-rule); letter-spacing:-0.01em; }
.adg-template-professional.adg-doc .adg-table th { background:#f8fafc; border-bottom:2px solid #cbd5e1; }

/* ---- 3. Minimal preset (Clean Swiss typography, understated modernism) ---- */
.adg-template-minimal.adg-doc {
  --adg-accent:#09090b;
  --adg-setup-pad-top:20mm; --adg-setup-pad-x:20mm; --adg-setup-pad-bot:22mm;
  --adg-base-fs:10.5pt; --adg-base-lh:1.6;
  --adg-h1-fs:16pt; --adg-h1-mt:22pt; --adg-h1-mb:7pt;
  --adg-h2-fs:13pt; --adg-h2-mt:16pt; --adg-h2-mb:5pt;
  --adg-h3-fs:11pt; --adg-h3-mt:12pt; --adg-h3-mb:3.5pt;
  --adg-p-mb:9pt; --adg-list-pad:16pt; --adg-list-mb:9pt; --adg-li-mb:3.5pt;
  --adg-table-fs:9pt; --adg-table-pad:5px 8px;
  --adg-quote-pad:2pt 0 2pt 10pt;
  --adg-template-font:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;
  font-family:var(--adg-font, var(--adg-template-font));
}
.adg-template-minimal.adg-doc .adg-h1 { border-bottom:none; font-weight:800; letter-spacing:-0.01em; }
.adg-template-minimal.adg-doc .adg-quote { border-left:1.5px solid #09090b; color:#18181b; }

/* ---- 4. Classic preset (Literary publishing, warm serif, elegant rules) ---- */
.adg-template-classic.adg-doc {
  --adg-accent:#334155;
  --adg-setup-pad-top:24mm; --adg-setup-pad-x:24mm; --adg-setup-pad-bot:26mm;
  --adg-base-fs:11pt; --adg-base-lh:1.68;
  --adg-title-fs:23pt;
  --adg-h1-fs:17.5pt; --adg-h1-mt:26pt; --adg-h1-mb:9pt;
  --adg-h2-fs:13.5pt; --adg-h2-mt:18pt; --adg-h2-mb:6pt;
  --adg-h3-fs:11.5pt; --adg-h3-mt:13pt; --adg-h3-mb:4pt;
  --adg-p-mb:11pt; --adg-list-pad:20pt; --adg-list-mb:11pt; --adg-li-mb:4pt;
  --adg-table-fs:9.5pt; --adg-table-pad:6px 10px;
  --adg-quote-pad:2pt 0 2pt 14pt;
  --adg-template-font:'Baskerville','Baskerville Old Face','Hoefler Text',Garamond,'Times New Roman',serif;
  font-family:var(--adg-font, var(--adg-template-font));
}
.adg-template-classic.adg-doc .adg-h1 { border-bottom:2px double #94a3b8; font-weight:750; letter-spacing:0.02em; }
.adg-template-classic.adg-doc .adg-h2 { font-weight:700; letter-spacing:0.01em; }
.adg-template-classic.adg-doc .adg-h3 { font-style:italic; }
.adg-template-classic.adg-doc .adg-quote { border-left:2px solid #475569; font-style:italic; }
.adg-template-classic.adg-doc .adg-table th { border-top:1px solid #94a3b8; border-bottom:2px solid #475569; font-weight:700; }
.adg-template-classic.adg-doc .adg-table td { border-bottom:1px solid #e2e8f0; }

/* ---- 5. Modern preset (Contemporary tech & agency, vibrant blue accent) ---- */
.adg-template-modern.adg-doc {
  --adg-accent:#2563eb;
  --adg-base-lh:1.65;
  --adg-h1-fs:19pt; --adg-h1-mt:28pt; --adg-h1-mb:10pt;
  --adg-h2-fs:14.5pt; --adg-h2-mt:20pt; --adg-h2-mb:7pt;
  --adg-h3-fs:12pt; --adg-h3-mt:14pt; --adg-h3-mb:4.5pt;
  --adg-p-mb:11pt; --adg-list-pad:20px; --adg-list-mb:11pt; --adg-li-mb:4.5pt;
  --adg-table-fs:9.5pt; --adg-table-pad:7px 11px;
  --adg-quote-pad:3pt 0 3pt 12pt;
  --adg-template-font:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;
  font-family:var(--adg-font, var(--adg-template-font));
}
.adg-template-modern.adg-doc .adg-h1 { border-bottom:2px solid #2563eb; letter-spacing:-0.02em; font-weight:800; }
.adg-template-modern.adg-doc .adg-h2 { letter-spacing:-0.01em; font-weight:750; }
.adg-template-modern.adg-doc .adg-h3 { font-weight:700; }
.adg-template-modern.adg-doc .adg-quote { border-left:3px solid #2563eb; background:rgba(37,99,235,0.03); border-radius:0 4px 4px 0; }
.adg-template-modern.adg-doc .adg-table th { background:#eff6ff; color:#1e3a8a; border-bottom:2px solid #93c5fd; }
.adg-template-modern.adg-doc .adg-table td { border-bottom:1px solid #f1f5f9; }
/* User page-setup margins override the per-template defaults (defined after
   the template rules so they win at equal specificity). */
.adg-doc.adg-margins-narrow { --adg-setup-pad-x:14mm; --adg-setup-pad-top:14mm; --adg-setup-pad-bot:16mm; }
.adg-doc.adg-margins-wide { --adg-setup-pad-x:28mm; --adg-setup-pad-top:28mm; --adg-setup-pad-bot:30mm; }

.adg-page {
  width:var(--adg-page-w,210mm); height:var(--adg-page-h,297mm); position:relative;
  background:#fff; color:var(--adg-body); box-sizing:border-box;
  padding:var(--adg-page-pad); overflow:hidden;
  font-size:var(--adg-base-fs); line-height:var(--adg-base-lh);
}
.adg-header { position:absolute; left:var(--adg-pad-x); right:var(--adg-pad-x); top:8mm; font-size:8.5pt; color:var(--adg-muted); border-bottom:1px solid var(--adg-hairline); padding-bottom:3px; display:flex; align-items:center; }
.adg-header.adg-header-left { justify-content:flex-start; text-align:left; }
.adg-header.adg-header-center { justify-content:center; text-align:center; }
.adg-header.adg-header-right { justify-content:flex-end; text-align:right; }
.adg-footer { position:absolute; left:var(--adg-pad-x); right:var(--adg-pad-x); bottom:8mm; display:flex; justify-content:space-between; align-items:center; font-size:8pt; color:var(--adg-muted); }
.adg-footer-center { justify-content:center; }
.adg-footer-note { font-size:8pt; color:var(--adg-muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:70%; }
.adg-page-num { font-variant-numeric:tabular-nums; margin-left:auto; }
/* Dedicated page-number anchor - independent of header/footer text so every
   corner position works without disturbing the running header/footer. */
.adg-pagenum { position:absolute; z-index:3; font-size:8.5pt; font-variant-numeric:tabular-nums; color:var(--adg-muted); pointer-events:none; white-space:nowrap; }
.adg-pagenum.adg-pn-top { top:5mm; }
.adg-pagenum.adg-pn-bottom { bottom:5mm; }
.adg-pagenum.adg-pn-left { left:var(--adg-pad-x); text-align:left; }
.adg-pagenum.adg-pn-right { right:var(--adg-pad-x); text-align:right; }
.adg-pagenum.adg-pn-center { left:0; right:0; text-align:center; }

/* ---- Title block ---- */
.adg-title-block { margin:0 0 var(--adg-title-mb) 0; break-inside:avoid; break-after:avoid; }
.adg-title { font-size:var(--adg-title-fs); font-weight:800; color:var(--adg-heading); line-height:1.2; letter-spacing:-0.01em; margin:0; }
.adg-subtitle { font-size:13pt; color:var(--adg-muted); margin:var(--adg-subtitle-mb) 0 0 0; line-height:1.45; }
.adg-byline { font-size:10pt; color:var(--adg-muted); margin:var(--adg-byline-mb) 0 0 0; }

/* ---- Heading hierarchy: one dark ink for every level, with hierarchy coming
        from size, weight and spacing so headings never read as muted labels.
        Template presets may change style/weight but NOT the heading color. ---- */
.adg-title, .adg-cover-title, .adg-h1, .adg-h2, .adg-h3 { font-family:var(--adg-font-heading, var(--adg-font, inherit)); }
.adg-h1, .adg-h2, .adg-h3 { color:var(--adg-heading); break-inside:avoid; break-after:avoid; orphans:2; widows:2; }
.adg-h1 {
  font-size:var(--adg-h1-fs); font-weight:800; letter-spacing:-0.01em; line-height:1.25;
  margin:var(--adg-h1-mt) 0 var(--adg-h1-mb) 0;
  padding-bottom:5pt; border-bottom:1px solid var(--adg-hairline);
}
.adg-h2 { font-size:var(--adg-h2-fs); font-weight:750; line-height:1.3; margin:var(--adg-h2-mt) 0 var(--adg-h2-mb) 0; }
.adg-h3 { font-size:var(--adg-h3-fs); font-weight:700; color:var(--adg-heading); line-height:1.35; margin:var(--adg-h3-mt) 0 var(--adg-h3-mb) 0; }

/* ---- Body rhythm ---- */
.adg-p { margin:0 0 var(--adg-p-mb) 0; orphans:2; widows:2; }
.adg-p-leadin { font-weight:600; color:var(--adg-heading); break-after:avoid; }

/* Small uppercase accent label introducing a definition/example/answer. */
.adg-semantic-label {
  display:block; font-size:9pt; font-weight:800; letter-spacing:.07em;
  text-transform:uppercase; color:var(--adg-accent);
  margin:0 0 3pt 0; break-inside:avoid; break-after:avoid;
}

/* ---- Code & diagrams: distinct technical treatment â€” quiet tinted panel,
        monospace, no border. Diagrams get a cool blue cast. ---- */
.adg-code, .adg-diagram {
  font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;
  font-size:9pt; line-height:1.5;
  background:var(--adg-code-bg); border-radius:6px;
  padding:8pt 10pt; margin:0 0 var(--adg-p-mb) 0;
  white-space:pre-wrap; word-wrap:break-word; overflow-wrap:anywhere;
  break-inside:auto; text-align:left; color:var(--adg-body);
}
.adg-diagram { background:var(--adg-diagram-bg); color:#1e40af; }

/* ---- Quotes: editorial pull-quote â€” thin accent bar + italics, no box ---- */
.adg-quote {
  border-left:2px solid var(--adg-accent); padding:var(--adg-quote-pad);
  margin:0 0 var(--adg-p-mb) 0; color:var(--adg-body); font-style:italic; break-inside:avoid;
}

/* ---- Lists: real indentation, calm markers, even item spacing ---- */
.adg-doc ul.adg-ul { list-style:disc; }
.adg-doc ol.adg-ul { list-style:none; } /* items carry their own "1." numbers */
.adg-ul { margin:0 0 var(--adg-list-mb) 0; padding-left:var(--adg-list-pad); break-inside:auto; }
.adg-ul .adg-li { padding-left:2pt; margin-bottom:var(--adg-li-mb); orphans:2; widows:2; }
.adg-ul .adg-li::marker { color:var(--adg-muted); }

/* ---- Tables: editorial rules — strong header underline, light row
        separators, clean, grid or borderless presets ---- */
.adg-table-wrap { margin:0 0 var(--adg-p-mb) 0; break-inside:avoid; overflow:visible; position:relative; }
.adg-table { width:100%; border-collapse:collapse; font-size:var(--adg-table-fs); line-height:1.45; }
.adg-table th, .adg-table td {
  border:none; border-bottom:1px solid var(--adg-hairline);
  padding:var(--adg-table-pad); text-align:left; vertical-align:top;
  position:relative;
}
.adg-table th { border-bottom:2px solid var(--adg-rule); font-weight:700; color:var(--adg-heading); }
.adg-table tbody tr:last-child td { border-bottom:none; }

/* Table Border Presets */
.adg-table.adg-table-grid th, .adg-table.adg-table-grid td { border:1px solid var(--adg-hairline); }
.adg-table.adg-table-grid th { border-bottom:2px solid var(--adg-rule); }
.adg-table.adg-table-borderless th, .adg-table.adg-table-borderless td { border:none !important; }
.adg-table.adg-table-clean th, .adg-table.adg-table-clean td { border:none; border-bottom:1px solid var(--adg-hairline); }
.adg-table.adg-table-clean th { border-bottom:2px solid var(--adg-rule); }
.adg-table.adg-table-clean tbody tr:last-child td { border-bottom:none; }

/* Table column resize handle */
.adg-col-resize-handle {
  position:absolute; right:0; top:0; bottom:0; width:5px;
  cursor:col-resize; user-select:none; z-index:5;
}
.adg-col-resize-handle:hover, .adg-col-resize-handle.active {
  background:var(--color-link, #2563eb);
}

/* Quick canvas table delete pill */
.adg-table-quick-actions {
  position:absolute; top:-12px; right:4px; z-index:70;
  display:flex; gap:4px; opacity:0; transition:opacity .15s ease;
}
.adg-table-wrap:hover .adg-table-quick-actions,
.adg-table-wrap:focus-within .adg-table-quick-actions {
  opacity:1;
}
.adg-table-quick-btn {
  display:inline-flex; align-items:center; gap:3px; font-size:10px; font-weight:600;
  padding:2px 7px; border-radius:999px; background:#fff;
  border:1px solid #e2e8f0; color:#64748b; cursor:pointer;
  box-shadow:0 2px 6px rgba(0,0,0,0.08); transition:all .15s ease;
}
.adg-table-quick-btn:hover { background:#fee2e2; border-color:#fca5a5; color:#dc2626; }
@media print {
  .adg-col-resize-handle, .adg-table-quick-actions { display:none !important; }
}

/* ---- Table of Contents Core Typesetting ---- */
.adg-toc-container { display:flex; flex-direction:column; width:100%; }
.adg-toc-title-item {
  font-size:var(--adg-h1-fs,17pt); font-weight:800; color:var(--adg-heading,#111827);
  margin:0 0 14pt 0; break-inside:avoid; letter-spacing:-0.01em; line-height:1.2;
}
.adg-toc-item {
  display:flex; align-items:baseline; text-decoration:none; color:var(--adg-body,#1f2937);
  margin-bottom:3.5pt; break-inside:avoid; transition:color 0.15s ease, background 0.15s ease;
  position:relative; border-radius:3px;
}
.adg-toc-item:hover { color:var(--adg-accent,#2563eb); }
.adg-toc-l1 {
  font-weight:700; font-size:10.5pt; margin-top:6pt; margin-bottom:3.5pt; color:var(--adg-heading,#111827);
}
.adg-toc-l2 {
  padding-left:16pt; font-size:9.5pt; font-weight:500; margin-top:1pt; margin-bottom:2.5pt; color:var(--adg-body,#374151);
}
.adg-toc-l3 {
  padding-left:32pt; font-size:9pt; font-weight:400; margin-top:0; margin-bottom:2pt; color:var(--adg-muted,#4b5563);
}
.adg-toc-no {
  font-weight:600; color:var(--adg-accent,#2563eb); font-variant-numeric:tabular-nums;
  margin-right:6px; flex-shrink:0; letter-spacing:0;
}
.adg-toc-label {
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex-shrink:1;
}
.adg-toc-dots {
  flex:1; min-width:16px; margin:0 6px; transform:translateY(-3px);
  border-bottom:1.5px dotted #94a3b8;
}
.adg-toc-pg {
  font-variant-numeric:tabular-nums; font-weight:600; flex-shrink:0;
  text-align:right; min-width:20px; color:var(--adg-heading,#111827); margin-left:auto;
}

/* ---- Leader Styles ---- */
.adg-toc-leader-dots .adg-toc-dots, .adg-toc-item.adg-toc-leader-dots .adg-toc-dots { border-bottom:1.5px dotted #94a3b8; }
.adg-toc-leader-dashes .adg-toc-dots, .adg-toc-item.adg-toc-leader-dashes .adg-toc-dots { border-bottom:1px dashed #94a3b8; }
.adg-toc-leader-line .adg-toc-dots, .adg-toc-item.adg-toc-leader-line .adg-toc-dots { border-bottom:1px solid #cbd5e1; }
.adg-toc-leader-none .adg-toc-dots, .adg-toc-item.adg-toc-leader-none .adg-toc-dots { border-bottom:none; }

/* ---- TOC Style Presets ---- */
/* 1. Academic Classic */
.adg-toc-preset-academic .adg-toc-title-item, .adg-toc-title-item.adg-toc-preset-academic {
  font-family:var(--adg-font,'Times New Roman',Cambria,Georgia,serif);
  font-size:16pt; font-weight:700; text-transform:uppercase; letter-spacing:0.08em;
  padding-bottom:6pt; border-bottom:1px solid var(--adg-rule,#cbd5e1); margin-bottom:12pt;
}
.adg-toc-preset-academic .adg-toc-item, .adg-toc-item.adg-toc-preset-academic { font-family:var(--adg-font,'Times New Roman',Cambria,Georgia,serif); }
.adg-toc-preset-academic .adg-toc-l1, .adg-toc-l1.adg-toc-preset-academic { font-weight:700; font-size:11pt; margin-top:8pt; margin-bottom:4pt; }
.adg-toc-preset-academic .adg-toc-l2, .adg-toc-l2.adg-toc-preset-academic { padding-left:18pt; font-size:10pt; }
.adg-toc-preset-academic .adg-toc-l3, .adg-toc-l3.adg-toc-preset-academic { padding-left:36pt; font-size:9pt; font-style:italic; }
.adg-toc-preset-academic .adg-toc-no, .adg-toc-item.adg-toc-preset-academic .adg-toc-no { color:var(--adg-heading,#1e293b); font-weight:700; }
.adg-toc-preset-academic .adg-toc-dots, .adg-toc-item.adg-toc-preset-academic .adg-toc-dots { border-bottom-color:#64748b; }

/* 2. Modern Minimal */
.adg-toc-preset-modern .adg-toc-title-item, .adg-toc-title-item.adg-toc-preset-modern {
  font-size:18pt; font-weight:700; letter-spacing:-0.02em; margin-bottom:16pt;
}
.adg-toc-preset-modern .adg-toc-l1, .adg-toc-l1.adg-toc-preset-modern { font-weight:600; font-size:10.5pt; margin-top:7pt; margin-bottom:3pt; }
.adg-toc-preset-modern .adg-toc-l2, .adg-toc-l2.adg-toc-preset-modern { padding-left:14pt; font-size:9.5pt; font-weight:400; }
.adg-toc-preset-modern .adg-toc-l3, .adg-toc-l3.adg-toc-preset-modern { padding-left:28pt; font-size:9pt; color:var(--adg-muted,#94a3b8); }
.adg-toc-preset-modern .adg-toc-no, .adg-toc-item.adg-toc-preset-modern .adg-toc-no { color:var(--adg-accent,#0284c7); font-weight:500; letter-spacing:-0.01em; }
.adg-toc-preset-modern .adg-toc-dots, .adg-toc-item.adg-toc-preset-modern .adg-toc-dots { border-bottom-color:#cbd5e1; opacity:0.8; }

/* 3. Professional */
.adg-toc-preset-professional .adg-toc-title-item, .adg-toc-title-item.adg-toc-preset-professional {
  font-size:17pt; font-weight:800; color:var(--adg-heading,#0f172a); margin-bottom:14pt;
}
.adg-toc-preset-professional .adg-toc-l1, .adg-toc-l1.adg-toc-preset-professional { font-weight:700; font-size:10.5pt; margin-top:8pt; margin-bottom:3.5pt; }
.adg-toc-preset-professional .adg-toc-l2, .adg-toc-l2.adg-toc-preset-professional { padding-left:16pt; font-size:9.5pt; font-weight:500; }
.adg-toc-preset-professional .adg-toc-l3, .adg-toc-l3.adg-toc-preset-professional { padding-left:32pt; font-size:9pt; }
.adg-toc-preset-professional .adg-toc-no, .adg-toc-item.adg-toc-preset-professional .adg-toc-no { color:var(--adg-accent,#2563eb); font-weight:700; }
.adg-toc-preset-professional .adg-toc-dots, .adg-toc-item.adg-toc-preset-professional .adg-toc-dots { border-bottom-color:#94a3b8; }

/* 4. Book Style */
.adg-toc-preset-book .adg-toc-title-item, .adg-toc-title-item.adg-toc-preset-book {
  font-family:var(--adg-font,'Georgia','Garamond',serif);
  font-size:20pt; font-weight:400; text-align:center; font-style:italic; margin-bottom:20pt; letter-spacing:0.04em;
}
.adg-toc-preset-book .adg-toc-item, .adg-toc-item.adg-toc-preset-book { font-family:var(--adg-font,'Georgia','Garamond',serif); }
.adg-toc-preset-book .adg-toc-l1, .adg-toc-l1.adg-toc-preset-book { font-size:11pt; font-weight:600; margin-top:11pt; margin-bottom:4pt; letter-spacing:0.01em; }
.adg-toc-preset-book .adg-toc-l2, .adg-toc-l2.adg-toc-preset-book { padding-left:20pt; font-size:9.5pt; font-weight:400; }
.adg-toc-preset-book .adg-toc-l3, .adg-toc-l3.adg-toc-preset-book { padding-left:40pt; font-size:9pt; font-style:italic; color:var(--adg-muted,#64748b); }
.adg-toc-preset-book .adg-toc-no, .adg-toc-item.adg-toc-preset-book .adg-toc-no { color:var(--adg-heading,#1f2937); font-weight:600; }
.adg-toc-preset-book .adg-toc-dots, .adg-toc-item.adg-toc-preset-book .adg-toc-dots { border-bottom-color:#94a3b8; }

/* 5. Minimal */
.adg-toc-preset-minimal .adg-toc-title-item, .adg-toc-title-item.adg-toc-preset-minimal {
  font-size:15pt; font-weight:700; letter-spacing:-0.01em; margin-bottom:12pt; color:var(--adg-heading,#09090b);
}
.adg-toc-preset-minimal .adg-toc-l1, .adg-toc-l1.adg-toc-preset-minimal { font-weight:600; font-size:10pt; margin-top:5pt; margin-bottom:2pt; }
.adg-toc-preset-minimal .adg-toc-l2, .adg-toc-l2.adg-toc-preset-minimal { padding-left:14pt; font-size:9.5pt; font-weight:400; color:var(--adg-body,#27272a); }
.adg-toc-preset-minimal .adg-toc-l3, .adg-toc-l3.adg-toc-preset-minimal { padding-left:26pt; font-size:9pt; color:var(--adg-muted,#71717a); }
.adg-toc-preset-minimal .adg-toc-no, .adg-toc-item.adg-toc-preset-minimal .adg-toc-no { color:var(--adg-muted,#71717a); font-weight:500; }
.adg-toc-preset-minimal .adg-toc-dots, .adg-toc-item.adg-toc-preset-minimal .adg-toc-dots { border-bottom-color:#e4e4e7; }

/* ---- Density Spacing ---- */
.adg-toc-density-compact .adg-toc-item, .adg-toc-item.adg-toc-density-compact { margin-bottom:1.5pt; }
.adg-toc-density-compact .adg-toc-l1, .adg-toc-l1.adg-toc-density-compact { margin-top:3.5pt; margin-bottom:1.5pt; }
.adg-toc-density-normal .adg-toc-item, .adg-toc-item.adg-toc-density-normal { margin-bottom:3.5pt; }
.adg-toc-density-relaxed .adg-toc-item, .adg-toc-item.adg-toc-density-relaxed { margin-bottom:6pt; }
.adg-toc-density-relaxed .adg-toc-l1, .adg-toc-l1.adg-toc-density-relaxed { margin-top:9pt; margin-bottom:4pt; }

/* ---- Manual entries & Title Overrides UI in canvas ---- */
.adg-toc-manual .adg-toc-no { font-style:italic; }
.adg-toc-item-badge {
  display:inline-flex; align-items:center; font-size:8px; font-weight:600; text-transform:uppercase;
  letter-spacing:0.04em; padding:1px 4px; border-radius:3px; margin-left:4px; vertical-align:middle; line-height:1.2;
}
.adg-toc-badge-override { background:#eff6ff; color:#2563eb; border:1px solid #bfdbfe; }
.adg-toc-badge-manual { background:#f5f3ff; color:#7c3aed; border:1px solid #ddd6fe; }
.adg-toc-item-reset-btn {
  display:inline-flex; align-items:center; justify-content:center; width:15px; height:15px;
  border-radius:999px; background:#f1f5f9; border:1px solid #cbd5e1; color:#64748b;
  font-size:10px; line-height:1; cursor:pointer; margin-left:4px; opacity:0;
  transition:all .15s ease; vertical-align:middle;
}
.adg-toc-item:hover .adg-toc-item-reset-btn, .adg-toc-item:focus-within .adg-toc-item-reset-btn { opacity:1; }
.adg-toc-item-reset-btn:hover { background:#fee2e2; border-color:#fca5a5; color:#dc2626; transform:scale(1.1); }
@media print {
  .adg-toc-item-reset-btn, .adg-toc-item-badge { display:none !important; }
}

.adg-cover { display:flex; flex-direction:column; }
.adg-cover-top { flex:1; }
.adg-cover-body { flex:1 0 auto; display:flex; flex-direction:column; justify-content:center; }
.adg-cover-title { font-size:var(--adg-cover-title-fs,32pt); font-weight:800; color:var(--adg-heading); text-align:center; line-height:1.15; letter-spacing:-0.01em; margin:0; }
.adg-cover-subtitle { font-size:14pt; color:var(--adg-muted); text-align:center; margin:14pt 0 0 0; }
.adg-cover-rule { width:60px; height:3px; background:var(--adg-accent); margin:20pt auto 0 auto; }
.adg-cover-bottom { flex:1; }
.adg-cover-footer { display:flex; justify-content:space-between; gap:8pt; color:var(--adg-muted); font-size:10pt; margin-top:auto; }
.adg-cover-author, .adg-cover-date { }
.adg-template-academic.adg-doc .adg-cover-title { font-size:28pt; }
.adg-template-professional.adg-doc .adg-cover-title { font-size:34pt; }
.adg-template-modern.adg-doc .adg-cover-title { font-size:36pt; }
.adg-template-classic.adg-doc .adg-cover-title { font-size:32pt; font-weight:750; letter-spacing:0.01em; }
.adg-template-minimal.adg-doc .adg-cover-title { text-align:left; font-size:30pt; }
.adg-template-minimal.adg-doc .adg-cover-subtitle { text-align:left; }
.adg-template-minimal.adg-doc .adg-cover-rule { margin-left:0; }

.adg-toc-highlight { animation:adgFlash 1.5s ease; }
@keyframes adgFlash { 0% { background:#fef3c7; } 100% { background:transparent; } }

/* Edit mode: the rendered document becomes a live, WYSIWYG editor. Text
   blocks are contenteditable directly on the printed layout; a compact
   floating context toolbar appears beside the caret/selection. */
.adg-editing .adg-doc { background:#fff; border-radius:10px; box-shadow:0 1px 2px rgba(0,0,0,.05), 0 12px 40px rgba(0,0,0,.09); padding:2.5rem 3rem 3.5rem; cursor:text; }
.adg-editing [contenteditable] { outline:none; border-radius:2px; min-height:1em; transition:box-shadow .1s ease, background .1s ease; }
.adg-editing [contenteditable]:hover { box-shadow:0 0 0 1px rgba(37,99,235,.20); background:rgba(37,99,235,.02); }
.adg-editing [contenteditable]:focus { box-shadow:0 0 0 2px rgba(37,99,235,.32); background:transparent; }
.adg-editing .adg-ul { list-style-position:inside; padding-left:22px; }
.adg-editing ul.adg-ul { list-style-type:disc; }
.adg-editing ol.adg-ul { list-style-type:decimal; }
.adg-editing .adg-li { margin-bottom:var(--adg-li-mb); }
.adg-editing .adg-table-wrap { overflow:visible; }
.adg-edit-active { color:#2563eb !important; border-color:#2563eb !important; }
.adg-edit-add-sub { display:inline-flex; align-items:center; gap:4px; margin:0 0 12pt 0; padding:2px 8px; font-size:10px; font-weight:700; color:#6b7280; background:#fff; border:1px dashed #d1d5db; border-radius:6px; cursor:pointer; }
.adg-edit-add-sub:hover { color:var(--adg-accent,#2563eb); border-color:var(--adg-accent,#2563eb); }
.adg-ctx-bar { display:none; position:fixed; left:-9999px; top:0; z-index:60; }

/* User-inserted images (always local data: URLs) */
   .adg-image-wrap { margin:0 0 var(--adg-p-mb) 0; break-inside:avoid; text-align:center; }
   .adg-image-wrap.adg-align-left { text-align:left; }
   .adg-image-wrap.adg-align-right { text-align:right; }
   .adg-image-wrap img { max-width:100%; max-height:calc(var(--adg-page-h,297mm) - 60mm); height:auto; border:1px solid var(--adg-hairline); border-radius:4px; display:inline-block; }
   .adg-image-caption { font-size:0.85em; color:var(--adg-muted); margin-top:4px; line-height:1.4; }

   /* Block alignment set from the editor toolbar (absent = template default) */
   .adg-block.adg-align-left { text-align:left; }
   .adg-block.adg-align-center { text-align:center; }
   .adg-block.adg-align-right { text-align:right; }
   .adg-block.adg-align-justify { text-align:justify; }


/* Find & replace highlights */
.adg-find-hit { background:#fef08a; color:inherit; border-radius:2px; padding:0 1px; }
.adg-find-current { background:#f59e0b; color:#fff; }

/* Page break block */
.adg-page-break { break-after:page; page-break-after:always; }
.adg-ed-canvas .adg-page-break { padding:8px 0; margin:6px 0; user-select:none; }
.adg-page-break-line {
  display:flex; align-items:center; justify-content:center; position:relative;
  border-top:2px dashed #93c5fd; height:1px; margin:10px 0;
}
.adg-pb-tag {
  background:#eff6ff; color:#2563eb; font-size:10px; font-weight:750;
  text-transform:uppercase; letter-spacing:0.05em; padding:2px 10px;
  border-radius:999px; border:1px solid #bfdbfe; transform:translateY(-50%);
  display:inline-flex; align-items:center; gap:6px;
}
.adg-pb-del {
  margin-left:4px; background:transparent; border:none; color:#64748b;
  cursor:pointer; font-size:13px; line-height:1; padding:0 2px;
}
.adg-pb-del:hover { color:#dc2626; }
`;
// A lead-in paragraph introduces the content that follows: either a "Q1."-style
// question line or any line ending with a colon. Rendered bold and kept with the
// following block so it is never stranded at the bottom of a page.
export function isLeadin(content: string): boolean {
  return /^Q\d+[.)]\s/i.test(content) || /:\s*$/.test(content);
}

// Horizontal alignment carried by a text block (set from the editor toolbar).
// Returns the class suffix only when the block actually deviates from the
// template default, so untouched documents render byte-identically.
const TEXT_ALIGNS = ["left", "center", "right", "justify"] as const;
export function alignClass(s: any): string {
  const a = s?.align;
  return typeof a === "string" && (TEXT_ALIGNS as readonly string[]).includes(a) ? ` adg-align-${a}` : "";
}

function buildSectionHTML(s: any): string {
  const t = s.type;
  if (t === "heading") {
    const l = s.level ?? 1;
    return `<h${l} class="adg-block adg-h${l}${alignClass(s)}">${s.rich || escapeHtml(s.content)}</h${l}>`;
  }
  if (t === "paragraph") {
    const cls = isLeadin(s.content) ? "adg-p adg-p-leadin" : "adg-p";
    return `<p class="adg-block ${cls}${alignClass(s)}">${s.rich || escapeHtml(s.content)}</p>`;
  }
  if (t === "semantic_label") {
    return `<div class="adg-block adg-semantic-label${alignClass(s)}">${escapeHtml(s.label)}</div>`;
  }
  if (t === "code_block") {
    return `<pre class="adg-block adg-code${alignClass(s)}">${escapeHtml(s.content)}</pre>`;
  }
  if (t === "diagram") {
    return `<pre class="adg-block adg-diagram${alignClass(s)}">${escapeHtml(s.content)}</pre>`;
  }
  if (t === "quote") {
    return `<div class="adg-block adg-quote${alignClass(s)}">${s.rich || escapeHtml(s.content)}</div>`;
  }
  if (t === "bullet_list") {
    const items = Array.isArray(s.richItems) ? s.richItems : Array.isArray(s.items) ? s.items.map((it: string) => escapeHtml(it)) : [];
    const liHtml = items.map((it: string) => `<li class="adg-li">${it}</li>`).join("");
    return `<ul class="adg-block adg-ul${alignClass(s)}">${liHtml}</ul>`;
  }
  if (t === "numbered_list") {
    const items = Array.isArray(s.richItems) ? s.richItems : Array.isArray(s.items) ? s.items.map((it: string) => escapeHtml(it)) : [];
    const liHtml = items.map((it: string, i: number) => `<li class="adg-li">${i + 1}. ${it}</li>`).join("");
    return `<ol class="adg-block adg-ul${alignClass(s)}">${liHtml}</ol>`;
  }
  if (t === "table") {
    const headers = Array.isArray(s.headers) ? s.headers : [];
    const rows = Array.isArray(s.rows) ? s.rows : [];
    if (!headers.length && !rows.length) return "";
    let thead = "";
    let tbody = "";
    if (headers.length) {
      thead = `<tr>${headers.map((h: string) => `<th>${escapeHtml(h)}</th>`).join("")}</tr>`;
      if (rows.length) {
        tbody = `<tbody>${rows.map((r: string[]) => `<tr>${r.map((c: string) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody>`;
      }
    } else if (rows.length > 0) {
      thead = `<tr>${rows[0].map((c: string) => `<th>${escapeHtml(c)}</th>`).join("")}</tr>`;
      tbody = rows.slice(1).map((r: string[]) => `<tr>${r.map((c: string) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("");
    }
    return `<div class="adg-block adg-table-wrap"><table class="adg-table"><thead>${thead}</thead>${tbody ? `<tbody>${tbody}</tbody>` : ""}</table></div>`;
  }
  if (t === "image") {
    const img = s as any;
    const alt = typeof img.alt === "string" ? img.alt : "";
    const align = img.align === "left" || img.align === "right" ? img.align : "center";
    const widthNum = Number(img.width);
    const width = Number.isFinite(widthNum) && widthNum > 0 ? Math.min(100, Math.max(15, Math.round(widthNum))) : 100;
    const caption = typeof img.caption === "string" && img.caption.trim() ? `<div class="adg-image-caption">${escapeHtml(img.caption.trim())}</div>` : "";
    return `<div class="adg-block adg-image-wrap adg-align-${align}"><img src="${img.src}" alt="${escapeHtml(alt)}" style="width:${width}%">${caption}</div>`;
  }
  if (t === "page_break") {
    return `<div class="adg-block adg-page-break" style="page-break-after:always;break-after:page;height:0;overflow:hidden;margin:0;padding:0;"></div>`;
  }
  return "";
}

// True when an editable block's inner HTML carries inline formatting (bold,
// italic, underline, strikethrough, colors, highlight, font spans) from the
// edit-mode toolbar. Formatted blocks are stored/rendered as trusted HTML;
// unformatted blocks keep plain text so the engine/PDF text stays clean.
export function hasInlineFormatting(html: string): boolean {
  return /<(b|strong|i|em|u|s|strike|sub|sup|mark|font)(\s|>)/i.test(html) ||
    /<span[^>]*style=["'][^"']+["']/i.test(html);
}

// ---------------------------------------------------------------------------
// Find & replace â€” a writable reference to a string inside a section. Matches
// are computed from these refs (source of truth) and highlighted in the preview
// DOM purely for navigation; replacements mutate the refs, not the DOM.
// ---------------------------------------------------------------------------
type TextRef = { get(): string; set(v: string): void };

function collectTextRefs(s: DocSection): TextRef[] {
  const refs: TextRef[] = [];
  const pushRef = (o: any, k: string) => {
    refs.push({
      get: () => String(o[k] ?? ""),
      set: (v: string) => {
        o[k] = v;
      },
    });
  };
  switch (s.type) {
    case "heading":
    case "paragraph":
    case "quote":
    case "code_block":
    case "diagram":
      pushRef(s, "content");
      break;
    case "semantic_label":
      pushRef(s, "label");
      break;
    case "bullet_list":
    case "numbered_list":
      s.items.forEach((_, i) => pushRef(s.items, String(i)));
      break;
    case "table":
      s.headers.forEach((_, i) => pushRef(s.headers, String(i)));
      s.rows.forEach((r) => r.forEach((_, i) => pushRef(r, String(i))));
      break;
    case "image":
    case "page_break":
      break;
  }
  return refs;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Word count across the structured document (used for the preview badge).
export function countDocWords(doc: GeneratedDocument): number {
  let n = 0;
  const count = (s: string) => {
    const t = String(s || "").trim();
    if (t) n += t.split(/\s+/).length;
  };
  doc.sections.forEach((s) => {
    if (s.type === "heading" || s.type === "paragraph" || s.type === "quote" || s.type === "code_block" || s.type === "diagram") count((s as any).content);
    else if (s.type === "semantic_label") count(s.label);
    else if (s.type === "bullet_list" || s.type === "numbered_list") s.items.forEach(count);
    else if (s.type === "table") {
      s.headers.forEach(count);
      s.rows.forEach((r) => r.forEach(count));
    }
  });
  return n;
}

// Assign hierarchical section numbers from heading levels (H1/H2/H3), e.g.
// H1 â†’ "1", H2 â†’ "1.1", H3 â†’ "1.1.1". If a doc starts with H2 or H3, parent
// levels are given the implied number 1 so numbering is never "0.1".
export function headingNumbering(headings: { level?: number }[]): string[] {
  const counters = [0, 0, 0];
  return headings.map((h) => {
    const l = Math.min(3, Math.max(1, h.level || 1));
    for (let p = 0; p < l - 1; p++) if (counters[p] === 0) counters[p] = 1;
    counters[l - 1]++;
    for (let p = l; p < 3; p++) counters[p] = 0;
    return counters.slice(0, l).join(".");
  });
}

// Strip a leading number from a heading's text so TOC labels read cleanly
// ("1. Introduction" â†’ "Introduction") â€” the TOC adds its own numbering.
export function stripHeadingNumber(label: string): string {
  return label.replace(/^\s*\d+(\.\d+)*\.?\s+/, "").trim();
}

// ---------------------------------------------------------------------------
// OUTLINE â€” tree + drag-and-drop reordering helpers (pure, no DOM)
// ---------------------------------------------------------------------------

// The index of the nearest preceding heading with a level strictly lower than
// this heading's level (its structural parent), or -1 for an H1.
function parentHeadingIndex(sections: DocSection[], headingIdx: number): number {
  const level = (sections[headingIdx] as any).level ?? 1;
  if (level === 1) return -1;
  for (let i = headingIdx - 1; i >= 0; i--) {
    const s = sections[i];
    if (s.type === "heading" && (s.level ?? 1) < level) return i;
  }
  return -1;
}

// The end index (exclusive) of a heading's subtree: the heading plus everything
// that follows until the next heading of the same or a higher level.
function headingSubtreeEnd(sections: DocSection[], headingIdx: number): number {
  const level = (sections[headingIdx] as any).level ?? 1;
  let end = headingIdx + 1;
  while (end < sections.length) {
    const s = sections[end];
    if (s.type === "heading" && (s.level ?? 1) <= level) break;
    end++;
  }
  return end;
}

// Sibling headings of the same level that share the same parent. Reordering is
// limited to these so a section is only moved among its own group.
function siblingHeadingIndices(sections: DocSection[], headingIdx: number): number[] {
  const level = (sections[headingIdx] as any).level ?? 1;
  const parent = parentHeadingIndex(sections, headingIdx);
  const out: number[] = [];
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    if (s.type !== "heading" || (s.level ?? 1) !== level) continue;
    if (level === 1 || parentHeadingIndex(sections, i) === parent) out.push(i);
  }
  return out;
}

// Move the dragged heading's subtree so it sits immediately before/after the
// target heading's subtree. Returns a new sections array.
function moveSubtree(sections: DocSection[], draggedIdx: number, targetIdx: number, place: "before" | "after"): DocSection[] {
  const draggedEnd = headingSubtreeEnd(sections, draggedIdx);
  const dragged = sections.slice(draggedIdx, draggedEnd);
  const copy = sections.slice();
  copy.splice(draggedIdx, draggedEnd - draggedIdx);
  const targetStart = draggedIdx < targetIdx ? targetIdx - (draggedEnd - draggedIdx) : targetIdx;
  const insertAt = place === "before" ? targetStart : headingSubtreeEnd(copy, targetStart);
  copy.splice(insertAt, 0, ...dragged);
  return copy;
}

// Build a nested heading tree from the flat sections array.
export function buildOutlineTree(sections: DocSection[]): any[] {
  const root: any = { children: [] };
  const stack: { level: number; node: any }[] = [{ level: 0, node: root }];
  sections.forEach((s, idx) => {
    if (s.type !== "heading") return;
    const level = s.level ?? 1;
    const node = { level, content: s.content, sectionIdx: idx, children: [] };
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    stack[stack.length - 1].node.children.push(node);
    stack.push({ level, node });
  });
  return root.children;
}

export function renderOutlineNodes(nodes: any[], editable: boolean): string {
  return `<ul class="adg-outline-ul">${nodes.map((n) => {
    const drag = editable ? "" : " draggable=\"true\"";
    const label = stripHeadingNumber(n.content);
    return `<li class="adg-outline-li">
      <div class="adg-outline-item adg-outline-l${n.level}" data-idx="${n.sectionIdx}" data-level="${n.level}"${drag} role="button" tabindex="0">
        <span class="adg-outline-grip">${editable ? "" : "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"11\" height=\"11\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><circle cx=\"9\" cy=\"6\" r=\"1.6\"/><circle cx=\"15\" cy=\"6\" r=\"1.6\"/><circle cx=\"9\" cy=\"12\" r=\"1.6\"/><circle cx=\"15\" cy=\"12\" r=\"1.6\"/><circle cx=\"9\" cy=\"18\" r=\"1.6\"/><circle cx=\"15\" cy=\"18\" r=\"1.6\"/></svg>"}</span>
        <span class="adg-outline-label">${escapeHtml(label)}</span>
      </div>
      ${n.children.length ? renderOutlineNodes(n.children, editable) : ""}
    </li>`;
  }).join("")}</ul>`;
}

export function resolveTocOptions(doc: any, customOpts?: TocOptions): ResolvedTocOptions {
  const merged: Partial<TocOptions> = {
    ...DEFAULT_TOC_OPTIONS,
    ...(doc?.metadata?.tocOptions || {}),
    ...(doc?.options?.tocOptions || {}),
    ...(customOpts || {}),
  };
  if (!customOpts?.style && !doc?.metadata?.tocOptions?.style) {
    const docStyle = doc?.metadata?.style;
    if (docStyle === 'academic' || docStyle === 'classic') merged.style = 'academic';
    else if (docStyle === 'minimal') merged.style = 'minimal';
    else if (docStyle === 'modern') merged.style = 'modern';
    else if (docStyle === 'professional') merged.style = 'professional';
  }
  return normalizeTocOptions(merged);
}

export interface SyncedTocEntry {
  id: string;
  title: string;
  level: 1 | 2 | 3;
  pageNumber: number;
  targetPage: number;
  targetHeadingId: string;
  origHidx: number;
  sectionIdx: number;
  numberPrefix: string;
  isManual: boolean;
  hasOverride: boolean;
  customTitle?: string;
  sourceHeadingText?: string;
  hidden?: boolean;
}

/**
 * Smart synchronization engine for Table of Contents.
 * Preserves custom title overrides, user manual entries, and custom ordering,
 * while recalculating rendered page numbers and auto-detecting heading text changes.
 */
export function syncTocEntries(
  doc: any,
  headingPages: number[],
  tocPageCount: number,
  customOpts?: TocOptions
): {
  entries: SyncedTocEntry[];
  tocOpts: ResolvedTocOptions;
  matchedCount: number;
  manualCount: number;
  overrideCount: number;
} {
  const allHeadings = (doc?.sections || []).filter((s: any) => s.type === "heading");
  const tocOpts = resolveTocOptions(doc, customOpts);
  const maxLevel = tocOpts.maxLevel || 3;
  const offset = tocPageCount;
  const headingNums = headingNumbering(allHeadings.map((h: any) => ({ level: h.level })));

  const existingEntries: TocEntry[] = Array.isArray(tocOpts.entries) ? [...tocOpts.entries] : [];
  const handledHeadingIndices = new Set<number>();
  const resolvedList: SyncedTocEntry[] = [];

  let matchedCount = 0;
  let manualCount = 0;
  let overrideCount = 0;

  // 1. Process user entries (preserves manual additions, custom ordering, and manual title overrides)
  for (const ent of existingEntries) {
    if (ent.isManual) {
      if ((ent.level || 1) > maxLevel) continue;
      manualCount++;
      const p = ent.pageNumber && Number.isFinite(ent.pageNumber) ? Math.max(1, ent.pageNumber) : 1;
      resolvedList.push({
        id: ent.id,
        title: ent.title,
        level: ent.level || 1,
        pageNumber: p,
        targetPage: p + offset,
        targetHeadingId: ent.targetId || (ent.sourceSectionIdx !== undefined ? `adg-head-${ent.sourceSectionIdx}` : ''),
        origHidx: -1,
        sectionIdx: ent.sourceSectionIdx !== undefined ? ent.sourceSectionIdx : -1,
        numberPrefix: '',
        isManual: true,
        hasOverride: false,
        hidden: !!ent.hidden,
      });
      continue;
    }

    // Attempt to match with an existing document heading
    let matchedHidx = -1;
    let matchedSecIdx = -1;

    // Match by sourceSectionIdx first
    if (typeof ent.sourceSectionIdx === 'number' && ent.sourceSectionIdx >= 0 && ent.sourceSectionIdx < (doc.sections || []).length) {
      const s = doc.sections[ent.sourceSectionIdx];
      if (s && s.type === 'heading') {
        matchedSecIdx = ent.sourceSectionIdx;
        matchedHidx = allHeadings.indexOf(s);
      }
    }

    // Match by sourceHeadingId
    if (matchedHidx === -1 && ent.sourceHeadingId) {
      for (let hidx = 0; hidx < allHeadings.length; hidx++) {
        const h: any = allHeadings[hidx];
        if (h.id && h.id === ent.sourceHeadingId) {
          matchedHidx = hidx;
          matchedSecIdx = doc.sections.indexOf(h);
          break;
        }
      }
    }

    // Match by sourceHeadingText
    if (matchedHidx === -1 && ent.sourceHeadingText) {
      const cleanSrc = stripHeadingNumber(ent.sourceHeadingText);
      for (let hidx = 0; hidx < allHeadings.length; hidx++) {
        if (handledHeadingIndices.has(hidx)) continue;
        const h: any = allHeadings[hidx];
        if (stripHeadingNumber(h.content) === cleanSrc) {
          matchedHidx = hidx;
          matchedSecIdx = doc.sections.indexOf(h);
          break;
        }
      }
    }

    if (matchedHidx !== -1 && !handledHeadingIndices.has(matchedHidx)) {
      handledHeadingIndices.add(matchedHidx);
      const h: any = allHeadings[matchedHidx];
      const headLvl = Math.min(3, Math.max(1, h.level || 1)) as 1 | 2 | 3;
      const baseTitle = stripHeadingNumber(h.content);
      const hasOverride = !!(ent.customTitle && ent.customTitle.trim() && ent.customTitle.trim() !== baseTitle);
      const effTitle = hasOverride ? ent.customTitle!.trim() : baseTitle;
      const printedPg = headingPages[matchedHidx] || 1;
      const targetPg = printedPg + offset;
      const numPrefix = tocOpts.showNumbers ? headingNums[matchedHidx] : '';
      const targetId = h.id || `adg-head-${matchedHidx}`;

      ent.sourceHeadingText = h.content;
      ent.sourceSectionIdx = matchedSecIdx;
      ent.sourceHeadingId = h.id;
      ent.pageNumber = printedPg;
      ent.title = effTitle;
      ent.level = headLvl;

      if (headLvl > maxLevel) {
        continue;
      }

      matchedCount++;
      if (hasOverride) overrideCount++;

      resolvedList.push({
        id: ent.id,
        title: effTitle,
        level: headLvl,
        pageNumber: printedPg,
        targetPage: targetPg,
        targetHeadingId: targetId,
        origHidx: matchedHidx,
        sectionIdx: matchedSecIdx,
        numberPrefix: numPrefix,
        isManual: false,
        hasOverride,
        customTitle: hasOverride ? ent.customTitle : undefined,
        sourceHeadingText: h.content,
        hidden: !!ent.hidden,
      });
    }
  }

  // 2. Auto-detect any headings from the document not yet tracked in entries
  if (tocOpts.autoSync !== false) {
    allHeadings.forEach((h: any, hidx: number) => {
      if (handledHeadingIndices.has(hidx)) return;
      const l = Math.min(3, Math.max(1, h.level || 1)) as 1 | 2 | 3;
      if (l <= maxLevel) {
        matchedCount++;
        const secIdx = doc.sections.indexOf(h);
        const baseTitle = stripHeadingNumber(h.content);
        const printedPg = headingPages[hidx] || 1;
        const targetPg = printedPg + offset;
        const numPrefix = tocOpts.showNumbers ? headingNums[hidx] : '';
        const entId = `toc-ent-${hidx}-${(h.id || Math.random().toString(36).substring(2, 7))}`;
        const targetId = h.id || `adg-head-${hidx}`;

        const newEnt: TocEntry = {
          id: entId,
          title: baseTitle,
          level: l,
          sourceHeadingId: h.id,
          sourceHeadingText: h.content,
          sourceSectionIdx: secIdx,
          pageNumber: printedPg,
          targetId,
        };
        existingEntries.push(newEnt);

        resolvedList.push({
          id: entId,
          title: baseTitle,
          level: l,
          pageNumber: printedPg,
          targetPage: targetPg,
          targetHeadingId: targetId,
          origHidx: hidx,
          sectionIdx: secIdx,
          numberPrefix: numPrefix,
          isManual: false,
          hasOverride: false,
          sourceHeadingText: h.content,
          hidden: false,
        });
      }
    });
  }

  // Update doc metadata cache
  if (doc?.metadata) {
    if (!doc.metadata.tocOptions) doc.metadata.tocOptions = { ...tocOpts };
    doc.metadata.tocOptions.entries = existingEntries;
    const statusMsg = `Synchronized with ${matchedCount} heading${matchedCount === 1 ? '' : 's'}${manualCount > 0 ? ` · ${manualCount} manual` : ''}${overrideCount > 0 ? ` · ${overrideCount} custom title${overrideCount === 1 ? '' : 's'}` : ''}`;
    doc.metadata.tocOptions.lastSyncStatus = statusMsg;
    doc.metadata.tocOptions.lastSyncTime = Date.now();
  }

  return {
    entries: resolvedList,
    tocOpts,
    matchedCount,
    manualCount,
    overrideCount,
  };
}

// Build the Table of Contents as standalone blocks (so a long TOC paginates
// across multiple pages). The visible page number (.adg-toc-pg) is the printed
// content-page number — the position of the heading within the body — because
// the cover and the TOC themselves carry no page numbers. data-toc-target keeps
// the physical page index (cover + TOC + body) so links navigate the preview.
export function buildTOCBlocks(doc: any, headingPages: number[], tocPageCount: number, customOpts?: TocOptions): string {
  const allHeadings = (doc?.sections || []).filter((s: any) => s.type === "heading");
  const tocOpts = resolveTocOptions(doc, customOpts);
  if (!allHeadings.length && (!tocOpts.entries || !tocOpts.entries.length)) return "";

  const { entries } = syncTocEntries(doc, headingPages, tocPageCount, customOpts);
  const visibleEntries = entries.filter((e) => !e.hidden);
  if (!visibleEntries.length) return "";

  const presetClass = `adg-toc-preset-${tocOpts.style}`;
  const leaderClass = `adg-toc-leader-${tocOpts.leaderStyle}`;
  const densityClass = `adg-toc-density-${tocOpts.density || 'normal'}`;

  const titleHtml = `<div class="adg-block adg-toc-title-item adg-toc-container ${presetClass} ${densityClass}">${escapeHtml(tocOpts.title)}</div>`;

  const items = visibleEntries.map((e) => {
    const noHtml = tocOpts.showNumbers && e.numberPrefix ? `<span class="adg-toc-no">${escapeHtml(e.numberPrefix)}</span>&nbsp;` : "";
    const leaderHtml = tocOpts.showPageNumbers ? `<span class="adg-toc-dots"></span>&nbsp;<span class="adg-toc-pg">${e.pageNumber}</span>` : "";
    const href = e.targetHeadingId ? `#${e.targetHeadingId}` : '#';
    const manualClass = e.isManual ? 'adg-toc-manual' : '';
    const overrideClass = e.hasOverride ? 'adg-toc-has-override' : '';

    return `<a class="adg-block adg-toc-item adg-toc-l${e.level} ${presetClass} ${leaderClass} ${densityClass} ${manualClass} ${overrideClass}" href="${href}" data-toc-target="${e.targetPage}" data-toc-head="${e.origHidx >= 0 ? e.origHidx : (e.sectionIdx >= 0 ? e.sectionIdx : 0)}" data-toc-item="${e.origHidx >= 0 ? e.origHidx : 0}" data-toc-entry-id="${e.id}">${noHtml}<span class="adg-toc-label">${escapeHtml(e.title)}</span>&nbsp;${leaderHtml}</a>`;
  }).join("");

  return `${titleHtml}${items}`;
}

// Build the body HTML (title + sections) WITHOUT the TOC, giving each heading a
// stable id so TOC links can target it.
function buildBodyHTML(doc: any, skipTitle: boolean = false): string {
  const m = doc.metadata;
  const byline = [m.author, m.date].filter(Boolean).join(" · ");
  let html = "";
  if (!skipTitle) {
    html += `<div class="adg-title-block adg-block"><h1 class="adg-title">${escapeHtml(m.title || "Untitled Document")}</h1>${m.subtitle ? `<p class="adg-subtitle">${escapeHtml(m.subtitle)}</p>` : ""}${byline ? `<p class="adg-byline">${escapeHtml(byline)}</p>` : ""}</div>`;
  }
  let hidx = 0;
  for (const s of doc.sections) {
    if (s.type === "heading") {
      const l = s.level ?? 1;
      html += `<h${l} id="adg-head-${hidx}" class="adg-block adg-h${l}${alignClass(s)}">${escapeHtml(s.content)}</h${l}>`;
      hidx++;
    } else {
      html += buildSectionHTML(s);
    }
  }
  return html;
}

// Build the optional cover page. Only information already detected in the
// document is shown — if nothing meaningful was found, there is no cover page.
function buildCoverHTML(doc: any): string {
  const m = doc.metadata || {};
  const title = (m.title || "").trim();
  const hasTitle = !!title && title !== "Untitled Document";
  const subtitle = (m.subtitle || "").trim();
  const author = (m.author || "").trim();
  const date = (m.date || "").trim();
  if (!hasTitle && !subtitle && !author && !date) return "";

  const titleHtml = hasTitle ? `<h1 class="adg-cover-title">${escapeHtml(title)}</h1>` : "";
  const subtitleHtml = subtitle ? `<p class="adg-cover-subtitle">${escapeHtml(subtitle)}</p>` : "";
  const rule = hasTitle ? `<div class="adg-cover-rule"></div>` : "";
  const body = `<div class="adg-cover-body">${titleHtml}${subtitleHtml}${rule}</div>`;

  const footerParts = [];
  if (author) footerParts.push(`<span class="adg-cover-author">${escapeHtml(author)}</span>`);
  if (date) footerParts.push(`<span class="adg-cover-date">${escapeHtml(date)}</span>`);
  const footer = footerParts.length ? `<div class="adg-cover-footer">${footerParts.join("")}</div>` : "";

  return `<div class="adg-cover-top"></div>${body}<div class="adg-cover-bottom"></div>${footer}`;
}

// Two-pass page builder: paginate the body alone to learn each heading's page,
// then build the TOC from that map and prepend its own page(s). Body page
// numbers are offset by the TOC page count so the TOC is always accurate.
// Pagination is the most expensive main-thread step for very long documents.
// Cache the result per (doc reference, toc, cover) so re-renders of the same
// document — including the print window for the PDF download — reuse the
// paginated pages instead of re-measuring layout. The cache is invalidated
// whenever the document's structure or content is mutated.
let paginateCache: { doc: any; key: string; value: ReturnType<typeof buildDocumentPagesUncached> } | null = null;

export function buildDocumentPages(doc: any, opts: { toc?: boolean; cover?: boolean; tocOptions?: TocOptions } = {}): { pages: string[]; tocCount: number; headingTargets: number[]; coverCount: number } {
  const toc = opts.toc !== false;
  const cover = opts.cover === true;
  const tocOpts = resolveTocOptions(doc, opts.tocOptions);
  const entriesSig = (tocOpts.entries || [])
    .map((e: any) => `${e.id}:${e.title}:${e.level}:${e.customTitle || ''}:${e.hidden ? 1 : 0}:${e.pageNumber || ''}`)
    .join(';');
  const tocKey = `${tocOpts.style}|${tocOpts.maxLevel}|${tocOpts.showNumbers}|${tocOpts.showPageNumbers}|${tocOpts.leaderStyle}|${tocOpts.title}|${tocOpts.density || 'normal'}|${entriesSig}`;
  const typo = doc?.metadata?.typography;
  const typoKey = typo ? `${typo.headingFont}|${typo.bodyFont}|${typo.baseFontSize}|${typo.lineHeight}|${typo.paragraphSpacing}|${typo.letterSpacing}|${typo.headingWeight}` : '';
  const key = `${pageSetupKey()}|${toc ? 1 : 0}|${cover ? 1 : 0}|${tocKey}|${typoKey}`;
  if (paginateCache && paginateCache.doc === doc && paginateCache.key === key) {
    return paginateCache.value;
  }
  const value = buildDocumentPagesUncached(doc, opts);
  paginateCache = { doc, key, value };
  return value;
}

function buildDocumentPagesUncached(doc: any, opts: { toc?: boolean; cover?: boolean; tocOptions?: TocOptions } = {}): { pages: string[]; tocCount: number; headingTargets: number[]; coverCount: number } {
  const styleClass = `adg-template-${doc.metadata?.style || "professional"}`;
  activeMetrics = getContentMetrics(styleClass, doc);
  measure.style.width = `${activeMetrics.contentW}px`;
  const typoVars = getDocTypographyVars(doc);
  const wrap = (html: string) => `<div class="adg-doc ${styleClass}${pageSetupClass()}" style="width:${activeMetrics.contentW}px; ${typoVars}">${html}</div>`;
  const coverHTML = opts.cover ? buildCoverHTML(doc) : "";
  const coverCount = coverHTML ? 1 : 0;
  const prependCover = (pages: string[]) => (coverCount ? [coverHTML, ...pages] : pages);
  const body = paginate(wrap(buildBodyHTML(doc, coverCount === 1)), styleClass);

  if (opts.toc === false) {
    return { pages: prependCover(body.pages), tocCount: 0, headingTargets: body.headingPages.map((p: number) => p + coverCount), coverCount };
  }

  const headings = doc.sections.filter((s: any) => s.type === "heading");
  const hasManual = ((doc.metadata?.tocOptions?.entries || []) as any[]).some((e: any) => e.isManual && !e.hidden);
  if (!headings.length && !hasManual) return { pages: prependCover(body.pages), tocCount: 0, headingTargets: [], coverCount };

  const tocOpts = resolveTocOptions(doc, opts.tocOptions);
  // First pass: learn how many pages the TOC occupies (offset guess of 1).
  let tocCount = 1;
  let toc = paginate(wrap(buildTOCBlocks(doc, body.headingPages, tocCount + coverCount, tocOpts)), styleClass);
  // Second pass: rebuild with correct page numbers offset by the real TOC count (+ cover).
  if (toc.pageCount !== tocCount) {
    tocCount = toc.pageCount;
    toc = paginate(wrap(buildTOCBlocks(doc, body.headingPages, tocCount + coverCount, tocOpts)), styleClass);
  }

  const headingTargets = body.headingPages.map((p: number) => p + toc.pageCount + coverCount);
  return { pages: prependCover([...toc.pages, ...body.pages]), tocCount: toc.pageCount, headingTargets, coverCount };
}

const MM = 96 / 25.4;

// Page setup (paper size / orientation / margins) â€” user-configurable before
// PDF export. Changes only affect presentation; the preview and the print
// window share these dims so the PDF always matches what the user sees.
type PageSetup = { size: "a4" | "letter"; orientation: "portrait" | "landscape"; margins: "normal" | "narrow" | "wide" };
let pageSetup: PageSetup = { size: "a4", orientation: "portrait", margins: "normal" };

export function pageDimsMm(): { w: number; h: number } {
  const base = pageSetup.size === "letter" ? { w: 215.9, h: 279.4 } : { w: 210, h: 297 };
  return pageSetup.orientation === "landscape" ? { w: base.h, h: base.w } : base;
}
export function mmToPx(v: number): number {
  return mmToPxNum(v);
}
function mmToPxNum(v: number): number {
  return Math.round(v * MM);
}
function pageSetupClass(): string {
  const m = pageSetup.margins === "normal" ? "" : ` adg-margins-${pageSetup.margins}`;
  const s = pageSetup.size === "a4" ? "" : ` adg-size-${pageSetup.size}`;
  return `${s}${m}`;
}
function pageSetupVars(): string {
  const d = pageDimsMm();
  return `--adg-page-w:${d.w}mm; --adg-page-h:${d.h}mm;`;
}
function pageSetupKey(): string {
  return `${pageSetup.size}|${pageSetup.orientation}|${pageSetup.margins}`;
}

// Content box dimensions for the currently-rendered template + page setup.
// Templates and the page-setup margins have their own padding, so these are
// recomputed per render.
let activeMetrics: { contentH: number; contentW: number } = { contentH: 0, contentW: 0 };

export function getContentMetrics(styleClass: string, doc?: any): { contentH: number; contentW: number } {
  const d = pageDimsMm();
  const pageWpx = mmToPx(d.w);
  const pageHpx = mmToPx(d.h);
  const sample = document.createElement("div");
  sample.className = `adg-page ${styleClass} adg-doc${pageSetupClass()}`;
  sample.style.cssText = `position:absolute;left:-9999px;top:-9999px;visibility:hidden;${pageSetupVars()} ${getDocTypographyVars(doc)}`;
  document.body.appendChild(sample);
  const cs = getComputedStyle(sample);
  const padTop = parseFloat(cs.paddingTop) || 0;
  const padBot = parseFloat(cs.paddingBottom) || 0;
  const padX = parseFloat(cs.paddingLeft) || 0;
  sample.remove();
  // 20px vertical safety budget: measured fragment heights can drift by a line
  // after splitting/re-wrapping, and last-child bottom margins count toward
  // scroll overflow â€” a small reserve keeps every page strictly clip-free.
  return { contentH: Math.round(pageHpx - padTop - padBot) - 20, contentW: Math.round(pageWpx - padX * 2) };
}

const measure = document.createElement("div");
measure.style.position = "absolute";
measure.style.left = "-9999px";
measure.style.top = "-9999px";
measure.style.width = "600px";
measure.style.overflow = "hidden";
document.body.appendChild(measure);

let pageStylesInjected = false;
export function injectPageStyles() {
  if (pageStylesInjected) return;
  pageStylesInjected = true;
  const sheet = document.createElement("style");
  sheet.textContent = templateCSS;
  document.head.appendChild(sheet);
}

// Measure a block of HTML in a detached container so it never disturbs the
// main `measure` element (whose children are captured by reference in paginate).
// The holder carries the template class so per-template typography (font, line
// height, spacing) is measured exactly as it will render on the page.
function measureDetached(html: string, styleClass: string): number {
  const holder = document.createElement("div");
  holder.className = `adg-doc ${styleClass}`;
  holder.style.cssText = `position:absolute;left:-9999px;top:-9999px;width:${activeMetrics.contentW}px;overflow:hidden;`;
  holder.innerHTML = html;
  document.body.appendChild(holder);
  const last = holder.lastElementChild;
  const margin = last ? (parseFloat(getComputedStyle(last).marginBottom) || 0) : 0;
  const h = holder.offsetHeight + margin;
  holder.remove();
  return h;
}

// Attributes to carry onto split fragments so the WYSIWYG editor can map a
// fragment back to its source section. Only added when the source block is an
// editable editor block (has data-sel) â€” the PDF pipeline emits no data-sel, so
// its output is byte-identical to before.
function fragAttrs(el: HTMLElement, frag: number): string {
  const sel = el.getAttribute("data-sel");
  if (sel === null || sel === undefined) return "";
  const kind = el.getAttribute("data-kind") || "";
  let a = ` data-sel="${sel}" data-frag="${frag}" data-kind="${kind}"`;
  if (el.hasAttribute("contenteditable")) a += ' contenteditable="true"';
  return a;
}

// Split a paragraph into page-sized chunks at sentence boundaries. `firstCap`
// optionally limits ONLY the first chunk (used to fill the space left on the
// current page before breaking); later chunks target a full page.
function splitLongParagraph(el: HTMLElement, styleClass: string, firstCap?: number): string[] {
  const text = (el.textContent || "").trim();
  if (!text) return [el.outerHTML];
  const cap0 = firstCap ?? activeMetrics.contentH;
  const capAt = (idx: number) => (idx === 0 ? cap0 : activeMetrics.contentH) - 2;
  const sentences = text
    .replace(/([.!?])\s+(?=[A-Z0-9"'â€œÂ«])/g, "$1\n")
    .split("\n")
    .map((s: string) => s.trim())
    .filter(Boolean);
  if (sentences.length <= 1) return [el.outerHTML];
  const chunks: string[] = [];
  let cur: string[] = [];
  const flush = () => {
    if (!cur.length) return;
    chunks.push(`<p class="adg-block adg-p"${fragAttrs(el, chunks.length)}>${escapeHtml(cur.join(" "))}</p>`);
    cur = [];
  };
  for (const s of sentences) {
    const candidate = cur.length ? [...cur, s].join(" ") : s;
    if (cur.length && measureDetached(`<p class="adg-p">${escapeHtml(candidate)}</p>`, styleClass) > capAt(chunks.length)) {
      flush();
      cur = [s];
    } else {
      cur.push(s);
    }
  }
  flush();
  return chunks;
}

// Split a list into page-sized chunks at item boundaries, keeping at least two
// items together per full-page chunk (unless an item is itself taller than a
// page) so single items are never stranded on their own. `firstCap` limits only
// the first chunk (split-to-fill).
function splitLongList(el: HTMLElement, styleClass: string, firstCap?: number): string[] {
  const tag = el.tagName.toLowerCase();
  const items = Array.from(el.children).filter((c) => c.tagName === "LI") as HTMLElement[];
  if (items.length <= 1) return [el.outerHTML];
  const cap0 = firstCap ?? activeMetrics.contentH;
  const capAt = () => (chunks.length === 0 ? cap0 : activeMetrics.contentH) - 2;
  const chunkHTML = (start: number, end: number, frag: number) =>
    `<${tag} class="adg-block adg-ul"${fragAttrs(el, frag)}>${items.slice(start, end).map((li) => li.outerHTML).join("")}</${tag}>`;
  const chunks: string[] = [];
  let start = 0;
  while (start < items.length) {
    let end = start + 1;
    let h = measureDetached(chunkHTML(start, end, chunks.length), styleClass);
    while (end < items.length) {
      const cand = measureDetached(chunkHTML(start, end + 1, chunks.length), styleClass);
      if (cand > capAt()) break;
      h = cand;
      end++;
    }
    // Orphan/widow protection for full-page chunks: never strand a single item
    // between two pages. (Split-to-fill first chunks may hold one item â€” the
    // caller verifies the fragment actually fits before using it.)
    if (end - start === 1 && end < items.length && chunks.length > 0) {
      const two = measureDetached(chunkHTML(start, end + 1, chunks.length), styleClass);
      if (two <= activeMetrics.contentH) {
        h = two;
        end++;
      }
    }
    chunks.push(chunkHTML(start, end, chunks.length));
    start = end;
  }
  return chunks;
}

// Split a table into page-sized chunks at row boundaries (each chunk repeats
// the header row) so it is never clipped. `firstCap` limits only the first
// chunk (split-to-fill).
function splitLongTable(el: HTMLElement, styleClass: string, firstCap?: number): string[] {
  const tableEl = el.querySelector("table");
  const tableClass = tableEl ? tableEl.className : "adg-table";
  const colgroupHTML = el.querySelector("colgroup")?.outerHTML || "";
  const headerHTML = el.querySelector("thead tr")?.outerHTML || "";
  const rows = Array.from(el.querySelectorAll("tbody tr")) as HTMLElement[];
  if (!rows.length) return [el.outerHTML];
  const cap0 = firstCap ?? activeMetrics.contentH;
  const capAt = () => (chunks.length === 0 ? cap0 : activeMetrics.contentH) - 2;
  const chunkHTML = (start: number, end: number, frag: number) =>
    `<div class="adg-block adg-table-wrap"${fragAttrs(el, frag)}><table class="${tableClass}">${colgroupHTML}<thead>${headerHTML}</thead><tbody>${rows.slice(start, end).map((r) => r.outerHTML).join("")}</tbody></table></div>`;
  const chunks: string[] = [];
  let start = 0;
  while (start < rows.length) {
    let end = start + 1;
    if (end > rows.length) end = rows.length;
    let h = measureDetached(chunkHTML(start, end, chunks.length), styleClass);
    while (end < rows.length) {
      const cand = measureDetached(chunkHTML(start, end + 1, chunks.length), styleClass);
      if (cand > capAt()) break;
      h = cand;
      end++;
    }
    if (end === start) end = start + 1;
    chunks.push(chunkHTML(start, end, chunks.length));
    start = end;
  }
  return chunks;
}

// Split a code or diagram block at line boundaries so it is never clipped.
// Short blocks (<4 lines) are never split. `firstCap` limits only the first
// chunk (split-to-fill).
function splitLongPre(el: HTMLElement, styleClass: string, firstCap?: number): string[] {
  const cls = el.classList.contains("adg-diagram") ? "adg-diagram" : "adg-code";
  const text = (el.textContent || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = text.split("\n");
  if (lines.length <= 3) return [el.outerHTML];
  const cap0 = firstCap ?? activeMetrics.contentH;
  const capAt = () => (chunks.length === 0 ? cap0 : activeMetrics.contentH) - 2;
  const chunkHTML = (start: number, end: number, frag: number) =>
    `<pre class="adg-block ${cls}"${fragAttrs(el, frag)}>${escapeHtml(lines.slice(start, end).join("\n"))}</pre>`;
  const chunks: string[] = [];
  let start = 0;
  while (start < lines.length) {
    let end = start + 1;
    let h = measureDetached(chunkHTML(start, end, chunks.length), styleClass);
    while (end < lines.length) {
      const cand = measureDetached(chunkHTML(start, end + 1, chunks.length), styleClass);
      if (cand > capAt()) break;
      h = cand;
      end++;
    }
    // Never emit a tiny 1â€“2 line sliver as a full-page continuation chunk.
    if (chunks.length > 0 && end - start < 3 && end < lines.length) {
      const merged = measureDetached(chunkHTML(start, Math.min(end + 2, lines.length), chunks.length), styleClass);
      if (merged <= capAt()) end = Math.min(end + 2, lines.length);
    }
    chunks.push(chunkHTML(start, end, chunks.length));
    start = end;
  }
  return chunks;
}

function paginate(docHTML: string, styleClass: string): { pages: string[]; pageCount: number; headingPages: number[] } {
  measure.innerHTML = docHTML;
  const blocks = Array.from(measure.querySelectorAll(".adg-block")) as HTMLElement[];  const pages: string[] = [];
  const headingPages: number[] = [];
  let pageHTML = "";
  let cursor = 0;

  // Layout-accurate per-block heights. offsetHeight excludes margins, so use the
  // vertical distance to the next block instead â€” the browser already applies
  // (and collapses) margins there. This prevents the last line of a page being
  // pushed out of the content box (and clipped) when a block has a bottom margin.
  const advance: number[] = new Array(blocks.length);
  for (let i = 0; i < blocks.length; i++) {
    if (i + 1 < blocks.length) {
      advance[i] = blocks[i + 1].offsetTop - blocks[i].offsetTop;
    } else {
      advance[i] = blocks[i].offsetHeight + (parseFloat(getComputedStyle(blocks[i]).marginBottom) || 0);
    }
  }

  function currentPageNumber(): number {
    return pageHTML ? pages.length + 1 : pages.length;
  }

  function newPage() {
    if (pageHTML) pages.push(pageHTML);
    pageHTML = "";
    cursor = 0;
  }

  function fits(h: number): boolean {
    return cursor + h <= activeMetrics.contentH;
  }

  function appendHTML(html: string, h: number) {
    pageHTML += html;
    cursor += h;
  }

  function isHeading(el: HTMLElement): boolean {
    return el.classList.contains("adg-h1") || el.classList.contains("adg-h2") || el.classList.contains("adg-h3");
  }

  // Blocks that introduce the content following them (headings, the title block,
  // semantic labels, and lead-in paragraphs). They must never be stranded alone
  // at the bottom of a page â€” if the next block won't fit, push them over.
  function isKeepWithNext(el: HTMLElement): boolean {
    return isHeading(el) ||
      el.classList.contains("adg-title-block") ||
      el.classList.contains("adg-semantic-label") ||
      el.classList.contains("adg-p-leadin");
  }

  // Place a splittable block (paragraph / list / table / code) that did not fit
  // in the remaining space:
  //  1. taller than a full page â†’ fresh page, then full-page chunks;
  //  2. â‰¥30% of the page free â†’ fill it with the block's first chunk
  //     (split-to-fill â€” kills ragged bottoms and large blank areas);
  //  3. otherwise â†’ move the whole block to the next page.
  function placeSplittable(b: HTMLElement, bh: number, split: (cap: number) => string[]) {
    if (fits(bh)) {
      appendHTML(b.outerHTML, bh);
      return;
    }
    if (bh > activeMetrics.contentH) {
      newPage();
      for (const part of split(activeMetrics.contentH)) {
        const ch = measureDetached(part, styleClass);
        if (!fits(ch)) newPage();
        appendHTML(part, ch);
      }
      return;
    }
    const avail = activeMetrics.contentH - cursor;
    if (avail >= activeMetrics.contentH * 0.3) {
      const parts = split(avail);
      if (parts.length > 1) {
        const firstH = measureDetached(parts[0], styleClass);
        // Only accept the fill fragment when it genuinely fits AND is
        // substantial (â‰¥ ~2 lines) â€” otherwise moving the whole block reads
        // better than leaving a sliver.
        if (firstH <= avail - 1 && firstH >= 24) {
          appendHTML(parts[0], firstH);
          newPage();
          for (let pi = 1; pi < parts.length; pi++) {
            const ch = measureDetached(parts[pi], styleClass);
            if (!fits(ch)) newPage();
            appendHTML(parts[pi], ch);
          }
          return;
        }
      }
    }
    newPage();
    appendHTML(b.outerHTML, bh);
  }

  function recordHeading() {
    headingPages.push(currentPageNumber());
  }

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const bh = advance[i];

    if (b.classList.contains("adg-page-break")) {
      newPage();
      continue;
    }

    // Headings, title block, labels and lead-ins are never orphaned: keep them
    // together with the block that follows. Note there is deliberately NO
    // "start a fresh page above H1" heuristic here â€” that created the huge blank
    // gaps. Content flows naturally; pages only break when space runs out.
    if (isKeepWithNext(b)) {
      // Chain: a heading followed by labels/lead-ins must stay with the first
      // real content block too ("22. etcd" + "Definition" + paragraph). Walk
      // forward through consecutive keep-with-next blocks and measure the group.
      let contentIdx = i + 1;
      while (contentIdx < blocks.length && isKeepWithNext(blocks[contentIdx])) contentIdx++;
      const hasNext = contentIdx < blocks.length;
      let groupH = bh;
      if (hasNext) for (let k = i + 1; k <= contentIdx; k++) groupH += advance[k];
      if (!fits(bh)) {
        newPage();
      } else if (hasNext) {
        const roomAfterHead = activeMetrics.contentH - (cursor + bh);
        const minStart = Math.min(advance[contentIdx], activeMetrics.contentH * 0.15);
        if (groupH <= activeMetrics.contentH && cursor + groupH > activeMetrics.contentH) {
          // The whole heading-group fits on a fresh page â€” move it there whole.
          newPage();
        } else if (groupH > activeMetrics.contentH && roomAfterHead < minStart) {
          // Group can never fit whole; still require room for a meaningful
          // start of the content after the heading (never heading-only bottoms).
          newPage();
        }
      }
      appendHTML(b.outerHTML, bh);
      if (isHeading(b)) recordHeading();
      continue;
    }

    if (b.classList.contains("adg-ul")) {
      placeSplittable(b, bh, (cap) => splitLongList(b, styleClass, cap));
      continue;
    }

    if (b.classList.contains("adg-table-wrap")) {
      placeSplittable(b, bh, (cap) => splitLongTable(b, styleClass, cap));
      continue;
    }

    if (b.classList.contains("adg-code") || b.classList.contains("adg-diagram")) {
      placeSplittable(b, bh, (cap) => splitLongPre(b, styleClass, cap));
      continue;
    }

    if (b.classList.contains("adg-p")) {
      placeSplittable(b, bh, (cap) => splitLongParagraph(b, styleClass, cap));
      continue;
    }

    if (fits(bh)) {
      appendHTML(b.outerHTML, bh);
    } else {
      newPage();
      appendHTML(b.outerHTML, bh);
    }
  }

  // Drop any trailing blank page.
  // Remove any completely blank pages (only whitespace or empty)
while (pages.length && !pages[pages.length - 1].trim()) pages.pop();

// Also remove pages that are almost entirely empty (only a header/footer with no content)
while (pages.length > 1 && pages[pages.length - 1].trim().length < 20) {
  const prev = pages[pages.length - 2];
  if (prev.trim().length > 40) {
    // The previous page has real content, so this is a trailing blank page
    pages.pop();
  } else {
    // Both pages are nearly empty; merge them
    pages.pop();
    pages[pages.length - 1] = (pages[pages.length - 1] || "") + pages.pop() || "";
  }
}
if (pageHTML) {
  // Only add non-empty page HTML
  const trimmed = pageHTML.trim();
  if (trimmed) pages.push(pageHTML);
}
return { pages, pageCount: pages.length, headingPages };
}

/** Output language of the document (BCP-47-ish, defaults to English). */
export function docLang(doc: any): string {
  const raw = typeof doc?.metadata?.language === "string" ? doc.metadata.language.trim().toLowerCase() : "";
  return /^[a-z]{2}(-[a-z]{2})?$/.test(raw) ? raw : "en";
}

/**
 * Compute the page-number label for every rendered page from the ACTUAL page
 * count produced by the pagination engine (never a text-length estimate).
 */
export function getPageNumbering(doc: any, totalPages: number, frontCount: number): PageNumberEntry[] {
  const raw = doc?.metadata?.pageNumbers as Partial<PageNumberOptions> | undefined;
  // Backwards compatibility: documents saved before the page-numbering system
  // only had `headerFooter.showPageNumbers`. Honour it while no dedicated
  // options exist yet.
  const legacyShow = doc?.metadata?.headerFooter?.showPageNumbers;
  const input = raw ?? (legacyShow === false ? { enabled: false } : undefined);
  return computePageNumbering(totalPages, frontCount, input);
}

/** Resolved page-number options for the document (for summaries/preview). */
export function getPageNumberOptions(doc: any) {
  return normalizePageNumberOptions(doc?.metadata?.pageNumbers as Partial<PageNumberOptions> | undefined);
}

/** HTML for one page-number anchor (empty string when the page has no number). */
export function pageNumberHtml(entry: PageNumberEntry | null | undefined): string {
  if (!entry || !entry.label || !entry.position) return "";
  const [v, h] = entry.position.split("-");
  return `<div class="adg-pagenum adg-page-num adg-pn-${v} adg-pn-${h}">${escapeHtml(entry.label)}</div>`;
}

export function renderPagesInto(doc: any, container: HTMLElement, opts: { toc?: boolean; cover?: boolean; tocOptions?: TocOptions } = {}) {
  const { pages, coverCount = 0, tocCount = 0 } = buildDocumentPages(doc, opts);
  const frontCount = coverCount + tocCount;
  const lang = docLang(doc);
  const hf = normalizeHeaderFooterOptions(doc?.metadata?.headerFooter, doc?.metadata?.title);
  const numbering = getPageNumbering(doc, pages.length, frontCount);
  const typoVars = getDocTypographyVars(doc);
  container.innerHTML = "";
  pages.forEach((pageHTML: string, idx: number) => {
    const pageDiv = document.createElement("div");
    pageDiv.className = `adg-page adg-template-${doc.metadata.style || "professional"} adg-doc${pageSetupClass()}${idx < coverCount ? " adg-cover" : ""}`;
    pageDiv.setAttribute("data-page", String(idx + 1));
    pageDiv.setAttribute("lang", lang);
    pageDiv.style.cssText = `${pageSetupVars()} ${typoVars}`;
    pageDiv.innerHTML = pageHTML;
    // Front matter (cover + TOC) carries no running header/footer by default.
    // Page numbers are still honoured if the numbering range explicitly covers
    // these pages (e.g. a user starts numbering on page 1).
    if (idx < frontCount) {
      const frontNumHtml = pageNumberHtml(numbering[idx]);
      if (frontNumHtml) pageDiv.insertAdjacentHTML("beforeend", frontNumHtml);
      container.appendChild(pageDiv);
      return;
    }
    const isFirstBody = idx === frontCount;
    const showH = hf.showHeader && (!hf.differentFirstPage || !isFirstBody);
    if (showH && hf.headerText) {
      const header = document.createElement("div");
      header.className = `adg-header adg-header-${hf.headerAlign || 'right'}`;
      header.textContent = hf.headerText;
      pageDiv.insertBefore(header, pageDiv.firstChild);
    }
    if (hf.showFooter && hf.footerText) {
      const footer = document.createElement("div");
      footer.className = 'adg-footer';
      footer.innerHTML = `<span class="adg-footer-note">${escapeHtml(hf.footerText)}</span>`;
      pageDiv.appendChild(footer);
    }
    const numHtml = pageNumberHtml(numbering[idx]);
    if (numHtml) pageDiv.insertAdjacentHTML("beforeend", numHtml);
    container.appendChild(pageDiv);
  });
}

export function buildPrintWindow(doc: any, opts: { toc?: boolean; cover?: boolean; tocOptions?: TocOptions } = {}): Window | null {
  try {
    const printWindow = window.open("", "_blank", "width=840,height=1180,menubar=no,toolbar=no,location=no,status=no,resizable=yes");
    if (!printWindow) return null;
    const m = doc.metadata;
    const styleClass = `adg-template-${m.style || "professional"}`;
    const { pages: p, coverCount = 0, tocCount = 0 } = buildDocumentPages(doc, opts);
    const frontCount = coverCount + tocCount;
    const d = pageDimsMm();
    const docTitle = m.title || "Untitled Document";
    const lang = docLang(doc);
    const hf = normalizeHeaderFooterOptions(m?.headerFooter, docTitle);
    const numbering = getPageNumbering(doc, p.length, frontCount);
    const typoVars = getDocTypographyVars(doc);
    printWindow.document.write(`
  <!doctype html>
  <html lang="${lang}">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(docTitle)}</title>
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Lato:ital,wght@0,300;0,400;0,700;1,400&family=Open+Sans:ital,wght@0,400;0,600;0,700;1,400&family=Roboto:ital,wght@0,400;0,500;0,700;1,400&display=swap" rel="stylesheet">
    <style>${templateCSS}</style>
    <style>
      :root { ${typoVars} }
      body { margin:0; padding:0; background:#fff; color:var(--adg-body); font-family:var(--adg-font,-apple-system,'Segoe UI',Roboto,Arial,sans-serif); }
      .adg-page { width:${d.w}mm; height:${d.h}mm; position:relative; background:#fff; color:var(--adg-body); box-sizing:border-box; padding:var(--adg-page-pad); overflow:hidden; page-break-after:always; }
      .adg-header { position:absolute; left:var(--adg-pad-x); right:var(--adg-pad-x); top:8mm; font-size:8.5pt; color:var(--adg-muted); border-bottom:1px solid var(--adg-hairline); padding-bottom:3px; display:flex; align-items:center; }
      .adg-header.adg-header-left { justify-content:flex-start; text-align:left; }
      .adg-header.adg-header-center { justify-content:center; text-align:center; }
      .adg-header.adg-header-right { justify-content:flex-end; text-align:right; }
      .adg-footer { position:absolute; left:var(--adg-pad-x); right:var(--adg-pad-x); bottom:10mm; display:flex; justify-content:space-between; align-items:center; font-size:8pt; color:var(--adg-muted); }
      .adg-footer-center { justify-content:center; }
      .adg-footer-note { font-size:8pt; color:var(--adg-muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:70%; }
.adg-page-num { font-variant-numeric:tabular-nums; margin-left:auto; }
/* Dedicated page-number anchor — independent of header/footer text so every
   corner position works without disturbing the running header/footer. */
.adg-pagenum { position:absolute; z-index:3; font-size:8.5pt; font-variant-numeric:tabular-nums; color:var(--adg-muted); pointer-events:none; white-space:nowrap; }
.adg-pagenum.adg-pn-top { top:5mm; }
.adg-pagenum.adg-pn-bottom { bottom:5mm; }
.adg-pagenum.adg-pn-left { left:var(--adg-pad-x); text-align:left; }
.adg-pagenum.adg-pn-right { right:var(--adg-pad-x); text-align:right; }
.adg-pagenum.adg-pn-center { left:0; right:0; text-align:center; }

      @page { size: ${d.w}mm ${d.h}mm; margin: 0; }
      .adg-page:last-child { page-break-after:auto; }
    </style>
  </head>
  <body>
    ${p.map((pg: string, i: number) => {
      const numHtml = pageNumberHtml(numbering[i]);
      if (i < frontCount) {
        return `<div lang="${lang}" class="adg-page ${i < coverCount ? "adg-cover " : ""}${styleClass} adg-doc${pageSetupClass()}" style="${typoVars}">${pg}${numHtml}</div>`;
      }
      const isFirstBody = i === frontCount;
      const showH = hf.showHeader && (!hf.differentFirstPage || !isFirstBody);
      const headerHtml = showH && hf.headerText ? `<div class="adg-header adg-header-${hf.headerAlign || 'right'}">${escapeHtml(hf.headerText)}</div>` : '';
      let footerHtml = '';
      if (hf.showFooter && hf.footerText) {
        footerHtml = `<div class="adg-footer"><span class="adg-footer-note">${escapeHtml(hf.footerText)}</span></div>`;
      }
      return `<div lang="${lang}" class="adg-page ${styleClass} adg-doc${pageSetupClass()}" style="${typoVars}">${headerHtml}${pg}${footerHtml}${numHtml}</div>`;
    }).join("")}
  </body>
  </html>
`);
    printWindow.document.close();
    if (printWindow.document.fonts && printWindow.document.fonts.ready) {
      printWindow.document.fonts.ready.then(() => {
        setTimeout(() => printWindow.print(), 100);
      }).catch(() => {
        setTimeout(() => printWindow.print(), 250);
      });
    } else {
      setTimeout(() => printWindow.print(), 250);
    }
    return printWindow;
  } catch (e) {
    console.error("Print window error:", e);
    return null;
  }
}

// --- Local edit actions (deterministic, content-preserving) ---
const EDIT_ACTIONS: { value: string; label: string }[] = [
  { value: "bullets", label: "Bullets" },
  { value: "summarize", label: "Summarize" },
  { value: "fix_grammar", label: "Fix grammar" },
  { value: "improve", label: "Improve" },
  { value: "rewrite", label: "Rewrite" },
  { value: "expand", label: "Expand" },
];

// Block type converter (edit mode): lets the user restyle any convertible block
// â€” paragraph / heading 1-3 / bullet list / numbered list / quote / label.
const BLOCK_TYPES: { v: string; l: string }[] = [
  { v: "paragraph", l: "Paragraph" },
  { v: "heading1", l: "Heading 1" },
  { v: "heading2", l: "Heading 2" },
  { v: "heading3", l: "Heading 3" },
  { v: "bullet_list", l: "Bullet list" },
  { v: "numbered_list", l: "Numbered list" },
  { v: "quote", l: "Quote" },
  { v: "semantic_label", l: "Label" },
];
function currentBlockType(s: any): string {
  switch (s.type) {
    case "paragraph": return "paragraph";
    case "heading": return `heading${Math.min(3, Math.max(1, s.level || 1))}`;
    case "quote": return "quote";
    case "semantic_label": return "semantic_label";
    case "bullet_list": return "bullet_list";
    case "numbered_list": return "numbered_list";
    default: return "";
  }
}
export function plainSectionText(s: any): string {
  switch (s.type) {
    case "heading":
    case "paragraph":
    case "quote":
    case "code_block":
    case "diagram":
      return String(s.content || "");
    case "semantic_label":
      return String(s.label || "");
    case "bullet_list":
    case "numbered_list":
      return (Array.isArray(s.items) ? s.items : []).join(" ");
    case "table":
      return [...(Array.isArray(s.headers) ? s.headers : []), ...(Array.isArray(s.rows) ? s.rows.flat() : [])].join(" ");
    default:
      return "";
  }
}
export function sentenceItems(text: string): string[] {
  const sentences = text.replace(/([.!?])\s+(?=[A-Z0-9"'â€œÂ«])/g, "$1\n").split("\n").map((s: string) => s.trim()).filter(Boolean);
  return sentences.length ? sentences : [text.trim()];
}
function isConvertible(s: any): boolean {
  return ["paragraph", "heading", "quote", "semantic_label", "bullet_list", "numbered_list"].includes(s.type);
}

function applyLocalAction(section: DocSection, action: string): DocSection {
  const clone = { ...section } as any;

  // Bullets: turn a paragraph or numbered list into a bullet list
  if (action === "bullets") {
    if (section.type === "paragraph") {
      const sentences = section.content
        .replace(/([.!?])\s+(?=[A-Z0-9"'â€œÂ«])/g, "$1\n")
        .split("\n")
        .map((s: string) => s.trim())
        .filter(Boolean);
      return { type: "bullet_list", items: sentences.length > 1 ? sentences : [section.content] };
    }
    if (section.type === "numbered_list") {
      return { type: "bullet_list", items: section.items.slice() };
    }
    return clone;
  }

  // Summarize: keep the first sentence of a paragraph
  if (action === "summarize" && section.type === "paragraph") {
    const m = section.content.match(/^.*?[.!?](?:\s|$)/);
    return { type: "paragraph", content: m ? m[0].trim() : section.content };
  }

  // Fix grammar / improve / rewrite: light, safe normalization that never
  // changes meaning â€” collapse extra whitespace and capitalize sentence starts.
  if ((action === "fix_grammar" || action === "improve" || action === "rewrite") && section.type === "paragraph") {
    let text = section.content.replace(/\s+/g, " ").trim();
    text = text
      .replace(/([.!?])\s+([a-z])/g, (_m: string, p: string, c: string) => `${p} ${c.toUpperCase()}`)
      .replace(/^([a-z])/, (c: string) => c.toUpperCase());
    if (action === "improve" || action === "rewrite") {
      text = text.charAt(0).toUpperCase() + text.slice(1);
      if (!/[.!?]$/.test(text)) text += ".";
    }
    return { type: "paragraph", content: text };
  }

  // Expand: no new content is ever invented. If there is nothing local to
  // expand with, the block stays untouched.
  if (action === "expand") {
    return clone;
  }

  return clone;
}

// Core: analyze text using the local smart document engine (no API calls)
function analyzeTextLocally(text: string, docType: DocType, style: any, options: any): GeneratedDocument {
  const result = analyzeDocument(text, docType, options);
  const metadata: DocMetadata & { style?: string } = {
    title: result.title || 'Untitled Document',
    subtitle: result.subtitle || '',
    author: result.author || '',
    date: result.date || '',
    style,
  };
  let sections: DocSection[] = filterSectionsByOptions(result.sections, options);
  if (!sections.length) {
    const fallback = fallbackSectionsFromText(text);
    sections = fallback.length > 0 ? fallback : [{ type: 'paragraph', content: text.trim() }];
  }
  return {
    metadata,
    sections,
    allSections: result.sections,
    ...(options ? { options } : {}),
  } as GeneratedDocument;
}

// --- Client initialization (called from Astro page) ---
function buildEditorBlocks(doc: GeneratedDocument, skipTitle: boolean = false): string {
  const m = doc.metadata;
  const byline = [m.author, m.date].filter(Boolean).join(" · ");
  let html = "";
  if (!skipTitle) {
    html += `<div class="adg-title-block adg-block" data-sel="-1" data-kind="title">`;
    html += `<h1 class="adg-title" contenteditable="true" data-path="title" spellcheck="false">${escapeHtml(m.title || "Untitled Document")}</h1>`;
    if (m.subtitle) html += `<p class="adg-subtitle" contenteditable="true" data-path="subtitle">${escapeHtml(m.subtitle)}</p>`;
    else html += `<button type="button" class="adg-edit-add-sub" data-add-subtitle>+ Add subtitle</button>`;
    if (byline) html += `<p class="adg-byline">${escapeHtml(byline)}</p>`;
    html += `</div>`;
  }
  let hidx = 0;
  doc.sections.forEach((s: any, idx: number) => {
    if (s.type === "heading") {
      html += buildEditorSectionHTML(s, idx, hidx);
      hidx++;
    } else {
      html += buildEditorSectionHTML(s, idx);
    }
  });
  return html;
}

export function buildEditorHTML(doc: GeneratedDocument): string {
  const styleClass = `adg-template-${doc.metadata.style || "professional"}`;
  return `<div class="adg-doc ${styleClass}${pageSetupClass()}" style="width:${activeMetrics.contentW}px;">${buildEditorBlocks(doc)}</div>`;
}

// Editable cover page for the page-by-page editor. Same layout as the printed
// cover (buildCoverHTML) but every field is contenteditable and carries a
// data-cover attribute so edits sync back to doc.metadata. Mirrors
// buildCoverHTML's emptiness rule: if nothing meaningful exists the cover is
// omitted so the editor always matches the printed PDF.
function buildEditorCoverHTML(doc: GeneratedDocument): string {
  const m = doc.metadata || {};
  const title = (m.title || "").trim();
  const hasTitle = !!title && title !== "Untitled Document";
  const subtitle = (m.subtitle || "").trim();
  const author = (m.author || "").trim();
  const date = (m.date || "").trim();
  if (!hasTitle && !subtitle && !author && !date) return "";

  const titleHtml = hasTitle ? `<h1 class="adg-cover-title" contenteditable="true" data-cover="title" spellcheck="false">${escapeHtml(title)}</h1>` : "";
  const subtitleHtml = `<p class="adg-cover-subtitle" contenteditable="true" data-cover="subtitle">${escapeHtml(subtitle)}</p>`;
  const rule = hasTitle ? `<div class="adg-cover-rule"></div>` : "";
  const body = `<div class="adg-cover-body">${titleHtml}${subtitleHtml}${rule}</div>`;

  const footerParts = [];
  if (author) footerParts.push(`<span class="adg-cover-author" contenteditable="true" data-cover="author" spellcheck="false">${escapeHtml(author)}</span>`);
  else footerParts.push(`<span class="adg-cover-author" contenteditable="true" data-cover="author" spellcheck="false"></span>`);
  if (date) footerParts.push(`<span class="adg-cover-date" contenteditable="true" data-cover="date" spellcheck="false">${escapeHtml(date)}</span>`);
  else footerParts.push(`<span class="adg-cover-date" contenteditable="true" data-cover="date" spellcheck="false"></span>`);
  const footer = footerParts.length ? `<div class="adg-cover-footer">${footerParts.join("")}</div>` : "";

  return `<div class="adg-cover-top"></div>${body}<div class="adg-cover-bottom"></div>${footer}`;
}

// Editable Table of Contents for the page-by-page editor. Mirrors buildTOCBlocks
// with synchronized entries, manual overrides, and manual entry support.
// Clicking outside text navigates to section; editing title preserves custom override.
export function buildEditorTOCBlocks(doc: GeneratedDocument, headingPages: number[], tocPageCount: number, customOpts?: TocOptions): string {
  const allHeadings = (doc?.sections || []).filter((s: any) => s.type === "heading");
  const tocOpts = resolveTocOptions(doc, customOpts);
  if (!allHeadings.length && (!tocOpts.entries || !tocOpts.entries.length)) return "";

  const { entries } = syncTocEntries(doc, headingPages, tocPageCount, customOpts);
  const visibleEntries = entries.filter((e) => !e.hidden);
  if (!visibleEntries.length) return "";

  const presetClass = `adg-toc-preset-${tocOpts.style}`;
  const leaderClass = `adg-toc-leader-${tocOpts.leaderStyle}`;
  const densityClass = `adg-toc-density-${tocOpts.density || 'normal'}`;

  const titleHtml = `<div class="adg-block adg-toc-title-item adg-toc-container ${presetClass} ${densityClass}">${escapeHtml(tocOpts.title)}</div>`;

  const items = visibleEntries.map((e) => {
    const noHtml = tocOpts.showNumbers && e.numberPrefix ? `<span class="adg-toc-no">${escapeHtml(e.numberPrefix)}</span>&nbsp;` : "";
    const leaderHtml = tocOpts.showPageNumbers ? `<span class="adg-toc-dots"></span>&nbsp;<span class="adg-toc-pg">${e.pageNumber}</span>` : "";
    const manualClass = e.isManual ? 'adg-toc-manual' : '';
    const overrideClass = e.hasOverride ? 'adg-toc-has-override' : '';
    const badgeHtml = e.isManual
      ? `<span class="adg-toc-item-badge adg-toc-badge-manual" title="Manual TOC entry">Manual</span>`
      : e.hasOverride
      ? `<span class="adg-toc-item-badge adg-toc-badge-override" title="Custom title override">Edited</span>`
      : '';
    const resetBtnHtml = e.hasOverride
      ? `<button type="button" class="adg-toc-item-reset-btn" data-toc-reset-id="${e.id}" title="Reset to original heading: &quot;${escapeHtml(stripHeadingNumber(e.sourceHeadingText || ''))}&quot;">↺</button>`
      : '';

    return `<div class="adg-block adg-toc-item adg-toc-l${e.level} ${presetClass} ${leaderClass} ${densityClass} ${manualClass} ${overrideClass}" data-toc-head="${e.sectionIdx >= 0 ? e.sectionIdx : 0}" data-toc-target="${e.targetPage}" data-orig-head="${e.origHidx >= 0 ? e.origHidx : 0}" data-toc-item="${e.origHidx >= 0 ? e.origHidx : 0}" data-toc-entry-id="${e.id}"><span class="adg-toc-jump-handle" title="Click outside text to jump to section"></span>${noHtml}<span class="adg-toc-label" contenteditable="true" spellcheck="false" data-entry-id="${e.id}" title="Click to edit TOC title override">${escapeHtml(e.title)}</span>${badgeHtml}${resetBtnHtml}&nbsp;${leaderHtml}</div>`;
  }).join("");

  return `${titleHtml}${items}`;
}

// Paginate the EDITABLE document (cover + TOC + body, all carrying data-sel /
// data-frag / contenteditable attributes) through the exact same engine the PDF
// uses, so the page-by-page A4 editor breaks pages identically to the printed
// output. Split fragments carry data-sel + data-frag so edits can be merged back
// into the model across pages. The cover and TOC pages are editable when the
// corresponding options are enabled, exactly mirroring buildDocumentPages.
export function buildEditorPages(doc: GeneratedDocument, opts: { toc?: boolean; cover?: boolean; tocOptions?: TocOptions } = {}): { pages: string[]; headingPages: number[]; pageCount: number; coverCount: number; tocCount: number } {
  const styleClass = `adg-template-${doc.metadata.style || "professional"}`;
  activeMetrics = getContentMetrics(styleClass, doc);
  measure.style.width = `${activeMetrics.contentW}px`;
  const typoVars = getDocTypographyVars(doc);
  const wrap = (html: string) => `<div class="adg-doc ${styleClass}${pageSetupClass()}" style="width:${activeMetrics.contentW}px; ${typoVars}">${html}</div>`;
  const coverHTML = opts.cover ? buildEditorCoverHTML(doc) : "";
  const coverCount = coverHTML ? 1 : 0;
  const prependCover = (pages: string[]) => (coverCount ? [coverHTML, ...pages] : pages);
  const body = paginate(wrap(buildEditorBlocks(doc, coverCount === 1)), styleClass);

  if (opts.toc === false) {
    const pages = prependCover(body.pages);
    return { pages, headingPages: body.headingPages.map((p: number) => p + coverCount), pageCount: pages.length, coverCount, tocCount: 0 };
  }

  const headings = doc.sections.filter((s: any) => s.type === "heading");
  const hasManual = ((doc.metadata?.tocOptions?.entries || []) as any[]).some((e: any) => e.isManual && !e.hidden);
  if (!headings.length && !hasManual) {
    const pages = prependCover(body.pages);
    return { pages, headingPages: [], pageCount: pages.length, coverCount, tocCount: 0 };
  }

  const tocOpts = resolveTocOptions(doc, opts.tocOptions);
  // First pass: learn how many pages the TOC occupies (offset guess of 1).
  let tocCount = 1;
  let toc = paginate(wrap(buildEditorTOCBlocks(doc, body.headingPages, 1 + coverCount, tocOpts)), styleClass);
  // Second pass: rebuild with correct page numbers offset by the real TOC count (+ cover).
  if (toc.pageCount !== tocCount) {
    tocCount = toc.pageCount;
    toc = paginate(wrap(buildEditorTOCBlocks(doc, body.headingPages, tocCount + coverCount, tocOpts)), styleClass);
  }

  const pages = prependCover([...toc.pages, ...body.pages]);
  const headingTargets = body.headingPages.map((p: number) => p + toc.pageCount + coverCount);
  return { pages, headingPages: headingTargets, pageCount: pages.length, coverCount, tocCount: toc.pageCount };
}

// Build one editable A4 page shell (template + margins + page dims + footer) so
// the editor page and the print window share the exact same page CSS.
export function buildEditorPageShell(pageHTML: string, pageNumber: number, styleClass: string, lang = "en", hfOptions?: HeaderFooterOptions, isFirstPage?: boolean, pageLabel?: string | null, pagePosition?: PageNumberPosition, typographyVars?: string): string {
  const hf = normalizeHeaderFooterOptions(hfOptions);
  const showH = hf.showHeader && (!hf.differentFirstPage || !isFirstPage);
  const headerHtml = showH && hf.headerText ? `<div class="adg-header adg-header-${hf.headerAlign || 'right'}">${escapeHtml(hf.headerText)}</div>` : '';
  let footerHtml = '';
  if (hf.showFooter && hf.footerText) {
    footerHtml = `<div class="adg-footer"><span class="adg-footer-note">${escapeHtml(hf.footerText)}</span></div>`;
  }
  let numHtml = '';
  if (pageLabel && pagePosition) {
    const [v, h] = pagePosition.split('-');
    numHtml = `<div class="adg-pagenum adg-page-num adg-pn-${v} adg-pn-${h}">${escapeHtml(pageLabel)}</div>`;
  }
  return `<div lang="${lang}" class="adg-page ${styleClass} adg-doc${pageSetupClass()}" data-page="${pageNumber}" style="${pageSetupVars()} ${typographyVars || ''}">${headerHtml}${pageHTML}${footerHtml}${numHtml}</div>`;
}

export function buildEditorSectionHTML(s: any, idx: number, hidx?: number): string {
  const t = s.type;
  if (t === "heading") {
    const l = s.level ?? 1;
    const idAttr = typeof hidx === "number" ? ` id="adg-head-${hidx}"` : "";
    const inner = s.rich || escapeHtml(s.content) || "<br>";
    return `<h${l}${idAttr} class="adg-block adg-h${l}${alignClass(s)}" contenteditable="true" data-sel="${idx}" data-kind="heading" spellcheck="false">${inner}</h${l}>`;
  }
  if (t === "paragraph") {
    const cls = isLeadin(s.content) ? "adg-p adg-p-leadin" : "adg-p";
    const inner = s.rich || escapeHtml(s.content) || "<br>";
    return `<p class="adg-block ${cls}${alignClass(s)}" contenteditable="true" data-sel="${idx}" data-kind="paragraph">${inner}</p>`;
  }
  if (t === "semantic_label") {
    return `<div class="adg-block adg-semantic-label${alignClass(s)}" contenteditable="true" data-sel="${idx}" data-kind="semantic_label">${escapeHtml(s.label)}</div>`;
  }
  if (t === "code_block") {
    return `<pre class="adg-block adg-code${alignClass(s)}" contenteditable="true" data-sel="${idx}" data-kind="code_block" spellcheck="false">${escapeHtml(s.content ?? "")}</pre>`;
  }
  if (t === "diagram") {
    return `<pre class="adg-block adg-diagram${alignClass(s)}" contenteditable="true" data-sel="${idx}" data-kind="diagram" spellcheck="false">${escapeHtml(s.content ?? "")}</pre>`;
  }
  if (t === "quote") {
    const inner = s.rich || escapeHtml(s.content) || "<br>";
    return `<div class="adg-block adg-quote${alignClass(s)}" contenteditable="true" data-sel="${idx}" data-kind="quote">${inner}</div>`;
  }
  if (t === "bullet_list" || t === "numbered_list") {
    const items = Array.isArray(s.richItems) ? s.richItems : (s.items || []).map((it: string) => escapeHtml(it));
    const li = items.map((it: string, i: number) => `<li class="adg-li" contenteditable="true" data-item="${i}">${it || '<br>'}</li>`).join("");
    const tag = t === "bullet_list" ? "ul" : "ol";
    return `<${tag} class="adg-block adg-ul${alignClass(s)}" data-sel="${idx}" data-kind="${t}">${li}</${tag}>`;
  }
  if (t === "table") {
    let headers = Array.isArray(s.richHeaders) ? s.richHeaders : (Array.isArray(s.headers) ? s.headers : []);
    let rows = Array.isArray(s.richRows) ? s.richRows : (Array.isArray(s.rows) ? s.rows : []);
    if (!headers.length && rows.length > 0) {
      headers = rows[0];
      rows = rows.slice(1);
    }
    const borderCls = s.borders === 'grid' ? ' adg-table-grid' : (s.borders === 'none' ? ' adg-table-borderless' : ' adg-table-clean');
    let table = `<table class="adg-table${borderCls}">`;

    if (Array.isArray(s.colWidths) && s.colWidths.length > 0) {
      table += `<colgroup>${s.colWidths.map((w: number) => `<col style="width:${w}%">`).join('')}</colgroup>`;
    }

    const isRichHead = Array.isArray(s.richHeaders) && s.richHeaders.length > 0;
    const isRichRows = Array.isArray(s.richRows) && s.richRows.length > 0;

    if (headers.length) {
      table += `<thead><tr>${headers.map((h: string, ci: number) => {
        const key = `0,${ci}`;
        const align = s.cellAligns?.[key] || s.alignments?.[ci] || '';
        const bg = s.cellBgs?.[key] || '';
        const props = s.cellProps?.[key] || {};
        const colSpan = props.colspan ? ` colspan="${props.colspan}"` : '';
        const rowSpan = props.rowspan ? ` rowspan="${props.rowspan}"` : '';
        const styleParts = [];
        if (align) styleParts.push(`text-align:${align}`);
        if (bg) styleParts.push(`background-color:${bg}`);
        const styleAttr = styleParts.length ? ` style="${styleParts.join(';')}"` : '';
        const content = isRichHead ? (h || '') : escapeHtml(h || '');
        return `<th contenteditable="true" data-cell="0,${ci}"${colSpan}${rowSpan}${styleAttr}>${content}<span class="adg-col-resize-handle" data-col="${ci}" contenteditable="false"></span></th>`;
      }).join("")}</tr></thead>`;
    }
    if (rows.length) {
      table += `<tbody>${rows.map((r: string[], ri: number) => `<tr>${r.map((c: string, ci: number) => {
        const key = `${ri + 1},${ci}`;
        const align = s.cellAligns?.[key] || s.alignments?.[ci] || '';
        const bg = s.cellBgs?.[key] || '';
        const props = s.cellProps?.[key] || {};
        const colSpan = props.colspan ? ` colspan="${props.colspan}"` : '';
        const rowSpan = props.rowspan ? ` rowspan="${props.rowspan}"` : '';
        const styleParts = [];
        if (align) styleParts.push(`text-align:${align}`);
        if (bg) styleParts.push(`background-color:${bg}`);
        const styleAttr = styleParts.length ? ` style="${styleParts.join(';')}"` : '';
        const content = isRichRows ? (c || '') : escapeHtml(c || '');
        return `<td contenteditable="true" data-cell="${ri + 1},${ci}"${colSpan}${rowSpan}${styleAttr}>${content}</td>`;
      }).join("")}</tr>`).join("")}</tbody>`;
    }
    const quickActions = `
      <div class="adg-table-quick-actions" contenteditable="false">
        <button type="button" class="adg-table-quick-btn" data-quick-table-act="del-table" data-del-table="${idx}" title="Delete Table">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
          Delete Table
        </button>
      </div>`;
    return `<div class="adg-block adg-table-wrap" data-sel="${idx}" data-kind="table">${quickActions}${table}</table></div>`;
  }
  if (t === "image") {
    const img = s as any;
    const align = img.align === "left" || img.align === "right" ? img.align : "center";
    const widthNum = Number(img.width);
    const width = Number.isFinite(widthNum) && widthNum > 0 ? Math.min(100, Math.max(15, Math.round(widthNum))) : 100;
    const caption = typeof img.caption === "string" && img.caption.trim() ? `<div class="adg-image-caption">${escapeHtml(img.caption.trim())}</div>` : "";
    return `<div class="adg-block adg-image-wrap adg-align-${align}" data-sel="${idx}" data-kind="image"><img src="${img.src}" alt="${escapeHtml(img.alt || "")}" style="width:${width}%">${caption}</div>`;
  }
  if (t === "page_break") {
    return `<div class="adg-block adg-page-break" data-sel="${idx}" data-kind="page_break" contenteditable="false"><div class="adg-page-break-line"><span class="adg-pb-tag">Page Break <button type="button" class="adg-pb-del" data-del-break="${idx}" title="Remove Page Break">&times;</button></span></div></div>`;
  }
  return "";
}

export function setPageSetup(ps: { size: "a4" | "letter"; orientation: "portrait" | "landscape"; margins: "normal" | "narrow" | "wide" }) {
  pageSetup = ps;
  paginateCache = null;
}

export function getPageSetup(): { size: "a4" | "letter"; orientation: "portrait" | "landscape"; margins: "normal" | "narrow" | "wide" } {
  return { ...pageSetup };
}

export function setActiveMetrics(m: { contentH: number; contentW: number }) {
  activeMetrics = m;
}

export function getActiveMetrics(): { contentH: number; contentW: number } {
  return { ...activeMetrics };
}

export function initSmartDocGenerator() {
  const $ = (id: string): HTMLElement | null => document.getElementById(id);

  const adgInput = $("adg-input") as HTMLTextAreaElement | null;
  const adgDraftNote = $("adg-draft-note");
const adgDraftMeta = $("adg-draft-meta");
const adgDraftKeep = $("adg-draft-keep");
const adgDraftDiscard = $("adg-draft-discard");
  const adgStats = $("adg-stats");
  const adgDocType = $("adg-doc-type") as HTMLSelectElement | null;
  const adgStyle = $("adg-style") as HTMLSelectElement | null;
  const adgClear = $("adg-clear");
  const adgGenerate = $("adg-generate") as HTMLButtonElement | null;
  const adgLoading = $("adg-loading");
  const adgLoadingMsg = $("adg-loading-msg");
  const adgError = $("adg-error");
  const adgResult = $("adg-result");
  const adgPreview = $("adg-preview");
  const adgPageCount = $("adg-page-count");
  const adgZoomOut = $("adg-zoom-out");
  const adgZoomIn = $("adg-zoom-in");
  const adgZoomLabel = $("adg-zoom-label");
  const adgPrev = $("adg-prev");
  const adgNext = $("adg-next");
  const adgDownloadPDF = $("adg-download-pdf");
  const adgRegenerate = $("adg-regenerate");
  const adgEditBtn = $("adg-edit-btn");
  const adgEditHint = $("adg-edit-hint");
  const adgDetectWrap = $("adg-detect-wrap");
  const adgDetectBadge = $("adg-detect-badge");
  const adgDetectLabel = $("adg-detect-label");
  const adgDetectConf = $("adg-detect-conf");
  const adgDetectSignals = $("adg-detect-signals");
  const adgDetectApply = $("adg-detect-apply");
  const adgClean = $("adg-clean");
  const adgCleanUndo = $("adg-clean-undo");
  const adgCleanStatus = $("adg-clean-status");
  const adgHealth = $("adg-health");
  const adgHealthScore = $("adg-health-score");
  const adgHealthBar = $("adg-health-bar");
  const adgHealthWarnings = $("adg-health-warnings");
  const adgDuplicates = $("adg-duplicates");
  const adgDupSummary = $("adg-dup-summary");
  const adgDupList = $("adg-dup-list");
  const adgOutline = $("adg-outline");
  const adgOutlineToggle = $("adg-outline-toggle");
  const adgOutlineBody = $("adg-outline-body");
  const adgOutlineList = $("adg-outline-list");
  const adgOutlineCount = $("adg-outline-count");
  const adgDocWords = $("adg-doc-words");
  const adgUndo = $("adg-undo");
  const adgRedo = $("adg-redo");
  const adgFindToggle = $("adg-find-toggle");
  const adgFindPanel = $("adg-find-panel");
  const adgFindInput = $("adg-find-input");
  const adgReplaceInput = $("adg-replace-input");
  const adgFindCount = $("adg-find-count");
  const adgFindPrev = $("adg-find-prev");
  const adgFindNext = $("adg-find-next");
  const adgFindClose = $("adg-find-close");
  const adgReplaceBtn = $("adg-replace-btn");
  const adgReplaceAllBtn = $("adg-replace-all-btn");
  const adgSetupBtn = $("adg-setup-btn");
  const adgSetupPanel = $("adg-setup-panel");
const adgSetupSize = $("adg-setup-size");
const adgSetupOrientation = $("adg-setup-orientation");
const adgSetupMargins = $("adg-setup-margins");
const adgLanguage = $("adg-language") as HTMLSelectElement | null;
  const adgFmtBar = $("adg-fmt-bar");
  const adgFmtBold = $("adg-fmt-bold");
  const adgFmtItalic = $("adg-fmt-italic");
  const adgFmtUnderline = $("adg-fmt-underline");
  const adgFmtStrike = $("adg-fmt-strike");
  const adgFmtColor = $("adg-fmt-color");
  const adgFmtHighlight = $("adg-fmt-highlight");
  const adgFmtSize = $("adg-fmt-size");
  const adgFmtFamily = $("adg-fmt-family");
  const adgFmtClear = $("adg-fmt-clear");
  const adgInsertTable = $("adg-insert-table");
  const adgInsertImage = $("adg-insert-image");
  const adgInsertParagraph = $("adg-insert-paragraph");
  const adgImageFile = $("adg-image-file");
  const adgModeUpload = $("adg-mode-upload");
  const adgModePaste = $("adg-mode-paste");
  const adgUploadPanel = $("adg-upload-panel");
  const adgPastePanel = $("adg-paste-panel");
  const adgDropzone = $("adg-dropzone");
  const adgFileInput = $("adg-file-input") as HTMLInputElement | null;
  const adgBrowse = $("adg-browse");
  const adgDropInner = $("adg-drop-inner");
  const adgExtracting = $("adg-extracting");
  const adgFileCard = $("adg-file-card");
  const adgFileName = $("adg-file-name");
  const adgFileMeta = $("adg-file-meta");
  const adgFileRemove = $("adg-file-remove");
  const adgFileError = $("adg-file-error");

  // Live PDF preview elements
  const adgPreviewBtn = $("adg-preview-btn");
  const adgPdfModal = $("adg-pdf-modal");
  const adgModalClose = $("adg-modal-close");
  const adgModalZoomOut = $("adg-modal-zoom-out");
  const adgModalZoomIn = $("adg-modal-zoom-in");
  const adgModalZoomLabel = $("adg-modal-zoom-label");
  const adgModalFit = $("adg-modal-fit");
  const adgModalDownload = $("adg-modal-download");
  const adgModalGenerate = $("adg-modal-generate");
  const adgModalMeta = $("adg-modal-meta");
  const adgModalTitle = $("adg-modal-title");
  const adgModalSyncBadge = $("adg-modal-sync-badge");
  const adgPdfViewport = $("adg-pdf-viewport");
  const adgModalPages = $("adg-modal-pages");
  const adgModalLoading = $("adg-modal-loading");
  const adgModalSize = $("adg-modal-size") as HTMLSelectElement | null;
  const adgModalStyle = $("adg-modal-style") as HTMLSelectElement | null;
  const adgModalLanguage = $("adg-modal-language") as HTMLSelectElement | null;
  const adgModalOptCover = $("adg-modal-opt-cover") as HTMLInputElement | null;
  const adgModalOptToc = $("adg-modal-opt-toc") as HTMLInputElement | null;

  if (!adgInput || !adgGenerate) {
    console.warn("Smart Document Analyzer: required DOM nodes missing.");
    return;
  }

  const state = {
    rawText: "",
    docType: "general" as DocType,
    style: "professional" as string,
    options: { organize: true, headings: true, grammar: true, toc: false, lists: true, tables: true, quotes: true, cover: false },
    doc: null as GeneratedDocument | null,
    currentPage: 0,
    pageCount: 0,
    zoom: 1,
    isEditing: false,
    manualTypeOverride: false, // true once the user changes doc type by hand
    lastDetected: null as { type: DocType; confidence: number; matched: string[] } | null,
    cleanUndo: null as string | null, // pre-clean text for Undo
    lastPageSetupKey: "",
  };

  // ---- Local file import (PDF / DOCX) â€” extracted in-browser, never uploaded ----
  let inputMode: "paste" | "upload" = "paste";
  let importedFile: { name: string; size: number; kind: "pdf" | "docx"; pages?: number } | null = null;
  let importedText: string | null = null;
  let importedImages: ExtractedImage[] = [];
  let importedCaptions: Record<number, string> | undefined;
  let importing = false;

  // ---- Undo / redo (document snapshots taken before every mutation) ----
  const history = { undo: [] as any[], redo: [] as any[] };
  function cloneDocForHistory(): any {
    const doc = state.doc!;
    return {
      metadata: { ...doc.metadata },
      sections: doc.sections.map((s: any) => ({
        ...s,
        items: s.items ? s.items.slice() : undefined,
        richItems: s.richItems ? s.richItems.slice() : undefined,
        headers: s.headers ? s.headers.slice() : undefined,
        rows: s.rows ? s.rows.map((r: string[]) => r.slice()) : undefined,
      })),
    };
  }
  function pushHistory() {
    if (!state.doc) return;
    history.undo.push(cloneDocForHistory());
    if (history.undo.length > 60) history.undo.shift();
    history.redo = [];
    updateHistoryButtons();
  }
  function updateHistoryButtons() {
    if (adgUndo) (adgUndo as HTMLButtonElement).disabled = !history.undo.length;
    if (adgRedo) (adgRedo as HTMLButtonElement).disabled = !history.redo.length;
  }
  function applySnapshot(snap: any) {
    const doc = state.doc!;
    doc.metadata = snap.metadata;
    doc.sections = snap.sections;
    doc.allSections = snap.sections;
    paginateCache = null;
    render(doc, { skipStats: true });
    scheduleStatsRefresh();
    if (isLivePreviewOpen) {
      syncModalControlsFromPage();
      renderLivePreviewModal();
    }
  }
  function undo() {
    if (!state.doc) return;
    if (state.isEditing) syncEditsFromDOM();
    if (!history.undo.length) return;
    history.redo.push(cloneDocForHistory());
    applySnapshot(history.undo.pop());
    updateHistoryButtons();
    if (state.isEditing) {
      enterEditMode();
      focusEditBlock(lastFocusedSel);
    }
  }
  function redo() {
    if (!state.doc) return;
    if (state.isEditing) syncEditsFromDOM();
    if (!history.redo.length) return;
    history.undo.push(cloneDocForHistory());
    applySnapshot(history.redo.pop());
    updateHistoryButtons();
    if (state.isEditing) {
      enterEditMode();
      focusEditBlock(lastFocusedSel);
    }
  }

  // ---- Find & replace state ----
  let findQuery = "";
  let findMatches: { ref: TextRef; offset: number; len: number }[] = [];
  let findIndex = 0;

  function readOptions(): typeof state.options {
    const checked = (id: string) => {
      const el = $(id) as HTMLInputElement | null;
      return el ? el.checked : true;
    };
    return {
      organize: true,
      headings: checked("adg-opt-headings"),
      grammar: false,
      toc: checked("adg-opt-toc"),
      lists: checked("adg-opt-lists"),
      tables: checked("adg-opt-tables"),
      quotes: checked("adg-opt-quotes"),
      cover: checked("adg-opt-cover"),
    };
  }

  let statsDebounce: ReturnType<typeof setTimeout> | null = null;
  function updateStats() {
    if (!adgStats || !adgInput) return;
    if (statsDebounce) clearTimeout(statsDebounce);
    statsDebounce = setTimeout(() => {
      if (!adgStats || !adgInput) return;
      const stats = textStats(adgInput.value);
      const wordsEl = document.getElementById("adg-stat-words");
      const charsEl = document.getElementById("adg-stat-chars");
      if (wordsEl) wordsEl.textContent = stats.words.toLocaleString();
      if (charsEl) charsEl.textContent = stats.chars.toLocaleString();
    }, 200);
  }

  // ---- Automatic document-type detection (100% local heuristics) ----
  function renderDetection(d: { type: DocType; confidence: number; matched: string[] } | null) {
    if (!adgDetectWrap || !adgDetectBadge || !adgDetectLabel || !adgDetectConf) return;
    if (!d || !adgInput || !activeSourceText().trim()) {
      adgDetectWrap.classList.add("hidden");
      state.lastDetected = null;
      return;
    }
    adgDetectWrap.classList.remove("hidden");
    adgDetectWrap.classList.toggle("adg-detect-overridden", state.manualTypeOverride && state.lastDetected?.type !== state.docType);
    adgDetectLabel.textContent = d.type === "general" ? "General" : d.label;
    adgDetectConf.textContent = `${Math.round(d.confidence * 100)}%`;
    if (adgDetectSignals) {
      const signals = d.matched && d.matched.length ? d.matched.slice(0, 3).join(", ") : "";
      adgDetectSignals.textContent = signals ? `â€” ${signals}` : "";
      adgDetectSignals.classList.toggle("hidden", !signals);
    }
    if (adgDetectApply) {
      const showApply = state.manualTypeOverride && state.lastDetected && state.lastDetected.type !== state.docType;
      adgDetectApply.classList.toggle("hidden", !showApply);
    }
  }

  let detectTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleDetection() {
    if (detectTimer) clearTimeout(detectTimer);
    detectTimer = setTimeout(runDetection, 450);
  }

  function runDetection() {
    if (!adgInput) return;
    const text = activeSourceText();
    if (!text.trim()) {
      renderDetection(null);
      return;
    }
    const d = detectDocumentType(text);
    state.lastDetected = d;
    if (!state.manualTypeOverride && adgDocType && d.type !== (adgDocType.value as DocType)) {
      adgDocType.value = d.type;
      state.docType = d.type;
    }
    renderDetection(d);
  }

  function applyDetectedType() {
    if (!state.lastDetected || !adgDocType) return;
    adgDocType.value = state.lastDetected.type;
    state.docType = state.lastDetected.type;
    state.manualTypeOverride = false;
    renderDetection(state.lastDetected);
  }

  // ---- Clean Formatting (100% local, never rewrites content) ----
  function setCleanStatus(text: string, tone: "ok" | "info" | "mute" = "ok") {
    if (!adgCleanStatus) return;
    adgCleanStatus.textContent = text;
    adgCleanStatus.classList.remove("hidden");
    adgCleanStatus.style.color =
      tone === "ok" ? "var(--color-mute)" : tone === "info" ? "var(--color-link)" : "var(--color-mute)";
  }

  function updateCleanUndoButton() {
    if (!adgCleanUndo) return;
    adgCleanUndo.classList.toggle("hidden", state.cleanUndo === null);
  }

  function cleanFormatting() {
    if (!adgInput) return;
    const text = adgInput.value;
    if (!text.trim()) {
      setCleanStatus("Nothing to clean yet â€” paste some text first.", "mute");
      return;
    }
    const result = cleanTextFormatting(text);
    if (!result.changed) {
      setCleanStatus("Formatting already clean â€” no changes needed.", "mute");
      return;
    }
    state.cleanUndo = text;
    adgInput.value = result.text;
    updateStats();
    scheduleDetection();
    hideError();
    // The preview may now be stale relative to the cleaned text.
    if (adgResult) adgResult.classList.add("hidden");
    const summary = result.changes
      .filter((c) => c.count > 0)
      .map((c) => `${c.count}Ã— ${c.label.toLowerCase()}`)
      .join(", ");
    setCleanStatus(`Cleaned: ${summary}. Undo available.`, "info");
    updateCleanUndoButton();
    if (isLivePreviewOpen) scheduleLivePreviewSync();
    adgInput.focus();
  }

  function undoCleanFormatting() {
    if (!adgInput || state.cleanUndo === null) return;
    adgInput.value = state.cleanUndo;
    state.cleanUndo = null;
    updateStats();
    scheduleDetection();
    hideError();
    if (adgResult) adgResult.classList.add("hidden");
    setCleanStatus("Undid the last cleanup.", "mute");
    updateCleanUndoButton();
    if (isLivePreviewOpen) scheduleLivePreviewSync();
    adgInput.focus();
  }

  function showError(msg: string) {
    if (!adgError) return;
    adgError.textContent = msg;
    adgError.classList.remove("hidden");
    if (adgResult) adgResult.classList.add("hidden");
  }

  function hideError() {
    if (!adgError) return;
    adgError.classList.add("hidden");
    adgError.textContent = "";
  }

  function showPage(i: number) {
    if (!adgPreview) return;
    state.currentPage = Math.max(0, Math.min(i, state.pageCount - 1));
    const pages = adgPreview.querySelectorAll(".adg-page");
    pages.forEach((p, idx) => {
      (p as HTMLElement).style.display = idx === state.currentPage ? "" : "none";
    });
    if (adgPageCount) {
      adgPageCount.textContent = state.pageCount > 0 ? `Page ${state.currentPage + 1} of ${state.pageCount}` : "No pages";
    }
    if (adgPrev) (adgPrev as HTMLButtonElement).disabled = state.currentPage <= 0;
    if (adgNext) (adgNext as HTMLButtonElement).disabled = state.currentPage >= state.pageCount - 1;
  }

  function setZoom(z: number) {
    state.zoom = Math.max(0.4, Math.min(1.6, z));
    if (!adgPreview) return;
    adgPreview.querySelectorAll(".adg-page").forEach((p) => {
      (p as HTMLElement).style.transform = `scale(${state.zoom})`;
      (p as HTMLElement).style.transformOrigin = "top center";
    });
    if (adgZoomLabel) adgZoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
  }

  function render(doc: GeneratedDocument, opts: { skipStats?: boolean } = {}) {
    if (!adgPreview || !adgResult) return;
    state.doc = doc;
    const rOpts = { toc: state.options.toc, cover: state.options.cover };
    renderPagesInto(doc, adgPreview, rOpts);
    state.pageCount = adgPreview.querySelectorAll(".adg-page").length;
    state.currentPage = 0;
    adgResult.classList.remove("hidden");
    showPage(0);
    setZoom(1);
    updateDocWordCount();
    if (!opts.skipStats) {
      renderHealth(doc);
      renderDuplicates(doc);
    }
    renderOutline(doc);
    // Re-apply find highlighting to the freshly-rendered DOM.
    if (findQuery) {
      highlightFindInDOM();
      findGoto(findIndex);
    }
  }

  function updateDocWordCount() {
    if (adgDocWords && state.doc) {
      adgDocWords.textContent = `${countDocWords(state.doc).toLocaleString()} words`;
      adgDocWords.classList.remove("hidden");
    }
  }

  // ---- Document Outline (navigate + drag-and-drop reorder) ----
  let outlineDrag: { idx: number; level: number } | null = null;

  function renderOutline(doc: GeneratedDocument) {
    if (!adgOutline || !adgOutlineList || !adgOutlineCount) return;
    const headings = doc.sections.filter((s) => s.type === "heading");
    if (!headings.length) {
      adgOutline.classList.add("hidden");
      adgOutlineList.innerHTML = "";
      adgOutlineCount.textContent = "";
      return;
    }
    adgOutline.classList.remove("hidden");
    const tree = buildOutlineTree(doc.sections);
    adgOutlineList.innerHTML = renderOutlineNodes(tree, state.isEditing);
    adgOutlineCount.textContent = `${headings.length} heading${headings.length === 1 ? "" : "s"}`;
  }

  function clearOutlineDropMarks() {
    if (!adgOutlineList) return;
    adgOutlineList.querySelectorAll(".adg-outline-drop-before, .adg-outline-drop-after").forEach((el) => {
      el.classList.remove("adg-outline-drop-before", "adg-outline-drop-after");
    });
  }

  // Jump to the page containing a heading and flash-highlight it.
  function jumpToHeadingItem(sectionIdx: number) {
    if (state.isEditing || !state.doc || !adgPreview) return;
    const headIdx = state.doc.sections.slice(0, sectionIdx).filter((s) => s.type === "heading").length;
    const el = adgPreview.querySelector(`#adg-head-${headIdx}`);
    if (!el) return;
    const pageEl = el.closest(".adg-page");
    const page = pageEl ? Number(pageEl.getAttribute("data-page")) : 1;
    if (page >= 1 && page <= state.pageCount) showPage(page - 1);
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.add("adg-toc-highlight");
    setTimeout(() => el.classList.remove("adg-toc-highlight"), 1500);
  }

  function wireOutline() {
    if (!adgOutlineList || !adgOutlineToggle || !adgOutlineBody) return;

    adgOutlineToggle.addEventListener("click", () => {
      const collapsed = adgOutlineBody.classList.contains("hidden");
      adgOutlineBody.classList.toggle("hidden", !collapsed);
      adgOutlineToggle.setAttribute("aria-expanded", String(collapsed));
    });

    // Click / keyboard to navigate.
    adgOutlineList.addEventListener("click", (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>(".adg-outline-item");
      if (!item) return;
      jumpToHeadingItem(Number(item.getAttribute("data-idx")));
    });
    adgOutlineList.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const item = (e.target as HTMLElement).closest<HTMLElement>(".adg-outline-item");
      if (!item) return;
      e.preventDefault();
      jumpToHeadingItem(Number(item.getAttribute("data-idx")));
    });

    // Drag-and-drop reordering (same-level siblings only).
    adgOutlineList.addEventListener("dragstart", (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>(".adg-outline-item");
      if (!item || state.isEditing || !state.doc) return;
      outlineDrag = {
        idx: Number(item.getAttribute("data-idx")),
        level: Number(item.getAttribute("data-level")),
      };
      item.classList.add("adg-outline-dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(outlineDrag.idx));
      }
    });

    adgOutlineList.addEventListener("dragover", (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>(".adg-outline-item");
      if (!item || !outlineDrag) return;
      e.preventDefault();
      clearOutlineDropMarks();
      const rect = item.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      item.classList.add(before ? "adg-outline-drop-before" : "adg-outline-drop-after");
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    });

    adgOutlineList.addEventListener("drop", (e) => {
      e.preventDefault();
      clearOutlineDropMarks();
      const item = (e.target as HTMLElement).closest<HTMLElement>(".adg-outline-item");
      if (!item || !outlineDrag || !state.doc) return;
      const dragged = outlineDrag;
      const targetIdx = Number(item.getAttribute("data-idx"));
      if (targetIdx === dragged.idx || Number(item.getAttribute("data-level")) !== dragged.level) return;
      // Only allow drops onto a sibling (same parent, same level).
      if (!siblingHeadingIndices(state.doc.sections, dragged.idx).includes(targetIdx)) return;
      const rect = item.getBoundingClientRect();
      const place: "before" | "after" = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
      const next = moveSubtree(state.doc.sections, dragged.idx, targetIdx, place);
      pushHistory();
      state.doc.sections = next;
      state.doc.allSections = next;
      paginateCache = null;
      render(state.doc, { skipStats: true });
      scheduleStatsRefresh();
      if (state.isEditing) enterEditMode();
    });

    adgOutlineList.addEventListener("dragend", () => {
      outlineDrag = null;
      clearOutlineDropMarks();
      if (adgOutlineList) {
        adgOutlineList.querySelectorAll(".adg-outline-dragging").forEach((el) => el.classList.remove("adg-outline-dragging"));
      }
    });
  }

  // ---- Document Health (0-100, purely local, never invents problems) ----
  function renderHealth(doc: GeneratedDocument, precomputed?: { score: number; warnings: any[] }) {
    if (!adgHealth || !adgHealthScore || !adgHealthBar || !adgHealthWarnings) return;
    const result = precomputed || analyzeDocumentHealth(doc, state.rawText);
    adgHealthScore.textContent = `${result.score}/100`;
    adgHealthScore.className = `text-2xl font-extrabold tracking-tight ${
      result.score >= 80 ? "text-emerald-600" : result.score >= 50 ? "text-amber-600" : "text-red-600"
    }`;
    adgHealthBar.style.width = `${result.score}%`;
    adgHealthBar.className = `h-2 rounded-full ${
      result.score >= 80 ? "bg-emerald-500" : result.score >= 50 ? "bg-amber-500" : "bg-red-500"
    }`;
    const hasWarnings = result.warnings.some((w) => w.severity !== "info");
    adgHealthWarnings.innerHTML = "";
    if (hasWarnings) {
      result.warnings.forEach((w) => {
        if (w.severity === "info") return;
        const chip = document.createElement("span");
        chip.className = `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border ${
          w.severity === "error"
            ? "bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/40 text-red-700 dark:text-red-400"
            : "bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/40 text-amber-800 dark:text-amber-400"
        }`;
        chip.textContent = w.message;
        adgHealthWarnings.appendChild(chip);
      });
    } else {
      const ok = document.createElement("span");
      ok.className = "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/40 text-emerald-700 dark:text-emerald-400";
      ok.textContent = "No issues found â€” document looks healthy.";
      adgHealthWarnings.appendChild(ok);
    }
  }

  // ---- Duplicate-Content Review (local detection only â€” never deletes) ----
  function renderDuplicates(doc: GeneratedDocument, precomputed?: any) {
    if (!adgDuplicates || !adgDupSummary || !adgDupList) return;
    const report = precomputed || detectDuplicates(doc);
    adgDupList.innerHTML = "";
    if (!report.groups.length) {
      adgDuplicates.classList.add("hidden");
      adgDuplicates.dataset.dupState = "done";
      return;
    }
    adgDuplicates.classList.remove("hidden");
    adgDuplicates.dataset.dupState = "done";
    const parts = [`${report.groups.length} group${report.groups.length > 1 ? "s" : ""}`, `${report.totalOccurrences} paragraph${report.totalOccurrences > 1 ? "s" : ""}`];
    if (report.exactGroups) parts.push(`${report.exactGroups} exact`);
    if (report.nearGroups) parts.push(`${report.nearGroups} similar`);
    adgDupSummary.textContent = `Â· ${parts.join(" Â· ")}`;

    report.groups.forEach((g) => {
      const details = document.createElement("details");
      details.className = "adg-dup-grp group bg-canvas border border-amber-200 dark:border-amber-900/40 rounded-xl overflow-hidden";
      const summary = document.createElement("summary");
      summary.className = "flex items-center gap-2 px-3 py-2 cursor-pointer select-none list-none";
      summary.style.listStyle = "none";
      const badge = document.createElement("span");
      badge.className = `inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border ${
        g.kind === "exact"
          ? "bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/40 text-red-700 dark:text-red-400"
          : "bg-amber-100 dark:bg-amber-900/40 border-amber-300 dark:border-amber-700/40 text-amber-800 dark:text-amber-300"
      }`;
      badge.textContent = g.kind === "exact" ? "Exact" : `Similar ${Math.round(g.similarity * 100)}%`;
      const snip = document.createElement("span");
      snip.className = "flex-1 min-w-0 truncate text-xs text-ink";
      snip.textContent = `${g.totalCount ?? g.occurrences.length}Ã— Â· ${g.snippet}`;
      const chev = document.createElement("span");
      chev.className = "adg-dup-chev text-amber-600 dark:text-amber-400";
      chev.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
      summary.appendChild(badge);
      summary.appendChild(snip);
      summary.appendChild(chev);
      details.appendChild(summary);

      const body = document.createElement("div");
      body.className = "border-t border-amber-100 dark:border-amber-900/30 divide-y divide-amber-100 dark:divide-amber-900/30";
      const MAX_ROWS_PER_GROUP = 25;
      const rows = (g.occurrences || []).slice(0, MAX_ROWS_PER_GROUP);
      const more = (g.totalCount ?? g.occurrences.length) - rows.length;
      rows.forEach((occ) => {
        const row = document.createElement("div");
        row.className = "px-3 py-2.5 flex items-start gap-2.5";
        const loc = document.createElement("div");
        loc.className = "flex flex-col shrink-0 w-36 min-w-0";
        const locLabel = document.createElement("span");
        locLabel.className = "text-[10px] font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wide";
        locLabel.textContent = occ.location;
        const locCtx = document.createElement("span");
        locCtx.className = "text-[10px] text-mute truncate";
        locCtx.textContent = occ.context;
        loc.appendChild(locLabel);
        loc.appendChild(locCtx);
        const txt = document.createElement("p");
        txt.className = "flex-1 min-w-0 text-xs leading-relaxed text-ink whitespace-pre-wrap break-words";
        txt.textContent = occ.text.trim();
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "inline-flex items-center gap-1 px-2.5 h-7 rounded-full border border-amber-300 dark:border-amber-700/50 text-[10px] font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-all cursor-pointer shrink-0";
        btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg> Locate`;
        btn.addEventListener("click", () => locateDuplicate(occ.text));
        row.appendChild(loc);
        row.appendChild(txt);
        row.appendChild(btn);
        body.appendChild(row);
      });
      if (more > 0) {
        const moreEl = document.createElement("div");
        moreEl.className = "px-3 py-2.5 text-[11px] text-mute";
        moreEl.textContent = `+${more.toLocaleString()} more occurrence${more === 1 ? "" : "s"} â€” the counts above reflect the full document.`;
        body.appendChild(moreEl);
      }
      details.appendChild(body);
      adgDupList.appendChild(details);
    });
  }

  // Find the rendered block whose text starts with this occurrence and bring
  // it into view with a brief highlight so the user can review it in context.
  function locateDuplicate(text: string) {
    const target = normalizeUnitText(text).slice(0, 60);
    if (!target) return;
    const pages = adgPreview ? Array.from(adgPreview.querySelectorAll(".adg-page")) : [];
    for (let pi = 0; pi < pages.length; pi++) {
      const blocks = Array.from(pages[pi].querySelectorAll(".adg-block")) as HTMLElement[];
      for (const b of blocks) {
        const norm = normalizeUnitText(b.textContent || "");
        if (norm && norm.startsWith(target)) {
          showPage(pi);
          pages[pi].scrollIntoView({ behavior: "smooth", block: "center" });
          b.classList.add("adg-dup-flash");
          window.setTimeout(() => b.classList.remove("adg-dup-flash"), 2400);
          return;
        }
      }
    }
  }

  // ---- Background analysis (Web Worker) ----
  // The heavy local parsing (structure analysis, health scoring, duplicate
  // detection) runs off the main thread so the UI stays responsive while very
  // long documents are processed. Falls back to synchronous analysis if no
  // Worker is available or the worker fails.
  let worker: Worker | null = null;
  let workerSeq = 0;
  const pendingWorker = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();
  try {
    if (typeof Worker !== "undefined") {
      worker = new Worker(new URL("./ai-document-generator.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (e: MessageEvent) => {
        const m = e.data;
        const p = pendingWorker.get(m.id);
        if (!p) return;
        pendingWorker.delete(m.id);
        if (m.ok) p.resolve(m.payload);
        else p.reject(new Error(m.error));
      };
      worker.onerror = () => {
        pendingWorker.forEach((p) => p.reject(new Error("Analysis worker failed.")));
        pendingWorker.clear();
        worker = null;
      };
    }
  } catch {
    worker = null;
  }

  function postWorker<T>(msg: Record<string, unknown>): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!worker) {
        reject(new Error("Analysis worker unavailable."));
        return;
      }
      const id = ++workerSeq;
      pendingWorker.set(id, { resolve, reject });
      worker.postMessage({ id, ...msg });
    });
  }

  // Synchronous fallback used when no worker exists.
  function analyzeSync(text: string, docType: DocType, style: string, options: any) {
    const doc = analyzeTextLocally(text, docType, style, options);
    return { doc, health: analyzeDocumentHealth(doc, text), duplicates: detectDuplicates(doc) };
  }

  function applyAnalysis(b: { doc: GeneratedDocument; health: any }) {
    state.rawText = adgInput ? adgInput.value : "";
    state.doc = b.doc;
    render(b.doc, { skipStats: true });
    renderHealth(b.doc, b.health);
    pendingDuplicates();
  }

  // Duplicate detection is the slowest analysis step, so it runs after the
  // preview is visible. Reset the review panel to "pending" until it resolves.
  function pendingDuplicates() {
    if (!adgDuplicates || !adgDupList || !adgDupSummary) return;
    adgDupList.innerHTML = "";
    adgDupSummary.textContent = "";
    adgDuplicates.classList.add("hidden");
    adgDuplicates.dataset.dupState = "pending";
  }

  // After an inline mutation (reorder / apply action / exit edit) the structure
  // changed but the text didn't, so re-analyzing is wasteful. Recompute only the
  // stats panels, debounced, in the background.
  let statsTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleStatsRefresh() {
    if (!state.doc) return;
    if (statsTimer) clearTimeout(statsTimer);
    statsTimer = setTimeout(() => {
      if (!state.doc) return;
      const doc = state.doc;
      if (worker) {
        postWorker<{ health: any; duplicates: any }>({ type: "stats", doc, rawText: state.rawText })
          .then((b) => {
            if (state.doc === doc) {
              renderHealth(doc, b.health);
              renderDuplicates(doc, b.duplicates);
            }
          })
          .catch(() => {});
      } else {
        renderHealth(doc);
        renderDuplicates(doc);
      }
    }, 400);
  }

  // Detection toggles / style / cover only affect presentation, never the parse.
  // Re-render from the cached analysis (re-filtering sections) instead of
  // re-analyzing the whole document.
  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  function schedulePreviewRefresh() {
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(refreshPreviewFromOptions, 250);
  }

  function refreshPreviewFromOptions() {
    if (!state.doc || state.isEditing) return;
    const text = adgInput ? adgInput.value : "";
    if (!state.rawText || text !== state.rawText) return; // preview is stale; Generate handles it
    const options = readOptions();
    const key = JSON.stringify(options);
    const style = adgStyle?.value || "professional";
    const psKey = pageSetupKey();
    if (key === JSON.stringify(state.options) && state.doc.metadata.style === style && psKey === state.lastPageSetupKey) return; // nothing actually changed
    state.lastPageSetupKey = psKey;
    state.options = options;
    const doc = state.doc;
    if (doc.metadata.style !== style) {
      doc.metadata.style = style;
      state.style = style;
    }
    if (doc.allSections && Array.isArray(doc.allSections)) {
      let sections = filterSectionsByOptions(doc.allSections, options);
      if (!sections.length && doc.allSections.length) sections = doc.allSections;
      doc.sections = sections;
    }
    paginateCache = null;
    render(doc, { skipStats: true });
    scheduleStatsRefresh();
    if (isLivePreviewOpen) {
      syncModalControlsFromPage();
      renderLivePreviewModal();
    }
  }

  // ============ Live PDF Preview Feature ============
  let isLivePreviewOpen = false;
  let modalZoom = 1.0;
  let modalFitMode = true;
  let liveSyncTimer: ReturnType<typeof setTimeout> | null = null;
  let isAnalyzingForPreview = false;

  function syncModalControlsFromPage() {
    if (adgModalSize && adgSetupSize) adgModalSize.value = (adgSetupSize as HTMLSelectElement).value;
    if (adgModalStyle && adgStyle) adgModalStyle.value = (adgStyle as HTMLSelectElement).value;
    if (adgModalLanguage && adgLanguage) adgModalLanguage.value = (adgLanguage as HTMLSelectElement).value;
    const coverEl = $("adg-opt-cover") as HTMLInputElement | null;
    const tocEl = $("adg-opt-toc") as HTMLInputElement | null;
    if (adgModalOptCover && coverEl) adgModalOptCover.checked = coverEl.checked;
    if (adgModalOptToc && tocEl) adgModalOptToc.checked = tocEl.checked;
  }

  function applyModalZoom(z: number) {
    modalZoom = Math.max(0.25, Math.min(2.0, Math.round(z * 100) / 100));
    if (adgModalPages) {
      adgModalPages.style.zoom = String(modalZoom);
      adgModalPages.style.transformOrigin = "top center";
    }
    if (adgModalZoomLabel) {
      adgModalZoomLabel.textContent = `${Math.round(modalZoom * 100)}%`;
    }
  }

  function fitModalToPage() {
    if (!adgPdfViewport || !adgModalPages) return;
    modalFitMode = true;
    const firstPage = adgModalPages.querySelector<HTMLElement>(".adg-page");
    const dims = pageDimsMm();
    const pageW = firstPage && firstPage.offsetWidth > 0 ? firstPage.offsetWidth : mmToPx(dims.w);
    const pageH = firstPage && firstPage.offsetHeight > 0 ? firstPage.offsetHeight : mmToPx(dims.h);

    const pad = typeof window !== 'undefined' && window.innerWidth <= 640 ? 16 : 40;
    const availW = adgPdfViewport.clientWidth - pad;
    const availH = adgPdfViewport.clientHeight - pad;
    if (availW <= 0 || availH <= 0 || pageW <= 0 || pageH <= 0) return;

    const scale = Math.min(availW / pageW, availH / pageH);
    applyModalZoom(scale);
  }

  function renderLivePreviewModal() {
    if (!adgModalPages || !state.doc) return;
    injectPageStyles();
    applyLanguageToDoc(currentLanguage());

    if (state.doc.allSections && Array.isArray(state.doc.allSections)) {
      let sections = filterSectionsByOptions(state.doc.allSections, state.options);
      if (!sections.length && state.doc.allSections.length) sections = state.doc.allSections;
      state.doc.sections = sections;
    }
    state.doc.metadata.style = state.style;

    activeMetrics = getContentMetrics(`adg-template-${state.doc.metadata.style || "professional"}`);
    paginateCache = null;

    adgModalPages.innerHTML = "";
    renderPagesInto(state.doc, adgModalPages, { toc: state.options.toc, cover: state.options.cover });

    const pageEls = adgModalPages.querySelectorAll(".adg-page");
    const count = pageEls.length;
    const words = countDocWords(state.doc);

    if (adgModalMeta) {
      adgModalMeta.textContent = `${count} page${count === 1 ? "" : "s"} · ${words.toLocaleString()} words`;
    }
    if (adgModalTitle) {
      adgModalTitle.textContent = state.doc.metadata?.title || "Untitled Document";
    }
    if (adgModalSyncBadge) {
      adgModalSyncBadge.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>Synced';
      adgModalSyncBadge.className = "hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20";
    }

    if (modalFitMode) {
      fitModalToPage();
    } else {
      applyModalZoom(modalZoom);
    }
  }

  async function analyzeForLivePreview(text: string) {
    if (isAnalyzingForPreview) return;
    isAnalyzingForPreview = true;
    if (adgModalSyncBadge) {
      adgModalSyncBadge.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>Syncing…';
      adgModalSyncBadge.className = "hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold text-amber-700 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20";
    }
    try {
      runDetection();
      state.docType = (adgDocType?.value as DocType) || "general";
      state.style = adgStyle?.value || "professional";
      state.options = readOptions();
      if (worker) {
        const fast = await postWorker<{ doc: GeneratedDocument; health: any }>({
          type: "analyze",
          text,
          docType: state.docType,
          style: state.style,
          options: state.options,
        });
        state.rawText = text;
        state.doc = fast.doc;
        applyImportedImages(state.doc);
      } else {
        const bundle = analyzeSync(text, state.docType, state.style, state.options);
        state.rawText = text;
        state.doc = bundle.doc;
        applyImportedImages(state.doc);
      }
    } catch (err) {
      console.error("Live preview analysis error:", err);
      try {
        const bundle = analyzeSync(text, state.docType, state.style, state.options);
        state.rawText = text;
        state.doc = bundle.doc;
        applyImportedImages(state.doc);
      } catch (e2) {
        const fallbackSections = fallbackSectionsFromText(text);
        const metadata: DocMetadata = { title: guessTitleFromText(text) || "Untitled Document", subtitle: "", author: "", date: "" };
        state.rawText = text;
        state.doc = { metadata, sections: fallbackSections, style: state.style, options: state.options } as any;
        applyImportedImages(state.doc);
      }
    } finally {
      isAnalyzingForPreview = false;
      if (adgModalLoading) adgModalLoading.classList.add("hidden");
    }
    renderLivePreviewModal();
  }

  function scheduleLivePreviewSync() {
    if (!isLivePreviewOpen) return;
    if (liveSyncTimer) clearTimeout(liveSyncTimer);
    const text = activeSourceText();
    if (!text || !text.trim()) {
      if (adgModalPages) adgModalPages.innerHTML = '<div class="p-8 text-center text-xs text-mute font-medium">No text in document. Paste or type text to see preview.</div>';
      if (adgModalMeta) adgModalMeta.textContent = "0 pages · 0 words";
      return;
    }
    if (state.doc && state.rawText === text) {
      renderLivePreviewModal();
      return;
    }
    liveSyncTimer = setTimeout(() => {
      analyzeForLivePreview(text);
    }, 350);
  }

  async function openLivePreviewModal() {
    const text = activeSourceText();
    if (!text || !text.trim()) {
      showError(
        inputMode === "upload"
          ? "Please upload a PDF or Word (.docx) file first, or switch to Paste Text."
          : "Please paste some text first."
      );
      return;
    }
    if (text.length > MAX_INPUT_CHARS) {
      showError(`Text is too long. Please keep it under ${MAX_INPUT_CHARS.toLocaleString()} characters.`);
      return;
    }
    hideError();

    isLivePreviewOpen = true;
    modalFitMode = true;
    if (adgPdfModal) {
      adgPdfModal.style.display = "flex";
      adgPdfModal.classList.add("open");
      adgPdfModal.setAttribute("aria-hidden", "false");
    }
    document.body.style.overflow = "hidden";

    syncModalControlsFromPage();

    if (state.doc && state.rawText === text) {
      state.style = adgStyle?.value || "professional";
      state.options = readOptions();
      renderLivePreviewModal();
      fitModalToPage();
      return;
    }

    if (adgModalLoading) adgModalLoading.classList.remove("hidden");
    if (adgModalPages) adgModalPages.innerHTML = "";
    await analyzeForLivePreview(text);
    fitModalToPage();
  }

  function closeLivePreviewModal() {
    if (!isLivePreviewOpen) return;
    isLivePreviewOpen = false;
    if (adgPdfModal) {
      adgPdfModal.classList.remove("open");
      adgPdfModal.setAttribute("aria-hidden", "true");
      adgPdfModal.style.display = "none";
    }
    document.body.style.overflow = "";
    adgPreviewBtn?.focus();
  }

  // ---- Local file import: mode tabs, dropzone, extraction, file card ----

  /** Text the pipeline should use: imported file text in upload mode, else the textarea. */
  function activeSourceText(): string {
    if (inputMode === "upload" && importedText !== null) return importedText;
    return adgInput ? adgInput.value : "";
  }

  function setInputMode(mode: "paste" | "upload") {
    inputMode = mode;
    const upload = mode === "upload";
    adgModeUpload?.setAttribute("aria-selected", String(upload));
    adgModePaste?.setAttribute("aria-selected", String(!upload));
    adgUploadPanel?.classList.toggle("hidden", !upload);
    adgPastePanel?.classList.toggle("hidden", upload);
  }

  function showFileError(msg: string) {
    if (!adgFileError) return;
    adgFileError.textContent = msg;
    adgFileError.classList.remove("hidden");
  }

  function hideFileError() {
    adgFileError?.classList.add("hidden");
  }

  function setExtracting(on: boolean) {
    if (!adgExtracting || !adgDropzone) return;
    adgExtracting.classList.toggle("hidden", !on);
    adgExtracting.classList.toggle("flex", on);
    adgDropzone.setAttribute("aria-busy", String(on));
  }

  function renderImportedFile() {
    if (!adgFileCard || !adgDropInner || !adgFileName || !adgFileMeta) return;
    if (!importedFile || !importedText) {
      adgFileCard.classList.add("hidden");
      adgDropInner.classList.remove("hidden");
      return;
    }
    adgFileName.textContent = importedFile.name;
    const words = (importedText.trim().match(/\S+/g) || []).length;
    const parts = [
      importedFile.kind === "pdf" ? "PDF document" : "Word document (.docx)",
      formatBytes(importedFile.size),
      importedFile.pages ? `${importedFile.pages} page${importedFile.pages === 1 ? "" : "s"}` : null,
      `${words.toLocaleString()} words`,
      `${importedText.length.toLocaleString()} characters`,
      importedImages.length ? `${importedImages.length} image${importedImages.length === 1 ? "" : "s"} found` : null,
    ].filter(Boolean) as string[];
    adgFileMeta.textContent = parts.join(" Â· ");
    adgFileCard.classList.remove("hidden");
    adgDropInner.classList.add("hidden");
  }

  function clearImportedFile() {
    importedFile = null;
    importedText = null;
    importedImages = [];
    importedCaptions = undefined;
    hideFileError();
    hideFileWarnings();
    renderImportedFile();
    if (adgFileInput) adgFileInput.value = "";
    if (isLivePreviewOpen) scheduleLivePreviewSync();
  }

  function renderImportWarnings(list: string[]) {
    const el = document.getElementById("adg-file-warn");
    if (!el) return;
    if (!list || !list.length) {
      el.classList.add("hidden");
      el.textContent = "";
      return;
    }
    el.textContent = list.join(" ");
    el.classList.remove("hidden");
  }

  function hideFileWarnings() {
    renderImportWarnings([]);
  }

  /** Swap @@ADGIMG:k@@ markers in the analyzed doc for real image sections. */
  function applyImportedImages(docToFix: GeneratedDocument) {
    if (!importedImages.length) return;
    try {
      expandImageMarkers(docToFix, importedImages, importedCaptions);
    } catch (e) {
      console.error("Image marker expansion failed:", e);
    }
  }

  async function handleImportedFile(file: File) {
    if (!adgDropzone || importing) return;
    hideFileError();
    importing = true;
    setExtracting(true);
    try {
      const result = await extractTextFromFile(file);
      if (result.ok) {
        importedText = result.text;
        importedImages = result.images || [];
        importedCaptions = result.captions;
        importedFile = { name: file.name, size: file.size, kind: result.kind, pages: result.pages };
        renderImportedFile();
        renderImportWarnings(result.warnings || []);
        scheduleDetection();
        if (isLivePreviewOpen) scheduleLivePreviewSync();
        if (result.truncated) {
          showFileError(`This document is very long â€” only the first ${MAX_INPUT_CHARS.toLocaleString()} characters were kept.`);
        }
      } else {
        clearImportedFile();
        showFileError(result.message);
      }
    } catch (e) {
      console.error("Local file import failed:", e);
      clearImportedFile();
      showFileError(`Could not read "${file.name}". The file may be corrupted or in an unsupported format.`);
    } finally {
      importing = false;
      setExtracting(false);
    }
  }

  function generateDocument() {
    if (!adgInput) return;
    const text = activeSourceText();
    if (!text || !text.trim()) {
      showError(
        inputMode === "upload"
          ? "Please upload a PDF or Word (.docx) file first, or switch to Paste Text."
          : "Please paste some text first."
      );
      return;
    }
    if (text.length > MAX_INPUT_CHARS) {
      showError(`Text is too long. Please keep it under ${MAX_INPUT_CHARS.toLocaleString()} characters.`);
      return;
    }

    hideError();
    if (adgLoading) adgLoading.classList.remove("hidden");
    if (adgLoadingMsg) adgLoadingMsg.textContent = "Analyzing your document locallyâ€¦";
    if (adgResult) adgResult.classList.add("hidden");
    injectPageStyles();

    // Save the generated doc (with page setup + style + options) and hand it to
    // the dedicated workspace page, which renders Outline â†’ Document â†’
    // Edit/Preview/Download. The generator stays focused on Paste â†’ Options â†’
    // Generate; the result section is no longer rendered underneath the form.
    function goToWorkspace() {
      saveDocToWorkspace();
      if (adgLoading) adgLoading.classList.add("hidden");
      window.location.href = "/smart-document-studio/workspace/";
    }

    const run = async () => {
      try {
        runDetection();
        state.docType = (adgDocType?.value as DocType) || "general";
        state.style = adgStyle?.value || "professional";
        state.options = readOptions();
        if (worker) {
          // Fast path: structure + health come back first so we can hand the doc
          // to the workspace immediately; duplicate detection is skipped (the
          // workspace shows the document, not the review panel).
          const fast = await postWorker<{ doc: GeneratedDocument; health: any }>({
            type: "analyze",
            text,
            docType: state.docType,
            style: state.style,
            options: state.options,
          });
          state.rawText = text;
          state.doc = fast.doc;
          applyImportedImages(state.doc);
          goToWorkspace();
        } else {
          const bundle = analyzeSync(text, state.docType, state.style, state.options);
          state.rawText = text;
          state.doc = bundle.doc;
          applyImportedImages(state.doc);
          goToWorkspace();
        }
      } catch (e) {
        console.error("Document generation error:", e);
        if (worker) {
          // Worker path failed â€” retry synchronously so the page still works.
          try {
            worker = null;
            const bundle = analyzeSync(text, state.docType, state.style, state.options);
            state.rawText = text;
            state.doc = bundle.doc;
            applyImportedImages(state.doc);
            goToWorkspace();
          } catch (e2) {
            console.error("Fallback also failed:", e2);
            showError('Could not generate document. Please try again with different text.');
            if (adgLoading) adgLoading.classList.add("hidden");
          }
        } else {
          try {
            const fallbackSections = fallbackSectionsFromText(text);
            const metadata: DocMetadata = { title: guessTitleFromText(text) || 'Untitled Document', subtitle: '', author: '', date: '' };
            const doc: GeneratedDocument = { metadata, sections: fallbackSections, style: state.style, options: state.options } as any;
            state.rawText = text;
            state.doc = doc;
            applyImportedImages(state.doc);
            goToWorkspace();
          } catch (e2) {
            console.error("Fallback also failed:", e2);
            showError('Could not generate document. Please try again with different text.');
            if (adgLoading) adgLoading.classList.add("hidden");
          }
        }
      } finally {
        if (adgLoadingMsg) adgLoadingMsg.textContent = "Analyzing your document locallyâ€¦";
      }
    };

    // Defer to let the loading state paint before analysis starts; wait for
    // fonts to settle so page measurement is accurate and stable.
    setTimeout(() => {
      const fontsReady = document.fonts && typeof document.fonts.ready?.then === "function"
        ? document.fonts.ready.then(() => true).catch(() => true)
        : Promise.resolve(true);
      fontsReady.then(run);
    }, 30);
  }

  // ---- Edit mode ----
  // ---- WYSIWYG editor view ------------------------------------------------
  // Edit mode renders the document as a clean, pageless paper sheet that reuses
  // the exact same block CSS as the printed PDF (so what you edit looks like
  // what you get). Every text element is contenteditable directly; there is no
  // per-block chrome, labels, or dialogs. Structure is preserved because each
  // block carries data-sel / data-kind and sync reads them back into sections.
  function enterEditMode() {
    if (!adgPreview || !state.doc) return;
    const wasEditing = state.isEditing;
    state.isEditing = true;
    // Snapshot the pre-edit state once per edit session (not on re-entry after
    // an insert/action, which already pushed its own snapshot).
    if (!wasEditing) pushHistory();
    if (adgEditBtn) {
      adgEditBtn.textContent = "Done";
      adgEditBtn.classList.add("adg-edit-active");
    }
    if (adgEditHint) adgEditHint.classList.remove("hidden");
    if (adgFmtBar) adgFmtBar.classList.remove("hidden");
    if (adgFindToggle) (adgFindToggle as HTMLButtonElement).disabled = true;
    if (adgFindPanel) adgFindPanel.classList.add("hidden");
    hideContextBar();
    activeMetrics = getContentMetrics(`adg-template-${state.doc.metadata.style || "professional"}`);
    document.execCommand("styleWithCSS", false, "true");
    adgPreview.innerHTML = buildEditorHTML(state.doc);
    adgPreview.classList.add("adg-editing");
    renderOutline(state.doc);
  }

  function exitEditMode() {
    if (!adgPreview || !state.doc) return;
    state.isEditing = false;
    if (adgEditBtn) {
      adgEditBtn.textContent = "Edit";
      adgEditBtn.classList.remove("adg-edit-active");
    }
    if (adgEditHint) adgEditHint.classList.add("hidden");
    if (adgFmtBar) adgFmtBar.classList.add("hidden");
    hideContextBar();
    if (adgFindToggle) (adgFindToggle as HTMLButtonElement).disabled = false;
    adgPreview.classList.remove("adg-editing");
    paginateCache = null;
    render(state.doc, { skipStats: true });
    scheduleStatsRefresh();
  }

  function syncEditsFromDOM() {
    if (!state.doc || !adgPreview) return;
    const blocks = Array.from(adgPreview.querySelectorAll<HTMLElement>("[data-sel]"));
    for (const block of blocks) {
      const sel = block.getAttribute("data-sel");
      if (sel === "-1") {
        const title = block.querySelector<HTMLElement>('[contenteditable][data-path="title"]');
        const sub = block.querySelector<HTMLElement>('[contenteditable][data-path="subtitle"]');
        if (title) state.doc.metadata.title = title.innerText.trim();
        if (sub) state.doc.metadata.subtitle = sub.innerText.trim();
        continue;
      }
      const idx = Number(sel);
      const section = state.doc.sections[idx];
      if (!section) continue;
      const kind = section.type;
      if (kind === "heading" || kind === "paragraph" || kind === "quote") {
        const html = block.innerHTML.trim();
        if (hasInlineFormatting(html)) {
          section.rich = html;
          section.content = stripRich(html);
        } else {
          section.content = block.innerText.trim();
          delete (section as any).rich;
        }
      } else if (kind === "semantic_label") {
        section.label = block.innerText.trim();
      } else if (kind === "code_block" || kind === "diagram") {
        section.content = (block.innerText || "").replace(/^\n+|\n+$/g, "");
      } else if (kind === "bullet_list" || kind === "numbered_list") {
        const items = Array.from(block.querySelectorAll<HTMLElement>("li")).map((li) => li.innerHTML.trim());
        const texts = Array.from(block.querySelectorAll<HTMLElement>("li")).map((li) => li.innerText.trim());
        if (items.some(hasInlineFormatting)) {
          section.richItems = items.filter((x) => x);
          section.items = items.map(stripRich).filter(Boolean);
        } else {
          section.items = texts.filter(Boolean);
          delete (section as any).richItems;
        }
      } else if (kind === "table") {
        const headers = Array.from(block.querySelectorAll<HTMLElement>("thead th")).map((c) => c.innerText.trim());
        const rows = Array.from(block.querySelectorAll<HTMLElement>("tbody tr")).map((tr) =>
          Array.from(tr.querySelectorAll<HTMLElement>("td")).map((c) => c.innerText.trim())
        );
        section.headers = headers;
        section.rows = rows;
      }
    }
  }

  // Split an editable list block into its per-item HTML, handling both <br>
  // separators and the <div> wrappers contenteditable uses for Enter.
  function splitEditLines(inner: HTMLElement): string[] {
    const norm = inner.innerHTML.replace(/<div\b[^>]*>/gi, "").replace(/<\/div>/gi, "<br>");
    return norm.split(/<br\s*\/?>/i).map((s) => s.trim()).filter(Boolean);
  }

  // Strip inline markup from rich HTML to recover plain text (kept in sync with
  // section.items so text-based features like find & replace still work).
  function stripRich(html: string): string {
    const div = document.createElement("div");
    div.innerHTML = html;
    return (div.textContent || "").replace(/\s+/g, " ").trim();
  }

  function handleApplyAction(sel: string, action: string) {
    if (!state.doc) return;
    const idx = Number(sel);
    const section = state.doc.sections[idx];
    if (!section) return;
    pushHistory();
    const updated = applyLocalAction(section, action);
    state.doc.sections[idx] = updated;
    state.doc.allSections = state.doc.sections;
    paginateCache = null;
    render(state.doc, { skipStats: true });
    scheduleStatsRefresh();
    if (state.isEditing) {
      enterEditMode();
      focusEditBlock(idx);
    }
  }

  function placeCursorAtEnd(el: HTMLElement) {
    try {
      const r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
      const s = window.getSelection();
      if (s) {
        s.removeAllRanges();
        s.addRange(r);
      }
    } catch {
      // ignore â€” some elements don't support range placement
    }
  }
  function focusEditBlock(sel: number) {
    if (!adgPreview) return;
    const block = adgPreview.querySelector<HTMLElement>(`[data-sel="${sel}"]`);
    if (!block) return;
    if (sel === -1) {
      const t = block.querySelector<HTMLElement>('[contenteditable][data-path="title"]');
      if (t) {
        t.focus();
        placeCursorAtEnd(t);
      }
      return;
    }
    const editable = block.hasAttribute("contenteditable") ? block : block.querySelector<HTMLElement>("[contenteditable]");
    if (editable) {
      editable.focus();
      placeCursorAtEnd(editable);
    }
  }
  function moveSection(sel: string, dir: number) {
    if (!state.doc) return;
    const idx = Number(sel);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= state.doc.sections.length) return;
    syncEditsFromDOM();
    pushHistory();
    const [item] = state.doc.sections.splice(idx, 1);
    state.doc.sections.splice(target, 0, item);
    state.doc.allSections = state.doc.sections;
    paginateCache = null;
    render(state.doc, { skipStats: true });
    scheduleStatsRefresh();
    if (state.isEditing) {
      enterEditMode();
      focusEditBlock(target);
    }
  }
  function insertParagraphBelow(sel: string) {
    if (!state.doc) return;
    const idx = Number(sel);
    const at = idx >= 0 && idx < state.doc.sections.length ? idx + 1 : state.doc.sections.length;
    insertSection(at, { type: "paragraph", content: "" });
    focusEditBlock(at);
  }
  function deleteSection(sel: string) {
    if (!state.doc) return;
    const idx = Number(sel);
    if (idx < 0 || idx >= state.doc.sections.length) return;
    if (state.doc.sections.length <= 1) return; // keep at least one block in the doc
    syncEditsFromDOM();
    pushHistory();
    state.doc.sections.splice(idx, 1);
    state.doc.allSections = state.doc.sections;
    paginateCache = null;
    render(state.doc, { skipStats: true });
    scheduleStatsRefresh();
    if (state.isEditing) {
      enterEditMode();
      focusEditBlock(Math.min(idx, state.doc.sections.length - 1));
    }
  }

  // Store block HTML the same way syncEditsFromDOM does: rich â†’ section.rich,
  // plain â†’ section.content (text kept for find & replace / health / word count).
  function setSectionHTML(section: any, html: string) {
    if (hasInlineFormatting(html)) {
      section.rich = html;
      section.content = stripRich(html);
    } else {
      section.content = stripRich(html);
      delete section.rich;
    }
  }

  // Convert a block's type (Paragraph / Heading 1-3 / Bullet list / Numbered
  // list / Quote / Label). Content is preserved as plain text; heading numbers
  // are stripped so converted headings read cleanly.
  function convertSection(sel: string, target: string) {
    if (!state.doc) return;
    const idx = Number(sel);
    const section = state.doc.sections[idx];
    if (!section) return;
    pushHistory();
    const text = plainSectionText(section);
    let converted: any;
    if (target === "paragraph") converted = { type: "paragraph", content: text };
    else if (target.startsWith("heading")) converted = { type: "heading", content: stripHeadingNumber(text), level: Number(target.replace("heading", "")) || 1 };
    else if (target === "bullet_list") converted = { type: "bullet_list", items: sentenceItems(text) };
    else if (target === "numbered_list") converted = { type: "numbered_list", items: sentenceItems(text) };
    else if (target === "quote") converted = { type: "quote", content: text };
    else if (target === "code_block") converted = { type: "code_block", content: text };
    else if (target === "semantic_label") converted = { type: "semantic_label", label: stripHeadingNumber(text).replace(/:$/, "") };
    else return;
    state.doc.sections[idx] = converted;
    state.doc.allSections = state.doc.sections;
    paginateCache = null;
    render(state.doc, { skipStats: true });
    scheduleStatsRefresh();
    if (state.isEditing) {
      enterEditMode();
      focusEditBlock(idx);
    }
  }

  // Table structural editing (add/remove row or column) â€” cell text is synced
  // from the DOM first so typed edits are never lost.
  function tableOp(sel: string, op: string) {
    if (!state.doc) return;
    const idx = Number(sel);
    const section = state.doc.sections[idx];
    if (!section || section.type !== "table") return;
    syncEditsFromDOM();
    pushHistory();
    const headers = Array.isArray(section.headers) ? section.headers.slice() : [];
    const rows = Array.isArray(section.rows) ? section.rows.map((r: string[]) => r.slice()) : [];
    const colCount = headers.length || (rows[0] ? rows[0].length : 2) || 2;
    if (op === "add-row") {
      rows.push(Array<string>(colCount).fill(""));
    } else if (op === "add-col") {
      if (headers.length) headers.push("");
      rows.forEach((r) => r.push(""));
    } else if (op === "del-row") {
      if (rows.length > 1) rows.pop();
    } else if (op === "del-col") {
      if (colCount > 1) {
        if (headers.length) headers.pop();
        rows.forEach((r) => r.pop());
      }
    } else {
      return;
    }
    section.headers = headers;
    section.rows = rows;
    paginateCache = null;
    render(state.doc, { skipStats: true });
    scheduleStatsRefresh();
    if (state.isEditing) {
      enterEditMode();
      focusEditBlock(idx);
    }
  }

  // Enter inside a paragraph/heading/quote splits the block at the caret into
  // two blocks. At the very end it inserts a fresh empty paragraph below, like
  // a word processor. Rich formatting in the remainder is preserved.
  function splitSectionAtCaret(inner: HTMLElement, idx: number) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !state.doc) return;
    const range = sel.getRangeAt(0);
    if (!range.intersectsNode(inner)) return;
    const section = state.doc.sections[idx];
    if (!section) return;
    syncEditsFromDOM();
    pushHistory();
    const endRange = document.createRange();
    endRange.selectNodeContents(inner);
    endRange.collapse(false);
    const atEnd = range.collapsed && range.compareBoundaryPoints(Range.END_TO_END, endRange) === 0;
    let after = "";
    if (!atEnd) {
      // extractContents() on a COLLAPSED range returns an empty fragment, so
      // stretch the range to the end of the block before extracting the tail.
      range.setEnd(endRange.endContainer, endRange.endOffset);
      const div = document.createElement("div");
      div.appendChild(range.extractContents());
      after = div.innerHTML;
    }
    const before = inner.innerHTML;
    setSectionHTML(section, before);
    const newType = atEnd ? "paragraph" : section.type;
    const newSection: any = newType === "heading"
      ? { type: "heading", content: stripHeadingNumber(stripRich(after)), level: section.level || 1 }
      : newType === "quote"
        ? { type: "quote", content: stripRich(after) }
        : { type: "paragraph", content: stripRich(after) };
    if (after && hasInlineFormatting(after)) newSection.rich = after;
    state.doc.sections.splice(idx + 1, 0, newSection);
    state.doc.allSections = state.doc.sections;
    paginateCache = null;
    render(state.doc, { skipStats: true });
    scheduleStatsRefresh();
    if (state.isEditing) {
      enterEditMode();
      focusEditBlock(idx + 1);
    }
  }

  // Backspace at the very start of an empty block deletes it (the previous
  // block absorbs the cursor) â€” a lightweight merge behaviour.
  function mergeOrDeleteEmptyBlock(inner: HTMLElement, idx: number): boolean {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !state.doc) return false;
    const range = sel.getRangeAt(0);
    if (!range.collapsed) return false;
    if (inner.textContent.trim() !== "") return false;
    const startRange = document.createRange();
    startRange.selectNodeContents(inner);
    startRange.collapse(true);
    if (range.compareBoundaryPoints(Range.START_TO_START, startRange) !== 0) return false;
    if (state.doc.sections.length <= 1) return false;
    deleteSection(String(idx));
    return true;
  }

  function focusSubtitle() {
    if (!adgPreview) return;
    const inner = adgPreview.querySelector<HTMLElement>('[contenteditable][data-path="subtitle"]');
    if (inner) {
      inner.focus();
      placeCursorAtEnd(inner);
    }
  }
  function clearSubtitle() {
    if (!state.doc) return;
    pushHistory();
    state.doc.metadata.subtitle = "";
    paginateCache = null;
    render(state.doc, { skipStats: true });
    scheduleStatsRefresh();
    if (state.isEditing) enterEditMode();
  }
  function addSubtitle() {
    if (!state.doc) return;
    pushHistory();
    // A single space keeps the block truthy so the editable subtitle renders;
    // syncEditsFromDOM trims it back to "" if the user types nothing.
    state.doc.metadata.subtitle = " ";
    paginateCache = null;
    render(state.doc, { skipStats: true });
    scheduleStatsRefresh();
    if (state.isEditing) {
      enterEditMode();
      focusSubtitle();
    }
  }

  // ---- Find & replace ----
  function updateFindCount() {
    if (!adgFindCount) return;
    adgFindCount.textContent = findQuery
      ? findMatches.length
        ? `${findIndex + 1} / ${findMatches.length}`
        : "0 / 0"
      : "";
  }
  function clearFindHighlights() {
    if (!adgPreview) return;
    adgPreview.querySelectorAll<HTMLElement>(".adg-find-hit").forEach((mark) => {
      const parent = mark.parentNode;
      if (parent) {
        parent.replaceChild(document.createTextNode(mark.textContent || ""), mark);
        parent.normalize();
      }
    });
  }
  function highlightFindInDOM() {
    if (!adgPreview || !findQuery) return;
    const walker = document.createTreeWalker(adgPreview, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode as Text);
    const q = findQuery.toLowerCase();
    for (const node of textNodes) {
      const lower = node.data.toLowerCase();
      let from = 0;
      let occurrences = 0;
      let fragment = document.createDocumentFragment();
      let lastEnd = 0;
      while (true) {
        const i = lower.indexOf(q, from);
        if (i === -1) break;
        if (i > lastEnd) fragment.appendChild(document.createTextNode(node.data.slice(lastEnd, i)));
        const mark = document.createElement("mark");
        mark.className = "adg-find-hit";
        mark.textContent = node.data.slice(i, i + findQuery.length);
        fragment.appendChild(mark);
        lastEnd = i + findQuery.length;
        from = lastEnd;
        occurrences++;
        if (occurrences > 500) break;
      }
      if (lastEnd > 0) {
        if (lastEnd < node.data.length) fragment.appendChild(document.createTextNode(node.data.slice(lastEnd)));
        node.parentNode?.replaceChild(fragment, node);
      }
    }
  }
  function runFind() {
    findQuery = adgFindInput ? adgFindInput.value : "";
    findMatches = [];
    findIndex = 0;
    if (!state.doc || !findQuery || state.isEditing) {
      clearFindHighlights();
      updateFindCount();
      return;
    }
    state.doc.sections.forEach((s) => {
      collectTextRefs(s).forEach((ref) => {
        const text = ref.get();
        let from = 0;
        while (from <= text.length - findQuery.length) {
          const idx = text.toLowerCase().indexOf(findQuery.toLowerCase(), from);
          if (idx === -1) break;
          findMatches.push({ ref, offset: idx, len: findQuery.length });
          from = idx + findQuery.length;
        }
      });
    });
    clearFindHighlights();
    highlightFindInDOM();
    updateFindCount();
    findGoto(0);
  }
  function findGoto(i: number) {
    if (!findMatches.length) {
      clearFindHighlights();
      updateFindCount();
      return;
    }
    findIndex = ((i % findMatches.length) + findMatches.length) % findMatches.length;
    const marks = Array.from(adgPreview?.querySelectorAll<HTMLElement>(".adg-find-hit") || []);
    marks.forEach((m) => m.classList.remove("adg-find-current"));
    const current = marks[Math.min(findIndex, Math.max(0, marks.length - 1))];
    if (current) {
      current.classList.add("adg-find-current");
      current.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    updateFindCount();
  }
  function replaceOne() {
    if (!state.doc || state.isEditing || !findMatches.length || !adgReplaceInput) return;
    const m = findMatches[findIndex];
    const text = m.ref.get();
    pushHistory();
    m.ref.set(text.slice(0, m.offset) + adgReplaceInput.value + text.slice(m.offset + m.len));
    paginateCache = null;
    render(state.doc, { skipStats: true });
    scheduleStatsRefresh();
    runFind();
    findGoto(findIndex);
  }
  function replaceAll() {
    if (!state.doc || state.isEditing || !findQuery) return;
    const rep = adgReplaceInput ? adgReplaceInput.value : "";
    let changed = 0;
    const re = new RegExp(escapeRegExp(findQuery), "gi");
    pushHistory();
    state.doc.sections.forEach((s) => {
      collectTextRefs(s).forEach((ref) => {
        const text = ref.get();
        if (!re.test(text)) return;
        const out = text.split(re).join(rep);
        if (out !== text) {
          ref.set(out);
          changed++;
        }
      });
    });
    if (changed) {
      paginateCache = null;
      render(state.doc, { skipStats: true });
      scheduleStatsRefresh();
    } else {
      // Nothing changed â€” drop the useless snapshot.
      history.undo.pop();
      updateHistoryButtons();
    }
    runFind();
  }

  // ---- Formatting toolbar (edit mode) ----
  let lastFocusedEdit: HTMLElement | null = null;
  let lastFocusedSel = 0; // data-sel of the last focused block (survives re-renders)
  let savedRange: Range | null = null;
  function saveSelection() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && !sel.isCollapsed) savedRange = sel.getRangeAt(0).cloneRange();
  }
  function activeEditableInner(): HTMLElement | null {
    const sel = window.getSelection();
    if (sel && sel.rangeCount) {
      const node = sel.anchorNode;
      const el = node && node.nodeType === 1 ? (node as HTMLElement) : node?.parentElement;
      const inner = el?.closest?.("[contenteditable]");
      if (inner && adgPreview?.contains(inner)) return inner as HTMLElement;
    }
    return lastFocusedEdit;
  }
  function editableRange(inner: HTMLElement): Range {
    const sel = window.getSelection();
    let range: Range | null = null;
    if (sel && sel.rangeCount) {
      const r = sel.getRangeAt(0);
      if (!r.collapsed && r.intersectsNode(inner)) range = r.cloneRange();
    }
    if (!range && savedRange && savedRange.intersectsNode(inner)) range = savedRange.cloneRange();
    if (!range) {
      range = document.createRange();
      range.selectNodeContents(inner);
    }
    return range;
  }
  function fmtExec(cmd: string) {
    const inner = activeEditableInner();
    if (!inner) return;
    inner.focus();
    const sel = window.getSelection();
    if (sel && savedRange && (!sel.rangeCount || sel.isCollapsed)) {
      sel.removeAllRanges();
      sel.addRange(savedRange);
    }
    document.execCommand(cmd, false, null);
  }
  function applyInline(style: string, value: string) {
    const inner = activeEditableInner();
    if (!inner) return;
    inner.focus();
    const range = editableRange(inner);
    const span = document.createElement("span");
    span.style.setProperty(style, value);
    try {
      range.surroundContents(span);
    } catch {
      const frag = range.extractContents();
      span.appendChild(frag);
      range.insertNode(span);
    }
  }
  function clearInlineFormatting() {
    const inner = activeEditableInner();
    if (!inner) return;
    inner.focus();
    const range = editableRange(inner);
    const text = range.extractContents().textContent || "";
    range.deleteContents();
    range.insertNode(document.createTextNode(text));
  }

  // ---- Inserting tables / images (edit mode) ----
  function insertIndexFor(): number {
    const inner = activeEditableInner();
    if (inner) {
      const block = inner.closest<HTMLElement>("[data-sel]");
      const sel = block?.getAttribute("data-sel");
      if (sel && sel !== "-1") return Number(sel) + 1;
      if (sel === "-1") return 0;
    }
    return state.doc!.sections.length;
  }
  function insertSection(at: number, section: DocSection) {
    if (!state.doc) return;
    pushHistory();
    state.doc.sections.splice(at, 0, section);
    state.doc.allSections = state.doc.sections;
    paginateCache = null;
    render(state.doc, { skipStats: true });
    scheduleStatsRefresh();
    if (state.isEditing) {
      enterEditMode();
      focusEditBlock(at);
    }
  }
  function readAndDownscale(file: File): Promise<string> {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result as string;
        const img = new Image();
        img.onload = () => {
          const MAX = 1200;
          const scale = Math.min(1, MAX / Math.max(img.width, img.height));
          const w = Math.round(img.width * scale);
          const h = Math.round(img.height * scale);
          if (w >= img.width && h >= img.height) {
            resolve(dataUrl);
            return;
          }
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve(dataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", 0.85));
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
      };
      reader.onerror = () => resolve("");
      reader.readAsDataURL(file);
    });
  }

  // ---- Event wiring ----
  wireOutline();

  // ---- Draft autosave (localStorage, size-guarded) ----
  const DRAFT_KEY = "adg-draft-v1";
  let draftTimer: ReturnType<typeof setTimeout> | null = null;
  function saveDraft() {
    if (!adgInput) return;
    const text = adgInput.value;
    if (!text.trim()) {
      try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
      // Nothing typed: fall back to whatever document is already stored.
      const stored = readStoredDocMeta();
      if (stored) setSaveState("saved", stored.updatedAt);
      else setSaveState("none");
      return;
    }
    if (text.length > 250000) return; // too large to persist safely
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        text,
        docType: adgDocType?.value || "general",
        style: adgStyle?.value || "professional",
        updatedAt: Date.now(),
      }));
      setSaveState("draft", Date.now());
    } catch { /* quota exceeded â€” ignore */ }
  }
  type StoredDraft = { text?: string; docType?: string; style?: string; updatedAt?: number };
  function readDraft(): StoredDraft | null {
    try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); } catch { return null; }
  }
  /** "from 4 min ago" â€” the restored draft's age, in the notification. */
  function draftAgeLabel(d: StoredDraft): string {
    const ts = Number(d.updatedAt) || 0;
    const words = textStats(typeof d.text === "string" ? d.text : "").words;
    const size = `${words.toLocaleString()} ${words === 1 ? "word" : "words"}`;
    if (!ts) return `from your last session Â· ${size}`;
    const secs = Math.max(0, Math.round((Date.now() - ts) / 1000));
    let ago: string;
    if (secs < 90) ago = "moments ago";
    else if (secs < 5400) ago = `${Math.round(secs / 60)} min ago`;
    else if (secs < 172800) ago = `${Math.round(secs / 3600)} h ago`;
    else {
      const when = new Date(ts);
      ago = when.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    }
    return `saved ${ago} Â· ${size}`;
  }
  function hideDraftNote() {
    adgDraftNote?.classList.add("hidden");
  }
  function restoreDraft() {
    if (!adgInput || adgInput.value.trim()) return;
    const d = readDraft();
    if (!d || typeof d.text !== "string") return;
    adgInput.value = d.text;
    if (adgDocType && d.docType) adgDocType.value = d.docType;
    if (adgStyle && d.style) {
      adgStyle.value = d.style;
      state.style = d.style;
      updatePresetCards(d.style);
    }
    if (adgDraftMeta) adgDraftMeta.textContent = draftAgeLabel(d);
    if (adgDraftNote) adgDraftNote.classList.remove("hidden");
    updateStats();
  }
  // "Continue" â€” keep the restored text, just close the notification.
  adgDraftKeep?.addEventListener("click", () => {
    hideDraftNote();
    adgInput?.focus();
  });
  // "Discard" â€” drop the stored draft entirely and start from an empty editor.
  adgDraftDiscard?.addEventListener("click", () => {
    if (draftTimer) clearTimeout(draftTimer);
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
    if (adgInput) adgInput.value = "";
    state.cleanUndo = null;
    updateCleanUndoButton();
    hideDraftNote();
    updateStats();
    renderDetection(null);
    hideError();
    const stored = readStoredDocMeta();
    if (stored) setSaveState("saved", stored.updatedAt);
    else setSaveState("none");
    adgInput?.focus();
  });

  adgInput.addEventListener("input", () => {
    // Manual edits invalidate the clean-formatting undo snapshot.
    if (state.cleanUndo !== null) {
      state.cleanUndo = null;
      updateCleanUndoButton();
    }
    updateStats();
    scheduleDetection();
    setSaveState("saving");
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 600);
    if (isLivePreviewOpen) scheduleLivePreviewSync();
  });
  adgClean?.addEventListener("click", cleanFormatting);
  adgCleanUndo?.addEventListener("click", undoCleanFormatting);
  adgClear?.addEventListener("click", () => {
    adgInput.value = "";
    updateStats();
    hideError();
    renderDetection(null);
    if (adgDocType && !state.manualTypeOverride) adgDocType.value = "general";
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
    const stored = readStoredDocMeta();
    if (stored) setSaveState("saved", stored.updatedAt);
    else setSaveState("none");
    if (isLivePreviewOpen) scheduleLivePreviewSync();
    adgInput.focus();
  });
  // ---- Local file import wiring ----
  setInputMode("paste");
  adgModeUpload?.addEventListener("click", () => setInputMode("upload"));
  adgModePaste?.addEventListener("click", () => setInputMode("paste"));
  adgBrowse?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!importing) adgFileInput?.click();
  });
  adgDropzone?.addEventListener("click", () => {
    if (!importing) adgFileInput?.click();
  });
  adgDropzone?.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target === adgDropzone) {
      e.preventDefault();
      if (!importing) adgFileInput?.click();
    }
  });
  adgFileInput?.addEventListener("change", () => {
    const f = adgFileInput.files?.[0];
    if (f) handleImportedFile(f);
  });
  ["dragenter", "dragover"].forEach((ev) =>
    adgDropzone?.addEventListener(ev, (e) => {
      e.preventDefault();
      e.stopPropagation();
      adgDropzone.classList.add("adg-drop-over");
    })
  );
  ["dragleave", "dragend"].forEach((ev) =>
    adgDropzone?.addEventListener(ev, () => adgDropzone.classList.remove("adg-drop-over"))
  );
  adgDropzone?.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    adgDropzone.classList.remove("adg-drop-over");
    const f = e.dataTransfer?.files?.[0];
    if (f) handleImportedFile(f);
  });
  // Files dropped anywhere else on the page are routed to the importer too â€”
  // and never handed to the browser (which would navigate away from the app).
  window.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
  });
  window.addEventListener("drop", (e) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    const f = e.dataTransfer.files?.[0];
    if (f && !importing) {
      setInputMode("upload");
      handleImportedFile(f);
    }
  });
  adgFileRemove?.addEventListener("click", clearImportedFile);
  adgDocType?.addEventListener("change", () => {
    state.manualTypeOverride = true;
    state.docType = (adgDocType.value as DocType) || "general";
    if (state.lastDetected) renderDetection(state.lastDetected);
    saveDraft();
    if (isLivePreviewOpen) scheduleLivePreviewSync();
  });
  // Style / cover / detection toggles only change presentation. Re-render from
  // the cached analysis instead of re-analyzing the whole document.
  ["adg-style", "adg-opt-headings", "adg-opt-toc", "adg-opt-lists", "adg-opt-tables", "adg-opt-quotes", "adg-opt-cover"].forEach((id) => {
    $(id)?.addEventListener("change", schedulePreviewRefresh);
  });
  adgStyle?.addEventListener("change", () => {
    state.style = adgStyle.value;
    updatePresetCards(adgStyle.value);
  });

  // ---- Smart Format Presets System (1-click styling) ----
  const adgViewAllStylesBtn = $("adg-view-all-styles-btn");
  const adgStylesModal = $("adg-styles-modal");
  const adgStylesModalClose = $("adg-styles-modal-close");

  function openStylesModal() {
    if (!adgStylesModal) return;
    adgStylesModal.style.display = "flex";
    adgStylesModal.classList.add("open");
    adgStylesModal.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }

  function closeStylesModal() {
    if (!adgStylesModal) return;
    adgStylesModal.style.display = "none";
    adgStylesModal.classList.remove("open");
    adgStylesModal.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
  }

  adgViewAllStylesBtn?.addEventListener("click", openStylesModal);
  adgStylesModalClose?.addEventListener("click", closeStylesModal);
  adgStylesModal?.addEventListener("click", (e) => {
    if (e.target === adgStylesModal) closeStylesModal();
  });

  function updatePresetCards(style: string) {
    const norm = (style || "professional").toLowerCase();
    document.querySelectorAll<HTMLElement>("[data-style-preset]").forEach((card) => {
      const match = (card.getAttribute("data-style-preset") || "").toLowerCase() === norm;
      card.classList.toggle("is-active", match);
      card.setAttribute("aria-checked", match ? "true" : "false");
      const check = card.querySelector(".adg-preset-check");
      if (check) check.classList.toggle("hidden", !match);
    });
    const hint = $("adg-active-preset-hint");
    if (hint) {
      const label = norm.charAt(0).toUpperCase() + norm.slice(1);
      hint.textContent = `Active: ${label}`;
    }
  }

  function applyPreset(style: string) {
    if (!style) return;
    state.style = style;
    if (adgStyle) adgStyle.value = style;
    if (adgModalStyle) adgModalStyle.value = style;
    updatePresetCards(style);
    closeStylesModal();
    if (state.doc) {
      state.doc.metadata.style = style as any;
      paginateCache = null;
      activeMetrics = getContentMetrics(`adg-template-${style}`);
      schedulePreviewRefresh();
    }
    if (isLivePreviewOpen) {
      paginateCache = null;
      renderLivePreviewModal();
    }
    saveDraft();
  }

  document.querySelectorAll<HTMLElement>("[data-style-preset]").forEach((card) => {
    card.addEventListener("click", () => {
      const p = card.getAttribute("data-style-preset");
      if (p) applyPreset(p);
    });
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        const p = card.getAttribute("data-style-preset");
        if (p) applyPreset(p);
      }
    });
  });
  adgDetectApply?.addEventListener("click", applyDetectedType);
  adgGenerate.addEventListener("click", generateDocument);
  adgRegenerate?.addEventListener("click", generateDocument);
  adgInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      generateDocument();
    }
  });
  adgZoomOut?.addEventListener("click", () => setZoom(state.zoom - 0.1));
  adgZoomIn?.addEventListener("click", () => setZoom(state.zoom + 0.1));
  adgPrev?.addEventListener("click", () => showPage(state.currentPage - 1));
  adgNext?.addEventListener("click", () => showPage(state.currentPage + 1));
  adgDownloadPDF?.addEventListener("click", (e) => {
    if (!state.doc) {
      showDownloadToast('error', {
        title: 'PDF download failed',
        message: 'No document generated to download.',
      });
      return;
    }
    const printOpts = { toc: state.options.toc, cover: state.options.cover };
    executeDownloadPdf({
      doc: state.doc,
      printOpts,
      button: e.currentTarget as HTMLElement,
    });
  });
  adgEditBtn?.addEventListener("click", () => {
    if (!state.doc) return;
    saveDocToWorkspace();
    window.location.href = "/smart-document-studio/editor/";
  });

  // Live PDF preview button & controls
  adgPreviewBtn?.addEventListener("click", openLivePreviewModal);
  adgModalClose?.addEventListener("click", closeLivePreviewModal);
  adgModalZoomIn?.addEventListener("click", () => {
    modalFitMode = false;
    applyModalZoom(modalZoom + 0.1);
  });
  adgModalZoomOut?.addEventListener("click", () => {
    modalFitMode = false;
    applyModalZoom(modalZoom - 0.1);
  });
  adgModalFit?.addEventListener("click", () => {
    fitModalToPage();
  });
  adgModalDownload?.addEventListener("click", (e) => {
    if (!state.doc) {
      showDownloadToast('error', {
        title: 'PDF download failed',
        message: 'No document generated to download.',
      });
      return;
    }
    const printOpts = { toc: state.options.toc, cover: state.options.cover };
    executeDownloadPdf({
      doc: state.doc,
      printOpts,
      button: e.currentTarget as HTMLElement,
    });
  });
  adgModalGenerate?.addEventListener("click", () => {
    closeLivePreviewModal();
    generateDocument();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (adgStylesModal && adgStylesModal.classList.contains("open")) {
        closeStylesModal();
      } else if (isLivePreviewOpen) {
        closeLivePreviewModal();
      }
    }
  });
  window.addEventListener("resize", () => {
    if (isLivePreviewOpen && modalFitMode) {
      fitModalToPage();
    }
  });

  // Modal subbar controls two-way sync:
  adgModalSize?.addEventListener("change", () => {
    if (adgSetupSize) (adgSetupSize as HTMLSelectElement).value = adgModalSize.value;
    pageSetup.size = (adgModalSize.value as PageSetup["size"]) || "a4";
    paginateCache = null;
    renderLivePreviewModal();
  });
  adgModalStyle?.addEventListener("change", () => {
    if (adgStyle) (adgStyle as HTMLSelectElement).value = adgModalStyle.value;
    state.style = adgModalStyle.value;
    updatePresetCards(adgModalStyle.value);
    if (state.doc) state.doc.metadata.style = adgModalStyle.value;
    paginateCache = null;
    renderLivePreviewModal();
  });
  adgModalLanguage?.addEventListener("change", () => {
    if (adgLanguage) (adgLanguage as HTMLSelectElement).value = adgModalLanguage.value;
    applyLanguageToDoc(adgModalLanguage.value);
    renderLivePreviewModal();
  });
  adgModalOptCover?.addEventListener("change", () => {
    const coverEl = $("adg-opt-cover") as HTMLInputElement | null;
    if (coverEl) coverEl.checked = adgModalOptCover.checked;
    state.options.cover = adgModalOptCover.checked;
    paginateCache = null;
    renderLivePreviewModal();
  });
  adgModalOptToc?.addEventListener("change", () => {
    const tocEl = $("adg-opt-toc") as HTMLInputElement | null;
    if (tocEl) tocEl.checked = adgModalOptToc.checked;
    state.options.toc = adgModalOptToc.checked;
    paginateCache = null;
    renderLivePreviewModal();
  });
  adgPreview?.addEventListener("keydown", (e) => {
    if (!state.isEditing || !state.doc) return;
    const editableEl = (e.target as HTMLElement).closest?.("[contenteditable]");
    if (!editableEl) return;
    const block = (editableEl as HTMLElement).closest?.<HTMLElement>("[data-sel]");
    if (!block) return;
    const kind = block.getAttribute("data-kind") || "";
    const mod = e.ctrlKey || e.metaKey;
    // Shortcuts: undo/redo + formatting, exactly like a desktop editor.
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redo();
      return;
    }
    if (mod && e.key.toLowerCase() === "b") {
      e.preventDefault();
      fmtExec("bold");
      return;
    }
    if (mod && e.key.toLowerCase() === "i") {
      e.preventDefault();
      fmtExec("italic");
      return;
    }
    if (mod && e.key.toLowerCase() === "u") {
      e.preventDefault();
      fmtExec("underline");
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      syncEditsFromDOM();
      exitEditMode();
      return;
    }
    if (mod && e.key === "Enter") {
      e.preventDefault();
      syncEditsFromDOM();
      exitEditMode();
      return;
    }
    const sel = block.getAttribute("data-sel");
    if (sel === "-1") return; // title/subtitle keep native behaviour
    const idx = Number(sel);
    const section = state.doc.sections[idx];
    if (!section) return;
    const isText = kind === "paragraph" || kind === "heading" || kind === "quote";
    const isDeletable = isText || kind === "semantic_label";
    if (e.key === "Enter" && !e.shiftKey && !mod && isText) {
      e.preventDefault();
      splitSectionAtCaret(editableEl as HTMLElement, idx);
      return;
    }
    if (e.key === "Backspace" && isDeletable && mergeOrDeleteEmptyBlock(editableEl as HTMLElement, idx)) {
      e.preventDefault();
    }
  });
  adgPreview?.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    // Clickable TOC links: navigate to the page containing the heading.
    const tocLink = target.closest<HTMLElement>(".adg-toc-item[data-toc-target]");
    if (tocLink && !state.isEditing) {
      e.preventDefault();
      const page = Number(tocLink.getAttribute("data-toc-target"));
      if (page >= 1 && page <= state.pageCount) {
        showPage(page - 1);
        const headIdx = tocLink.getAttribute("data-toc-head");
        if (headIdx !== null) {
          const headEl = adgPreview.querySelector(`#adg-head-${headIdx}`);
          if (headEl) {
            headEl.scrollIntoView({ block: "center", behavior: "smooth" });
            headEl.classList.add("adg-toc-highlight");
            setTimeout(() => headEl.classList.remove("adg-toc-highlight"), 1500);
          }
        }
      }
      return;
    }
    if (!state.isEditing || !state.doc) return;
    const applyBtn = target.closest<HTMLElement>("[data-apply-sel]");
    if (applyBtn) {
      const sel = applyBtn.getAttribute("data-apply-sel") || "";
      const select = adgPreview.querySelector<HTMLSelectElement>(`[data-action-sel="${sel}"]`);
      const action = select?.value || "improve";
      syncEditsFromDOM();
      handleApplyAction(sel, action);
      return;
    }
    const moveBtn = target.closest<HTMLElement>("[data-move-sel]");
    if (moveBtn) {
      const sel = moveBtn.getAttribute("data-move-sel") || "";
      const dir = Number(moveBtn.getAttribute("data-dir") || 0);
      moveSection(sel, dir);
      return;
    }
    const insertBtn = target.closest<HTMLElement>("[data-insert-sel]");
    if (insertBtn) {
      insertParagraphBelow(insertBtn.getAttribute("data-insert-sel") || "");
      return;
    }
    const delBtn = target.closest<HTMLElement>("[data-del-sel]");
    if (delBtn) {
      deleteSection(delBtn.getAttribute("data-del-sel") || "");
      return;
    }
    const tableOpBtn = target.closest<HTMLElement>("[data-table-op]");
    if (tableOpBtn) {
      tableOp(tableOpBtn.getAttribute("data-sel") || "", tableOpBtn.getAttribute("data-table-op") || "");
      return;
    }
    const clearSub = target.closest<HTMLElement>("[data-clear-subtitle]");
    if (clearSub) {
      clearSubtitle();
      return;
    }
    const addSub = target.closest<HTMLElement>("[data-add-subtitle]");
    if (addSub) {
      addSubtitle();
      return;
    }
  });
  // Block type conversion (select changed inside the preview)
  adgPreview?.addEventListener("change", (e) => {
    const sel = (e.target as HTMLElement).closest?.("[data-type-sel]");
    if (!sel || !state.isEditing) return;
    convertSection(sel.getAttribute("data-type-sel") || "", (sel as HTMLSelectElement).value);
  });

  // ---- Page setup (paper size / orientation / margins) ----
  function onPageSetupChange() {
    pageSetup.size = (adgSetupSize?.value as PageSetup["size"]) || "a4";
    pageSetup.orientation = (adgSetupOrientation?.value as PageSetup["orientation"]) || "portrait";
    pageSetup.margins = (adgSetupMargins?.value as PageSetup["margins"]) || "normal";
    paginateCache = null;
    if (state.isEditing && state.doc) {
      activeMetrics = getContentMetrics(`adg-template-${state.doc.metadata.style || "professional"}`);
      enterEditMode();
    } else {
      schedulePreviewRefresh();
    }
    if (isLivePreviewOpen) {
      syncModalControlsFromPage();
      renderLivePreviewModal();
    }
  }
  ["adg-setup-size", "adg-setup-orientation", "adg-setup-margins"].forEach((id) => {
    $(id)?.addEventListener("change", onPageSetupChange);
  });
  adgSetupBtn?.addEventListener("click", () => {
    const show = adgSetupPanel?.classList.toggle("hidden");
    adgSetupBtn?.setAttribute("aria-expanded", String(!show));
  });

  // ---- Document language (page-level metadata of the generated document) ----
  function currentLanguage(): string {
    return /^[a-z]{2}(-[a-z]{2})?$/i.test(adgLanguage?.value || "") ? adgLanguage!.value.toLowerCase() : "en";
  }
  function applyLanguageToDoc(code: string) {
    const lang = /^[a-z]{2}(-[a-z]{2})?$/i.test(code) ? code.toLowerCase() : "en";
    if (state.doc) state.doc.metadata.language = lang;
    paginateCache = null;
  }
  adgLanguage?.addEventListener("change", () => {
    applyLanguageToDoc(adgLanguage.value);
    if (isLivePreviewOpen) {
      syncModalControlsFromPage();
      renderLivePreviewModal();
    }
  });

  // ---- Undo / redo ----
  adgUndo?.addEventListener("click", undo);
  adgRedo?.addEventListener("click", redo);

  // ---- Find & replace ----
  adgFindToggle?.addEventListener("click", () => {
    const show = adgFindPanel?.classList.toggle("hidden");
    adgFindToggle?.setAttribute("aria-expanded", String(!show));
    if (!show) {
      runFind();
      adgFindInput?.focus();
    }
  });
  adgFindClose?.addEventListener("click", () => {
    adgFindPanel?.classList.add("hidden");
    clearFindHighlights();
    findQuery = "";
    updateFindCount();
  });
  adgFindInput?.addEventListener("input", runFind);
  adgFindNext?.addEventListener("click", () => findGoto(findIndex + 1));
  adgFindPrev?.addEventListener("click", () => findGoto(findIndex - 1));
  adgFindInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      findGoto(findIndex + (e.shiftKey ? -1 : 1));
    }
    if (e.key === "Escape") {
      adgFindPanel?.classList.add("hidden");
      clearFindHighlights();
      findQuery = "";
      updateFindCount();
    }
  });
  adgReplaceBtn?.addEventListener("click", replaceOne);
  adgReplaceAllBtn?.addEventListener("click", replaceAll);

  // ---- Formatting toolbar (edit mode) ----
  adgFmtBar?.addEventListener("mousedown", (e) => {
    const t = e.target as HTMLElement;
    // Keep selection/focus in the editor for buttons; inputs/selects need to
    // take focus to open pickers, so their selection is captured instead.
    if (t.tagName !== "INPUT" && t.tagName !== "SELECT") e.preventDefault();
  });
  adgFmtBar?.addEventListener("focusin", saveSelection);
  adgPreview?.addEventListener("focusin", (e) => {
    const editable = (e.target as HTMLElement).closest?.("[contenteditable]");
    if (editable) {
      lastFocusedEdit = editable as HTMLElement;
      const block = (editable as HTMLElement).closest?.<HTMLElement>("[data-sel]");
      const sel = Number(block?.getAttribute("data-sel") ?? "0");
      if (!Number.isNaN(sel)) lastFocusedSel = sel;
    }
  });
  adgFmtBold?.addEventListener("click", () => fmtExec("bold"));
  adgFmtItalic?.addEventListener("click", () => fmtExec("italic"));
  adgFmtUnderline?.addEventListener("click", () => fmtExec("underline"));
  adgFmtStrike?.addEventListener("click", () => fmtExec("strikeThrough"));
  adgFmtClear?.addEventListener("click", clearInlineFormatting);
  adgFmtColor?.addEventListener("input", (e) => applyInline("color", (e.target as HTMLInputElement).value));
  adgFmtHighlight?.addEventListener("input", (e) => applyInline("backgroundColor", (e.target as HTMLInputElement).value));
  adgFmtSize?.addEventListener("change", (e) => applyInline("font-size", `${(e.target as HTMLSelectElement).value}pt`));
  adgFmtFamily?.addEventListener("change", (e) => applyInline("font-family", (e.target as HTMLSelectElement).value));

  // ---- Floating context toolbar (compact editor bar for the caret/selection) ----
  const adgContextBar = $("adg-context-bar");
  const adgCtxBold = $("adg-ctx-bold");
  const adgCtxItalic = $("adg-ctx-italic");
  const adgCtxUnderline = $("adg-ctx-underline");
  const adgCtxStyle = $("adg-ctx-style") as HTMLSelectElement | null;

  function hideContextBar() {
    if (adgContextBar) adgContextBar.style.display = "none";
  }

  function ctxBlockInfo(el: HTMLElement): { sel: string; kind: string; level?: number } | null {
    const block = el.closest?.<HTMLElement>("[data-sel]");
    if (!block) return null;
    const sel = block.getAttribute("data-sel") || "";
    if (sel === "-1") return { sel, kind: "title" };
    const s = state.doc?.sections[Number(sel)];
    if (!s) return null;
    return { sel, kind: s.type, level: s.type === "heading" ? s.level || 1 : undefined };
  }

  function positionContextBar(rect: DOMRect) {
    if (!adgContextBar) return;
    adgContextBar.style.display = "flex";
    const barH = adgContextBar.offsetHeight || 36;
    const barW = adgContextBar.offsetWidth || 200;
    let top = rect.top - barH - 10;
    if (top < 8) top = rect.bottom + 10;
    let left = rect.left + rect.width / 2 - barW / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - barW - 8));
    adgContextBar.style.left = `${left}px`;
    adgContextBar.style.top = `${top}px`;
  }

  let ctxDebounce: ReturnType<typeof setTimeout> | null = null;
  function updateContextBar() {
    if (ctxDebounce) clearTimeout(ctxDebounce);
    ctxDebounce = setTimeout(() => {
      if (!adgContextBar || !adgCtxStyle || !state.isEditing) {
        hideContextBar();
        return;
      }
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) {
        hideContextBar();
        return;
      }
      const node = sel.anchorNode;
      const el = node && node.nodeType === 1 ? (node as HTMLElement) : node?.parentElement;
      const editableEl = el?.closest?.("[contenteditable]");
      if (!editableEl || !adgPreview?.contains(editableEl)) {
        hideContextBar();
        return;
      }
      const info = ctxBlockInfo(editableEl as HTMLElement);
      if (!info || info.sel === "-1" || info.kind === "table" || info.kind === "image") {
        hideContextBar();
        return;
      }
      let v = "paragraph";
      if (info.kind === "heading") v = `heading${info.level || 1}`;
      else if (["bullet_list", "numbered_list", "quote", "code_block"].includes(info.kind)) v = info.kind;
      if (adgCtxStyle.value !== v) adgCtxStyle.value = v;
      positionContextBar(sel.getRangeAt(0).getBoundingClientRect());
    }, 50);
  }
  function ctxTargetToType(v: string): string {
    // heading1/2/3 â†’ heading, others pass through; convertSection accepts them.
    return v;
  }

  document.addEventListener("selectionchange", () => {
    if (!state.isEditing) {
      hideContextBar();
      return;
    }
    updateContextBar();
  });
  window.addEventListener("scroll", () => {
    if (state.isEditing) updateContextBar();
  }, true);

  adgPreview?.addEventListener("focusout", (e) => {
    if (!state.isEditing) return;
    const rt = (e as FocusEvent).relatedTarget as HTMLElement | null;
    if (rt && ((adgContextBar && adgContextBar.contains(rt)) || (adgFmtBar && adgFmtBar.contains(rt)))) return;
    hideContextBar();
  });
  adgContextBar?.addEventListener("mousedown", (e) => {
    const t = e.target as HTMLElement;
    if (t.tagName !== "SELECT" && t.tagName !== "INPUT") e.preventDefault();
  });
  adgContextBar?.addEventListener("focusin", saveSelection);
  adgCtxBold?.addEventListener("click", () => fmtExec("bold"));
  adgCtxItalic?.addEventListener("click", () => fmtExec("italic"));
  adgCtxUnderline?.addEventListener("click", () => fmtExec("underline"));
  adgCtxStyle?.addEventListener("change", () => {
    const inner = activeEditableInner();
    if (!inner) return;
    const info = ctxBlockInfo(inner);
    if (!info || info.sel === "-1") return;
    convertSection(info.sel, ctxTargetToType(adgCtxStyle.value));
  });

  // ---- Text-level undo + live model sync while editing ----
  let lastInputPush = 0;
  let editorSyncTimer: ReturnType<typeof setTimeout> | null = null;
  adgPreview?.addEventListener("beforeinput", (e) => {
    if (!state.isEditing || !state.doc) return;
    const t = (e as InputEvent).inputType || "";
    if (t.startsWith("format")) return;
    const target = e.target as HTMLElement;
    if (!target.closest?.("[contenteditable]")) return;
    const now = Date.now();
    const coalesce = t === "insertText" || t === "insertCompositionText" || t.startsWith("deleteContent") || t === "insertFromPaste";
    if (coalesce && now - lastInputPush < 400) return;
    lastInputPush = now;
    pushHistory();
  });
  adgPreview?.addEventListener("input", (e) => {
    if (!state.isEditing || !state.doc) return;
    if (!(e.target as HTMLElement).closest?.("[contenteditable]")) return;
    if (editorSyncTimer) clearTimeout(editorSyncTimer);
    editorSyncTimer = setTimeout(() => {
      if (!state.isEditing || !state.doc) return;
      syncEditsFromDOM();
      updateDocWordCount();
    }, 120);
  });

  // ---- Inserting tables / images / paragraphs ----
  adgInsertTable?.addEventListener("click", () => {
    if (!state.doc) return;
    insertSection(insertIndexFor(), { type: "table", headers: ["", ""], rows: [["", ""], ["", ""]] });
  });
  adgInsertImage?.addEventListener("click", () => adgImageFile?.click());
  adgInsertParagraph?.addEventListener("click", () => {
    if (!state.doc) return;
    const at = insertIndexFor();
    insertSection(at, { type: "paragraph", content: "" });
    focusEditBlock(at);
  });
  adgImageFile?.addEventListener("change", async () => {
    const file = adgImageFile?.files?.[0];
    if (adgImageFile) adgImageFile.value = "";
    if (!file || !file.type.startsWith("image/") || !state.doc) return;
    if (file.size > 5_000_000) {
      showError("Image is too large (max 5 MB).");
      return;
    }
    const src = await readAndDownscale(file);
    if (src) insertSection(insertIndexFor(), { type: "image", src, alt: file.name.slice(0, 200) });
  });

  // ---- Workspace + dedicated editor page hand-off ----
  // Generating saves the doc (with page setup + style + options) into
  // localStorage and navigates to the workspace page. The workspace renders
  // Outline â†’ Document â†’ Edit/Preview/Download; its Edit button hands the same
  // payload to the full-screen editor, which autosaves back to the same key.
  // Returning to the generator restores the textarea + options from the same key.
  function saveDocToWorkspace() {
    if (!state.doc) return;
    const now = Date.now();
    // Stamp the chosen output language onto the document before hand-off so the
    // workspace, the editor and the print window all agree.
    applyLanguageToDoc(currentLanguage());
    try {
      localStorage.setItem(
        ADG_DOC_STORAGE_KEY,
        JSON.stringify({
          doc: state.doc,
          rawText: state.rawText,
          docType: state.docType,
          style: state.style,
          options: state.options,
          pageSetup: getPageSetup(),
          language: currentLanguage(),
          updatedAt: now,
        })
      );
      // Header reflects the hand-off even if navigation is interrupted.
      markDocAvailable(true);
      setDocTitle(state.doc.metadata?.title);
      setSaveState("saved", now);
    } catch (e) {
      // Quota exceeded or storage unavailable â€” navigation still proceeds.
    }
  }
  function restoreDocFromEditor() {
    try {
      const raw = localStorage.getItem(ADG_DOC_STORAGE_KEY);
      if (!raw) return;
      const payload = JSON.parse(raw);
      if (!payload || !payload.doc) return;
      if (payload.pageSetup) setPageSetup(payload.pageSetup);
      if (payload.style) state.style = payload.style;
      if (payload.docType) state.docType = payload.docType;
      if (payload.options) state.options = { ...state.options, ...payload.options };
      // Restore the document settings the document was generated with.
      const savedLang = payload.language || payload.doc?.metadata?.language;
      if (adgLanguage && typeof savedLang === "string" && adgLanguage.querySelector(`option[value="${savedLang}"]`)) {
        adgLanguage.value = savedLang;
      }
      if (adgSetupSize && payload.pageSetup?.size) adgSetupSize.value = payload.pageSetup.size;
      state.rawText = payload.rawText || "";
      if (adgInput && payload.rawText) adgInput.value = payload.rawText;
      // A stored document supersedes the restored draft, so the notice goes away.
      hideDraftNote();
      if (adgStyle) adgStyle.value = state.style;
      updatePresetCards(state.style);
      if (adgDocType) adgDocType.value = state.docType;
      activeMetrics = getContentMetrics(`adg-template-${state.style || "professional"}`);
      state.doc = payload.doc;
      render(state.doc, { skipStats: true });
      scheduleStatsRefresh();
      updateHistoryButtons();
      // A document already exists: unlock the workflow steps and surface it.
      markDocAvailable(true);
      setDocTitle(payload.doc.metadata?.title);
      setSaveState("saved", Number(payload.updatedAt) || Date.now());
    } catch (e) {
      // Corrupt payload â€” ignore and let the user regenerate.
    }
  }

  updateStats();
  updateHistoryButtons();
  // Header starts empty; restoreDocFromEditor() upgrades it when a document
  // is already stored (e.g. returning from the workspace or the editor).
  initDocHeader({ title: "", hasDoc: false, state: "none" });
  restoreDraft();
  restoreDocFromEditor();
  updatePresetCards(state.style);
  if (adgInput && adgInput.value.trim()) scheduleDetection();
}

// Auto-init on DOMContentLoaded (script loaded at end of body). Guarded so that
// importing this module from the standalone editor page never wires the
// generator DOM (which does not exist there).
if (typeof document !== "undefined" && document.getElementById("adg-input")) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initSmartDocGenerator);
  } else {
    initSmartDocGenerator();
  }
}
