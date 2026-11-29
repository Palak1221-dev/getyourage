// E2E verification for Editor Toolbar and Sidebar Refinement
const { chromium } = require('playwright');

const BASE = process.env.ADG_BASE_URL || 'http://localhost:4321';

const TEST_DOC = {
  metadata: {
    title: 'Operating Cadence & Engineering Standards',
    subtitle: 'Technical Strategy & Typographic Standards',
    style: 'professional',
    author: 'Principal Architect',
    date: 'November 2026',
    headerFooter: {
      showHeader: true,
      headerText: 'Operating Cadence & Standards',
      headerAlign: 'right',
      showFooter: true,
      footerText: 'Internal Use Only',
      showPageNumbers: true,
      differentFirstPage: false,
    },
    pageNumbers: {
      enabled: true,
      position: 'bottom-right',
      format: 'arabic',
      startNumber: 1,
      hideFirstPage: false,
      showOfTotal: false,
    },
  },
  sections: [
    { type: 'heading', level: 1, content: '1. Executive Architecture Overview' },
    {
      type: 'paragraph',
      content:
        'This publication establishes clear typographic hierarchy, consistent vertical rhythm, and resilient document layout across digital reading and print output.',
    },
    { type: 'heading', level: 2, content: '1.1 Principles of Typographic Layout' },
    {
      type: 'paragraph',
      content:
        'Typefaces should balance readability with distinct aesthetic structure. Headings command authority, while body copy sustains comfortable extended reading.',
    },
  ],
};

const payload = {
  doc: TEST_DOC,
  rawText: 'Operating Cadence & Engineering Standards',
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

let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  PASS: ${name}${detail ? ` (${detail})` : ''}`);
  } else {
    failed++;
    console.log(`  FAIL: ${name}${detail ? ` (${detail})` : ''}`);
  }
}

async function seed(page) {
  await page.goto(`${BASE}/smart-document-studio/editor/`);
  await page.evaluate((p) => localStorage.setItem('adg-workspace-doc-v1', JSON.stringify(p)), payload);
  await page.reload();
  await page.waitForSelector('#adg-ed-canvas .adg-page', { timeout: 15000 });
  await page.waitForTimeout(300);
}

(async () => {
  console.log('Starting Editor Toolbar & Sidebar Refinement E2E verification...\n');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await context.newPage();
  const errors = [];

  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/favicon|net::ERR|Failed to load resource|supabase|ResizeObserver/i.test(m.text())) {
      errors.push(m.text());
    }
  });

  await seed(page);

  // ---------------------------------------------------------------------------
  // 1. Inspect button removed from top header
  // ---------------------------------------------------------------------------
  console.log('-- 1. Top Header Inspector Verification --');
  const topInspectorBtn = await page.$('#adg-ed-inspector-toggle');
  check('Inspect/Inspector button is completely absent from top header', !topInspectorBtn);

  // ---------------------------------------------------------------------------
  // 2. Left sidebar tabs: Pages, Outline, Inspector
  // ---------------------------------------------------------------------------
  console.log('\n-- 2. Left Sidebar Tabs Verification --');
  const pagesTab = await page.$('#adg-ed-tab-pages');
  const outlineTab = await page.$('#adg-ed-tab-outline');
  const inspectorTab = await page.$('#adg-ed-tab-inspector');

  check('Pages tab exists in left sidebar', !!pagesTab);
  check('Outline tab exists in left sidebar', !!outlineTab);
  check('Inspector tab exists in left sidebar', !!inspectorTab);

  const inspTabText = await inspectorTab.innerText();
  check('Inspector tab is clearly labeled "Inspector"', /Inspector/i.test(inspTabText));

  // Switching sidebar to Inspector
  await inspectorTab.click();
  await page.waitForTimeout(150);
  const isInspectorVisible = await page.$eval('#adg-ed-inspector', (el) => el.style.display !== 'none');
  check('Clicking Inspector tab displays the inspector panel', isInspectorVisible);

  // Switch back to Pages tab
  await pagesTab.click();
  await page.waitForTimeout(150);
  const isThumbsVisible = await page.$eval('#adg-ed-thumbs', (el) => el.style.display !== 'none');
  check('Clicking Pages tab displays thumbnails panel', isThumbsVisible);

  // ---------------------------------------------------------------------------
  // 3. Document Layout toolbar group
  // ---------------------------------------------------------------------------
  console.log('\n-- 3. Document Layout Toolbar Group --');
  const docLayoutGroup = await page.$('.adg-fmt-group[aria-label="Document layout"]');
  check('Dedicated Document Layout toolbar group exists', !!docLayoutGroup);

  const hfBtn = await page.$('#adg-ed-hf-btn');
  check('Header & Footer button exists in toolbar', !!hfBtn);

  const pnBtn = await page.$('#adg-ed-pn-settings-btn');
  check('Prominent Page Numbers button exists in toolbar', !!pnBtn);

  const coverBtn = await page.$('#adg-ed-toggle-cover');
  check('Cover toggle exists in Document Layout group', !!coverBtn);

  const tocBtn = await page.$('#adg-ed-toggle-toc');
  check('TOC toggle exists in Document Layout group', !!tocBtn);

  const breakBtn = await page.$('#adg-ed-insert-pagebreak');
  check('Page Break exists in Document Layout group', !!breakBtn);

  // Header & Footer button opens Inspector Headers & Footers
  await hfBtn.click();
  await page.waitForTimeout(200);
  const isInspActiveAfterHfClick = await page.$eval('#adg-ed-tab-inspector', (el) => el.classList.contains('active'));
  check('Clicking Header & Footer button opens Inspector sidebar', isInspActiveAfterHfClick);

  const hasHfCardInInsp = await page.$eval('#adg-ed-inspector', (el) => /Headers & Footers/i.test(el.innerText));
  check('Inspector displays Headers & Footers card', hasHfCardInInsp);

  // ---------------------------------------------------------------------------
  // 4. Page Numbers Dedicated Settings Panel
  // ---------------------------------------------------------------------------
  console.log('\n-- 4. Dedicated Page Numbers Settings Panel --');
  await pnBtn.click();
  await page.waitForTimeout(200);

  const pnModal = await page.$('#adg-ed-pn-modal');
  const isPnModalOpen = pnModal && !(await pnModal.evaluate((el) => el.classList.contains('hidden')));
  check('Page Numbers button opens dedicated settings modal', isPnModalOpen);

  // Check positions
  const posPills = await page.$$eval('#adg-pn-position-group [data-pn-position]', (els) =>
    els.map((e) => e.getAttribute('data-pn-position'))
  );
  check('Position options present (6 anchors)', posPills.length === 6, posPills.join(', '));

  // Check numbering range
  const hasRangeInputs = (await page.$('#adg-pn-start')) && (await page.$('#adg-pn-end'));
  check('Numbering range inputs present (From & To)', !!hasRangeInputs);

  // Check starting number
  const startNumInput = await page.$('#adg-pn-start-num');
  check('Starting number input present (#adg-pn-start-num)', !!startNumInput);

  // Check Roman numerals formats
  const fmtPills = await page.$$eval('#adg-pn-format-group [data-pn-format]', (els) =>
    els.map((e) => e.getAttribute('data-pn-format'))
  );
  check(
    'Roman numerals options present (lower & upper)',
    fmtPills.includes('lower-roman') && fmtPills.includes('upper-roman')
  );

  // Check hide-first-page option
  const hideFirstCheck = await page.$('#adg-pn-hide-first');
  check('Hide first page option present', !!hideFirstCheck);

  // Check Page X of Y option
  const showTotalCheck = await page.$('#adg-pn-show-total');
  check('"Page X of Y" option present', !!showTotalCheck);

  // Close modal with Cancel or Escape
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  const isPnModalClosed = await page.$eval('#adg-ed-pn-modal', (el) => el.classList.contains('hidden'));
  check('Escape key closes Page Numbers modal', isPnModalClosed);

  // ---------------------------------------------------------------------------
  // 5. Text Formatting Controls Separation
  // ---------------------------------------------------------------------------
  console.log('\n-- 5. Text Formatting Controls Separation --');
  const fontStyleGroup = await page.$('.adg-fmt-group[aria-label="Font and character style"]');
  check('Text character style group is clearly separated', !!fontStyleGroup);

  const paraStyleGroup = await page.$('.adg-fmt-group[aria-label="Paragraph and block style"]');
  check('Paragraph & block style group is clearly separated', !!paraStyleGroup);

  const insertGroup = await page.$('.adg-fmt-group[aria-label="Insert elements"]');
  check('Content insert group is separated from document layout', !!insertGroup);

  // ---------------------------------------------------------------------------
  // 6. Runtime Console Errors
  // ---------------------------------------------------------------------------
  console.log('\n-- 6. Runtime Console Health --');
  check('Zero unexpected runtime console errors', errors.length === 0, `${errors.length} error(s)`);

  console.log(`\nToolbar & Sidebar Refinement Verification: ${passed} passed, ${failed} failed`);
  await browser.close();
  process.exit(failed > 0 ? 1 : 0);
})();
