// E2E test suite for Smart Document Studio: Table Editing & Deletion
const { chromium } = require('playwright');

const BASE = process.env.ADG_BASE_URL || 'http://localhost:4321';

const TEST_DOC = {
  metadata: {
    title: 'System Architecture & Infrastructure Standards',
    subtitle: 'Table Editing & Reliability Verification',
    style: 'professional',
    author: 'Infrastructure Lead',
    date: 'November 2026',
    headerFooter: {
      showHeader: true,
      headerText: 'Infrastructure Specification',
      headerAlign: 'right',
      showFooter: true,
      footerText: 'Confidential',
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
        'This specification details service partitioning, data durability models, and operational runbooks for cloud deployments.',
    },
    {
      type: 'table',
      headers: ['Service Name', 'Availability SLA', 'Failover Strategy'],
      rows: [
        ['API Gateway', '99.99%', 'Multi-Region Active-Active'],
        ['Persistence Layer', '99.999%', 'Synchronous Cross-AZ Quorum'],
      ],
    },
    {
      type: 'paragraph',
      content:
        'All cluster nodes maintain distributed consensus with automated quorum failover and zero data loss tolerance.',
    },
  ],
};

const payload = {
  doc: TEST_DOC,
  rawText: 'System Architecture & Infrastructure Standards',
  docType: 'report',
  style: 'professional',
  options: { cover: false, toc: false },
  pageSetup: {
    paper: 'a4',
    orientation: 'portrait',
    margins: 'normal',
    marginsMm: { top: 20, right: 20, bottom: 20, left: 20 },
    preset: 'professional',
  },
  updatedAt: Date.now(),
};

async function run() {
  console.log('--- Starting Smart Document Studio: Table Editing & Deletion Test Suite ---');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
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
    consoleErrors.push(err.message);
  });

  try {
    // 1. Seed localStorage and open Editor
    await page.goto(`${BASE}/smart-document-studio/editor/`);
    await page.evaluate((p) => {
      localStorage.setItem('adg-workspace-doc-v1', JSON.stringify(p));
    }, payload);

    await page.reload();
    await page.waitForSelector('#adg-ed-canvas .adg-page', { timeout: 15000 });
    console.log('✓ Editor loaded with initial test document');

    // 2. Verify Table renders on canvas
    const tableWrap = await page.$('#adg-ed-canvas .adg-block.adg-table-wrap');
    if (!tableWrap) throw new Error('Initial table wrap was not rendered');
    const ths = await page.$$('#adg-ed-canvas .adg-table th[data-cell]');
    const tds = await page.$$('#adg-ed-canvas .adg-table td[data-cell]');
    console.log(`✓ Table rendered with ${ths.length} headers and ${tds.length} cells in canvas`);
    if (ths.length !== 3 || tds.length !== 6) throw new Error(`Incorrect initial table cell count: ${ths.length} th, ${tds.length} td`);

    // 3. Verify Contextual Table Toolbar appears when focusing table
    const tablebar = await page.$('#adg-ed-tablebar');
    if (!tablebar) throw new Error('#adg-ed-tablebar not found in DOM');

    // Initially when focusing paragraph, tablebar is hidden
    const pBlock = await page.$('#adg-ed-canvas .adg-block.adg-p');
    await pBlock?.click();
    await page.waitForTimeout(200);
    const isHiddenBefore = await page.evaluate(() => document.getElementById('adg-ed-tablebar')?.classList.contains('hidden'));
    console.log('Tablebar hidden when focusing paragraph:', isHiddenBefore);
    if (!isHiddenBefore) throw new Error('Tablebar should be hidden when paragraph is active');

    // Click inside first data cell
    const cell0 = await page.$('#adg-ed-canvas td[data-cell="1,0"]');
    await cell0?.click();
    await page.waitForTimeout(200);
    const isHiddenAfter = await page.evaluate(() => document.getElementById('adg-ed-tablebar')?.classList.contains('hidden'));
    console.log('Tablebar visible when focusing table cell:', !isHiddenAfter);
    if (isHiddenAfter) throw new Error('Tablebar did not appear upon focusing table cell');

    // Verify Delete Table button exists on tablebar
    const tablebarDelBtn = await page.$('#adg-tbl-del-table');
    if (!tablebarDelBtn) throw new Error('#adg-tbl-del-table button missing from Tablebar');
    console.log('✓ Prominent Delete Table button present on Contextual Table Toolbar');

    // 4. Test Add Row Below and Delete Row
    const initialRows = await page.$$eval('#adg-ed-canvas .adg-table tr', (rows) => rows.length);
    console.log('Initial table row count:', initialRows);

    await page.click('#adg-tbl-add-row-below');
    await page.waitForTimeout(300);
    const rowsAfterAdd = await page.$$eval('#adg-ed-canvas .adg-table tr', (rows) => rows.length);
    console.log('Table row count after Add Row Below:', rowsAfterAdd);
    if (rowsAfterAdd !== initialRows + 1) throw new Error('Add Row Below failed to increase row count');

    await page.click('#adg-tbl-del-row');
    await page.waitForTimeout(300);
    const rowsAfterDel = await page.$$eval('#adg-ed-canvas .adg-table tr', (rows) => rows.length);
    console.log('Table row count after Delete Row:', rowsAfterDel);
    if (rowsAfterDel !== initialRows) throw new Error('Delete Row failed to restore row count');
    console.log('✓ Add Row Below and Delete Row verified');

    // 5. Test Add Column Right and Delete Column
    const initialCols = await page.$$eval('#adg-ed-canvas .adg-table thead th', (cols) => cols.length);
    console.log('Initial table column count:', initialCols);

    await page.click('#adg-tbl-add-col-right');
    await page.waitForTimeout(300);
    const colsAfterAdd = await page.$$eval('#adg-ed-canvas .adg-table thead th', (cols) => cols.length);
    console.log('Table column count after Add Column Right:', colsAfterAdd);
    if (colsAfterAdd !== initialCols + 1) throw new Error('Add Column Right failed to increase column count');

    await page.click('#adg-tbl-del-col');
    await page.waitForTimeout(300);
    const colsAfterDel = await page.$$eval('#adg-ed-canvas .adg-table thead th', (cols) => cols.length);
    console.log('Table column count after Delete Column:', colsAfterDel);
    if (colsAfterDel !== initialCols) throw new Error('Delete Column failed to restore column count');
    console.log('✓ Add Column Right and Delete Column verified');

    // 6. Test Cell Alignment and Background Color
    await page.click('#adg-ed-canvas td[data-cell="1,0"]');
    await page.waitForTimeout(200);
    await page.click('#adg-tbl-align-center');
    await page.waitForTimeout(200);
    const cellAlign = await page.$eval('#adg-ed-canvas td[data-cell="1,0"]', (el) => el.style.textAlign);
    console.log('Cell text-align after center align:', cellAlign);
    if (cellAlign !== 'center') throw new Error('Cell alignment center was not applied');

    await page.selectOption('#adg-tbl-cell-bg', '#eff6ff');
    await page.waitForTimeout(200);
    const cellBg = await page.$eval('#adg-ed-canvas td[data-cell="1,0"]', (el) => el.style.backgroundColor);
    console.log('Cell background after color selection:', cellBg);
    if (!cellBg.includes('239, 246, 255') && !cellBg.includes('#eff6ff')) {
      throw new Error('Cell background color was not applied');
    }
    console.log('✓ Cell alignment and background shading verified');

    // 7. Test Table Border Style
    await page.selectOption('#adg-tbl-border-style', 'grid');
    await page.waitForTimeout(200);
    const hasGridClass = await page.$eval('#adg-ed-canvas .adg-table', (el) => el.classList.contains('adg-table-grid'));
    console.log('Table has adg-table-grid class:', hasGridClass);
    if (!hasGridClass) throw new Error('Border style grid was not applied to table');
    console.log('✓ Table border style switching verified');

    // 8. Test Right-Click Table Context Menu
    const targetCell = await page.$('#adg-ed-canvas td[data-cell="1,1"]');
    const box = await targetCell?.boundingBox();
    if (box) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
      await page.waitForTimeout(200);
      const isMenuVisible = await page.evaluate(() => {
        const m = document.getElementById('adg-ed-table-context-menu');
        return m && !m.classList.contains('hidden');
      });
      console.log('Right-click context menu visible:', isMenuVisible);
      if (!isMenuVisible) throw new Error('Table context menu did not open on right click');

      // Press Escape to dismiss menu
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
      const isMenuHidden = await page.evaluate(() => {
        const m = document.getElementById('adg-ed-table-context-menu');
        return m && m.classList.contains('hidden');
      });
      console.log('Context menu closed on Escape:', isMenuHidden);
      if (!isMenuHidden) throw new Error('Context menu failed to close on Escape');
      console.log('✓ Right-click table context menu verified');
    }

    // 9. Test Inserting a second Table via Main Toolbar
    await page.click('#adg-ed-insert-table');
    await page.waitForTimeout(500);
    const tableCount2 = await page.$$eval('#adg-ed-canvas .adg-block.adg-table-wrap', (els) => els.length);
    console.log('Table count after inserting second table:', tableCount2);
    if (tableCount2 !== 2) throw new Error('Inserting table did not create second table');

    // 10. Test Quick Delete Table button on Canvas
    const quickDelBtns = await page.$$('#adg-ed-canvas [data-quick-table-act="del-table"]');
    const quickDelBtn = quickDelBtns[quickDelBtns.length - 1];
    if (!quickDelBtn) throw new Error('Quick delete table button not found on canvas table');
    await quickDelBtn.click({ force: true });
    await page.waitForTimeout(400);
    const tableCountAfterQuickDel = await page.$$eval('#adg-ed-canvas .adg-block.adg-table-wrap', (els) => els.length);
    console.log('Table count after quick delete action:', tableCountAfterQuickDel);
    if (tableCountAfterQuickDel !== 1) throw new Error('Quick delete button failed to remove table');
    console.log('✓ Quick canvas delete table button verified');

    // 11. Test Deleting Table via Floating Table Toolbar
    const remainingCell = await page.$('#adg-ed-canvas td[data-cell="1,0"]');
    await remainingCell?.click();
    await page.waitForTimeout(200);
    await page.click('#adg-tbl-del-table');
    await page.waitForTimeout(500);

    const tableCountAfterDel = await page.$$eval('#adg-ed-canvas .adg-block.adg-table-wrap', (els) => els.length);
    console.log('Table count after Tablebar Delete Table:', tableCountAfterDel);
    if (tableCountAfterDel !== 0) throw new Error('Delete Table from toolbar failed to remove table');
    console.log('✓ Delete Table from Contextual Tablebar completely removed table');

    // 12. Test Reliable Undo / Redo for Table Deletion
    console.log('Testing Undo (Ctrl+Z) for deleted table...');
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(500);
    const tableCountAfterUndo = await page.$$eval('#adg-ed-canvas .adg-block.adg-table-wrap', (els) => els.length);
    console.log('Table count after Undo (Ctrl+Z):', tableCountAfterUndo);
    if (tableCountAfterUndo !== 1) throw new Error('Undo failed to restore deleted table');

    // Verify restored table retains exact content
    const restoredText = await page.$eval('#adg-ed-canvas .adg-table', (el) => el.innerText);
    console.log('Restored table contains "API Gateway":', restoredText.includes('API Gateway'));
    if (!restoredText.includes('API Gateway') || !restoredText.includes('Persistence Layer')) {
      throw new Error('Restored table lost original content');
    }
    console.log('✓ Undo (Ctrl+Z) perfectly restored table and cell contents');

    // Test Redo (Ctrl+Y)
    console.log('Testing Redo (Ctrl+Y)...');
    await page.keyboard.press('Control+y');
    await page.waitForTimeout(500);
    const tableCountAfterRedo = await page.$$eval('#adg-ed-canvas .adg-block.adg-table-wrap', (els) => els.length);
    console.log('Table count after Redo (Ctrl+Y):', tableCountAfterRedo);
    if (tableCountAfterRedo !== 0) throw new Error('Redo failed to re-delete table');

    // Undo again to keep table for further inspection
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(500);
    console.log('✓ Redo / Undo cycle verified');

    // 13. Verify Format Inspector Table Card
    await page.click('#adg-ed-tab-inspector');
    await page.waitForTimeout(300);
    const cellInTable = await page.$('#adg-ed-canvas td[data-cell="1,0"]');
    await cellInTable?.click();
    await page.waitForTimeout(300);

    const inspectorTableTitle = await page.evaluate(() => {
      const h = document.querySelector('#adg-ed-inspector .adg-ed-inspector-heading');
      return h ? h.textContent : '';
    });
    console.log('Inspector heading:', inspectorTableTitle);
    if (!inspectorTableTitle || !inspectorTableTitle.includes('Active Table')) {
      throw new Error('Inspector does not show Active Table card when table cell is clicked');
    }

    const inspDelBtn = await page.$('#adg-ed-inspector [data-table-act="del-table"]');
    console.log('Inspector Delete Table button visible:', !!inspDelBtn);
    if (!inspDelBtn) throw new Error('Inspector table card missing Delete Table button');
    console.log('✓ Format Inspector correctly displays Table tools & Delete Table action');

    // 14. Test Persistence across Reload
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('adg:save-requested'));
    });
    await page.waitForTimeout(300);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('#adg-ed-canvas .adg-page', { timeout: 10000 });
    const reloadedTable = await page.$('.adg-block.adg-table-wrap');
    if (!reloadedTable) throw new Error('Table was not persisted in localStorage after reload');
    console.log('✓ Table persisted cleanly across page reload');

    // 15. Test PDF Preview Overlay
    await page.click('#adg-ed-preview');
    await page.waitForSelector('#adg-ed-pdf.open', { state: 'visible', timeout: 5000 });
    const modalTable = await page.$('#adg-ed-pdf-pages .adg-table');
    console.log('PDF Preview contains rendered table:', !!modalTable);
    if (!modalTable) throw new Error('PDF Preview failed to render table');
    await page.click('#adg-ed-pdf-back');
    await page.waitForTimeout(200);
    console.log('✓ PDF Preview renders table accurately');

    // 16. Verify Zero Console Errors
    console.log('Console errors recorded:', consoleErrors.length);
    if (consoleErrors.length > 0) {
      console.error('Console errors:', consoleErrors);
      throw new Error(`Encountered ${consoleErrors.length} console errors during table editing tests`);
    }

    console.log('\n======================================================');
    console.log('🎉 ALL TABLE EDITING & DELETION TESTS PASSED (16/16)');
    console.log('======================================================\n');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('\n❌ Table editing test failed:', err);
  process.exit(1);
});
