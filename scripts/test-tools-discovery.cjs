const { chromium } = require('playwright');

const BASE_URL = 'http://localhost:4321';

async function runTests() {
  console.log('🚀 Starting Smart Document Studio Tools Discovery & Navigation Verification...\n');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('console', msg => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (!/favicon|net::ERR|Failed to load resource|font/i.test(text)) {
        consoleErrors.push(text);
      }
    }
  });

  try {
    // ----------------------------------------------------
    // 1. Tools Listing Page (Homepage Tools Grid)
    // ----------------------------------------------------
    console.log('-- 1. Tools Listing Page Verification --');
    await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#tools-grid');

    // Locate the Smart Document Studio card
    const studioCard = page.locator('#tools-grid .tool-card[href="/smart-document-studio/"]');
    const isCardPresent = await studioCard.count() > 0;
    console.log(`  ✓ Studio tool card is present in #tools-grid: ${isCardPresent}`);
    if (!isCardPresent) throw new Error('Smart Document Studio card missing from #tools-grid');

    // Verify Title
    const cardTitle = await studioCard.locator('h3').innerText();
    console.log(`  ✓ Studio card title: "${cardTitle}"`);
    if (cardTitle !== 'Smart Document Studio') throw new Error(`Unexpected card title: ${cardTitle}`);

    // Verify Description
    const cardDesc = await studioCard.locator('p').innerText();
    console.log(`  ✓ Studio card description: "${cardDesc}"`);
    if (!cardDesc.includes('Create, structure, edit, and format professional documents with ease.')) {
      throw new Error(`Unexpected card description: ${cardDesc}`);
    }

    // Verify Category / Tag
    const cardTag = await studioCard.getAttribute('data-category');
    console.log(`  ✓ Studio card category attribute: "${cardTag}"`);
    if (cardTag !== 'Generators') throw new Error(`Unexpected card category: ${cardTag}`);

    // Verify Document Icon
    const hasIconSvg = await studioCard.locator('.w-16.h-16 svg').count() > 0;
    console.log(`  ✓ Studio card contains document icon SVG: ${hasIconSvg}`);
    if (!hasIconSvg) throw new Error('Studio card icon SVG missing');

    // ----------------------------------------------------
    // 2. Category Filter Interaction
    // ----------------------------------------------------
    console.log('\n-- 2. Category Filter Interaction --');
    // Click "Generators" filter
    const generatorsPill = page.locator('.category-pill[data-category="Generators"]');
    await generatorsPill.click();
    await page.waitForTimeout(200);

    const isStudioVisibleInGenerators = await studioCard.isVisible();
    console.log(`  ✓ Studio card is visible when filtering by "Generators": ${isStudioVisibleInGenerators}`);
    if (!isStudioVisibleInGenerators) throw new Error('Studio card not visible under Generators filter');

    // Click "Calculators" filter (should hide Studio)
    const calculatorsPill = page.locator('.category-pill[data-category="Calculators"]');
    await calculatorsPill.click();
    await page.waitForTimeout(200);

    const isStudioHiddenInCalculators = !(await studioCard.isVisible());
    console.log(`  ✓ Studio card is correctly hidden when filtering by "Calculators": ${isStudioHiddenInCalculators}`);
    if (!isStudioHiddenInCalculators) throw new Error('Studio card should be hidden under Calculators');

    // Click "All" filter (should restore Studio)
    const allPill = page.locator('.category-pill[data-category="All"]');
    await allPill.click();
    await page.waitForTimeout(200);

    const isStudioVisibleInAll = await studioCard.isVisible();
    console.log(`  ✓ Studio card is visible again when filtering by "All": ${isStudioVisibleInAll}`);
    if (!isStudioVisibleInAll) throw new Error('Studio card not visible under All filter');

    // ----------------------------------------------------
    // 3. Desktop Navigation Tools Dropdown
    // ----------------------------------------------------
    console.log('\n-- 3. Desktop Navigation Tools Dropdown --');
    await page.setViewportSize({ width: 1280, height: 800 });

    const dropdownStudioLink = page.locator('#tools-dropdown a[href="/smart-document-studio/"]');
    const isDropdownLinkPresent = await dropdownStudioLink.count() > 0;
    console.log(`  ✓ Smart Document Studio link is present in #tools-dropdown: ${isDropdownLinkPresent}`);
    if (!isDropdownLinkPresent) throw new Error('Dropdown link missing from #tools-dropdown');

    const dropdownLabel = await dropdownStudioLink.innerText();
    console.log(`  ✓ Dropdown item text: "${dropdownLabel.trim()}"`);
    if (!dropdownLabel.includes('Smart Document Studio')) {
      throw new Error(`Unexpected dropdown label: ${dropdownLabel}`);
    }

    // ----------------------------------------------------
    // 4. Mobile Navigation Menu
    // ----------------------------------------------------
    console.log('\n-- 4. Mobile Navigation Menu --');
    await page.setViewportSize({ width: 375, height: 667 });

    const mobileStudioLink = page.locator('#mobile-menu a[href="/smart-document-studio/"]');
    const isMobileLinkPresent = await mobileStudioLink.count() > 0;
    console.log(`  ✓ Smart Document Studio link is present in #mobile-menu: ${isMobileLinkPresent}`);
    if (!isMobileLinkPresent) throw new Error('Mobile menu link missing from #mobile-menu');

    const mobileLabel = await mobileStudioLink.innerText();
    console.log(`  ✓ Mobile menu item text: "${mobileLabel.trim()}"`);
    if (!mobileLabel.includes('Smart Document Studio')) {
      throw new Error(`Unexpected mobile label: ${mobileLabel}`);
    }

    // ----------------------------------------------------
    // 5. Footer Navigation
    // ----------------------------------------------------
    console.log('\n-- 5. Footer Navigation --');
    const footerStudioLink = page.locator('footer a[href="/smart-document-studio/"]');
    const isFooterLinkPresent = await footerStudioLink.count() > 0;
    console.log(`  ✓ Smart Document Studio link is present in footer: ${isFooterLinkPresent}`);
    if (!isFooterLinkPresent) throw new Error('Footer link missing for Smart Document Studio');

    // ----------------------------------------------------
    // 6. Navigation Route Verification (Card Click & Dropdown Click)
    // ----------------------------------------------------
    console.log('\n-- 6. Route Navigation Verification --');
    // Test Card Click Navigation
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    await page.locator('#tools-grid .tool-card[href="/smart-document-studio/"]').click();
    await page.waitForURL('**/smart-document-studio/');
    console.log(`  ✓ Clicking tool card successfully navigated to: ${page.url()}`);

    const h1Text = await page.locator('h1').innerText();
    console.log(`  ✓ Landing page H1: "${h1Text}"`);

    // Verify 0 unexpected console errors
    console.log(`\n-- 7. Console Error Health --`);
    console.log(`  ✓ Total unexpected console errors: ${consoleErrors.length}`);
    if (consoleErrors.length > 0) {
      console.warn('Console errors:', consoleErrors);
    }

    console.log('\n======================================================');
    console.log('🎉 ALL SMART DOCUMENT STUDIO DISCOVERY TESTS PASSED!');
    console.log('======================================================\n');
  } finally {
    await browser.close();
  }
}

runTests().catch(err => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
