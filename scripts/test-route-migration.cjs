// @ts-check
const { chromium } = require('playwright');
const assert = require('assert');

const BASE = 'http://localhost:4321';

async function run() {
  console.log('====================================================');
  console.log('  TESTING URL ROUTE MIGRATION: /smart-document-studio/');
  console.log('====================================================\n');

  // 1. Direct HTTP 301 Redirect Check using fetch (redirect: 'manual')
  console.log('-- 1. HTTP 301 Redirect Headers Check --');
  
  const testRoutes = [
    { from: '/ai-document-generator/', expectedTarget: '/smart-document-studio/' },
    { from: '/ai-document-generator/workspace/', expectedTarget: '/smart-document-studio/workspace/' },
    { from: '/ai-document-generator/editor/', expectedTarget: '/smart-document-studio/editor/' },
  ];

  for (const r of testRoutes) {
    const res = await fetch(`${BASE}${r.from}`, { redirect: 'manual' });
    console.log(`Checking ${r.from}: Status ${res.status}`);
    assert(
      res.status === 301 || res.status === 302,
      `Expected 301/302 redirect from ${r.from}, got ${res.status}`
    );
    const location = res.headers.get('location');
    console.log(`  Location header: ${location}`);
    assert(
      location && location.includes(r.expectedTarget),
      `Expected Location to contain ${r.expectedTarget}, got ${location}`
    );
  }
  console.log('✓ All 3 legacy routes correctly return 301/302 redirect to /smart-document-studio/');

  // 2. Direct HTTP 200 OK Check for New Routes
  console.log('\n-- 2. New Route HTTP 200 Status Check --');
  const newRoutes = [
    '/smart-document-studio/',
    '/smart-document-studio/workspace/',
    '/smart-document-studio/editor/',
  ];

  for (const nr of newRoutes) {
    const res = await fetch(`${BASE}${nr}`);
    console.log(`Checking ${nr}: Status ${res.status}`);
    assert.strictEqual(res.status, 200, `Expected 200 OK for ${nr}`);
  }
  console.log('✓ All 3 new routes return 200 OK');

  // 3. Playwright Browser Navigation & DOM Assertions
  console.log('\n-- 3. Browser Navigation & Schema Verification --');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('console', msg => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (!text.includes('favicon.ico') && !text.includes('404')) {
        consoleErrors.push(text);
      }
    }
  });
  page.on('pageerror', err => {
    consoleErrors.push(err.message);
  });

  // Navigate to legacy URL and verify browser redirection
  console.log('Navigating to legacy URL in browser: /ai-document-generator/');
  await page.goto(`${BASE}/ai-document-generator/`, { waitUntil: 'networkidle' });
  const finalUrl = page.url();
  console.log(`Final URL reached: ${finalUrl}`);
  assert(
    finalUrl.includes('/smart-document-studio/'),
    `Expected browser to end up at /smart-document-studio/, got ${finalUrl}`
  );
  console.log('✓ Browser seamlessly followed redirect to /smart-document-studio/');

  // Verify page title
  const pageTitle = await page.title();
  console.log(`Page title: ${pageTitle}`);
  assert(pageTitle.includes('Smart Document Studio'), 'Page title mentions Smart Document Studio');

  // Verify DocHeader workflow navigation links
  const stepLinks = await page.$$eval('.adg-hd-steps a', els => els.map(a => a.getAttribute('href')));
  console.log('DocHeader step links:', stepLinks);
  assert(stepLinks[0] === '/smart-document-studio/', `Step 1 should link to /smart-document-studio/, got ${stepLinks[0]}`);
  assert(stepLinks[1] === '/smart-document-studio/workspace/', `Step 2 should link to /smart-document-studio/workspace/, got ${stepLinks[1]}`);
  assert(stepLinks[2] === '/smart-document-studio/editor/', `Step 3 should link to /smart-document-studio/editor/, got ${stepLinks[2]}`);
  console.log('✓ DocHeader step links all point to /smart-document-studio/*');

  // Verify brand link
  const brandHref = await page.$eval('.adg-hd-brand', el => el.getAttribute('href'));
  assert.strictEqual(brandHref, '/smart-document-studio/', `Brand link must point to /smart-document-studio/, got ${brandHref}`);
  console.log('✓ DocHeader brand logo links to /smart-document-studio/');

  // Verify JSON-LD schemas
  const schemas = await page.$$eval('script[type="application/ld+json"]', els => els.map(e => {
    try { return JSON.parse(e.textContent || '{}'); } catch { return {}; }
  }));
  const breadcrumb = schemas.find(s => s['@type'] === 'BreadcrumbList');
  const webApp = schemas.find(s => s['@type'] === 'WebApplication');

  assert(breadcrumb, 'BreadcrumbList JSON-LD schema found');
  const studioItem = breadcrumb.itemListElement.find(i => i.name === 'Smart Document Studio');
  assert(studioItem && studioItem.item === 'https://tooltails.com/smart-document-studio/', `Breadcrumb item URL must be https://tooltails.com/smart-document-studio/, got ${studioItem?.item}`);

  assert(webApp, 'WebApplication JSON-LD schema found');
  assert(webApp.url === 'https://tooltails.com/smart-document-studio/', `WebApplication url must be https://tooltails.com/smart-document-studio/, got ${webApp.url}`);
  console.log('✓ JSON-LD BreadcrumbList and WebApplication schemas point to https://tooltails.com/smart-document-studio/');

  // 4. Verify Homepage and Global Header
  console.log('\n-- 4. Global Navigation & Tool Link Checks --');
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });

  // Check homepage card
  const studioCardHref = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('a'));
    const studioCard = cards.find(a => a.textContent.includes('Smart Document Studio'));
    return studioCard ? studioCard.getAttribute('href') : null;
  });
  console.log('Homepage Studio card href:', studioCardHref);
  assert.strictEqual(studioCardHref, '/smart-document-studio/', `Homepage card must link to /smart-document-studio/`);

  // Check header navigation link
  const headerStudioHref = await page.evaluate(() => {
    const navLinks = Array.from(document.querySelectorAll('header a'));
    const link = navLinks.find(a => a.textContent.includes('Smart Document Studio'));
    return link ? link.getAttribute('href') : null;
  });
  console.log('Header Studio link href:', headerStudioHref);
  assert.strictEqual(headerStudioHref, '/smart-document-studio/', `Header link must link to /smart-document-studio/`);

  // Check footer navigation link
  const footerStudioHref = await page.evaluate(() => {
    const navLinks = Array.from(document.querySelectorAll('footer a'));
    const link = navLinks.find(a => a.textContent.includes('Smart Document Studio'));
    return link ? link.getAttribute('href') : null;
  });
  console.log('Footer Studio link href:', footerStudioHref);
  assert.strictEqual(footerStudioHref, '/smart-document-studio/', `Footer link must link to /smart-document-studio/`);
  console.log('✓ Homepage card, Header link, and Footer link all point to /smart-document-studio/');

  // Console error check
  assert.strictEqual(consoleErrors.length, 0, `No console errors occurred: ${JSON.stringify(consoleErrors)}`);
  console.log('✓ Zero console errors detected');

  await browser.close();
  console.log('\n====================================================');
  console.log('  ALL ROUTE MIGRATION CHECKS PASSED SUCCESSFULLY!');
  console.log('====================================================\n');
}

run().catch(err => {
  console.error('\n❌ Test failed:', err);
  process.exit(1);
});
