// Smart Document Studio — Page-by-Page A4 Document Editor
// Runs entirely in the browser. The document is loaded from localStorage,
// rendered as real A4 pages through the SAME pagination engine the PDF uses,
// edited inline (each block stays editable on its page), and reflows across
// pages on every edit. Autosaved back, previewed/downloaded via the existing
// PDF pipeline. No server, no API calls.

import type {
  DocSection,
  GeneratedDocument,
  TocOptions,
  TocStylePreset,
  TocLeaderStyle,
  TocMaxLevel,
  TocDensity,
  TocEntry,
  ResolvedTocOptions,
  HeaderFooterOptions,
  PageNumberOptions,
  PageNumberPosition,
  PageNumberFormat,
  PageNumberSection,
  SupportedFontFamily,
  TypographyOptions,
} from '../lib/document-schema.ts';
import {
  DEFAULT_TOC_OPTIONS,
  normalizeTocOptions,
  TOC_STYLE_LABELS,
  DEFAULT_HEADER_FOOTER_OPTIONS,
  normalizeHeaderFooterOptions,
  normalizePageNumberOptions,
  computePageNumbering,
  PAGE_NUMBER_FORMATS,
  PAGE_NUMBER_FORMAT_LABELS,
  SUPPORTED_FONTS,
  FONT_PAIRING_PRESETS,
  DEFAULT_TYPOGRAPHY_OPTIONS,
  normalizeTypographyOptions,
  escapeHtml,
} from '../lib/document-schema.ts';
import {
  injectPageStyles,
  buildEditorPages,
  renderPagesInto,
  buildPrintWindow,
  countDocWords,
  buildOutlineTree,
  renderOutlineNodes,
  stripHeadingNumber,
  setPageSetup,
  getPageSetup,
  setActiveMetrics,
  getContentMetrics,
  hasInlineFormatting,
  plainSectionText,
  sentenceItems,
  pageDimsMm,
  mmToPx,
  docLang,
  resolveTocOptions,
  syncTocEntries,
  buildTOCBlocks,
  getPageNumbering,
  pageNumberHtml,
  resolveFontStack,
  getDocTypographyVars,
} from './ai-document-generator.ts';
import { initDocHeader, setDocTitle, setSaveState, readStoredDocMeta } from './adg-doc-header.ts';
import { executeDownloadPdf, showDownloadToast } from './pdf-download-manager.ts';

const STORAGE_KEY = 'adg-workspace-doc-v1';

let payload: any = null;
let doc: GeneratedDocument | null = null;
const history: { undo: any[]; redo: any[] } = { undo: [], redo: [] };
let lastFocusedSel = -1;
let lastFocusedEdit: HTMLElement | null = null;
let savedRange: Range | null = null;
let lastInputPush = 0;
let findQuery = '';
let findIndex = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let reflowTimer: ReturnType<typeof setTimeout> | null = null;
let zoom = 1;
let activePage = 0;
let scrollRaf = 0;
let selectedImageSel = -1;
let findMatchCase = false;
// Actual rendered page geometry from the last canvas render — used by the
// page-numbering settings modal so previews reflect the true page count.
let lastPageGeometry: { total: number; front: number } = { total: 0, front: 0 };
let lastLayoutSig = '';
let modalPnDraft: PageNumberOptions = normalizePageNumberOptions(undefined);

function getLayoutSignature(pages: string[]): string {
  const tocOpts = doc?.metadata?.tocOptions;
  const tocSig = tocOpts
    ? `${tocOpts.style}:${tocOpts.density}:${(tocOpts.entries || []).map((e: any) => `${e.id}:${e.title || ''}:${e.customTitle || ''}:${e.level}:${e.hidden}`).join(';')}`
    : '';
  return pages
    .map((pageHtml, pIdx) => {
      const matches: string[] = [];
      const re = /data-sel="([^"]+)"(?:\s+data-frag="([^"]+)")?/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(pageHtml)) !== null) {
        matches.push(`${m[1]}:${m[2] || '0'}`);
      }
      return `p${pIdx}:[${matches.join(',')}]`;
    })
    .join('|') + `|toc:${tocSig}`;
}

// ---- Image selection & tools (imported/inserted images) ----
function deselectImage() {
  selectedImageSel = -1;
  $('adg-ed-canvas')?.querySelectorAll('.adg-image-wrap.adg-img-selected').forEach((el) => el.classList.remove('adg-img-selected'));
  const bar = $('adg-ed-imgbar');
  if (bar) bar.hidden = true;
}

function selectImage(sel: number) {
  const canvas = $('adg-ed-canvas');
  if (!canvas || !doc) return;
  const section: any = doc.sections[sel];
  if (!section || section.type !== 'image') return;
  const wrap = canvas.querySelector<HTMLElement>(`.adg-image-wrap[data-sel="${sel}"]`);
  if (!wrap) return;
  if (selectedImageSel !== sel) {
    canvas.querySelectorAll('.adg-image-wrap.adg-img-selected').forEach((el) => el.classList.remove('adg-img-selected'));
  }
  selectedImageSel = sel;
  wrap.classList.add('adg-img-selected');
  const bar = $('adg-ed-imgbar');
  if (bar) {
    bar.hidden = false;
    bar.querySelectorAll<HTMLButtonElement>('[data-img-align]').forEach((b) =>
      b.setAttribute('aria-pressed', String((section.align || 'center') === b.getAttribute('data-img-align')))
    );
    const widthSel = $('adg-ed-img-width') as HTMLSelectElement | null;
    if (widthSel) widthSel.value = String(section.width || 100);
  }
}

function applyImageOp(mutate: (section: any) => void) {
  if (!doc || selectedImageSel < 0) return;
  const section: any = doc.sections[selectedImageSel];
  if (!section || section.type !== 'image') return;
  syncEditsFromDOM();
  pushHistory();
  mutate(section);
  renderCanvas();
  renderOutline();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  selectImage(selectedImageSel);
}

function deleteSelectedImage() {
  if (!doc || selectedImageSel < 0) return;
  syncEditsFromDOM();
  pushHistory();
  doc.sections.splice(selectedImageSel, 1);
  deselectImage();
  renderCanvas();
  renderOutline();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
}

/** Read a local image file and downscale to max 1600px edge (aspect kept). */
async function fileToScaledDataUrl(file: File): Promise<string | null> {
  try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error('read failed'));
      r.readAsDataURL(file);
    });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('decode failed'));
      im.src = dataUrl;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    const scale = Math.min(1, 1600 / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, cw, ch);
    let out = c.toDataURL('image/png');
    if (out.length >= 3_900_000) out = c.toDataURL('image/jpeg', 0.85);
    return out.length < 3_900_000 ? out : null;
  } catch {
    return null;
  }
}

function $(id: string): HTMLElement | null {
  return document.getElementById(id);
}

// ---- Storage ----
function readPayload() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || !p.doc) return null;
    return p;
  } catch {
    return null;
  }
}

function saveToStorage() {
  if (!doc) return;
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        doc,
        rawText: payload?.rawText || '',
        docType: payload?.docType || 'general',
        style: doc.metadata?.style || payload?.style || 'professional',
        options: payload?.options || {},
        pageSetup: getPageSetup(),
        language: docLang(doc),
        updatedAt: Date.now(),
      })
    );
    setSaveState('saved', Date.now());
  } catch {
    // storage full / unavailable — keep editing in memory only
    setSaveState('dirty');
  }
}

function scheduleAutosave() {
  // Mark the document as pending immediately, then persist it after the debounce.
  setSaveState('saving');
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveToStorage();
    flashSaved();
  }, 600);
}

function flashSaved() {
  const btn = $('adg-ed-save');
  if (btn) {
    btn.classList.add('is-flash');
    setTimeout(() => btn.classList.remove('is-flash'), 1200);
  }
}

// ---- History / undo / redo ----
function cloneDocForHistory(): any {
  const d = doc!;
  return {
    metadata: {
      ...d.metadata,
      typography: d.metadata?.typography ? { ...d.metadata.typography } : undefined,
      tocOptions: d.metadata?.tocOptions
        ? {
            ...d.metadata.tocOptions,
            entries: d.metadata.tocOptions.entries
              ? d.metadata.tocOptions.entries.map((e: any) => ({ ...e }))
              : undefined,
          }
        : undefined,
      pageNumbers: d.metadata?.pageNumbers
        ? {
            ...d.metadata.pageNumbers,
            hiddenPages: d.metadata.pageNumbers.hiddenPages ? [...d.metadata.pageNumbers.hiddenPages] : undefined,
            sections: d.metadata.pageNumbers.sections
              ? d.metadata.pageNumbers.sections.map((s) => ({ ...s }))
              : undefined,
          }
        : undefined,
    },
    pageSetup: { ...getPageSetup() },
    options: payload?.options ? { ...payload.options } : undefined,
    sections: d.sections.map((s: any) => ({
      ...s,
      items: s.items ? s.items.slice() : undefined,
      richItems: s.richItems ? s.richItems.slice() : undefined,
      headers: s.headers ? s.headers.slice() : undefined,
      rows: s.rows ? s.rows.map((r: string[]) => r.slice()) : undefined,
      richHeaders: s.richHeaders ? s.richHeaders.slice() : undefined,
      richRows: s.richRows ? s.richRows.map((r: string[]) => r.slice()) : undefined,
      colWidths: s.colWidths ? s.colWidths.slice() : undefined,
      alignments: s.alignments ? s.alignments.slice() : undefined,
      cellAligns: s.cellAligns ? { ...s.cellAligns } : undefined,
      cellBgs: s.cellBgs ? { ...s.cellBgs } : undefined,
      cellProps: s.cellProps ? JSON.parse(JSON.stringify(s.cellProps)) : undefined,
    })),
  };
}

function pushHistory() {
  if (!doc) return;
  history.undo.push({ snap: cloneDocForHistory(), caret: captureCaret() });
  if (history.undo.length > 60) history.undo.shift();
  history.redo = [];
  updateHistoryButtons();
}

function updateEditorPresetCards(currentStyle: string) {
  const norm = (currentStyle || 'professional').toLowerCase();
  document.querySelectorAll<HTMLElement>('[data-ed-style-preset]').forEach((card) => {
    const match = (card.getAttribute('data-ed-style-preset') || '').toLowerCase() === norm;
    card.classList.toggle('is-active', match);
    card.setAttribute('aria-checked', match ? 'true' : 'false');
    const check = card.querySelector('.adg-preset-check');
    if (check) check.classList.toggle('hidden', !match);
  });
}

function openPresetsModal() {
  const modal = $('adg-ed-presets-modal');
  if (!modal) return;
  updateEditorPresetCards(doc?.metadata?.style || payload?.style || 'professional');
  modal.classList.remove('hidden');
}

function closePresetsModal() {
  const modal = $('adg-ed-presets-modal');
  if (!modal) return;
  modal.classList.add('hidden');
}

function applyEditorPreset(style: string) {
  if (!style || !doc) return;
  syncEditsFromDOM();
  if (!doc.metadata) doc.metadata = {} as any;
  pushHistory();
  doc.metadata.style = style as any;
  if (payload) payload.style = style;
  const styleSel = $('adg-ed-doc-style') as HTMLSelectElement | null;
  if (styleSel) styleSel.value = style;
  updateEditorPresetCards(style);
  renderCanvas();
  renderThumbs();
  saveToStorage();
  closePresetsModal();
}

// ---- Table of Contents Presets & Settings Modal ----
let modalSelectedTocPreset: TocStylePreset = 'academic';
let modalSelectedTocMaxLevel: TocMaxLevel = 3;
let modalSelectedTocLeader: TocLeaderStyle = 'dots';
let modalSelectedTocDensity: TocDensity = 'normal';
let modalDraftEntries: TocEntry[] = [];
let modalActiveTab: 'styles' | 'entries' = 'styles';

function getDocTocOptions(): ResolvedTocOptions {
  return resolveTocOptions(doc, payload?.options?.tocOptions);
}

function getDocHeaderFooterOptions(): Required<HeaderFooterOptions> {
  return normalizeHeaderFooterOptions(doc?.metadata?.headerFooter, doc?.metadata?.title);
}

function updateEditorTocModalUI(opts: ResolvedTocOptions) {
  modalSelectedTocPreset = opts.style;
  modalSelectedTocMaxLevel = opts.maxLevel;
  modalSelectedTocLeader = opts.leaderStyle;
  modalSelectedTocDensity = opts.density || 'normal';

  // Preset buttons
  document.querySelectorAll<HTMLElement>('[data-ed-toc-preset]').forEach((btn) => {
    const isMatch = btn.getAttribute('data-ed-toc-preset') === opts.style;
    btn.classList.toggle('is-active', isMatch);
    btn.setAttribute('aria-checked', isMatch ? 'true' : 'false');
    const check = btn.querySelector('.adg-toc-preset-check');
    if (check) check.classList.toggle('hidden', !isMatch);
  });

  // Hierarchy level pills
  document.querySelectorAll<HTMLElement>('[data-toc-max-level]').forEach((pill) => {
    const match = Number(pill.getAttribute('data-toc-max-level')) === opts.maxLevel;
    pill.classList.toggle('is-active', match);
    pill.setAttribute('aria-pressed', match ? 'true' : 'false');
  });

  // Leader style pills
  document.querySelectorAll<HTMLElement>('[data-toc-leader]').forEach((pill) => {
    const match = pill.getAttribute('data-toc-leader') === opts.leaderStyle;
    pill.classList.toggle('is-active', match);
    pill.setAttribute('aria-pressed', match ? 'true' : 'false');
  });

  // Density spacing pills
  document.querySelectorAll<HTMLElement>('[data-toc-density]').forEach((pill) => {
    const match = pill.getAttribute('data-toc-density') === (opts.density || 'normal');
    pill.classList.toggle('is-active', match);
    pill.setAttribute('aria-pressed', match ? 'true' : 'false');
  });

  // Numbering and Page Numbers checkboxes
  const numCheck = $('adg-toc-opt-numbers') as HTMLInputElement | null;
  if (numCheck) numCheck.checked = !!opts.showNumbers;
  const pgCheck = $('adg-toc-opt-pg') as HTMLInputElement | null;
  if (pgCheck) pgCheck.checked = !!opts.showPageNumbers;

  // Header Title
  const titleInput = $('adg-toc-opt-title') as HTMLInputElement | null;
  if (titleInput) titleInput.value = opts.title || 'Table of Contents';

  renderTocModalEntriesList();
  updateTocModalPreview();
}

function switchTocModalTab(tab: 'styles' | 'entries') {
  modalActiveTab = tab;
  const isStyles = tab === 'styles';
  const tabStyles = $('adg-toc-tab-styles');
  const tabEntries = $('adg-toc-tab-entries');
  const panelStyles = $('adg-toc-panel-styles');
  const panelEntries = $('adg-toc-panel-entries');

  if (tabStyles) {
    tabStyles.classList.toggle('is-active', isStyles);
    tabStyles.setAttribute('aria-selected', isStyles ? 'true' : 'false');
  }
  if (tabEntries) {
    tabEntries.classList.toggle('is-active', !isStyles);
    tabEntries.setAttribute('aria-selected', !isStyles ? 'true' : 'false');
  }
  if (panelStyles) panelStyles.classList.toggle('hidden', !isStyles);
  if (panelEntries) panelEntries.classList.toggle('hidden', isStyles);

  if (!isStyles) {
    renderTocModalEntriesList();
  }
  updateTocModalPreview();
}

function renderTocModalEntriesList() {
  const listEl = $('adg-toc-entries-list');
  const countEl = $('adg-toc-tab-entries-count');
  const statusEl = $('adg-toc-sync-status');
  if (countEl) countEl.textContent = String(modalDraftEntries.length);

  const customCount = modalDraftEntries.filter((e) => e.customTitle && e.customTitle !== (e.sourceHeadingText || '')).length;
  const manualCount = modalDraftEntries.filter((e) => e.isManual).length;
  if (statusEl) {
    if (customCount === 0 && manualCount === 0) {
      statusEl.textContent = `Synchronized with document headings (${modalDraftEntries.length} entries)`;
    } else {
      const parts: string[] = [];
      if (customCount > 0) parts.push(`${customCount} custom override${customCount > 1 ? 's' : ''}`);
      if (manualCount > 0) parts.push(`${manualCount} manual`);
      statusEl.textContent = `Synchronized (${modalDraftEntries.length} entries: ${parts.join(', ')})`;
    }
  }

  if (!listEl) return;
  if (modalDraftEntries.length === 0) {
    listEl.innerHTML = `<div class="p-4 text-center text-xs text-mute border border-dashed border-hairline rounded-md">No entries in Table of Contents. Click "+ Add Manual Entry" or add headings in your document.</div>`;
    return;
  }

  listEl.innerHTML = modalDraftEntries.map((e, idx) => {
    const isManual = !!e.isManual;
    const hasOverride = !isManual && !!e.customTitle && e.customTitle !== (e.sourceHeadingText || '');
    const displayedTitle = e.customTitle || e.title || '';
    const origText = e.sourceHeadingText || '';

    const badgeHtml = isManual
      ? `<span class="px-1.5 py-0.5 rounded text-[9.5px] font-semibold bg-blue-50 text-blue-600 border border-blue-200 shrink-0">Manual</span>`
      : hasOverride
      ? `<span class="px-1.5 py-0.5 rounded text-[9.5px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 shrink-0" title="Source heading: &quot;${escapeHtml(origText)}&quot;">Custom</span>`
      : '';

    const resetBtnHtml = hasOverride
      ? `<button type="button" class="adg-toc-btn-icon text-amber-600 hover:text-amber-800" data-entry-reset="${idx}" title="Reset to original heading: &quot;${escapeHtml(origText)}&quot;">↺</button>`
      : '';

    const pageFieldHtml = isManual
      ? `<input type="number" min="1" max="999" class="w-12 h-7 px-1 text-center text-xs bg-canvas-soft border border-hairline rounded text-ink font-mono shrink-0" data-entry-pg="${idx}" value="${e.pageNumber || 1}" title="Target page number" />`
      : `<span class="w-12 text-center text-xs font-mono text-mute shrink-0" title="Calculated from document layout">p. ${e.pageNumber || 1}</span>`;

    return `
      <div class="adg-toc-entry-row flex items-center gap-1.5 p-1.5 rounded-md bg-canvas border border-hairline hover:border-link/30 transition-colors" data-entry-idx="${idx}">
        <div class="flex items-center gap-0.5 shrink-0">
          <button type="button" class="adg-toc-btn-icon" data-entry-up="${idx}" ${idx === 0 ? 'disabled' : ''} title="Move entry up">▲</button>
          <button type="button" class="adg-toc-btn-icon" data-entry-down="${idx}" ${idx === modalDraftEntries.length - 1 ? 'disabled' : ''} title="Move entry down">▼</button>
        </div>
        <div class="flex items-center gap-0.5 rounded border border-hairline p-0.5 text-[9.5px] shrink-0 bg-canvas-soft/50">
          <button type="button" class="adg-toc-level-btn px-1 rounded ${e.level === 1 ? 'bg-link text-white font-bold' : 'text-mute hover:text-ink'}" data-entry-lvl="1" data-idx="${idx}" title="Heading 1">H1</button>
          <button type="button" class="adg-toc-level-btn px-1 rounded ${e.level === 2 ? 'bg-link text-white font-bold' : 'text-mute hover:text-ink'}" data-entry-lvl="2" data-idx="${idx}" title="Heading 2">H2</button>
          <button type="button" class="adg-toc-level-btn px-1 rounded ${e.level === 3 ? 'bg-link text-white font-bold' : 'text-mute hover:text-ink'}" data-entry-lvl="3" data-idx="${idx}" title="Heading 3">H3</button>
        </div>
        <input
          type="text"
          class="adg-toc-entry-input flex-1 min-w-0 h-7 px-2 text-xs bg-canvas-soft border border-hairline rounded text-ink focus:outline-none focus:border-link"
          data-entry-title="${idx}"
          value="${escapeHtml(displayedTitle)}"
          placeholder="Entry title"
        />
        ${badgeHtml}
        ${resetBtnHtml}
        ${pageFieldHtml}
        <button type="button" class="adg-toc-btn-icon text-red-500 hover:text-red-700 hover:bg-red-50 shrink-0" data-entry-del="${idx}" title="Remove from Table of Contents">✕</button>
      </div>
    `;
  }).join('');
}

function updateTocModalPreview() {
  const box = $('adg-toc-modal-preview-box');
  if (!box) return;
  const numCheck = $('adg-toc-opt-numbers') as HTMLInputElement | null;
  const pgCheck = $('adg-toc-opt-pg') as HTMLInputElement | null;
  const titleInput = $('adg-toc-opt-title') as HTMLInputElement | null;

  const showNumbers = numCheck ? numCheck.checked : true;
  const showPageNumbers = pgCheck ? pgCheck.checked : true;
  const title = (titleInput?.value || '').trim() || 'Table of Contents';

  const visibleEntries = modalDraftEntries.filter((e) => !e.hidden && e.level <= modalSelectedTocMaxLevel);
  const presetClass = `adg-toc-preset-${modalSelectedTocPreset}`;
  const leaderClass = `adg-toc-leader-${modalSelectedTocLeader}`;
  const densityClass = `adg-toc-density-${modalSelectedTocDensity}`;

  if (!visibleEntries.length) {
    box.innerHTML = `<div class="text-mute text-center py-4 text-xs italic">No entries visible with current hierarchy level (H${modalSelectedTocMaxLevel}).</div>`;
    return;
  }

  const titleHtml = `<div class="font-bold text-xs mb-2 pb-1 border-b border-hairline text-ink ${presetClass}">${escapeHtml(title)}</div>`;

  const counters = [0, 0, 0];
  const itemsHtml = visibleEntries.map((e) => {
    let noPrefix = '';
    if (showNumbers) {
      if (e.level === 1) {
        counters[0]++;
        counters[1] = 0;
        counters[2] = 0;
        noPrefix = `${counters[0]}.`;
      } else if (e.level === 2) {
        if (!counters[0]) counters[0] = 1;
        counters[1]++;
        counters[2] = 0;
        noPrefix = `${counters[0]}.${counters[1]}`;
      } else {
        if (!counters[0]) counters[0] = 1;
        if (!counters[1]) counters[1] = 1;
        counters[2]++;
        noPrefix = `${counters[0]}.${counters[1]}.${counters[2]}`;
      }
    }
    const noHtml = noPrefix ? `<span class="font-mono text-mute mr-1">${noPrefix}</span>` : '';
    const leaderHtml = showPageNumbers ? `<span class="adg-toc-dots"></span>&nbsp;<span class="adg-toc-pg">${e.pageNumber || 1}</span>` : '';
    const displayedTitle = e.customTitle || e.title || 'Untitled';
    return `<div class="adg-block adg-toc-item adg-toc-l${e.level} ${presetClass} ${leaderClass} ${densityClass}"><span class="adg-toc-link">${noHtml}<span class="adg-toc-label">${escapeHtml(displayedTitle)}</span>&nbsp;${leaderHtml}</span></div>`;
  }).join('');

  box.innerHTML = `<div class="adg-doc adg-template-professional text-xs">${titleHtml}${itemsHtml}</div>`;
}

function openTocModal() {
  const modal = $('adg-ed-toc-modal');
  if (!modal) return;
  syncEditsFromDOM();
  const curOpts = getDocTocOptions();
  modalDraftEntries = (curOpts.entries || []).map((e) => ({ ...e }));
  if (!modalDraftEntries.length && doc?.sections?.some((s) => s.type === 'heading')) {
    const res = syncTocEntries(doc, undefined, undefined, curOpts);
    modalDraftEntries = res.entries.map((e) => ({ ...e }));
  }
  switchTocModalTab('styles');
  updateEditorTocModalUI(curOpts);
  modal.classList.remove('hidden');
}

function closeTocModal() {
  const modal = $('adg-ed-toc-modal');
  if (!modal) return;
  modal.classList.add('hidden');
}

function applyTocOptions(newOpts: TocOptions) {
  if (!doc) return;
  syncEditsFromDOM();
  pushHistory();
  if (!doc.metadata) doc.metadata = {} as any;
  const resolved = normalizeTocOptions({
    ...newOpts,
    density: modalSelectedTocDensity,
    entries: modalDraftEntries.map((e) => ({ ...e })),
    lastSyncTime: Date.now(),
    lastSyncStatus: 'Synchronized',
  });
  doc.metadata.tocOptions = resolved;
  if (payload) {
    payload.options = payload.options || {};
    payload.options.toc = true;
    payload.options.tocOptions = resolved;
  }
  syncToggleButtons();
  renderCanvas();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  closeTocModal();
  if ($('adg-ed-tab-inspector')?.classList.contains('active')) renderInspector();
}

// ---- Page Numbering Settings Modal ----
const PN_POSITIONS: PageNumberPosition[] = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'];
const PN_POSITION_LABELS: Record<PageNumberPosition, string> = {
  'top-left': 'Top left',
  'top-center': 'Top center',
  'top-right': 'Top right',
  'bottom-left': 'Bottom left',
  'bottom-center': 'Bottom center',
  'bottom-right': 'Bottom right',
};

function getDocPageNumberOptions(): ReturnType<typeof normalizePageNumberOptions> {
  const raw = doc?.metadata?.pageNumbers;
  const legacyShow = doc?.metadata?.headerFooter?.showPageNumbers;
  return normalizePageNumberOptions(raw ?? (legacyShow === false ? { enabled: false } : undefined));
}

function setPnPillActive(selector: string, attr: string, value: string) {
  document.querySelectorAll<HTMLElement>(selector).forEach((pill) => {
    const match = pill.getAttribute(attr) === value;
    pill.classList.toggle('is-active', match);
    pill.setAttribute('aria-pressed', match ? 'true' : 'false');
  });
}

function pnSectionRowHtml(s: PageNumberSection, i: number): string {
  const fmtOpts = PAGE_NUMBER_FORMATS.map(
    (f) => `<option value="${f}"${(s.format || '') === f ? ' selected' : ''}>${PAGE_NUMBER_FORMAT_LABELS[f]}</option>`,
  ).join('');
  const posOpts = PN_POSITIONS.map(
    (p) => `<option value="${p}"${(s.position || '') === p ? ' selected' : ''}>${PN_POSITION_LABELS[p]}</option>`,
  ).join('');
  return `
    <div class="adg-pn-section-row" data-pn-section="${i}">
      <div class="adg-pn-section-grid">
        <label class="adg-pn-field"><span>From page</span>
          <input type="number" min="1" step="1" data-pn-sec-start value="${s.startPage}" />
        </label>
        <label class="adg-pn-field"><span>To page</span>
          <input type="number" min="1" step="1" data-pn-sec-end value="${s.endPage ?? ''}" placeholder="End" />
        </label>
        <label class="adg-pn-field"><span>Format</span>
          <select data-pn-sec-format><option value="">Default</option>${fmtOpts}</select>
        </label>
        <label class="adg-pn-field"><span>Position</span>
          <select data-pn-sec-position><option value="">Default</option>${posOpts}</select>
        </label>
        <label class="adg-pn-field"><span>Restart at</span>
          <input type="number" min="1" step="1" data-pn-sec-restart value="${s.restartAt ?? ''}" placeholder="Continue" />
        </label>
        <label class="adg-pn-field adg-pn-field--check">
          <input type="checkbox" data-pn-sec-hide ${s.hide ? 'checked' : ''} /> <span>Hide numbers</span>
        </label>
      </div>
      <button type="button" class="adg-ed-inspector-btn adg-pn-section-del" data-pn-sec-del="${i}" title="Remove section">Remove</button>
    </div>
  `;
}

function updateEditorPnModalUI(opts: ReturnType<typeof normalizePageNumberOptions>) {
  modalPnDraft = normalizePageNumberOptions(opts);
  const enabled = $('adg-pn-enabled') as HTMLInputElement | null;
  if (enabled) enabled.checked = opts.enabled;
  const start = $('adg-pn-start') as HTMLInputElement | null;
  if (start) start.value = opts.startPage != null ? String(opts.startPage) : '';
  const end = $('adg-pn-end') as HTMLInputElement | null;
  if (end) end.value = opts.endPage != null ? String(opts.endPage) : '';
  const startNum = $('adg-pn-start-num') as HTMLInputElement | null;
  if (startNum) startNum.value = String(opts.startNumber ?? 1);
  const hideFirst = $('adg-pn-hide-first') as HTMLInputElement | null;
  if (hideFirst) hideFirst.checked = opts.hideFirstPage;
  const showTotal = $('adg-pn-show-total') as HTMLInputElement | null;
  if (showTotal) showTotal.checked = opts.showOfTotal;
  const diff = $('adg-pn-diff-odd-even') as HTMLInputElement | null;
  if (diff) diff.checked = opts.differentOddEven;
  const hidden = $('adg-pn-hidden') as HTMLInputElement | null;
  if (hidden) hidden.value = opts.hiddenPages.join(', ');
  const odd = $('adg-pn-odd-pos') as HTMLSelectElement | null;
  if (odd) odd.value = opts.oddPosition;
  const even = $('adg-pn-even-pos') as HTMLSelectElement | null;
  if (even) even.value = opts.evenPosition;

  setPnPillActive('[data-pn-position]', 'data-pn-position', opts.position);
  setPnPillActive('[data-pn-format]', 'data-pn-format', opts.format);

  const sections = $('adg-pn-sections');
  if (sections) {
    sections.innerHTML = opts.sections.length
      ? opts.sections.map((s, i) => pnSectionRowHtml(s, i)).join('')
      : '<p class="adg-pn-empty">No custom ranges yet. The document uses one continuous sequence.</p>';
  }
  renderPnPreview();
}

function readPnDraftFromModal(): ReturnType<typeof normalizePageNumberOptions> {
  const val = (id: string) => ($(id) as HTMLInputElement | null)?.value ?? '';
  const chk = (id: string) => !!($(id) as HTMLInputElement | null)?.checked;
  const activePos = document.querySelector<HTMLElement>('[data-pn-position].is-active')?.getAttribute('data-pn-position');
  const activeFmt = document.querySelector<HTMLElement>('[data-pn-format].is-active')?.getAttribute('data-pn-format');
  const parsePages = (raw: string) =>
    raw
      .split(/[,\s]+/)
      .map((t) => Number(t))
      .filter((n) => Number.isFinite(n) && n >= 1)
      .map((n) => Math.round(n));
  const sections: PageNumberSection[] = [];
  document.querySelectorAll<HTMLElement>('[data-pn-section]').forEach((row, i) => {
    const startPage = Number(row.querySelector<HTMLInputElement>('[data-pn-sec-start]')?.value);
    if (!Number.isFinite(startPage) || startPage < 1) return;
    const endRaw = Number(row.querySelector<HTMLInputElement>('[data-pn-sec-end]')?.value);
    const restartRaw = Number(row.querySelector<HTMLInputElement>('[data-pn-sec-restart]')?.value);
    const fmt = row.querySelector<HTMLSelectElement>('[data-pn-sec-format]')?.value;
    const pos = row.querySelector<HTMLSelectElement>('[data-pn-sec-position]')?.value;
    sections.push({
      id: `pn-section-${i + 1}`,
      startPage: Math.round(startPage),
      endPage: Number.isFinite(endRaw) && endRaw >= startPage ? Math.round(endRaw) : null,
      format: (fmt || undefined) as PageNumberFormat | undefined,
      position: (pos || undefined) as PageNumberPosition | undefined,
      restartAt: Number.isFinite(restartRaw) && restartRaw >= 1 ? Math.round(restartRaw) : null,
      hide: !!row.querySelector<HTMLInputElement>('[data-pn-sec-hide]')?.checked,
    });
  });
  return normalizePageNumberOptions({
    enabled: chk('adg-pn-enabled'),
    position: (activePos || 'bottom-right') as PageNumberPosition,
    format: (activeFmt || 'arabic') as PageNumberFormat,
    startPage: val('adg-pn-start') ? Math.round(Number(val('adg-pn-start'))) : null,
    endPage: val('adg-pn-end') ? Math.round(Number(val('adg-pn-end'))) : null,
    startNumber: val('adg-pn-start-num') ? Math.max(1, Math.round(Number(val('adg-pn-start-num')))) : 1,
    hideFirstPage: chk('adg-pn-hide-first'),
    showOfTotal: chk('adg-pn-show-total'),
    differentOddEven: chk('adg-pn-diff-odd-even'),
    oddPosition: (($('adg-pn-odd-pos') as HTMLSelectElement | null)?.value || 'bottom-right') as PageNumberPosition,
    evenPosition: (($('adg-pn-even-pos') as HTMLSelectElement | null)?.value || 'bottom-left') as PageNumberPosition,
    hiddenPages: parsePages(val('adg-pn-hidden')),
    sections,
  });
}

function renderPnPreview() {
  const host = $('adg-pn-preview');
  if (!host) return;
  const draft = readPnDraftFromModal();
  modalPnDraft = draft;
  const total = lastPageGeometry.total || 0;
  const front = lastPageGeometry.front || 0;
  if (!total) {
    host.innerHTML = '<span class="adg-pn-preview-empty">Open a rendered document to preview page numbers.</span>';
    return;
  }
  const entries = computePageNumbering(total, front, draft);
  const chips = entries
    .map((e) => {
      if (e.label) {
        return `<span class="adg-pn-chip" title="${PN_POSITION_LABELS[e.position || draft.position]}" style="opacity:1;">${escapeHtml(e.label)}</span>`;
      }
      return `<span class="adg-pn-chip adg-pn-chip--muted" title="Page ${e.page} (no number)">—</span>`;
    })
    .join('');
  host.innerHTML = `<div class="adg-pn-preview-meta">${total} page${total === 1 ? '' : 's'} · front matter excluded: ${front}</div><div class="adg-pn-preview-chips">${chips}</div>`;
}

function openPageNumberModal() {
  const modal = $('adg-ed-pn-modal');
  if (!modal) return;
  updateEditorPnModalUI(getDocPageNumberOptions());
  modal.classList.remove('hidden');
}

function closePageNumberModal() {
  $('adg-ed-pn-modal')?.classList.add('hidden');
}

function applyPageNumberOptions(newOpts: Partial<PageNumberOptions>) {
  if (!doc) return;
  syncEditsFromDOM();
  pushHistory();
  if (!doc.metadata) doc.metadata = {} as any;
  const resolved = normalizePageNumberOptions(newOpts);
  doc.metadata.pageNumbers = resolved;
  // Keep the legacy header/footer toggle in sync so the two controls never
  // contradict each other.
  if (!doc.metadata.headerFooter) doc.metadata.headerFooter = normalizeHeaderFooterOptions(null, doc.metadata.title);
  doc.metadata.headerFooter.showPageNumbers = resolved.enabled;
  renderCanvas();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  closePageNumberModal();
  if ($('adg-ed-tab-inspector')?.classList.contains('active')) renderInspector();
}

// ---- Font & Typography System ----
let activeFontScope: 'selection' | 'block' | 'headings' | 'document' = 'selection';
let modalDraftTypography: Required<TypographyOptions> = { ...DEFAULT_TYPOGRAPHY_OPTIONS };

function getDocTypography(): Required<TypographyOptions> {
  return normalizeTypographyOptions(doc?.metadata?.typography);
}

function updateFontFamilyLabel() {
  const lbl = $('adg-ed-font-family-label');
  if (!lbl) return;
  const inner = activeEditableInner();
  if (inner) {
    const block = inner.closest<HTMLElement>('[data-sel]');
    if (block?.style?.fontFamily) {
      const match = SUPPORTED_FONTS.find((f) => f.stack.toLowerCase() === block.style.fontFamily.toLowerCase() || block.style.fontFamily.toLowerCase().includes(f.name.toLowerCase()));
      if (match) {
        lbl.textContent = match.name;
        return;
      }
    }
    const isHeading = block?.getAttribute('data-kind') === 'heading';
    if (isHeading && doc?.metadata?.typography?.headingFont) {
      lbl.textContent = doc.metadata.typography.headingFont;
      return;
    }
  }
  if (doc?.metadata?.typography?.bodyFont) {
    lbl.textContent = doc.metadata.typography.bodyFont;
    return;
  }
  lbl.textContent = 'Font';
}

function applyFontFamily(family: string, scope: 'selection' | 'block' | 'headings' | 'document' = activeFontScope) {
  if (!doc) return;
  const inner = activeEditableInner();
  const sel = window.getSelection();

  if (scope === 'headings') {
    syncEditsFromDOM();
    pushHistory();
    if (!doc.metadata) doc.metadata = {} as any;
    if (!doc.metadata.typography) doc.metadata.typography = {};
    doc.metadata.typography.headingFont = family === 'default' ? '' : family;
    renderCanvas();
    updateWords();
    scheduleAutosave();
    updateFontFamilyLabel();
    if ($('adg-ed-tab-inspector')?.classList.contains('active')) renderInspector();
    return;
  }

  if (scope === 'document') {
    syncEditsFromDOM();
    pushHistory();
    if (!doc.metadata) doc.metadata = {} as any;
    if (!doc.metadata.typography) doc.metadata.typography = {};
    doc.metadata.typography.bodyFont = family === 'default' ? '' : family;
    renderCanvas();
    updateWords();
    scheduleAutosave();
    updateFontFamilyLabel();
    if ($('adg-ed-tab-inspector')?.classList.contains('active')) renderInspector();
    return;
  }

  if (scope === 'block') {
    if (!inner) return;
    syncEditsFromDOM();
    pushHistory();
    const block = inner.closest<HTMLElement>('[data-sel]');
    if (block) {
      if (family === 'default') {
        block.style.fontFamily = '';
      } else {
        block.style.fontFamily = resolveFontStack(family);
      }
    }
    syncEditsFromDOM();
    updateWords();
    scheduleAutosave();
    scheduleReflow();
    updateFontFamilyLabel();
    return;
  }

  // scope === 'selection'
  if (!inner) return;
  inner.focus();
  if (sel && savedRange && (!sel.rangeCount || sel.isCollapsed)) {
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }
  syncEditsFromDOM();
  pushHistory();

  if (sel && !sel.isCollapsed && sel.rangeCount) {
    if (family === 'default') {
      document.execCommand('fontName', false, 'inherit');
      inner.querySelectorAll('font').forEach((f) => {
        const s = document.createElement('span');
        s.style.fontFamily = 'inherit';
        s.innerHTML = f.innerHTML;
        f.replaceWith(s);
      });
    } else {
      const stack = resolveFontStack(family);
      document.execCommand('fontName', false, family);
      inner.querySelectorAll('font').forEach((f) => {
        if (f.getAttribute('face') === family || !f.getAttribute('size')) {
          const s = document.createElement('span');
          s.style.fontFamily = stack;
          s.innerHTML = f.innerHTML;
          f.replaceWith(s);
        }
      });
    }
  } else {
    const block = inner.closest<HTMLElement>('[data-sel]');
    if (block) {
      if (family === 'default') {
        block.style.fontFamily = '';
      } else {
        block.style.fontFamily = resolveFontStack(family);
      }
    }
  }
  syncEditsFromDOM();
  updateWords();
  scheduleAutosave();
  scheduleReflow();
  updateFontFamilyLabel();
}

function renderFontList(query = '') {
  const list = $('adg-ed-font-list');
  if (!list) return;
  const q = query.trim().toLowerCase();
  const filtered = SUPPORTED_FONTS.filter((f) => !q || f.name.toLowerCase().includes(q) || f.category.includes(q));

  let html = '';
  if (!q || 'default'.includes(q) || 'theme preset'.includes(q)) {
    html += `
      <button type="button" class="adg-font-item" data-font-name="default">
        <span class="truncate font-medium">Default (Theme Preset)</span>
        <span class="adg-font-badge">Reset</span>
      </button>
    `;
  }

  filtered.forEach((f) => {
    html += `
      <button type="button" class="adg-font-item" data-font-name="${escapeHtml(f.name)}">
        <span class="truncate" style="font-family:${f.stack}; font-size:12.5px;">${escapeHtml(f.name)}</span>
        <span class="adg-font-badge">${f.category === 'serif' ? 'Serif' : 'Sans'}</span>
      </button>
    `;
  });

  if (!filtered.length && !html) {
    html = `<div class="p-3 text-xs text-mute text-center">No fonts match "${escapeHtml(query)}"</div>`;
  }

  list.innerHTML = html;

  list.querySelectorAll<HTMLElement>('[data-font-name]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const fontName = btn.getAttribute('data-font-name');
      if (fontName) {
        applyFontFamily(fontName, activeFontScope);
        closeFontDropdown();
      }
    });
  });
}

function openFontDropdown() {
  const dd = $('adg-ed-font-dropdown');
  const btn = $('adg-ed-font-family-btn');
  if (!dd || !btn) return;
  renderFontList();
  dd.classList.remove('hidden');
  btn.setAttribute('aria-expanded', 'true');
  const input = $('adg-ed-font-search') as HTMLInputElement | null;
  if (input) {
    input.value = '';
    setTimeout(() => input.focus(), 50);
  }
}

function closeFontDropdown() {
  const dd = $('adg-ed-font-dropdown');
  const btn = $('adg-ed-font-family-btn');
  if (dd) dd.classList.add('hidden');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function toggleFontDropdown() {
  const dd = $('adg-ed-font-dropdown');
  if (dd?.classList.contains('hidden')) {
    openFontDropdown();
  } else {
    closeFontDropdown();
  }
}

function openTypographyModal() {
  const modal = $('adg-ed-typography-modal');
  if (!modal || !doc) return;
  modalDraftTypography = getDocTypography();

  const hSel = $('adg-typo-heading-font') as HTMLSelectElement | null;
  const bSel = $('adg-typo-body-font') as HTMLSelectElement | null;
  const sizeSel = $('adg-typo-base-size') as HTMLSelectElement | null;
  const lhSel = $('adg-typo-line-height') as HTMLSelectElement | null;
  const pSel = $('adg-typo-para-spacing') as HTMLSelectElement | null;
  const trkSel = $('adg-typo-letter-spacing') as HTMLSelectElement | null;

  if (hSel) hSel.value = modalDraftTypography.headingFont || '';
  if (bSel) bSel.value = modalDraftTypography.bodyFont || '';
  if (sizeSel) sizeSel.value = modalDraftTypography.baseFontSize || '11pt';
  if (lhSel) lhSel.value = modalDraftTypography.lineHeight || '1.6';
  if (pSel) pSel.value = modalDraftTypography.paragraphSpacing || '10pt';
  if (trkSel) trkSel.value = modalDraftTypography.letterSpacing || 'normal';

  renderTypographyPreview();
  modal.classList.remove('hidden');
}

function closeTypographyModal() {
  $('adg-ed-typography-modal')?.classList.add('hidden');
}

function renderTypographyPreview() {
  const h1 = $('adg-typo-preview-h1');
  const h2 = $('adg-typo-preview-h2');
  const p = $('adg-typo-preview-p');
  const box = $('adg-typo-preview-box');
  if (!box) return;

  const hStack = resolveFontStack(modalDraftTypography.headingFont) || 'inherit';
  const bStack = resolveFontStack(modalDraftTypography.bodyFont) || 'inherit';

  if (h1) {
    h1.style.fontFamily = hStack;
    h1.style.letterSpacing = modalDraftTypography.letterSpacing;
  }
  if (h2) {
    h2.style.fontFamily = hStack;
    h2.style.letterSpacing = modalDraftTypography.letterSpacing;
  }
  if (p) {
    p.style.fontFamily = bStack;
    p.style.fontSize = modalDraftTypography.baseFontSize;
    p.style.lineHeight = modalDraftTypography.lineHeight;
    p.style.marginBottom = modalDraftTypography.paragraphSpacing;
    p.style.letterSpacing = modalDraftTypography.letterSpacing;
  }

  // Update active preset card highlight if any
  document.querySelectorAll<HTMLElement>('[data-typo-preset]').forEach((card) => {
    const id = card.getAttribute('data-typo-preset');
    const preset = FONT_PAIRING_PRESETS.find((pr) => pr.id === id);
    const match = preset && preset.headingFont === modalDraftTypography.headingFont && preset.bodyFont === modalDraftTypography.bodyFont;
    card.classList.toggle('is-active', !!match);
    const check = card.querySelector('.adg-typo-preset-check');
    if (check) check.classList.toggle('hidden', !match);
  });
}

function applyTypographyOptions(typo: Required<TypographyOptions>) {
  if (!doc) return;
  syncEditsFromDOM();
  pushHistory();
  if (!doc.metadata) doc.metadata = {} as any;
  doc.metadata.typography = { ...typo };
  renderCanvas();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  updateFontFamilyLabel();
  closeTypographyModal();
  if ($('adg-ed-tab-inspector')?.classList.contains('active')) renderInspector();
}

function syncPageSetupSelects(): void {
  const curSetup = getPageSetup();
  const sizeSelect = $('adg-ed-page-size') as HTMLSelectElement | null;
  if (sizeSelect) sizeSelect.value = curSetup.size || 'A4';
  const marginsSelect = $('adg-ed-page-margins') as HTMLSelectElement | null;
  if (marginsSelect) marginsSelect.value = curSetup.margins || 'normal';
  const styleSelect = $('adg-ed-doc-style') as HTMLSelectElement | null;
  const currentStyle = doc?.metadata?.style || payload?.style || 'professional';
  if (styleSelect) styleSelect.value = currentStyle;
  updateEditorPresetCards(currentStyle);
}

function applySnapshot(snap: any) {
  if (!doc) return;
  doc.metadata = snap.metadata;
  if (snap.pageSetup) setPageSetup(snap.pageSetup);
  if (snap.options && payload) {
    payload.options = { ...snap.options };
    syncToggleButtons();
  }
  doc.sections = snap.sections;
  syncPageSetupSelects();
  renderCanvas();
  renderOutline();
  updateWords();
  saveToStorage();
}

function updateHistoryButtons() {
  const undoBtn = $('adg-ed-undo') as HTMLButtonElement | null;
  const redoBtn = $('adg-ed-redo') as HTMLButtonElement | null;
  if (undoBtn) undoBtn.disabled = !history.undo.length;
  if (redoBtn) redoBtn.disabled = !history.redo.length;
  syncFormatButtons();
}

function applyHistoryEntry(entry: any) {
  if (!entry) return;
  const snap = entry.snap || entry;
  applySnapshot(snap);
  if (entry.caret) {
    restoreCaret(entry.caret);
  } else {
    focusEditBlock(lastFocusedSel);
  }
}

function undo() {
  if (!doc || !history.undo.length) return;
  syncEditsFromDOM();
  history.redo.push({ snap: cloneDocForHistory(), caret: captureCaret() });
  const prev = history.undo.pop();
  applyHistoryEntry(prev);
  updateHistoryButtons();
}

function redo() {
  if (!doc || !history.redo.length) return;
  syncEditsFromDOM();
  history.undo.push({ snap: cloneDocForHistory(), caret: captureCaret() });
  const next = history.redo.pop();
  applyHistoryEntry(next);
  updateHistoryButtons();
}

// ---- Model helpers ----
function stripRich(html: string): string {
  const div = document.createElement('div');
  div.innerHTML = html;
  return (div.textContent || '').replace(/\s+/g, ' ').trim();
}

function currentBlockType(s: any): string | null {
  if (s.type === 'heading') return `heading${s.level || 1}`;
  if (['paragraph', 'bullet_list', 'numbered_list', 'quote', 'code_block'].includes(s.type)) return s.type;
  return null;
}

// ---- Formatting toolbar state (reflects the block under the caret) ----
const TEXT_ALIGNS = ['left', 'center', 'right', 'justify'] as const;
type TextAlign = (typeof TEXT_ALIGNS)[number];

/** The section index the toolbar should act on: the caret's block, else the last focused one. */
function toolbarTargetIndex(): number {
  const sel = window.getSelection();
  if (sel && sel.rangeCount) {
    const node = sel.anchorNode;
    const el = node ? (node.nodeType === 1 ? (node as HTMLElement) : node.parentElement) : null;
    const block = el?.closest?.<HTMLElement>('[data-sel]');
    const raw = block?.getAttribute('data-sel');
    if (raw !== null && raw !== undefined && raw !== '-1') {
      const idx = Number(raw);
      if (Number.isFinite(idx) && idx >= 0) return idx;
    }
  }
  return lastFocusedSel;
}

/** Push aria-pressed onto the block + alignment buttons for the current block. */
function syncFormatButtons(): void {
  const idx = toolbarTargetIndex();
  const section: any = idx >= 0 ? doc?.sections?.[idx] : null;
  const type = section ? currentBlockType(section) : null;
  const align: string = section && TEXT_ALIGNS.includes(section.align as TextAlign) ? section.align : '';
  document.querySelectorAll<HTMLButtonElement>('.adg-fmt-group [data-block]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(!!section && btn.getAttribute('data-block') === type));
    // Nothing to format until the caret is inside a block — no dead clicks.
    btn.disabled = !section;
  });
  document.querySelectorAll<HTMLButtonElement>('.adg-fmt-group [data-align]').forEach((btn) => {
    const value = btn.getAttribute('data-align') || '';
    // "Left" is the template default, so an unaligned block reports as left.
    btn.setAttribute('aria-pressed', String(value === (align || 'left')));
    btn.disabled = !section;
  });

  try {
    $('adg-ed-bold')?.setAttribute('aria-pressed', String(document.queryCommandState('bold')));
    $('adg-ed-italic')?.setAttribute('aria-pressed', String(document.queryCommandState('italic')));
    $('adg-ed-underline')?.setAttribute('aria-pressed', String(document.queryCommandState('underline')));
    $('adg-ed-strike')?.setAttribute('aria-pressed', String(document.queryCommandState('strikeThrough')));
  } catch {
    // ignore in environments without queryCommandState
  }
  updateFontFamilyLabel();
}

/** Align the block under the caret (or clear the override back to the default). */
function applyTextAlign(value: string): void {
  if (!doc) return;
  const idx = toolbarTargetIndex();
  const section: any = idx >= 0 ? doc.sections[idx] : null;
  if (!section) return;
  if (!TEXT_ALIGNS.includes(value as TextAlign)) return;
  syncEditsFromDOM();
  pushHistory();
  if (value === 'left') delete section.align; // template default — keep documents clean
  else section.align = value as TextAlign;
  renderCanvas();
  renderOutline();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  focusEditBlock(idx);
  syncFormatButtons();
}

// ---- Rendering ----
function styleClass(): string {
  return `adg-template-${doc?.metadata?.style || 'professional'}`;
}

function marginClass(): string {
  const m = getPageSetup().margins;
  return m === 'normal' ? '' : ` adg-margins-${m}`;
}

function pageSetupVarsStr(): string {
  const d = pageDimsMm();
  return `--adg-page-w:${d.w}mm; --adg-page-h:${d.h}mm;`;
}

function renderCanvas() {
  const canvas = $('adg-ed-canvas');
  if (!canvas || !doc) return;
  const wrap = $('adg-ed-canvas-wrap');
  const prevScrollTop = wrap ? wrap.scrollTop : 0;
  const prevHeight = canvas.offsetHeight;
  if (prevHeight > 0) {
    canvas.style.minHeight = `${prevHeight}px`;
  }
  setActiveMetrics(getContentMetrics(styleClass()));
  const o = {
    toc: !!payload?.options?.toc,
    cover: !!payload?.options?.cover,
    tocOptions: getDocTocOptions(),
  };
  const { pages, coverCount, tocCount } = buildEditorPages(doc, o);
  const frontCount = coverCount + tocCount;
  const hf = getDocHeaderFooterOptions();
  const numbering = getPageNumbering(doc, pages.length, frontCount);
  lastPageGeometry = { total: pages.length, front: frontCount };
  lastLayoutSig = getLayoutSignature(pages);
  canvas.innerHTML = '';
  pages.forEach((pageHTML, idx) => {
    const shell = document.createElement('div');
    shell.className = `adg-page ${styleClass()} adg-doc${marginClass()}${idx < coverCount ? ' adg-cover' : ''}`;
    shell.setAttribute('data-page', String(idx + 1));
    shell.setAttribute('lang', docLang(doc));
    shell.style.cssText = `${pageSetupVarsStr()} ${getDocTypographyVars(doc)}`;
    shell.innerHTML = pageHTML;

    // Page action buttons pill at top right of canvas page
    const pageActions = document.createElement('div');
    pageActions.className = 'adg-page-actions';
    pageActions.setAttribute('contenteditable', 'false');
    pageActions.innerHTML = `
      <button type="button" class="adg-page-act-btn" data-page-act="add" data-page-idx="${idx}" title="Add page after page ${idx + 1}">
        <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        <span>Page</span>
      </button>
      <button type="button" class="adg-page-act-btn" data-page-act="dup" data-page-idx="${idx}" title="Duplicate page ${idx + 1}">
        <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
        <span>Duplicate</span>
      </button>
      <button type="button" class="adg-page-act-btn adg-page-act-btn--del" data-page-idx="${idx}" data-page-act="del" title="Delete page ${idx + 1}">
        <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
        <span>Delete</span>
      </button>
    `;
    shell.appendChild(pageActions);

    if (idx >= frontCount) {
      const isFirstBody = idx === frontCount;
      const showH = hf.showHeader && (!hf.differentFirstPage || !isFirstBody);
      const header = document.createElement('div');
      header.className = `adg-header adg-header-${hf.headerAlign || 'right'}${showH ? '' : ' adg-header--subtle'}`;
      header.innerHTML = `<div class="adg-header-content" contenteditable="true" spellcheck="false" data-header="true" placeholder="Header text…">${escapeHtml(hf.headerText || '')}</div>`;
      shell.insertBefore(header, shell.firstChild);

      const footer = document.createElement('div');
      footer.className = `adg-footer${!hf.footerText ? ' adg-footer-center' : ''}`;
      const footerNote = `<div class="adg-footer-note" contenteditable="true" spellcheck="false" data-footer="true" placeholder="Footer note…">${escapeHtml(hf.footerText || '')}</div>`;
      footer.innerHTML = `${footerNote}`;
      shell.appendChild(footer);
    }
    // Page number anchor (independent of header/footer text). Rendered for
    // front-matter pages too when the numbering range explicitly includes them.
    const numHtml = pageNumberHtml(numbering[idx]);
    if (numHtml) shell.insertAdjacentHTML('beforeend', numHtml);
    canvas.appendChild(shell);
  });
  canvas.style.minHeight = '';
  if (wrap && prevScrollTop > 0) {
    wrap.scrollTop = prevScrollTop;
  }
  renderThumbs();
  updatePageIndicator();
  applyZoom();
  if (findQuery) runFind(findQuery);
  // Re-apply the image selection highlight after a DOM rebuild (reflow).
  if (selectedImageSel >= 0) {
    const wrap = canvas.querySelector<HTMLElement>(`.adg-image-wrap[data-sel="${selectedImageSel}"]`);
    if (wrap) wrap.classList.add('adg-img-selected');
    else selectedImageSel = -1;
  }
}

// ---- Page thumbnails (sidebar, Pages tab) ----
function renderThumbs() {
  const thumbs = $('adg-ed-thumbs');
  if (!thumbs) return;
  const canvas = $('adg-ed-canvas');
  const pages = canvas ? Array.from(canvas.querySelectorAll('.adg-page')) : [];
  const dims = pageDimsMm();
  const pageW = mmToPx(dims.w);
  const pageH = mmToPx(dims.h);
  const targetW = 150;
  const scale = targetW / pageW;
  thumbs.innerHTML = '';
  pages.forEach((pageEl, idx) => {
    const thumb = document.createElement('div');
    thumb.className = 'adg-ed-thumb' + (idx === activePage ? ' active' : '');
    thumb.dataset.page = String(idx + 1);
    thumb.setAttribute('tabindex', '0');
    thumb.setAttribute('role', 'button');
    thumb.setAttribute('aria-label', `Page ${idx + 1}`);

    const frame = document.createElement('span');
    frame.className = 'adg-ed-thumb-frame';
    frame.style.width = `${targetW}px`;
    frame.style.height = `${Math.round(pageH * scale)}px`;
    const clone = pageEl.cloneNode(true) as HTMLElement;
    clone.classList.remove('adg-ed-active-page');
    clone.setAttribute('contenteditable', 'false');
    clone.querySelectorAll('[contenteditable]').forEach((el) => el.setAttribute('contenteditable', 'false'));
    clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    clone.querySelectorAll('[data-header], [data-footer], [data-sel], [data-path], [data-cover]').forEach((el) => {
      el.removeAttribute('data-header');
      el.removeAttribute('data-footer');
      el.removeAttribute('data-sel');
      el.removeAttribute('data-path');
      el.removeAttribute('data-cover');
    });
    clone.querySelectorAll('.adg-page-actions').forEach((el) => el.remove());
    clone.style.transform = `scale(${scale})`;
    clone.style.transformOrigin = 'top left';
    clone.style.position = 'absolute';
    clone.style.top = '0';
    clone.style.left = '0';
    frame.appendChild(clone);

    const num = document.createElement('span');
    num.className = 'adg-ed-thumb-num';
    num.textContent = String(idx + 1);

    const thumbActions = document.createElement('div');
    thumbActions.className = 'adg-ed-thumb-actions';
    thumbActions.innerHTML = `
      <button type="button" class="adg-thumb-act" data-page-act="add" data-page-idx="${idx}" title="Add page after page ${idx + 1}">
        <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
      </button>
      <button type="button" class="adg-thumb-act" data-page-act="dup" data-page-idx="${idx}" title="Duplicate page ${idx + 1}">
        <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
      </button>
      <button type="button" class="adg-thumb-act adg-thumb-act-del" data-page-act="del" data-page-idx="${idx}" title="Delete page ${idx + 1}">
        <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
      </button>
    `;

    thumb.appendChild(frame);
    thumb.appendChild(num);
    thumb.appendChild(thumbActions);
    thumbs.appendChild(thumb);
  });
}

// ---- Page Operations (Add, Duplicate, Delete) ----
function getPageSectionIndices(pageIdx: number): number[] {
  const canvas = $('adg-ed-canvas');
  if (!canvas) return [];
  const pages = canvas.querySelectorAll<HTMLElement>('.adg-page');
  if (pageIdx < 0 || pageIdx >= pages.length) return [];
  const pageEl = pages[pageIdx];
  const nodes = pageEl.querySelectorAll<HTMLElement>('[data-sel]');
  const out: number[] = [];
  nodes.forEach((n) => {
    const v = Number(n.getAttribute('data-sel'));
    if (!Number.isNaN(v) && v >= 0 && !out.includes(v)) out.push(v);
  });
  return out.sort((a, b) => a - b);
}

function addPage(afterPageIdx: number) {
  if (!doc) return;
  syncEditsFromDOM();
  pushHistory();
  const selIndices = getPageSectionIndices(afterPageIdx);
  let insertAt = doc.sections.length;
  if (selIndices.length > 0) {
    insertAt = Math.max(...selIndices) + 1;
  }
  const newBreak: DocSection = { type: 'page_break' };
  const newPara: DocSection = { type: 'paragraph', content: 'New page paragraph text...' };
  doc.sections.splice(insertAt, 0, newBreak, newPara);
  renderCanvas();
  renderOutline();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  focusEditBlock(insertAt + 1);
}

function duplicatePage(pageIdx: number) {
  if (!doc) return;
  syncEditsFromDOM();
  pushHistory();
  const selIndices = getPageSectionIndices(pageIdx);
  if (selIndices.length === 0) {
    addPage(pageIdx);
    return;
  }
  const minIdx = Math.min(...selIndices);
  const maxIdx = Math.max(...selIndices);
  const clonedSections: DocSection[] = JSON.parse(
    JSON.stringify(doc.sections.slice(minIdx, maxIdx + 1))
  ).filter((s: DocSection) => s.type !== 'page_break');

  const insertAt = maxIdx + 1;
  doc.sections.splice(insertAt, 0, { type: 'page_break' }, ...clonedSections);
  renderCanvas();
  renderOutline();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  focusEditBlock(insertAt + 1);
}

function deletePage(pageIdx: number) {
  if (!doc) return;
  const canvas = $('adg-ed-canvas');
  const totalPages = canvas ? canvas.querySelectorAll('.adg-page').length : 1;
  if (totalPages <= 1) {
    return;
  }
  syncEditsFromDOM();
  pushHistory();
  const coverCount = payload?.options?.cover ? 1 : 0;
  const tocCount = payload?.options?.toc ? 1 : 0;
  const frontCount = coverCount + tocCount;

  if (pageIdx < coverCount) {
    if (payload && payload.options) payload.options.cover = false;
  } else if (pageIdx < frontCount) {
    if (payload && payload.options) payload.options.toc = false;
  } else {
    const selIndices = getPageSectionIndices(pageIdx);
    if (selIndices.length > 0) {
      const minIdx = Math.min(...selIndices);
      const count = Math.max(...selIndices) - minIdx + 1;
      doc.sections.splice(minIdx, count);
      if (doc.sections.length === 0) {
        doc.sections.push({ type: 'paragraph', content: 'Type your document text here...' });
      }
    }
  }
  renderCanvas();
  renderOutline();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
}

// ---- Inline Inserter Control ----
let activeInsertTargetIdx = -1;

function insertBlockAt(idx: number, type: string) {
  if (!doc) return;
  syncEditsFromDOM();
  pushHistory();
  let newSec: DocSection;
  switch (type) {
    case 'h1': newSec = { type: 'heading', level: 1, content: 'New Heading 1' }; break;
    case 'h2': newSec = { type: 'heading', level: 2, content: 'New Heading 2' }; break;
    case 'h3': newSec = { type: 'heading', level: 3, content: 'New Heading 3' }; break;
    case 'bullet_list': newSec = { type: 'bullet_list', items: ['First list item', 'Second list item'] }; break;
    case 'numbered_list': newSec = { type: 'numbered_list', items: ['First step', 'Second step'] }; break;
    case 'quote': newSec = { type: 'quote', content: 'Important note or citation...' }; break;
    case 'table': newSec = { type: 'table', headers: ['Header 1', 'Header 2', 'Header 3'], rows: [['Data 1', 'Data 2', 'Data 3'], ['Data 4', 'Data 5', 'Data 6']] }; break;
    case 'page_break': newSec = { type: 'page_break' }; break;
    case 'paragraph':
    default:
      newSec = { type: 'paragraph', content: 'New paragraph text...' };
      break;
  }
  const pos = Math.max(0, Math.min(doc.sections.length, idx));
  doc.sections.splice(pos, 0, newSec);
  renderCanvas();
  renderOutline();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  focusEditBlock(pos, true);
  $('adg-ed-inserter-menu')?.classList.add('hidden');
  $('adg-ed-inserter-line')?.classList.add('hidden');
}

function setActivePage(idx: number) {
  activePage = idx;
  const canvas = $('adg-ed-canvas');
  if (canvas) {
    canvas.querySelectorAll('.adg-page').forEach((p, i) => {
      p.classList.toggle('adg-ed-active-page', i === idx);
    });
  }
  const thumbs = $('adg-ed-thumbs');
  if (thumbs) {
    thumbs.querySelectorAll<HTMLElement>('.adg-ed-thumb').forEach((t, i) => {
      t.classList.toggle('active', i === idx);
    });
    const active = thumbs.querySelector<HTMLElement>('.adg-ed-thumb.active');
    active?.scrollIntoView({ block: 'nearest' });
  }
  updatePageIndicator();
}

function updatePageIndicator() {
  const ind = $('adg-ed-page-ind');
  const canvas = $('adg-ed-canvas');
  if (ind && canvas) {
    const total = canvas.querySelectorAll('.adg-page').length;
    ind.textContent = total ? `Page ${activePage + 1} of ${total}` : '';
  }
  const pagesCount = $('adg-ed-pages-count');
  if (pagesCount && canvas) pagesCount.textContent = String(canvas.querySelectorAll('.adg-page').length);
}

function updateActivePageFromScroll() {
  const wrap = $('adg-ed-canvas-wrap');
  const canvas = $('adg-ed-canvas');
  if (!wrap || !canvas) return;
  const pages = Array.from(canvas.querySelectorAll('.adg-page'));
  if (!pages.length) return;
  const wrapRect = wrap.getBoundingClientRect();
  const threshold = wrapRect.top + wrap.clientHeight * 0.35;
  let active = 0;
  pages.forEach((p, i) => {
    const r = p.getBoundingClientRect();
    if (r.top <= threshold) active = i;
  });
  setActivePage(active);
}

// ---- Zoom ----
function applyZoom() {
  const canvas = $('adg-ed-canvas');
  if (canvas) canvas.style.zoom = String(zoom);
}

function setZoom(z: number) {
  zoom = Math.max(0.25, Math.min(1.6, z));
  applyZoom();
  const label = $('adg-ed-zoom-label');
  if (label) label.textContent = `${Math.round(zoom * 100)}%`;
}

function fitEdToWidth() {
  const wrap = $('adg-ed-canvas-wrap');
  if (!wrap) return;
  const padding = typeof window !== 'undefined' && window.innerWidth <= 640 ? 16 : 48;
  const availW = Math.max(80, wrap.clientWidth - padding);
  const dims = pageDimsMm();
  const pageW = mmToPx(dims.w) || 794;
  const target = availW / pageW;
  setZoom(Math.max(0.25, Math.min(1.2, target)));
}

function toggleEdSidebar(force?: boolean) {
  const sidebar = $('adg-ed-sidebar');
  const toggleBtn = $('adg-ed-sidebar-toggle');
  if (!sidebar) return;
  const isOpen = force !== undefined ? force : !sidebar.classList.contains('open');
  sidebar.classList.toggle('open', isOpen);
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(isOpen));
}

// ---- Outline ----
function renderOutline() {
  const listEl = $('adg-ed-outline');
  const countEl = $('adg-ed-outline-count');
  if (!listEl || !doc) return;
  const headings = doc.sections.filter((s) => s.type === 'heading');
  if (!headings.length) {
    listEl.innerHTML = '<div class="adg-ed-outline-item" style="color:var(--color-mute);cursor:default">No headings yet</div>';
    if (countEl) countEl.textContent = '';
    return;
  }
  listEl.innerHTML = renderOutlineNodes(buildOutlineTree(doc.sections), false);
  if (countEl) countEl.textContent = String(headings.length);
}

function updateWords() {
  const el = $('adg-ed-words');
  if (el && doc) el.textContent = `${countDocWords(doc).toLocaleString()} words`;
  // Keep the shared header's document title in sync with inline title edits.
  if (doc) setDocTitle(doc.metadata?.title || 'Untitled Document');
}

// ---- Syncing the DOM back into the model (fragment-aware across pages) ----
function syncEditsFromDOM() {
  if (!doc) return;
  const canvas = $('adg-ed-canvas');
  if (!canvas) return;
  unwrapFindMarks();

  // Cover page fields → metadata (title / subtitle / author / date).
  canvas.querySelectorAll<HTMLElement>('[data-cover]').forEach((el) => {
    const field = el.getAttribute('data-cover');
    if (!field || !doc) return;
    const val = el.innerText.trim();
    if (field === 'title') doc.metadata.title = val || 'Untitled Document';
    else if (field === 'subtitle') doc.metadata.subtitle = val;
    else if (field === 'author') doc.metadata.author = val;
    else if (field === 'date') doc.metadata.date = val;
  });

  // Header / footer fields → metadata.headerFooter
  const headerInput = canvas.querySelector<HTMLElement>('[data-header="true"]');
  if (headerInput) {
    const val = headerInput.innerText.trim();
    if (!doc.metadata.headerFooter) {
      doc.metadata.headerFooter = normalizeHeaderFooterOptions(null, doc.metadata.title);
    }
    doc.metadata.headerFooter.headerText = val;
    if (val) doc.metadata.headerFooter.showHeader = true;
  }
  const footerInput = canvas.querySelector<HTMLElement>('[data-footer="true"]');
  if (footerInput) {
    const val = footerInput.innerText.trim();
    if (!doc.metadata.headerFooter) {
      doc.metadata.headerFooter = normalizeHeaderFooterOptions(null, doc.metadata.title);
    }
    doc.metadata.headerFooter.footerText = val;
  }

  // TOC entry labels → rename the referenced heading (label text only; the
  // leading number and page number stay computed by the engine). This MUST run
  // AFTER the [data-sel] groups loop below so a label edit wins over the body
  // heading DOM (which is unedited and would otherwise overwrite the rename).
  const groups = new Map<string, HTMLElement[]>();
  canvas.querySelectorAll<HTMLElement>('[data-sel]').forEach((block) => {
    const sel = block.getAttribute('data-sel');
    if (!sel) return;
    if (!groups.has(sel)) groups.set(sel, []);
    groups.get(sel)!.push(block);
  });
  groups.forEach((blocks, selStr) => {
    const sorted = blocks.sort(
      (a, b) => Number(a.getAttribute('data-frag') || 0) - Number(b.getAttribute('data-frag') || 0)
    );
    if (selStr === '-1') {
      const title = sorted[0].querySelector<HTMLElement>('[contenteditable][data-path="title"]');
      const sub = sorted[0].querySelector<HTMLElement>('[contenteditable][data-path="subtitle"]');
      if (title) doc.metadata.title = title.innerText.trim();
      if (sub) doc.metadata.subtitle = sub.innerText.trim();
      return;
    }
    const idx = Number(selStr);
    const section = doc.sections[idx];
    if (!section) return;
    const kind = section.type;
    if (kind === 'heading' || kind === 'paragraph' || kind === 'quote') {
      const html = sorted.map((b) => b.innerHTML.trim()).join(' ');
      if (hasInlineFormatting(html)) {
        section.rich = html;
        section.content = stripRich(html);
      } else {
        section.content = stripRich(html);
        delete (section as any).rich;
      }
    } else if (kind === 'semantic_label') {
      section.label = sorted[0].innerText.trim();
    } else if (kind === 'code_block' || kind === 'diagram') {
      section.content = sorted
        .map((b) => (b.innerText || '').replace(/^\n+|\n+$/g, ''))
        .join('\n');
    } else if (kind === 'bullet_list' || kind === 'numbered_list') {
      const items = sorted
        .flatMap((b) => Array.from(b.querySelectorAll<HTMLElement>('li')))
        .map((li) => li.innerHTML.trim())
        .filter((x) => x);
      const texts = sorted
        .flatMap((b) => Array.from(b.querySelectorAll<HTMLElement>('li')))
        .map((li) => li.innerText.trim())
        .filter(Boolean);
      if (items.some(hasInlineFormatting)) {
        section.richItems = items;
        section.items = items.map(stripRich).filter(Boolean);
      } else {
        section.items = texts;
        delete (section as any).richItems;
      }
    } else if (kind === 'table') {
      const first = sorted[0];
      const thEls = Array.from(first.querySelectorAll<HTMLElement>('thead th'));
      const headers = thEls.map((c) => {
        const clone = c.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('.adg-col-resize-handle').forEach((h) => h.remove());
        return clone.innerText.trim();
      });
      const richHeaders = thEls.map((c) => {
        const clone = c.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('.adg-col-resize-handle').forEach((h) => h.remove());
        return clone.innerHTML.trim();
      });

      const rows: string[][] = [];
      const richRows: string[][] = [];
      sorted.forEach((b) => {
        b.querySelectorAll<HTMLElement>('tbody tr').forEach((tr) => {
          const cells = Array.from(tr.querySelectorAll<HTMLElement>('td'));
          rows.push(cells.map((c) => c.innerText.trim()));
          richRows.push(cells.map((c) => c.innerHTML.trim()));
        });
      });

      section.headers = headers;
      section.rows = rows;
      if (richHeaders.some(hasInlineFormatting)) {
        (section as any).richHeaders = richHeaders;
      } else {
        delete (section as any).richHeaders;
      }
      if (richRows.some((r) => r.some(hasInlineFormatting))) {
        (section as any).richRows = richRows;
      } else {
        delete (section as any).richRows;
      }
    }
  });

  // Editable TOC entry labels → keep non-overridden entry titles synchronized with body headings
  if (doc?.metadata) {
    if (!doc.metadata.tocOptions) {
      doc.metadata.tocOptions = resolveTocOptions(doc, payload?.options?.tocOptions);
    }
    if (!doc.metadata.tocOptions.entries) {
      doc.metadata.tocOptions.entries = [];
    }

    // Keep entry.sourceHeadingText and non-overridden entry.title in sync with updated body headings
    (doc.metadata.tocOptions.entries || []).forEach((entry) => {
      if (entry.isManual) return;
      if (typeof entry.sourceSectionIdx === 'number' && entry.sourceSectionIdx >= 0 && entry.sourceSectionIdx < doc.sections.length) {
        const sec = doc.sections[entry.sourceSectionIdx];
        if (sec && sec.type === 'heading') {
          entry.sourceHeadingText = sec.content;
          if (!entry.customTitle) {
            entry.title = stripHeadingNumber(sec.content || '');
          }
        }
      }
    });
  }
}

// ---- Block conversion (block-style select) ----
function convertSection(sel: number, target: string) {
  if (!doc) return;
  const section = doc.sections[sel];
  if (!section) return;
  syncEditsFromDOM();
  pushHistory();
  const text = plainSectionText(section);
  let converted: any;
  if (target === 'paragraph') converted = { type: 'paragraph', content: text };
  else if (target === 'heading1') converted = { type: 'heading', content: stripHeadingNumber(text), level: 1 };
  else if (target === 'heading2') converted = { type: 'heading', content: stripHeadingNumber(text), level: 2 };
  else if (target === 'heading3') converted = { type: 'heading', content: stripHeadingNumber(text), level: 3 };
  else if (target === 'bullet_list') converted = { type: 'bullet_list', items: sentenceItems(text) };
  else if (target === 'numbered_list') converted = { type: 'numbered_list', items: sentenceItems(text) };
  else if (target === 'quote') converted = { type: 'quote', content: text };
  else if (target === 'code_block') converted = { type: 'code_block', content: text };
  else return;
  // Changing the block type must not silently drop the block's alignment.
  if (section.align) converted.align = section.align;
  doc.sections[sel] = converted;
  renderCanvas();
  renderOutline();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  focusEditBlock(sel);
  syncFormatButtons();
}

// ---- Split / merge ----
function setSectionHTML(section: any, html: string) {
  if (hasInlineFormatting(html)) {
    section.rich = html;
    section.content = stripRich(html);
  } else {
    section.content = stripRich(html);
    delete section.rich;
  }
}

function splitSectionAtCaret(inner: HTMLElement, idx: number) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !doc) return;
  const range = sel.getRangeAt(0);
  if (!range.intersectsNode(inner)) return;
  const section = doc.sections[idx];
  if (!section) return;
  syncEditsFromDOM();
  pushHistory();
  const endRange = document.createRange();
  endRange.selectNodeContents(inner);
  endRange.collapse(false);
  const atEnd = range.collapsed && range.compareBoundaryPoints(Range.END_TO_END, endRange) === 0;
  let after = '';
  if (!atEnd) {
    range.setEnd(endRange.endContainer, endRange.endOffset);
    const div = document.createElement('div');
    div.appendChild(range.extractContents());
    after = div.innerHTML;
  }
  const before = inner.innerHTML;
  setSectionHTML(section, before);
  const newType = atEnd ? 'paragraph' : section.type;
  const newSection: any =
    newType === 'heading'
      ? { type: 'heading', content: stripHeadingNumber(stripRich(after)), level: section.level || 1 }
      : newType === 'quote'
        ? { type: 'quote', content: stripRich(after) }
        : { type: 'paragraph', content: stripRich(after) };
  if (after && hasInlineFormatting(after)) newSection.rich = after;
  doc.sections.splice(idx + 1, 0, newSection);
  renderCanvas();
  renderOutline();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  focusEditBlock(idx + 1, true);
}

function deleteSection(idx: number) {
  if (!doc || idx < 0 || idx >= doc.sections.length) return;
  if (doc.sections.length <= 1) return;
  syncEditsFromDOM();
  pushHistory();
  doc.sections.splice(idx, 1);
  renderCanvas();
  renderOutline();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  focusEditBlock(Math.max(0, idx - 1));
}

function mergeOrDeleteEmptyBlock(inner: HTMLElement, idx: number): boolean {
  return mergeOrDeleteBlockOnBackspace(inner, idx);
}

function mergeOrDeleteBlockOnBackspace(inner: HTMLElement, idx: number): boolean {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !doc) return false;
  const range = sel.getRangeAt(0);
  if (!range.collapsed) return false;

  const startRange = document.createRange();
  startRange.selectNodeContents(inner);
  startRange.collapse(true);
  if (range.compareBoundaryPoints(Range.START_TO_START, startRange) !== 0) return false;

  // At the start of the block (offset 0)
  if (inner.textContent?.trim() === '') {
    deleteSection(idx);
    return true;
  }

  // Not empty, but at offset 0: merge with previous block if previous is a text block
  if (idx <= 0) return false;
  const prevSec: any = doc.sections[idx - 1];
  const curSec: any = doc.sections[idx];
  if (!prevSec || !curSec) return false;

  const prevIsText = prevSec.type === 'paragraph' || prevSec.type === 'quote' || prevSec.type === 'heading';
  const curIsText = curSec.type === 'paragraph' || curSec.type === 'quote';
  if (prevIsText && curIsText) {
    syncEditsFromDOM();
    pushHistory();
    const prevText = prevSec.content || '';
    const prevRich = prevSec.rich || escapeHtml(prevText);
    const curText = curSec.content || '';
    const curRich = curSec.rich || escapeHtml(curText);

    prevSec.content = prevText + curText;
    if (prevSec.rich || curSec.rich) {
      prevSec.rich = prevRich + curRich;
    }
    doc.sections.splice(idx, 1);

    renderCanvas();
    renderOutline();
    updateWords();
    updateHistoryButtons();
    saveToStorage();

    // Focus previous block at the exact merge boundary
    const canvas = $('adg-ed-canvas');
    const block = canvas?.querySelector<HTMLElement>(`[data-sel="${idx - 1}"]`);
    const editable = block?.hasAttribute('contenteditable') ? block : block?.querySelector<HTMLElement>('[contenteditable]');
    if (editable) {
      editable.focus({ preventScroll: true });
      setCaretOffset(editable, prevText.length);
      ensureCaretOrElementVisible(editable);
    }
    return true;
  }
  return false;
}

// ---- Focus + caret ----
function placeCursorAtStart(el: HTMLElement) {
  try {
    if (!el.hasChildNodes()) {
      el.appendChild(document.createElement('br'));
    }
    const r = document.createRange();
    r.setStart(el, 0);
    r.collapse(true);
    const s = window.getSelection();
    if (s) {
      s.removeAllRanges();
      s.addRange(r);
    }
  } catch {
    // ignore
  }
}

function placeCursorAtEnd(el: HTMLElement) {
  try {
    if (!el.hasChildNodes()) {
      el.appendChild(document.createElement('br'));
    }
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const s = window.getSelection();
    if (s) {
      s.removeAllRanges();
      s.addRange(r);
    }
  } catch {
    // ignore
  }
}

function ensureCaretOrElementVisible(el: HTMLElement) {
  const wrap = $('adg-ed-canvas-wrap');
  if (!wrap || !el) return;

  let targetRect: DOMRect | null = null;
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) {
    const range = sel.getRangeAt(0);
    const rects = range.getClientRects();
    if (rects.length > 0 && rects[0].height > 0) {
      targetRect = rects[0];
    }
  }
  if (!targetRect || (targetRect.width === 0 && targetRect.height === 0)) {
    targetRect = el.getBoundingClientRect();
  }

  const wrapRect = wrap.getBoundingClientRect();
  const topThreshold = wrapRect.top + 50;
  const bottomThreshold = wrapRect.bottom - 70;

  if (targetRect.top < topThreshold) {
    wrap.scrollTop += targetRect.top - topThreshold;
  } else if (targetRect.bottom > bottomThreshold) {
    wrap.scrollTop += targetRect.bottom - bottomThreshold;
  }
}

function textOffset(root: Node, node: Node, offset: number): number {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let total = 0;
  let cur: Node | null;
  while ((cur = walker.nextNode())) {
    if (cur === node) return total + offset;
    total += (cur.nodeValue || '').length;
  }
  return total;
}

function setCaretOffset(root: HTMLElement, offset: number) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  let target: Node | null = null;
  let targetOffset = 0;
  let cur: Node | null;
  while ((cur = walker.nextNode())) {
    const len = (cur.nodeValue || '').length;
    if (remaining <= len) {
      target = cur;
      targetOffset = remaining;
      break;
    }
    remaining -= len;
  }
  if (!target) {
    placeCursorAtEnd(root);
    return;
  }
  const range = document.createRange();
  range.setStart(target, targetOffset);
  range.collapse(true);
  const s = window.getSelection();
  if (s) {
    s.removeAllRanges();
    s.addRange(range);
  }
}

function focusEditBlock(sel: number, atStart: boolean = false) {
  const canvas = $('adg-ed-canvas');
  if (!canvas) return;
  const block = canvas.querySelector<HTMLElement>(`[data-sel="${sel}"]`);
  if (!block) return;
  if (sel === -1) {
    const t = block.querySelector<HTMLElement>('[contenteditable][data-path="title"]');
    if (t) {
      t.focus({ preventScroll: true });
      if (atStart) placeCursorAtStart(t);
      else placeCursorAtEnd(t);
      ensureCaretOrElementVisible(t);
    }
    return;
  }
  const editable = block.hasAttribute('contenteditable') ? block : block.querySelector<HTMLElement>('[contenteditable]');
  if (editable) {
    editable.focus({ preventScroll: true });
    if (atStart) placeCursorAtStart(editable);
    else placeCursorAtEnd(editable);
    ensureCaretOrElementVisible(editable);
  }
}

function activeEditableInner(): HTMLElement | null {
  const sel = window.getSelection();
  if (sel && sel.rangeCount) {
    const node = sel.anchorNode;
    const el = node && node.nodeType === 1 ? (node as HTMLElement) : node?.parentElement;
    const inner = el?.closest?.('[contenteditable]');
    if (inner && $('adg-ed-canvas')?.contains(inner)) return inner as HTMLElement;
  }
  return lastFocusedEdit;
}

function saveSelection() {
  const sel = window.getSelection();
  if (sel && sel.rangeCount && !sel.isCollapsed) savedRange = sel.getRangeAt(0).cloneRange();
}

function fmtExec(cmd: string, val: string | null = null) {
  const inner = activeEditableInner();
  if (!inner) return;
  inner.focus();
  const sel = window.getSelection();
  if (sel && savedRange && (!sel.rangeCount || sel.isCollapsed)) {
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }
  syncEditsFromDOM();
  pushHistory();
  document.execCommand(cmd, false, val);
  syncEditsFromDOM();
  updateWords();
  scheduleAutosave();
  scheduleReflow();
  syncFormatButtons();
}

function applyHighlight(color = '#fef08a') {
  const inner = activeEditableInner();
  if (!inner) return;
  inner.focus();
  const sel = window.getSelection();
  if (sel && savedRange && (!sel.rangeCount || sel.isCollapsed)) {
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }
  syncEditsFromDOM();
  pushHistory();
  try {
    if (!document.execCommand('hiliteColor', false, color)) {
      document.execCommand('backColor', false, color);
    }
  } catch {
    document.execCommand('backColor', false, color);
  }
  syncEditsFromDOM();
  updateWords();
  scheduleAutosave();
  scheduleReflow();
  syncFormatButtons();
}

function applyFontSize(size: string) {
  if (!size) return;
  const inner = activeEditableInner();
  if (!inner) return;
  inner.focus();
  const sel = window.getSelection();
  if (sel && savedRange && (!sel.rangeCount || sel.isCollapsed)) {
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }
  syncEditsFromDOM();
  pushHistory();
  if (sel && !sel.isCollapsed && sel.rangeCount) {
    document.execCommand('fontSize', false, '7');
    inner.querySelectorAll('font[size="7"]').forEach((f) => {
      const s = document.createElement('span');
      s.style.fontSize = size;
      s.innerHTML = f.innerHTML;
      f.replaceWith(s);
    });
  } else {
    const block = inner.closest<HTMLElement>('[data-sel]');
    if (block) {
      block.style.fontSize = size;
    }
  }
  syncEditsFromDOM();
  updateWords();
  scheduleAutosave();
  scheduleReflow();
}

function applyTextColor(color: string) {
  if (!color) return;
  const inner = activeEditableInner();
  if (!inner) return;
  inner.focus();
  const sel = window.getSelection();
  if (sel && savedRange && (!sel.rangeCount || sel.isCollapsed)) {
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }
  syncEditsFromDOM();
  pushHistory();
  document.execCommand('foreColor', false, color);
  syncEditsFromDOM();
  updateWords();
  scheduleAutosave();
  scheduleReflow();
}

function clearFormatting() {
  const inner = activeEditableInner();
  if (!inner) return;
  inner.focus();
  const sel = window.getSelection();
  if (sel && savedRange && (!sel.rangeCount || sel.isCollapsed)) {
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }
  syncEditsFromDOM();
  pushHistory();
  if (sel && !sel.isCollapsed && sel.rangeCount) {
    document.execCommand('removeFormat', false, null);
    document.execCommand('unlink', false, null);
    const range = sel.getRangeAt(0);
    const container = range.commonAncestorContainer.nodeType === 1
      ? (range.commonAncestorContainer as HTMLElement)
      : range.commonAncestorContainer.parentElement;
    if (container) {
      container.querySelectorAll('span[style], font').forEach((el) => {
        if (range.intersectsNode(el)) {
          const parent = el.parentNode;
          if (parent) {
            while (el.firstChild) parent.insertBefore(el.firstChild, el);
            parent.removeChild(el);
          }
        }
      });
    }
  } else {
    const idx = toolbarTargetIndex();
    if (idx >= 0 && doc && doc.sections[idx]) {
      const s: any = doc.sections[idx];
      delete s.rich;
      delete s.richItems;
      delete s.align;
      renderCanvas();
    }
  }
  syncEditsFromDOM();
  updateWords();
  scheduleAutosave();
  scheduleReflow();
  syncFormatButtons();
}

function applyIndent(direction: 'in' | 'out') {
  const inner = activeEditableInner();
  if (!inner) return;
  syncEditsFromDOM();
  pushHistory();
  const li = inner.closest<HTMLElement>('li.adg-li');
  if (li) {
    const curPad = parseInt(li.style.paddingLeft || '0', 10);
    li.style.paddingLeft = direction === 'in' ? `${Math.min(60, curPad + 20)}px` : `${Math.max(0, curPad - 20)}px`;
  } else {
    const block = inner.closest<HTMLElement>('[data-sel]');
    if (block) {
      const curPad = parseInt(block.style.paddingLeft || '0', 10);
      block.style.paddingLeft = direction === 'in' ? `${Math.min(80, curPad + 24)}px` : `${Math.max(0, curPad - 24)}px`;
    }
  }
  syncEditsFromDOM();
  updateWords();
  scheduleAutosave();
  scheduleReflow();
}

function insertPageBreak() {
  if (!doc) return;
  syncEditsFromDOM();
  pushHistory();
  const idx = toolbarTargetIndex();
  const insertAt = idx >= 0 ? idx + 1 : doc.sections.length;
  doc.sections.splice(insertAt, 0, { type: 'page_break' });
  renderCanvas();
  renderOutline();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  if (insertAt + 1 < doc.sections.length) {
    focusEditBlock(insertAt + 1);
  }
}

function sanitizePastedHTML(html: string): string {
  const parser = new DOMParser();
  const docParsed = parser.parseFromString(html, 'text/html');
  const body = docParsed.body;

  body.querySelectorAll('script, style, meta, link, iframe, object, embed, form, input, button, xml').forEach((el) => el.remove());

  const removeComments = (node: Node) => {
    for (let i = node.childNodes.length - 1; i >= 0; i--) {
      const child = node.childNodes[i];
      if (child.nodeType === Node.COMMENT_NODE) {
        node.removeChild(child);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        removeComments(child);
      }
    }
  };
  removeComments(body);

  const all = Array.from(body.querySelectorAll('*'));
  for (const el of all) {
    const allowedAttrs = ['href', 'src', 'alt', 'colspan', 'rowspan'];
    Array.from(el.attributes).forEach((attr) => {
      if (!allowedAttrs.includes(attr.name.toLowerCase())) {
        el.removeAttribute(attr.name);
      }
    });

    const tag = el.tagName.toLowerCase();
    if (tag === 'strong') {
      const b = docParsed.createElement('b');
      b.innerHTML = el.innerHTML;
      el.replaceWith(b);
    } else if (tag === 'em') {
      const i = docParsed.createElement('i');
      i.innerHTML = el.innerHTML;
      el.replaceWith(i);
    } else if (tag === 'strike' || tag === 'del') {
      const s = docParsed.createElement('s');
      s.innerHTML = el.innerHTML;
      el.replaceWith(s);
    } else if (['div', 'section', 'article', 'aside', 'header', 'footer'].includes(tag)) {
      const span = docParsed.createElement('span');
      span.innerHTML = el.innerHTML + ' ';
      el.replaceWith(span);
    }
  }

  return body.innerHTML;
}

// ---- Table Operations ----
let lastFocusedTableCell: { sectionIdx: number; rowIdx: number; colIdx: number } | null = null;

function getActiveTableCellInfo(fromEl?: HTMLElement | null): {
  sectionIdx: number;
  rowIdx: number;
  colIdx: number;
  section: any;
  cell: HTMLElement;
  table: HTMLTableElement;
  block: HTMLElement;
} | null {
  const canvas = $('adg-ed-canvas');
  let inner = fromEl || activeEditableInner();
  if (!inner || !canvas?.contains(inner)) {
    if (lastFocusedTableCell && doc?.sections[lastFocusedTableCell.sectionIdx]?.type === 'table') {
      const b = canvas?.querySelector<HTMLElement>(`[data-sel="${lastFocusedTableCell.sectionIdx}"]`);
      inner = b?.querySelector<HTMLElement>(`[data-cell="${lastFocusedTableCell.rowIdx},${lastFocusedTableCell.colIdx}"]`) ||
              b?.querySelector<HTMLElement>('th[data-cell], td[data-cell]') || null;
    } else if (lastFocusedSel >= 0 && doc?.sections[lastFocusedSel]?.type === 'table') {
      const b = canvas?.querySelector<HTMLElement>(`[data-sel="${lastFocusedSel}"]`);
      inner = b?.querySelector<HTMLElement>('th[data-cell], td[data-cell]') || null;
    }
    if (inner) lastFocusedEdit = inner;
  }
  if (!inner) return null;
  const cell = inner.closest<HTMLElement>('th[data-cell], td[data-cell]');
  if (!cell) return null;
  const rawCell = cell.getAttribute('data-cell') || '';
  const [rStr, cStr] = rawCell.split(',');
  const rowIdx = Number(rStr);
  const colIdx = Number(cStr);
  const block = cell.closest<HTMLElement>('[data-sel]');
  if (!block) return null;
  const sectionIdx = Number(block.getAttribute('data-sel'));
  if (!doc || Number.isNaN(sectionIdx) || !doc.sections[sectionIdx]) return null;
  const section = doc.sections[sectionIdx];
  if (section.type !== 'table') return null;
  const table = cell.closest<HTMLTableElement>('table');
  if (!table) return null;
  lastFocusedTableCell = { sectionIdx, rowIdx, colIdx };
  lastFocusedEdit = cell;
  lastFocusedSel = sectionIdx;
  return { sectionIdx, rowIdx, colIdx, section, cell, table, block };
}

function deleteTable(targetIdx?: number) {
  if (!doc) return;
  const cellInfo = getActiveTableCellInfo();
  const idx = typeof targetIdx === 'number' && targetIdx >= 0
    ? targetIdx
    : (cellInfo ? cellInfo.sectionIdx : toolbarTargetIndex());
  if (idx < 0 || idx >= doc.sections.length) return;
  const section = doc.sections[idx];
  if (!section || section.type !== 'table') return;

  syncEditsFromDOM();
  pushHistory();
  doc.sections.splice(idx, 1);
  hideTableBar();
  hideTableContextMenu();

  renderCanvas();
  renderOutline();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();

  const nextIdx = Math.min(idx, doc.sections.length - 1);
  if (nextIdx >= 0) {
    focusEditBlock(nextIdx, true);
  }
  if ($('adg-ed-tab-inspector')?.classList.contains('active')) renderInspector();
}

function addTableRow(where: 'above' | 'below') {
  const info = getActiveTableCellInfo();
  if (!info) return;
  syncEditsFromDOM();
  pushHistory();
  const { section, rowIdx, colIdx } = info;
  const colCount = Math.max(section.headers?.length || 0, section.rows?.[0]?.length || 1);
  const newRow = new Array(colCount).fill('');
  if (!section.rows) section.rows = [];
  let targetRowIdx = rowIdx;
  if (where === 'above') {
    const insertAt = Math.max(0, rowIdx - 1);
    section.rows.splice(insertAt, 0, newRow);
    if (section.richRows) section.richRows.splice(insertAt, 0, new Array(colCount).fill(''));
    targetRowIdx = insertAt + 1;
  } else {
    const insertAt = Math.max(0, rowIdx === 0 ? 0 : rowIdx);
    section.rows.splice(insertAt, 0, newRow);
    if (section.richRows) section.richRows.splice(insertAt, 0, new Array(colCount).fill(''));
    targetRowIdx = insertAt + 1;
  }
  renderCanvas();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();

  const canvas = $('adg-ed-canvas');
  const tableBlock = canvas?.querySelector<HTMLElement>(`[data-sel="${info.sectionIdx}"]`);
  const newCell = tableBlock?.querySelector<HTMLElement>(`td[data-cell="${targetRowIdx},${colIdx}"]`) ||
    tableBlock?.querySelector<HTMLElement>('td[data-cell], th[data-cell]');
  if (newCell) {
    newCell.focus({ preventScroll: true });
    lastFocusedEdit = newCell;
    lastFocusedSel = info.sectionIdx;
    ensureCaretOrElementVisible(newCell);
    updateTableBar(newCell);
  } else {
    focusEditBlock(info.sectionIdx);
    updateTableBar();
  }
  if ($('adg-ed-tab-inspector')?.classList.contains('active')) renderInspector();
}

function deleteTableRow() {
  const info = getActiveTableCellInfo();
  if (!info) return;
  syncEditsFromDOM();
  pushHistory();
  const { section, rowIdx, colIdx } = info;
  if (rowIdx === 0) {
    if (section.rows && section.rows.length > 0) {
      section.headers = section.rows.shift()!;
      if (section.richRows && section.richRows.length > 0) {
        section.richHeaders = section.richRows.shift()!;
      }
    } else {
      deleteTable(info.sectionIdx);
      return;
    }
  } else {
    const tbodyIdx = rowIdx - 1;
    if (section.rows && tbodyIdx >= 0 && tbodyIdx < section.rows.length) {
      section.rows.splice(tbodyIdx, 1);
      if (section.richRows && tbodyIdx < section.richRows.length) {
        section.richRows.splice(tbodyIdx, 1);
      }
    }
  }
  if ((!section.rows || section.rows.length === 0) && (!section.headers || section.headers.length === 0)) {
    deleteTable(info.sectionIdx);
    return;
  }
  renderCanvas();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();

  const canvas = $('adg-ed-canvas');
  const tableBlock = canvas?.querySelector<HTMLElement>(`[data-sel="${info.sectionIdx}"]`);
  const nextCell = tableBlock?.querySelector<HTMLElement>(`td[data-cell="${Math.max(1, rowIdx)},${colIdx}"]`) ||
    tableBlock?.querySelector<HTMLElement>('td[data-cell], th[data-cell]');
  if (nextCell) {
    nextCell.focus({ preventScroll: true });
    lastFocusedEdit = nextCell;
    lastFocusedSel = info.sectionIdx;
    ensureCaretOrElementVisible(nextCell);
    updateTableBar(nextCell);
  } else {
    focusEditBlock(info.sectionIdx);
    updateTableBar();
  }
  if ($('adg-ed-tab-inspector')?.classList.contains('active')) renderInspector();
}

function addTableColumn(where: 'left' | 'right') {
  const info = getActiveTableCellInfo();
  if (!info) return;
  syncEditsFromDOM();
  pushHistory();
  const { section, rowIdx, colIdx } = info;
  const insertCol = where === 'left' ? colIdx : colIdx + 1;
  if (section.headers) {
    section.headers.splice(insertCol, 0, `Col ${section.headers.length + 1}`);
  }
  if (section.richHeaders) {
    section.richHeaders.splice(insertCol, 0, `Col ${section.headers.length}`);
  }
  if (section.rows) {
    section.rows.forEach((r: string[]) => r.splice(insertCol, 0, ''));
  }
  if (section.richRows) {
    section.richRows.forEach((r: string[]) => r.splice(insertCol, 0, ''));
  }
  if (Array.isArray(section.colWidths)) {
    const totalCols = (section.headers?.length || 2);
    const eqWidth = Math.round(100 / totalCols);
    section.colWidths = new Array(totalCols).fill(eqWidth);
  }
  renderCanvas();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();

  const canvas = $('adg-ed-canvas');
  const tableBlock = canvas?.querySelector<HTMLElement>(`[data-sel="${info.sectionIdx}"]`);
  const targetCell = tableBlock?.querySelector<HTMLElement>(`[data-cell="${rowIdx},${insertCol}"]`) ||
    tableBlock?.querySelector<HTMLElement>('td[data-cell], th[data-cell]');
  if (targetCell) {
    targetCell.focus({ preventScroll: true });
    lastFocusedEdit = targetCell;
    lastFocusedSel = info.sectionIdx;
    ensureCaretOrElementVisible(targetCell);
    updateTableBar(targetCell);
  } else {
    focusEditBlock(info.sectionIdx);
    updateTableBar();
  }
  if ($('adg-ed-tab-inspector')?.classList.contains('active')) renderInspector();
}

function deleteTableColumn() {
  const info = getActiveTableCellInfo();
  if (!info) return;
  syncEditsFromDOM();
  pushHistory();
  const { section, rowIdx, colIdx } = info;
  const curCols = section.headers?.length || (section.rows?.[0]?.length || 0);
  if (curCols <= 1) {
    deleteTable(info.sectionIdx);
    return;
  }
  if (section.headers && section.headers.length > 1) {
    section.headers.splice(colIdx, 1);
  }
  if (section.richHeaders && section.richHeaders.length > 1) {
    section.richHeaders.splice(colIdx, 1);
  }
  if (section.rows) {
    section.rows.forEach((r: string[]) => {
      if (r.length > 1) r.splice(colIdx, 1);
    });
  }
  if (section.richRows) {
    section.richRows.forEach((r: string[]) => {
      if (r.length > 1) r.splice(colIdx, 1);
    });
  }
  if (Array.isArray(section.colWidths)) {
    const totalCols = (section.headers?.length || 1);
    const eqWidth = Math.round(100 / totalCols);
    section.colWidths = new Array(totalCols).fill(eqWidth);
  }
  renderCanvas();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();

  const canvas = $('adg-ed-canvas');
  const tableBlock = canvas?.querySelector<HTMLElement>(`[data-sel="${info.sectionIdx}"]`);
  const targetCol = Math.min(colIdx, (section.headers?.length || 1) - 1);
  const targetCell = tableBlock?.querySelector<HTMLElement>(`[data-cell="${rowIdx},${targetCol}"]`) ||
    tableBlock?.querySelector<HTMLElement>('td[data-cell], th[data-cell]');
  if (targetCell) {
    targetCell.focus({ preventScroll: true });
    lastFocusedEdit = targetCell;
    lastFocusedSel = info.sectionIdx;
    ensureCaretOrElementVisible(targetCell);
    updateTableBar(targetCell);
  } else {
    focusEditBlock(info.sectionIdx);
    updateTableBar();
  }
  if ($('adg-ed-tab-inspector')?.classList.contains('active')) renderInspector();
}

function setTableCellAlignment(align: 'left' | 'center' | 'right') {
  const info = getActiveTableCellInfo();
  if (!info) return;
  syncEditsFromDOM();
  pushHistory();
  const { section, rowIdx, colIdx } = info;
  if (!section.cellAligns) section.cellAligns = {};
  section.cellAligns[`${rowIdx},${colIdx}`] = align;
  renderCanvas();
  saveToStorage();

  const canvas = $('adg-ed-canvas');
  const tableBlock = canvas?.querySelector<HTMLElement>(`[data-sel="${info.sectionIdx}"]`);
  const cell = tableBlock?.querySelector<HTMLElement>(`[data-cell="${rowIdx},${colIdx}"]`);
  if (cell) {
    cell.focus({ preventScroll: true });
    lastFocusedEdit = cell;
    lastFocusedSel = info.sectionIdx;
    lastFocusedTableCell = { sectionIdx: info.sectionIdx, rowIdx, colIdx };
    updateTableBar(cell);
  } else {
    updateTableBar();
  }
}

function setTableCellBackground(bg: string) {
  const info = getActiveTableCellInfo();
  if (!info) return;
  syncEditsFromDOM();
  pushHistory();
  const { section, rowIdx, colIdx } = info;
  if (!section.cellBgs) section.cellBgs = {};
  if (bg) {
    section.cellBgs[`${rowIdx},${colIdx}`] = bg;
  } else {
    delete section.cellBgs[`${rowIdx},${colIdx}`];
  }
  renderCanvas();
  saveToStorage();

  const canvas = $('adg-ed-canvas');
  const tableBlock = canvas?.querySelector<HTMLElement>(`[data-sel="${info.sectionIdx}"]`);
  const cell = tableBlock?.querySelector<HTMLElement>(`[data-cell="${rowIdx},${colIdx}"]`);
  if (cell) {
    cell.focus({ preventScroll: true });
    lastFocusedEdit = cell;
    lastFocusedSel = info.sectionIdx;
    lastFocusedTableCell = { sectionIdx: info.sectionIdx, rowIdx, colIdx };
    updateTableBar(cell);
  } else {
    updateTableBar();
  }
}

function setTableBorders(borders: 'clean' | 'grid' | 'none') {
  const info = getActiveTableCellInfo();
  if (!info) return;
  syncEditsFromDOM();
  pushHistory();
  const { section, rowIdx, colIdx } = info;
  section.borders = borders;
  renderCanvas();
  saveToStorage();

  const canvas = $('adg-ed-canvas');
  const tableBlock = canvas?.querySelector<HTMLElement>(`[data-sel="${info.sectionIdx}"]`);
  const cell = tableBlock?.querySelector<HTMLElement>(`[data-cell="${rowIdx},${colIdx}"]`) ||
    tableBlock?.querySelector<HTMLElement>('td[data-cell], th[data-cell]');
  if (cell) {
    cell.focus({ preventScroll: true });
    lastFocusedEdit = cell;
    lastFocusedSel = info.sectionIdx;
    lastFocusedTableCell = { sectionIdx: info.sectionIdx, rowIdx, colIdx };
    updateTableBar(cell);
  } else {
    updateTableBar();
  }
}

function mergeTableCell() {
  const info = getActiveTableCellInfo();
  if (!info) return;
  syncEditsFromDOM();
  pushHistory();
  const { section, rowIdx, colIdx } = info;
  if (!section.cellProps) section.cellProps = {};
  const key = `${rowIdx},${colIdx}`;
  const currentSpan = section.cellProps[key]?.colspan || 1;
  section.cellProps[key] = { ...(section.cellProps[key] || {}), colspan: currentSpan + 1 };
  renderCanvas();
  saveToStorage();

  const canvas = $('adg-ed-canvas');
  const tableBlock = canvas?.querySelector<HTMLElement>(`[data-sel="${info.sectionIdx}"]`);
  const cell = tableBlock?.querySelector<HTMLElement>(`[data-cell="${rowIdx},${colIdx}"]`);
  if (cell) {
    cell.focus({ preventScroll: true });
    lastFocusedEdit = cell;
    lastFocusedSel = info.sectionIdx;
    lastFocusedTableCell = { sectionIdx: info.sectionIdx, rowIdx, colIdx };
    updateTableBar(cell);
  } else {
    updateTableBar();
  }
}

function splitTableCell() {
  const info = getActiveTableCellInfo();
  if (!info) return;
  syncEditsFromDOM();
  pushHistory();
  const { section, rowIdx, colIdx } = info;
  if (section.cellProps) {
    const key = `${rowIdx},${colIdx}`;
    delete section.cellProps[key];
  }
  renderCanvas();
  saveToStorage();

  const canvas = $('adg-ed-canvas');
  const tableBlock = canvas?.querySelector<HTMLElement>(`[data-sel="${info.sectionIdx}"]`);
  const cell = tableBlock?.querySelector<HTMLElement>(`[data-cell="${rowIdx},${colIdx}"]`);
  if (cell) {
    cell.focus({ preventScroll: true });
    lastFocusedEdit = cell;
    lastFocusedSel = info.sectionIdx;
    lastFocusedTableCell = { sectionIdx: info.sectionIdx, rowIdx, colIdx };
    updateTableBar(cell);
  } else {
    updateTableBar();
  }
}

function hideTableBar() {
  const bar = $('adg-ed-tablebar');
  if (bar) bar.classList.add('hidden');
}

function updateTableBar(targetEl?: HTMLElement | null) {
  const bar = $('adg-ed-tablebar');
  if (!bar) return;
  const info = getActiveTableCellInfo(targetEl);
  if (!info) {
    bar.classList.add('hidden');
    return;
  }
  const { cell, table, section, rowIdx, colIdx } = info;
  const rect = table.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    bar.classList.add('hidden');
    return;
  }

  let top = rect.top - 10;
  if (top < 85) {
    top = Math.min(window.innerHeight - 50, rect.bottom + 40);
  }
  const left = Math.max(220, Math.min(window.innerWidth - 220, rect.left + rect.width / 2));
  bar.style.top = `${top}px`;
  bar.style.left = `${left}px`;
  bar.classList.remove('hidden');

  const curAlign = section.cellAligns?.[`${rowIdx},${colIdx}`] || section.alignments?.[colIdx] || 'left';
  $('adg-tbl-align-left')?.setAttribute('aria-pressed', String(curAlign === 'left'));
  $('adg-tbl-align-center')?.setAttribute('aria-pressed', String(curAlign === 'center'));
  $('adg-tbl-align-right')?.setAttribute('aria-pressed', String(curAlign === 'right'));

  const bgSelect = $('adg-tbl-cell-bg') as HTMLSelectElement | null;
  if (bgSelect) {
    const curBg = section.cellBgs?.[`${rowIdx},${colIdx}`] || '';
    bgSelect.value = curBg;
  }

  const borderSelect = $('adg-tbl-border-style') as HTMLSelectElement | null;
  if (borderSelect) {
    borderSelect.value = section.borders || 'clean';
  }
}

let contextMenuTargetCell: HTMLElement | null = null;

function hideTableContextMenu() {
  const menu = $('adg-ed-table-context-menu');
  if (menu) menu.classList.add('hidden');
  contextMenuTargetCell = null;
}

function showTableContextMenu(e: MouseEvent, cell: HTMLElement) {
  e.preventDefault();
  const menu = $('adg-ed-table-context-menu');
  if (!menu) return;
  contextMenuTargetCell = cell;

  const x = Math.min(window.innerWidth - 200, Math.max(10, e.clientX));
  const y = Math.min(window.innerHeight - 300, Math.max(10, e.clientY));
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  menu.classList.remove('hidden');
}

let resizingCol: { tableIdx: number; colIdx: number; startX: number; startWidth: number; totalWidth: number; th: HTMLElement; table: HTMLTableElement } | null = null;

function initColumnResize(e: MouseEvent, handle: HTMLElement) {
  e.preventDefault();
  e.stopPropagation();
  const colIdx = Number(handle.getAttribute('data-col'));
  const th = handle.closest<HTMLElement>('th');
  const table = handle.closest<HTMLTableElement>('table');
  const block = handle.closest<HTMLElement>('[data-sel]');
  if (!th || !table || !block) return;
  const tableIdx = Number(block.getAttribute('data-sel'));
  if (Number.isNaN(tableIdx) || !doc?.sections[tableIdx]) return;

  handle.classList.add('active');
  const startX = e.clientX;
  const startWidth = th.getBoundingClientRect().width;
  const totalWidth = table.getBoundingClientRect().width;

  resizingCol = { tableIdx, colIdx, startX, startWidth, totalWidth, th, table };

  const onMouseMove = (moveEv: MouseEvent) => {
    if (!resizingCol) return;
    const delta = moveEv.clientX - resizingCol.startX;
    const newWidth = Math.max(30, resizingCol.startWidth + delta);
    const newPct = Math.min(80, Math.max(10, Math.round((newWidth / resizingCol.totalWidth) * 100)));
    resizingCol.th.style.width = `${newPct}%`;
  };

  const onMouseUp = () => {
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
    if (!resizingCol) return;
    handle.classList.remove('active');

    const section = doc?.sections[resizingCol.tableIdx];
    if (section && section.type === 'table') {
      const allThs = Array.from(resizingCol.table.querySelectorAll<HTMLElement>('thead th'));
      const widths = allThs.map((t) => {
        const w = t.getBoundingClientRect().width;
        return Math.round((w / resizingCol!.totalWidth) * 100);
      });
      syncEditsFromDOM();
      pushHistory();
      section.colWidths = widths;
      renderCanvas();
      saveToStorage();
    }
    resizingCol = null;
  };

  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
}

function updateContextBar() {
  const bar = $('adg-ed-context-bar');
  if (!bar) return;
  const sel = window.getSelection();
  const canvas = $('adg-ed-canvas');
  if (!sel || sel.isCollapsed || !sel.rangeCount || !canvas) {
    bar.classList.add('hidden');
    return;
  }
  const text = sel.toString().trim();
  if (!text) {
    bar.classList.add('hidden');
    return;
  }
  const range = sel.getRangeAt(0);
  const common = range.commonAncestorContainer;
  const node = common.nodeType === 1 ? (common as HTMLElement) : common.parentElement;
  if (!node || !canvas.contains(node) || !node.closest('[contenteditable]')) {
    bar.classList.add('hidden');
    return;
  }
  const rect = range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    bar.classList.add('hidden');
    return;
  }
  let top = rect.top - 8;
  if (rect.top < 85) {
    top = rect.bottom + 40;
  }
  const left = Math.max(120, Math.min(window.innerWidth - 120, rect.left + rect.width / 2));
  bar.style.top = `${top}px`;
  bar.style.left = `${left}px`;
  bar.classList.remove('hidden');

  try {
    $('adg-ctx-bold')?.classList.toggle('active', document.queryCommandState('bold'));
    $('adg-ctx-italic')?.classList.toggle('active', document.queryCommandState('italic'));
    $('adg-ctx-underline')?.classList.toggle('active', document.queryCommandState('underline'));
    $('adg-ctx-strike')?.classList.toggle('active', document.queryCommandState('strikeThrough'));
  } catch {
    // ignore queryCommandState in non-supporting contexts
  }

  const block = node.closest<HTMLElement>('[data-sel]');
  const selIdx = Number(block?.getAttribute('data-sel'));
  const section = Number.isFinite(selIdx) && doc?.sections?.[selIdx];
  const bType = section ? currentBlockType(section) : null;
  const bAlign = section && (section as any).align ? (section as any).align : 'left';
  $('adg-ctx-h1')?.classList.toggle('active', bType === 'heading1');
  $('adg-ctx-h2')?.classList.toggle('active', bType === 'heading2');
  $('adg-ctx-h3')?.classList.toggle('active', bType === 'heading3');
  $('adg-ctx-p')?.classList.toggle('active', bType === 'paragraph');
  $('adg-ctx-bullet')?.classList.toggle('active', bType === 'bullet_list');
  $('adg-ctx-align-left')?.classList.toggle('active', bAlign === 'left');
  $('adg-ctx-align-center')?.classList.toggle('active', bAlign === 'center');
  $('adg-ctx-align-right')?.classList.toggle('active', bAlign === 'right');
}

function insertNewParagraph() {
  if (!doc) return;
  syncEditsFromDOM();
  pushHistory();
  const idx = toolbarTargetIndex();
  const insertAt = idx >= 0 ? idx + 1 : doc.sections.length;
  const newSec: any = { type: 'paragraph', content: 'New paragraph text...' };
  doc.sections.splice(insertAt, 0, newSec);
  renderCanvas();
  renderOutline();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  focusEditBlock(insertAt, true);
}

function insertNewTable() {
  if (!doc) return;
  syncEditsFromDOM();
  pushHistory();
  const idx = toolbarTargetIndex();
  const insertAt = idx >= 0 ? idx + 1 : doc.sections.length;
  const newSec: any = {
    type: 'table',
    headers: ['Header 1', 'Header 2', 'Header 3'],
    rows: [
      ['Row 1, Cell 1', 'Row 1, Cell 2', 'Row 1, Cell 3'],
      ['Row 2, Cell 1', 'Row 2, Cell 2', 'Row 2, Cell 3'],
    ],
  };
  doc.sections.splice(insertAt, 0, newSec);
  renderCanvas();
  renderOutline();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  focusEditBlock(insertAt, true);
}

function insertNewImage(dataUrl: string) {
  if (!doc) return;
  syncEditsFromDOM();
  pushHistory();
  const idx = toolbarTargetIndex();
  const insertAt = idx >= 0 ? idx + 1 : doc.sections.length;
  const newSec: any = {
    type: 'image',
    src: dataUrl,
    align: 'center',
    width: 80,
  };
  doc.sections.splice(insertAt, 0, newSec);
  renderCanvas();
  renderOutline();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  selectImage(insertAt);
}

function duplicateBlock(idx: number) {
  if (!doc || idx < 0 || idx >= doc.sections.length) return;
  syncEditsFromDOM();
  pushHistory();
  const sec = JSON.parse(JSON.stringify(doc.sections[idx]));
  doc.sections.splice(idx + 1, 0, sec);
  renderCanvas();
  renderOutline();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  focusEditBlock(idx + 1);
}

function deleteBlock(idx: number) {
  if (!doc || idx < 0 || idx >= doc.sections.length) return;
  syncEditsFromDOM();
  pushHistory();
  doc.sections.splice(idx, 1);
  renderCanvas();
  renderOutline();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
}

function renderInspector() {
  const panel = $('adg-ed-inspector');
  if (!panel || !doc) return;
  const idx = toolbarTargetIndex();
  const section: any = idx >= 0 ? doc.sections[idx] : null;
  const totalWords = countDocWords(doc);
  const totalSecs = doc.sections.length;
  const ps = getPageSetup();
  const style = doc.metadata?.style || payload?.style || 'professional';

  let blockHtml = '';
  if (section) {
    const kind = section.type || 'unknown';
    const kindLabel =
      kind === 'heading'
        ? `Heading ${section.level || 1}`
        : kind === 'paragraph'
        ? 'Paragraph'
        : kind === 'bullet_list'
        ? 'Bullet List'
        : kind === 'numbered_list'
        ? 'Numbered List'
        : kind === 'quote'
        ? 'Blockquote'
        : kind === 'table'
        ? 'Table'
        : kind === 'image'
        ? 'Image'
        : kind === 'code_block'
        ? 'Code Block'
        : kind === 'page_break'
        ? 'Page Break'
        : kind;
    const contentText = plainSectionText(section);
    const words = contentText ? contentText.trim().split(/\s+/).filter(Boolean).length : 0;
    const chars = contentText ? contentText.length : 0;
    const align = section.align || 'left (default)';

    if (kind === 'table') {
      const colCount = Math.max(section.headers?.length || 0, section.rows?.[0]?.length || 0);
      const rowCount = (section.rows?.length || 0) + (section.headers?.length ? 1 : 0);
      blockHtml = `
        <div class="adg-ed-inspector-card">
          <span class="adg-ed-inspector-heading">Active Table (#${idx + 1})</span>
          <div class="adg-ed-inspector-row">
            <span class="adg-ed-inspector-label">Structure</span>
            <span class="adg-ed-inspector-val">${rowCount} rows × ${colCount} cols</span>
          </div>
          <div class="adg-ed-inspector-actions">
            <button type="button" class="adg-ed-inspector-btn" data-table-act="add-row-below">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Add row below
            </button>
            <button type="button" class="adg-ed-inspector-btn" data-table-act="add-row-above">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Add row above
            </button>
            <button type="button" class="adg-ed-inspector-btn" data-table-act="del-row">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Delete row
            </button>
            <button type="button" class="adg-ed-inspector-btn" data-table-act="add-col-right">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Add column right
            </button>
            <button type="button" class="adg-ed-inspector-btn" data-table-act="add-col-left">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Add column left
            </button>
            <button type="button" class="adg-ed-inspector-btn" data-table-act="del-col">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Delete column
            </button>
            <button type="button" class="adg-ed-inspector-btn" data-table-act="merge-cells">
              Merge cells
            </button>
            <button type="button" class="adg-ed-inspector-btn" data-table-act="split-cell">
              Split cell
            </button>
            <button type="button" class="adg-ed-inspector-btn" style="color:var(--color-danger, #ef4444);" data-insp-action="delete" data-table-act="del-table">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>
              Delete table
            </button>
          </div>
        </div>
      `;
    } else if (kind === 'page_break') {
      blockHtml = `
        <div class="adg-ed-inspector-card">
          <span class="adg-ed-inspector-heading">Page Break (#${idx + 1})</span>
          <div style="font-size:11.5px;color:var(--color-mute);padding:4px 0;">
            Forces following content to start on a new printed page.
          </div>
          <div class="adg-ed-inspector-actions">
            <button type="button" class="adg-ed-inspector-btn" style="color:var(--color-danger, #ef4444);" data-insp-action="delete">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>
              Remove page break
            </button>
          </div>
        </div>
      `;
    } else if (kind === 'image') {
      blockHtml = `
        <div class="adg-ed-inspector-card">
          <span class="adg-ed-inspector-heading">Image (#${idx + 1})</span>
          <div class="adg-ed-inspector-row">
            <span class="adg-ed-inspector-label">Width</span>
            <span class="adg-ed-inspector-val">${section.width || 100}%</span>
          </div>
          <div class="adg-ed-inspector-row">
            <span class="adg-ed-inspector-label">Alignment</span>
            <span class="adg-ed-inspector-val capitalize">${section.align || 'center'}</span>
          </div>
          <div class="adg-ed-inspector-actions">
            <button type="button" class="adg-ed-inspector-btn" style="color:var(--color-danger, #ef4444);" data-insp-action="delete">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>
              Delete image
            </button>
          </div>
        </div>
      `;
    } else {
      blockHtml = `
        <div class="adg-ed-inspector-card">
          <span class="adg-ed-inspector-heading">Active Block (#${idx + 1})</span>
          <div class="adg-ed-inspector-row">
            <span class="adg-ed-inspector-label">Type</span>
            <span class="adg-ed-inspector-val">${kindLabel}</span>
          </div>
          <div class="adg-ed-inspector-row">
            <span class="adg-ed-inspector-label">Words</span>
            <span class="adg-ed-inspector-val">${words}</span>
          </div>
          <div class="adg-ed-inspector-row">
            <span class="adg-ed-inspector-label">Characters</span>
            <span class="adg-ed-inspector-val">${chars}</span>
          </div>
          <div class="adg-ed-inspector-row">
            <span class="adg-ed-inspector-label">Alignment</span>
            <span class="adg-ed-inspector-val capitalize">${align}</span>
          </div>
          <div class="adg-ed-inspector-actions">
            <button type="button" class="adg-ed-inspector-btn" data-insp-action="duplicate">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
              Duplicate block
            </button>
            <button type="button" class="adg-ed-inspector-btn" data-insp-action="convert-p">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 4v16"/><path d="M17 4v16"/><path d="M19 4H9.5a4.5 4.5 0 0 0 0 9H13"/></svg>
              Turn into paragraph
            </button>
            <button type="button" class="adg-ed-inspector-btn" data-insp-action="convert-h2">
              <span style="font-weight:700;font-size:10px;">H2</span>
              Turn into Heading 2
            </button>
            <button type="button" class="adg-ed-inspector-btn" data-insp-action="convert-list">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
              Turn into bullet list
            </button>
            <button type="button" class="adg-ed-inspector-btn" style="color:var(--color-danger, #ef4444);" data-insp-action="delete">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>
              Delete block
            </button>
          </div>
        </div>
      `;
    }
  } else {
    blockHtml = `
      <div class="adg-ed-inspector-card">
        <span class="adg-ed-inspector-heading">Active Block</span>
        <div style="font-size:11.5px;color:var(--color-mute);padding:4px 0;">
          Click on any block or text in the document canvas to inspect and edit its properties.
        </div>
      </div>
    `;
  }

  const docHtml = `
    <div class="adg-ed-inspector-card">
      <span class="adg-ed-inspector-heading">Document Properties</span>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Preset Style</span>
        <span class="adg-ed-inspector-val capitalize">${style}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Page Setup</span>
        <span class="adg-ed-inspector-val uppercase">${ps.size} · ${ps.margins}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Total Words</span>
        <span class="adg-ed-inspector-val">${totalWords.toLocaleString()}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Total Blocks</span>
        <span class="adg-ed-inspector-val">${totalSecs}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Cover Page</span>
        <span class="adg-ed-inspector-val">${payload?.options?.cover ? 'Yes' : 'No'}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Table of Contents</span>
        <span class="adg-ed-inspector-val">${payload?.options?.toc ? 'Yes' : 'No'}</span>
      </div>
    </div>
  `;

  const tocOpts = getDocTocOptions();
  const tocEnabled = !!payload?.options?.toc;
  const tocPresetLabel = TOC_STYLE_LABELS[tocOpts.style]?.label || 'Academic Classic';
  const tocEntries = tocOpts.entries || [];
  const customCount = tocEntries.filter((e) => e.customTitle && e.customTitle !== (e.sourceHeadingText || '')).length;
  const manualCount = tocEntries.filter((e) => e.isManual).length;
  const tocDensityLabel = (tocOpts.density || 'normal').charAt(0).toUpperCase() + (tocOpts.density || 'normal').slice(1);

  const tocHtml = `
    <div class="adg-ed-inspector-card">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
        <span class="adg-ed-inspector-heading" style="margin-bottom:0;">Table of Contents</span>
        <span style="font-size:10px;font-weight:700;padding:2px 6px;border-radius:4px;background:${tocEnabled ? 'rgba(37,99,235,0.1)' : 'var(--color-canvas-soft)'};color:${tocEnabled ? 'var(--color-link)' : 'var(--color-mute)'};">
          ${tocEnabled ? 'Active' : 'Disabled'}
        </span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Preset Style</span>
        <span class="adg-ed-inspector-val">${tocPresetLabel}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Hierarchy Levels</span>
        <span class="adg-ed-inspector-val">Up to H${tocOpts.maxLevel}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Leader Style</span>
        <span class="adg-ed-inspector-val capitalize">${tocOpts.leaderStyle}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Spacing & Density</span>
        <span class="adg-ed-inspector-val">${tocDensityLabel}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Entries</span>
        <span class="adg-ed-inspector-val">${tocEntries.length}${customCount || manualCount ? ` (${[customCount ? `${customCount} custom` : '', manualCount ? `${manualCount} manual` : ''].filter(Boolean).join(', ')})` : ''}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Sync Status</span>
        <span class="adg-ed-inspector-val text-emerald-600 font-semibold">${tocOpts.lastSyncStatus || 'Synchronized'}</span>
      </div>
      <div class="adg-ed-inspector-actions" style="margin-top:8px;display:flex;gap:6px;">
        <button type="button" class="adg-ed-inspector-btn" id="adg-ed-insp-toc-settings" style="flex:1;">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          Configure…
        </button>
        <button type="button" class="adg-ed-inspector-btn" id="adg-ed-insp-toc-refresh" title="Rescan headings and synchronize">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/></svg>
          Sync
        </button>
      </div>
    </div>
  `;

  const hfOpts = getDocHeaderFooterOptions();
  const hfHtml = `
    <div class="adg-ed-inspector-card">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
        <span class="adg-ed-inspector-heading" style="margin-bottom:0;">Headers & Footers</span>
        <span style="font-size:10px;font-weight:700;padding:2px 6px;border-radius:4px;background:${hfOpts.showHeader ? 'rgba(37,99,235,0.1)' : 'var(--color-canvas-soft)'};color:${hfOpts.showHeader ? 'var(--color-link)' : 'var(--color-mute)'};">
          ${hfOpts.showHeader ? 'Header Active' : 'Footer Only'}
        </span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Running Header</span>
        <button type="button" class="adg-ed-inspector-btn" id="adg-insp-hf-header-toggle" style="font-size:11px;padding:2px 8px;border-radius:4px;width:auto;height:auto;cursor:pointer;">
          ${hfOpts.showHeader ? 'Enabled' : 'Disabled'}
        </button>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Header Alignment</span>
        <div style="display:flex;gap:3px;">
          <button type="button" class="adg-insp-align-btn${hfOpts.headerAlign === 'left' ? ' active' : ''}" data-hf-align="left" title="Align Left">L</button>
          <button type="button" class="adg-insp-align-btn${hfOpts.headerAlign === 'center' ? ' active' : ''}" data-hf-align="center" title="Align Center">C</button>
          <button type="button" class="adg-insp-align-btn${hfOpts.headerAlign === 'right' ? ' active' : ''}" data-hf-align="right" title="Align Right">R</button>
        </div>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Page Numbers</span>
        <button type="button" class="adg-ed-inspector-btn" id="adg-insp-hf-num-toggle" style="font-size:11px;padding:2px 8px;border-radius:4px;width:auto;height:auto;cursor:pointer;">
          ${hfOpts.showPageNumbers ? 'Visible' : 'Hidden'}
        </button>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Different 1st Page</span>
        <button type="button" class="adg-ed-inspector-btn" id="adg-insp-hf-diff-toggle" style="font-size:11px;padding:2px 8px;border-radius:4px;width:auto;height:auto;cursor:pointer;">
          ${hfOpts.differentFirstPage ? 'Yes' : 'No'}
        </button>
      </div>
    </div>
  `;

  const pnOpts = getDocPageNumberOptions();
  const pnPosLabel = PN_POSITION_LABELS[pnOpts.position] || 'Bottom right';
  const pnFormatLabel = PAGE_NUMBER_FORMAT_LABELS[pnOpts.format] || 'Arabic';
  const pnRange = `${pnOpts.startPage ?? 'auto'} – ${pnOpts.endPage ?? 'end'}`;
  const pnHtml = `
    <div class="adg-ed-inspector-card">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
        <span class="adg-ed-inspector-heading" style="margin-bottom:0;">Page Numbers</span>
        <span style="font-size:10px;font-weight:700;padding:2px 6px;border-radius:4px;background:${pnOpts.enabled ? 'rgba(37,99,235,0.1)' : 'var(--color-canvas-soft)'};color:${pnOpts.enabled ? 'var(--color-link)' : 'var(--color-mute)'};">
          ${pnOpts.enabled ? 'Active' : 'Disabled'}
        </span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Position</span>
        <span class="adg-ed-inspector-val">${pnPosLabel}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Format</span>
        <span class="adg-ed-inspector-val">${pnFormatLabel}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Range</span>
        <span class="adg-ed-inspector-val">${pnRange}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Odd / Even</span>
        <span class="adg-ed-inspector-val">${pnOpts.differentOddEven ? 'Separate' : 'Same'}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">"Page X of Y"</span>
        <span class="adg-ed-inspector-val">${pnOpts.showOfTotal ? 'On' : 'Off'}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Custom Ranges</span>
        <span class="adg-ed-inspector-val">${pnOpts.sections.length || 'None'}</span>
      </div>
      <div class="adg-ed-inspector-actions" style="margin-top:8px;">
        <button type="button" class="adg-ed-inspector-btn" id="adg-ed-insp-pn-settings">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          Configure Page Numbers…
        </button>
      </div>
    </div>
  `;

  const typo = doc.metadata?.typography || {};
  const headingFontName = typo.headingFont || 'Default (Preset)';
  const bodyFontName = typo.bodyFont || 'Default (Preset)';
  const baseFs = typo.baseFontSize || '11pt';
  const baseLh = typo.lineHeight || '1.6';
  const pMb = typo.paragraphSpacing || '10pt';
  const letterSp = typo.letterSpacing || 'Normal';

  const typoHtml = `
    <div class="adg-ed-inspector-card">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
        <span class="adg-ed-inspector-heading" style="margin-bottom:0;">Typography & Fonts</span>
        <span style="font-size:10px;font-weight:700;padding:2px 6px;border-radius:4px;background:rgba(37,99,235,0.1);color:var(--color-link);">
          ${typo.bodyFont || typo.headingFont ? 'Custom' : 'Preset'}
        </span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Heading Font</span>
        <span class="adg-ed-inspector-val font-semibold">${escapeHtml(headingFontName)}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Body Font</span>
        <span class="adg-ed-inspector-val font-semibold">${escapeHtml(bodyFontName)}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Base Font Size</span>
        <span class="adg-ed-inspector-val">${escapeHtml(baseFs)}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Line Height</span>
        <span class="adg-ed-inspector-val">${escapeHtml(baseLh)}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Paragraph Spacing</span>
        <span class="adg-ed-inspector-val">${escapeHtml(pMb)}</span>
      </div>
      <div class="adg-ed-inspector-row">
        <span class="adg-ed-inspector-label">Letter Spacing</span>
        <span class="adg-ed-inspector-val">${escapeHtml(letterSp)}</span>
      </div>
      <div class="adg-ed-inspector-actions" style="margin-top:8px;">
        <button type="button" class="adg-ed-inspector-btn" id="adg-ed-insp-typo-settings">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7V4h16v3"/><line x1="12" y1="4" x2="12" y2="20"/><line x1="8" y1="20" x2="16" y2="20"/></svg>
          Configure Typography…
        </button>
      </div>
    </div>
  `;

  panel.innerHTML = blockHtml + typoHtml + hfHtml + pnHtml + tocHtml + docHtml;

  $('adg-ed-insp-typo-settings')?.addEventListener('click', () => {
    openTypographyModal();
  });

  $('adg-ed-insp-toc-settings')?.addEventListener('click', () => {
    openTocModal();
  });

  $('adg-ed-insp-toc-refresh')?.addEventListener('click', () => {
    if (!doc) return;
    syncEditsFromDOM();
    pushHistory();
    const curOpts = getDocTocOptions();
    const res = syncTocEntries(doc, undefined, undefined, curOpts);
    if (!doc.metadata) doc.metadata = {} as any;
    doc.metadata.tocOptions = {
      ...curOpts,
      entries: res.entries,
      lastSyncTime: Date.now(),
      lastSyncStatus: 'Synchronized',
    };
    saveToStorage();
    renderCanvas();
    renderThumbs();
    renderInspector();
  });

  $('adg-ed-insp-pn-settings')?.addEventListener('click', () => {
    openPageNumberModal();
  });

  $('adg-insp-hf-header-toggle')?.addEventListener('click', () => {
    if (!doc) return;
    if (!doc.metadata.headerFooter) doc.metadata.headerFooter = normalizeHeaderFooterOptions(null, doc.metadata.title);
    doc.metadata.headerFooter.showHeader = !doc.metadata.headerFooter.showHeader;
    pushHistory();
    renderCanvas();
    renderInspector();
    saveToStorage();
  });
  $('adg-insp-hf-num-toggle')?.addEventListener('click', () => {
    if (!doc) return;
    if (!doc.metadata.headerFooter) doc.metadata.headerFooter = normalizeHeaderFooterOptions(null, doc.metadata.title);
    doc.metadata.headerFooter.showPageNumbers = !doc.metadata.headerFooter.showPageNumbers;
    // Keep the dedicated page-numbering options in sync with this legacy toggle.
    const pn = normalizePageNumberOptions(doc.metadata.pageNumbers);
    doc.metadata.pageNumbers = { ...pn, enabled: doc.metadata.headerFooter.showPageNumbers };
    pushHistory();
    renderCanvas();
    renderInspector();
    saveToStorage();
  });
  $('adg-insp-hf-diff-toggle')?.addEventListener('click', () => {
    if (!doc) return;
    if (!doc.metadata.headerFooter) doc.metadata.headerFooter = normalizeHeaderFooterOptions(null, doc.metadata.title);
    doc.metadata.headerFooter.differentFirstPage = !doc.metadata.headerFooter.differentFirstPage;
    pushHistory();
    renderCanvas();
    renderInspector();
    saveToStorage();
  });
  panel.querySelectorAll<HTMLElement>('[data-hf-align]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!doc) return;
      const align = btn.dataset.hfAlign as 'left' | 'center' | 'right';
      if (!doc.metadata.headerFooter) doc.metadata.headerFooter = normalizeHeaderFooterOptions(null, doc.metadata.title);
      doc.metadata.headerFooter.headerAlign = align;
      doc.metadata.headerFooter.showHeader = true;
      pushHistory();
      renderCanvas();
      renderInspector();
      saveToStorage();
    });
  });

  panel.querySelectorAll<HTMLButtonElement>('[data-insp-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.getAttribute('data-insp-action');
      if (!act || idx < 0 || !doc) return;
      if (act === 'duplicate') {
        duplicateBlock(idx);
      } else if (act === 'convert-p') {
        convertSection(idx, 'paragraph');
      } else if (act === 'convert-h2') {
        convertSection(idx, 'heading2');
      } else if (act === 'convert-list') {
        convertSection(idx, 'bullet_list');
      } else if (act === 'delete') {
        const targetSec = doc.sections[idx];
        if (targetSec && targetSec.type === 'table') {
          deleteTable(idx);
        } else {
          deleteBlock(idx);
        }
      }
      renderInspector();
    });
  });

  panel.querySelectorAll<HTMLButtonElement>('[data-table-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.getAttribute('data-table-act');
      if (act === 'add-row-below') addTableRow('below');
      else if (act === 'add-row-above') addTableRow('above');
      else if (act === 'del-row') deleteTableRow();
      else if (act === 'add-col-right') addTableColumn('right');
      else if (act === 'add-col-left') addTableColumn('left');
      else if (act === 'del-col') deleteTableColumn();
      else if (act === 'del-table') deleteTable(idx);
      else if (act === 'merge-cells') mergeTableCell();
      else if (act === 'split-cell') splitTableCell();
    });
  });
}

// ---- Reflow: re-paginate after edits, preserving focus/caret ----
function captureCaret(): { sel: number; offset: number; cover?: string; toc?: number; tocEntryId?: string; isHeader?: boolean; isFooter?: boolean } | null {
  const inner = activeEditableInner();
  if (!inner) return null;
  let offset = 0;
  const selObj = window.getSelection();
  if (selObj && selObj.rangeCount) {
    const range = selObj.getRangeAt(0);
    if (inner.contains(range.startContainer)) offset = textOffset(inner, range.startContainer, range.startOffset);
  }
  if (inner.hasAttribute('data-header') || inner.closest('[data-header]')) return { sel: -4, offset, isHeader: true };
  if (inner.hasAttribute('data-footer') || inner.closest('[data-footer]')) return { sel: -5, offset, isFooter: true };
  const cover = inner.closest<HTMLElement>('[data-cover]');
  if (cover) return { sel: -2, offset, cover: cover.getAttribute('data-cover') || '' };
  const tocEntry = inner.closest<HTMLElement>('.adg-toc-item');
  if (tocEntry) {
    const entryId = tocEntry.getAttribute('data-toc-entry-id') || '';
    const headIdx = Number(tocEntry.getAttribute('data-toc-head'));
    return { sel: -3, offset, toc: Number.isNaN(headIdx) ? 0 : headIdx, tocEntryId: entryId };
  }
  const block = inner.closest<HTMLElement>('[data-sel]');
  if (!block) return null;
  const sel = Number(block.getAttribute('data-sel'));
  if (Number.isNaN(sel)) return null;

  let fragOffset = 0;
  const fragIdx = Number(block.getAttribute('data-frag') || 0);
  if (fragIdx > 0) {
    const canvas = $('adg-ed-canvas');
    if (canvas) {
      const earlierFrags = Array.from(canvas.querySelectorAll<HTMLElement>(`[data-sel="${sel}"]`))
        .filter((el) => Number(el.getAttribute('data-frag') || 0) < fragIdx);
      for (const ef of earlierFrags) {
        fragOffset += (ef.innerText || '').length;
      }
    }
  }
  return { sel, offset: offset + fragOffset };
}

function restoreCaret(cap: { sel: number; offset: number; cover?: string; toc?: number; tocEntryId?: string; isHeader?: boolean; isFooter?: boolean } | null) {
  if (!cap) return;
  const canvas = $('adg-ed-canvas');
  if (!canvas) return;
  let block: HTMLElement | null = null;
  if (cap.isHeader) {
    block = canvas.querySelector<HTMLElement>('[data-header]');
  } else if (cap.isFooter) {
    block = canvas.querySelector<HTMLElement>('[data-footer]');
  } else if (cap.cover) {
    block = canvas.querySelector<HTMLElement>(`[data-cover="${cap.cover}"]`);
  } else if (cap.tocEntryId) {
    const entry = canvas.querySelector<HTMLElement>(`.adg-toc-item[data-toc-entry-id="${cap.tocEntryId}"]`);
    block = entry ? entry.querySelector<HTMLElement>('.adg-toc-label') : null;
  } else if (cap.toc !== undefined) {
    const entry = canvas.querySelector<HTMLElement>(`[data-toc-head="${cap.toc}"]`);
    block = entry ? entry.querySelector<HTMLElement>('.adg-toc-label') : null;
  } else {
    const frags = Array.from(canvas.querySelectorAll<HTMLElement>(`[data-sel="${cap.sel}"]`)).sort(
      (a, b) => Number(a.getAttribute('data-frag') || 0) - Number(b.getAttribute('data-frag') || 0)
    );
    if (!frags.length) return;
    let targetFrag = frags[0];
    let targetOffset = cap.offset;
    let accumulated = 0;
    for (const frag of frags) {
      const fragEditable = frag.hasAttribute('contenteditable') ? frag : frag.querySelector<HTMLElement>('[contenteditable]');
      const len = (fragEditable?.innerText || '').length;
      if (cap.offset <= accumulated + len || frag === frags[frags.length - 1]) {
        targetFrag = frag;
        targetOffset = Math.max(0, cap.offset - accumulated);
        break;
      }
      accumulated += len;
    }
    const editable = targetFrag.hasAttribute('contenteditable') ? targetFrag : targetFrag.querySelector<HTMLElement>('[contenteditable]');
    if (!editable) return;
    editable.focus({ preventScroll: true });
    setCaretOffset(editable, Math.min(targetOffset, (editable.innerText || '').length));
    ensureCaretOrElementVisible(editable);
    return;
  }
  if (!block) return;
  const editable = block.hasAttribute('contenteditable') ? block : block.querySelector<HTMLElement>('[contenteditable]');
  if (!editable) return;
  editable.focus({ preventScroll: true });
  setCaretOffset(editable, Math.min(cap.offset, (editable.innerText || '').length));
  ensureCaretOrElementVisible(editable);
}

function scheduleReflow() {
  if (reflowTimer) clearTimeout(reflowTimer);
  reflowTimer = setTimeout(() => {
    reflowTimer = null;
    if (!doc) return;
    const o = {
      toc: !!payload?.options?.toc,
      cover: !!payload?.options?.cover,
      tocOptions: getDocTocOptions(),
    };
    const { pages } = buildEditorPages(doc, o);
    const sig = getLayoutSignature(pages);

    if (sig === lastLayoutSig) {
      renderOutline();
      updateWords();
      saveToStorage();
      return;
    }

    lastLayoutSig = sig;
    const cap = captureCaret();
    syncEditsFromDOM();
    renderCanvas();
    renderOutline();
    updateWords();
    saveToStorage();
    restoreCaret(cap);
  }, 500);
}

// ---- Find ----
function unwrapFindMarks() {
  const canvas = $('adg-ed-canvas');
  if (!canvas) return;
  canvas.querySelectorAll<HTMLElement>('mark.adg-find-hit, mark.adg-find-current').forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
  });
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function runFind(query: string) {
  const canvas = $('adg-ed-canvas');
  if (!canvas) return;
  findQuery = query;
  unwrapFindMarks();
  const countEl = $('adg-ed-find-count');
  if (!query) {
    findIndex = 0;
    if (countEl) countEl.textContent = '0';
    return;
  }
  const q = findMatchCase ? query : query.toLowerCase();
  const walker = document.createTreeWalker(canvas, NodeFilter.SHOW_TEXT);
  const nodes: { node: Text; matches: { start: number; end: number }[] }[] = [];
  let total = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parentEl = node.parentElement;
    if (parentEl && (parentEl.tagName === 'SCRIPT' || parentEl.tagName === 'STYLE' || parentEl.closest('.adg-page-num'))) {
      continue;
    }
    const text = node.nodeValue || '';
    const hay = findMatchCase ? text : text.toLowerCase();
    let i = hay.indexOf(q);
    const matches: { start: number; end: number }[] = [];
    while (i !== -1) {
      matches.push({ start: i, end: i + q.length });
      i = hay.indexOf(q, i + q.length);
    }
    if (matches.length) {
      nodes.push({ node, matches });
      total += matches.length;
    }
  }
  for (const entry of nodes) {
    for (let k = entry.matches.length - 1; k >= 0; k--) {
      const m = entry.matches[k];
      try {
        const r = document.createRange();
        r.setStart(entry.node, m.start);
        r.setEnd(entry.node, m.end);
        const mark = document.createElement('mark');
        mark.className = 'adg-find-hit';
        r.surroundContents(mark);
      } catch {
        // skip awkward boundaries
      }
    }
  }
  const marks = Array.from(canvas.querySelectorAll<HTMLElement>('mark.adg-find-hit'));
  marks.forEach((m) => m.classList.remove('adg-find-current'));
  if (marks.length) {
    if (findIndex >= marks.length) findIndex = 0;
    marks[findIndex].classList.add('adg-find-current');
    marks[findIndex].scrollIntoView({ block: 'center' });
    if (countEl) countEl.textContent = `${findIndex + 1} / ${marks.length}`;
  } else {
    findIndex = 0;
    if (countEl) countEl.textContent = '0';
  }
}

function replaceCurrentMatch() {
  const canvas = $('adg-ed-canvas');
  if (!canvas || !doc) return;
  const currentMark = canvas.querySelector<HTMLElement>('mark.adg-find-current');
  if (!currentMark) return;
  const replaceInput = $('adg-ed-replace-input') as HTMLInputElement | null;
  const replaceVal = replaceInput ? replaceInput.value : '';

  pushHistory();
  const textNode = document.createTextNode(replaceVal);
  currentMark.parentNode?.replaceChild(textNode, currentMark);

  syncEditsFromDOM();
  updateWords();
  scheduleAutosave();
  scheduleReflow();
  runFind(findQuery);
}

function replaceAllMatches() {
  const canvas = $('adg-ed-canvas');
  if (!canvas || !doc || !findQuery) return;
  const replaceInput = $('adg-ed-replace-input') as HTMLInputElement | null;
  const replaceVal = replaceInput ? replaceInput.value : '';

  unwrapFindMarks();
  pushHistory();

  const regex = new RegExp(escapeRegExp(findQuery), findMatchCase ? 'g' : 'gi');

  doc.sections.forEach((s: any) => {
    if (s.content && typeof s.content === 'string') {
      s.content = s.content.replace(regex, replaceVal);
    }
    if (s.rich && typeof s.rich === 'string') {
      s.rich = s.rich.replace(regex, replaceVal);
    }
    if (s.label && typeof s.label === 'string') {
      s.label = s.label.replace(regex, replaceVal);
    }
    if (Array.isArray(s.items)) {
      s.items = s.items.map((it: string) => it.replace(regex, replaceVal));
    }
    if (Array.isArray(s.richItems)) {
      s.richItems = s.richItems.map((it: string) => it.replace(regex, replaceVal));
    }
    if (Array.isArray(s.headers)) {
      s.headers = s.headers.map((h: string) => h.replace(regex, replaceVal));
    }
    if (Array.isArray(s.rows)) {
      s.rows = s.rows.map((row: string[]) => row.map((cell: string) => cell.replace(regex, replaceVal)));
    }
  });

  if (doc.metadata?.title) {
    doc.metadata.title = doc.metadata.title.replace(regex, replaceVal);
  }
  if (doc.metadata?.subtitle) {
    doc.metadata.subtitle = doc.metadata.subtitle.replace(regex, replaceVal);
  }

  renderCanvas();
  renderOutline();
  renderThumbs();
  updateWords();
  updateHistoryButtons();
  saveToStorage();
  runFind(findQuery);
}

function openFindReplace(withReplace = false) {
  const panel = $('adg-ed-findpanel');
  if (!panel) return;
  panel.classList.add('open');
  const btn = $('adg-ed-find-toggle');
  if (btn) btn.setAttribute('aria-expanded', 'true');
  const replaceRow = $('adg-ed-replacerow');
  const replaceBtn = $('adg-ed-find-toggle-replace');
  if (replaceRow && replaceBtn) {
    if (withReplace) {
      replaceRow.classList.remove('hidden');
      replaceBtn.setAttribute('aria-pressed', 'true');
      const repInput = $('adg-ed-replace-input') as HTMLInputElement | null;
      setTimeout(() => repInput?.focus(), 50);
      return;
    }
  }
  const findInput = $('adg-ed-find-input') as HTMLInputElement | null;
  setTimeout(() => findInput?.focus(), 50);
}

function closeFindReplace() {
  const panel = $('adg-ed-findpanel');
  if (panel) panel.classList.remove('open');
  const btn = $('adg-ed-find-toggle');
  if (btn) btn.setAttribute('aria-expanded', 'false');
  findQuery = '';
  unwrapFindMarks();
  const countEl = $('adg-ed-find-count');
  if (countEl) countEl.textContent = '0';
}

function findPrev() {
  const marks = Array.from($('adg-ed-canvas')?.querySelectorAll<HTMLElement>('mark.adg-find-hit') || []);
  if (!marks.length) return;
  findIndex = (findIndex - 1 + marks.length) % marks.length;
  marks.forEach((m) => m.classList.remove('adg-find-current'));
  marks[findIndex].classList.add('adg-find-current');
  marks[findIndex].scrollIntoView({ block: 'center' });
  const countEl = $('adg-ed-find-count');
  if (countEl) countEl.textContent = `${findIndex + 1} / ${marks.length}`;
}

function findNext() {
  const marks = Array.from($('adg-ed-canvas')?.querySelectorAll<HTMLElement>('mark.adg-find-hit') || []);
  if (!marks.length) return;
  findIndex = (findIndex + 1) % marks.length;
  marks.forEach((m) => m.classList.remove('adg-find-current'));
  marks[findIndex].classList.add('adg-find-current');
  marks[findIndex].scrollIntoView({ block: 'center' });
  const countEl = $('adg-ed-find-count');
  if (countEl) countEl.textContent = `${findIndex + 1} / ${marks.length}`;
}

// ---- PDF preview + download ----
function showPdfPreview() {
  if (!doc) return;
  syncEditsFromDOM();
  saveToStorage();
  const overlay = $('adg-ed-pdf');
  const pages = $('adg-ed-pdf-pages');
  if (!overlay || !pages) return;
  pages.innerHTML = '';
  const opts = {
    toc: !!payload?.options?.toc,
    cover: !!payload?.options?.cover,
    tocOptions: getDocTocOptions(),
  };
  renderPagesInto(doc, pages, opts);
  const count = pages.querySelectorAll('.adg-page').length;
  const countEl = $('adg-ed-pdf-count');
  if (countEl) countEl.textContent = `${count} page${count === 1 ? '' : 's'} · ${countDocWords(doc).toLocaleString()} words`;
  overlay.classList.add('open');
  overlay.setAttribute('aria-hidden', 'false');
  pages.scrollTop = 0;
}

function closePdfPreview() {
  const overlay = $('adg-ed-pdf');
  if (overlay) {
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
  }
}

// ---- Boot ----
function showEmpty() {
  const empty = $('adg-ed-empty');
  const body = document.querySelector('.adg-ed-body');
  if (empty) empty.classList.add('open');
  if (body) (body as HTMLElement).style.display = 'none';
}

function switchTab(tab: 'pages' | 'outline' | 'inspector') {
  const pagesTab = $('adg-ed-tab-pages');
  const outlineTab = $('adg-ed-tab-outline');
  const inspectorTab = $('adg-ed-tab-inspector');
  const thumbs = $('adg-ed-thumbs');
  const outline = $('adg-ed-outline');
  const inspector = $('adg-ed-inspector');
  const inspectorToggle = $('adg-ed-inspector-toggle');

  pagesTab?.classList.toggle('active', tab === 'pages');
  outlineTab?.classList.toggle('active', tab === 'outline');
  inspectorTab?.classList.toggle('active', tab === 'inspector');
  if (inspectorToggle) inspectorToggle.setAttribute('aria-pressed', String(tab === 'inspector'));

  if (thumbs) thumbs.style.display = tab === 'pages' ? '' : 'none';
  if (outline) {
    outline.classList.toggle('active', tab === 'outline');
    outline.style.display = tab === 'outline' ? '' : 'none';
  }
  if (inspector) {
    inspector.style.display = tab === 'inspector' ? 'flex' : 'none';
    if (tab === 'inspector') renderInspector();
  }
}

function syncToggleButtons() {
  const coverBtn = $('adg-ed-toggle-cover');
  const tocBtn = $('adg-ed-toggle-toc');
  if (coverBtn) coverBtn.setAttribute('aria-pressed', String(!!payload?.options?.cover));
  if (tocBtn) tocBtn.setAttribute('aria-pressed', String(!!payload?.options?.toc));
}

function toggleCover() {
  if (!doc || !payload) return;
  syncEditsFromDOM();
  pushHistory();
  payload.options = payload.options || {};
  payload.options.cover = !payload.options.cover;
  renderCanvas();
  renderOutline();
  updateWords();
  syncToggleButtons();
  updateHistoryButtons();
  saveToStorage();
}

function toggleToc() {
  if (!doc || !payload) return;
  syncEditsFromDOM();
  pushHistory();
  payload.options = payload.options || {};
  payload.options.toc = !payload.options.toc;
  renderCanvas();
  renderOutline();
  updateWords();
  syncToggleButtons();
  updateHistoryButtons();
  saveToStorage();
}

function wireEvents() {
  const canvas = $('adg-ed-canvas');
  if (!canvas) return;
  const wrap = $('adg-ed-canvas-wrap');

  // Toolbar
  $('adg-ed-back')?.addEventListener('click', () => {
    syncEditsFromDOM();
    saveToStorage();
    window.location.href = '/smart-document-studio/workspace/';
  });
  $('adg-ed-goback')?.addEventListener('click', () => {
    window.location.href = '/smart-document-studio/workspace/';
  });
  $('adg-ed-undo')?.addEventListener('click', undo);
  $('adg-ed-redo')?.addEventListener('click', redo);
  $('adg-ed-zoom-out')?.addEventListener('click', () => setZoom(zoom - 0.1));
  $('adg-ed-zoom-in')?.addEventListener('click', () => setZoom(zoom + 0.1));
  $('adg-ed-zoom-label')?.addEventListener('click', () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 768) {
      fitEdToWidth();
    } else {
      setZoom(zoom === 1 ? 0.8 : 1);
    }
  });

  // Mobile sidebar drawer toggles
  $('adg-ed-sidebar-toggle')?.addEventListener('click', () => toggleEdSidebar());
  $('adg-ed-sidebar-close')?.addEventListener('click', () => toggleEdSidebar(false));
  $('adg-ed-sidebar-backdrop')?.addEventListener('click', () => toggleEdSidebar(false));

  // Responsive resize auto-fit
  let edResizeTimer: ReturnType<typeof setTimeout> | null = null;
  window.addEventListener('resize', () => {
    if (edResizeTimer) clearTimeout(edResizeTimer);
    edResizeTimer = setTimeout(() => {
      if (typeof window !== 'undefined' && window.innerWidth <= 768) {
        fitEdToWidth();
      }
    }, 150);
  });
  $('adg-ed-bold')?.addEventListener('click', () => fmtExec('bold'));
  $('adg-ed-italic')?.addEventListener('click', () => fmtExec('italic'));
  $('adg-ed-underline')?.addEventListener('click', () => fmtExec('underline'));
  $('adg-ed-strike')?.addEventListener('click', () => fmtExec('strikeThrough'));
  $('adg-ed-highlight')?.addEventListener('click', () => applyHighlight('#fef08a'));
  $('adg-ed-clear-fmt')?.addEventListener('click', clearFormatting);

  // Font family dropdown toggle & search & scope
  $('adg-ed-font-family-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleFontDropdown();
  });
  $('adg-ed-font-search')?.addEventListener('input', (e) => {
    renderFontList((e.target as HTMLInputElement).value);
  });
  document.querySelectorAll<HTMLElement>('[data-font-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const scope = btn.getAttribute('data-font-scope') as any;
      if (scope) {
        activeFontScope = scope;
        document.querySelectorAll<HTMLElement>('[data-font-scope]').forEach((b) => {
          b.classList.toggle('is-active', b === btn);
        });
      }
    });
  });
  document.addEventListener('click', (e) => {
    const wrap = $('adg-ed-font-family-wrap');
    if (wrap && !wrap.contains(e.target as Node)) {
      closeFontDropdown();
    }
  });

  // Font weight
  $('adg-ed-font-weight')?.addEventListener('change', (e) => {
    const weight = (e.target as HTMLSelectElement).value;
    if (!weight) return;
    const inner = activeEditableInner();
    if (!inner) return;
    inner.focus();
    const sel = window.getSelection();
    if (sel && savedRange && (!sel.rangeCount || sel.isCollapsed)) {
      sel.removeAllRanges();
      sel.addRange(savedRange);
    }
    syncEditsFromDOM();
    pushHistory();
    if (sel && !sel.isCollapsed && sel.rangeCount) {
      const range = sel.getRangeAt(0);
      const span = document.createElement('span');
      span.style.fontWeight = weight;
      try {
        range.surroundContents(span);
      } catch {
        document.execCommand('bold', false, undefined);
      }
    } else {
      const block = inner.closest<HTMLElement>('[data-sel]');
      if (block) {
        block.style.fontWeight = weight;
      }
    }
    syncEditsFromDOM();
    updateWords();
    scheduleAutosave();
    scheduleReflow();
  });

  $('adg-ed-font-size')?.addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement;
    const val = sel.value;
    if (!val) return;
    if (val === 'custom') {
      const custom = window.prompt('Enter font size in pt (e.g. 15pt, 22pt):', '12pt');
      if (custom && custom.trim()) {
        const clean = custom.trim().toLowerCase().endsWith('pt') ? custom.trim() : `${parseFloat(custom)}pt`;
        applyFontSize(clean);
      }
      sel.value = '';
    } else {
      applyFontSize(val);
    }
  });
  $('adg-ed-text-color')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    if (val) applyTextColor(val);
  });
  $('adg-ed-outdent')?.addEventListener('click', () => applyIndent('out'));
  $('adg-ed-indent')?.addEventListener('click', () => applyIndent('in'));
  $('adg-ed-insert-pagebreak')?.addEventListener('click', insertPageBreak);

  const lineSpacingSelect = $('adg-ed-line-spacing') as HTMLSelectElement | null;
  lineSpacingSelect?.addEventListener('change', () => {
    const val = lineSpacingSelect.value;
    canvas.style.setProperty('--adg-base-lh', val);
    if (payload) payload.lineSpacing = val;
    scheduleAutosave();
    scheduleReflow();
  });

  $('adg-ed-letter-spacing')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    if (!val) return;
    syncEditsFromDOM();
    pushHistory();
    const inner = activeEditableInner();
    const block = inner?.closest<HTMLElement>('[data-sel]');
    if (block) {
      block.style.letterSpacing = val;
    } else {
      if (!doc.metadata) doc.metadata = {} as any;
      if (!doc.metadata.typography) doc.metadata.typography = {};
      doc.metadata.typography.letterSpacing = val;
      renderCanvas();
    }
    syncEditsFromDOM();
    scheduleAutosave();
    scheduleReflow();
  });

  $('adg-ed-para-spacing')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    if (!val) return;
    syncEditsFromDOM();
    pushHistory();
    const inner = activeEditableInner();
    const block = inner?.closest<HTMLElement>('[data-sel]');
    if (block) {
      block.style.marginBottom = val;
    } else {
      if (!doc.metadata) doc.metadata = {} as any;
      if (!doc.metadata.typography) doc.metadata.typography = {};
      doc.metadata.typography.paragraphSpacing = val;
      renderCanvas();
    }
    syncEditsFromDOM();
    scheduleAutosave();
    scheduleReflow();
  });

  $('adg-ed-insert-paragraph')?.addEventListener('click', insertNewParagraph);
  $('adg-ed-insert-table')?.addEventListener('click', insertNewTable);
  const blockSelect = $('adg-ed-block') as HTMLSelectElement | null;
  blockSelect?.addEventListener('change', () => {
    if (!doc || !blockSelect.value) return;
    const inner = activeEditableInner();
    const block = inner?.closest?.<HTMLElement>('[data-sel]');
    const sel = block?.getAttribute('data-sel');
    if (sel && sel !== '-1') {
      convertSection(Number(sel), blockSelect.value);
    } else if (sel === '-1') {
      blockSelect.value = 'paragraph';
    }
  });

  // Cover / TOC toggles & modal
  $('adg-ed-toggle-cover')?.addEventListener('click', toggleCover);
  $('adg-ed-toggle-toc')?.addEventListener('click', toggleToc);
  $('adg-ed-toc-settings-btn')?.addEventListener('click', openTocModal);
  $('adg-ed-toc-close')?.addEventListener('click', closeTocModal);
  $('adg-ed-toc-cancel')?.addEventListener('click', closeTocModal);
  $('adg-ed-toc-backdrop')?.addEventListener('click', closeTocModal);

  // TOC Modal Tabs
  $('adg-toc-tab-styles')?.addEventListener('click', () => switchTocModalTab('styles'));
  $('adg-toc-tab-entries')?.addEventListener('click', () => switchTocModalTab('entries'));

  // Preset styles
  document.querySelectorAll<HTMLElement>('[data-ed-toc-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.getAttribute('data-ed-toc-preset') as TocStylePreset;
      if (p) {
        modalSelectedTocPreset = p;
        document.querySelectorAll<HTMLElement>('[data-ed-toc-preset]').forEach((b) => {
          const match = b.getAttribute('data-ed-toc-preset') === p;
          b.classList.toggle('is-active', match);
          b.setAttribute('aria-checked', match ? 'true' : 'false');
          const check = b.querySelector('.adg-toc-preset-check');
          if (check) check.classList.toggle('hidden', !match);
        });
        updateTocModalPreview();
      }
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        btn.click();
      }
    });
  });

  // Hierarchy levels
  document.querySelectorAll<HTMLElement>('[data-toc-max-level]').forEach((pill) => {
    pill.addEventListener('click', () => {
      const lvl = Number(pill.getAttribute('data-toc-max-level')) as TocMaxLevel;
      if (lvl === 1 || lvl === 2 || lvl === 3) {
        modalSelectedTocMaxLevel = lvl;
        document.querySelectorAll<HTMLElement>('[data-toc-max-level]').forEach((p) => {
          const match = Number(p.getAttribute('data-toc-max-level')) === lvl;
          p.classList.toggle('is-active', match);
          p.setAttribute('aria-pressed', match ? 'true' : 'false');
        });
        updateTocModalPreview();
      }
    });
  });

  // Leader styles
  document.querySelectorAll<HTMLElement>('[data-toc-leader]').forEach((pill) => {
    pill.addEventListener('click', () => {
      const leader = pill.getAttribute('data-toc-leader') as TocLeaderStyle;
      if (leader) {
        modalSelectedTocLeader = leader;
        document.querySelectorAll<HTMLElement>('[data-toc-leader]').forEach((p) => {
          const match = p.getAttribute('data-toc-leader') === leader;
          p.classList.toggle('is-active', match);
          p.setAttribute('aria-pressed', match ? 'true' : 'false');
        });
        updateTocModalPreview();
      }
    });
  });

  // Density spacing
  document.querySelectorAll<HTMLElement>('[data-toc-density]').forEach((pill) => {
    pill.addEventListener('click', () => {
      const density = pill.getAttribute('data-toc-density') as TocDensity;
      if (density === 'compact' || density === 'normal' || density === 'relaxed') {
        modalSelectedTocDensity = density;
        document.querySelectorAll<HTMLElement>('[data-toc-density]').forEach((p) => {
          const match = p.getAttribute('data-toc-density') === density;
          p.classList.toggle('is-active', match);
          p.setAttribute('aria-pressed', match ? 'true' : 'false');
        });
        updateTocModalPreview();
      }
    });
  });

  // Checkboxes & Title inputs for live preview
  $('adg-toc-opt-numbers')?.addEventListener('change', () => updateTocModalPreview());
  $('adg-toc-opt-pg')?.addEventListener('change', () => updateTocModalPreview());
  $('adg-toc-opt-title')?.addEventListener('input', () => updateTocModalPreview());

  // Entries List actions delegation
  const entriesListEl = $('adg-toc-entries-list');
  entriesListEl?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;

    // Up button
    const upBtn = target.closest<HTMLElement>('[data-entry-up]');
    if (upBtn) {
      const idx = Number(upBtn.getAttribute('data-entry-up'));
      if (idx > 0 && idx < modalDraftEntries.length) {
        const tmp = modalDraftEntries[idx];
        modalDraftEntries[idx] = modalDraftEntries[idx - 1];
        modalDraftEntries[idx - 1] = tmp;
        renderTocModalEntriesList();
        updateTocModalPreview();
      }
      return;
    }

    // Down button
    const downBtn = target.closest<HTMLElement>('[data-entry-down]');
    if (downBtn) {
      const idx = Number(downBtn.getAttribute('data-entry-down'));
      if (idx >= 0 && idx < modalDraftEntries.length - 1) {
        const tmp = modalDraftEntries[idx];
        modalDraftEntries[idx] = modalDraftEntries[idx + 1];
        modalDraftEntries[idx + 1] = tmp;
        renderTocModalEntriesList();
        updateTocModalPreview();
      }
      return;
    }

    // Level buttons (H1, H2, H3)
    const lvlBtn = target.closest<HTMLElement>('[data-entry-lvl]');
    if (lvlBtn) {
      const lvl = Number(lvlBtn.getAttribute('data-entry-lvl'));
      const idx = Number(lvlBtn.getAttribute('data-idx'));
      if (modalDraftEntries[idx] && (lvl === 1 || lvl === 2 || lvl === 3)) {
        modalDraftEntries[idx].level = lvl;
        renderTocModalEntriesList();
        updateTocModalPreview();
      }
      return;
    }

    // Reset button
    const resetBtn = target.closest<HTMLElement>('[data-entry-reset]');
    if (resetBtn) {
      const idx = Number(resetBtn.getAttribute('data-entry-reset'));
      if (modalDraftEntries[idx]) {
        delete modalDraftEntries[idx].customTitle;
        modalDraftEntries[idx].title = modalDraftEntries[idx].sourceHeadingText || '';
        renderTocModalEntriesList();
        updateTocModalPreview();
      }
      return;
    }

    // Delete button
    const delBtn = target.closest<HTMLElement>('[data-entry-del]');
    if (delBtn) {
      const idx = Number(delBtn.getAttribute('data-entry-del'));
      if (modalDraftEntries[idx]) {
        modalDraftEntries.splice(idx, 1);
        renderTocModalEntriesList();
        updateTocModalPreview();
      }
      return;
    }
  });

  entriesListEl?.addEventListener('input', (e) => {
    const target = e.target as HTMLElement;
    if (target.hasAttribute('data-entry-title')) {
      const idx = Number(target.getAttribute('data-entry-title'));
      if (modalDraftEntries[idx]) {
        const val = (target as HTMLInputElement).value;
        const entry = modalDraftEntries[idx];
        if (entry.isManual) {
          entry.title = val;
          entry.customTitle = val;
        } else {
          const rawSource = stripHeadingNumber(entry.sourceHeadingText || '');
          if (val !== rawSource) {
            entry.customTitle = val;
            entry.title = val;
          } else {
            delete entry.customTitle;
            entry.title = rawSource;
          }
        }
        updateTocModalPreview();
      }
    } else if (target.hasAttribute('data-entry-pg')) {
      const idx = Number(target.getAttribute('data-entry-pg'));
      if (modalDraftEntries[idx]) {
        modalDraftEntries[idx].pageNumber = Math.max(1, parseInt((target as HTMLInputElement).value) || 1);
        updateTocModalPreview();
      }
    }
  });

  // Add Manual Entry
  $('adg-toc-add-manual-btn')?.addEventListener('click', () => {
    const newId = 'toc-m-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    modalDraftEntries.push({
      id: newId,
      title: 'New Section',
      level: 1,
      isManual: true,
      customTitle: 'New Section',
      pageNumber: 1,
    });
    renderTocModalEntriesList();
    updateTocModalPreview();
    const lastInput = document.querySelector<HTMLInputElement>(`[data-entry-title="${modalDraftEntries.length - 1}"]`);
    lastInput?.focus();
    lastInput?.select();
  });

  // Reset All Overrides
  $('adg-toc-reset-all-btn')?.addEventListener('click', () => {
    for (const entry of modalDraftEntries) {
      if (!entry.isManual) {
        delete entry.customTitle;
        entry.title = entry.sourceHeadingText || entry.title;
      }
    }
    renderTocModalEntriesList();
    updateTocModalPreview();
  });

  // Refresh TOC
  $('adg-toc-refresh-btn')?.addEventListener('click', () => {
    if (!doc) return;
    syncEditsFromDOM();
    const curOpts = resolveTocOptions(doc, {
      ...getDocTocOptions(),
      style: modalSelectedTocPreset,
      maxLevel: modalSelectedTocMaxLevel,
      leaderStyle: modalSelectedTocLeader,
      density: modalSelectedTocDensity,
      entries: modalDraftEntries,
    });
    const res = syncTocEntries(doc, undefined, undefined, curOpts);
    modalDraftEntries = res.entries.map((e) => ({ ...e }));
    renderTocModalEntriesList();
    updateTocModalPreview();
  });

  // Apply to Document
  $('adg-ed-toc-apply')?.addEventListener('click', () => {
    const numCheck = $('adg-toc-opt-numbers') as HTMLInputElement | null;
    const pgCheck = $('adg-toc-opt-pg') as HTMLInputElement | null;
    const titleInput = $('adg-toc-opt-title') as HTMLInputElement | null;
    applyTocOptions({
      style: modalSelectedTocPreset,
      maxLevel: modalSelectedTocMaxLevel,
      leaderStyle: modalSelectedTocLeader,
      density: modalSelectedTocDensity,
      showNumbers: numCheck ? numCheck.checked : true,
      showPageNumbers: pgCheck ? pgCheck.checked : true,
      title: (titleInput?.value || '').trim() || 'Table of Contents',
      entries: modalDraftEntries,
    });
  });

  // Header & Footer button
  $('adg-ed-hf-btn')?.addEventListener('click', () => {
    switchTab('inspector');
    const panel = $('adg-ed-inspector');
    if (panel) {
      const cards = Array.from(panel.querySelectorAll<HTMLElement>('.adg-ed-inspector-card'));
      const hfCard = cards.find((c) => c.textContent?.includes('Headers & Footers'));
      if (hfCard) {
        hfCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        hfCard.classList.add('ring-2', 'ring-link', 'ring-offset-1');
        setTimeout(() => hfCard.classList.remove('ring-2', 'ring-link', 'ring-offset-1'), 1500);
      }
    }
    const page = document.querySelector<HTMLElement>('.adg-page.adg-ed-active-page') || document.querySelector<HTMLElement>('.adg-page');
    const header = page?.querySelector<HTMLElement>('.adg-header-content');
    if (header) {
      header.focus();
    }
  });

  // Page numbering modal
  $('adg-ed-pn-settings-btn')?.addEventListener('click', openPageNumberModal);
  $('adg-ed-pn-close')?.addEventListener('click', closePageNumberModal);
  $('adg-ed-pn-cancel')?.addEventListener('click', closePageNumberModal);
  $('adg-ed-pn-backdrop')?.addEventListener('click', closePageNumberModal);
  document.querySelectorAll<HTMLElement>('[data-pn-position]').forEach((pill) => {
    pill.addEventListener('click', () => {
      setPnPillActive('[data-pn-position]', 'data-pn-position', pill.getAttribute('data-pn-position') || 'bottom-right');
      renderPnPreview();
    });
  });
  document.querySelectorAll<HTMLElement>('[data-pn-format]').forEach((pill) => {
    pill.addEventListener('click', () => {
      setPnPillActive('[data-pn-format]', 'data-pn-format', pill.getAttribute('data-pn-format') || 'arabic');
      renderPnPreview();
    });
  });
  const pnModal = $('adg-ed-pn-modal');
  pnModal?.addEventListener('input', () => renderPnPreview());
  pnModal?.addEventListener('change', () => renderPnPreview());
  $('adg-pn-add-section')?.addEventListener('click', () => {
    const host = $('adg-pn-sections');
    if (!host) return;
    const empty = host.querySelector('.adg-pn-empty');
    if (empty) empty.remove();
    const idx = host.querySelectorAll('[data-pn-section]').length;
    host.insertAdjacentHTML(
      'beforeend',
      pnSectionRowHtml({ id: `pn-section-${idx + 1}`, startPage: idx === 0 ? 1 : idx + 1, endPage: null }, idx),
    );
    renderPnPreview();
  });
  $('adg-pn-sections')?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-pn-sec-del]');
    if (!btn) return;
    btn.closest('[data-pn-section]')?.remove();
    renderPnPreview();
  });
  $('adg-ed-pn-apply')?.addEventListener('click', () => {
    applyPageNumberOptions(readPnDraftFromModal());
  });

  // Document setup: size, margins, and style template
  $('adg-ed-page-size')?.addEventListener('change', (e) => {
    syncEditsFromDOM();
    const size = (e.target as HTMLSelectElement).value as any;
    const curr = getPageSetup();
    pushHistory();
    setPageSetup({ ...curr, size });
    renderCanvas();
    renderThumbs();
    saveToStorage();
  });

  $('adg-ed-page-margins')?.addEventListener('change', (e) => {
    syncEditsFromDOM();
    const margins = (e.target as HTMLSelectElement).value as any;
    const curr = getPageSetup();
    pushHistory();
    setPageSetup({ ...curr, margins });
    renderCanvas();
    renderThumbs();
    saveToStorage();
  });

  $('adg-ed-presets-btn')?.addEventListener('click', openPresetsModal);
  $('adg-ed-presets-backdrop')?.addEventListener('click', closePresetsModal);
  $('adg-ed-presets-close')?.addEventListener('click', closePresetsModal);

  document.querySelectorAll<HTMLElement>('[data-ed-style-preset]').forEach((card) => {
    card.addEventListener('click', () => {
      const p = card.getAttribute('data-ed-style-preset');
      if (p) applyEditorPreset(p);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const p = card.getAttribute('data-ed-style-preset');
        if (p) applyEditorPreset(p);
      }
    });
  });

  const presetsModal = $('adg-ed-presets-modal');
  const tocModal = $('adg-ed-toc-modal');
  const pnKeyModal = $('adg-ed-pn-modal');
  const typoModal = $('adg-ed-typography-modal');
  const fontDropdown = $('adg-ed-font-dropdown');

  $('adg-ed-typography-btn')?.addEventListener('click', openTypographyModal);
  $('adg-ed-typography-close')?.addEventListener('click', closeTypographyModal);
  $('adg-ed-typography-cancel')?.addEventListener('click', closeTypographyModal);
  $('adg-ed-typography-backdrop')?.addEventListener('click', closeTypographyModal);

  document.querySelectorAll<HTMLElement>('[data-typo-preset]').forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.getAttribute('data-typo-preset');
      const preset = FONT_PAIRING_PRESETS.find((pr) => pr.id === id);
      if (preset) {
        modalDraftTypography.headingFont = preset.headingFont;
        modalDraftTypography.bodyFont = preset.bodyFont;
        const hSel = $('adg-typo-heading-font') as HTMLSelectElement | null;
        const bSel = $('adg-typo-body-font') as HTMLSelectElement | null;
        if (hSel) hSel.value = preset.headingFont;
        if (bSel) bSel.value = preset.bodyFont;
        renderTypographyPreview();
      }
    });
  });

  $('adg-typo-heading-font')?.addEventListener('change', (e) => {
    modalDraftTypography.headingFont = (e.target as HTMLSelectElement).value;
    renderTypographyPreview();
  });
  $('adg-typo-body-font')?.addEventListener('change', (e) => {
    modalDraftTypography.bodyFont = (e.target as HTMLSelectElement).value;
    renderTypographyPreview();
  });
  $('adg-typo-base-size')?.addEventListener('change', (e) => {
    modalDraftTypography.baseFontSize = (e.target as HTMLSelectElement).value;
    renderTypographyPreview();
  });
  $('adg-typo-line-height')?.addEventListener('change', (e) => {
    modalDraftTypography.lineHeight = (e.target as HTMLSelectElement).value;
    renderTypographyPreview();
  });
  $('adg-typo-para-spacing')?.addEventListener('change', (e) => {
    modalDraftTypography.paragraphSpacing = (e.target as HTMLSelectElement).value;
    renderTypographyPreview();
  });
  $('adg-typo-letter-spacing')?.addEventListener('change', (e) => {
    modalDraftTypography.letterSpacing = (e.target as HTMLSelectElement).value;
    renderTypographyPreview();
  });

  $('adg-ed-typography-reset')?.addEventListener('click', () => {
    modalDraftTypography = { ...DEFAULT_TYPOGRAPHY_OPTIONS, headingFont: '', bodyFont: '' };
    const hSel = $('adg-typo-heading-font') as HTMLSelectElement | null;
    const bSel = $('adg-typo-body-font') as HTMLSelectElement | null;
    const sizeSel = $('adg-typo-base-size') as HTMLSelectElement | null;
    const lhSel = $('adg-typo-line-height') as HTMLSelectElement | null;
    const pSel = $('adg-typo-para-spacing') as HTMLSelectElement | null;
    const trkSel = $('adg-typo-letter-spacing') as HTMLSelectElement | null;
    if (hSel) hSel.value = '';
    if (bSel) bSel.value = '';
    if (sizeSel) sizeSel.value = '11pt';
    if (lhSel) lhSel.value = '1.6';
    if (pSel) pSel.value = '10pt';
    if (trkSel) trkSel.value = 'normal';
    renderTypographyPreview();
  });

  $('adg-ed-typography-apply')?.addEventListener('click', () => {
    applyTypographyOptions(modalDraftTypography);
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (typoModal && !typoModal.classList.contains('hidden')) {
        closeTypographyModal();
        return;
      }
      if (fontDropdown && !fontDropdown.classList.contains('hidden')) {
        closeFontDropdown();
        return;
      }
      if (pnKeyModal && !pnKeyModal.classList.contains('hidden')) {
        closePageNumberModal();
        return;
      }
      if (tocModal && !tocModal.classList.contains('hidden')) {
        closeTocModal();
        return;
      }
      if (presetsModal && !presetsModal.classList.contains('hidden')) {
        closePresetsModal();
        return;
      }
    }
  });

  $('adg-ed-doc-style')?.addEventListener('change', (e) => {
    syncEditsFromDOM();
    const style = (e.target as HTMLSelectElement).value as any;
    if (!doc.metadata) doc.metadata = {} as any;
    pushHistory();
    doc.metadata.style = style;
    if (payload) payload.style = style;
    updateEditorPresetCards(style);
    renderCanvas();
    renderThumbs();
    saveToStorage();
  });

  // Formatting toolbar: quick heading/list buttons + block alignment. Both
  // reuse the existing model operations (convertSection / pushHistory) so undo,
  // autosave and the reflow behave exactly like the block select.
  document.querySelectorAll<HTMLButtonElement>('.adg-fmt-group [data-block]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const type = btn.getAttribute('data-block');
      if (!type) return;
      const idx = toolbarTargetIndex();
      if (idx < 0) return;
      if (blockSelect) blockSelect.value = type;
      convertSection(idx, type);
      syncFormatButtons();
    });
  });
  document.querySelectorAll<HTMLButtonElement>('.adg-fmt-group [data-align]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const value = btn.getAttribute('data-align');
      if (!value) return;
      applyTextAlign(value);
    });
  });

  // Sidebar tabs + thumbs + outline + inspector
  $('adg-ed-tab-pages')?.addEventListener('click', () => switchTab('pages'));
  $('adg-ed-tab-outline')?.addEventListener('click', () => switchTab('outline'));
  $('adg-ed-tab-inspector')?.addEventListener('click', () => switchTab('inspector'));
  const thumbs = $('adg-ed-thumbs');
  thumbs?.addEventListener('click', (e) => {
    const actBtn = (e.target as HTMLElement).closest?.<HTMLElement>('[data-page-act]');
    if (actBtn) {
      e.stopPropagation();
      const act = actBtn.dataset.pageAct;
      const pIdx = Number(actBtn.dataset.pageIdx);
      if (act === 'add') addPage(pIdx);
      else if (act === 'dup') duplicatePage(pIdx);
      else if (act === 'del') deletePage(pIdx);
      return;
    }
    const thumb = (e.target as HTMLElement).closest?.<HTMLElement>('.adg-ed-thumb');
    if (!thumb) return;
    const pageNum = Number(thumb.dataset.page);
    if (Number.isNaN(pageNum)) return;
    const page = canvas.querySelector<HTMLElement>(`.adg-page[data-page="${pageNum}"]`);
    if (page) {
      page.scrollIntoView({ block: 'start', behavior: 'smooth' });
      if (typeof window !== 'undefined' && window.innerWidth <= 768) {
        toggleEdSidebar(false);
      }
    }
  });
  const outline = $('adg-ed-outline');
  outline?.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest?.<HTMLElement>('.adg-outline-item');
    if (!item) return;
    const idx = Number(item.getAttribute('data-idx'));
    if (Number.isNaN(idx) || idx < 0) return;
    const block = canvas.querySelector<HTMLElement>(`[data-sel="${idx}"]`);
    if (!block) return;
    block.scrollIntoView({ block: 'center', behavior: 'smooth' });
    block.classList.add('adg-toc-highlight');
    setTimeout(() => block.classList.remove('adg-toc-highlight'), 1500);
    if (typeof window !== 'undefined' && window.innerWidth <= 768) {
      toggleEdSidebar(false);
    }
  });

  // Active page tracking on scroll (rAF-throttled)
  wrap?.addEventListener('scroll', () => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      updateActivePageFromScroll();
    });
  });

  // Save
  $('adg-ed-save')?.addEventListener('click', () => {
    syncEditsFromDOM();
    saveToStorage();
    flashSaved();
    updateWords();
  });

  // Find & Replace
  $('adg-ed-find-toggle')?.addEventListener('click', () => {
    const panel = $('adg-ed-findpanel');
    if (panel?.classList.contains('open')) {
      closeFindReplace();
    } else {
      openFindReplace(false);
    }
  });
  $('adg-ed-find-toggle-replace')?.addEventListener('click', () => {
    const row = $('adg-ed-replacerow');
    const btn = $('adg-ed-find-toggle-replace');
    if (!row) return;
    const isHidden = row.classList.toggle('hidden');
    if (btn) btn.setAttribute('aria-pressed', String(!isHidden));
    if (!isHidden) {
      const repInput = $('adg-ed-replace-input') as HTMLInputElement | null;
      repInput?.focus();
    }
  });
  $('adg-ed-find-case')?.addEventListener('click', () => {
    findMatchCase = !findMatchCase;
    const btn = $('adg-ed-find-case');
    if (btn) btn.setAttribute('aria-pressed', String(findMatchCase));
    if (findQuery) runFind(findQuery);
  });
  const findInput = $('adg-ed-find-input') as HTMLInputElement | null;
  findInput?.addEventListener('input', () => runFind(findInput.value));
  findInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) findPrev();
      else findNext();
    }
  });
  const replaceInput = $('adg-ed-replace-input') as HTMLInputElement | null;
  replaceInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      replaceCurrentMatch();
    }
  });
  $('adg-ed-replace-btn')?.addEventListener('click', replaceCurrentMatch);
  $('adg-ed-replace-all-btn')?.addEventListener('click', replaceAllMatches);
  $('adg-ed-find-prev')?.addEventListener('click', findPrev);
  $('adg-ed-find-next')?.addEventListener('click', findNext);
  $('adg-ed-find-close')?.addEventListener('click', closeFindReplace);

  // PDF preview + direct download
  $('adg-ed-preview')?.addEventListener('click', showPdfPreview);
  $('adg-ed-download')?.addEventListener('click', (e) => {
    if (!doc) {
      showDownloadToast('error', {
        title: 'PDF download failed',
        message: 'No document loaded to download.',
      });
      return;
    }
    syncEditsFromDOM();
    saveToStorage();
    const printOpts = {
      toc: !!payload?.options?.toc,
      cover: !!payload?.options?.cover,
      tocOptions: getDocTocOptions(),
    };
    executeDownloadPdf({
      doc,
      printOpts,
      button: e.currentTarget as HTMLElement,
    });
  });
  $('adg-ed-pdf-back')?.addEventListener('click', closePdfPreview);
  $('adg-ed-pdf-download')?.addEventListener('click', (e) => {
    if (!doc) {
      showDownloadToast('error', {
        title: 'PDF download failed',
        message: 'No document loaded to download.',
      });
      return;
    }
    syncEditsFromDOM();
    saveToStorage();
    const printOpts = {
      toc: !!payload?.options?.toc,
      cover: !!payload?.options?.cover,
      tocOptions: getDocTocOptions(),
    };
    executeDownloadPdf({
      doc,
      printOpts,
      button: e.currentTarget as HTMLElement,
    });
  });

  // Paste sanitization on canvas: clean dirty inline styles while keeping structure
  canvas.addEventListener('paste', (e) => {
    const target = (e.target as HTMLElement)?.closest('[contenteditable]');
    if (!target) return;
    const clip = e.clipboardData;
    if (!clip) return;
    e.preventDefault();
    syncEditsFromDOM();
    pushHistory();

    const rawHtml = clip.getData('text/html');
    const plainText = clip.getData('text/plain');

    if (rawHtml && rawHtml.trim()) {
      const clean = sanitizePastedHTML(rawHtml);
      document.execCommand('insertHTML', false, clean);
    } else if (plainText) {
      document.execCommand('insertText', false, plainText);
    }

    syncEditsFromDOM();
    updateWords();
    scheduleAutosave();
    scheduleReflow();
  });

  // Add subtitle button (rendered in the title block when subtitle is absent)
  // + TOC entry navigation + image selection / deselection + page break deletion + page actions.
  canvas.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const actBtn = target.closest?.<HTMLElement>('[data-page-act]');
    if (actBtn) {
      e.preventDefault();
      e.stopPropagation();
      const act = actBtn.dataset.pageAct;
      const pIdx = Number(actBtn.dataset.pageIdx);
      if (act === 'add') addPage(pIdx);
      else if (act === 'dup') duplicatePage(pIdx);
      else if (act === 'del') deletePage(pIdx);
      return;
    }
    // Canvas Table of Contents Reset button
    const resetBtn = target.closest<HTMLElement>('.adg-toc-item-reset-btn');
    if (resetBtn) {
      e.preventDefault();
      e.stopPropagation();
      const resetId = resetBtn.getAttribute('data-toc-reset-id');
      if (resetId && doc?.metadata?.tocOptions?.entries) {
        const entry = doc.metadata.tocOptions.entries.find((it) => it.id === resetId);
        if (entry) {
          pushHistory();
          delete entry.customTitle;
          entry.title = entry.sourceHeadingText || '';
          saveToStorage();
          renderCanvas();
          renderThumbs();
          if ($('adg-ed-tab-inspector')?.classList.contains('active')) renderInspector();
        }
      }
      return;
    }

    const tocItem = target.closest?.<HTMLElement>('.adg-toc-item');
    if (tocItem && !target.closest?.('.adg-toc-label') && !target.closest?.('.adg-toc-item-reset-btn')) {
      e.preventDefault();
      const origHidxAttr = tocItem.getAttribute('data-orig-head') ?? tocItem.getAttribute('data-toc-item');
      const hidx = Number(origHidxAttr);
      if (Number.isFinite(hidx) && hidx >= 0) {
        const headingEl = canvas.querySelector<HTMLElement>(`#adg-head-${hidx}`);
        if (headingEl) {
          headingEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          headingEl.classList.remove('adg-toc-highlight');
          void headingEl.offsetWidth;
          headingEl.classList.add('adg-toc-highlight');
          setTimeout(() => headingEl.classList.remove('adg-toc-highlight'), 1800);
          return;
        }
      }
      const targetPg = Number(tocItem.getAttribute('data-toc-target'));
      if (Number.isFinite(targetPg) && targetPg >= 1) {
        const pageEl = canvas.querySelector<HTMLElement>(`.adg-page[data-page="${targetPg}"]`);
        if (pageEl) {
          pageEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          pageEl.classList.add('ring-2', 'ring-link/50');
          setTimeout(() => pageEl.classList.remove('ring-2', 'ring-link/50'), 1500);
          return;
        }
      }
    }
    const delBreak = target.closest<HTMLElement>('button[data-del-break]');
    if (delBreak) {
      e.preventDefault();
      const breakIdx = Number(delBreak.getAttribute('data-del-break'));
      if (Number.isFinite(breakIdx)) deleteSection(breakIdx);
      return;
    }
    const quickTableDel = target.closest<HTMLElement>('[data-quick-table-act="del-table"]');
    if (quickTableDel) {
      e.preventDefault();
      e.stopPropagation();
      const tIdx = Number(quickTableDel.getAttribute('data-del-table'));
      if (Number.isFinite(tIdx)) deleteTable(tIdx);
      return;
    }
    const subtitleBtn = target.closest?.<HTMLElement>('[data-add-subtitle]');
    if (subtitleBtn && doc) {
      doc.metadata.subtitle = ' ';
      renderCanvas();
      renderOutline();
      updateWords();
      saveToStorage();
      return;
    }
    const imgWrap = target.closest?.<HTMLElement>('.adg-image-wrap[data-sel]');
    if (imgWrap) {
      e.preventDefault();
      const sel = Number(imgWrap.getAttribute('data-sel'));
      if (!Number.isNaN(sel)) selectImage(sel);
      return;
    }
    if (selectedImageSel >= 0) deselectImage();
    if ($('adg-ed-tab-inspector')?.classList.contains('active')) {
      renderInspector();
    }
  });

  // Table column resize on mousedown
  canvas.addEventListener('mousedown', (e) => {
    const handle = (e.target as HTMLElement).closest<HTMLElement>('.adg-col-resize-handle');
    if (handle) {
      initColumnResize(e, handle);
    }
  });

  // Table right-click context menu
  canvas.addEventListener('contextmenu', (e) => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>('th[data-cell], td[data-cell]');
    if (cell) {
      showTableContextMenu(e, cell);
    }
  });

  // Prevent tablebar buttons from stealing focus on mousedown
  document.querySelectorAll<HTMLElement>('#adg-ed-tablebar button').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
  });

  // Contextual Table Toolbar buttons
  $('adg-tbl-add-row-above')?.addEventListener('click', () => addTableRow('above'));
  $('adg-tbl-add-row-below')?.addEventListener('click', () => addTableRow('below'));
  $('adg-tbl-del-row')?.addEventListener('click', () => deleteTableRow());
  $('adg-tbl-add-col-left')?.addEventListener('click', () => addTableColumn('left'));
  $('adg-tbl-add-col-right')?.addEventListener('click', () => addTableColumn('right'));
  $('adg-tbl-del-col')?.addEventListener('click', () => deleteTableColumn());
  $('adg-tbl-align-left')?.addEventListener('click', () => setTableCellAlignment('left'));
  $('adg-tbl-align-center')?.addEventListener('click', () => setTableCellAlignment('center'));
  $('adg-tbl-align-right')?.addEventListener('click', () => setTableCellAlignment('right'));
  $('adg-tbl-cell-bg')?.addEventListener('change', (e) => setTableCellBackground((e.target as HTMLSelectElement).value));
  $('adg-tbl-border-style')?.addEventListener('change', (e) => setTableBorders((e.target as HTMLSelectElement).value as any));
  $('adg-tbl-merge-cells')?.addEventListener('click', () => mergeTableCell());
  $('adg-tbl-split-cell')?.addEventListener('click', () => splitTableCell());
  $('adg-tbl-del-table')?.addEventListener('click', () => deleteTable());

  // Right-click context menu item actions
  document.querySelectorAll<HTMLElement>('#adg-ed-table-context-menu [data-menu-action]').forEach((item) => {
    item.addEventListener('click', () => {
      const action = item.getAttribute('data-menu-action');
      const cell = contextMenuTargetCell;
      hideTableContextMenu();
      if (action === 'add-row-above') addTableRow('above');
      else if (action === 'add-row-below') addTableRow('below');
      else if (action === 'del-row') deleteTableRow();
      else if (action === 'add-col-left') addTableColumn('left');
      else if (action === 'add-col-right') addTableColumn('right');
      else if (action === 'del-col') deleteTableColumn();
      else if (action === 'align-left') setTableCellAlignment('left');
      else if (action === 'align-center') setTableCellAlignment('center');
      else if (action === 'align-right') setTableCellAlignment('right');
      else if (action === 'merge-cells') mergeTableCell();
      else if (action === 'split-cell') splitTableCell();
      else if (action === 'del-table') {
        const info = getActiveTableCellInfo(cell);
        deleteTable(info?.sectionIdx);
      }
    });
  });

  // Image toolbar: align / width / replace / delete
  document.querySelectorAll<HTMLButtonElement>('#adg-ed-imgbar [data-img-align]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const align = btn.getAttribute('data-img-align');
      if (align !== 'left' && align !== 'center' && align !== 'right') return;
      applyImageOp((s) => {
        s.align = align;
      });
    })
  );
  const imgWidthSel = $('adg-ed-img-width') as HTMLSelectElement | null;
  imgWidthSel?.addEventListener('change', () => {
    const w = Number(imgWidthSel.value);
    if (!Number.isFinite(w) || w < 15 || w > 100) return;
    applyImageOp((s) => {
      s.width = w;
    });
  });
  let imageOpMode: 'replace' | 'insert' = 'replace';
  $('adg-ed-img-delete')?.addEventListener('click', deleteSelectedImage);
  $('adg-ed-img-replace')?.addEventListener('click', () => {
    imageOpMode = 'replace';
    ($('adg-ed-img-input') as HTMLInputElement | null)?.click();
  });
  $('adg-ed-insert-image')?.addEventListener('click', () => {
    imageOpMode = 'insert';
    ($('adg-ed-img-input') as HTMLInputElement | null)?.click();
  });
  const imgInput = $('adg-ed-img-input') as HTMLInputElement | null;
  imgInput?.addEventListener('change', async () => {
    const f = imgInput.files?.[0];
    imgInput.value = '';
    if (!f) return;
    const dataUrl = await fileToScaledDataUrl(f);
    if (!dataUrl) return;
    if (imageOpMode === 'replace' && selectedImageSel >= 0) {
      applyImageOp((s) => {
        s.src = dataUrl;
      });
    } else {
      insertNewImage(dataUrl);
    }
  });

  // Contextual Selection Toolbar buttons
  const ctxButtons = [
    { id: 'adg-ctx-bold', action: () => fmtExec('bold') },
    { id: 'adg-ctx-italic', action: () => fmtExec('italic') },
    { id: 'adg-ctx-underline', action: () => fmtExec('underline') },
    { id: 'adg-ctx-strike', action: () => fmtExec('strikeThrough') },
    { id: 'adg-ctx-h1', action: () => { const i = toolbarTargetIndex(); if (i >= 0) convertSection(i, 'heading1'); } },
    { id: 'adg-ctx-h2', action: () => { const i = toolbarTargetIndex(); if (i >= 0) convertSection(i, 'heading2'); } },
    { id: 'adg-ctx-h3', action: () => { const i = toolbarTargetIndex(); if (i >= 0) convertSection(i, 'heading3'); } },
    { id: 'adg-ctx-p', action: () => { const i = toolbarTargetIndex(); if (i >= 0) convertSection(i, 'paragraph'); } },
    { id: 'adg-ctx-bullet', action: () => { const i = toolbarTargetIndex(); if (i >= 0) convertSection(i, 'bullet_list'); } },
    { id: 'adg-ctx-align-left', action: () => applyTextAlign('left') },
    { id: 'adg-ctx-align-center', action: () => applyTextAlign('center') },
    { id: 'adg-ctx-align-right', action: () => applyTextAlign('right') },
    { id: 'adg-ctx-highlight', action: () => applyHighlight('#fef08a') },
    { id: 'adg-ctx-clear', action: () => clearFormatting() },
  ];
  ctxButtons.forEach(({ id, action }) => {
    const b = $(id);
    if (!b) return;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => {
      e.preventDefault();
      action();
      syncFormatButtons();
      updateContextBar();
    });
  });

  document.addEventListener('pointerdown', (e) => {
    const bar = $('adg-ed-context-bar');
    if (bar && !bar.contains(e.target as Node)) {
      const inCanvas = (e.target as HTMLElement)?.closest('#adg-ed-canvas');
      if (!inCanvas) bar.classList.add('hidden');
    }
    const tMenu = $('adg-ed-table-context-menu');
    if (tMenu && !tMenu.classList.contains('hidden') && !tMenu.contains(e.target as Node)) {
      hideTableContextMenu();
    }
    const tBar = $('adg-ed-tablebar');
    if (tBar && !tBar.classList.contains('hidden') && !tBar.contains(e.target as Node)) {
      const inTable = (e.target as HTMLElement)?.closest?.('.adg-table-wrap, th[data-cell], td[data-cell]');
      if (!inTable) hideTableBar();
    }
  });
  canvas.addEventListener('mouseup', () => setTimeout(updateContextBar, 10));

  // Floating Inserter controls (divider between blocks + quick add menu)
  const canvasWrap = $('adg-ed-canvas-wrap');
  const inserterLine = $('adg-ed-inserter-line');
  const inserterBtn = $('adg-ed-inserter-btn');
  const inserterMenu = $('adg-ed-inserter-menu');

  if (canvasWrap && inserterLine && inserterBtn && inserterMenu) {
    canvasWrap.addEventListener('mousemove', (e) => {
      if (!inserterMenu.classList.contains('hidden')) return;
      const target = e.target as HTMLElement;
      const block = target.closest<HTMLElement>('.adg-block[data-sel]');
      if (!block) {
        if (!target.closest?.('.adg-inserter-line')) {
          inserterLine.classList.add('hidden');
        }
        return;
      }
      const sel = Number(block.getAttribute('data-sel'));
      if (Number.isNaN(sel) || sel < 0) {
        inserterLine.classList.add('hidden');
        return;
      }
      const page = block.closest<HTMLElement>('.adg-page');
      if (!page) return;

      const rect = block.getBoundingClientRect();
      const wrapRect = canvasWrap.getBoundingClientRect();
      const pageRect = page.getBoundingClientRect();
      const distToTop = Math.abs(e.clientY - rect.top);
      const distToBot = Math.abs(e.clientY - rect.bottom);

      if (distToTop <= 16) {
        activeInsertTargetIdx = sel;
        const topPx = rect.top - wrapRect.top + canvasWrap.scrollTop;
        inserterLine.style.top = `${topPx}px`;
        inserterLine.style.width = `${Math.min(pageRect.width - 60, 680)}px`;
        inserterLine.classList.remove('hidden');
      } else if (distToBot <= 16) {
        activeInsertTargetIdx = sel + 1;
        const topPx = rect.bottom - wrapRect.top + canvasWrap.scrollTop;
        inserterLine.style.top = `${topPx}px`;
        inserterLine.style.width = `${Math.min(pageRect.width - 60, 680)}px`;
        inserterLine.classList.remove('hidden');
      } else {
        inserterLine.classList.add('hidden');
      }
    });

    inserterBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const lineRect = inserterLine.getBoundingClientRect();
      const wrapRect = canvasWrap.getBoundingClientRect();
      inserterMenu.style.top = `${lineRect.bottom - wrapRect.top + canvasWrap.scrollTop}px`;
      inserterMenu.style.left = `${lineRect.left - wrapRect.left + lineRect.width / 2}px`;
      inserterMenu.classList.toggle('hidden');
    });

    inserterMenu.addEventListener('click', (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>('[data-ins-type]');
      if (!item) return;
      e.stopPropagation();
      const type = item.getAttribute('data-ins-type') || 'paragraph';
      insertBlockAt(activeInsertTargetIdx >= 0 ? activeInsertTargetIdx : doc?.sections.length || 0, type);
    });

    document.addEventListener('click', (e) => {
      if (!(e.target as HTMLElement).closest?.('#adg-ed-inserter-menu') && !(e.target as HTMLElement).closest?.('#adg-ed-inserter-btn')) {
        inserterMenu.classList.add('hidden');
        inserterLine.classList.add('hidden');
      }
    });
  }

  // Keyboard shortcuts
  canvas.addEventListener('keydown', (e) => {
    if (!doc) return;
    // Image selection shortcuts (image blocks are not contenteditable).
    if (selectedImageSel >= 0 && !(e.target as HTMLElement).closest?.('[contenteditable]')) {
      if (e.key === 'Escape') {
        e.preventDefault();
        deselectImage();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelectedImage();
        return;
      }
    }
    const editableEl = (e.target as HTMLElement).closest?.('[contenteditable]');
    if (!editableEl) return;
    const block = (editableEl as HTMLElement).closest?.<HTMLElement>('[data-sel]');
    const inFrontMatter = !block && (editableEl as HTMLElement).closest('[data-cover], [data-toc-head]');
    const mod = e.ctrlKey || e.metaKey;

    // Formatting & Navigation shortcuts
    if (mod && e.key === 'Enter') {
      e.preventDefault();
      insertPageBreak();
      return;
    }
    if (mod && e.key === '\\') {
      e.preventDefault();
      clearFormatting();
      return;
    }
    if (mod && e.altKey && (e.key === '1' || e.code === 'Digit1')) {
      e.preventDefault();
      const i = toolbarTargetIndex();
      if (i >= 0) convertSection(i, 'heading1');
      return;
    }
    if (mod && e.altKey && (e.key === '2' || e.code === 'Digit2')) {
      e.preventDefault();
      const i = toolbarTargetIndex();
      if (i >= 0) convertSection(i, 'heading2');
      return;
    }
    if (mod && e.altKey && (e.key === '3' || e.code === 'Digit3')) {
      e.preventDefault();
      const i = toolbarTargetIndex();
      if (i >= 0) convertSection(i, 'heading3');
      return;
    }
    if (mod && e.altKey && (e.key === '0' || e.code === 'Digit0')) {
      e.preventDefault();
      const i = toolbarTargetIndex();
      if (i >= 0) convertSection(i, 'paragraph');
      return;
    }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'x') {
      e.preventDefault();
      fmtExec('strikeThrough');
      return;
    }
    if (mod && e.key.toLowerCase() === 'f' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      openFindReplace(false);
      return;
    }
    if (mod && e.key.toLowerCase() === 'h' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      openFindReplace(true);
      return;
    }
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      e.stopPropagation();
      redo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      fmtExec('bold');
      return;
    }
    if (mod && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      fmtExec('italic');
      return;
    }
    if (mod && e.key.toLowerCase() === 'u') {
      e.preventDefault();
      fmtExec('underline');
      return;
    }
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      syncEditsFromDOM();
      saveToStorage();
      flashSaved();
      updateWords();
      return;
    }
    if (e.key === 'Escape') {
      closeFindReplace();
      $('adg-ed-context-bar')?.classList.add('hidden');
      deselectImage();
      closePresetsModal();
      hideTableBar();
      hideTableContextMenu();
      return;
    }

    // Table cell navigation via Tab / Shift+Tab
    const cell = (e.target as HTMLElement).closest<HTMLElement>('th[data-cell], td[data-cell]');
    if (cell && e.key === 'Tab') {
      e.preventDefault();
      const table = cell.closest('table');
      if (table) {
        const allCells = Array.from(table.querySelectorAll<HTMLElement>('th[data-cell], td[data-cell]'));
        const curIdx = allCells.indexOf(cell);
        if (!e.shiftKey) {
          if (curIdx >= 0 && curIdx < allCells.length - 1) {
            allCells[curIdx + 1].focus();
          } else if (curIdx === allCells.length - 1) {
            addTableRow('below');
          }
        } else {
          if (curIdx > 0) {
            allCells[curIdx - 1].focus();
          }
        }
      }
      return;
    }

    // List item Tab indentation and Enter handling
    const li = (e.target as HTMLElement).closest<HTMLElement>('li.adg-li');
    if (li) {
      if (e.key === 'Tab') {
        e.preventDefault();
        applyIndent(e.shiftKey ? 'out' : 'in');
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !mod) {
        e.preventDefault();
        const blockEl = li.closest<HTMLElement>('[data-sel]');
        const selNum = Number(blockEl?.getAttribute('data-sel'));
        if (!doc || !Number.isFinite(selNum) || !doc.sections[selNum]) return;
        const sec: any = doc.sections[selNum];
        const itemIdx = Number(li.getAttribute('data-item'));

        if (li.textContent?.trim() === '') {
          // Empty item -> exit list to a paragraph
          syncEditsFromDOM();
          pushHistory();
          if (sec.items && Number.isFinite(itemIdx)) {
            sec.items.splice(itemIdx, 1);
            if (sec.richItems) sec.richItems.splice(itemIdx, 1);
          }
          const insertAt = selNum + 1;
          doc.sections.splice(insertAt, 0, { type: 'paragraph', content: '' });
          renderCanvas();
          renderOutline();
          renderThumbs();
          updateWords();
          updateHistoryButtons();
          saveToStorage();
          focusEditBlock(insertAt, true);
          return;
        }

        // Non-empty item -> split or add new list item directly below
        syncEditsFromDOM();
        pushHistory();
        if (!Array.isArray(sec.items)) sec.items = [];

        // Split text at caret
        const selObj = window.getSelection();
        let beforeText = li.innerText || '';
        let afterText = '';
        if (selObj && selObj.rangeCount) {
          const range = selObj.getRangeAt(0);
          const endRange = document.createRange();
          endRange.selectNodeContents(li);
          endRange.collapse(false);
          const atEnd = range.collapsed && range.compareBoundaryPoints(Range.END_TO_END, endRange) === 0;
          if (!atEnd) {
            range.setEnd(endRange.endContainer, endRange.endOffset);
            const div = document.createElement('div');
            div.appendChild(range.extractContents());
            afterText = div.innerText.trim();
          }
          beforeText = li.innerText.trim();
        }

        sec.items[itemIdx] = beforeText;
        if (sec.richItems) sec.richItems[itemIdx] = beforeText;

        const nextItemIdx = itemIdx + 1;
        sec.items.splice(nextItemIdx, 0, afterText);
        if (sec.richItems) sec.richItems.splice(nextItemIdx, 0, afterText);

        renderCanvas();
        renderOutline();
        renderThumbs();
        updateWords();
        updateHistoryButtons();
        saveToStorage();

        // Focus the newly created list item
        const canvas = $('adg-ed-canvas');
        const nextLi = canvas?.querySelector<HTMLElement>(`[data-sel="${selNum}"] li[data-item="${nextItemIdx}"]`);
        if (nextLi) {
          nextLi.focus({ preventScroll: true });
          placeCursorAtStart(nextLi);
          ensureCaretOrElementVisible(nextLi);
        }
        return;
      }
      if (e.key === 'Backspace' && !e.shiftKey && !mod && li.textContent?.trim() === '') {
        e.preventDefault();
        syncEditsFromDOM();
        pushHistory();
        const blockEl = li.closest<HTMLElement>('[data-sel]');
        const selNum = Number(blockEl?.getAttribute('data-sel'));
        if (doc && Number.isFinite(selNum) && doc.sections[selNum]) {
          const sec: any = doc.sections[selNum];
          const itemIdx = Number(li.getAttribute('data-item'));
          if (sec.items && Number.isFinite(itemIdx)) {
            sec.items.splice(itemIdx, 1);
            if (sec.richItems) sec.richItems.splice(itemIdx, 1);
          }
          if (sec.items.length === 0) {
            doc.sections.splice(selNum, 1);
          }
          renderCanvas();
          renderOutline();
          renderThumbs();
          updateWords();
          updateHistoryButtons();
          saveToStorage();
          focusEditBlock(Math.max(0, selNum - 1));
        }
        return;
      }
    }

    if (inFrontMatter || !block) return;
    const sel = block.getAttribute('data-sel');
    if (sel === '-1') return;
    const idx = Number(sel);
    const section = doc.sections[idx];
    if (!section) return;
    const kind = block.getAttribute('data-kind') || '';
    const isText = kind === 'paragraph' || kind === 'heading' || kind === 'quote';
    const isDeletable = isText || kind === 'semantic_label';
    if (e.key === 'Enter' && !e.shiftKey && !mod && isText) {
      e.preventDefault();
      splitSectionAtCaret(editableEl as HTMLElement, idx);
      return;
    }
    if (e.key === 'Backspace' && isDeletable && mergeOrDeleteBlockOnBackspace(editableEl as HTMLElement, idx)) {
      e.preventDefault();
    }
  });

  // Global window keydown for application-wide shortcuts
  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const target = e.target as HTMLElement;
    const inInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';

    if (mod && e.key.toLowerCase() === 'z' && !inInput) {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y' && !inInput) {
      e.preventDefault();
      redo();
      return;
    }
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      syncEditsFromDOM();
      saveToStorage();
      flashSaved();
      updateWords();
      return;
    }
    if (mod && e.key.toLowerCase() === 'f' && !e.shiftKey && !e.altKey) {
      const target = e.target as HTMLElement;
      if (target.id !== 'adg-ed-find-input') {
        e.preventDefault();
        openFindReplace(false);
        return;
      }
    }
    if (mod && e.key.toLowerCase() === 'h' && !e.shiftKey && !e.altKey) {
      const target = e.target as HTMLElement;
      if (target.id !== 'adg-ed-replace-input') {
        e.preventDefault();
        openFindReplace(true);
        return;
      }
    }
    if (e.key === 'Escape') {
      closeFindReplace();
      closePresetsModal();
      $('adg-ed-context-bar')?.classList.add('hidden');
      deselectImage();
    }
  });

  // Text-level undo (beforeinput snapshot, coalesced).
  canvas.addEventListener('beforeinput', (e) => {
    if (!doc) return;
    const t = (e as InputEvent).inputType || '';
    if (t.startsWith('format')) return;
    const target = e.target as HTMLElement;
    if (!target.closest?.('[contenteditable]')) return;
    const now = Date.now();
    const coalesce =
      t === 'insertText' || t === 'insertCompositionText' || t.startsWith('deleteContent') || t === 'insertFromPaste';
    if (coalesce && now - lastInputPush < 400) return;
    lastInputPush = now;
    pushHistory();
  });

  // Live sync + autosave + word count + debounced reflow.
  canvas.addEventListener('input', (e) => {
    if (!doc) return;
    const target = e.target as HTMLElement;
    if (!target.closest?.('[contenteditable]')) return;

    // Handle direct TOC label edits
    const tocLabel = target.closest<HTMLElement>('.adg-toc-label');
    if (tocLabel) {
      if (!doc.metadata) doc.metadata = {} as any;
      if (!doc.metadata.tocOptions) {
        doc.metadata.tocOptions = resolveTocOptions(doc, payload?.options?.tocOptions);
      }
      if (!doc.metadata.tocOptions.entries) {
        doc.metadata.tocOptions.entries = [];
      }
      const entryId = tocLabel.getAttribute('data-entry-id') || tocLabel.closest('.adg-toc-item')?.getAttribute('data-toc-entry-id');
      let entry = doc.metadata.tocOptions.entries.find((it) => it.id === entryId);
      const newContent = tocLabel.innerText.trim();

      if (!entry && entryId) {
        const itemEl = tocLabel.closest<HTMLElement>('.adg-toc-item');
        const secIdx = Number(itemEl?.getAttribute('data-toc-head'));
        const sec = !Number.isNaN(secIdx) ? doc.sections[secIdx] : undefined;
        const sourceText = sec ? stripHeadingNumber(sec.content || '') : newContent;
        entry = {
          id: entryId,
          title: newContent,
          level: 1,
          sourceSectionIdx: Number.isNaN(secIdx) ? undefined : secIdx,
          sourceHeadingText: sourceText,
        };
        doc.metadata.tocOptions.entries.push(entry);
      }

      if (entry) {
        if (entry.isManual) {
          entry.title = newContent;
          entry.customTitle = newContent;
        } else {
          const rawSource = stripHeadingNumber(entry.sourceHeadingText || '');
          if (newContent !== rawSource) {
            entry.customTitle = newContent;
            entry.title = newContent;
          } else {
            delete entry.customTitle;
            entry.title = rawSource;
          }
        }
      }
    }

    syncEditsFromDOM();
    updateWords();
    scheduleAutosave();
    scheduleReflow();
  });

  // Track focused block + update the block-style select.
  canvas.addEventListener('focusin', (e) => {
    const inner = (e.target as HTMLElement).closest?.<HTMLElement>('[contenteditable]');
    if (!inner) return;
    lastFocusedEdit = inner;
    const block = inner.closest?.<HTMLElement>('[data-sel]');
    const sel = block?.getAttribute('data-sel');
    if (sel !== null && sel !== undefined) lastFocusedSel = Number(sel);
    if (blockSelect && doc) {
      const idx = Number(sel);
      const section = doc.sections[idx];
      blockSelect.value = section ? currentBlockType(section) || '' : '';
    }
    syncFormatButtons();
    updateTableBar(inner);
    if ($('adg-ed-tab-inspector')?.classList.contains('active')) {
      renderInspector();
    }
  });
  document.addEventListener('selectionchange', () => {
    saveSelection();
    updateContextBar();
    updateTableBar();
    if (!doc) return;
    if (blockSelect) {
      const inner = activeEditableInner();
      const block = inner?.closest?.<HTMLElement>('[data-sel]');
      const sel = block?.getAttribute('data-sel');
      if (sel !== null && sel !== undefined && sel !== '-1') {
        const section = doc.sections[Number(sel)];
        if (section) {
          const t = currentBlockType(section);
          if (t && blockSelect.value !== t) blockSelect.value = t;
        }
      }
    }
    // Keep the heading/list/alignment buttons showing the block under the caret.
    syncFormatButtons();
    if ($('adg-ed-tab-inspector')?.classList.contains('active')) {
      renderInspector();
    }
  });

  // Global save request from shared header
  window.addEventListener('adg:save-requested', () => {
    syncEditsFromDOM();
    saveToStorage();
    flashSaved();
    updateWords();
  });

  window.addEventListener('resize', () => {
    updateActivePageFromScroll();
  });
}

function init() {
  injectPageStyles();
  payload = readPayload();
  if (!payload) {
    showEmpty();
    // Header: no document — the workspace/editor steps stay disabled.
    initDocHeader({ title: '', hasDoc: false, state: 'none' });
    wireEvents();
    return;
  }
  doc = payload.doc;
  if (payload.pageSetup) setPageSetup(payload.pageSetup);
  if (payload.lineSpacing) {
    const lineSpacingSelect = $('adg-ed-line-spacing') as HTMLSelectElement | null;
    if (lineSpacingSelect) lineSpacingSelect.value = String(payload.lineSpacing);
    const canvasEl = $('adg-ed-canvas');
    if (canvasEl) canvasEl.style.setProperty('--adg-base-lh', String(payload.lineSpacing));
  }
  // Header: title + save status from the shared payload, steps unlocked.
  const meta = readStoredDocMeta();
  initDocHeader({
    title: doc.metadata?.title || 'Untitled Document',
    updatedAt: meta?.updatedAt || Number(payload.updatedAt) || 0,
    hasDoc: true,
    state: 'saved',
  });
  document.execCommand('styleWithCSS', false, 'true');
  renderCanvas();
  renderOutline();
  updateWords();
  updateHistoryButtons();
  syncToggleButtons();
  syncPageSetupSelects();
  updateFontFamilyLabel();
  if (typeof window !== 'undefined' && window.innerWidth <= 768) {
    fitEdToWidth();
  } else {
    setZoom(1);
  }
  wireEvents();
  updateActivePageFromScroll();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}
