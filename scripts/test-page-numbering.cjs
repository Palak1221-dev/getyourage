// Page Numbering E2E verification for the Smart Document Studio.
// Covers the 6 anchor positions, 4 formats, ranges, hidden pages, restarts,
// per-section formats, odd/even placement, "Page X of Y", live preview,
// persistence across reload, and the PDF preview render path.
//
// Run against a dev server on http://localhost:4321:
//   npx astro dev
//   node scripts/test-page-numbering.cjs

const { chromium } = require('playwright');

const BASE = process.env.ADG_BASE_URL || 'http://localhost:4321';

const TEST_DOC = {
  metadata: {
    title: 'Quarterly Operating Review',
    subtitle: 'Systems, Reliability and Delivery Standards',
    style: 'professional',
    author: 'Operations Office',
    date: 'November 2026',
    headerFooter: {
      showHeader: true,
      headerText: 'Quarterly Operating Review',
      headerAlign: 'right',
      showFooter: true,
      footerText: 'Internal',
      showPageNumbers: true,
      differentFirstPage: false,
    },
  },
  sections: [
    { type: 'heading', level: 1, content: '1. Introduction' },
    {
      type: 'paragraph',
      content:
        'This review covers the operating model, reliability targets, and delivery cadence for the quarter across every product line.',
    },
    { type: 'page_break' },
    { type: 'heading', level: 2, content: '2. Methodology' },
    {
      type: 'paragraph',
      content:
        'Every service is measured against consumer-driven contracts, error budgets, and an explicit change management process.',
    },
    { type: 'page_break' },
    { type: 'heading', level: 2, content: '3. Results' },
    {
      type: 'paragraph',
      content:
        'Availability held above the target, incident recovery time improved, and the release train shipped on schedule each week.',
    },
    { type: 'page_break' },
    { type: 'heading', level: 2, content: '4. Conclusion' },
    {
      type: 'paragraph',
      content:
        'The next quarter focuses on tightening observability and reducing operational toil through automation.',
    },
  ],
};

const STORAGE_PAYLOAD = {
  doc: TEST_DOC,
  rawText: 'Quarterly Operating Review',
  docType: 'report',
  style: 'professional',
  options: { cover: true, toc: true },
  pageSetup: {
    paper: 'a4',
    orientation: 'portrait',
    margins: 'normal',
    marginsMm: { top: 20, right: 20, bottom: 20, left: 20 },
    preset: 'professional',
  },
  updatedAt: Date.now(),
};

let passed = 0;
let failed = 0;

function assert(condition, name, detail) {
  if (condition) {
    console.log(`  PASS: ${name}`);
    passed++;
  } else {
    console.error(`  FAIL: ${name}${detail ? ` -> ${detail}` : ''}`);
    failed++;
  }
}

async function canvasNumbers(page) {
  return page.$$eval('#adg-ed-canvas > .adg-page .adg-pagenum', (els) =>
    els.map((el) => {
      const pageEl = el.closest('.adg-page');
      return {
        text: (el.textContent || '').trim(),
        cls: el.className,
        page: Number(pageEl?.getAttribute('data-page') || 0),
      };
    }),
  );
}

async function totalPages(page) {
  return page.$$eval('#adg-ed-canvas > .adg-page', (els) => els.length);
}

// Front matter = every page before the first page that carries a real heading.
async function frontCount(page) {
  return page.$$eval('#adg-ed-canvas > .adg-page', (els) => {
    const idx = els.findIndex((el) => el.querySelector('.adg-h1, .adg-h2, .adg-h3'));
    return idx < 0 ? 0 : idx;
  });
}

async function openModal(page) {
  await page.click('#adg-ed-pn-settings-btn');
  await page.waitForSelector('#adg-ed-pn-modal:not(.hidden)', { timeout: 4000 });
}

async function applyModal(page) {
  await page.click('#adg-ed-pn-apply');
  await page.waitForSelector('#adg-ed-pn-modal.hidden', { state: 'attached', timeout: 4000 });
  await page.waitForTimeout(350);
}

(async () => {
  console.log('Starting Page Numbering E2E verification...\n');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1400, height: 950 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('pageerror', (err) => consoleErrors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  try {
    await page.goto(`${BASE}/smart-document-studio/editor/`);
    await page.evaluate((payload) => {
      localStorage.setItem('adg-workspace-doc-v1', JSON.stringify(payload));
    }, STORAGE_PAYLOAD);
    await page.reload();
    await page.waitForSelector('#adg-ed-canvas .adg-page', { timeout: 8000 });

    const total = await totalPages(page);
    const front = await frontCount(page);
    assert(total >= 5, `Editor rendered the document (${total} pages, front matter ${front})`);
    assert(front >= 1, `Front matter detected before body content (${front} pages)`);

    // --- 1. Legacy/default behaviour: arabic, bottom-right, body only ---
    console.log('\n-- Default numbering --');
    let nums = await canvasNumbers(page);
    assert(nums.length === total - front, `Numbers on body pages only (${nums.length}/${total - front})`);
    assert(
      nums.every((n) => n.page > front),
      'No page numbers rendered on cover or table of contents',
    );
    assert(
      nums[0] && nums[0].text === '1',
      `First body page is numbered 1 (got "${nums[0] && nums[0].text}")`,
    );
    assert(
      nums[0] && /adg-pn-bottom/.test(nums[0].cls) && /adg-pn-right/.test(nums[0].cls),
      `Default anchor is bottom-right (got "${nums[0] && nums[0].cls}")`,
    );
    assert(
      nums.every((n, i) => n.text === String(i + 1)),
      'Body numbers are sequential from 1',
    );

    // --- 2. Modal + live preview ---
    console.log('\n-- Modal and live preview --');
    await openModal(page);
    assert(await page.isVisible('#adg-ed-pn-modal'), 'Page numbering modal opens from the toolbar');
    const previewChips = await page.$$eval('#adg-pn-preview .adg-pn-chip', (els) =>
      els.map((el) => (el.textContent || '').trim()),
    );
    assert(previewChips.length === total, `Live preview shows one chip per page (${previewChips.length}/${total})`);
    assert(previewChips[front] === '1', `Preview numbers first body page 1 (got "${previewChips[front]}")`);

    // --- 3. Number format (upper roman) ---
    console.log('\n-- Format --');
    await page.click('[data-pn-format="upper-roman"]');
    const romanPreview = await page.$$eval('#adg-pn-preview .adg-pn-chip', (els) =>
      els.map((el) => (el.textContent || '').trim()),
    );
    assert(romanPreview[front] === 'I', `Preview updates to Roman numerals (got "${romanPreview[front]}")`);
    await applyModal(page);
    nums = await canvasNumbers(page);
    assert(nums[0] && nums[0].text === 'I', `Canvas shows Roman numerals (got "${nums[0] && nums[0].text}")`);
    assert(nums[1] && nums[1].text === 'II', `Canvas continues Roman sequence (got "${nums[1] && nums[1].text}")`);

    // --- 4. "Page X of Y" ---
    console.log('\n-- Page X of Y --');
    await openModal(page);
    await page.check('#adg-pn-show-total');
    await applyModal(page);
    nums = await canvasNumbers(page);
    assert(
      nums[0] && /^Page I of \d+$/.test(nums[0].text),
      `Labels render as "Page X of Y" (got "${nums[0] && nums[0].text}")`,
    );
    const ofTotal = Number((nums[0] && nums[0].text.match(/of (\d+)$/) || [])[1]);
    assert(ofTotal === total - front, `"of Y" uses the real numbered range (${ofTotal}/${total - front})`);

    // --- 5. Different odd / even positions ---
    console.log('\n-- Odd / even positions --');
    await openModal(page);
    await page.check('#adg-pn-diff-odd-even');
    await page.selectOption('#adg-pn-odd-pos', 'bottom-right');
    await page.selectOption('#adg-pn-even-pos', 'bottom-left');
    await applyModal(page);
    nums = await canvasNumbers(page);
    assert(/adg-pn-right/.test(nums[0].cls), 'Odd page uses bottom-right anchor');
    assert(/adg-pn-left/.test(nums[1].cls), 'Even page uses bottom-left anchor');

    // --- 6. Hide first numbered page ---
    console.log('\n-- Hide first page --');
    await openModal(page);
    await page.check('#adg-pn-hide-first');
    await applyModal(page);
    nums = await canvasNumbers(page);
    assert(
      nums.every((n) => n.page !== front + 1),
      'First numbered page is hidden',
    );
    assert(
      nums[0] && nums[0].page === front + 2 && /Page II of/.test(nums[0].text),
      `Counter still advances while hidden (got "${nums[0] && nums[0].text}")`,
    );
    await openModal(page);
    await page.uncheck('#adg-pn-hide-first');
    await applyModal(page);

    // --- 7. Hidden specific pages ---
    console.log('\n-- Hidden specific pages --');
    const hiddenPage = front + 2;
    await openModal(page);
    await page.fill('#adg-pn-hidden', String(hiddenPage));
    await applyModal(page);
    nums = await canvasNumbers(page);
    assert(nums.every((n) => n.page !== hiddenPage), `Physical page ${hiddenPage} is hidden`);
    const afterHidden = nums.find((n) => n.page === hiddenPage + 1);
    assert(
      afterHidden && /Page III of/.test(afterHidden.text),
      `Hidden page still advances the counter (got "${afterHidden && afterHidden.text}")`,
    );
    await openModal(page);
    await page.fill('#adg-pn-hidden', '');
    await applyModal(page);

    // --- 8. End page range ---
    console.log('\n-- Page range --');
    await openModal(page);
    await page.fill('#adg-pn-end', String(total - 1));
    await applyModal(page);
    nums = await canvasNumbers(page);
    assert(nums.every((n) => n.page !== total), 'Pages after the range end are not numbered');
    await openModal(page);
    await page.fill('#adg-pn-end', '');
    await applyModal(page);

    // --- 9. Per-section formats + restart ---
    console.log('\n-- Sections: front matter roman + body restart --');
    await openModal(page);
    await page.fill('#adg-pn-start', '1');
    await page.click('#adg-pn-add-section');
    await page.waitForSelector('[data-pn-section="0"]');
    await page.fill('[data-pn-section="0"] [data-pn-sec-start]', '1');
    await page.fill('[data-pn-section="0"] [data-pn-sec-end]', String(front));
    await page.selectOption('[data-pn-section="0"] [data-pn-sec-format]', 'lower-roman');
    await page.selectOption('[data-pn-section="0"] [data-pn-sec-position]', 'top-center');
    await page.click('#adg-pn-add-section');
    await page.waitForSelector('[data-pn-section="1"]');
    await page.fill('[data-pn-section="1"] [data-pn-sec-start]', String(front + 1));
    await page.selectOption('[data-pn-section="1"] [data-pn-sec-format]', 'arabic');
    await page.selectOption('[data-pn-section="1"] [data-pn-sec-position]', 'bottom-right');
    await page.fill('[data-pn-section="1"] [data-pn-sec-restart]', '1');
    await applyModal(page);

    nums = await canvasNumbers(page);
    const cover = nums.find((n) => n.page === 1);
    assert(cover && /^Page i of \d+$/.test(cover.text), `Front matter uses lower roman (got "${cover && cover.text}")`);
    assert(
      cover && /adg-pn-top/.test(cover.cls) && /adg-pn-center/.test(cover.cls),
      'Front matter uses the section position (top center)',
    );
    const firstBody = nums.find((n) => n.page === front + 1);
    assert(
      firstBody && /^Page 1 of \d+$/.test(firstBody.text),
      `Body restarts at 1 with arabic format (got "${firstBody && firstBody.text}")`,
    );
    assert(
      firstBody && /adg-pn-bottom/.test(firstBody.cls) && /adg-pn-right/.test(firstBody.cls),
      'Body uses the section position (bottom right)',
    );

    // --- 10. Persistence across reload ---
    console.log('\n-- Persistence --');
    await page.reload();
    await page.waitForSelector('#adg-ed-canvas .adg-page', { timeout: 8000 });
    const stored = await page.evaluate(() => {
      const payload = JSON.parse(localStorage.getItem('adg-workspace-doc-v1') || '{}');
      return payload.doc?.metadata?.pageNumbers || null;
    });
    assert(!!stored && stored.enabled === true, 'Page-number options persisted to storage');
    assert(!!stored && Array.isArray(stored.sections) && stored.sections.length === 2, 'Both custom sections persisted');
    nums = await canvasNumbers(page);
    const coverAfter = nums.find((n) => n.page === 1);
    assert(
      coverAfter && /^Page i of \d+$/.test(coverAfter.text),
      `Numbering survives reload (got "${coverAfter && coverAfter.text}")`,
    );

    // --- 11. PDF preview render path ---
    console.log('\n-- PDF preview --');
    await page.click('#adg-ed-preview');
    await page.waitForSelector('#adg-ed-pdf.open', { timeout: 6000 });
    await page.waitForTimeout(400);
    const pdfNums = await page.$$eval('#adg-ed-pdf-pages .adg-pagenum', (els) =>
      els.map((el) => (el.textContent || '').trim()),
    );
    assert(
      pdfNums.length === total,
      `PDF preview numbers every page in the range (${pdfNums.length}/${total})`,
    );
    assert(
      /^Page i of \d+$/.test(pdfNums[0] || '') && /^Page 1 of \d+$/.test(pdfNums[front] || ''),
      `PDF preview matches canvas labels (got "${pdfNums[0]}" and "${pdfNums[front]}")`,
    );
    await page.click('#adg-ed-pdf-back');
    await page.waitForTimeout(200);

    // --- 12. Workspace reading view ---
    console.log('\n-- Workspace --');
    await page.goto(`${BASE}/smart-document-studio/workspace/`);
    await page.waitForSelector('#adg-ws-preview .adg-page', { timeout: 8000 });
    await page.waitForTimeout(400);
    const wsNums = await page.$$eval('#adg-ws-preview .adg-pagenum', (els) => els.length);
    assert(wsNums === total, `Workspace renders the same numbering (${wsNums}/${total})`);

    // --- 13. No runtime errors ---
    console.log('\n-- Runtime --');
    const realErrors = consoleErrors.filter(
      (e) => !/favicon|net::ERR|Failed to load resource|supabase|ResizeObserver/i.test(e),
    );
    assert(realErrors.length === 0, `No runtime console errors (${realErrors.length})`, realErrors.slice(0, 3).join(' | '));
  } catch (err) {
    console.error('\nFATAL:', err);
    failed++;
  } finally {
    await browser.close();
  }

  console.log(`\nPage Numbering verification: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
