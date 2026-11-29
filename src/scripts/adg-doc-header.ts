// Shared header state for the Smart Document Studio workflow
// (generator → workspace → editor).
//
// The header markup lives in src/components/ai-document/DocHeader.astro and
// exposes three hooks this module drives:
//   [data-adg-title]     document title (text + tooltip)
//   [data-adg-save]      save-status pill (data-state + label)
//   [data-adg-step-link] step links (gated until a document exists)
//
// Purely client-side: it reads/writes the same localStorage payload the three
// routes already share. No routing, no network, no backend.

export const ADG_DOC_STORAGE_KEY = "adg-workspace-doc-v1";

export type SaveState = "none" | "saving" | "draft" | "saved" | "dirty";

interface HeaderRefs {
  root: HTMLElement | null;
  title: HTMLElement | null;
  save: HTMLElement | null;
  saveText: HTMLElement | null;
}

let lastSavedAt = 0;
let currentState: SaveState = "none";
let ticker: ReturnType<typeof setInterval> | null = null;

function refs(): HeaderRefs {
  const root = document.querySelector<HTMLElement>("[data-adg-hd]");
  return {
    root,
    title: root?.querySelector<HTMLElement>("[data-adg-title]") ?? null,
    save: root?.querySelector<HTMLElement>("[data-adg-save]") ?? null,
    saveText: root?.querySelector<HTMLElement>("[data-adg-save-text]") ?? null,
  };
}

/** "just now" / "4 min ago" / "2 h ago" / "Mar 4 · 14:05" */
function relativeTime(ts: number): string {
  if (!ts) return "";
  const seconds = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const d = new Date(ts);
  const day = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${day} · ${time}`;
}

/** Split label: the state word stays, the relative time is dropped on narrow bars. */
function labelParts(state: SaveState, savedAt: number): { main: string; time: string } {
  switch (state) {
    case "saved":
      return { main: "Saved", time: savedAt ? relativeTime(savedAt) : "" };
    case "draft":
      return { main: "Draft saved", time: savedAt ? relativeTime(savedAt) : "" };
    case "saving":
      return { main: "Saving…", time: "" };
    case "dirty":
      return { main: "Unsaved changes", time: "" };
    default:
      return { main: "No document", time: "" };
  }
}

let mainEl: HTMLElement | null = null;
let timeEl: HTMLElement | null = null;

/** Create (once) the two label spans inside the pill. */
function ensureLabelParts(): boolean {
  const { saveText } = refs();
  if (!saveText) return false;
  if (!mainEl || !mainEl.isConnected || mainEl.parentNode !== saveText) {
    saveText.textContent = "";
    mainEl = document.createElement("span");
    timeEl = document.createElement("span");
    timeEl.setAttribute("data-adg-save-time", "");
    saveText.append(mainEl, timeEl);
  }
  return true;
}

function paint(): void {
  const { save } = refs();
  if (save) {
    save.setAttribute("data-state", currentState);
    if (ensureLabelParts() && mainEl && timeEl) {
      const parts = labelParts(currentState, lastSavedAt);
      mainEl.textContent = parts.main;
      timeEl.textContent = parts.time ? `· ${parts.time}` : "";
      save.setAttribute("title", parts.time ? `${parts.main} ${parts.time}` : parts.main);
    }
  }
  if ((currentState === "saved" || currentState === "draft") && lastSavedAt && !ticker) {
    ticker = setInterval(paint, 30000);
  }
}

/** Show the document title in the header (empty string clears it). */
export function setDocTitle(title?: string | null): void {
  const { title: el } = refs();
  if (!el) return;
  const t = (title || "").trim();
  el.textContent = t;
  if (t) el.setAttribute("title", t);
  else el.removeAttribute("title");
}

/** Update the save-status pill. `savedAt` is a ms timestamp (defaults to now). */
export function setSaveState(state: SaveState, savedAt?: number): void {
  currentState = state;
  // Keep the timestamp across states; only saved/draft render it.
  if (savedAt) lastSavedAt = savedAt;
  paint();
}

/** Enable/disable the Workspace + Editor steps (a document is required). */
export function markDocAvailable(available: boolean): void {
  document.querySelectorAll<HTMLElement>("[data-adg-step-link]").forEach((link) => {
    const key = link.getAttribute("data-adg-step-link");
    if (!key || key === "generator") return;
    if (available) {
      link.removeAttribute("aria-disabled");
      link.removeAttribute("tabindex");
    } else {
      link.setAttribute("aria-disabled", "true");
      link.setAttribute("tabindex", "-1");
    }
  });
}

/** Read the shared document payload (title + last save time) from storage. */
export function readStoredDocMeta(): { title: string; updatedAt: number } | null {
  try {
    const raw = localStorage.getItem(ADG_DOC_STORAGE_KEY);
    if (!raw) return null;
    const payload = JSON.parse(raw);
    if (!payload || !payload.doc) return null;
    return {
      title: (payload.doc?.metadata?.title || "Untitled Document").trim(),
      updatedAt: Number(payload.updatedAt) || 0,
    };
  } catch {
    return null;
  }
}

export interface DocHeaderInit {
  title?: string;
  updatedAt?: number;
  hasDoc?: boolean;
  state?: SaveState;
}

// ---- Command Palette & Keyboard Shortcuts System ----
interface CommandItem {
  id: string;
  title: string;
  group: 'Navigation' | 'Actions' | 'Presets' | 'View' | 'Help';
  icon?: string;
  badge?: string;
  keywords?: string[];
  run: () => void;
}

let activeCmdIndex = 0;
let filteredCommands: CommandItem[] = [];

function getCommands(): CommandItem[] {
  return [
    {
      id: 'nav-generator',
      title: 'Go to Document Studio (Step 1)',
      group: 'Navigation',
      badge: 'Step 1',
      keywords: ['create', 'new', 'import', 'text', 'paste', 'studio', 'generator'],
      run: () => { window.location.href = '/smart-document-studio/'; },
    },
    {
      id: 'nav-workspace',
      title: 'Go to Document Workspace (Step 2)',
      group: 'Navigation',
      badge: 'Step 2',
      keywords: ['reading', 'outline', 'preview', 'view'],
      run: () => { window.location.href = '/smart-document-studio/workspace/'; },
    },
    {
      id: 'nav-editor',
      title: 'Go to Page-by-Page Editor (Step 3)',
      group: 'Navigation',
      badge: 'Step 3',
      keywords: ['edit', 'write', 'modify', 'format'],
      run: () => { window.location.href = '/smart-document-studio/editor/'; },
    },
    {
      id: 'act-save',
      title: 'Save Document Changes',
      group: 'Actions',
      badge: 'Ctrl+S',
      keywords: ['store', 'local', 'persist', 'autosave'],
      run: () => {
        window.dispatchEvent(new CustomEvent('adg:save-requested'));
      },
    },
    {
      id: 'act-download',
      title: 'Download / Export PDF',
      group: 'Actions',
      badge: 'Ctrl+P',
      keywords: ['print', 'pdf', 'save', 'file'],
      run: () => {
        const btn = document.getElementById('adg-ws-download') || document.getElementById('adg-ed-download') || document.getElementById('adg-btn-download');
        btn?.click();
      },
    },
    {
      id: 'act-preview',
      title: 'Preview Rendered PDF',
      group: 'Actions',
      badge: 'Preview',
      keywords: ['pdf', 'view', 'modal', 'overlay'],
      run: () => {
        const btn = document.getElementById('adg-ws-preview-btn') || document.getElementById('adg-ed-preview');
        btn?.click();
      },
    },
    {
      id: 'act-find',
      title: 'Find in Document',
      group: 'Actions',
      badge: 'Ctrl+F',
      keywords: ['search', 'locate', 'replace', 'text'],
      run: () => {
        const btn = document.getElementById('adg-ed-find-toggle');
        if (btn) {
          btn.click();
          setTimeout(() => document.getElementById('adg-ed-find-input')?.focus(), 100);
        }
      },
    },
    {
      id: 'act-presets-modal',
      title: 'Open Smart Format Presets Gallery',
      group: 'Presets',
      badge: 'Styles',
      keywords: ['design', 'theme', 'preset', 'font', 'margins'],
      run: () => {
        document.getElementById('adg-ed-presets-btn')?.click();
      },
    },
    {
      id: 'preset-academic',
      title: 'Apply Academic Preset (Times, 25mm margins)',
      group: 'Presets',
      badge: 'Scholarly',
      keywords: ['academic', 'formal', 'research', 'citations', 'times'],
      run: () => {
        const card = document.querySelector<HTMLElement>('[data-ed-style-preset="academic"]') ||
          document.querySelector<HTMLElement>('[data-ws-preset="academic"]') ||
          document.querySelector<HTMLElement>('[data-style-preset="academic"]');
        card?.click();
      },
    },
    {
      id: 'preset-professional',
      title: 'Apply Professional Preset (Georgia, 22mm margins)',
      group: 'Presets',
      badge: 'Corporate',
      keywords: ['professional', 'executive', 'business', 'report', 'georgia'],
      run: () => {
        const card = document.querySelector<HTMLElement>('[data-ed-style-preset="professional"]') ||
          document.querySelector<HTMLElement>('[data-ws-preset="professional"]') ||
          document.querySelector<HTMLElement>('[data-style-preset="professional"]');
        card?.click();
      },
    },
    {
      id: 'preset-minimal',
      title: 'Apply Minimal Preset (Clean Sans, 20mm compact)',
      group: 'Presets',
      badge: 'Understated',
      keywords: ['minimal', 'clean', 'sans', 'swiss', 'compact'],
      run: () => {
        const card = document.querySelector<HTMLElement>('[data-ed-style-preset="minimal"]') ||
          document.querySelector<HTMLElement>('[data-ws-preset="minimal"]') ||
          document.querySelector<HTMLElement>('[data-style-preset="minimal"]');
        card?.click();
      },
    },
    {
      id: 'preset-classic',
      title: 'Apply Classic Preset (Baskerville, 24mm literary)',
      group: 'Presets',
      badge: 'Literary',
      keywords: ['classic', 'book', 'baskerville', 'editorial'],
      run: () => {
        const card = document.querySelector<HTMLElement>('[data-ed-style-preset="classic"]') ||
          document.querySelector<HTMLElement>('[data-ws-preset="classic"]') ||
          document.querySelector<HTMLElement>('[data-style-preset="classic"]');
        card?.click();
      },
    },
    {
      id: 'preset-modern',
      title: 'Apply Modern Preset (Inter, vibrant blue border)',
      group: 'Presets',
      badge: 'Contemporary',
      keywords: ['modern', 'tech', 'inter', 'blue', 'contemporary'],
      run: () => {
        const card = document.querySelector<HTMLElement>('[data-ed-style-preset="modern"]') ||
          document.querySelector<HTMLElement>('[data-ws-preset="modern"]') ||
          document.querySelector<HTMLElement>('[data-style-preset="modern"]');
        card?.click();
      },
    },
    {
      id: 'view-outline',
      title: 'Toggle Document Outline Sidebar',
      group: 'View',
      badge: 'Ctrl+\\',
      keywords: ['outline', 'sections', 'sidebar', 'headings'],
      run: () => {
        const wsToggle = document.getElementById('adg-ws-outline-toggle');
        if (wsToggle) wsToggle.click();
        else {
          document.getElementById('adg-ed-tab-outline')?.click();
        }
      },
    },
    {
      id: 'view-focus',
      title: 'Toggle Distraction-Free Reading Mode',
      group: 'View',
      badge: 'F10',
      keywords: ['focus', 'reading', 'distraction', 'fullscreen'],
      run: () => {
        document.getElementById('adg-ws-focus-btn')?.click();
      },
    },
    {
      id: 'view-grid',
      title: 'Toggle Page Grid / Continuous Reading Mode',
      group: 'View',
      badge: 'G',
      keywords: ['grid', 'continuous', 'layout', 'thumbnails', 'spread'],
      run: () => {
        document.getElementById('adg-ws-grid-btn')?.click();
      },
    },
    {
      id: 'view-inspect',
      title: 'Open Document Insights & Quality Score',
      group: 'View',
      badge: 'Inspect',
      keywords: ['health', 'stats', 'words', 'metrics', 'score'],
      run: () => {
        document.getElementById('adg-ws-tab-inspect')?.click();
        document.getElementById('adg-ed-tab-inspector')?.click();
      },
    },
    {
      id: 'view-zoomin',
      title: 'Zoom In (+)',
      group: 'View',
      badge: '+',
      keywords: ['scale', 'magnify', 'increase'],
      run: () => {
        const btn = document.getElementById('adg-ws-zoom-in') || document.getElementById('adg-ed-zoom-in');
        btn?.click();
      },
    },
    {
      id: 'view-zoomout',
      title: 'Zoom Out (-)',
      group: 'View',
      badge: '-',
      keywords: ['scale', 'decrease', 'shrink'],
      run: () => {
        const btn = document.getElementById('adg-ws-zoom-out') || document.getElementById('adg-ed-zoom-out');
        btn?.click();
      },
    },
    {
      id: 'view-zoomreset',
      title: 'Reset Zoom to 100%',
      group: 'View',
      badge: '100%',
      keywords: ['reset', 'actual', 'size'],
      run: () => {
        const btn = document.getElementById('adg-ws-zoom-reset') || document.getElementById('adg-ed-zoom-label');
        btn?.click();
      },
    },
    {
      id: 'help-shortcuts',
      title: 'Keyboard Shortcuts Guide',
      group: 'Help',
      badge: '?',
      keywords: ['keys', 'hotkeys', 'help', 'cheat', 'sheet'],
      run: () => {
        openShortcutsModal();
      },
    },
  ];
}

function openCommandPalette(): void {
  const modal = document.getElementById('adg-cmd-palette');
  const input = document.getElementById('adg-cmd-input') as HTMLInputElement | null;
  if (!modal || !input) return;
  modal.classList.remove('hidden');
  input.value = '';
  activeCmdIndex = 0;
  filterCommands('');
  setTimeout(() => input.focus(), 30);
}

function closeCommandPalette(): void {
  const modal = document.getElementById('adg-cmd-palette');
  if (modal) modal.classList.add('hidden');
}

function openShortcutsModal(): void {
  closeCommandPalette();
  const modal = document.getElementById('adg-shortcuts-modal');
  if (modal) modal.classList.remove('hidden');
}

function closeShortcutsModal(): void {
  const modal = document.getElementById('adg-shortcuts-modal');
  if (modal) modal.classList.add('hidden');
}

function renderCommandList(): void {
  const listEl = document.getElementById('adg-cmd-list');
  if (!listEl) return;
  if (filteredCommands.length === 0) {
    listEl.innerHTML = '<div style="padding: 24px 12px; text-align: center; color: var(--color-mute); font-size: 12.5px;">No matching commands found.</div>';
    return;
  }

  let html = '';
  let currentGroup = '';
  filteredCommands.forEach((cmd, idx) => {
    if (cmd.group !== currentGroup) {
      currentGroup = cmd.group;
      html += `<div class="adg-cmd-group-title">${currentGroup}</div>`;
    }
    const isActive = idx === activeCmdIndex;
    html += `
      <button type="button" class="adg-cmd-item${isActive ? ' active' : ''}" data-cmd-idx="${idx}" role="option" aria-selected="${isActive}">
        <span class="adg-cmd-item-icon">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
        </span>
        <span class="adg-cmd-item-text">${cmd.title}</span>
        ${cmd.badge ? `<span class="adg-cmd-item-badge">${cmd.badge}</span>` : ''}
      </button>
    `;
  });
  listEl.innerHTML = html;

  const activeBtn = listEl.querySelector<HTMLElement>('.adg-cmd-item.active');
  if (activeBtn) activeBtn.scrollIntoView({ block: 'nearest' });
}

function filterCommands(query: string): void {
  const q = (query || '').trim().toLowerCase();
  const all = getCommands();
  if (!q) {
    filteredCommands = all;
  } else {
    filteredCommands = all.filter((c) => {
      if (c.title.toLowerCase().includes(q)) return true;
      if (c.group.toLowerCase().includes(q)) return true;
      if (c.keywords?.some((k) => k.toLowerCase().includes(q))) return true;
      return false;
    });
  }
  activeCmdIndex = Math.min(activeCmdIndex, Math.max(0, filteredCommands.length - 1));
  renderCommandList();
}

function executeSelectedCommand(): void {
  const cmd = filteredCommands[activeCmdIndex];
  if (cmd) {
    closeCommandPalette();
    cmd.run();
  }
}

let sharedListenersWired = false;
function wireSharedListeners(): void {
  if (sharedListenersWired) return;
  sharedListenersWired = true;

  // Command palette button click
  document.getElementById('adg-cmd-palette-btn')?.addEventListener('click', openCommandPalette);
  document.getElementById('adg-cmd-backdrop')?.addEventListener('click', closeCommandPalette);
  document.getElementById('adg-cmd-shortcuts-link')?.addEventListener('click', openShortcutsModal);

  // Shortcuts modal
  document.getElementById('adg-shortcuts-backdrop')?.addEventListener('click', closeShortcutsModal);
  document.getElementById('adg-shortcuts-close')?.addEventListener('click', closeShortcutsModal);

  // Save pill click
  document.getElementById('adg-hd-save-btn')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('adg:save-requested'));
  });

  // Command input filtering and arrow navigation
  const input = document.getElementById('adg-cmd-input') as HTMLInputElement | null;
  input?.addEventListener('input', (e) => {
    filterCommands((e.target as HTMLInputElement).value);
  });
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredCommands.length > 0) {
        activeCmdIndex = (activeCmdIndex + 1) % filteredCommands.length;
        renderCommandList();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredCommands.length > 0) {
        activeCmdIndex = (activeCmdIndex - 1 + filteredCommands.length) % filteredCommands.length;
        renderCommandList();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      executeSelectedCommand();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeCommandPalette();
    }
  });

  // Click on command item
  document.getElementById('adg-cmd-list')?.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd-idx]');
    if (!item) return;
    const idx = Number(item.getAttribute('data-cmd-idx'));
    if (!Number.isNaN(idx) && filteredCommands[idx]) {
      activeCmdIndex = idx;
      executeSelectedCommand();
    }
  });

  // Global keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    // Command palette: Ctrl+K or Cmd+K
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      const modal = document.getElementById('adg-cmd-palette');
      if (modal && !modal.classList.contains('hidden')) {
        closeCommandPalette();
      } else {
        openCommandPalette();
      }
      return;
    }

    // Save: Ctrl+S or Cmd+S
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      window.dispatchEvent(new CustomEvent('adg:save-requested'));
      return;
    }

    // Shortcuts dialog: '?' when not typing in an input/textarea/contenteditable
    const target = e.target as HTMLElement;
    const isEditing = target && (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.isContentEditable ||
      target.closest('[contenteditable="true"]')
    );

    if (e.key === '?' && !isEditing) {
      e.preventDefault();
      openShortcutsModal();
      return;
    }

    // Escape closes modals
    if (e.key === 'Escape') {
      const cmdModal = document.getElementById('adg-cmd-palette');
      const scModal = document.getElementById('adg-shortcuts-modal');
      if (cmdModal && !cmdModal.classList.contains('hidden')) {
        closeCommandPalette();
      }
      if (scModal && !scModal.classList.contains('hidden')) {
        closeShortcutsModal();
      }
    }
  });
}

/** Wire the header from the stored document (called once per route). */
export function initDocHeader(opts: DocHeaderInit = {}): void {
  markDocAvailable(opts.hasDoc !== false);
  if (opts.title !== undefined) setDocTitle(opts.title);
  currentState = opts.state ?? (opts.updatedAt ? "saved" : "none");
  if (opts.updatedAt) lastSavedAt = opts.updatedAt;
  paint();
  wireSharedListeners();

  // Another tab saved a newer version of the document — reflect it here.
  if (ticker) {
    clearInterval(ticker);
    ticker = null;
  }
  window.addEventListener("storage", (e) => {
    if (e.key !== ADG_DOC_STORAGE_KEY || !e.newValue) return;
    const meta = readStoredDocMeta();
    if (!meta) return;
    markDocAvailable(true);
    setDocTitle(meta.title);
    setSaveState("saved", meta.updatedAt);
  });
}
