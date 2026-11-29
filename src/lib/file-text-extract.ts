// Local file import for Smart Document Studio.
// PDF (pdf.js) and DOCX (mammoth) are parsed entirely in the browser —
// file bytes never leave the device. No server, no API, no AI service.
//
// Images are preserved: they are decoded locally, downscaled to sane
// dimensions (max 1200px edge, keeping aspect ratio), re-encoded as data:
// URLs, and represented in the extracted text as @@ADGIMG:k@@ marker lines
// (blank-line separated) at their original position relative to the
// surrounding content. expandImageMarkers() later swaps those markers for
// real image sections so images flow into the editor and the final PDF.
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { MAX_INPUT_CHARS } from "./document-schema.ts";
import type { GeneratedDocument } from "./document-schema.ts";

export interface ExtractedImage {
  dataUrl: string;
  alt?: string;
}

export type FileExtractResult =
  | {
      ok: true;
      kind: "pdf" | "docx";
      text: string;
      pages?: number;
      truncated: boolean;
      images: ExtractedImage[];
      captions?: Record<number, string>;
      warnings: string[];
    }
  | {
      ok: false;
      reason: "scanned" | "encrypted" | "unsupported" | "too-large" | "empty" | "error";
      message: string;
    };

export const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

// Marker scheme: standalone lines surrounded by blank lines so the analysis
// engine treats each one as its own paragraph (never merged with neighbours).
const MARKER_RE = /@@ADGIMG:(\d+)@@/;
const MAX_IMAGES = 60; // per document
const MAX_IMAGE_EDGE = 1200; // px — reasonable dimensions, aspect ratio kept
const MIN_IMAGE_EDGE = 24; // smaller than this = decorative (bullets/rules)

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function truncate(text: string): { text: string; truncated: boolean } {
  if (text.length <= MAX_INPUT_CHARS) return { text, truncated: false };
  return { text: text.slice(0, MAX_INPUT_CHARS), truncated: true };
}

// ------------------------------------------------------- image helpers ----

/** Decode a data: URL into an HTMLImageElement. */
function loadImageEl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image decode failed"));
    img.src = src;
  });
}

/**
 * Draw a source image onto a canvas capped at MAX_IMAGE_EDGE (aspect ratio
 * preserved) and encode it. Opaque sources get a white background + JPEG
 * (much smaller); sources that may have transparency stay PNG when small.
 */
function scaledDataUrl(
  source: CanvasImageSource,
  sw: number,
  sh: number,
  mayHaveAlpha: boolean
): string | null {
  try {
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const png = mayHaveAlpha && w * h <= 1_000_000;
    if (!png) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(source, 0, 0, w, h);
    return png ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.85);
  } catch {
    return null;
  }
}

/** Normalize an arbitrary data: URL: downscale + re-encode. Null = unusable. */
async function normalizeDataUrl(dataUrl: string): Promise<string | null> {
  try {
    const img = await loadImageEl(dataUrl);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    if (w < MIN_IMAGE_EDGE || h < MIN_IMAGE_EDGE) return null; // decorative
    const alpha = /^data:image\/(png|gif|webp|svg)/i.test(dataUrl);
    return scaledDataUrl(img, w, h, alpha);
  } catch {
    return null;
  }
}

/** Shared counter for one import run. */
class ImageCollector {
  images: ExtractedImage[] = [];
  captions: Record<number, string> = {};
  failed = 0;
  decorative = 0;
  duplicates = 0;
  omitted = 0;
  private seen = new Set<string>();

  /** Returns marker index, or null when the image was dropped. */
  async addDataUrl(dataUrl: string, alt?: string): Promise<number | null> {
    const normalized = await normalizeDataUrl(dataUrl);
    if (!normalized) {
      this.failed++;
      return null;
    }
    return this.addEncoded(normalized, alt);
  }

  /** Register an already-encoded data URL (dedupe + budget + store). */
  addEncoded(dataUrl: string, alt?: string): number | null {
    if (this.images.length >= MAX_IMAGES) {
      this.omitted++;
      return null;
    }
    const key = `${dataUrl.length}:${dataUrl.slice(-160)}`;
    if (this.seen.has(key)) {
      this.duplicates++;
      return null;
    }
    this.seen.add(key);
    if (dataUrl.length >= 3_900_000) {
      // Would exceed the model's per-image storage limit — count as failed
      // so the user gets an explicit warning instead of silent data loss.
      this.failed++;
      return null;
    }
    this.images.push({ dataUrl, alt });
    return this.images.length - 1;
  }

  warnings(): string[] {
    const out: string[] = [];
    if (this.failed)
      out.push(
        `${this.failed} image${this.failed === 1 ? " could not be extracted" : "s could not be extracted"} ` +
          `(unsupported encoding or too large) and ${this.failed === 1 ? "was" : "were"} left out of the document.`
      );
    if (this.decorative)
      out.push(
        `${this.decorative} tiny decorative image${this.decorative === 1 ? "" : "s"} (under ${MIN_IMAGE_EDGE}px) ` +
          `${this.decorative === 1 ? "was" : "were"} skipped.`
      );
    if (this.duplicates)
      out.push(
        `${this.duplicates} repeated cop${this.duplicates === 1 ? "y was" : "ies were"} skipped (same image appearing multiple times).`
      );
    if (this.omitted)
      out.push(
        `Only the first ${MAX_IMAGES} images were kept — ${this.omitted} more ${this.omitted === 1 ? "image was" : "images were"} omitted.`
      );
    return out;
  }
}

// ---------------------------------------------------------------- PDF ----

interface PdfItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

interface PdfTextLine {
  y: number;
  h: number;
  s: string;
}

/** Group pdf.js text items into visual lines (top→bottom). */
function pdfItemsToLines(items: PdfItem[]): PdfTextLine[] {
  interface Line {
    y: number;
    h: number;
    parts: Array<{ x: number; w: number; s: string }>;
  }
  const lines: Line[] = [];
  for (const it of items) {
    if (!it || typeof it.str !== "string") continue;
    const x = it.transform[4];
    const y = it.transform[5];
    let line: Line | undefined;
    for (const l of lines) {
      if (Math.abs(l.y - y) <= 2.5) {
        line = l;
        break;
      }
    }
    if (!line) {
      line = { y, h: it.height || 0, parts: [] };
      lines.push(line);
    }
    if (it.height > line.h) line.h = it.height;
    line.parts.push({ x, w: it.width || 0, s: it.str });
  }
  lines.sort((a, b) => b.y - a.y);

  const out: PdfTextLine[] = [];
  for (const line of lines) {
    line.parts.sort((a, b) => a.x - b.x);
    let s = "";
    let prevEnd = -1;
    for (const p of line.parts) {
      if (!p.s) continue;
      if (prevEnd >= 0 && p.x - prevEnd > 1 && !/\s$/.test(s) && !/^\s/.test(p.s)) s += " ";
      s += p.s;
      prevEnd = p.x + p.w;
    }
    s = s.replace(/\s+$/, "");
    if (!s) continue;
    out.push({ y: line.y, h: line.h || 10, s });
  }
  return out;
}

interface PdfImagePlacement {
  y: number;
  x: number;
  w: number;
  h: number;
  objId?: string;
  inline?: any;
}

function matMul(m: number[], t: number[]): number[] {
  return [
    m[0] * t[0] + m[2] * t[1],
    m[1] * t[0] + m[3] * t[1],
    m[0] * t[2] + m[2] * t[3],
    m[1] * t[2] + m[3] * t[3],
    m[0] * t[4] + m[2] * t[5] + m[4],
    m[1] * t[4] + m[3] * t[5] + m[5],
  ];
}

/**
 * Walk the page's operator list tracking the CTM so every painted image gets
 * a placement rectangle (x/y in PDF user space — same space as text baselines,
 * which lets us interleave images with the text around them).
 */
async function collectPdfImagePlacements(page: any, OPS: any): Promise<PdfImagePlacement[]> {
  const opList = await page.getOperatorList();
  const fns: number[] = opList.fnArray;
  const argsArr: any[] = opList.argsArray;
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  const out: PdfImagePlacement[] = [];
  const PAINT_JPEG = typeof OPS.paintJpegXObject === "number" ? OPS.paintJpegXObject : -999;
  for (let i = 0; i < fns.length; i++) {
    const fn = fns[i];
    if (fn === OPS.save) {
      stack.push(ctm.slice());
    } else if (fn === OPS.restore) {
      ctm = stack.pop() || ctm;
    } else if (fn === OPS.transform) {
      ctm = matMul(ctm, argsArr[i]);
    } else if (fn === OPS.paintImageXObject || fn === PAINT_JPEG) {
      const w = Math.hypot(ctm[0], ctm[1]) || 0;
      const h = Math.hypot(ctm[2], ctm[3]) || 0;
      out.push({ y: ctm[5], x: ctm[4], w, h, objId: String(argsArr[i][0]) });
    } else if (fn === OPS.paintInlineImageXObject) {
      const w = Math.hypot(ctm[0], ctm[1]) || 0;
      const h = Math.hypot(ctm[2], ctm[3]) || 0;
      out.push({ y: ctm[5], x: ctm[4], w, h, inline: argsArr[i] });
    }
  }
  return out;
}

/** Resolve a named page/common object, waiting briefly if it's still decoding. */
function resolvePdfObj(page: any, name: string): Promise<any | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v: any) => {
      if (!settled) {
        settled = true;
        resolve(v || null);
      }
    };
    try {
      for (const store of [page.objs, page.commonObjs]) {
        if (!store) continue;
        if (typeof store.has === "function" && store.has(name)) {
          done(store.get(name));
          return;
        }
      }
      if (page.objs && typeof page.objs.get === "function") {
        page.objs.get(name, (v: any) => done(v));
      }
      setTimeout(() => done(null), 4000);
    } catch {
      done(null);
    }
  });
}

/** Convert a decoded pdf.js image object (bitmap or raw pixels) to a canvas. */
function pdfRawImageToCanvas(img: any): HTMLCanvasElement | null {
  if (!img) return null;
  const w = img.width | 0;
  const h = img.height | 0;
  if (!w || !h) return null;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  if (img.bitmap) {
    ctx.drawImage(img.bitmap, 0, 0);
    return canvas;
  }
  const data = img.data;
  if (!(data instanceof Uint8ClampedArray) && !(data instanceof Uint8Array)) return null;
  const rgba = new Uint8ClampedArray(w * h * 4);
  if (data.length === w * h * 4) {
    rgba.set(data);
  } else if (data.length === w * h * 3) {
    for (let p = 0, q = 0; p < data.length; p += 3, q += 4) {
      rgba[q] = data[p];
      rgba[q + 1] = data[p + 1];
      rgba[q + 2] = data[p + 2];
      rgba[q + 3] = 255;
    }
  } else if (data.length === w * h) {
    for (let p = 0, q = 0; p < data.length; p++, q += 4) {
      rgba[q] = rgba[q + 1] = rgba[q + 2] = data[p];
      rgba[q + 3] = 255;
    }
  } else {
    return null; // 1bpp masks & exotic encodings unsupported
  }
  ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
  return canvas;
}

async function extractPdf(file: File): Promise<FileExtractResult> {
  const data = await file.arrayBuffer();
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

  let doc: any;
  try {
    doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  } catch (e: any) {
    if (e && (e.name === "PasswordException" || /password/i.test(String(e?.message)))) {
      return {
        ok: false,
        reason: "encrypted",
        message:
          "This PDF is password-protected, so its contents can't be extracted. Remove the password in your PDF viewer first, or paste the text directly.",
      };
    }
    return {
      ok: false,
      reason: "error",
      message:
        "Could not read this PDF. The file may be corrupted or an unsupported PDF format. Try re-saving it from your PDF viewer, or paste the text directly.",
    };
  }

  const collector = new ImageCollector();
  try {
    const pages: number = doc.numPages;
    const pageTexts: string[] = [];
    let totalChars = 0;

    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const textLines = pdfItemsToLines(tc.items as PdfItem[]);
      totalChars += textLines.reduce((n, l) => n + l.s.replace(/\s/g, "").length, 0);

      // Collect images on this page (bounded) and merge them into the text
      // stream by vertical position so each image sits where it did visually.
      let placements: PdfImagePlacement[] = [];
      try {
        placements = await collectPdfImagePlacements(page, pdfjs.OPS);
      } catch {
        placements = [];
      }
      const events: Array<{ y: number; kind: "text" | "img"; line?: PdfTextLine; placement?: PdfImagePlacement }> = [];
      for (const line of textLines) events.push({ y: line.y, kind: "text", line });
      for (const pl of placements) events.push({ y: pl.y, kind: "img", placement: pl });
      events.sort((a, b) => b.y - a.y);

      const out: string[] = [];
      let lastTextY: number | null = null;
      let prevH = 10;
      for (const ev of events) {
        if (ev.kind === "text" && ev.line) {
          const line = ev.line;
          if (lastTextY !== null && lastTextY - line.y > Math.max(line.h, prevH) * 1.9) out.push("");
          out.push(line.s);
          lastTextY = line.y;
          prevH = line.h;
        } else if (ev.kind === "img" && ev.placement) {
          const pl = ev.placement;
          if (pl.w < MIN_IMAGE_EDGE || pl.h < MIN_IMAGE_EDGE) {
            collector.decorative++;
            continue;
          }
          const raw = pl.inline ?? (pl.objId ? await resolvePdfObj(page, pl.objId) : null);
          const canvas = raw ? pdfRawImageToCanvas(raw) : null;
          if (!canvas || canvas.width < MIN_IMAGE_EDGE || canvas.height < MIN_IMAGE_EDGE) {
            if (!canvas) collector.failed++;
            else collector.decorative++;
            continue;
          }
          const mayHaveAlpha = raw && typeof raw.kind === "number" ? raw.kind === 3 : false;
          const dataUrl = scaledDataUrl(canvas, canvas.width, canvas.height, !!mayHaveAlpha);
          if (!dataUrl) {
            collector.failed++;
            continue;
          }
          const k = collector.addEncoded(dataUrl);
          if (k !== null) {
            if (lastTextY !== null) out.push("");
            out.push("");
            out.push(`@@ADGIMG:${k}@@`);
            out.push("");
            lastTextY = null;
          }
        }
      }
      pageTexts.push(out.join("\n"));
      page.cleanup();
    }

    // Image-only / scanned PDFs yield almost no selectable text.
    if (totalChars < Math.max(50, pages * 20)) {
      return {
        ok: false,
        reason: "scanned",
        message:
          "This PDF looks scanned or image-only — no selectable text was found on its " +
          `${pages} page${pages === 1 ? "" : "s"}. Text extraction needs a text-based PDF. ` +
          "Run OCR on the file first, or paste the text directly instead.",
      };
    }

    const joined = pageTexts
      .map((t) => t.trim())
      .filter((t) => t.length > 0)
      .join("\n\n");
    if (!joined.trim()) {
      return {
        ok: false,
        reason: "empty",
        message: "No text could be extracted from this PDF.",
      };
    }
    const { text, truncated } = truncate(joined);
    return {
      ok: true,
      kind: "pdf",
      text,
      pages,
      truncated,
      images: collector.images,
      warnings: collector.warnings(),
    };
  } finally {
    try {
      await doc.destroy();
    } catch {
      /* ignore */
    }
  }
}

// --------------------------------------------------------------- DOCX ----

const BLOCK_TAGS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table",
  "blockquote", "hr", "div", "section", "article", "figure", "figcaption",
]);

/** Inline text of an element with <br> treated as a newline. */
function inlineText(el: Element): string {
  let s = "";
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      s += node.nodeValue || "";
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const child = node as Element;
    const tag = child.tagName.toLowerCase();
    if (tag === "br") {
      s += "\n";
      return;
    }
    if (BLOCK_TAGS.has(tag) && tag !== "p") return; // handled at block level
    if (tag === "img") return; // images handled separately
    for (const c of Array.from(child.childNodes)) walk(c);
  };
  for (const c of Array.from(el.childNodes)) walk(c);
  return s.replace(/[ \t]+/g, " ").trim();
}

/**
 * Emit a block that may interleave text and <img> elements: children are
 * walked in order; images become marker lines at their exact position
 * relative to the surrounding text runs.
 */
async function emitBlockWithImages(el: Element, out: string[], collector: ImageCollector): Promise<void> {
  let textBuf = "";
  const flush = () => {
    const t = textBuf.replace(/[ \t]+/g, " ").trim();
    if (t) out.push(t);
    textBuf = "";
  };
  const walk = async (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      textBuf += node.nodeValue || "";
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const child = node as Element;
    const tag = child.tagName.toLowerCase();
    if (tag === "br") {
      textBuf += "\n";
      return;
    }
    if (tag === "img") {
      flush();
      const src = child.getAttribute("src") || "";
      if (/^data:image\//i.test(src)) {
        const k = await collector.addDataUrl(src, child.getAttribute("alt") || undefined);
        if (k !== null) {
          out.push("");
          out.push(`@@ADGIMG:${k}@@`);
          out.push("");
        }
      } else if (src) {
        collector.failed++; // linked (non-local) image — warned, not silently dropped
      }
      return;
    }
    if (BLOCK_TAGS.has(tag) && tag !== "p") return;
    for (const c of Array.from(child.childNodes)) await walk(c);
  };
  for (const c of Array.from(el.childNodes)) await walk(c);
  flush();
}

function listItemsSync(list: Element, out: string[], depth: number): void {
  const ordered = list.tagName.toLowerCase() === "ol";
  let n = 1;
  for (const li of Array.from(list.children)) {
    if (li.tagName.toLowerCase() !== "li") continue;
    const marker = ordered ? `${n}. ` : "- ";
    const clone = li.cloneNode(true) as Element;
    clone.querySelectorAll("ul,ol").forEach((sub) => sub.remove());
    const t = inlineText(clone);
    if (t) out.push("  ".repeat(depth) + marker + t.replace(/\n/g, " "));
    for (const sub of Array.from(li.children)) {
      const tag = sub.tagName.toLowerCase();
      if (tag === "ul" || tag === "ol") listItemsSync(sub, out, depth + 1);
    }
    n++;
  }
}

async function tableRows(table: Element, out: string[], collector: ImageCollector): Promise<void> {
  const rows = Array.from(table.querySelectorAll("tr"));
  rows.forEach((tr, ri) => {
    const cells = Array.from(tr.querySelectorAll("th,td")).map((td) =>
      inlineText(td).replace(/\|/g, "/").replace(/\n/g, " ")
    );
    if (!cells.some((c) => c.length)) return;
    out.push(cells.join(" | "));
    if (ri === 0 && tr.querySelector("th")) {
      out.push(cells.map(() => "---").join(" | "));
    }
  });
  // Images living inside table cells are hoisted to image blocks directly
  // after the table (table cells are text-only in the document model).
  const cellImgs = Array.from(table.querySelectorAll("td img, th img"));
  const hoisted: number[] = [];
  for (const img of cellImgs) {
    const src = img.getAttribute("src") || "";
    if (/^data:image\//i.test(src)) {
      const k = await collector.addDataUrl(src, "Table image");
      if (k !== null) hoisted.push(k);
    } else if (src) {
      collector.failed++; // linked (non-local) image — warned, not silently dropped
    }
  }
  for (const k of hoisted) {
    out.push("");
    out.push(`@@ADGIMG:${k}@@`);
    out.push("");
  }
}

/**
 * Convert mammoth's HTML into structured plain text that the existing
 * analysis engine already understands: ATX headings (#), "- " bullets,
 * "1. " numbered items, pipe tables, "> " quotes, --- rules and image
 * markers (@@ADGIMG:k@@) at their original positions.
 */
async function htmlToStructuredText(
  html: string,
  collector: ImageCollector
): Promise<string> {
  const dom = new DOMParser().parseFromString(html, "text/html");
  const out: string[] = [];

  const blocksFrom = async (el: Element): Promise<void> => {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        const t = inlineText(child);
        if (t) out.push("#".repeat(parseInt(tag[1], 10)) + " " + t);
      } else if (tag === "p") {
        if (child.querySelector("img")) await emitBlockWithImages(child, out, collector);
        else out.push(inlineText(child)); // keep empty paragraphs as separators
      } else if (tag === "ul" || tag === "ol") {
        listItemsSync(child, out, 0);
        out.push("");
      } else if (tag === "table") {
        await tableRows(child, out, collector);
        out.push("");
      } else if (tag === "figure") {
        await emitBlockWithImages(child, out, collector);
        const cap = child.querySelector("figcaption");
        if (cap) {
          const t = inlineText(cap);
          const lastMarker = [...out].reverse().find((l) => MARKER_RE.test(l));
          if (t && lastMarker) {
            const m = lastMarker.match(MARKER_RE);
            if (m) collector.captions[Number(m[1])] = t;
          }
        }
      } else if (tag === "blockquote") {
        const inner: string[] = [];
        child.querySelectorAll("p").forEach((p) => {
          const t = inlineText(p);
          if (t) inner.push(t);
        });
        if (!inner.length) {
          const t = inlineText(child);
          if (t) inner.push(t);
        }
        inner.forEach((t) => out.push("> " + t));
        out.push("");
      } else if (tag === "hr") {
        out.push("---");
      } else if (BLOCK_TAGS.has(tag)) {
        await blocksFrom(child);
      }
    }
  };

  await blocksFrom(dom.body);
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function extractDocx(file: File): Promise<FileExtractResult> {
  const arrayBuffer = await file.arrayBuffer();
  let html = "";
  try {
    const mod: any = await import("mammoth/mammoth.browser.min.js");
    const mammoth = mod.default ?? mod;
    const result = await mammoth.convertToHtml({ arrayBuffer });
    html = result?.value || "";
  } catch (e: any) {
    const msg = String(e?.message || e || "");
    if (/end of central directory|zip|corrupt/i.test(msg)) {
      return {
        ok: false,
        reason: "unsupported",
        message:
          `"${file.name}" doesn't look like a valid Word document. ` +
          "Note: legacy .doc files aren't supported — open it in Word and save as .docx, or paste the text directly.",
      };
    }
    return {
      ok: false,
      reason: "error",
      message: `Could not read "${file.name}". The file may be corrupted or in an unsupported format.`,
    };
  }
  const collector = new ImageCollector();
  const raw = await htmlToStructuredText(html, collector);
  if (!raw && collector.images.length === 0) {
    return {
      ok: false,
      reason: "empty",
      message: "No text could be extracted from this document.",
    };
  }
  const { text, truncated } = truncate(raw);
  return {
    ok: true,
    kind: "docx",
    text,
    truncated,
    images: collector.images,
    captions: Object.keys(collector.captions).length ? collector.captions : undefined,
    warnings: collector.warnings(),
  };
}

// ---------------------------------------------------------------- API ----

export function isSupportedImportFile(file: File): boolean {
  const name = (file.name || "").toLowerCase();
  return (
    file.type === "application/pdf" ||
    name.endsWith(".pdf") ||
    name.endsWith(".docx") ||
    file.type ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
}

export async function extractTextFromFile(file: File): Promise<FileExtractResult> {
  const name = (file.name || "").toLowerCase();
  const isPdf =
    file.type === "application/pdf" || name.endsWith(".pdf");
  const isDocx =
    name.endsWith(".docx") ||
    file.type ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (!isPdf && !isDocx) {
    return {
      ok: false,
      reason: "unsupported",
      message: `"${file.name}" isn't a supported file type. Please choose a PDF or Word (.docx) file.`,
    };
  }
  if (file.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      reason: "too-large",
      message: `"${file.name}" is ${formatBytes(file.size)}. Please choose a file under ${formatBytes(MAX_FILE_BYTES)}.`,
    };
  }
  return isPdf ? extractPdf(file) : extractDocx(file);
}

// ------------------------------------------------- marker post-processing ----

/**
 * Replace @@ADGIMG:k@@ markers in an analyzed document with real image
 * sections. Handles markers that ended up as standalone paragraphs as well as
 * markers merged into larger blocks (headings, quotes, lists) by the engine —
 * the surrounding text is preserved either way. Mutates and returns the doc.
 */
export function expandImageMarkers(
  doc: GeneratedDocument,
  images: ExtractedImage[],
  captions?: Record<number, string>
): GeneratedDocument {
  if (!doc || !Array.isArray(doc.sections) || images.length === 0) return doc;
  const makeImage = (k: number) => {
    const im = images[k];
    if (!im) return null;
    const sec: any = { type: "image", src: im.dataUrl };
    if (im.alt) sec.alt = im.alt;
    if (captions && captions[k]) sec.caption = captions[k];
    return sec;
  };

  const expandString = (value: string, push: (s: any) => void): boolean => {
    // Returns true when at least one marker was present.
    if (!MARKER_RE.test(value)) return false;
    const parts = value.split(/@@ADGIMG:(\d+)@@/g);
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 1) {
        const img = makeImage(Number(parts[i]));
        if (img) push(img);
      } else {
        const txt = (parts[i] || "").replace(/[ \t]+/g, " ").trim();
        if (txt) push({ type: "paragraph", content: txt });
      }
    }
    return true;
  };

  const out: any[] = [];
  for (const s of doc.sections as any[]) {
    switch (s.type) {
      case "paragraph":
      case "heading":
      case "quote":
      case "code_block":
      case "diagram": {
        const tmp: any[] = [];
        if (expandString(String(s.content || ""), (x) => tmp.push(x))) {
          // Keep the original block type for leftover text when the whole
          // content was a single marker; otherwise leftovers are paragraphs.
          if (tmp.length === 1 && tmp[0].type === "paragraph" && String(s.content || "").trim() !== "") {
            // mixed content — paragraphs are correct
          }
          out.push(...tmp);
        } else {
          out.push(s);
        }
        break;
      }
      case "bullet_list":
      case "numbered_list": {
        const items: string[] = s.items || [];
        if (!items.some((it) => MARKER_RE.test(it))) {
          out.push(s);
          break;
        }
        let plain: any[] = [];
        const flushPlain = () => {
          if (plain.length) {
            out.push({ type: s.type, items: plain });
            plain = [];
          }
        };
        for (const it of items) {
          const tmp: any[] = [];
          if (expandString(String(it || ""), (x) => tmp.push(x))) {
            for (const piece of tmp) {
              if (piece.type === "image") {
                flushPlain();
                out.push(piece);
              } else {
                plain.push(piece.content);
              }
            }
          } else {
            plain.push(it);
          }
        }
        flushPlain();
        break;
      }
      default:
        out.push(s);
    }
  }
  doc.sections = out;
  return doc;
}
