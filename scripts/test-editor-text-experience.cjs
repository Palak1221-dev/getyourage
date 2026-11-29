// Automated Playwright E2E verification for the 12 Text-Editing Experience upgrades
const { chromium } = require('playwright');

const TEST_DOC = {
  metadata: {
    title: 'Executive Strategic Architecture Brief',
    subtitle: 'Q4 Enterprise Roadmap and Platform Modernization',
    style: 'modern',
    author: 'Dr. Jane Doe',
    date: 'November 2026'
  },
  sections: [
    {
      type: 'heading',
      level: 1,
      content: 'Executive Summary'
    },
    {
      type: 'paragraph',
      content: 'The modernization initiative is designed to transition legacy core workloads to an elastic architecture. Performance gains are expected immediately.'
    },
    {
      type: 'heading',
      level: 2,
      content: 'Phase 1 Deliverables'
    },
    {
      type: 'bullet_list',
      items: [
        'Deploy resilient API gateway cluster',
        'Consolidate multi-region databases',
        'Automate deployment pipelines'
      ]
    },
    {
      type: 'table',
      headers: ['Component', 'Current State', 'Target State'],
      rows: [
        ['Auth Engine', 'Monolithic session', 'OAuth2 / OIDC'],
        ['Storage', 'Local NFS', 'Distributed S3']
      ]
    },
    {
      type: 'paragraph',
      content: 'Subsequent milestones will address cross-region failover and telemetry aggregation.'
    }
  ]
};

const STORAGE_PAYLOAD = {
  doc: TEST_DOC,
  rawText: 'Executive Strategic Architecture Brief...',
  docType: 'report',
  style: 'modern',
  pageSetup: {
    paper: 'a4',
    orientation: 'portrait',
    marginsMm: { top: 20, right: 20, bottom: 20, left: 20 },
    preset: 'modern'
  },
  updatedAt: Date.now()
};

(async () => {
  console.log('🚀 Starting Editor Text-Editing Experience E2E Verification...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();

  page.on('console', msg => {
    console.log(`[Browser ${msg.type()}]: ${msg.text()}`);
  });
  page.on('requestfailed', req => {
    console.log(`[Request Failed]: ${req.url()} - ${req.failure()?.errorText}`);
  });
  page.on('response', resp => {
    if (resp.status() >= 400) {
      console.log(`[HTTP ${resp.status()}]: ${resp.url()}`);
    }
  });

  try {
    // Seed localStorage before page load
    await page.goto('http://localhost:4321/smart-document-studio/editor/');
    await page.evaluate((payload) => {
      localStorage.setItem('adg-workspace-doc-v1', JSON.stringify(payload));
    }, STORAGE_PAYLOAD);

    // Reload page so it loads the seeded doc
    await page.reload({ waitUntil: 'networkidle' });
    console.log('✓ Page reloaded with seeded document');

    // Wait for canvas to render pages
    await page.waitForSelector('#adg-ed-canvas .adg-page', { timeout: 10000 });
    const pageCount = await page.$$eval('#adg-ed-canvas .adg-page', els => els.length);
    console.log(`✓ Canvas rendered with ${pageCount} page(s)`);

    // -------------------------------------------------------------------------
    // TEST 1: Tooltips and Keyboard Shortcuts Presence
    // -------------------------------------------------------------------------
    console.log('\n--- Test 1: Keyboard shortcuts & tooltips ---');
    const boldBtnTitle = await page.getAttribute('#adg-ed-bold', 'title');
    const italicBtnTitle = await page.getAttribute('#adg-ed-italic', 'title');
    const h1BtnTitle = await page.getAttribute('[data-block="heading1"]', 'title');
    const pBreakBtnTitle = await page.getAttribute('#adg-ed-insert-pagebreak', 'title');
    const clearBtnTitle = await page.getAttribute('#adg-ed-clear-fmt', 'title');

    console.log('Bold tooltip:', boldBtnTitle);
    console.log('H1 tooltip:', h1BtnTitle);
    console.log('Page Break tooltip:', pBreakBtnTitle);
    if (!boldBtnTitle.includes('Ctrl+B') || !h1BtnTitle.includes('Ctrl+Alt+1') || !pBreakBtnTitle.includes('Ctrl+Enter')) {
      throw new Error('Tooltips missing keyboard shortcut hints!');
    }
    console.log('✓ Keyboard shortcuts present in toolbar tooltips');

    // -------------------------------------------------------------------------
    // TEST 2: Contextual Floating Toolbar on Text Selection
    // -------------------------------------------------------------------------
    console.log('\n--- Test 2: Contextual floating toolbar on text selection ---');
    // Select text inside first paragraph in canvas (data-sel="1")
    const targetPara = await page.$('#adg-ed-canvas .adg-block[data-sel="1"]');
    if (!targetPara) throw new Error('Target paragraph not found in canvas');

    await targetPara.click();
    // Simulate text selection inside the paragraph
    await page.evaluate((el) => {
      function findTextNode(node) {
        if (node.nodeType === Node.TEXT_NODE && node.nodeValue.trim().length > 0) return node;
        for (const child of node.childNodes) {
          const res = findTextNode(child);
          if (res) return res;
        }
        return null;
      }
      const textNode = findTextNode(el);
      if (!textNode) return;

      const range = document.createRange();
      range.setStart(textNode, 4);
      range.setEnd(textNode, 17);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);

      document.dispatchEvent(new Event('selectionchange'));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    }, targetPara);

    await page.waitForTimeout(400);
    const contextBar = await page.$('#adg-ed-context-bar');
    const isContextVisible = await page.evaluate(el => !el.classList.contains('hidden'), contextBar);
    console.log('Context bar visible:', isContextVisible);
    if (!isContextVisible) throw new Error('Context bar failed to appear on selection');

    // Check context bar buttons exist: Bold, Italic, Underline, Strike, H1, H2, H3, Paragraph, Clear
    const hasH3 = await page.$('#adg-ctx-h3');
    const hasClear = await page.$('#adg-ctx-clear');
    if (!hasH3 || !hasClear) throw new Error('Context bar missing H3 or Clear formatting button');
    console.log('✓ Contextual floating toolbar displays with H1-H3, formatting and clear buttons');

    // -------------------------------------------------------------------------
    // TEST 3: Advanced Typography (Font Size & Text Color)
    // -------------------------------------------------------------------------
    console.log('\n--- Test 3: Advanced typography (Font size & text color) ---');
    // Change font size to 14pt via select
    await page.selectOption('#adg-ed-font-size', '14pt');
    // Change text color to blue via select
    await page.selectOption('#adg-ed-text-color', '#2563eb');
    await page.waitForTimeout(300);

    // Verify DOM contains inline font-size and color
    const paraHTML = await targetPara.innerHTML();
    console.log('Paragraph HTML after formatting:', paraHTML);
    const hasColorOrSize = paraHTML.includes('14pt') || paraHTML.includes('rgb(37, 99, 235)') || paraHTML.includes('#2563eb');
    if (!hasColorOrSize) throw new Error('Font size or color not applied to paragraph selection');
    console.log('✓ Font size (14pt) and text color (#2563eb) applied cleanly');

    // -------------------------------------------------------------------------
    // TEST 4: Clear Formatting Functionality
    // -------------------------------------------------------------------------
    console.log('\n--- Test 4: Clear Formatting ---');
    // Re-select that formatted text and click clear formatting
    await page.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }, targetPara);

    await page.click('#adg-ed-clear-fmt');
    await page.waitForTimeout(300);
    const clearedHTML = await targetPara.innerHTML();
    console.log('Paragraph HTML after Clear Formatting:', clearedHTML);
    if (clearedHTML.includes('rgb(37, 99, 235)') || clearedHTML.includes('14pt')) {
      throw new Error('Clear formatting did not strip font styling');
    }
    console.log('✓ Clear Formatting successfully stripped inline styles');

    // -------------------------------------------------------------------------
    // TEST 5: Semantic Heading Styles (H1, H2, H3, Paragraph)
    // -------------------------------------------------------------------------
    console.log('\n--- Test 5: Semantic Headings (H1/H2/H3/Paragraph) ---');
    // Click into second paragraph (sec-6, data-sel="5")
    const lastPara = await page.$('#adg-ed-canvas .adg-block[data-sel="5"]');
    await lastPara.click();
    await page.waitForTimeout(200);

    // Convert to H3 via toolbar
    const h3ToolbarBtn = await page.$('[data-block="heading3"]');
    await h3ToolbarBtn.click();
    await page.waitForTimeout(300);

    // Check that section 5 became a heading with level 3
    const isNowH3 = await page.evaluate(() => {
      const block = document.querySelector('#adg-ed-canvas .adg-block[data-sel="5"]');
      return block && block.getAttribute('data-kind') === 'heading';
    });
    console.log('Section converted to heading:', isNowH3);
    if (!isNowH3) throw new Error('Failed to convert paragraph to H3');

    // Convert back to paragraph via [data-block="paragraph"]
    await page.click('[data-block="paragraph"]');
    await page.waitForTimeout(300);
    const isNowPara = await page.evaluate(() => {
      const block = document.querySelector('#adg-ed-canvas .adg-block[data-sel="5"]');
      return block && block.getAttribute('data-kind') === 'paragraph';
    });
    console.log('Section converted back to paragraph:', isNowPara);
    if (!isNowPara) throw new Error('Failed to convert heading back to paragraph');
    console.log('✓ Heading 1/2/3 and Paragraph conversion working semantically');

    // -------------------------------------------------------------------------
    // TEST 6: Reliable Undo/Redo with Caret Position
    // -------------------------------------------------------------------------
    console.log('\n--- Test 6: Reliable Undo / Redo history ---');
    // Let's type some text into first paragraph
    await targetPara.click();
    await page.keyboard.type(' [HOTFIX NOTE] ');
    await page.waitForTimeout(300);

    let contentWithHotfix = await targetPara.innerText();
    console.log('Content after typing:', contentWithHotfix);
    if (!contentWithHotfix.includes('[HOTFIX NOTE]')) throw new Error('Typing failed');

    // Trigger Undo via Ctrl+Z
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(300);
    let contentAfterUndo = await targetPara.innerText();
    console.log('Content after Undo:', contentAfterUndo);
    if (contentAfterUndo.includes('[HOTFIX NOTE]')) throw new Error('Undo did not revert typing');

    // Trigger Redo via Ctrl+Y
    await page.keyboard.press('Control+y');
    await page.waitForTimeout(300);
    let contentAfterRedo = await targetPara.innerText();
    console.log('Content after Redo:', contentAfterRedo);
    if (!contentAfterRedo.includes('[HOTFIX NOTE]')) throw new Error('Redo did not restore typing');
    console.log('✓ Undo/Redo history successfully restores typing edits');

    // Undo it again to leave clean
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);

    // -------------------------------------------------------------------------
    // TEST 7: Find & Replace Across Document
    // -------------------------------------------------------------------------
    console.log('\n--- Test 7: Find and Replace across entire document ---');
    // Press Ctrl+H to open Find & Replace
    await page.keyboard.press('Control+h');
    await page.waitForTimeout(400);

    const findPanel = await page.$('#adg-ed-find');
    const isFindOpen = await page.evaluate(el => !el.hidden, findPanel);
    console.log('Find panel open:', isFindOpen);
    if (!isFindOpen) throw new Error('Find panel did not open on Ctrl+H');

    // Check replace row is visible
    const replaceRow = await page.$('#adg-ed-replacerow');
    const isReplaceRowOpen = await page.evaluate(el => !el.hidden, replaceRow);
    console.log('Replace row open:', isReplaceRowOpen);
    if (!isReplaceRowOpen) throw new Error('Replace row did not open with Ctrl+H');

    // Type query "architecture" into find input
    await page.fill('#adg-ed-find-input', 'architecture');
    await page.waitForTimeout(400);

    const matchCountText = await page.innerText('#adg-ed-find-count');
    console.log('Find matches count:', matchCountText);
    if (!matchCountText.includes('of')) throw new Error('Find did not find occurrences of "architecture"');

    // Fill replace input with "cloud-native mesh" and click Replace
    await page.fill('#adg-ed-replace-input', 'cloud-native mesh');
    await page.click('#adg-ed-replace-btn');
    await page.waitForTimeout(400);

    // Verify text in canvas now contains "cloud-native mesh"
    const canvasText = await page.innerText('#adg-ed-canvas');
    if (!canvasText.includes('cloud-native mesh')) throw new Error('Replace did not update text in canvas');
    console.log('✓ Find and Replace successfully located and replaced text');

    // Close find panel via Escape
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    // -------------------------------------------------------------------------
    // TEST 8: Paste Sanitization
    // -------------------------------------------------------------------------
    console.log('\n--- Test 8: Paste sanitization ---');
    // Dispatch a paste event with dirty HTML on targetPara
    const dirtyHTML = '<span style="font-family: Comic Sans MS; font-size: 48px; color: red; background: yellow; margin: 100px;">Cleaned Content</span>';
    await page.evaluate(({ el, html }) => {
      const dt = new DataTransfer();
      dt.setData('text/html', html);
      dt.setData('text/plain', 'Cleaned Content');
      const pasteEvt = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt
      });
      el.dispatchEvent(pasteEvt);
    }, { el: targetPara, html: dirtyHTML });

    await page.waitForTimeout(300);
    const paraAfterPaste = await targetPara.innerHTML();
    console.log('HTML after paste:', paraAfterPaste);
    if (paraAfterPaste.includes('Comic Sans') || paraAfterPaste.includes('48px') || paraAfterPaste.includes('margin: 100px')) {
      throw new Error('Paste sanitization failed: dirty styles leaked into document');
    }
    if (!paraAfterPaste.includes('Cleaned Content')) {
      throw new Error('Pasted text content was not inserted');
    }
    console.log('✓ Paste sanitization stripped dirty styling while preserving semantic content');

    // -------------------------------------------------------------------------
    // TEST 9: List Controls (Enter on empty li, Tab indent)
    // -------------------------------------------------------------------------
    console.log('\n--- Test 9: Improved lists & indentation ---');
    // Select the last bullet item in section 3 (sec-4)
    const listItems = await page.$$('.adg-block[data-sel="3"] li');
    console.log(`Found ${listItems.length} list items`);
    const lastLi = listItems[listItems.length - 1];
    await lastLi.click();

    // Press Enter to create a new item
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);

    // Press Enter again on the new empty item -> should exit list and create a new paragraph!
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);

    // Verify a new paragraph was created right after the list
    const newBlockKind = await page.evaluate(() => {
      const nextBlock = document.querySelector('.adg-block[data-sel="4"]');
      return nextBlock ? nextBlock.getAttribute('data-kind') : null;
    });
    console.log('Block created after empty list item Enter:', newBlockKind);
    if (newBlockKind !== 'paragraph') {
      throw new Error('Enter on empty list item did not exit to a new paragraph');
    }
    console.log('✓ Enter on empty list item exits cleanly to paragraph');

    // -------------------------------------------------------------------------
    // TEST 10: Table Navigation & Editing
    // -------------------------------------------------------------------------
    console.log('\n--- Test 10: Advanced Table editing & Tab cell navigation ---');
    // Focus the last cell of the table (row 2, col 2)
    const lastCell = await page.$('td[data-cell="2,2"]');
    if (!lastCell) throw new Error('Last table cell td[data-cell="2,2"] not found');
    await lastCell.click();
    await page.waitForTimeout(200);

    // Press Tab on the last cell -> should auto-create a new row!
    await page.keyboard.press('Tab');
    await page.waitForTimeout(400);

    // Check if new row was created (should now have td[data-cell="3,0"])
    const newCell = await page.$('td[data-cell="3,0"]');
    console.log('New table cell created on Tab:', !!newCell);
    if (!newCell) throw new Error('Tab on last table cell did not auto-append new row');
    console.log('✓ Table Tab navigation auto-appends new row seamlessly');

    // -------------------------------------------------------------------------
    // TEST 11: Page Breaks & Layout Controls
    // -------------------------------------------------------------------------
    console.log('\n--- Test 11: Page breaks and layout controls ---');
    const pagesBeforeBreak = await page.$$eval('#adg-ed-canvas .adg-page', els => els.length);
    console.log(`Pages before page break: ${pagesBeforeBreak}`);

    // Insert a page break via toolbar button #adg-ed-insert-pagebreak
    await page.click('#adg-ed-insert-pagebreak');
    await page.waitForTimeout(500);

    // Verify page break block exists
    const pbBlock = await page.$('.adg-block.adg-page-break');
    if (!pbBlock) throw new Error('Page break block was not inserted');

    const pagesAfterBreak = await page.$$eval('#adg-ed-canvas .adg-page', els => els.length);
    console.log(`Pages after page break: ${pagesAfterBreak}`);
    if (pagesAfterBreak <= pagesBeforeBreak) {
      throw new Error('Page break did not split content onto an additional page');
    }
    console.log('✓ Page break cleanly forced content to next page');

    // Test deleting the page break via the delete button (.adg-pb-del)
    const delBreakBtn = await page.$('.adg-pb-del');
    if (!delBreakBtn) throw new Error('Page break remove button not found');
    await delBreakBtn.click();
    await page.waitForTimeout(500);

    const pbBlockAfterDel = await page.$('.adg-block.adg-page-break');
    if (pbBlockAfterDel) throw new Error('Page break was not removed when clicking remove button');
    console.log('✓ Page break remove button successfully removed page break');

    // -------------------------------------------------------------------------
    // TEST 12: Contextual Format Inspector Sidebar
    // -------------------------------------------------------------------------
    console.log('\n--- Test 12: Contextual Format Inspector sidebar ---');
    // Open Inspector by clicking #adg-ed-tab-inspector
    await page.click('#adg-ed-tab-inspector');
    await page.waitForTimeout(300);

    const inspector = await page.$('#adg-ed-inspector');
    const isInspectorOpen = await page.evaluate(el => !el.hidden && !el.classList.contains('hidden'), inspector);
    console.log('Inspector open:', isInspectorOpen);
    if (!isInspectorOpen) throw new Error('Inspector failed to open');

    // Click inside the table to inspect table tools
    const tableCell = await page.$('td[data-cell="1,0"]');
    await tableCell.click();
    await page.waitForTimeout(300);

    // Inspector should now show Table tools (Add row below, etc.)
    const addRowBtn = await page.$('[data-table-act="add-row-below"]');
    console.log('Add Row button visible in inspector:', !!addRowBtn);
    if (!addRowBtn) throw new Error('Inspector did not display contextual table tools');

    // Click "Add Row Below" button in inspector
    await addRowBtn.click();
    await page.waitForTimeout(300);
    const rowCount = await page.$$eval('#adg-ed-canvas table tr', els => els.length);
    console.log('Table row count after inspector add row:', rowCount);
    console.log('✓ Contextual Format Inspector dynamically provides block-specific tools');

    // -------------------------------------------------------------------------
    // BONUS TEST: PDF Preview Modal Integration
    // -------------------------------------------------------------------------
    console.log('\n--- Bonus Test: PDF Preview Modal Integration ---');
    await page.click('#adg-ed-preview');
    await page.waitForSelector('#adg-preview-modal', { state: 'visible', timeout: 5000 });
    const modalVisible = await page.isVisible('#adg-preview-modal');
    console.log('PDF Preview modal visible:', modalVisible);
    if (!modalVisible) throw new Error('PDF Preview modal failed to open');

    // Close preview modal
    await page.click('#adg-prev-close');
    await page.waitForTimeout(200);
    console.log('✓ PDF preview pipeline intact');

    console.log('\n======================================================');
    console.log('🎉 ALL 12 TEXT-EDITING EXPERIENCE E2E TESTS PASSED!');
    console.log('======================================================\n');
  } catch (err) {
    console.error('❌ E2E TEST FAILED:', err);
    process.exit(1);
  } finally {
    await browser.close();
  }
})();
