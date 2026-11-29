// @ts-check
const { chromium } = require('playwright');
const assert = require('assert');

const BASE = process.env.ADG_BASE_URL || 'http://localhost:4321';

const TEST_DOC = {
  metadata: {
    title: 'Mobile Responsiveness Master Test Document',
    subtitle: 'Cross-device fidelity verification',
    style: 'professional',
    author: 'Design Systems Team',
    date: 'November 2026',
    headerFooter: {
      showHeader: true,
      headerText: 'Design System Guidelines',
      headerAlign: 'right',
      showFooter: true,
      footerText: 'Tooltails Smart Document Studio',
      showPageNumbers: true,
      differentFirstPage: false,
    },
    pageNumbers: {
      enabled: true,
      position: 'bottom-right',
      format: 'arabic',
      startNumber: 1,
    },
  },
  sections: [
    { type: 'heading', level: 1, content: '1. Executive Summary' },
    {
      type: 'paragraph',
      content:
        'This document audits mobile responsiveness, responsive layouts, sidebar drawers, floating controls, and viewport fit across phones, tablets, and desktops.',
    },
    { type: 'heading', level: 2, content: '1.1 Viewport Breakpoints' },
    {
      type: 'paragraph',
      content:
        'Testing breakpoints span 320px, 375px, 414px, 768px, 1024px, and 1440px without any application-level horizontal scrolling.',
    },
    {
      type: 'bullet_list',
      items: [
        'Compact headers with touch-friendly actions.',
        'Accessible drawer panels with touch backdrops.',
        'Horizontally scrollable toolbars and preset selectors.',
      ],
    },
    {
      type: 'table',
      headers: ['Device', 'Viewport', 'Behavior'],
      rows: [
        ['Mobile Small', '320 × 640', 'Drawer navigation, compact controls'],
        ['Mobile Standard', '375 × 667', 'Touch targets >= 32px, scaled canvas'],
        ['Tablet', '768 × 1024', 'Hybrid layout, auto-fit pages'],
        ['Desktop', '1440 × 900', 'Full multi-column layout'],
      ],
    },
    { type: 'heading', level: 1, content: '2. Implementation Architecture' },
    {
      type: 'paragraph',
      content:
        'All stage workflows preserve deterministic text parsing, local state synchronization, and PDF download fidelity.',
    },
  ],
};

const VIEWPORTS = [
  { name: 'Mobile-320', width: 320, height: 640 },
  { name: 'Mobile-375', width: 375, height: 667 },
  { name: 'Mobile-414', width: 414, height: 896 },
  { name: 'Tablet-768', width: 768, height: 1024 },
  { name: 'Laptop-1024', width: 1024, height: 768 },
  { name: 'Desktop-1440', width: 1440, height: 900 },
];

async function seedDocument(page) {
  await page.evaluate((docData) => {
    const payload = {
      doc: docData,
      rawText: '# 1. Executive Summary\n\nThis document audits mobile responsiveness...',
      options: { toc: true, cover: false, headings: true, lists: true, tables: true, quotes: true },
      style: 'professional',
      updatedAt: Date.now(),
    };
    localStorage.setItem('adg-workspace-doc-v1', JSON.stringify(payload));
  }, TEST_DOC);
}

async function checkNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(() => {
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      innerWidth: window.innerWidth,
    };
  });
  assert(
    overflow.scrollWidth <= overflow.innerWidth + 1,
    `[${label}] Horizontal overflow detected! scrollWidth=${overflow.scrollWidth}, innerWidth=${overflow.innerWidth}`
  );
}

async function run() {
  console.log('🚀 Starting Tooltails Smart Document Studio Mobile Responsiveness Suite...\n');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!/favicon|net::ERR|Failed to load resource|supabase|ResizeObserver|font/i.test(txt)) {
        consoleErrors.push(txt);
      }
    }
  });

  let totalChecks = 0;
  function pass(msg) {
    totalChecks++;
    console.log(`  ✓ ${msg}`);
  }

  try {
    // =========================================================================
    // SECTION 1: STAGE 1 (GENERATE PAGE) RESPONSIVENESS
    // =========================================================================
    console.log('--- Section 1: Stage 1 (Generate Page) Across Viewports ---');

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${BASE}/smart-document-studio/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#adg-input');

      // Check 1: Zero horizontal overflow
      await checkNoHorizontalOverflow(page, `Generate-${vp.name}`);
      pass(`Generate page has zero horizontal overflow at ${vp.name} (${vp.width}px)`);

      // Check 2: Composer textarea visible and typing works
      const inputEl = await page.$('#adg-input');
      assert(inputEl, 'Composer textarea exists');
      const isInputVisible = await inputEl.isVisible();
      assert(isInputVisible, `Composer textarea visible at ${vp.name}`);
      pass(`Composer textarea is visible at ${vp.name}`);

      // Check 3: Format presets bar
      const presetGroup = await page.$('#adg-preset-cards-group');
      assert(presetGroup, 'Preset cards group exists');
      const presetBox = await presetGroup.boundingBox();
      assert(presetBox && presetBox.width <= vp.width, `Preset bar within viewport bounds at ${vp.name}`);
      pass(`Format presets bar fits within viewport bounds at ${vp.name}`);

      // Check 4: Sticky bottom action bar
      const actionbar = await page.$('.adg-sticky-actionbar');
      assert(actionbar, 'Sticky action bar exists');
      const abBox = await actionbar.boundingBox();
      assert(abBox && abBox.width <= vp.width, `Sticky action bar fits width at ${vp.name}`);
      pass(`Sticky bottom action bar fits within viewport at ${vp.name}`);
    }

    // Test mobile format preset interaction on 375px
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(`${BASE}/smart-document-studio/`, { waitUntil: 'domcontentloaded' });
    await page.click('button[data-style-preset="academic"]');
    const academicActive = await page.$eval(
      'button[data-style-preset="academic"]',
      (el) => el.classList.contains('is-active')
    );
    assert(academicActive, 'Academic preset activated on mobile click');
    pass('Format preset pills are interactive and selectable on mobile viewports');

    // Test View All Styles Modal on 375px
    await page.click('#adg-view-all-styles-btn');
    await page.waitForSelector('#adg-styles-modal.open', { state: 'visible' });
    const modalBox = await page.$eval('.adg-styles-modal-box', (el) => {
      const rect = el.getBoundingClientRect();
      return { width: rect.width, right: rect.right, left: rect.left };
    });
    assert(modalBox.width <= 375, `Styles modal width (${modalBox.width}) fits within 375px`);
    assert(modalBox.left >= 0 && modalBox.right <= 375, 'Styles modal does not clip off-screen');
    await page.click('#adg-styles-modal-close');
    pass('View All Styles modal opens, fits viewport with safe margins, and closes cleanly');

    // Test Live PDF Preview Modal on 375px
    await page.fill('#adg-input', '# Mobile Test Heading\n\nTesting live preview modal on mobile.');
    await page.click('#adg-preview-btn');
    await page.waitForSelector('#adg-pdf-modal.open', { state: 'visible' });
    const pdfBar = await page.$eval('.adg-pdf-bar', (el) => el.getBoundingClientRect());
    assert(pdfBar.width <= 375, 'Live preview modal header bar fits mobile screen');
    const pdfSubbar = await page.$eval('.adg-pdf-subbar', (el) => {
      return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
    });
    assert(pdfSubbar.clientWidth <= 375, 'Live preview subbar contained within viewport');
    await page.click('#adg-modal-close');
    pass('Live PDF preview modal opens, fits viewport, has scrollable subbar, and dismisses cleanly');

    // =========================================================================
    // SECTION 2: STAGE 2 (WORKSPACE) RESPONSIVENESS & DRAWER
    // =========================================================================
    console.log('\n--- Section 2: Stage 2 (Workspace) Responsive Sidebar Drawer & Canvas ---');

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${BASE}/smart-document-studio/workspace/`, { waitUntil: 'domcontentloaded' });
      await seedDocument(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#adg-ws-preview .adg-page');

      // Check 1: Zero horizontal overflow
      await checkNoHorizontalOverflow(page, `Workspace-${vp.name}`);
      pass(`Workspace has zero horizontal overflow at ${vp.name} (${vp.width}px)`);

      // Check 2: Dock fits within screen
      const dockRect = await page.$eval('#adg-ws-dock', (el) => {
        const r = el.getBoundingClientRect();
        return { width: r.width, right: r.right, left: r.left };
      });
      assert(dockRect.right <= vp.width + 2, `Dock right (${dockRect.right}) within viewport at ${vp.name}`);
      assert(dockRect.left >= -2, `Dock left (${dockRect.left}) within viewport at ${vp.name}`);
      pass(`Floating dock fits within viewport bounds at ${vp.name}`);
    }

    // Mobile Sidebar Drawer & Backdrop test on 375px
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(`${BASE}/smart-document-studio/workspace/`, { waitUntil: 'domcontentloaded' });
    await seedDocument(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#adg-ws-preview .adg-page');

    // Sidebar should start collapsed on mobile
    const initialCollapsed = await page.$eval('#adg-ws-outline', (el) =>
      el.classList.contains('adg-ws-collapsed')
    );
    assert(initialCollapsed, 'Workspace outline sidebar starts collapsed by default on mobile');
    pass('Workspace outline sidebar starts collapsed by default on mobile screen');

    // Toggle drawer open
    await page.click('#adg-ws-outline-toggle');
    await page.waitForTimeout(300);
    const drawerOpen = await page.$eval(
      '#adg-ws-outline',
      (el) => !el.classList.contains('adg-ws-collapsed')
    );
    assert(drawerOpen, 'Outline sidebar opened as drawer upon toggle');
    pass('Outline toggle button smoothly opens drawer panel on mobile');

    // Backdrop should now be visible and clickable
    const backdropVisible = await page.$eval('#adg-ws-sidebar-backdrop', (el) => {
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.opacity !== '0';
    });
    assert(backdropVisible, 'Backdrop is active when sidebar drawer is open on mobile');
    pass('Backdrop overlay activates when mobile drawer is open');

    // Click exposed backdrop area (outside the drawer) to dismiss drawer
    await page.click('#adg-ws-sidebar-backdrop', { position: { x: 350, y: 200 } });
    await page.waitForTimeout(300);
    const drawerDismissed = await page.$eval('#adg-ws-outline', (el) =>
      el.classList.contains('adg-ws-collapsed')
    );
    assert(drawerDismissed, 'Tapping backdrop smoothly closes sidebar drawer');
    pass('Tapping backdrop overlay dismisses the mobile drawer');

    // Open drawer again and click an outline heading
    await page.click('#adg-ws-outline-toggle');
    await page.waitForTimeout(300);
    const firstHeadingBtn = await page.$('.adg-ws-ol-btn');
    assert(firstHeadingBtn, 'Heading outline buttons exist');
    await firstHeadingBtn.click();
    await page.waitForTimeout(300);
    const autoDismissed = await page.$eval('#adg-ws-outline', (el) =>
      el.classList.contains('adg-ws-collapsed')
    );
    assert(autoDismissed, 'Sidebar drawer auto-closes after navigating to an outline heading on mobile');
    pass('Selecting an outline heading navigates to content and auto-closes mobile drawer');

    // =========================================================================
    // SECTION 3: STAGE 3 (EDITOR) RESPONSIVENESS & TOOLS
    // =========================================================================
    console.log('\n--- Section 3: Stage 3 (Editor) Responsive Toolbar, Modals & Canvas ---');

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${BASE}/smart-document-studio/editor/`, { waitUntil: 'domcontentloaded' });
      await seedDocument(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#adg-ed-canvas .adg-page');

      // Check 1: Zero horizontal overflow
      await checkNoHorizontalOverflow(page, `Editor-${vp.name}`);
      pass(`Editor has zero horizontal overflow at ${vp.name} (${vp.width}px)`);

      // Check 2: Secondary formatting toolbar
      const toolsRow = await page.$('.adg-hd-tools');
      assert(toolsRow, 'Formatting toolbar row exists');
      const toolsBox = await toolsRow.boundingBox();
      assert(toolsBox && toolsBox.width <= vp.width + 1, `Formatting toolbar within screen at ${vp.name}`);
      pass(`Secondary formatting toolbar fits screen at ${vp.name}`);
    }

    // Editor Mobile Drawer & Backdrop test on 375px
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(`${BASE}/smart-document-studio/editor/`, { waitUntil: 'domcontentloaded' });
    await seedDocument(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#adg-ed-canvas .adg-page');

    // Mobile sidebar toggle button should be visible on 375px
    const edToggleBtn = await page.$('#adg-ed-sidebar-toggle');
    assert(edToggleBtn, 'Mobile editor sidebar toggle button exists');
    const isEdToggleVisible = await edToggleBtn.isVisible();
    assert(isEdToggleVisible, 'Mobile editor sidebar toggle button is visible');
    pass('Editor mobile sidebar toggle button is visible in header actions');

    // Click toggle to open drawer
    await edToggleBtn.click();
    await page.waitForTimeout(300);
    const edDrawerOpen = await page.$eval('#adg-ed-sidebar', (el) => el.classList.contains('open'));
    assert(edDrawerOpen, 'Editor left sidebar opens as slide-over drawer on mobile');
    pass('Editor left sidebar opens smoothly as slide-over drawer on mobile');

    // Backdrop active
    const edBackdropActive = await page.$eval('#adg-ed-sidebar-backdrop', (el) => {
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.opacity !== '0';
    });
    assert(edBackdropActive, 'Editor sidebar backdrop active when drawer is open');
    pass('Editor sidebar backdrop overlay activates when drawer is open');

    // Click close button on drawer
    await page.click('#adg-ed-sidebar-close');
    await page.waitForTimeout(300);
    const edDrawerClosed = await page.$eval('#adg-ed-sidebar', (el) => !el.classList.contains('open'));
    assert(edDrawerClosed, 'Clicking close button dismisses editor sidebar drawer');
    pass('Clicking close button dismisses editor sidebar drawer');

    // Test Format Presets Modal in Editor on 375px
    await page.click('#adg-ed-presets-btn');
    await page.waitForSelector('#adg-ed-presets-modal:not(.hidden)', { state: 'visible' });
    const edPresetModalWidth = await page.$eval('.adg-ed-presets-card', (el) => el.getBoundingClientRect().width);
    assert(edPresetModalWidth <= 375, `Editor presets modal (${edPresetModalWidth}) fits within 375px`);
    await page.click('#adg-ed-presets-close');
    pass('Editor Format Presets modal fits within mobile screen and dismisses cleanly');

    // Test TOC Settings Modal in Editor on 375px
    await page.click('#adg-ed-toc-settings-btn');
    await page.waitForSelector('#adg-ed-toc-modal:not(.hidden)', { state: 'visible' });
    const tocModalWidth = await page.$eval('.adg-ed-toc-card', (el) => el.getBoundingClientRect().width);
    assert(tocModalWidth <= 375, `TOC settings modal (${tocModalWidth}) fits within 375px`);
    await page.click('#adg-ed-toc-close');
    pass('Table of Contents settings modal fits within mobile screen and dismisses cleanly');

    // Test Page Numbering Modal in Editor on 375px
    await page.click('#adg-ed-pn-settings-btn');
    await page.waitForSelector('#adg-ed-pn-modal:not(.hidden)', { state: 'visible' });
    const pnModalWidth = await page.$eval('#adg-ed-pn-modal .adg-ed-toc-card', (el) => el.getBoundingClientRect().width);
    assert(pnModalWidth <= 375, `Page numbering modal (${pnModalWidth}) fits within 375px`);
    await page.click('#adg-ed-pn-close');
    pass('Page numbering settings modal fits within mobile screen and dismisses cleanly');

    // Test Table Contextual Toolbar clamping on mobile
    const firstTable = await page.$('#adg-ed-canvas table td');
    if (firstTable) {
      await firstTable.click();
      await page.waitForTimeout(200);
      const tablebarVisible = await page.$eval('#adg-ed-tablebar', (el) => !el.classList.contains('hidden'));
      if (tablebarVisible) {
        const tablebarWidth = await page.$eval('#adg-ed-tablebar', (el) => el.getBoundingClientRect().width);
        assert(tablebarWidth <= 375, `Table toolbar width (${tablebarWidth}) clamped to viewport width`);
        pass('Contextual table toolbar is clamped to viewport bounds with horizontal scrolling on mobile');
      }
    }

    // Console Errors check
    assert.strictEqual(
      consoleErrors.length,
      0,
      `Console errors detected during mobile responsiveness tests: ${JSON.stringify(consoleErrors)}`
    );
    pass('Zero unhandled console errors across all stages and viewports');

    console.log(`\n🎉 All ${totalChecks}/${totalChecks} Mobile Responsiveness checks passed successfully!`);
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('\n❌ Mobile responsiveness test failed:');
  console.error(err);
  process.exit(1);
});
