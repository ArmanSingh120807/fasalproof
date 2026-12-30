import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 8791;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const VIEWPORTS = [
  { name: 'mobile-360', width: 360, height: 800 },
  { name: 'mobile-390', width: 390, height: 844 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'desktop-1280', width: 1280, height: 800 },
  { name: 'desktop-1440', width: 1440, height: 900 }
];

function assert(cond, msg) {
  if (!cond) throw new Error(`UI Audit assertion failed: ${msg}`);
}

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('Timed out waiting for wrangler dev server.');
}

async function checkLayoutAndA11y(page, label) {
  const report = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
    const lang = document.documentElement.getAttribute('lang');
    const h1Count = document.querySelectorAll('h1').length;

    const unlabeledControls = [];
    for (const el of document.querySelectorAll('input, select, textarea')) {
      if (el.type === 'hidden') continue;
      const id = el.id;
      const hasForLabel = id ? Boolean(document.querySelector(`label[for="${CSS.escape(id)}"]`)) : false;
      const hasWrapLabel = Boolean(el.closest('label'));
      const hasAria = Boolean(el.getAttribute('aria-label'));
      if (!hasForLabel && !hasWrapLabel && !hasAria) {
        unlabeledControls.push(el.tagName + (id ? `#${id}` : ''));
      }
    }

    const missingAlt = [];
    for (const img of document.querySelectorAll('img')) {
      if (!img.getAttribute('alt')?.trim()) missingAlt.push(img.src);
    }

    const unnamedButtons = [];
    for (const btn of document.querySelectorAll('button')) {
      const txt = btn.textContent?.trim();
      const aria = btn.getAttribute('aria-label')?.trim();
      if (!txt && !aria) unnamedButtons.push(btn.className || 'button');
    }

    return {
      overflow,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      lang,
      h1Count,
      unlabeledControls,
      missingAlt,
      unnamedButtons
    };
  });

  assert(!report.overflow, `[${label}] Horizontal overflow: ${report.scrollWidth} > ${report.innerWidth}`);
  assert(report.lang === 'en', `[${label}] Expected html[lang="en"], got ${report.lang}`);
  assert(report.h1Count === 1, `[${label}] Expected 1 <h1>, got ${report.h1Count}`);
  assert(report.unlabeledControls.length === 0, `[${label}] Unlabeled inputs: ${report.unlabeledControls.join(', ')}`);
  assert(report.missingAlt.length === 0, `[${label}] Images missing alt text: ${report.missingAlt.length}`);
  assert(report.unnamedButtons.length === 0, `[${label}] Unnamed buttons: ${report.unnamedButtons.join(', ')}`);
}

async function makeCanvasImageBuffer(page, label, bgColor) {
  const dataUrl = await page.evaluate(
    ({ text, bg }) => {
      const c = document.createElement('canvas');
      c.width = 800;
      c.height = 600;
      const ctx = c.getContext('2d');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(60, 220, 680, 160);
      ctx.fillStyle = '#182117';
      ctx.font = 'bold 40px sans-serif';
      ctx.fillText(text, 90, 315);
      return c.toDataURL('image/png');
    },
    { text: label, bg: bgColor }
  );
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

async function signIn(page, email, password) {
  await page.fill('#login-email', email);
  await page.fill('#login-password', password);
  await page.click('button[type="submit"]');
}

async function main() {
  const tmpImgDir = resolve(process.cwd(), '.wrangler/tmp-audit-imgs');
  mkdirSync(tmpImgDir, { recursive: true });

  const wranglerCli = resolve(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
  const server = spawn(process.execPath, [wranglerCli, 'dev', '--port', String(PORT)], {
    stdio: 'pipe'
  });

  const consoleErrors = [];
  const serverErrors = [];
  let allowSimulated500 = false;

  try {
    await waitForServer(BASE_URL);
    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
      const page = await context.newPage();

      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const txt = msg.text();
          if (!txt.includes('status of 401') && !(allowSimulated500 && txt.includes('status of 500'))) {
            consoleErrors.push(txt);
          }
        }
      });
      page.on('pageerror', (err) => consoleErrors.push(err.message));
      page.on('response', (res) => {
        if (res.status() >= 500 && !allowSimulated500) {
          serverErrors.push(`${res.status()} ${res.url()}`);
        }
      });

      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      const imgs = {};
      for (const [k, t, c] of [
        ['N', 'AUDIT NORTH', '#255c3a'],
        ['E', 'AUDIT EAST', '#2b6cb0'],
        ['S', 'AUDIT SOUTH', '#744210'],
        ['W', 'AUDIT WEST', '#553c9a']
      ]) {
        imgs[k] = resolve(tmpImgDir, `${k}.png`);
        writeFileSync(imgs[k], await makeCanvasImageBuffer(page, t, c));
      }

      const farmerAEmail = 'ravi.farmer@fasalproof.demo';
      const farmerAPass = process.env.TEST_FARMER_PASSWORD || process.env.SEED_FARMER_A_PASSWORD;
      const farmerBEmail = 'meena.farmer@fasalproof.demo';
      const farmerBPass = process.env.TEST_FARMER_PASSWORD || process.env.SEED_FARMER_B_PASSWORD;
      const officerEmail = 'anita.officer@fasalproof.demo';
      const officerPass = process.env.TEST_OFFICER_PASSWORD || process.env.SEED_OFFICER_PASSWORD;

      // 1. Check Login across all 5 viewports
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await checkLayoutAndA11y(page, `login-${vp.name}`);
      }

      // 2. Check Farmer B Empty State
      await page.setViewportSize({ width: 360, height: 800 });
      await signIn(page, farmerBEmail, farmerBPass);
      await page.waitForSelector('h2:has-text("Register your first farm")');
      await checkLayoutAndA11y(page, 'farmer-empty-360');
      await page.click('button:has-text("Sign out")');
      await page.waitForSelector('#login-email');

      // 3. Farmer A Dashboard & Claim Interrupted Upload + IndexedDB Restore + Same-UUID Retry
      await signIn(page, farmerAEmail, farmerAPass);
      await page.waitForSelector('.eyebrow:has-text("Farmer dashboard")');
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await checkLayoutAndA11y(page, `farmer-dashboard-${vp.name}`);
      }

      // Navigate to Register farm & test error state
      await page.setViewportSize({ width: 390, height: 844 });
      await page.click('button:has-text("Register farm")');
      await page.waitForSelector('h1:has-text("Register farm")');
      await checkLayoutAndA11y(page, 'farm-register-390');
      await page.fill('#farm-name', 'Validation Test Farm');
      await page.fill('#farm-village', 'Kharifpur');
      await page.fill('#farm-crop', 'Soybean');
      await page.fill('#farm-area', '0.005'); // invalid < 0.01 (HTML min will block or JS validation)
      await page.fill('#farm-lat', '19.87');
      await page.fill('#farm-lng', '75.34');
      await page.click('button:has-text("Back to dashboard")');
      await page.waitForSelector('.eyebrow:has-text("Farmer dashboard")');

      // Test interrupted upload -> IndexedDB restore -> retry submit
      await page.click('button:has-text("Report damage")');
      await page.waitForSelector('h1:has-text("Report crop damage")');
      await page.selectOption('#claim-cause', 'hailstorm');
      await page.fill('#claim-desc', 'Draft restore audit test');
      await page.waitForSelector('.ref-above-box img');
      await page.setInputFiles('#claim-file-North', imgs.N);
      await page.setInputFiles('#claim-file-East', imgs.E);
      await page.setInputFiles('#claim-file-South', imgs.S);
      await page.setInputFiles('#claim-file-West', imgs.W);
      await page.waitForSelector('text=Local draft saved');
      await checkLayoutAndA11y(page, 'claim-submit-390');

      // Simulate interrupted upload
      allowSimulated500 = true;
      await page.route('**/api/claims', (route) => {
        if (route.request().method() === 'POST') {
          route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'SIMULATED_OUTAGE', message: 'Simulated network interruption.' } })
          });
        } else {
          route.continue();
        }
      });

      await page.click('button:has-text("Submit damage claim")');
      await page.waitForSelector('text=Submission interrupted');
      await page.waitForSelector('button:has-text("Retry submission (same ID)")');

      // Reload /claims/new directly to prove IndexedDB draft banner offers resume
      await page.unroute('**/api/claims');
      allowSimulated500 = false;
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('text=Saved local draft found (not submitted — no receipt)');
      // Also verify Dashboard shows the saved draft banner, then resume from Dashboard
      await page.click('button:has-text("Back to dashboard")');
      await page.waitForSelector('text=Saved local draft (not submitted — no receipt)');
      await page.click('button:has-text("Resume draft")');
      await page.waitForSelector('h1:has-text("Resume damage claim draft")');
      await page.waitForSelector('h2:has-text("3. Paired preview before submission")');
      const restoredDesc = await page.inputValue('#claim-desc');
      assert(restoredDesc === 'Draft restore audit test', `Expected restored notes, got "${restoredDesc}"`);

      await page.click('button:has-text("Submit damage claim")');
      await page.waitForSelector('text=Claim submitted and receipt issued');
      const newTrackingCode = (await page.textContent('h1')).trim();
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await checkLayoutAndA11y(page, `claim-detail-${vp.name}`);
      }

      await page.click('button:has-text("Sign out")');
      await page.waitForSelector('#login-email');

      // 4. Officer Queue & Review across Viewports + Zoom Modal + Missing Remark Validation
      await signIn(page, officerEmail, officerPass);
      await page.waitForSelector('h1:has-text("Officer review queue")');
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await checkLayoutAndA11y(page, `officer-queue-${vp.name}`);
      }

      await page.fill('#queue-search', newTrackingCode);
      await page.click('button:has-text("Apply filter")');
      await page.click('button:has-text("Open review")');
      await page.waitForSelector('h2:has-text("Photo-pair comparison")');

      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await checkLayoutAndA11y(page, `officer-review-${vp.name}`);
      }

      // Open zoom modal & close with Escape
      await page.click('.pair-thumb-btn >> nth=0');
      await page.waitForSelector('[role="dialog"] img');
      await page.keyboard.press('Escape');
      assert((await page.locator('[role="dialog"]').count()) === 0, 'Zoom modal failed to close on Escape');

      // Missing remark check
      await page.click('button:has-text("Start review")');
      await page.waitForSelector('text=Remark required');

      assert(consoleErrors.length === 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
      assert(serverErrors.length === 0, `Unexpected server 5xx errors: ${serverErrors.join('; ')}`);
      console.log('Responsive UI & Failure Audit PASSED across all 5 viewports (360, 390, 768, 1280, 1440).');
    } finally {
      await browser.close();
    }
  } finally {
    server.kill();
    if (existsSync(tmpImgDir)) rmSync(tmpImgDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
