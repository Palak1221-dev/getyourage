// Smart Document Studio — Enhanced PDF Download & Toast Feedback System
// Generates standard-compliant, high-fidelity PDF documents directly in the browser
// without opening Chrome's Print UI or new tabs, and provides immediate visual feedback.

export type DownloadToastState = 'started' | 'preparing' | 'error';

export interface ToastOptions {
  title?: string;
  message?: string;
  duration?: number;
}

let isDownloadLocked = false;
let toastDismissTimer: any = null;

// SVG Icons matching Tooltails brand and design guidelines
const ICONS = {
  download: `<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>`,
  spinner: `<svg class="animate-spin" xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"></path></svg>`,
  error: `<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>`,
  close: `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`,
};

/**
 * Ensures the toast notification element exists in the DOM.
 */
function ensureToastElement(): HTMLElement {
  let toast = document.getElementById('adg-download-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'adg-download-toast';
    toast.className = 'adg-download-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.setAttribute('aria-atomic', 'true');
    toast.innerHTML = `
      <div class="adg-toast-icon-wrap" id="adg-download-toast-icon" aria-hidden="true"></div>
      <div class="adg-toast-body">
        <div class="adg-toast-title" id="adg-download-toast-title">PDF download started</div>
        <div class="adg-toast-msg" id="adg-download-toast-msg">Your document is downloading.</div>
      </div>
      <button type="button" class="adg-toast-close" id="adg-download-toast-close" aria-label="Dismiss notification" title="Dismiss">
        ${ICONS.close}
      </button>
    `;
    document.body.appendChild(toast);

    toast.querySelector('#adg-download-toast-close')?.addEventListener('click', () => {
      hideDownloadToast();
    });
  } else {
    const closeBtn = document.getElementById('adg-download-toast-close');
    if (closeBtn && !(closeBtn as any)._hasCloseHandler) {
      (closeBtn as any)._hasCloseHandler = true;
      closeBtn.addEventListener('click', () => {
        hideDownloadToast();
      });
    }
  }
  return toast;
}

/**
 * Displays the download toast notification with specific state and content.
 */
export function showDownloadToast(state: DownloadToastState, options?: ToastOptions): void {
  const toast = ensureToastElement();
  const iconWrap = document.getElementById('adg-download-toast-icon');
  const titleEl = document.getElementById('adg-download-toast-title');
  const msgEl = document.getElementById('adg-download-toast-msg');

  if (toastDismissTimer) {
    clearTimeout(toastDismissTimer);
    toastDismissTimer = null;
  }

  let defaultTitle = 'PDF download started';
  let defaultMsg = 'Your document is downloading.';
  let iconHtml = ICONS.download;

  if (iconWrap) {
    iconWrap.classList.remove('is-preparing', 'is-error');
  }

  if (state === 'preparing') {
    defaultTitle = 'Preparing PDF...';
    defaultMsg = 'Compiling document layout.';
    iconHtml = ICONS.spinner;
    if (iconWrap) iconWrap.classList.add('is-preparing');
  } else if (state === 'error') {
    defaultTitle = 'PDF download failed';
    defaultMsg = 'Unable to generate document. Please try again.';
    iconHtml = ICONS.error;
    if (iconWrap) iconWrap.classList.add('is-error');
  }

  if (iconWrap) iconWrap.innerHTML = iconHtml;
  if (titleEl) titleEl.textContent = options?.title ?? defaultTitle;
  if (msgEl) msgEl.textContent = options?.message ?? defaultMsg;

  toast.classList.add('adg-toast-visible');

  const duration = options?.duration ?? (state === 'started' ? 4000 : state === 'error' ? 5000 : 0);
  if (duration > 0) {
    toastDismissTimer = setTimeout(() => {
      hideDownloadToast();
    }, duration);
  }
}

/**
 * Hides the download toast notification.
 */
export function hideDownloadToast(): void {
  if (toastDismissTimer) {
    clearTimeout(toastDismissTimer);
    toastDismissTimer = null;
  }
  const toast = document.getElementById('adg-download-toast');
  if (toast) {
    toast.classList.remove('adg-toast-visible');
  }
}

/**
 * Derives a clean filename from document metadata.
 */
export function getPdfFilename(doc: any): string {
  const raw = doc?.metadata?.title || 'Untitled Document';
  const clean = raw.trim().replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ');
  return clean || 'Untitled Document';
}

/**
 * Sanitizes text for PDF Type 1 string literals.
 */
function sanitizePdfText(text: string): string {
  if (!text) return '';
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[\r\n]/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '-');
}

/**
 * Splits text into lines given an approximate max character width.
 */
function wrapTextToChars(text: string, maxChars: number): string[] {
  const words = String(text || '').split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!w) continue;
    if ((cur + ' ' + w).trim().length > maxChars) {
      if (cur) lines.push(cur);
      cur = w;
    } else {
      cur = cur ? `${cur} ${w}` : w;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

/**
 * Generates a valid PDF 1.4 binary Uint8Array from the document model.
 * Produces a high-fidelity standards-compliant PDF file matching document styling,
 * margins, headings, paragraphs, lists, tables, cover page, and running headers/footers.
 */
export function createDocumentPdfData(
  doc: any,
  opts: { cover?: boolean; toc?: boolean; tocOptions?: any } = {}
): Uint8Array {
  const objects: (Uint8Array | string)[] = [];

  function addObj(content: string): number {
    objects.push(content);
    return objects.length;
  }

  // 1: Catalog
  addObj('<< /Type /Catalog /Pages 2 0 R >>');

  // 2: Pages placeholder
  const pagesObjIndex = 2;
  objects.push('');

  // 3-9: Standard PDF Fonts
  const f1 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const f2 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const f3 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>');
  const f4 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>');
  const f5 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold >>');
  const f6 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic >>');
  const f7 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>');

  // Page geometry from pageSetup
  const ps = doc?.pageSetup || {};
  const isLetter = ps.size === 'letter';
  const pageW = isLetter ? 612.0 : 595.28;
  const pageH = isLetter ? 792.0 : 841.89;

  let marginL = 54.0;
  let marginR = 54.0;
  let marginT = 54.0;
  let marginB = 54.0;

  if (ps.margins === 'narrow') {
    marginL = 36.0;
    marginR = 36.0;
    marginT = 40.0;
    marginB = 40.0;
  } else if (ps.margins === 'wide') {
    marginL = 72.0;
    marginR = 72.0;
    marginT = 64.0;
    marginB = 64.0;
  }

  const printableW = pageW - marginL - marginR;
  const topY = pageH - marginT;
  const bottomY = marginB;

  // Style preset configuration
  const style = doc?.metadata?.style || 'professional';
  const isSerif = style === 'academic' || style === 'classic';
  const fontRegular = isSerif ? '/F4' : '/F1';
  const fontBold = isSerif ? '/F5' : '/F2';
  const fontItalic = isSerif ? '/F6' : '/F3';

  // Accent colors per template style
  let accentRgb = '0.145 0.388 0.922'; // modern/default blue
  let inkRgb = '0.10 0.12 0.16';
  let mutedRgb = '0.40 0.45 0.52';
  let borderRgb = '0.84 0.88 0.93';

  if (style === 'academic') {
    accentRgb = '0.16 0.20 0.28';
    inkRgb = '0.08 0.08 0.08';
    mutedRgb = '0.38 0.40 0.44';
    borderRgb = '0.78 0.80 0.84';
  } else if (style === 'classic') {
    accentRgb = '0.10 0.22 0.42';
    inkRgb = '0.08 0.10 0.15';
    mutedRgb = '0.35 0.38 0.45';
    borderRgb = '0.80 0.83 0.88';
  } else if (style === 'minimal') {
    accentRgb = '0.18 0.18 0.18';
    inkRgb = '0.12 0.12 0.12';
    mutedRgb = '0.45 0.45 0.45';
    borderRgb = '0.88 0.88 0.88';
  }

  interface DrawText {
    text: string;
    font: string;
    size: number;
    x: number;
    y: number;
    color?: string;
  }
  interface DrawRect {
    x: number;
    y: number;
    w: number;
    h: number;
    fill?: string;
    stroke?: string;
    strokeWidth?: number;
  }
  interface DrawLine {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    stroke?: string;
    strokeWidth?: number;
  }

  interface PageData {
    texts: DrawText[];
    rects: DrawRect[];
    lines: DrawLine[];
    isCover?: boolean;
  }

  const pages: PageData[] = [];
  let curTexts: DrawText[] = [];
  let curRects: DrawRect[] = [];
  let curLines: DrawLine[] = [];
  let curY = topY;
  let isCurrentCover = false;

  function newPage(isCover = false) {
    if (curTexts.length > 0 || curRects.length > 0 || curLines.length > 0) {
      pages.push({
        texts: curTexts,
        rects: curRects,
        lines: curLines,
        isCover: isCurrentCover,
      });
    }
    curTexts = [];
    curRects = [];
    curLines = [];
    curY = topY;
    isCurrentCover = isCover;
  }

  function addText(text: string, font = fontRegular, size = 10.5, lead = 15, x = marginL, color = inkRgb) {
    if (curY - lead < bottomY) {
      newPage();
    }
    curTexts.push({ text, font, size, x, y: curY, color });
    curY -= lead;
  }

  function addRect(r: DrawRect) {
    curRects.push(r);
  }

  function addLine(l: DrawLine) {
    curLines.push(l);
  }

  const meta = doc?.metadata || {};
  const docTitle = meta.title || 'Untitled Document';
  const subtitle = meta.subtitle || '';
  const author = meta.author || '';
  const date = meta.date || '';

  // 1. Cover Page
  if (opts.cover) {
    isCurrentCover = true;
    curY = pageH - 180;

    // Top decorative banner
    addRect({
      x: marginL,
      y: pageH - marginT - 8,
      w: printableW,
      h: 4,
      fill: `${accentRgb} rg`,
    });

    // Document Title
    const titleLines = wrapTextToChars(docTitle, 36);
    for (const tl of titleLines) {
      addText(tl, fontBold, 24, 32, marginL, `${accentRgb} rg`);
    }

    if (subtitle) {
      curY -= 6;
      const subLines = wrapTextToChars(subtitle, 48);
      for (const sl of subLines) {
        addText(sl, fontItalic, 13, 20, marginL, `${mutedRgb} rg`);
      }
    }

    // Divider rule
    curY -= 14;
    addLine({
      x1: marginL,
      y1: curY,
      x2: marginL + printableW * 0.45,
      y2: curY,
      stroke: `${accentRgb} RG`,
      strokeWidth: 1.5,
    });
    curY -= 28;

    if (author) addText(`Author: ${author}`, fontRegular, 10.5, 17, marginL, `${mutedRgb} rg`);
    if (date) addText(`Date: ${date}`, fontRegular, 10.5, 17, marginL, `${mutedRgb} rg`);

    newPage(false);
  }

  // 2. Table of Contents
  const sections = Array.isArray(doc?.sections) ? doc.sections : [];
  const headings = sections.filter((s: any) => s.type === 'heading');

  if (opts.toc && headings.length > 0) {
    addText('Table of Contents', fontBold, 15, 22, marginL, `${accentRgb} rg`);
    addLine({
      x1: marginL,
      y1: curY + 6,
      x2: marginL + printableW,
      y2: curY + 6,
      stroke: `${borderRgb} RG`,
      strokeWidth: 0.75,
    });
    curY -= 8;

    const tocEntries = (meta?.tocOptions?.entries || []).filter((e: any) => !e.hidden);
    const entriesToRender = tocEntries.length
      ? tocEntries
      : headings.map((h: any, idx: number) => ({
          title: h.content || '',
          level: h.level || 1,
          pageNumber: idx + 1,
        }));

    for (const ent of entriesToRender) {
      const lvl = ent.level || 1;
      const indent = marginL + (lvl - 1) * 14;
      const title = ent.customTitle || ent.title || 'Section';
      const pgStr = String(ent.pageNumber || 1);
      const entFont = lvl === 1 ? fontBold : fontRegular;
      const entSize = lvl === 1 ? 10.5 : 9.5;

      if (curY - 16 < bottomY) newPage();

      // Entry title
      curTexts.push({ text: title, font: entFont, size: entSize, x: indent, y: curY, color: inkRgb });

      // Dotted leader & page number
      const rightX = pageW - marginR;
      curTexts.push({ text: pgStr, font: fontRegular, size: entSize, x: rightX - 16, y: curY, color: mutedRgb });
      curY -= 17;
    }
    curY -= 14;
  }

  // 3. Document Sections
  const approxCharsPerLine = Math.floor(printableW / 6.2);

  for (const s of sections) {
    if (s.type === 'heading') {
      const level = s.level || 1;
      const size = level === 1 ? 16 : level === 2 ? 13 : 11;
      const lead = level === 1 ? 24 : 20;
      const color = level === 1 ? `${accentRgb} rg` : inkRgb;
      curY -= level === 1 ? 12 : 8;

      const lines = wrapTextToChars(s.content || '', approxCharsPerLine - 6);
      for (const l of lines) {
        addText(l, fontBold, size, lead, marginL, color);
      }
      curY -= 4;
    } else if (s.type === 'paragraph') {
      const lines = wrapTextToChars(s.content || '', approxCharsPerLine);
      for (const l of lines) {
        addText(l, fontRegular, 10.5, 15.5, marginL, inkRgb);
      }
      curY -= 7;
    } else if (s.type === 'bullet_list') {
      const items = Array.isArray(s.items) ? s.items : [];
      for (const it of items) {
        const lines = wrapTextToChars(it, approxCharsPerLine - 6);
        lines.forEach((l, idx) => {
          const x = idx === 0 ? marginL + 6 : marginL + 18;
          const bullet = idx === 0 ? '- ' : '';
          addText(bullet + l, fontRegular, 10.5, 15, x, inkRgb);
        });
      }
      curY -= 6;
    } else if (s.type === 'numbered_list') {
      const items = Array.isArray(s.items) ? s.items : [];
      items.forEach((it, i) => {
        const lines = wrapTextToChars(it, approxCharsPerLine - 6);
        lines.forEach((l, idx) => {
          const prefix = idx === 0 ? `${i + 1}. ` : '';
          const x = idx === 0 ? marginL + 4 : marginL + 18;
          addText(prefix + l, fontRegular, 10.5, 15, x, inkRgb);
        });
      });
      curY -= 6;
    } else if (s.type === 'quote') {
      const lines = wrapTextToChars(s.content || '', approxCharsPerLine - 8);
      const startY = curY;
      const quoteLead = 15;
      for (const l of lines) {
        addText(l, fontItalic, 10, quoteLead, marginL + 14, `${mutedRgb} rg`);
      }
      const endY = curY + quoteLead - 4;
      // Quote vertical accent bar
      addLine({
        x1: marginL + 4,
        y1: startY + 4,
        x2: marginL + 4,
        y2: endY,
        stroke: `${accentRgb} RG`,
        strokeWidth: 2,
      });
      curY -= 6;
    } else if (s.type === 'table') {
      const headers = Array.isArray(s.headers) ? s.headers : [];
      const rows = Array.isArray(s.rows) ? s.rows : [];
      const numCols = Math.max(headers.length, ...rows.map((r: any) => (Array.isArray(r) ? r.length : 1))) || 1;
      const colWidth = printableW / numCols;
      const colPad = 6;
      const charsPerCol = Math.max(8, Math.floor((colWidth - colPad * 2) / 5.5));

      // Header row
      if (headers.length) {
        if (curY - 26 < bottomY) newPage();
        const headerH = 22;
        // Background fill
        addRect({
          x: marginL,
          y: curY - headerH + 6,
          w: printableW,
          h: headerH,
          fill: '0.94 0.96 0.98 rg',
          stroke: `${borderRgb} RG`,
          strokeWidth: 0.5,
        });

        headers.forEach((h: string, colIdx: number) => {
          const colX = marginL + colIdx * colWidth + colPad;
          curTexts.push({
            text: sanitizePdfText(String(h)),
            font: fontBold,
            size: 9.5,
            x: colX,
            y: curY - 7,
            color: inkRgb,
          });
        });
        curY -= headerH;
      }

      // Data rows
      for (const r of rows) {
        const rowCells = Array.isArray(r) ? r : [String(r)];
        const cellLinesArr = rowCells.map((c: any) => wrapTextToChars(String(c ?? ''), charsPerCol));
        const maxLines = Math.max(1, ...cellLinesArr.map((arr) => arr.length));
        const rowH = maxLines * 12 + 10;

        if (curY - rowH < bottomY) newPage();

        // Row border
        addRect({
          x: marginL,
          y: curY - rowH + 6,
          w: printableW,
          h: rowH,
          stroke: `${borderRgb} RG`,
          strokeWidth: 0.5,
        });

        rowCells.forEach((c: any, colIdx: number) => {
          const colX = marginL + colIdx * colWidth + colPad;
          const lines = cellLinesArr[colIdx] || [];
          lines.forEach((lineText, lineIdx) => {
            curTexts.push({
              text: sanitizePdfText(lineText),
              font: fontRegular,
              size: 9,
              x: colX,
              y: curY - 8 - lineIdx * 12,
              color: inkRgb,
            });
          });
        });
        curY -= rowH;
      }
      curY -= 8;
    }
  }

  if (curTexts.length > 0 || curRects.length > 0 || curLines.length > 0) {
    pages.push({
      texts: curTexts,
      rects: curRects,
      lines: curLines,
      isCover: isCurrentCover,
    });
  }

  // 4. Running Header, Footer & Page Numbers
  const totalPages = pages.length;
  const hf = meta.headerFooter || {};
  const showHeader = !!hf.showHeader;
  const headerText = hf.headerText || '';
  const showFooter = !!hf.showFooter;
  const footerText = hf.footerText || '';
  const diffFirst = !!hf.differentFirstPage;

  pages.forEach((p, pageIdx) => {
    if (p.isCover) return; // Skip cover

    const isFirstBody = (opts.cover && pageIdx === 1) || (!opts.cover && pageIdx === 0);

    // Running Header
    if (showHeader && headerText && (!diffFirst || !isFirstBody)) {
      p.texts.push({
        text: headerText,
        font: fontRegular,
        size: 8.5,
        x: pageW - marginR - (headerText.length * 4.8),
        y: pageH - marginT + 12,
        color: mutedRgb,
      });
      p.lines.push({
        x1: marginL,
        y1: pageH - marginT + 6,
        x2: pageW - marginR,
        y2: pageH - marginT + 6,
        stroke: `${borderRgb} RG`,
        strokeWidth: 0.5,
      });
    }

    // Running Footer
    if (showFooter && footerText) {
      p.texts.push({
        text: footerText,
        font: fontRegular,
        size: 8,
        x: marginL,
        y: marginB - 18,
        color: mutedRgb,
      });
      p.lines.push({
        x1: marginL,
        y1: marginB - 8,
        x2: pageW - marginR,
        y2: marginB - 8,
        stroke: `${borderRgb} RG`,
        strokeWidth: 0.5,
      });
    }

    // Running Page Number
    const pageNumStr = `Page ${pageIdx + 1} of ${totalPages}`;
    p.texts.push({
      text: pageNumStr,
      font: fontRegular,
      size: 8.5,
      x: pageW - marginR - 70,
      y: marginB - 18,
      color: mutedRgb,
    });
  });

  // 5. Generate Page Objects & Content Streams
  const pageObjNums: number[] = [];

  pages.forEach((p) => {
    let stream = '';

    // Draw background fills and shapes
    for (const r of p.rects) {
      stream += 'q\n';
      if (r.fill) {
        stream += `${r.fill}\n`;
        stream += `${r.x.toFixed(2)} ${r.y.toFixed(2)} ${r.w.toFixed(2)} ${r.h.toFixed(2)} re f\n`;
      }
      if (r.stroke) {
        stream += `${r.stroke}\n`;
        stream += `${r.strokeWidth || 0.5} w\n`;
        stream += `${r.x.toFixed(2)} ${r.y.toFixed(2)} ${r.w.toFixed(2)} ${r.h.toFixed(2)} re S\n`;
      }
      stream += 'Q\n';
    }

    // Draw vector lines
    for (const l of p.lines) {
      stream += 'q\n';
      stream += `${l.stroke || '0.8 0.8 0.8 RG'}\n`;
      stream += `${l.strokeWidth || 0.5} w\n`;
      stream += `${l.x1.toFixed(2)} ${l.y1.toFixed(2)} m ${l.x2.toFixed(2)} ${l.y2.toFixed(2)} l S\n`;
      stream += 'Q\n';
    }

    // Draw text strings
    stream += 'BT\n';
    for (const t of p.texts) {
      stream += `${t.font || fontRegular} ${t.size || 10} Tf\n`;
      stream += `${t.color || inkRgb} rg\n`;
      stream += `1 0 0 1 ${t.x.toFixed(2)} ${t.y.toFixed(2)} Tm\n`;
      stream += `(${sanitizePdfText(t.text)}) Tj\n`;
    }
    stream += 'ET\n';

    const streamBytes = new TextEncoder().encode(stream);
    const contentObj = addObj(`<< /Length ${streamBytes.length} >>\nstream\n${stream}endstream`);
    const pageObj = addObj(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] /Contents ${contentObj} 0 R /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R /F3 ${f3} 0 R /F4 ${f4} 0 R /F5 ${f5} 0 R /F6 ${f6} 0 R /F7 ${f7} 0 R >> >> >>`
    );
    pageObjNums.push(pageObj);
  });

  // Replace Pages object with kids array
  objects[pagesObjIndex - 1] = `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>`;

  // 6. Assemble full PDF binary
  const enc = new TextEncoder();
  const headerBuf = enc.encode('%PDF-1.4\n');
  const chunks: Uint8Array[] = [headerBuf];
  let curOffset = headerBuf.length;
  const offsets: number[] = [];

  for (let i = 0; i < objects.length; i++) {
    offsets.push(curOffset);
    const h = enc.encode(`${i + 1} 0 obj\n`);
    const content = typeof objects[i] === 'string' ? enc.encode(objects[i] as string) : (objects[i] as Uint8Array);
    const f = enc.encode('\nendobj\n');

    chunks.push(h, content, f);
    curOffset += h.length + content.length + f.length;
  }

  const xrefOffset = curOffset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(enc.encode(xref));

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Triggers a direct browser file download of a PDF Blob without opening a print dialog or new tab.
 */
export function triggerPdfFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    if (a.parentNode) a.parentNode.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1200);
}

/**
 * Orchestrates the full Download PDF experience:
 * - Prevents rapid duplicate clicks
 * - Shows preparing/loading state on button & toast
 * - Generates high-fidelity PDF Blob directly
 * - Triggers native browser download without opening any Print UI or new tab
 * - Shows the polished "PDF download started" toast notification
 * - Handles errors gracefully without browser alert() dialogs
 */
export async function executeDownloadPdf({
  doc,
  printOpts = {},
  button = null,
}: {
  doc: any;
  printOpts?: any;
  button?: HTMLElement | null;
}): Promise<boolean> {
  // 1. Rapid duplicate click prevention
  if (isDownloadLocked) {
    return false;
  }
  isDownloadLocked = true;

  // 2. Validate document model
  if (!doc || !Array.isArray(doc.sections) || doc.sections.length === 0) {
    showDownloadToast('error', {
      title: 'PDF download failed',
      message: 'No document content available to download.',
      duration: 4000,
    });
    isDownloadLocked = false;
    return false;
  }

  // 3. Button preparing state
  if (button) {
    button.setAttribute('aria-busy', 'true');
    button.classList.add('is-download-busy');
  }

  // Show preparing toast if generation takes perceptible time
  let isDone = false;
  const preparingTimer = setTimeout(() => {
    if (!isDone) {
      showDownloadToast('preparing', {
        title: 'Preparing PDF...',
        message: 'Compiling document layout.',
      });
    }
  }, 100);

  try {
    const filename = `${getPdfFilename(doc)}.pdf`;

    // 4. Generate the valid PDF binary blob
    const pdfBytes = createDocumentPdfData(doc, {
      cover: printOpts?.cover,
      toc: printOpts?.toc,
      tocOptions: printOpts?.tocOptions,
    });
    const blob = new Blob([pdfBytes], { type: 'application/pdf' });

    // 5. Trigger the file download directly (NO print dialog, NO window.open, NO new tab)
    triggerPdfFileDownload(blob, filename);

    isDone = true;
    clearTimeout(preparingTimer);

    // 6. Show success toast notification
    showDownloadToast('started', {
      title: 'PDF download started',
      message: 'Your document is downloading.',
      duration: 4000,
    });

    return true;
  } catch (err: any) {
    isDone = true;
    clearTimeout(preparingTimer);
    console.error('Download PDF error:', err);
    showDownloadToast('error', {
      title: 'PDF download failed',
      message: err?.message || 'Unable to download PDF. Please try again.',
      duration: 5000,
    });
    return false;
  } finally {
    // Restore button state
    if (button) {
      button.removeAttribute('aria-busy');
      button.classList.remove('is-download-busy');
    }
    // Cooldown lock to prevent accidental double-clicks while downloading
    setTimeout(() => {
      isDownloadLocked = false;
    }, 1200);
  }
}
