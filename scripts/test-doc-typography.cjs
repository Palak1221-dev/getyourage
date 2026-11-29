const { chromium } = require('playwright');

const BASE = process.env.ADG_BASE_URL || 'http://localhost:4321';
const HEADING_INK = 'rgb(9, 9, 11)';
const BODY_INK = 'rgb(31, 41, 55)';
const STYLES = ['academic', 'professional', 'minimal', 'classic', 'modern'];

const baseDoc = (style) => ({
  metadata: {
    title: 'Annual Operating Plan',
    subtitle: 'Strategy, Delivery and Measurement',
    style,
    author: 'Operations Office',
    date: 'November 2026',
  },
  sections: [
    { type: 'heading', level: 1, content: '1. Executive Summary' },
    { type: 'paragraph', content: 'This plan describes the operating priorities for the coming year and how progress will be measured.' },
    { type: 'heading', level: 2, content: '1.1 Strategic Context' },
    { type: 'paragraph', content: 'The market shifted materially, so the plan focuses on resilient delivery and disciplined investment.' },
    { type: 'heading', level: 3, content: '1.1.1 Operating Principles' },
    { type: 'paragraph', content: 'Every commitment is owned, measurable, and reviewed on a fixed cadence.' },
    { type: 'heading', level: 2, content: 'Colored user heading', rich: 'Colored <span style="color:#dc2626">user heading</span>' },
    { type: 'paragraph', content: 'A blue user phrase must survive.', rich: 'A <span style="color:#2563eb">blue user phrase</span> must survive.' },
    { type: 'semantic_label', label: 'Definition' },
    { type: 'paragraph', content: 'Operating cadence means the weekly, monthly and quarterly reviews that keep delivery honest.' },
    { type: 'quote', content: 'Clarity beats volume.' },
    { type: 'bullet_list', items: ['Own the outcome', 'Measure the effect'] },
  ],
});

const payloadFor = (style) => ({
  doc: baseDoc(style),
  rawText: 'Annual Operating Plan',
  docType: 'report',
  style,
  options: { cover: true, toc: true },
  pageSetup: {
    paper: 'a4',
    orientation: 'portrait',
    margins: 'normal',
    marginsMm: { top: 20, right: 20, bottom: 20, left: 20 },
    preset: style,
  },
  updatedAt: Date.now(),
});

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

async function seed(page, style) {
  await page.goto(`${BASE}/smart-document-studio/editor/`);
  await page.evaluate((p) => localStorage.setItem('adg-workspace-doc-v1', JSON.stringify(p)), payloadFor(style));
  await page.reload();
  await page.waitForSelector('#adg-ed-canvas .adg-page', { timeout: 15000 });
  await page.waitForTimeout(350);
}

async function sample(page) {
  return page.evaluate(() => {
    const root = document.querySelector('#adg-ed-canvas');
    const pick = (s) => {
      const el = root?.querySelector(s);
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { text: (el.textContent || '').trim().slice(0, 30), color: cs.color, weight: Number(cs.fontWeight) };
    };
    const colored = root?.querySelector('.adg-h2 span[style]');
    const blue = root?.querySelector('.adg-p span[style]');
    return {
      title: pick('.adg-page .adg-title') || pick('.adg-cover-title'),
      h1: pick('.adg-h1'),
      h2: pick('.adg-h2'),
      h3: pick('.adg-h3'),
      p: pick('.adg-p'),
      quote: pick('.adg-quote'),
      userHeadingColor: colored ? getComputedStyle(colored).color : null,
      userBodyColor: blue ? getComputedStyle(blue).color : null,
    };
  });
}

(async () => {
  console.log('Starting Document Typography E2E verification...\n');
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

  for (const style of STYLES) {
    console.log(`-- ${style} template --`);
    await seed(page, style);
    const s = await sample(page);

    check(`${style}: cover/title uses near-black heading ink`, s.title?.color === HEADING_INK, s.title?.color || 'missing');
    check(`${style}: cover/title is strongly bold`, (s.title?.weight || 0) >= 750, `weight ${s.title?.weight}`);
    check(`${style}: H1 uses near-black heading ink`, s.h1?.color === HEADING_INK, s.h1?.color || 'missing');
    check(`${style}: H2 uses near-black heading ink`, s.h2?.color === HEADING_INK, s.h2?.color || 'missing');
    check(`${style}: H3 uses near-black heading ink`, s.h3?.color === HEADING_INK, s.h3?.color || 'missing');
    check(`${style}: H1 is heavier than H2`, (s.h1?.weight || 0) > (s.h2?.weight || 0), `${s.h1?.weight} > ${s.h2?.weight}`);
    check(`${style}: body paragraphs stay dark readable ink`, s.p?.color === BODY_INK, s.p?.color || 'missing');
    check(`${style}: quote text is dark, not muted`, s.quote?.color === BODY_INK || s.quote?.color === 'rgb(24, 24, 27)', s.quote?.color || 'missing');
    check(`${style}: inline user heading color is preserved`, s.userHeadingColor === 'rgb(220, 38, 38)', s.userHeadingColor || 'missing');
    check(`${style}: inline user body color is preserved`, s.userBodyColor === 'rgb(37, 99, 235)', s.userBodyColor || 'missing');
  }

  console.log('\n-- workspace --');
  await page.goto(`${BASE}/smart-document-studio/workspace/`);
  await page.waitForTimeout(800);
  const ws = await page.evaluate(() => {
    const root = document.querySelector('#adg-ws-preview');
    const pick = (s) => {
      const el = root?.querySelector(s);
      if (!el) return null;
      return { color: getComputedStyle(el).color, weight: Number(getComputedStyle(el).fontWeight) };
    };
    return { h1: pick('.adg-h1'), h2: pick('.adg-h2'), h3: pick('.adg-h3') };
  });
  for (const level of ['h1', 'h2', 'h3']) {
    check(`workspace ${level.toUpperCase()} uses heading ink`, ws[level]?.color === HEADING_INK, ws[level]?.color || 'missing');
  }
  check('workspace H1 is strongly bold', (ws.h1?.weight || 0) >= 750, `weight ${ws.h1?.weight}`);

  console.log('\n-- runtime --');
  check('No runtime console errors', errors.length === 0, `${errors.length} error(s)`);
  if (errors.length) console.log(errors.join('\n'));

  console.log(`\nTypography verification: ${passed} passed, ${failed} failed`);
  await browser.close();
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
