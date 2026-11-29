// @ts-check
const { chromium } = require('playwright');
const assert = require('assert');
const fs = require('fs');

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
    {
      type: 'bullet_list',
      items: [
        'Tier-1 transit providers peer across internet exchange points.',
        'Redundant hardware failover routing for continuous uptime.',
        'Zero-trust mutual TLS identity mesh across all nodes.',
      ],
    },
    {
      type: 'table',
      headers: ['Region', 'Capacity', 'Redundancy'],
      rows: [
        ['us-east-1', '100 Gbps', 'N+2'],
        ['eu-central-1', '80 Gbps', 'N+2'],
        ['ap-southeast-1', '60 Gbps', 'N+1'],
      ],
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
    toc: false,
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
  console.log('================================================================');
  console.log('  TESTING DIRECT DOWNLOAD PDF (NO PRINT DIALOG / NO NEW TAB)');
  console.log('================================================================\n');

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  });

  // Track window.print calls and new tab/window creations
  await context.addInitScript(() => {
    window['__printCalls'] = 0;
    window['__openCalls'] = 0;
    window.print = () => {
      window['__printCalls']++;
      console.warn('[INTERCEPTED] window.print() was called!');
    };
  });

  const page = await context.newPage();

  let newTabsCreated = 0;
  context.on('page', () => {
    newTabsCreated++;
  });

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

  // Watch for any unwanted alert dialogs
  let alertDialogTriggered = false;
  page.on('dialog', async (dialog) => {
    alertDialogTriggered = true;
    console.error(`  [WARN] Unexpected browser dialog detected: ${dialog.type()} "${dialog.message()}"`);
    await dialog.dismiss();
  });

  let passCount = 0;
  let totalCount = 0;

  function check(condition, label) {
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
    // -------------------------------------------------------------
    // STAGE 2: WORKSPACE DOWNLOAD PDF TESTS
    // -------------------------------------------------------------
    console.log('-- 1. Workspace: Direct Download PDF (No Print Dialog / No New Tab) --');

    await page.goto(`${BASE}/smart-document-studio/workspace/`);
    await page.evaluate((payload) => {
      localStorage.setItem('adg-workspace-doc-v1', JSON.stringify(payload));
    }, TEST_PAYLOAD);

    await page.reload();
    await page.waitForSelector('#adg-ws-preview .adg-page', { timeout: 15000 });

    const downloadBtn = await page.$('#adg-ws-download');
    check(downloadBtn !== null, 'Workspace Download PDF button is present in the header');

    // Trigger download and catch browser download event
    console.log('  Triggering download via #adg-ws-download...');
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 12000 }),
      page.click('#adg-ws-download'),
    ]);

    // Verify NO window.print was called
    const printCallsWs = await page.evaluate(() => window['__printCalls']);
    check(printCallsWs === 0, `Zero window.print() calls invoked during download (got ${printCallsWs})`);

    // Verify NO new tabs or windows were opened
    check(newTabsCreated === 0, `Zero new browser tabs/windows opened (got ${newTabsCreated})`);
    check(context.pages().length === 1, 'User stays strictly inside Smart Document Studio workspace');

    const suggestedFilename = download.suggestedFilename();
    console.log(`  Download initiated. Filename: "${suggestedFilename}"`);
    check(
      suggestedFilename.toLowerCase().endsWith('.pdf'),
      `Downloaded file has .pdf extension (got "${suggestedFilename}")`
    );
    check(
      suggestedFilename.includes('Enterprise Architecture Framework'),
      `Downloaded filename reflects document title (got "${suggestedFilename}")`
    );

    // Save and check file size and binary header
    const tempPath = `test_download_${Date.now()}.pdf`;
    await download.saveAs(tempPath);
    const fileBytes = fs.readFileSync(tempPath);
    console.log(`  Downloaded file size: ${fileBytes.length} bytes`);
    check(fileBytes.length > 500, `Downloaded PDF file contains valid bytes (size: ${fileBytes.length})`);
    check(fileBytes.toString('utf-8', 0, 5) === '%PDF-', 'Downloaded file starts with valid %PDF- binary header');
    try { fs.unlinkSync(tempPath); } catch {}

    // Verify Toast appears immediately with required title and message
    const toast = await page.$('#adg-download-toast');
    check(toast !== null, 'Toast notification element #adg-download-toast is in the DOM');

    const isVisible = await page.$eval('#adg-download-toast', (el) =>
      el.classList.contains('adg-toast-visible')
    );
    check(isVisible, 'Toast has .adg-toast-visible class');

    const toastTitle = await page.$eval('#adg-download-toast-title', (el) => el.textContent.trim());
    console.log(`  Toast title: "${toastTitle}"`);
    check(toastTitle === 'PDF download started', `Toast title is exactly "PDF download started" (got "${toastTitle}")`);

    const toastMsg = await page.$eval('#adg-download-toast-msg', (el) => el.textContent.trim());
    console.log(`  Toast message: "${toastMsg}"`);
    check(toastMsg === 'Your document is downloading.', `Toast message is "Your document is downloading." (got "${toastMsg}")`);

    const hasIcon = await page.$eval('#adg-download-toast-icon', (el) => el.innerHTML.includes('<svg'));
    check(hasIcon, 'Toast displays download icon SVG');

    // Verify Auto-Dismissal
    console.log('  Waiting 4.2 seconds to verify auto-dismissal...');
    await page.waitForTimeout(4200);
    const isDismissed = await page.$eval('#adg-download-toast', (el) =>
      !el.classList.contains('adg-toast-visible')
    );
    check(isDismissed, 'Toast automatically dismisses after timeout');

    // -------------------------------------------------------------
    // MANUAL DISMISSAL CHECK
    // -------------------------------------------------------------
    console.log('\n-- 2. Manual Dismissal of Toast --');
    const [download2] = await Promise.all([
      page.waitForEvent('download', { timeout: 12000 }),
      page.click('#adg-ws-download'),
    ]);
    check(download2 !== null, 'Second download event received without opening print dialog');

    await page.waitForSelector('#adg-download-toast.adg-toast-visible', { timeout: 2000 });
    check(true, 'Toast visible again on second download');

    // Click close button
    await page.click('#adg-download-toast-close');
    await page.waitForTimeout(350);
    const closedNow = await page.$eval('#adg-download-toast', (el) =>
      !el.classList.contains('adg-toast-visible')
    );
    check(closedNow, 'Clicking close button immediately dismisses the notification');

    // Wait for cooldown lock to release before testing rapid duplicate clicks
    await page.waitForTimeout(1400);

    // -------------------------------------------------------------
    // RAPID DUPLICATE CLICK PREVENTION
    // -------------------------------------------------------------
    console.log('\n-- 3. Rapid Duplicate Click Prevention --');
    let downloadEventsCount = 0;
    page.on('download', () => {
      downloadEventsCount++;
    });

    // Rapid double-click
    await page.click('#adg-ws-download');
    await page.click('#adg-ws-download', { delay: 30 });

    await page.waitForTimeout(1000);
    console.log(`  Downloads received on rapid click: ${downloadEventsCount}`);
    check(downloadEventsCount === 1, `Rapid repeated clicks cleanly debounced to 1 download (got ${downloadEventsCount})`);

    // -------------------------------------------------------------
    // STAGE 3: EDITOR DOWNLOAD PDF TESTS
    // -------------------------------------------------------------
    console.log('\n-- 4. Editor: Direct Download PDF (No Print Dialog / No New Tab) --');
    await page.goto(`${BASE}/smart-document-studio/editor/`);
    await page.waitForSelector('#adg-ed-canvas .adg-page', { timeout: 15000 });

    const edDownloadBtn = await page.$('#adg-ed-download');
    check(edDownloadBtn !== null, 'Editor Download PDF button is present in the header');

    const [edDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 12000 }),
      page.click('#adg-ed-download'),
    ]);

    const printCallsEd = await page.evaluate(() => window['__printCalls']);
    check(printCallsEd === 0, `Zero window.print() calls in Editor (got ${printCallsEd})`);
    check(newTabsCreated === 0, `Zero new tabs/windows opened in Editor (got ${newTabsCreated})`);

    const edFilename = edDownload.suggestedFilename();
    console.log(`  Editor download initiated. Filename: "${edFilename}"`);
    check(edFilename.toLowerCase().endsWith('.pdf'), `Editor downloaded file has .pdf extension`);

    const edToastVisible = await page.$eval('#adg-download-toast', (el) =>
      el.classList.contains('adg-toast-visible')
    );
    check(edToastVisible, 'Toast notification displayed in Editor');

    const edToastTitle = await page.$eval('#adg-download-toast-title', (el) => el.textContent.trim());
    check(edToastTitle === 'PDF download started', `Editor toast title is "PDF download started"`);

    // -------------------------------------------------------------
    // STAGE 1: GENERATE / LIVE PREVIEW MODAL DOWNLOAD
    // -------------------------------------------------------------
    console.log('\n-- 5. Generator: Live Preview Modal Direct Download --');
    await page.goto(`${BASE}/smart-document-studio/`);
    await page.waitForSelector('#adg-input', { timeout: 10000 });

    // Fill in text
    await page.fill('#adg-input', '# Comprehensive Security Plan\n\nCloud infrastructure perimeter firewall configuration and zero-trust policies.');
    
    // Open preview modal
    await page.click('#adg-preview-btn');
    await page.waitForSelector('#adg-pdf-modal.open', { timeout: 10000 });
    check(true, 'Live PDF preview modal opened');

    const modalDownloadBtn = await page.$('#adg-modal-download');
    check(modalDownloadBtn !== null, 'Modal Download PDF button is present');

    const [genDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 12000 }),
      page.click('#adg-modal-download'),
    ]);

    const printCallsGen = await page.evaluate(() => window['__printCalls']);
    check(printCallsGen === 0, `Zero window.print() calls in Generator modal (got ${printCallsGen})`);
    check(newTabsCreated === 0, `Zero new tabs/windows opened in Generator modal (got ${newTabsCreated})`);
    check(genDownload.suggestedFilename().toLowerCase().endsWith('.pdf'), 'Modal download initiated valid PDF file directly');

    const genToastVisible = await page.$eval('#adg-download-toast', (el) =>
      el.classList.contains('adg-toast-visible')
    );
    check(genToastVisible, 'Toast notification displayed on Generator modal download');

    // -------------------------------------------------------------
    // ERROR NOTIFICATION HANDLING
    // -------------------------------------------------------------
    console.log('\n-- 6. Error Notification Handling --');
    await page.evaluate(() => {
      localStorage.removeItem('adg-workspace-doc-v1');
    });
    await page.goto(`${BASE}/smart-document-studio/workspace/`);
    await page.waitForSelector('#adg-ws-empty', { timeout: 10000 });

    // Manually trigger download when no document exists
    await page.click('#adg-ws-download');
    await page.waitForTimeout(300);

    const errToastVisible = await page.$eval('#adg-download-toast', (el) =>
      el.classList.contains('adg-toast-visible')
    );
    check(errToastVisible, 'Error toast appears when attempting download without loaded document');

    const errToastTitle = await page.$eval('#adg-download-toast-title', (el) => el.textContent.trim());
    console.log(`  Error toast title: "${errToastTitle}"`);
    check(errToastTitle.includes('failed'), `Error toast title indicates failure (got "${errToastTitle}")`);

    // Verify NO alert() dialog was triggered
    check(!alertDialogTriggered, 'Zero browser alert() dialogs were triggered');

    // Verify zero console errors
    console.log('\n-- 7. Console Errors Verification --');
    console.log(`  Console errors count: ${consoleErrors.length}`);
    if (consoleErrors.length > 0) {
      console.error('  Unexpected console errors:', consoleErrors);
    }
    check(consoleErrors.length === 0, 'Zero unexpected console errors during all download operations');

    console.log('\n================================================================');
    console.log(`  ALL ${passCount}/${totalCount} DIRECT DOWNLOAD PDF CHECKS PASSED!`);
    console.log('================================================================\n');

    await browser.close();
    process.exit(0);
  } catch (err) {
    console.error('\n❌ Test suite failure:', err);
    await browser.close();
    process.exit(1);
  }
}

run();
