// Smart Document Studio — Dedicated Workspace page
// Renders the generated document (loaded from localStorage), a collapsible
// outline sidebar, and the top navigation (Back / Edit / Preview / Download).
// 100% local: uses the same render + print pipeline as the generator.

import {
  injectPageStyles,
  renderPagesInto,
  buildPrintWindow,
  countDocWords,
  buildOutlineTree,
  headingNumbering,
  stripHeadingNumber,
  setPageSetup,
  getPageSetup,
  getContentMetrics,
  setActiveMetrics,
  pageDimsMm,
  mmToPx,
} from './ai-document-generator.ts';
import { escapeHtml } from '../lib/document-schema.ts';
import { analyzeDocumentHealth } from '../lib/document-health.ts';
import { initDocHeader, setDocTitle, setSaveState, readStoredDocMeta } from './adg-doc-header.ts';
import { docLang } from './ai-document-generator.ts';
import { executeDownloadPdf, showDownloadToast } from './pdf-download-manager.ts';

const STORAGE_KEY = 'adg-workspace-doc-v1';

let payload: any = null;
let doc: any = null;

function $(id: string): HTMLElement | null {
  return document.getElementById(id);
}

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
    // storage full / unavailable — keep in memory only
    setSaveState('dirty');
  }
}

function opts() {
  return {
    toc: !!payload?.options?.toc,
    cover: !!payload?.options?.cover,
    tocOptions: doc?.metadata?.tocOptions || payload?.options?.tocOptions,
  };
}

// ---- Rendering ----
let wsZoom = 1;
let activeWsPage = 0;
type WsTab = 'outline' | 'pages' | 'inspect';
let activeWsTab: WsTab = 'outline';
let isFocusMode = false;
let isGridMode = false;

function applyWsZoom() {
  const preview = $('adg-ws-preview');
  if (!preview) return;
  preview.style.zoom = String(wsZoom);
  const label = $('adg-ws-zoom-label');
  if (label) label.textContent = `${Math.round(wsZoom * 100)}%`;
}

function setWsZoom(z: number) {
  wsZoom = Math.max(0.25, Math.min(1.6, z));
  applyWsZoom();
}

function fitWsToWidth() {
  const preview = $('adg-ws-preview');
  if (!preview) return;
  const padding = typeof window !== 'undefined' && window.innerWidth <= 640 ? 16 : 48;
  const availW = Math.max(80, preview.clientWidth - padding);
  const target = availW / 794;
  setWsZoom(Math.max(0.25, Math.min(1.2, target)));
}

function toggleGridMode(force?: boolean) {
  isGridMode = force !== undefined ? force : !isGridMode;
  const preview = $('adg-ws-preview');
  if (preview) {
    preview.classList.toggle('adg-ws-grid-mode', isGridMode);
  }
  const btn1 = $('adg-ws-grid-btn');
  const btn2 = $('adg-ws-dock-grid-btn');
  [btn1, btn2].forEach((b) => {
    if (b) {
      b.setAttribute('aria-pressed', String(isGridMode));
      b.classList.toggle('active', isGridMode);
      b.title = isGridMode ? 'Switch to Continuous view (G)' : 'Toggle Page Grid view (G)';
    }
  });
  if (isGridMode) {
    applyWsZoom();
  }
}

function toggleFocusMode(force?: boolean) {
  isFocusMode = force !== undefined ? force : !isFocusMode;
  const app = document.querySelector('.adg-ws-app');
  if (app) app.classList.toggle('adg-ws-focus-mode', isFocusMode);
  const btn = $('adg-ws-focus-btn');
  if (btn) {
    btn.setAttribute('aria-pressed', String(isFocusMode));
    btn.title = isFocusMode ? 'Exit reading mode (Esc)' : 'Toggle reading / focus mode (F10)';
  }
}

function switchWsTab(tab: WsTab) {
  activeWsTab = tab;
  const tabs: { id: string; panelId: string; key: WsTab }[] = [
    { id: 'adg-ws-tab-outline', panelId: 'adg-ws-outline-list', key: 'outline' },
    { id: 'adg-ws-tab-pages', panelId: 'adg-ws-thumbs', key: 'pages' },
    { id: 'adg-ws-tab-inspect', panelId: 'adg-ws-inspect', key: 'inspect' },
  ];
  tabs.forEach((t) => {
    const btn = $(t.id);
    const panel = $(t.panelId);
    const isActive = t.key === tab;
    if (btn) {
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    }
    if (panel) {
      panel.classList.toggle('active', isActive);
    }
  });
  if (tab === 'pages') renderWsThumbs();
  if (tab === 'inspect') renderWsInspect();
}

function updateWsPageIndicator() {
  const preview = $('adg-ws-preview');
  const indicator = $('adg-ws-page-indicator');
  if (!preview || !indicator) return;
  const pages = Array.from(preview.querySelectorAll<HTMLElement>('.adg-page'));
  const total = pages.length;
  if (!total) {
    indicator.textContent = 'Page 0';
    return;
  }
  const rect = preview.getBoundingClientRect();
  const marker = rect.top + preview.clientHeight * 0.35;
  let active = 0;
  pages.forEach((p, i) => {
    if (p.getBoundingClientRect().top <= marker) active = i;
  });
  activeWsPage = active;
  indicator.textContent = `Page ${active + 1} of ${total}`;
  const thumbs = $('adg-ws-thumbs');
  if (thumbs) {
    thumbs.querySelectorAll<HTMLElement>('.adg-ws-thumb').forEach((t, i) => {
      t.classList.toggle('active', i === active);
    });
  }
}

function scrollToWsPage(idx: number) {
  const preview = $('adg-ws-preview');
  if (!preview) return;
  const pages = Array.from(preview.querySelectorAll<HTMLElement>('.adg-page'));
  if (!pages.length) return;
  const targetIdx = Math.max(0, Math.min(pages.length - 1, idx));
  pages[targetIdx].scrollIntoView({ behavior: 'smooth', block: 'start' });
  activeWsPage = targetIdx;
  const indicator = $('adg-ws-page-indicator');
  if (indicator) indicator.textContent = `Page ${targetIdx + 1} of ${pages.length}`;
  const thumbs = $('adg-ws-thumbs');
  if (thumbs) {
    thumbs.querySelectorAll<HTMLElement>('.adg-ws-thumb').forEach((t, i) => {
      t.classList.toggle('active', i === targetIdx);
    });
  }
}

function renderWsThumbs() {
  const thumbs = $('adg-ws-thumbs');
  const preview = $('adg-ws-preview');
  if (!thumbs || !preview) return;
  const pages = Array.from(preview.querySelectorAll<HTMLElement>('.adg-page'));
  const countEl = $('adg-ws-pages-count');
  if (countEl) countEl.textContent = String(pages.length);
  const dims = pageDimsMm();
  const pageW = mmToPx(dims.w);
  const pageH = mmToPx(dims.h);
  const targetW = 150;
  const scale = targetW / pageW;
  thumbs.innerHTML = '';
  pages.forEach((pageEl, idx) => {
    const thumb = document.createElement('button');
    thumb.type = 'button';
    thumb.className = 'adg-ws-thumb' + (idx === activeWsPage ? ' active' : '');
    thumb.dataset.page = String(idx + 1);
    thumb.setAttribute('aria-label', `Page ${idx + 1}`);
    const frame = document.createElement('span');
    frame.className = 'adg-ws-thumb-frame';
    frame.style.width = `${targetW}px`;
    frame.style.height = `${Math.round(pageH * scale)}px`;
    const clone = pageEl.cloneNode(true) as HTMLElement;
    clone.style.transform = `scale(${scale})`;
    clone.style.transformOrigin = 'top left';
    clone.style.position = 'absolute';
    clone.style.top = '0';
    clone.style.left = '0';
    frame.appendChild(clone);
    const num = document.createElement('span');
    num.className = 'adg-ws-thumb-num';
    num.textContent = String(idx + 1);
    thumb.appendChild(frame);
    thumb.appendChild(num);
    thumbs.appendChild(thumb);
  });
}

function renderWsInspect() {
  const panel = $('adg-ws-inspect');
  if (!panel || !doc) return;
  const health = analyzeDocumentHealth(doc, payload?.rawText || '');
  const badge = $('adg-ws-health-badge');
  if (badge) {
    badge.textContent = String(health.score);
    if (health.score >= 85) {
      badge.style.color = '#059669';
      badge.style.background = 'rgba(16, 185, 129, 0.12)';
    } else if (health.score >= 60) {
      badge.style.color = '#b45309';
      badge.style.background = 'rgba(245, 158, 11, 0.14)';
    } else {
      badge.style.color = '#dc2626';
      badge.style.background = 'rgba(239, 68, 68, 0.14)';
    }
  }

  const words = countDocWords(doc);
  const preview = $('adg-ws-preview');
  const pageCount = preview ? preview.querySelectorAll('.adg-page').length : 1;
  const headingsCount = doc.sections.filter((s: any) => s.type === 'heading').length;
  const parasCount = doc.sections.filter((s: any) => s.type === 'paragraph').length;
  const listsCount = doc.sections.filter((s: any) => s.type === 'bullet_list' || s.type === 'numbered_list').length;
  const tablesCount = doc.sections.filter((s: any) => s.type === 'table').length;
  const readTime = Math.max(1, Math.round(words / 200));
  const speakTime = Math.max(1, Math.round(words / 130));
  const setup = getPageSetup();
  const styleName = doc.metadata?.style || payload?.style || 'professional';

  let ratingText = 'Excellent structure';
  let ringColor = '#059669';
  let ringBg = 'rgba(16, 185, 129, 0.08)';
  if (health.score < 60) {
    ratingText = 'Attention needed';
    ringColor = '#dc2626';
    ringBg = 'rgba(239, 68, 68, 0.08)';
  } else if (health.score < 75) {
    ratingText = 'Fair quality';
    ringColor = '#b45309';
    ringBg = 'rgba(245, 158, 11, 0.08)';
  } else if (health.score < 90) {
    ratingText = 'Good quality';
    ringColor = '#2563eb';
    ringBg = 'rgba(37, 99, 235, 0.08)';
  }

  panel.innerHTML = `
    <div class="adg-ws-score-card">
      <div class="adg-ws-score-circle" style="color: ${ringColor}; border-color: ${ringColor}; background: ${ringBg};">${health.score}</div>
      <div class="adg-ws-score-info">
        <div class="adg-ws-score-title">${ratingText}</div>
        <div class="adg-ws-score-sub">${health.warnings.length === 0 ? 'All quality checks passed' : `${health.warnings.length} recommendation${health.warnings.length === 1 ? '' : 's'}`}</div>
      </div>
    </div>

    <div class="adg-ws-inspect-section">
      <div class="adg-ws-inspect-heading">Document Metrics</div>
      <div class="adg-ws-stat-grid">
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val">${words.toLocaleString()}</div>
          <div class="adg-ws-stat-lbl">Words</div>
        </div>
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val">${pageCount}</div>
          <div class="adg-ws-stat-lbl">Pages</div>
        </div>
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val">~${readTime} min</div>
          <div class="adg-ws-stat-lbl">Reading Time</div>
        </div>
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val">~${speakTime} min</div>
          <div class="adg-ws-stat-lbl">Speaking Time</div>
        </div>
      </div>
    </div>

    <div class="adg-ws-inspect-section">
      <div class="adg-ws-inspect-heading">Content Elements</div>
      <div class="adg-ws-stat-grid">
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val">${headingsCount}</div>
          <div class="adg-ws-stat-lbl">Headings</div>
        </div>
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val">${parasCount}</div>
          <div class="adg-ws-stat-lbl">Paragraphs</div>
        </div>
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val">${listsCount}</div>
          <div class="adg-ws-stat-lbl">Lists</div>
        </div>
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val">${tablesCount}</div>
          <div class="adg-ws-stat-lbl">Tables</div>
        </div>
      </div>
    </div>

    <div class="adg-ws-inspect-section">
      <div class="adg-ws-inspect-heading">Page & Layout</div>
      <div class="adg-ws-stat-grid">
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val">${setup.size}</div>
          <div class="adg-ws-stat-lbl">Size</div>
        </div>
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val" style="text-transform: capitalize;">${setup.margins}</div>
          <div class="adg-ws-stat-lbl">Margins</div>
        </div>
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val" style="text-transform: capitalize;">${setup.orientation}</div>
          <div class="adg-ws-stat-lbl">Orientation</div>
        </div>
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val" style="text-transform: capitalize;">${styleName}</div>
          <div class="adg-ws-stat-lbl">Style</div>
        </div>
      </div>
      <div style="margin-top: 10px;">
        <div style="font-size: 10px; font-weight: 700; color: var(--color-mute); text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 6px;">Quick Presets</div>
        <div style="display: flex; flex-wrap: wrap; gap: 4px;">
          ${['academic', 'professional', 'minimal', 'classic', 'modern']
            .map(
              (p) => `
            <button type="button" class="adg-ws-preset-chip${p === styleName.toLowerCase() ? ' active' : ''}" data-ws-preset="${p}" style="font-size: 10.5px; font-weight: 650; padding: 3px 8px; border-radius: 6px; border: 1px solid ${p === styleName.toLowerCase() ? 'var(--color-link)' : 'var(--color-hairline)'}; background: ${p === styleName.toLowerCase() ? 'var(--color-link)' : 'var(--color-canvas)'}; color: ${p === styleName.toLowerCase() ? '#fff' : 'var(--color-ink)'}; cursor: pointer; transition: all 0.14s ease;">
              ${p.charAt(0).toUpperCase() + p.slice(1)}
            </button>
          `
            )
            .join('')}
        </div>
      </div>
    </div>

    <div class="adg-ws-inspect-section">
      <div class="adg-ws-inspect-heading">Layout & Typography Health</div>
      <div class="adg-ws-stat-grid">
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val">~${Math.round(words / Math.max(1, pageCount))}</div>
          <div class="adg-ws-stat-lbl">Words / Page</div>
        </div>
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val">~${parasCount > 0 ? Math.round(words / parasCount) : 0}</div>
          <div class="adg-ws-stat-lbl">Words / Para</div>
        </div>
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val">${headingsCount > 0 ? 'Structured' : 'Standard'}</div>
          <div class="adg-ws-stat-lbl">Headings</div>
        </div>
        <div class="adg-ws-stat-item">
          <div class="adg-ws-stat-val">${doc.metadata?.headerFooter?.showHeader ? 'Active' : 'Footer'}</div>
          <div class="adg-ws-stat-lbl">Running H/F</div>
        </div>
      </div>
    </div>

    <div class="adg-ws-inspect-section">
      <div class="adg-ws-inspect-heading">Quality Checks</div>
      ${health.metrics
        .map(
          (m) => `
        <div class="adg-ws-check-row">
          <span class="adg-ws-check-badge ${m.status}">${m.status === 'good' ? 'Passed' : m.status === 'warn' ? 'Notice' : 'Info'}</span>
          <span class="adg-ws-check-msg">${escapeHtml(m.label)}</span>
        </div>
      `
        )
        .join('')}
      ${health.warnings.length > 0 ? health.warnings
        .map(
          (w) => `
        <div class="adg-ws-check-row">
          <span class="adg-ws-check-badge warn">Tip</span>
          <span class="adg-ws-check-msg">${escapeHtml(w.message)}</span>
        </div>
      `
        )
        .join('') : ''}
    </div>
  `;

  panel.querySelectorAll<HTMLButtonElement>('[data-ws-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const newStyle = btn.getAttribute('data-ws-preset');
      if (!newStyle || newStyle === (doc?.metadata?.style || 'professional').toLowerCase()) return;
      if (!doc.metadata) doc.metadata = {} as any;
      doc.metadata.style = newStyle as any;
      if (payload) payload.style = newStyle;
      try {
        localStorage.setItem(ADG_DOC_STORAGE_KEY, JSON.stringify(payload));
      } catch { /* ignore */ }
      setActiveMetrics(getContentMetrics(`adg-template-${newStyle}`));
      renderPreview();
    });
  });
}

function renderPreview() {
  const preview = $('adg-ws-preview');
  if (!preview || !doc) return;
  preview.innerHTML = '';
  renderPagesInto(doc, preview, opts());
  const pages = preview.querySelectorAll('.adg-page').length;
  const meta = $('adg-ws-meta');
  if (meta) meta.textContent = `${pages} page${pages === 1 ? '' : 's'} · ${countDocWords(doc).toLocaleString()} words`;
  const pagesCountEl = $('adg-ws-pages-count');
  if (pagesCountEl) pagesCountEl.textContent = String(pages);
  // Header: document title + save status (shared with the generator + editor).
  setDocTitle(doc.metadata?.title || 'Untitled Document');
  applyWsZoom();
  updateWsPageIndicator();
  renderWsThumbs();
  renderWsInspect();
}

function renderOutline() {
  const listEl = $('adg-ws-outline-list');
  if (!listEl || !doc) return;
  const headings = doc.sections.filter((s: any) => s.type === 'heading');
  const countEl = $('adg-ws-outline-count');
  if (countEl) countEl.textContent = String(headings.length);
  if (!headings.length) {
    listEl.innerHTML = '<div class="adg-ws-ol-empty">No headings in this document</div>';
    collectHeadingEls();
    return;
  }
  const nums = headingNumbering(headings);
  const numBySectionIdx: Record<number, string> = {};
  let hidx = 0;
  doc.sections.forEach((s: any, i: number) => {
    if (s.type === 'heading') {
      numBySectionIdx[i] = nums[hidx];
      hidx++;
    }
  });
  listEl.innerHTML = renderOutlineTree(buildOutlineTree(doc.sections), numBySectionIdx);
  collectHeadingEls();
  updateActiveHeading();
}

function renderOutlineTree(nodes: any[], numBy: Record<number, string>): string {
  return `<ul class="adg-ws-ol">${nodes
    .map((n) => {
      const num = numBy[n.sectionIdx] || '';
      const label = escapeHtml(stripHeadingNumber(n.content));
      const hasKids = n.children && n.children.length ? true : false;
      const children = hasKids ? renderOutlineTree(n.children, numBy) : '';
      const chevron = hasKids
        ? `<button type="button" class="adg-ws-ol-chevron" title="Toggle section" aria-label="Toggle section" data-toggle="${n.sectionIdx}">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
          </button>`
        : '';
      return `<li class="adg-ws-ol-li" data-idx="${n.sectionIdx}">
        <div class="adg-ws-ol-row">
          ${chevron}
          <button type="button" class="adg-ws-ol-btn adg-ws-ol-l${Math.min(3, n.level || 1)}" data-idx="${n.sectionIdx}">
            <span class="adg-ws-ol-num">${num}</span>
            <span class="adg-ws-ol-label">${label}</span>
          </button>
        </div>
        ${children}
      </li>`;
    })
    .join('')}</ul>`;
}

// ---- Active-section tracking (premium nav: highlight the section in view) ----
let headEls: { el: HTMLElement; sectionIdx: number }[] = [];
function collectHeadingEls() {
  const preview = $('adg-ws-preview');
  headEls = [];
  if (!preview || !doc) return;
  let hidx = 0;
  doc.sections.forEach((s: any, i: number) => {
    if (s.type !== 'heading') return;
    const el = preview.querySelector(`#adg-head-${hidx}`);
    if (el) headEls.push({ el: el as HTMLElement, sectionIdx: i });
    hidx++;
  });
}

let activeFrame = false;
function updateActiveHeading() {
  activeFrame = false;
  const preview = $('adg-ws-preview');
  const listEl = $('adg-ws-outline-list');
  if (!preview || !listEl || !headEls.length) return;
  const rect = preview.getBoundingClientRect();
  const marker = rect.top + preview.clientHeight * 0.18;
  let activeIdx = 0;
  for (let i = 0; i < headEls.length; i++) {
    if (headEls[i].el.getBoundingClientRect().top <= marker) activeIdx = i;
  }
  const sectionIdx = headEls[activeIdx] ? headEls[activeIdx].sectionIdx : -1;
  listEl.querySelectorAll('.adg-ws-ol-li').forEach((li) => {
    li.classList.toggle('adg-ws-ol-active', Number((li as HTMLElement).dataset.idx) === sectionIdx);
  });
  const activeLi = listEl.querySelector(`.adg-ws-ol-li[data-idx="${sectionIdx}"]`);
  if (activeLi) {
    let parentLi = activeLi.parentElement?.closest('.adg-ws-ol-li');
    while (parentLi) {
      parentLi.classList.remove('adg-ws-ol-collapsed');
      parentLi = parentLi.parentElement?.closest('.adg-ws-ol-li');
    }
  }
  const activeBtn = listEl.querySelector('.adg-ws-ol-li.adg-ws-ol-active .adg-ws-ol-btn');
  if (activeBtn) (activeBtn as HTMLElement).scrollIntoView({ block: 'nearest' });
}

function onPreviewScroll() {
  if (activeFrame) return;
  activeFrame = true;
  requestAnimationFrame(() => {
    const preview = $('adg-ws-preview');
    if (preview) {
      const maxScroll = preview.scrollHeight - preview.clientHeight;
      const progress = maxScroll > 0 ? (preview.scrollTop / maxScroll) * 100 : 0;
      const bar = $('adg-ws-progress-bar');
      if (bar) bar.style.width = `${Math.min(100, Math.max(0, progress))}%`;
    }
    updateActiveHeading();
    updateWsPageIndicator();
  });
}

function jumpToHeading(sectionIdx: number) {
  const preview = $('adg-ws-preview');
  if (!preview || !doc) return;
  const headIdx = doc.sections.slice(0, sectionIdx).filter((s: any) => s.type === 'heading').length;
  const el = preview.querySelector(`#adg-head-${headIdx}`);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.add('adg-toc-highlight');
  setTimeout(() => el.classList.remove('adg-toc-highlight'), 1500);
  const listEl = $('adg-ws-outline-list');
  if (listEl) {
    listEl.querySelectorAll('.adg-ws-ol-li').forEach((li) => {
      li.classList.toggle('adg-ws-ol-active', Number((li as HTMLElement).dataset.idx) === sectionIdx);
    });
  }
  if (typeof window !== 'undefined' && window.innerWidth <= 768) {
    toggleOutline(true);
  }
}

// ---- PDF preview overlay ----
function showPdfPreview() {
  if (!doc) return;
  saveToStorage();
  const overlay = $('adg-ws-pdf');
  const pages = $('adg-ws-pdf-pages');
  if (!overlay || !pages) return;
  pages.innerHTML = '';
  renderPagesInto(doc, pages, opts());
  const count = pages.querySelectorAll('.adg-page').length;
  const countEl = $('adg-ws-pdf-count');
  if (countEl) countEl.textContent = `${count} page${count === 1 ? '' : 's'} · ${countDocWords(doc).toLocaleString()} words`;
  overlay.classList.add('open');
  overlay.setAttribute('aria-hidden', 'false');
  pages.scrollTop = 0;
}

function closePdfPreview() {
  const overlay = $('adg-ws-pdf');
  if (overlay) {
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
  }
}

// ---- Boot ----
function showEmpty() {
  const empty = $('adg-ws-empty');
  const body = document.querySelector('.adg-ws-body');
  const dock = $('adg-ws-dock');
  if (empty) empty.classList.add('open');
  if (body) (body as HTMLElement).style.display = 'none';
  if (dock) dock.style.display = 'none';
  // Header: no document, and the workspace/editor steps stay disabled.
  initDocHeader({ title: '', hasDoc: false, state: 'none' });
}

function filterOutlineHeadings(query: string) {
  const q = (query || '').trim().toLowerCase();
  const listEl = $('adg-ws-outline-list');
  const clearBtn = $('adg-ws-outline-search-clear');
  const matchesEl = $('adg-ws-ol-matches');
  if (!listEl) return;
  if (clearBtn) clearBtn.classList.toggle('hidden', !q);

  const items = Array.from(listEl.querySelectorAll<HTMLElement>('.adg-ws-ol-li'));
  if (!q) {
    if (matchesEl) matchesEl.textContent = '';
    items.forEach((li) => {
      li.style.display = '';
      const labelSpan = li.querySelector<HTMLElement>('.adg-ws-ol-label');
      if (labelSpan && (labelSpan as any).__rawLabel !== undefined) {
        labelSpan.textContent = (labelSpan as any).__rawLabel;
      }
    });
    return;
  }

  let matchCount = 0;
  items.forEach((li) => {
    const labelSpan = li.querySelector<HTMLElement>('.adg-ws-ol-label');
    if (!labelSpan) return;
    if ((labelSpan as any).__rawLabel === undefined) {
      (labelSpan as any).__rawLabel = labelSpan.textContent || '';
    }
    const raw = (labelSpan as any).__rawLabel as string;
    const idx = raw.toLowerCase().indexOf(q);
    const matches = idx >= 0;
    if (matches) {
      matchCount++;
      li.style.display = '';
      const before = raw.slice(0, idx);
      const hit = raw.slice(idx, idx + q.length);
      const after = raw.slice(idx + q.length);
      labelSpan.innerHTML = `${escapeHtml(before)}<mark class="adg-ws-ol-highlight">${escapeHtml(hit)}</mark>${escapeHtml(after)}`;

      let parent = li.parentElement?.closest<HTMLElement>('.adg-ws-ol-li');
      while (parent) {
        parent.style.display = '';
        parent.classList.remove('adg-ws-ol-collapsed');
        parent = parent.parentElement?.closest<HTMLElement>('.adg-ws-ol-li');
      }
    } else {
      labelSpan.textContent = raw;
      li.style.display = 'none';
    }
  });

  // Re-show parents that have visible children
  items.forEach((li) => {
    if (li.style.display === 'none') {
      const hasVisibleChild = li.querySelector<HTMLElement>('.adg-ws-ol-li:not([style*="display: none"])');
      if (hasVisibleChild) {
        li.style.display = '';
        li.classList.remove('adg-ws-ol-collapsed');
      }
    }
  });

  if (matchesEl) matchesEl.textContent = `${matchCount} found`;
}

function expandAllOutline() {
  const listEl = $('adg-ws-outline-list');
  listEl?.querySelectorAll('.adg-ws-ol-li').forEach((li) => li.classList.remove('adg-ws-ol-collapsed'));
}

function collapseAllOutline() {
  const listEl = $('adg-ws-outline-list');
  listEl?.querySelectorAll('.adg-ws-ol-li').forEach((li) => {
    if (li.querySelector('.adg-ws-ol')) {
      li.classList.add('adg-ws-ol-collapsed');
    }
  });
}

function toggleInsightsTab() {
  const aside = $('adg-ws-outline');
  if (aside?.classList.contains('adg-ws-collapsed')) {
    toggleOutline(false);
  }
  switchWsTab('inspect');
}

function toggleOutline(force?: boolean) {
  if (isFocusMode) toggleFocusMode(false);
  const aside = $('adg-ws-outline');
  const btn = $('adg-ws-outline-toggle');
  if (!aside) return;
  const collapsed = force !== undefined ? force : !aside.classList.contains('adg-ws-collapsed');
  aside.classList.toggle('adg-ws-collapsed', collapsed);
  if (btn) btn.setAttribute('aria-expanded', String(!collapsed));
}

function wireEvents() {
  $('adg-ws-back')?.addEventListener('click', () => {
    window.location.href = '/smart-document-studio/';
  });
  $('adg-ws-goback')?.addEventListener('click', () => {
    window.location.href = '/smart-document-studio/';
  });
  $('adg-ws-edit')?.addEventListener('click', () => {
    if (!doc) return;
    saveToStorage();
    window.location.href = '/smart-document-studio/editor/';
  });
  $('adg-ws-preview-btn')?.addEventListener('click', showPdfPreview);
  $('adg-ws-download')?.addEventListener('click', (e) => {
    if (!doc) {
      showDownloadToast('error', {
        title: 'PDF download failed',
        message: 'No document loaded to download.',
      });
      return;
    }
    saveToStorage();
    executeDownloadPdf({
      doc,
      printOpts: opts(),
      button: e.currentTarget as HTMLElement,
    });
  });
  $('adg-ws-pdf-back')?.addEventListener('click', closePdfPreview);
  $('adg-ws-pdf-download')?.addEventListener('click', (e) => {
    if (!doc) {
      showDownloadToast('error', {
        title: 'PDF download failed',
        message: 'No document loaded to download.',
      });
      return;
    }
    saveToStorage();
    executeDownloadPdf({
      doc,
      printOpts: opts(),
      button: e.currentTarget as HTMLElement,
    });
  });

  // View modes: Grid & Focus
  $('adg-ws-grid-btn')?.addEventListener('click', () => toggleGridMode());
  $('adg-ws-dock-grid-btn')?.addEventListener('click', () => toggleGridMode());
  $('adg-ws-insights-btn')?.addEventListener('click', toggleInsightsTab);
  $('adg-ws-focus-btn')?.addEventListener('click', () => toggleFocusMode());
  $('adg-ws-focus-exit')?.addEventListener('click', () => toggleFocusMode(false));

  // Floating dock: zoom + page navigation
  $('adg-ws-zoom-out')?.addEventListener('click', () => setWsZoom(wsZoom - 0.1));
  $('adg-ws-zoom-in')?.addEventListener('click', () => setWsZoom(wsZoom + 0.1));
  $('adg-ws-zoom-reset')?.addEventListener('click', () => setWsZoom(1));
  $('adg-ws-fit-page')?.addEventListener('click', fitWsToWidth);
  $('adg-ws-prev-page')?.addEventListener('click', () => scrollToWsPage(activeWsPage - 1));
  $('adg-ws-next-page')?.addEventListener('click', () => scrollToWsPage(activeWsPage + 1));

  // Sidebar tabs
  $('adg-ws-tab-outline')?.addEventListener('click', () => switchWsTab('outline'));
  $('adg-ws-tab-pages')?.addEventListener('click', () => switchWsTab('pages'));
  $('adg-ws-tab-inspect')?.addEventListener('click', () => switchWsTab('inspect'));
  $('adg-ws-thumbs')?.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('.adg-ws-thumb');
    if (!t) return;
    const p = Number(t.dataset.page);
    if (!Number.isNaN(p)) {
      scrollToWsPage(p - 1);
      if (typeof window !== 'undefined' && window.innerWidth <= 768) {
        toggleOutline(true);
      }
    }
  });

  // Sidebar backdrop dismiss on mobile
  $('adg-ws-sidebar-backdrop')?.addEventListener('click', () => toggleOutline(true));

  // Outline search & expand/collapse
  $('adg-ws-outline-search')?.addEventListener('input', (e) => {
    filterOutlineHeadings((e.target as HTMLInputElement).value);
  });
  $('adg-ws-outline-search-clear')?.addEventListener('click', () => {
    const input = $('adg-ws-outline-search') as HTMLInputElement | null;
    if (input) input.value = '';
    filterOutlineHeadings('');
  });
  $('adg-ws-outline-expand-all')?.addEventListener('click', expandAllOutline);
  $('adg-ws-outline-collapse-all')?.addEventListener('click', collapseAllOutline);

  // Outline: jump + collapse + active tracking
  $('adg-ws-outline-toggle')?.addEventListener('click', () => toggleOutline());
  $('adg-ws-outline-collapse')?.addEventListener('click', () => toggleOutline(true));
  $('adg-ws-outline-list')?.addEventListener('click', (e) => {
    const chev = (e.target as HTMLElement).closest?.<HTMLElement>('.adg-ws-ol-chevron');
    if (chev) {
      e.stopPropagation();
      const li = chev.closest('.adg-ws-ol-li');
      if (li) li.classList.toggle('adg-ws-ol-collapsed');
      return;
    }
    const btn = (e.target as HTMLElement).closest?.<HTMLElement>('.adg-ws-ol-btn');
    if (!btn) return;
    const idx = Number(btn.getAttribute('data-idx'));
    if (!Number.isNaN(idx) && idx >= 0) jumpToHeading(idx);
  });

  const previewEl = $('adg-ws-preview');
  if (previewEl) {
    previewEl.addEventListener('scroll', onPreviewScroll, { passive: true });
    // In grid mode, clicking a page focuses it in continuous view.
    // Clicking a TOC item navigates smoothly to the target heading and highlights it.
    previewEl.addEventListener('click', (e) => {
      const tocLink = (e.target as HTMLElement).closest<HTMLElement>('.adg-toc-item a, .adg-toc-item[data-toc-item]');
      if (tocLink) {
        e.preventDefault();
        const item = (e.target as HTMLElement).closest<HTMLElement>('.adg-toc-item');
        const hidx = item?.getAttribute('data-orig-head') ?? item?.getAttribute('data-toc-item');
        if (hidx !== null && hidx !== undefined && hidx !== '') {
          const heading = previewEl.querySelector<HTMLElement>(`#adg-head-${hidx}`);
          if (heading) {
            heading.scrollIntoView({ behavior: 'smooth', block: 'center' });
            heading.classList.remove('adg-toc-highlight');
            void heading.offsetWidth;
            heading.classList.add('adg-toc-highlight');
            setTimeout(() => heading.classList.remove('adg-toc-highlight'), 1800);
            return;
          }
        }
        const targetPage = Number(item?.getAttribute('data-toc-target'));
        if (targetPage && targetPage >= 1) {
          const pageEl = previewEl.querySelector<HTMLElement>(`.adg-page[data-page="${targetPage}"]`);
          if (pageEl) {
            pageEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
            return;
          }
        }
      }
      if (!isGridMode) return;
      const pageEl = (e.target as HTMLElement).closest<HTMLElement>('.adg-page');
      if (!pageEl) return;
      const pages = Array.from(previewEl.querySelectorAll<HTMLElement>('.adg-page'));
      const idx = pages.indexOf(pageEl);
      if (idx >= 0) {
        toggleGridMode(false);
        setTimeout(() => scrollToWsPage(idx), 50);
      }
    });
  }

  // Keyboard navigation
  window.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;

    if (e.key === 'ArrowRight' || e.key === 'PageDown') {
      e.preventDefault();
      scrollToWsPage(activeWsPage + 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      scrollToWsPage(activeWsPage - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      scrollToWsPage(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      const pages = document.querySelectorAll('#adg-ws-preview .adg-page');
      if (pages.length) scrollToWsPage(pages.length - 1);
    } else if (e.key === '+' || (e.key === '=' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      setWsZoom(wsZoom + 0.1);
    } else if (e.key === '-' || (e.key === '_' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      setWsZoom(wsZoom - 0.1);
    } else if (e.key === '0' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      setWsZoom(1);
    } else if (e.key === 'w' || e.key === 'W') {
      fitWsToWidth();
    } else if (e.key === 'g' || e.key === 'G') {
      toggleGridMode();
    } else if (e.key === 'f' || e.key === 'F' || e.key === 'F10') {
      e.preventDefault();
      toggleFocusMode();
    } else if (e.key === 'Escape' && isFocusMode) {
      toggleFocusMode(false);
    }
  });

  // Global save trigger
  window.addEventListener('adg:save-requested', () => {
    saveToStorage();
  });

  // Responsive resize auto-fit
  let resizeTimer: ReturnType<typeof setTimeout> | null = null;
  window.addEventListener('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (typeof window !== 'undefined' && window.innerWidth <= 768) {
        fitWsToWidth();
      }
    }, 150);
  });
}

function init() {
  injectPageStyles();
  payload = readPayload();
  if (!payload) {
    showEmpty();
    wireEvents();
    return;
  }
  if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) { toggleOutline(true); }
  doc = payload.doc;
  if (payload.pageSetup) setPageSetup(payload.pageSetup);
  setActiveMetrics(getContentMetrics(`adg-template-${doc.metadata?.style || 'professional'}`));
  // Header: title, save status (from the shared payload) and step availability.
  const meta = readStoredDocMeta();
  initDocHeader({
    title: doc.metadata?.title || 'Untitled Document',
    updatedAt: meta?.updatedAt || Number(payload.updatedAt) || 0,
    hasDoc: true,
    state: 'saved',
  });
  renderPreview();
  if (typeof window !== 'undefined' && window.innerWidth <= 768) {
    fitWsToWidth();
  }
  renderOutline();
  wireEvents();
  updateActiveHeading();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}
