// E2E Playwright test suite for Smart Document Studio: Advanced Editable Smart Table of Contents
const { chromium } = require('playwright');

const BASE = process.env.ADG_BASE_URL || 'http://localhost:4321';

const TEST_DOC = {
  metadata: {
    title: 'Enterprise Architecture Framework',
    subtitle: 'High Availability & Resilient Microservices',
    style: 'academic',
    author: 'Principal Systems Architect',
    date: 'November 2026',
    headerFooter: {
      showHeader: true,
      headerText: 'Architecture Framework',
      headerAlign: 'right',
      showFooter: true,
      footerText: 'Confidential & Proprietary',
      showPageNumbers: true,
      differentFirstPage: false,
    },
    pageNumbers: {
      enabled: true,
      position: 'bottom-right',
      format: 'arabic',
      startNumber: 1,
    },
    tocOptions: {
      enabled: true,
      style: 'academic',
      maxLevel: 3,
      leaderStyle: 'dots',
      density: 'normal',
      showNumbers: true,
      showPageNumbers: true,
      title: 'Table of Contents',
    },
  },
  sections: [
    { type: 'heading', level: 1, content: '1. Production Topology' },
    {
      type: 'paragraph',
      content:
        'This specification details service partitioning, multi-region routing models, and operational runbooks for cloud infrastructure.',
    },
    { type: 'heading', level: 2, content: '1.1 Edge Network Gateways' },
    {
      type: 'paragraph',
      content:
        'Global anycast traffic distribution ensures sub-10ms latency for edge compute clusters and perimeter TLS termination.',
    },
    { type: 'heading', level: 3, content: '1.1.1 BGP Anycast Routing' },
    {
      type: 'paragraph',
      content:
        'Tier-1 transit providers peer across internet exchange points with redundant hardware failover routing.',
    },
    { type: 'heading', level: 2, content: '1.2 Database Partitioning' },
    {
      type: 'paragraph',
      content:
        'Distributed ledger partitions enforce strict causal consistency across multi-availability-zone consensus rings.',
    },
    { type: 'heading', level: 1, content: '2. Security Governance' },
    {
      type: 'paragraph',
      content:
        'Zero-trust cryptographic identities govern microservice-to-microservice mutual TLS mesh communications.',
    },
  ],
};

const TEST_PAYLOAD = {
  doc: TEST_DOC,
  rawText: 'Enterprise Architecture Framework',
  docType: 'report',
  style: 'academic',
  options: {
    cover: false,
    toc: true,
    tocOptions: {
      enabled: true,
      style: 'academic',
      maxLevel: 3,
      leaderStyle: 'dots',
      density: 'normal',
      showNumbers: true,
      showPageNumbers: true,
      title: 'Table of Contents',
    },
  },
  pageSetup: {
    paper: 'a4',
    orientation: 'portrait',
    margins: 'normal',
    marginsMm: { top: 20, right: 20, bottom: 20, left: 20 },
    preset: 'academic',
  },
  updatedAt: Date.now(),
};

async function run() {
  console.log('🚀 Starting Advanced Editable Smart TOC Test Suite...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!/favicon|net::ERR|Failed to load resource|supabase|ResizeObserver/i.test(txt)) {
        consoleErrors.push(txt);
      }
    }
  });

  page.on('pageerror', (err) => {
    consoleErrors.push(err.message || String(err));
  });

  let passCount = 0;
  let totalCount = 0;

  function assert(condition, label) {
    totalCount++;
    if (condition) {
      passCount++;
      console.log(`  ✓ [${passCount}/${totalCount}] ${label}`);
    } else {
      console.error(`  ✗ [FAIL] ${label}`);
      throw new Error(`Assertion failed: ${label}`);
    }
  }

  try {
    // 1. Seed document into localStorage and navigate to Editor
    await page.goto(`${BASE}/smart-document-studio/editor/`);
    await page.evaluate((payload) => {
      localStorage.setItem('adg-workspace-doc-v1', JSON.stringify(payload));
    }, TEST_PAYLOAD);

    await page.reload();
    await page.waitForSelector('#adg-ed-canvas .adg-page', { timeout: 15000 });

    // Verify initial TOC rendering
    const tocItems = await page.$$('#adg-ed-canvas .adg-toc-item');
    assert(tocItems.length >= 5, `Initial TOC renders all 5 headings (found ${tocItems.length})`);

    const tocTitle = await page.$eval('#adg-ed-canvas .adg-toc-title-item', (el) => el.textContent.trim());
    assert(tocTitle === 'Table of Contents', `Initial TOC title is "Table of Contents" (got "${tocTitle}")`);

    // Verify page numbers exist and are greater than 0
    const pageNums = await page.$$eval('#adg-ed-canvas .adg-toc-item .adg-toc-pg', (els) =>
      els.map((el) => Number(el.textContent.trim()))
    );
    assert(
      pageNums.length >= 5 && pageNums.every((p) => Number.isFinite(p) && p >= 1),
      `All TOC entries have valid calculated page numbers (${pageNums.join(', ')})`
    );

    // Verify entry attributes
    const firstItemAttrs = await page.$eval('#adg-ed-canvas .adg-toc-item', (el) => ({
      entryId: el.getAttribute('data-toc-entry-id'),
      targetPage: el.getAttribute('data-toc-target'),
      headIdx: el.getAttribute('data-toc-head'),
      label: el.querySelector('.adg-toc-label')?.textContent.trim(),
    }));
    assert(
      !!firstItemAttrs.entryId && firstItemAttrs.entryId.startsWith('toc-'),
      `TOC item carries stable entry ID (${firstItemAttrs.entryId})`
    );
    assert(
      firstItemAttrs.label.includes('Production Topology'),
      `First TOC label matches "Production Topology"`
    );

    // 2. Inline Canvas TOC Editing (Override without mutating source heading)
    console.log('\n--- Test 2: Inline Canvas TOC Title Override ---');
    const firstTocLabel = await page.waitForSelector('#adg-ed-canvas .adg-toc-item .adg-toc-label');
    await page.evaluate((el) => {
      el.focus();
      el.innerText = 'Global Cloud Topology & Edge Mesh';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('blur', { bubbles: true }));
    }, firstTocLabel);
    await page.waitForTimeout(800);

    // Verify TOC item has override class and badge
    const overrideState = await page.$eval('#adg-ed-canvas .adg-toc-item', (el) => ({
      hasOverrideClass: el.classList.contains('adg-toc-has-override'),
      badgeText: el.querySelector('.adg-toc-badge-override')?.textContent.trim(),
      hasResetBtn: !!el.querySelector('.adg-toc-item-reset-btn'),
      displayedText: el.querySelector('.adg-toc-label')?.textContent.trim(),
    }));

    assert(
      overrideState.displayedText === 'Global Cloud Topology & Edge Mesh',
      `TOC label updated to overridden title "${overrideState.displayedText}"`
    );
    assert(
      overrideState.hasOverrideClass && overrideState.badgeText === 'Edited',
      `TOC item shows "Edited" override badge`
    );
    assert(overrideState.hasResetBtn, `TOC item displays inline reset button (↺)`);

    // CRITICAL: Verify source heading in document body was NOT mutated!
    const sourceHeadingText = await page.$eval('#adg-ed-canvas #adg-head-0', (el) => el.textContent.trim());
    assert(
      sourceHeadingText.includes('Production Topology') &&
        !sourceHeadingText.includes('Global Cloud Topology & Edge Mesh'),
      `Source heading #adg-head-0 remains untouched in body: "${sourceHeadingText}"`
    );

    // 3. Document Body Heading Edit Synchronizes to TOC for Non-Overridden Entry
    console.log('\n--- Test 3: Body Heading Edit Synchronizes Non-Overridden TOC Entry ---');
    const h2BodyHeading = await page.waitForSelector('#adg-ed-canvas #adg-head-3'); // 1.2 Database Partitioning
    await page.evaluate((el) => {
      el.focus();
      el.innerText = '1.2 High-Throughput Sharded Datastore';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('blur', { bubbles: true }));
    }, h2BodyHeading);
    await page.waitForTimeout(800);

    // Verify TOC synchronized this heading automatically
    const tocLabels = await page.$$eval('#adg-ed-canvas .adg-toc-item .adg-toc-label', (els) =>
      els.map((e) => e.textContent.trim())
    );
    assert(
      tocLabels.some((l) => l.includes('High-Throughput Sharded Datastore')),
      `Non-overridden heading synchronized to TOC: found "High-Throughput Sharded Datastore"`
    );

    // And verify the overridden entry (item 0) was NOT lost or overwritten!
    const firstTocLabelAfter = await page.$eval('#adg-ed-canvas .adg-toc-item .adg-toc-label', (el) =>
      el.textContent.trim()
    );
    assert(
      firstTocLabelAfter === 'Global Cloud Topology & Edge Mesh',
      `Overridden TOC entry preserved after body heading edit ("${firstTocLabelAfter}")`
    );

    // 4. Reset Button Reverts to Original Heading
    console.log('\n--- Test 4: Reset Button Clears Override ---');
    const resetBtn = await page.waitForSelector('#adg-ed-canvas .adg-toc-item-reset-btn');
    await resetBtn.click();
    await page.waitForTimeout(600);

    const revertedState = await page.$eval('#adg-ed-canvas .adg-toc-item', (el) => ({
      hasOverrideClass: el.classList.contains('adg-toc-has-override'),
      badgeExists: !!el.querySelector('.adg-toc-badge-override'),
      resetBtnExists: !!el.querySelector('.adg-toc-item-reset-btn'),
      displayedText: el.querySelector('.adg-toc-label')?.textContent.trim(),
    }));

    assert(
      revertedState.displayedText.includes('Production Topology'),
      `Reset button restored original heading title: "${revertedState.displayedText}"`
    );
    assert(
      !revertedState.hasOverrideClass && !revertedState.badgeExists && !revertedState.resetBtnExists,
      `Override badge and reset button cleanly removed after reset`
    );

    // 5. TOC Modal - Styles & Typesetting Tab
    console.log('\n--- Test 5: TOC Modal Styles & Typesetting Tab ---');
    const tocSettingsBtn = await page.waitForSelector('#adg-ed-toc-settings-btn');
    await tocSettingsBtn.click();

    const modal = await page.waitForSelector('#adg-ed-toc-modal:not(.hidden)');
    assert(!!modal, `TOC settings modal opened successfully`);

    // Verify Tab 1 is active
    const tab1Active = await page.$eval('#adg-toc-tab-styles', (el) =>
      el.classList.contains('is-active')
    );
    assert(tab1Active, `Styles & Typesetting tab is active by default`);

    // Switch Preset to "Minimal"
    const minimalPresetBtn = await page.waitForSelector('[data-ed-toc-preset="minimal"]');
    await minimalPresetBtn.click();
    const isMinimalActive = await page.$eval('[data-ed-toc-preset="minimal"]', (el) =>
      el.classList.contains('is-active')
    );
    assert(isMinimalActive, `Minimal preset selected`);

    // Switch Hierarchy Level to H1 & H2 (maxLevel 2)
    const maxLevel2Btn = await page.waitForSelector('[data-toc-max-level="2"]');
    await maxLevel2Btn.click();

    // Switch Leader Style to "dashes"
    const dashesLeaderBtn = await page.waitForSelector('[data-toc-leader="dashes"]');
    await dashesLeaderBtn.click();

    // Switch Density to "compact"
    const compactDensityBtn = await page.waitForSelector('[data-toc-density="compact"]');
    await compactDensityBtn.click();

    // Verify Live Preview Box in Modal
    const previewHtml = await page.$eval('#adg-toc-modal-preview-box', (el) => el.innerHTML);
    assert(
      previewHtml.includes('adg-toc-preset-minimal') &&
        previewHtml.includes('adg-toc-leader-dashes') &&
        previewHtml.includes('adg-toc-density-compact'),
      `Modal live preview reflects Minimal preset, dashes leader, and compact density`
    );

    // 6. TOC Modal - Entries & Hierarchy Tab
    console.log('\n--- Test 6: TOC Modal Entries & Hierarchy Tab ---');
    const tab2Btn = await page.waitForSelector('#adg-toc-tab-entries');
    await tab2Btn.click();

    const isTab2Active = await page.$eval('#adg-toc-tab-entries', (el) =>
      el.classList.contains('is-active')
    );
    const isPanel2Visible = await page.$eval(
      '#adg-toc-panel-entries',
      (el) => !el.classList.contains('hidden')
    );
    assert(isTab2Active && isPanel2Visible, `Switched to Entries & Hierarchy tab`);

    // Verify entry rows rendered in list
    const entryRows = await page.$$('#adg-toc-entries-list .adg-toc-entry-row');
    assert(entryRows.length >= 5, `Entries list renders all entry rows (found ${entryRows.length})`);

    // Add Manual Entry
    const addManualBtn = await page.waitForSelector('#adg-toc-add-manual-btn');
    await addManualBtn.click();
    await page.waitForTimeout(200);

    const entryRowsAfterAdd = await page.$$('#adg-toc-entries-list .adg-toc-entry-row');
    assert(
      entryRowsAfterAdd.length === entryRows.length + 1,
      `Manual entry added to entries list (${entryRowsAfterAdd.length} rows)`
    );

    // Customize the new manual entry
    const lastRowIdx = entryRowsAfterAdd.length - 1;
    const lastRowTitleInput = await page.waitForSelector(
      `[data-entry-title="${lastRowIdx}"]`
    );
    await lastRowTitleInput.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Appendix A: Regulatory Compliance');

    const lastRowPgInput = await page.waitForSelector(`[data-entry-pg="${lastRowIdx}"]`);
    await lastRowPgInput.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('12');
    await page.waitForTimeout(200);

    // Reorder entry: move first entry down
    const firstDownBtn = await page.waitForSelector('[data-entry-down="0"]');
    await firstDownBtn.click();
    await page.waitForTimeout(200);

    // Apply to Document
    const applyBtn = await page.waitForSelector('#adg-ed-toc-apply');
    await applyBtn.click();
    await page.waitForTimeout(600);

    const isModalHidden = await page.$eval('#adg-ed-toc-modal', (el) =>
      el.classList.contains('hidden')
    );
    assert(isModalHidden, `Modal closed after clicking Apply`);

    // Verify canvas updated with Minimal preset, dashes leader, and compact density
    const canvasTocClass = await page.$eval('#adg-ed-canvas .adg-toc-item', (el) => el.className);
    assert(
      canvasTocClass.includes('adg-toc-preset-minimal') &&
        canvasTocClass.includes('adg-toc-leader-dashes') &&
        canvasTocClass.includes('adg-toc-density-compact'),
      `Canvas TOC items carry minimal preset, dashes leader, and compact density classes`
    );

    // Verify manual entry is visible in canvas
    const manualEntryOnCanvas = await page.$$eval(
      '#adg-ed-canvas .adg-toc-item.adg-toc-manual .adg-toc-label',
      (els) => els.map((e) => e.textContent.trim())
    );
    assert(
      manualEntryOnCanvas.includes('Appendix A: Regulatory Compliance'),
      `Manual entry "Appendix A: Regulatory Compliance" rendered on canvas with .adg-toc-manual`
    );

    // Verify maxLevel: H3 heading (1.1.1 BGP Anycast Routing) should now be excluded because maxLevel is 2
    const h3OnCanvas = await page.$$eval('#adg-ed-canvas .adg-toc-item .adg-toc-label', (els) =>
      els.some((e) => e.textContent.includes('BGP Anycast Routing'))
    );
    assert(!h3OnCanvas, `H3 entry properly excluded because maxLevel was set to 2`);

    // 7. Inspector Table of Contents Card
    console.log('\n--- Test 7: Inspector Table of Contents Card ---');
    const inspectorTab = await page.waitForSelector('#adg-ed-tab-inspector');
    await inspectorTab.click();
    await page.waitForTimeout(300);

    const inspCardText = await page.$eval('#adg-ed-inspector', (el) => el.textContent);
    assert(inspCardText.includes('Table of Contents'), `Inspector shows Table of Contents card`);
    assert(inspCardText.includes('Minimal'), `Inspector shows Minimal style preset`);
    assert(inspCardText.includes('Compact'), `Inspector shows Compact spacing & density`);
    assert(inspCardText.includes('manual'), `Inspector entries indicate manual entry`);
    assert(inspCardText.includes('Synchronized'), `Inspector indicates Synchronized status`);

    // 8. Interactive Navigation & Highlighting
    console.log('\n--- Test 8: Interactive TOC Navigation & Highlighting ---');
    // Click on the dots / leader line of second TOC item to jump
    const tocItemForJump = await page.waitForSelector('#adg-ed-canvas .adg-toc-item:not(.adg-toc-manual)');
    const dotsEl = await tocItemForJump.waitForSelector('.adg-toc-dots');
    await dotsEl.click();
    await page.waitForTimeout(400);

    const hasHighlight = await page.evaluate(() => {
      const highlighted = document.querySelector('.adg-toc-highlight');
      return !!highlighted;
    });
    assert(hasHighlight, `Clicking TOC item smoothly navigates and applies .adg-toc-highlight to target heading`);

    // 9. Undo / Redo Support
    console.log('\n--- Test 9: Undo & Redo Integration ---');
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(600);

    // Verify previous state was restored
    const afterUndoCount = await page.$$eval('#adg-ed-canvas .adg-toc-item.adg-toc-manual', (els) => els.length);
    assert(afterUndoCount === 0, `Undo (Ctrl+Z) reverted manual entry addition`);

    await page.keyboard.press('Control+y');
    await page.waitForTimeout(600);

    const afterRedoCount = await page.$$eval('#adg-ed-canvas .adg-toc-item.adg-toc-manual', (els) => els.length);
    assert(afterRedoCount >= 1, `Redo (Ctrl+Y) restored manual entry addition`);

    // 10. Persistence across Page Reload
    console.log('\n--- Test 10: LocalStorage Persistence ---');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('#adg-ed-canvas .adg-page', { timeout: 10000 });

    const persistedManual = await page.$$eval(
      '#adg-ed-canvas .adg-toc-item.adg-toc-manual .adg-toc-label',
      (els) => els.map((e) => e.textContent.trim())
    );
    assert(
      persistedManual.includes('Appendix A: Regulatory Compliance'),
      `Manual entry and customizations persisted cleanly across page reload`
    );

    // 11. PDF Export Cleanliness
    console.log('\n--- Test 11: PDF Preview Cleanliness ---');
    await page.click('#adg-ed-preview');
    await page.waitForSelector('#adg-ed-pdf.open', { state: 'visible', timeout: 8000 });

    const pdfBadgesVisible = await page.evaluate(() => {
      const modal = document.querySelector('#adg-ed-pdf');
      const resetBtns = modal?.querySelectorAll('.adg-toc-item-reset-btn');
      return (resetBtns?.length || 0) === 0;
    });
    assert(pdfBadgesVisible, `Editor reset buttons are cleanly absent in PDF preview rendering`);

    await page.click('#adg-ed-pdf-back');
    await page.waitForTimeout(300);

    // 12. Workspace Navigation Check
    console.log('\n--- Test 12: Workspace Navigation & Highlighting ---');
    await page.goto(`${BASE}/smart-document-studio/workspace/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#adg-ws-preview .adg-page', { timeout: 10000 });

    const wsTocItems = await page.$$('#adg-ws-preview .adg-toc-item');
    assert(wsTocItems.length >= 4, `Workspace renders TOC with ${wsTocItems.length} items`);

    const wsFirstTocLink = await page.waitForSelector('#adg-ws-preview .adg-toc-item');
    const wsDots = (await wsFirstTocLink.$('.adg-toc-dots')) || wsFirstTocLink;
    await wsDots.click();
    await page.waitForTimeout(400);

    const wsHasHighlight = await page.evaluate(() => {
      return !!document.querySelector('.adg-toc-highlight');
    });
    assert(wsHasHighlight, `Workspace TOC link click navigates and applies .adg-toc-highlight`);

    // 13. Zero Unhandled Console Errors
    console.log('\n--- Test 13: Console Error Health ---');
    assert(
      consoleErrors.length === 0,
      `Zero unhandled JavaScript console errors detected (errors: ${consoleErrors.join('; ') || 'none'})`
    );

    console.log(`\n🎉 ALL ${passCount}/${totalCount} TOC ADVANCED E2E TESTS PASSED SUCCESSFULLY!`);
  } catch (err) {
    console.error('\n❌ Test execution failed:', err);
    if (consoleErrors.length > 0) {
      console.error('Console errors encountered:', consoleErrors);
    }
    process.exit(1);
  } finally {
    await browser.close();
  }
}

run();
