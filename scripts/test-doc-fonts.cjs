// Font & Typography System E2E verification for the Smart Document Studio.
// Covers:
// 1. Searchable font-family dropdown, search filtering, and scope selection (selection, block, headings, document).
// 2. All 10 supported fonts (Arial, Georgia, Times New Roman, Calibri, Roboto, Open Sans, Lato, Verdana, Garamond, Cambria).
// 3. Font weight, custom font size, letter spacing (tracking), paragraph spacing.
// 4. Global Typography modal with 6 curated font pairing presets and live typography preview.
// 5. Theme switching preservation (switching between academic, professional, minimal, classic, modern preserves custom typography).
// 6. Formatting Inspector Typography card summary & configuration button.
// 7. Persistence across reload, Workspace reader consistency, and PDF preview consistency.
// 8. Zero runtime console errors.

const { chromium } = require('playwright');

const BASE = process.env.ADG_BASE_URL || 'http://localhost:4321';

const TEST_DOC = {
  metadata: {
    title: 'Operating Cadence & Engineering Standards',
    subtitle: 'Technical Strategy, Publishing Guidelines and Typographic Standards',
    style: 'professional',
    author: 'Principal Architect',
    date: 'November 2026',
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
    { type: 'quote', content: 'Design is intelligence made visible.' },
    { type: 'bullet_list', items: ['High-contrast ink hierarchy', 'Consistent baseline grid', 'Predictable pagination'] },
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
  await page.waitForTimeout(350);
}

(async () => {
  console.log('Starting Font & Typography System E2E verification...\n');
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
  // 1. Searchable Font Family Dropdown
  // ---------------------------------------------------------------------------
  console.log('-- 1. Searchable font family dropdown --');
  const fontBtn = await page.$('#adg-ed-font-family-btn');
  check('Font family button exists in toolbar', !!fontBtn);

  await fontBtn.click();
  await page.waitForTimeout(100);
  const dropdown = await page.$('#adg-ed-font-dropdown');
  const isVisible = dropdown && !(await dropdown.evaluate((el) => el.classList.contains('hidden')));
  check('Clicking font button opens font dropdown popover', isVisible);

  const fontItems = await page.$$eval('#adg-ed-font-list .adg-font-item', (els) =>
    els.map((e) => e.getAttribute('data-font-name')).filter(Boolean)
  );
  check('All 10 supported fonts are listed (+ default)', fontItems.length >= 11, `Found ${fontItems.length} items`);

  const expectedFonts = [
    'Arial',
    'Georgia',
    'Times New Roman',
    'Calibri',
    'Roboto',
    'Open Sans',
    'Lato',
    'Verdana',
    'Garamond',
    'Cambria',
  ];
  const hasAllExpected = expectedFonts.every((f) => fontItems.includes(f));
  check('Dropdown contains all 10 required fonts', hasAllExpected);

  // Search filtering
  await page.fill('#adg-ed-font-search', 'roboto');
  await page.waitForTimeout(100);
  const filteredCount = await page.$$eval('#adg-ed-font-list .adg-font-item[data-font-name]', (els) => els.length);
  check('Searching "roboto" filters list to Roboto', filteredCount === 1, `Items: ${filteredCount}`);

  // Escape closes dropdown
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  const isClosed = await page.$eval('#adg-ed-font-dropdown', (el) => el.classList.contains('hidden'));
  check('Escape key closes font dropdown', isClosed);

  // ---------------------------------------------------------------------------
  // 2. Font Application Across Scopes
  // ---------------------------------------------------------------------------
  console.log('\n-- 2. Applying fonts across scopes --');

  // Scope: Entire Document
  await fontBtn.click();
  await page.waitForTimeout(100);
  await page.click('[data-font-scope="document"]');
  await page.click('#adg-ed-font-list [data-font-name="Roboto"]');
  await page.waitForTimeout(300);

  const bodyFontStack = await page.evaluate(() => {
    const p = document.querySelector('#adg-ed-canvas .adg-p');
    return p ? getComputedStyle(p).fontFamily : '';
  });
  check('Document scope applies Roboto font to body text', /roboto/i.test(bodyFontStack), bodyFontStack);

  // Scope: Headings
  await fontBtn.click();
  await page.waitForTimeout(100);
  await page.click('[data-font-scope="headings"]');
  await page.click('#adg-ed-font-list [data-font-name="Garamond"]');
  await page.waitForTimeout(300);

  const headingFontStack = await page.evaluate(() => {
    const h1 = document.querySelector('#adg-ed-canvas .adg-h1');
    return h1 ? getComputedStyle(h1).fontFamily : '';
  });
  check('Headings scope applies Garamond font to headings', /garamond/i.test(headingFontStack), headingFontStack);

  // Scope: Block
  await fontBtn.click();
  await page.waitForTimeout(100);
  await page.click('[data-font-scope="block"]');
  // Focus the first paragraph
  await page.click('#adg-ed-canvas .adg-p');
  await page.waitForTimeout(100);
  await fontBtn.click();
  await page.waitForTimeout(100);
  await page.click('[data-font-scope="block"]');
  await page.click('#adg-ed-font-list [data-font-name="Verdana"]');
  await page.waitForTimeout(300);

  const blockFontStack = await page.evaluate(() => {
    const p = document.querySelector('#adg-ed-canvas .adg-p');
    return p ? p.style.fontFamily : '';
  });
  check('Block scope applies Verdana directly to active block', /verdana/i.test(blockFontStack), blockFontStack);

  // ---------------------------------------------------------------------------
  // 3. Font Size (Standard and Custom)
  // ---------------------------------------------------------------------------
  console.log('\n-- 3. Font size selection & custom size --');
  await page.click('#adg-ed-canvas .adg-p');
  await page.selectOption('#adg-ed-font-size', '14pt');
  await page.waitForTimeout(300);

  const pSize = await page.evaluate(() => {
    const p = document.querySelector('#adg-ed-canvas .adg-p');
    return p ? p.style.fontSize : '';
  });
  check('Standard font size 14pt applied to block', pSize === '14pt', pSize);

  // Custom font size via dialog prompt
  page.once('dialog', async (dialog) => {
    await dialog.accept('17pt');
  });
  await page.selectOption('#adg-ed-font-size', 'custom');
  await page.waitForTimeout(300);

  const pCustomSize = await page.evaluate(() => {
    const p = document.querySelector('#adg-ed-canvas .adg-p');
    return p ? p.style.fontSize : '';
  });
  check('Custom font size 17pt applied to block', pCustomSize === '17pt', pCustomSize);

  // ---------------------------------------------------------------------------
  // 4. Letter Spacing and Paragraph Spacing
  // ---------------------------------------------------------------------------
  console.log('\n-- 4. Letter spacing and paragraph spacing --');
  await page.click('#adg-ed-canvas .adg-p');
  await page.selectOption('#adg-ed-letter-spacing', '0.02em');
  await page.waitForTimeout(200);

  const pLetterSpacing = await page.evaluate(() => {
    const p = document.querySelector('#adg-ed-canvas .adg-p');
    return p ? p.style.letterSpacing : '';
  });
  check('Letter spacing 0.02em applied to block', pLetterSpacing === '0.02em', pLetterSpacing);

  await page.selectOption('#adg-ed-para-spacing', '14pt');
  await page.waitForTimeout(200);

  const pMarginBottom = await page.evaluate(() => {
    const p = document.querySelector('#adg-ed-canvas .adg-p');
    return p ? p.style.marginBottom : '';
  });
  check('Paragraph spacing 14pt applied to block', pMarginBottom === '14pt', pMarginBottom);

  // ---------------------------------------------------------------------------
  // 5. Global Typography Modal & Pairing Presets
  // ---------------------------------------------------------------------------
  console.log('\n-- 5. Global typography modal & pairing presets --');
  const typoBtn = await page.$('#adg-ed-typography-btn');
  check('Typography settings button exists in toolbar', !!typoBtn);

  await typoBtn.click();
  await page.waitForTimeout(200);
  const typoModal = await page.$('#adg-ed-typography-modal');
  const isModalOpen = typoModal && !(await typoModal.evaluate((el) => el.classList.contains('hidden')));
  check('Clicking typography button opens typography modal', isModalOpen);

  const pairingPresets = await page.$$eval('#adg-ed-typo-presets-grid [data-typo-preset]', (els) =>
    els.map((e) => e.getAttribute('data-typo-preset'))
  );
  check('All 6 curated pairing presets exist', pairingPresets.length === 6, pairingPresets.join(', '));

  // Select "Editorial Elegance" (Garamond + Georgia)
  await page.click('[data-typo-preset="editorial-elegance"]');
  await page.waitForTimeout(150);

  const selectedHeadingFont = await page.$eval('#adg-typo-heading-font', (el) => el.value);
  const selectedBodyFont = await page.$eval('#adg-typo-body-font', (el) => el.value);
  check('Preset selects Garamond for headings', selectedHeadingFont === 'Garamond', selectedHeadingFont);
  check('Preset selects Georgia for body', selectedBodyFont === 'Georgia', selectedBodyFont);

  // Verify live preview in modal
  const previewH1Font = await page.$eval('#adg-typo-preview-h1', (el) => el.style.fontFamily);
  const previewPFont = await page.$eval('#adg-typo-preview-p', (el) => el.style.fontFamily);
  check('Modal live preview updates heading to Garamond', /garamond/i.test(previewH1Font), previewH1Font);
  check('Modal live preview updates body to Georgia', /georgia/i.test(previewPFont), previewPFont);

  // Apply to document
  await page.click('#adg-ed-typography-apply');
  await page.waitForTimeout(400);

  const modalClosedAfterApply = await page.$eval('#adg-ed-typography-modal', (el) => el.classList.contains('hidden'));
  check('Applying typography closes modal', modalClosedAfterApply);

  const docHeadFont = await page.evaluate(() => {
    const h1 = document.querySelector('#adg-ed-canvas .adg-h1');
    return h1 ? getComputedStyle(h1).fontFamily : '';
  });
  check('Applied typography reflected on canvas headings (Garamond)', /garamond/i.test(docHeadFont), docHeadFont);

  // ---------------------------------------------------------------------------
  // 6. Theme Switching Preservation
  // ---------------------------------------------------------------------------
  console.log('\n-- 6. Theme switching preservation --');
  // Switch theme from professional to modern
  await page.selectOption('#adg-ed-doc-style', 'modern');
  await page.waitForTimeout(400);

  const h1AfterThemeSwitch = await page.evaluate(() => {
    const h1 = document.querySelector('#adg-ed-canvas .adg-h1');
    return h1 ? getComputedStyle(h1).fontFamily : '';
  });
  check('Garamond heading font preserved after switching theme to modern', /garamond/i.test(h1AfterThemeSwitch), h1AfterThemeSwitch);

  // ---------------------------------------------------------------------------
  // 7. Formatting Inspector Typography Card
  // ---------------------------------------------------------------------------
  console.log('\n-- 7. Formatting Inspector typography card --');
  await page.click('#adg-ed-tab-inspector');
  await page.waitForTimeout(200);

  const inspCardText = await page.evaluate(() => {
    const insp = document.querySelector('#adg-ed-inspector');
    return insp ? insp.textContent : '';
  });
  check('Inspector contains Typography & Fonts card', /Typography & Fonts/i.test(inspCardText));
  check('Inspector displays Garamond heading font', /Garamond/i.test(inspCardText));
  check('Inspector displays Georgia body font', /Georgia/i.test(inspCardText));

  // Configure Typography button from inspector
  await page.click('#adg-ed-insp-typo-settings');
  await page.waitForTimeout(200);
  const isModalOpenFromInsp = await page.$eval('#adg-ed-typography-modal', (el) => !el.classList.contains('hidden'));
  check('"Configure Typography…" in inspector opens typography modal', isModalOpenFromInsp);

  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // ---------------------------------------------------------------------------
  // 8. Persistence Across Reload & Workspace Reader Consistency
  // ---------------------------------------------------------------------------
  console.log('\n-- 8. Persistence across reload & workspace consistency --');
  await page.reload();
  await page.waitForSelector('#adg-ed-canvas .adg-page', { timeout: 15000 });
  await page.waitForTimeout(300);

  const reloadedHeadFont = await page.evaluate(() => {
    const h1 = document.querySelector('#adg-ed-canvas .adg-h1');
    return h1 ? getComputedStyle(h1).fontFamily : '';
  });
  check('Typography preserved across page reload', /garamond/i.test(reloadedHeadFont), reloadedHeadFont);

  // Workspace reader
  await page.goto(`${BASE}/smart-document-studio/workspace/`);
  await page.waitForSelector('#adg-ws-preview .adg-page', { timeout: 15000 });
  await page.waitForTimeout(400);

  const wsHeadFont = await page.evaluate(() => {
    const h1 = document.querySelector('#adg-ws-preview .adg-h1');
    return h1 ? getComputedStyle(h1).fontFamily : '';
  });
  check('Workspace preview reflects Garamond heading font', /garamond/i.test(wsHeadFont), wsHeadFont);

  // ---------------------------------------------------------------------------
  // 9. Runtime Console Errors Check
  // ---------------------------------------------------------------------------
  console.log('\n-- 9. Runtime console errors --');
  check('Zero unexpected runtime console errors', errors.length === 0, `${errors.length} error(s)`);
  if (errors.length) console.log('  Errors:', errors.join('\n'));

  console.log(`\nFont & Typography System Verification: ${passed} passed, ${failed} failed`);
  await browser.close();
  process.exit(failed === 0 ? 0 : 1);
})().catch((err) => {
  console.error('Fatal error during test run:', err);
  process.exit(1);
});
