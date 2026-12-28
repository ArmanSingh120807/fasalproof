import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const BASE_URL = 'http://127.0.0.1:8787';
const SCREENSHOT_DIR = resolve(
  process.env.SCREENSHOT_DIR ||
    'C:/Users/Arman Singh/.gemini/antigravity/brain/58fff49d-6087-4ead-ada7-6e9b64524e65/scratch/screenshots'
);

function assert(cond, msg) {
  if (!cond) throw new Error(`Playtest assertion failed: ${msg}`);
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

async function makeCanvasImageBuffer(page, label, bgColor) {
  const dataUrl = await page.evaluate(
    ({ text, bg }) => {
      const c = document.createElement('canvas');
      c.width = 1600; // > 1400 px so client resize logic is exercised
      c.height = 1000;
      const ctx = c.getContext('2d');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(100, 400, 1400, 260);
      ctx.fillStyle = '#182117';
      ctx.font = 'bold 72px sans-serif';
      ctx.fillText(text, 150, 550);
      return c.toDataURL('image/png');
    },
    { text: label, bg: bgColor }
  );
  const base64 = dataUrl.split(',')[1];
  return Buffer.from(base64, 'base64');
}

async function signIn(page, email, password) {
  await page.fill('#login-email', email);
  await page.fill('#login-password', password);
  await page.click('button[type="submit"]');
}

async function main() {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const tmpImgDir = resolve(process.cwd(), '.wrangler/tmp-playtest-imgs');
  mkdirSync(tmpImgDir, { recursive: true });

  const wranglerCli = resolve(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
  const server = spawn(process.execPath, [wranglerCli, 'dev', '--port', '8787'], {
    stdio: 'pipe'
  });

  const consoleErrors = [];
  const serverErrors = [];

  try {
    await waitForServer(BASE_URL);

    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 } // Mobile first
      });
      const page = await context.newPage();

      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const txt = msg.text();
          // Initial unauthenticated /api/me check intentionally returns 401 before sign-in
          if (!txt.includes('status of 401')) {
            consoleErrors.push(txt);
          }
        }
      });
      page.on('pageerror', (err) => consoleErrors.push(err.message));
      page.on('response', (res) => {
        if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
      });

      await page.goto(BASE_URL, { waitUntil: 'networkidle' });

      // Generate distinct 1600x1000 test images for browser resize -> JPEG upload
      const imgs = {
        refN: resolve(tmpImgDir, 'ref-N.png'),
        refE: resolve(tmpImgDir, 'ref-E.png'),
        refS: resolve(tmpImgDir, 'ref-S.png'),
        refW: resolve(tmpImgDir, 'ref-W.png'),
        clmN: resolve(tmpImgDir, 'clm-N.png'),
        clmE: resolve(tmpImgDir, 'clm-E.png'),
        clmS: resolve(tmpImgDir, 'clm-S.png'),
        clmW: resolve(tmpImgDir, 'clm-W.png'),
        repE: resolve(tmpImgDir, 'rep-E.png')
      };

      const specs = [
        ['refN', 'REF NORTH - ROAD', '#255c3a'],
        ['refE', 'REF EAST - TREE', '#2b6cb0'],
        ['refS', 'REF SOUTH - SHED', '#744210'],
        ['refW', 'REF WEST - BUND', '#553c9a'],
        ['clmN', 'CLAIM NORTH - FLOOD', '#1d4d2f'],
        ['clmE', 'CLAIM EAST - BLUR', '#1e4e8c'],
        ['clmS', 'CLAIM SOUTH - WATER', '#5a320a'],
        ['clmW', 'CLAIM WEST - LODGED', '#3c2a70'],
        ['repE', 'CLAIM EAST V2 - CLEAR', '#0f766e']
      ];
      for (const [key, label, color] of specs) {
        writeFileSync(imgs[key], await makeCanvasImageBuffer(page, label, color));
      }

      const farmerEmail = process.env.TEST_FARMER_EMAIL || 'ravi.farmer@fasalproof.demo';
      const farmerPass = process.env.TEST_FARMER_PASSWORD || 'FasalDemoFarmerA#2026';
      const officerEmail = process.env.TEST_OFFICER_EMAIL || 'anita.officer@fasalproof.demo';
      const officerPass = process.env.TEST_OFFICER_PASSWORD || 'FasalDemoOfficer#2026';

      // --- A. Farmer Mobile Journey (390px) ---
      await signIn(page, farmerEmail, farmerPass);
      await page.waitForSelector('h1:has-text("Farmer dashboard")');
      await page.screenshot({ path: resolve(SCREENSHOT_DIR, '01-farmer-dashboard-mobile.png'), fullPage: true });

      // Navigate to Register farm
      await page.click('button:has-text("Register farm")');
      await page.waitForSelector('h1:has-text("Register farm")');
      await page.fill('#farm-name', 'Playtest Soy Field');
      await page.fill('#farm-village', 'Kharifpur');
      await page.fill('#farm-crop', 'Soybean');
      await page.fill('#farm-area', '2.5');
      await page.fill('#farm-lat', '19.8762');
      await page.fill('#farm-lng', '75.3433');

      await page.setInputFiles('#ref-file-North', imgs.refN);
      await page.setInputFiles('#ref-file-East', imgs.refE);
      await page.setInputFiles('#ref-file-South', imgs.refS);
      await page.setInputFiles('#ref-file-West', imgs.refW);
      await page.waitForSelector('.slot-preview img');
      await page.screenshot({ path: resolve(SCREENSHOT_DIR, '02-farm-register-mobile.png'), fullPage: true });

      await page.click('button:has-text("Save farm & reference photos")');
      await page.waitForSelector('h1:has-text("Farmer dashboard")');
      await page.waitForSelector('strong:has-text("Playtest Soy Field")');

      // Start Damage Claim
      await page.click('button:has-text("Report damage")');
      await page.waitForSelector('h1:has-text("Report crop damage")');
      await page.selectOption('#claim-cause', 'heavy rainfall');
      await page.fill('#claim-desc', 'Playtest storm logging');
      await page.waitForSelector('.ref-above-box img');

      await page.setInputFiles('#claim-file-North', imgs.clmN);
      await page.setInputFiles('#claim-file-East', imgs.clmE);
      await page.setInputFiles('#claim-file-South', imgs.clmS);
      await page.setInputFiles('#claim-file-West', imgs.clmW);
      await page.waitForSelector('h2:has-text("3. Paired preview before submission")');
      await page.screenshot({ path: resolve(SCREENSHOT_DIR, '03-claim-paired-preview-mobile.png'), fullPage: true });

      await page.click('button:has-text("Submit damage claim")');
      await page.waitForSelector('text=Claim submitted and receipt issued');
      const trackingCode = (await page.textContent('h1')).trim();
      assert(trackingCode.startsWith('FP-'), `Expected FP- tracking code, got ${trackingCode}`);
      await page.screenshot({ path: resolve(SCREENSHOT_DIR, '04-claim-receipt-mobile.png'), fullPage: true });

      await page.click('button:has-text("Sign out")');
      await page.waitForSelector('h1:has-text("Sign in to FasalProof")');

      // --- B. Officer Desktop Journey (1280px) ---
      await page.setViewportSize({ width: 1280, height: 800 });
      await signIn(page, officerEmail, officerPass);
      await page.waitForSelector('h1:has-text("Officer review queue")');
      await page.fill('#queue-search', trackingCode);
      await page.click('button:has-text("Apply filter")');
      await page.waitForSelector(`span.tracking-code:has-text("${trackingCode}")`);
      await page.screenshot({ path: resolve(SCREENSHOT_DIR, '05-officer-queue-desktop.png'), fullPage: true });

      await page.click('button:has-text("Open & start review")');
      await page.waitForSelector('h2:has-text("Photo-pair comparison")');
      await page.fill('#officer-remark', 'Opening desk review of four pairs.');
      await page.click('button:has-text("Start review")');
      await page.waitForSelector('.page-head span.chip:has-text("Under review")');
      await page.screenshot({ path: resolve(SCREENSHOT_DIR, '06-officer-comparison-desktop.png'), fullPage: true });

      // Request East evidence
      await page.check('#req-dir-East');
      await page.fill('#officer-remark', 'East photo is unclear; please retake showing boundary tree.');
      await page.click('button:has-text("Request evidence")');
      await page.waitForSelector('.page-head span.chip:has-text("Evidence requested")');

      await page.click('button:has-text("Sign out")');
      await page.waitForSelector('h1:has-text("Sign in to FasalProof")');

      // --- Farmer replaces East on mobile ---
      await page.setViewportSize({ width: 390, height: 844 });
      await signIn(page, farmerEmail, farmerPass);
      await page.waitForSelector('h1:has-text("Farmer dashboard")');
      await page.click('button:has-text("Upload requested view")');
      await page.waitForSelector('h2:has-text("Action needed: Officer requested clearer evidence")');
      await page.setInputFiles('#replace-East', imgs.repE);
      await page.fill('#replacement-note', 'Retaken East in clear daylight.');
      await page.click('button:has-text("Upload replacement photo(s)")');
      await page.waitForSelector('text=Replacement uploaded');
      await page.waitForSelector('.page-head span.chip:has-text("Under review")');

      await page.click('button:has-text("Sign out")');
      await page.waitForSelector('h1:has-text("Sign in to FasalProof")');

      // --- Officer recommends approval on desktop ---
      await page.setViewportSize({ width: 1280, height: 800 });
      await signIn(page, officerEmail, officerPass);
      await page.waitForSelector('h1:has-text("Officer review queue")');
      await page.fill('#queue-search', trackingCode);
      await page.click('button:has-text("Apply filter")');
      await page.click('button:has-text("Open review")');
      await page.waitForSelector('text=Earlier versions retained (1)');
      // Test Inspection required -> Save field notes & resume review -> Recommend approval
      await page.fill('#officer-remark', 'Conducting field inspection to confirm standing water.');
      await page.click('button:has-text("Request inspection")');
      await page.waitForSelector('.page-head span.chip:has-text("Inspection required")');

      await page.fill('#officer-remark', 'Visited plot; confirmed waterlogging along east bund.');
      await page.click('button:has-text("Save field notes & resume review")');
      await page.waitForSelector('.page-head span.chip:has-text("Under review")');
      await page.waitForSelector('button:has-text("Recommend approval (demo)")');

      await page.fill('#officer-remark', 'East v2 clearly shows fixed boundary tree and storm damage.');
      await page.click('button:has-text("Recommend approval (demo)")');
      await page.waitForSelector('.page-head span.chip:has-text("Approval recommended")');
      await page.screenshot({ path: resolve(SCREENSHOT_DIR, '07-officer-final-desktop.png'), fullPage: true });

      assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
      assert(serverErrors.length === 0, `Server 5xx errors: ${serverErrors.join('; ')}`);

      console.log(`Playtest PASSED for tracking code ${trackingCode}. Screenshots saved to ${SCREENSHOT_DIR}`);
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
