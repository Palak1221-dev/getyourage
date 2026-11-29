const { chromium } = require('playwright');

const TEST_DOC = {
  metadata: { title: 'Engineering Handbook 2026', style: 'professional' },
  sections: [
    { type: 'heading', level: 1, content: 'Introduction' },
    { type: 'paragraph', content: 'This is the first paragraph of the document.' },
    { type: 'bullet_list', items: ['First point', 'Second point'] },
    { type: 'paragraph', content: 'Another paragraph for testing.' }
  ]
};

const STORAGE_PAYLOAD = {
  doc: TEST_DOC,
  rawText: 'Test text...',
  docType: 'report',
  style: 'professional',
  options: { cover: false, toc: false },
  updatedAt: Date.now()
};

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    console.log(`  ✓ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${msg}`);
    failed++;
  }
}

(async () => {
  console.log('🚀 Starting Enter Key & Text Editing Scroll Verification Suite...\n');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await context.addInitScript(p => localStorage.setItem('adg-workspace-doc-v1', JSON.stringify(p)), STORAGE_PAYLOAD);
  const page = await context.newPage();
  
  const jsErrors = [];
  page.on('pageerror', err => jsErrors.push(err.message));
  page.on('console', msg => {
    if (msg.type() === 'error' && !msg.text().includes('Failed to load resource')) {
      jsErrors.push(msg.text());
    }
  });

  await page.goto('http://localhost:4321/smart-document-studio/editor/');
  await page.waitForSelector('#adg-ed-canvas .adg-page');

  console.log('--- Test Group 1: Enter on Paragraph at Document Top (No Jumps) ---');
  // Initial scroll top should be 0
  const initialScroll = await page.$eval('#adg-ed-canvas-wrap', el => el.scrollTop);
  assert(initialScroll === 0, `Initial wrap scrollTop is 0 (got ${initialScroll})`);

  // Click paragraph 1 ("This is the first paragraph...")
  const p1 = await page.$('#adg-ed-canvas [data-sel="1"]');
  assert(!!p1, 'Found paragraph at data-sel="1"');
  await p1.click();
  await page.waitForTimeout(100);

  // Press Enter
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);

  const scrollAfterEnter = await page.$eval('#adg-ed-canvas-wrap', el => el.scrollTop);
  assert(scrollAfterEnter === 0, `Wrap scrollTop remained 0 after Enter (no unexpected scroll down jump: got ${scrollAfterEnter})`);

  // Active element should be the newly inserted paragraph at data-sel="2"
  const activeSel = await page.evaluate(() => {
    const el = document.activeElement;
    return el?.getAttribute('data-sel') || el?.closest('[data-sel]')?.getAttribute('data-sel');
  });
  assert(activeSel === '2', `Caret moved to new block at data-sel="2" (got "${activeSel}")`);

  // Type immediately into the newly created paragraph
  await page.keyboard.type('Brand new second paragraph text.');
  await page.waitForTimeout(200);

  const newBlockText = await page.$eval('#adg-ed-canvas [data-sel="2"]', el => el.textContent.trim());
  assert(newBlockText === 'Brand new second paragraph text.', `Typed text appeared inside new paragraph: "${newBlockText}"`);

  console.log('\n--- Test Group 2: Backspace Merging ---');
  // Move cursor to start of data-sel="2" and press Backspace to merge back
  await page.evaluate(() => {
    const el = document.querySelector('[data-sel="2"]');
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(true); // start
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(200);

  const mergedText = await page.$eval('#adg-ed-canvas [data-sel="1"]', el => el.textContent.trim());
  assert(mergedText.includes('Brand new second paragraph text.'), `Paragraphs merged smoothly on Backspace: "${mergedText}"`);

  console.log('\n--- Test Group 3: List Item Enter & Backspace Behavior ---');
  // Find list item
  const li0 = await page.$('#adg-ed-canvas li[data-item="0"]');
  assert(!!li0, 'Found list item 0');
  await li0.click();
  await page.waitForTimeout(100);

  // Press Enter on list item 0
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);

  const listItemsCount = await page.$$eval('#adg-ed-canvas li.adg-li', els => els.length);
  assert(listItemsCount === 3, `Enter inside list created a new list item (count: 2 → ${listItemsCount})`);

  // Active element should be list item 1
  const activeLiItem = await page.evaluate(() => document.activeElement?.getAttribute('data-item'));
  assert(activeLiItem === '1', `Caret focused in new list item 1 (got "${activeLiItem}")`);

  // Press Enter again on empty list item -> should exit list to a paragraph
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);

  const activeAfterExit = await page.evaluate(() => {
    const el = document.activeElement;
    return el?.getAttribute('data-kind') || el?.closest('[data-kind]')?.getAttribute('data-kind');
  });
  assert(activeAfterExit === 'paragraph', `Enter on empty list item exited to paragraph (got "${activeAfterExit}")`);

  console.log('\n--- Test Group 4: Consecutive Enters & A4 Page Overflow ---');
  // Press Enter 25 times to push content onto Page 2
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(300);

  const pageCount = await page.$$eval('#adg-ed-canvas .adg-page', els => els.length);
  assert(pageCount >= 2, `Content flowed across page boundary onto Page 2 (pages: ${pageCount})`);

  // Active element should be on Page 2
  const activePageNum = await page.evaluate(() => {
    const el = document.activeElement;
    return el?.closest('.adg-page')?.getAttribute('data-page');
  });
  assert(activePageNum === '2', `Active cursor is correctly positioned on Page 2 (got page ${activePageNum})`);

  // Cursor and element must be visible in the viewport
  const isCaretVisible = await page.evaluate(() => {
    const wrap = document.getElementById('adg-ed-canvas-wrap');
    const el = document.activeElement;
    if (!wrap || !el) return false;
    const wrapRect = wrap.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    return elRect.top >= wrapRect.top && elRect.bottom <= wrapRect.bottom + 10;
  });
  assert(isCaretVisible, 'Newly created paragraph on Page 2 is visible in viewport without jumping');

  // Type immediately on Page 2
  await page.keyboard.type('Typing on page two smoothly.');
  await page.waitForTimeout(200);

  const typedOnPage2 = await page.evaluate(() => document.activeElement?.textContent?.trim());
  assert(typedOnPage2 === 'Typing on page two smoothly.', `Typing continues uninterrupted on Page 2: "${typedOnPage2}"`);

  console.log('\n--- Test Group 5: Undo and Redo History ---');
  // Undo typing on page 2
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(200);
  const textAfterUndo = await page.evaluate(() => document.activeElement?.textContent?.trim() || '');
  assert(textAfterUndo !== 'Typing on page two smoothly.', 'Undo reversed typed content cleanly');

  // Redo typing on page 2
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(200);
  const textAfterRedo = await page.evaluate(() => document.activeElement?.textContent?.trim() || '');
  assert(textAfterRedo === 'Typing on page two smoothly.', 'Redo restored typed content cleanly');

  console.log('\n--- Test Group 6: Pasting Content & Page Flow ---');
  // Paste a block of text
  await page.evaluate(() => {
    const el = document.activeElement;
    const clipData = new DataTransfer();
    clipData.setData('text/plain', 'Pasted paragraph line 1.\nPasted paragraph line 2.');
    const pasteEvt = new ClipboardEvent('paste', { clipboardData: clipData, bubbles: true, cancelable: true });
    el.dispatchEvent(pasteEvt);
  });
  await page.waitForTimeout(300);

  const canvasText = await page.$eval('#adg-ed-canvas', el => el.innerText);
  assert(canvasText.includes('Pasted paragraph line 1.'), 'Pasted text synced into canvas');

  console.log('\n--- Test Group 7: Multi-Page Navigation & Stable Scroll ---');
  // Scroll to top
  await page.$eval('#adg-ed-canvas-wrap', el => el.scrollTop = 0);
  await page.waitForTimeout(100);

  // Focus a paragraph in the middle
  const pMid = await page.$('#adg-ed-canvas [data-sel="1"]');
  await pMid.click();
  await page.waitForTimeout(100);

  const scrollBeforeTyping = await page.$eval('#adg-ed-canvas-wrap', el => el.scrollTop);
  await page.keyboard.type(' More middle text.');
  await page.waitForTimeout(600); // allow reflow debounce (500ms) to run

  const scrollAfterReflow = await page.$eval('#adg-ed-canvas-wrap', el => el.scrollTop);
  assert(Math.abs(scrollAfterReflow - scrollBeforeTyping) <= 2, `No jump occurred after 500ms reflow debounce (delta: ${Math.abs(scrollAfterReflow - scrollBeforeTyping)}px)`);

  console.log('\n--- Test Group 8: Runtime Health ---');
  if (jsErrors.length > 0) {
    console.log('JavaScript errors encountered:', jsErrors);
  }
  assert(jsErrors.length === 0, `No JavaScript runtime errors encountered during editing (${jsErrors.length})`);

  console.log('\n========================================');
  console.log(`Total Checks: ${passed + failed}`);
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  console.log('========================================\n');

  await browser.close();
  process.exit(failed > 0 ? 1 : 0);
})();
