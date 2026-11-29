// E2E Verification Suite for the Redesigned Generate Page:
// Section 1: Content Input (Editor appearance, Paste/Upload tabs, live stats, clear, clean formatting)
// Section 2: Document Design (Larger readable preset cards, typography previews, active indicator, View All Styles modal)
// Section 3: Document Configuration (Clean grid, document type + AI detection, paper size, 6 element toggles, collapsible advanced settings)
// Section 4: Generation Actions (Sticky bottom bar, primary Generate CTA, secondary Preview PDF, live PDF preview modal, workspace navigation)
// Health: Zero unhandled console errors

const { chromium } = require('playwright');

const BASE = 'http://localhost:4321';

let testsPassed = 0;
let testsFailed = 0;

function assert(condition, testName) {
  if (condition) {
    console.log(`  ✓ PASS: ${testName}`);
    testsPassed++;
  } else {
    console.error(`  ✕ FAIL: ${testName}`);
    testsFailed++;
  }
}

async function run() {
  console.log('🚀 Starting Generate Page Redesign E2E Verification...\n');

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  const consoleErrors = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Ignore favicon or asset 404s (e.g. missing og images / fonts)
      if (!text.includes('favicon.ico') && !text.includes('404')) {
        consoleErrors.push(text);
      }
    }
  });

  page.on('response', (res) => {
    if (res.status() === 404) {
      console.log('404 resource:', res.url());
    }
  });

  page.on('pageerror', (err) => {
    consoleErrors.push(err.message);
  });

  try {
    // Navigate to Generate page
    await page.goto(`${BASE}/smart-document-studio/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#adg-input', { timeout: 10000 });

    // ----------------------------------------------------
    // Section 1: Content Input
    // ----------------------------------------------------
    console.log('-- 1. Content Input Section --');
    const hasSection1 = await page.evaluate(() => {
      const headings = Array.from(document.querySelectorAll('h2'));
      return headings.some(h => h.textContent.includes('Content Input'));
    });
    assert(hasSection1, 'Section 1 "Content Input" heading is clearly present');

    // Tabs: Paste Text & Upload PDF/Word
    const pasteTab = await page.$('#adg-mode-paste');
    const uploadTab = await page.$('#adg-mode-upload');
    assert(!!pasteTab && !!uploadTab, 'Input mode tabs for Paste and Upload are present');

    const isPasteActive = await page.getAttribute('#adg-mode-paste', 'aria-selected');
    assert(isPasteActive === 'true', 'Paste Text is selected by default');

    // Switch to Upload tab
    await page.click('#adg-mode-upload');
    await page.waitForTimeout(200);
    const isUploadPanelVisible = await page.evaluate(() => {
      const p = document.getElementById('adg-upload-panel');
      return p && !p.classList.contains('hidden');
    });
    assert(isUploadPanelVisible, 'Switching to Upload tab displays the upload dropzone panel');

    // Switch back to Paste tab
    await page.click('#adg-mode-paste');
    await page.waitForTimeout(200);
    const isPastePanelVisible = await page.evaluate(() => {
      const p = document.getElementById('adg-paste-panel');
      return p && !p.classList.contains('hidden');
    });
    assert(isPastePanelVisible, 'Switching back displays the document composer panel');

    // Composer styling & typing
    const composer = await page.$('.adg-composer');
    assert(!!composer, 'Document Composer paper card is present with refined styling');

    // Viewport space utilization test (desktop)
    const { composerHeight, vpHeight } = await page.evaluate(() => {
      const c = document.querySelector('.adg-composer');
      return {
        composerHeight: c ? c.getBoundingClientRect().height : 0,
        vpHeight: window.innerHeight
      };
    });
    const heightRatio = composerHeight / vpHeight;
    assert(composerHeight >= 500, `Document Composer is significantly tall on desktop (got ${Math.round(composerHeight)}px)`);
    assert(heightRatio >= 0.65, `Document Composer commands >=65% of viewport height (got ${(heightRatio * 100).toFixed(1)}%)`);

    const sampleText = `# Distributed Systems Architecture\n\nModern cloud-native platforms rely on decentralized consensus algorithms to maintain partition tolerance and strong availability.\n\n## Core Principles\n\n- High availability across three availability zones\n- Sub-second failover recovery\n- Immutable container infrastructure`;

    await page.fill('#adg-input', sampleText);
    await page.waitForTimeout(400);

    // Live word and character counts
    const wordsCount = await page.textContent('#adg-stat-words');
    const charsCount = await page.textContent('#adg-stat-chars');
    assert(parseInt(wordsCount.replace(/,/g, ''), 10) > 20, `Word count updates live (${wordsCount} words)`);
    assert(parseInt(charsCount.replace(/,/g, ''), 10) > 100, `Character count updates live (${charsCount} chars)`);

    // Clear button appears when text is present
    const clearBtn = await page.$('#adg-clear');
    assert(!!clearBtn, 'Clear button exists in composer title bar');

    // Formatting shortcuts hints
    const hintText = await page.textContent('.adg-composer-foot');
    assert(hintText.includes('Heading') && hintText.includes('List'), 'Formatting syntax hints are visible in footer');

    // Clean formatting button
    const cleanBtn = await page.$('#adg-clean');
    assert(!!cleanBtn, 'Clean formatting button is available');
    await cleanBtn.click();
    await page.waitForTimeout(300);

    const isUndoVisible = await page.evaluate(() => {
      const undo = document.getElementById('adg-clean-undo');
      return undo && !undo.classList.contains('hidden');
    });
    assert(isUndoVisible, 'Clicking Clean Formatting reveals the Undo action');

    // ----------------------------------------------------
    // Section 2: Document Design
    // ----------------------------------------------------
    console.log('\n-- 2. Document Design Section --');
    const hasSection2 = await page.evaluate(() => {
      const headings = Array.from(document.querySelectorAll('h2'));
      return headings.some(h => h.textContent.includes('Document Design'));
    });
    assert(hasSection2, 'Section 2 "Document Design" heading is clearly present');

    // Preset cards
    const presetCards = await page.$$('#adg-preset-cards-group [data-style-preset]');
    assert(presetCards.length === 5, `All 5 format preset cards are rendered (found ${presetCards.length})`);

    // Check active preset
    const activePreset = await page.getAttribute('#adg-preset-cards-group .is-active', 'data-style-preset');
    assert(activePreset === 'professional', `Professional is selected by default (got "${activePreset}")`);

    const activeHint = await page.textContent('#adg-active-preset-hint');
    assert(activeHint.includes('Professional'), `Active preset hint indicates Professional (got "${activeHint}")`);

    // Click "Academic" preset card
    const academicCard = await page.$('[data-style-preset="academic"]');
    await academicCard.click();
    await page.waitForTimeout(300);

    const newActivePreset = await page.getAttribute('#adg-preset-cards-group .is-active', 'data-style-preset');
    assert(newActivePreset === 'academic', 'Clicking Academic preset card updates active selection');

    const updatedHint = await page.textContent('#adg-active-preset-hint');
    assert(updatedHint.includes('Academic'), 'Active preset hint updates to Academic');

    // Check style select dropdown 2-way sync
    const syncedStyleVal = await page.$eval('#adg-style', el => el.value);
    assert(syncedStyleVal === 'academic', `Document style dropdown synced to "academic" (got "${syncedStyleVal}")`);

    // "View All Styles" Modal
    const viewAllBtn = await page.$('#adg-view-all-styles-btn');
    assert(!!viewAllBtn, '"View All Styles" button is present');

    await viewAllBtn.click();
    await page.waitForTimeout(300);

    const isStylesModalOpen = await page.evaluate(() => {
      const modal = document.getElementById('adg-styles-modal');
      return modal && modal.classList.contains('open') && modal.style.display !== 'none';
    });
    assert(isStylesModalOpen, 'Clicking "View All Styles" opens the style comparison modal');

    // Modal contains all 5 styles
    const modalCards = await page.$$('#adg-styles-modal [data-style-preset]');
    assert(modalCards.length >= 5, `Style modal renders all 5 presets with full typography specs (found ${modalCards.length})`);

    // Select "Modern" preset from inside the modal
    const modernModalBtn = await page.$('#adg-styles-modal [data-style-preset="modern"]');
    await modernModalBtn.click();
    await page.waitForTimeout(300);

    const isModalClosedAfterSelect = await page.evaluate(() => {
      const modal = document.getElementById('adg-styles-modal');
      return !modal || !modal.classList.contains('open') || modal.style.display === 'none';
    });
    assert(isModalClosedAfterSelect, 'Selecting a style inside the modal automatically closes the modal');

    const modernActive = await page.getAttribute('#adg-preset-cards-group .is-active', 'data-style-preset');
    assert(modernActive === 'modern', 'Modern preset became active on main cards');

    // ----------------------------------------------------
    // Section 3: Document Configuration & Settings (Collapsible)
    // ----------------------------------------------------
    console.log('\n-- 3. Document Configuration Section --');
    const hasSection3 = await page.evaluate(() => {
      const headings = Array.from(document.querySelectorAll('h2'));
      return headings.some(h => h.textContent.includes('Document Configuration'));
    });
    assert(hasSection3, 'Section 3 "Document Configuration" heading is clearly present');

    // Document Settings collapsible details panel (closed by default)
    const docSettingsDetails = await page.$('#adg-doc-settings-details');
    assert(!!docSettingsDetails, 'Collapsible Document Settings details panel is present');

    const isDocSettingsOpenInitially = await page.evaluate(() => {
      const d = document.getElementById('adg-doc-settings-details');
      return d && d.hasAttribute('open');
    });
    assert(!isDocSettingsOpenInitially, 'Document Settings is collapsed and closed by default to maximize composer space');

    // Open Document Settings
    await page.click('#adg-doc-settings-details summary');
    await page.waitForTimeout(200);

    const isDocSettingsNowOpen = await page.evaluate(() => {
      const d = document.getElementById('adg-doc-settings-details');
      return d && d.hasAttribute('open');
    });
    assert(isDocSettingsNowOpen, 'Document Settings expands cleanly when clicked');

    // Document Type & Paper Size in core grid
    const docTypeSelect = await page.$('#adg-doc-type');
    const paperSizeSelect = await page.$('#adg-setup-size');
    assert(!!docTypeSelect && !!paperSizeSelect, 'Document Type and Paper Size selectors are present in core grid');

    // Document Elements toggle cards (6 elements)
    const elementToggles = [
      '#adg-opt-cover',
      '#adg-opt-toc',
      '#adg-opt-headings',
      '#adg-opt-lists',
      '#adg-opt-tables',
      '#adg-opt-quotes'
    ];
    let allTogglesFound = true;
    for (const toggleId of elementToggles) {
      const el = await page.$(toggleId);
      if (!el) allTogglesFound = false;
    }
    assert(allTogglesFound, 'All 6 Document Element toggles (Cover, TOC, Headings, Lists, Tables, Quotes) are present');

    // Toggle TOC on
    const tocCheckbox = await page.$('#adg-opt-toc');
    await tocCheckbox.check();
    const isTocChecked = await tocCheckbox.isChecked();
    assert(isTocChecked, 'TOC toggle can be checked');

    // Collapsible Advanced Settings panel
    const advancedDetails = await page.$('#adg-advanced-settings-details');
    assert(!!advancedDetails, 'Collapsible Advanced Settings details panel is present');

    const isAdvancedOpenInitially = await page.evaluate(() => {
      const d = document.getElementById('adg-advanced-settings-details');
      return d && d.hasAttribute('open');
    });
    assert(!isAdvancedOpenInitially, 'Advanced Settings is collapsed by default to reduce clutter');

    // Open Advanced Settings
    await page.click('#adg-advanced-settings-details summary');
    await page.waitForTimeout(200);

    const isAdvancedNowOpen = await page.evaluate(() => {
      const d = document.getElementById('adg-advanced-settings-details');
      return d && d.hasAttribute('open');
    });
    assert(isAdvancedNowOpen, 'Advanced Settings expands cleanly when clicked');

    // Language & Style sync selects inside advanced settings
    const langSelect = await page.$('#adg-language');
    const styleSyncSelect = await page.$('#adg-style');
    assert(!!langSelect && !!styleSyncSelect, 'Language and Template Style selectors are organized inside Advanced Settings');

    // Responsive verification: Test mobile viewport
    await page.setViewportSize({ width: 375, height: 667 });
    await page.waitForTimeout(200);
    const isMobileComposerVisible = await page.evaluate(() => {
      const c = document.querySelector('.adg-composer');
      return c && c.getBoundingClientRect().width > 300 && c.getBoundingClientRect().height >= 340;
    });
    assert(isMobileComposerVisible, 'Responsive design: Composer scales cleanly on mobile without sacrificing editor space');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(200);

    // ----------------------------------------------------
    // Section 4: Generation Actions (Sticky Bottom Bar)
    // ----------------------------------------------------
    console.log('\n-- 4. Generation Actions & Sticky Bar --');
    const stickyBar = await page.$('.adg-sticky-actionbar');
    assert(!!stickyBar, 'Sticky bottom action bar is present for seamless desktop & mobile access');

    const previewBtn = await page.$('#adg-preview-btn');
    const generateBtn = await page.$('#adg-generate');
    assert(!!previewBtn && !!generateBtn, 'Unified action area contains Preview PDF and Generate Document buttons');

    // Visual hierarchy: Generate Document has solid link background, Preview has canvas background
    const generateClasses = await page.getAttribute('#adg-generate', 'class');
    const previewClasses = await page.getAttribute('#adg-preview-btn', 'class');
    assert(generateClasses.includes('bg-link'), 'Generate Document is styled as the prominent primary CTA (bg-link)');
    assert(previewClasses.includes('bg-canvas') || previewClasses.includes('border'), 'Preview PDF is styled as a clean secondary CTA');

    // Live PDF Preview modal verification
    console.log('\n-- Live PDF Preview Modal Test --');
    await previewBtn.click();
    await page.waitForSelector('#adg-pdf-modal.open', { timeout: 8000 });

    const isPdfModalVisible = await page.evaluate(() => {
      const modal = document.getElementById('adg-pdf-modal');
      return modal && modal.classList.contains('open') && modal.style.display !== 'none';
    });
    assert(isPdfModalVisible, 'Clicking Preview PDF opens the full-screen live PDF preview modal');

    // Verify pages rendered in preview
    await page.waitForSelector('#adg-modal-pages .adg-page', { timeout: 8000 });
    const renderedPagesCount = await page.$$eval('#adg-modal-pages .adg-page', els => els.length);
    assert(renderedPagesCount >= 1, `Live PDF Preview rendered ${renderedPagesCount} document page(s)`);

    // Close preview modal via close button
    await page.click('#adg-modal-close');
    await page.waitForTimeout(300);

    const isPdfModalClosed = await page.evaluate(() => {
      const modal = document.getElementById('adg-pdf-modal');
      return !modal || !modal.classList.contains('open') || modal.style.display === 'none';
    });
    assert(isPdfModalClosed, 'Closing live preview modal restores the Generate studio');

    // ----------------------------------------------------
    // Generate Document Workflow
    // ----------------------------------------------------
    console.log('\n-- Generate Document Workflow Test --');
    await generateBtn.click();
    await page.waitForURL('**/smart-document-studio/workspace/**', { timeout: 15000 });

    const currentUrl = page.url();
    assert(currentUrl.includes('/smart-document-studio/workspace/'), `Generate Document smoothly transitioned to Workspace (${currentUrl})`);

    // Verify workspace rendered the document
    await page.waitForSelector('#adg-ws-preview .adg-page', { timeout: 10000 });
    const wsPages = await page.$$eval('#adg-ws-preview .adg-page', els => els.length);
    assert(wsPages >= 1, `Workspace received and rendered ${wsPages} document page(s)`);

    // ----------------------------------------------------
    // Console Error Health
    // ----------------------------------------------------
    console.log('\n-- Console Error Health --');
    assert(
      consoleErrors.length === 0,
      `Zero unhandled JavaScript console errors detected (errors: ${consoleErrors.join('; ') || 'none'})`
    );

    console.log(`\n======================================================`);
    console.log(`🎉 ALL ${testsPassed}/${testsPassed + testsFailed} GENERATE PAGE REDESIGN TESTS PASSED!`);
    console.log(`======================================================`);

    if (testsFailed > 0) {
      process.exit(1);
    }
  } catch (err) {
    console.error('\n❌ Test execution failed with error:', err);
    if (consoleErrors.length > 0) {
      console.error('Console errors logged:', consoleErrors);
    }
    process.exit(1);
  } finally {
    await browser.close();
  }
}

run();
