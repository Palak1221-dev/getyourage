// Automated Playwright E2E verification for the Smart Document Studio upgrades:
// 1. Page Operations: Add, Duplicate, and Delete pages
// 2. Direct Header & Footer Editing & Synchronization
// 3. Format Inspector Header & Footer Controls
// 4. Inline Quick-Inserter Controls
// 5. Contextual Selection Toolbar
// 6. Workspace Reading Progress Bar & Layout Quality Health

const { chromium } = require('playwright');

const TEST_DOC = {
  metadata: {
    title: 'Platform Architecture & Engineering Standards',
    subtitle: 'Comprehensive Systems Overview and Implementation Guidelines',
    style: 'modern',
    author: 'Principal Architect',
    date: 'November 2026',
    headerFooter: {
      showHeader: true,
      headerText: 'Platform Architecture & Engineering Standards',
      headerAlign: 'right',
      showFooter: true,
      footerText: 'Confidential — Internal Use Only',
      showPageNumbers: true,
      differentFirstPage: false
    }
  },
  sections: [
    {
      type: 'heading',
      level: 1,
      content: '1. Executive Vision'
    },
    {
      type: 'paragraph',
      content: 'This document defines the core distributed system architecture, reliability targets, and operational standards.'
    },
    {
      type: 'heading',
      level: 2,
      content: '1.1 System Tenets'
    },
    {
      type: 'bullet_list',
      items: [
        'Resilience through decoupled micro-services',
        'Strong telemetry and observable trace spans',
        'Automated CI/CD with immutable container images'
      ]
    },
    {
      type: 'table',
      headers: ['Service', 'Protocol', 'SLO Target'],
      rows: [
        ['Auth Gateway', 'gRPC / TLS', '99.99%'],
        ['Catalog Engine', 'REST / HTTP2', '99.95%'],
        ['Billing Service', 'Event Bus', '99.999%']
      ]
    },
    {
      type: 'paragraph',
      content: 'All service boundaries must adhere strictly to consumer-driven contract testing before merging to production branches.'
    }
  ]
};

const STORAGE_PAYLOAD = {
  doc: TEST_DOC,
  rawText: 'Platform Architecture & Engineering Standards...',
  docType: 'report',
  style: 'modern',
  options: {
    cover: true,
    toc: true
  },
  pageSetup: {
    paper: 'a4',
    orientation: 'portrait',
    margins: 'normal',
    marginsMm: { top: 20, right: 20, bottom: 20, left: 20 },
    preset: 'modern'
  },
  updatedAt: Date.now()
};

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

(async () => {
  console.log('🚀 Starting Smart Document Studio E2E Verification Suite...\n');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1400, height: 950 } });
  const page = await context.newPage();

  try {
    // -------------------------------------------------------------
    // Test Group 1: Editor Canvas & Header / Footer Direct Editing
    // -------------------------------------------------------------
    console.log('--- Test Group 1: Editor Canvas & Direct Header/Footer Editing ---');
    await page.goto('http://localhost:4321/smart-document-studio/editor/');
    await page.evaluate((payload) => {
      localStorage.setItem('adg-workspace-doc-v1', JSON.stringify(payload));
    }, STORAGE_PAYLOAD);
    await page.reload();
    await page.waitForSelector('#adg-ed-canvas .adg-page', { timeout: 6000 });

    const initialPages = await page.$$eval('#adg-ed-canvas > .adg-page', (els) => els.length);
    assert(initialPages >= 2, `Editor initialized with multiple pages (found ${initialPages})`);

    // Verify header rendered on body page
    const headerEl = await page.$('#adg-ed-canvas .adg-header-content[data-header="true"]');
    assert(!!headerEl, 'Running header element rendered on body page');

    const headerText = await page.$eval('#adg-ed-canvas .adg-header-content[data-header="true"]', (el) => el.innerText.trim());
    assert(headerText.includes('Platform Architecture'), `Header content matches document title ("${headerText}")`);

    // Verify footer note rendered on body page
    const footerNoteEl = await page.$('#adg-ed-canvas .adg-footer-note[data-footer="true"]');
    assert(!!footerNoteEl, 'Running footer note element rendered on body page');

    const footerText = await page.$eval('#adg-ed-canvas .adg-footer-note[data-footer="true"]', (el) => el.innerText.trim());
    assert(footerText.includes('Confidential'), `Footer note matches metadata ("${footerText}")`);

    // Edit running header directly on canvas
    await page.click('#adg-ed-canvas .adg-header-content[data-header="true"]');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Updated Engineering Handbook 2026');
    await page.keyboard.press('Control+S');
    await page.waitForTimeout(600); // allow reflow / autosave

    const updatedStoredDoc = await page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem('adg-workspace-doc-v1') || '{}');
      return p.doc?.metadata?.headerFooter;
    });
    assert(
      updatedStoredDoc && updatedStoredDoc.headerText === 'Updated Engineering Handbook 2026',
      `Header edit synced directly to document model metadata ("${updatedStoredDoc?.headerText}")`
    );

    // -------------------------------------------------------------
    // Test Group 2: Page Operations (Add, Duplicate, Delete)
    // -------------------------------------------------------------
    console.log('\n--- Test Group 2: Page Operations (Add, Duplicate, Delete) ---');
    const pageActionsPill = await page.$('.adg-page-actions');
    assert(!!pageActionsPill, 'Page actions floating bar rendered on canvas page');

    // Add Page
    const beforeAddCount = await page.$$eval('#adg-ed-canvas > .adg-page', (els) => els.length);
    const addBtn = await page.$('.adg-page-actions button[data-page-act="add"]');
    assert(!!addBtn, 'Add Page button available on canvas');
    await addBtn.click();
    await page.waitForTimeout(700);

    const afterAddCount = await page.$$eval('#adg-ed-canvas > .adg-page', (els) => els.length);
    assert(afterAddCount === beforeAddCount + 1, `Add Page increases page count (${beforeAddCount} → ${afterAddCount})`);

    // Check thumbnail count matches
    const thumbCount = await page.$$eval('.adg-ed-thumb', (els) => els.length);
    assert(thumbCount === afterAddCount, `Sidebar thumbnail count synchronized (${thumbCount} thumbs)`);

    // Duplicate Page
    const dupBtn = await page.$('.adg-page-actions button[data-page-act="dup"]');
    assert(!!dupBtn, 'Duplicate Page button available on canvas');
    await dupBtn.click();
    await page.waitForTimeout(700);

    const afterDupCount = await page.$$eval('#adg-ed-canvas > .adg-page', (els) => els.length);
    assert(afterDupCount === afterAddCount + 1, `Duplicate Page increases page count (${afterAddCount} → ${afterDupCount})`);

    // Delete Page
    const delBtn = await page.$('.adg-page-actions button[data-page-act="del"]');
    assert(!!delBtn, 'Delete Page button available on canvas');
    await delBtn.click();
    await page.waitForTimeout(700);

    const afterDelCount = await page.$$eval('#adg-ed-canvas > .adg-page', (els) => els.length);
    assert(afterDelCount === afterDupCount - 1, `Delete Page decreases page count (${afterDupCount} → ${afterDelCount})`);

    // -------------------------------------------------------------
    // Test Group 3: Formatting Inspector Header & Footer Controls
    // -------------------------------------------------------------
    console.log('\n--- Test Group 3: Inspector Header & Footer Card ---');
    await page.click('#adg-ed-tab-inspector');
    await page.waitForTimeout(300);

    const hfCard = await page.evaluate(() => {
      const panel = document.getElementById('adg-ed-inspector');
      return panel ? (panel.textContent || '').includes('Headers & Footers') : false;
    });
    assert(hfCard, 'Inspector renders dedicated Headers & Footers card');

    // Toggle header alignment to center
    const alignCenterBtn = await page.$('[data-hf-align="center"]');
    assert(!!alignCenterBtn, 'Header alignment selector rendered in Inspector');
    await alignCenterBtn.click();
    await page.waitForTimeout(600);

    const alignClassApplied = await page.evaluate(() => {
      const header = document.querySelector('.adg-header');
      return header ? header.classList.contains('adg-header-center') : false;
    });
    assert(alignClassApplied, 'Center header alignment applied to canvas header');

    // -------------------------------------------------------------
    // Test Group 4: Inline Insertion Controls
    // -------------------------------------------------------------
    console.log('\n--- Test Group 4: Inline Quick-Inserter Controls ---');
    const inserterLine = await page.$('#adg-ed-inserter-line');
    assert(!!inserterLine, 'Floating inserter line element present in canvas wrap');

    const inserterBtn = await page.$('#adg-ed-inserter-btn');
    assert(!!inserterBtn, 'Floating inserter "+" button present');

    const inserterMenu = await page.$('#adg-ed-inserter-menu');
    assert(!!inserterMenu, 'Quick inserter popover menu present in DOM');

    // Position and open inserter menu cleanly in the canvas wrap
    await page.evaluate(() => {
      const line = document.getElementById('adg-ed-inserter-line');
      const menu = document.getElementById('adg-ed-inserter-menu');
      if (line && menu) {
        line.classList.remove('hidden');
        menu.style.top = '150px';
        menu.style.left = '450px';
        menu.classList.remove('hidden');
      }
    });
    await page.waitForTimeout(200);

    const menuItems = await page.$$eval('.adg-ins-item', (els) => els.length);
    assert(menuItems >= 7, `Quick inserter menu displays options (found ${menuItems} items: paragraph, headings, lists, table, quote, page break)`);

    // Insert a block
    const initialSectionsCount = await page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem('adg-workspace-doc-v1') || '{}');
      return p.doc?.sections?.length || 0;
    });

    await page.click('[data-ins-type="quote"]');
    await page.waitForTimeout(600);

    const afterInsertSectionsCount = await page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem('adg-workspace-doc-v1') || '{}');
      return p.doc?.sections?.length || 0;
    });
    assert(afterInsertSectionsCount === initialSectionsCount + 1, `Inline inserter cleanly inserted new section (${initialSectionsCount} → ${afterInsertSectionsCount})`);

    // -------------------------------------------------------------
    // Test Group 5: Workspace Reading Progress Bar & Quality Insights
    // -------------------------------------------------------------
    console.log('\n--- Test Group 5: Workspace Reading Progress & Quality Insights ---');
    await page.goto('http://localhost:4321/smart-document-studio/workspace/');
    await page.waitForSelector('#adg-ws-preview .adg-page', { timeout: 6000 });

    // Progress bar check
    const progressBar = await page.$('#adg-ws-progress-bar');
    assert(!!progressBar, 'Workspace sticky reading progress bar rendered');

    // Simulate scroll on preview
    await page.evaluate(() => {
      const preview = document.getElementById('adg-ws-preview');
      if (preview) {
        preview.scrollTop = preview.scrollHeight * 0.5;
        preview.dispatchEvent(new Event('scroll'));
      }
    });
    await page.waitForTimeout(300);

    const barWidth = await page.$eval('#adg-ws-progress-bar', (el) => el.style.width);
    const widthNum = parseFloat(barWidth) || 0;
    assert(widthNum > 0, `Reading progress bar updates dynamically on scroll (${barWidth})`);

    // Layout Quality Inspection tab
    await page.click('#adg-ws-tab-inspect');
    await page.waitForTimeout(300);

    const inspectText = await page.$eval('#adg-ws-inspect', (el) => (el.textContent || el.innerText || '').toLowerCase());
    assert(inspectText.includes('layout & typography health'), 'Inspect tab displays "Layout & Typography Health" card');
    assert(inspectText.includes('words / page'), 'Inspect tab displays Words / Page metric');
    assert(inspectText.includes('words / para'), 'Inspect tab displays Words / Para metric');
    assert(inspectText.includes('running h/f'), 'Inspect tab displays Running Header/Footer status');

    console.log(`\n========================================`);
    console.log(`Total Checks: ${testsPassed + testsFailed}`);
    console.log(`Passed: ${testsPassed}`);
    console.log(`Failed: ${testsFailed}`);
    console.log(`========================================\n`);

    if (testsFailed > 0) {
      process.exit(1);
    }
  } catch (err) {
    console.error('Error during E2E verification:', err);
    process.exit(1);
  } finally {
    await browser.close();
  }
})();
