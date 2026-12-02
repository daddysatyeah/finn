import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const base = process.env.FINN_TEST_URL || 'http://127.0.0.1:8787';
const executablePath = process.env.FINN_CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const outputDir = process.env.FINN_SCREENSHOT_DIR || path.join(os.tmpdir(), 'finn-browser-check');
await mkdir(outputDir, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath });
const checks = [];
try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 960 }]) {
    const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Lost something?' }).waitFor();
    const layout = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      mascotWidth: document.querySelector('.mascot')?.naturalWidth || 0,
      logoWidth: document.querySelector('.college-logo')?.naturalWidth || 0,
      mascotAnimation: getComputedStyle(document.querySelector('.mascot')).animationDuration,
      bodyText: document.body.innerText,
    }));
    assert.ok(layout.scrollWidth <= layout.viewport, `horizontal overflow at ${viewport.width}px: ${layout.scrollWidth}px`);
    assert.ok(layout.mascotWidth > 0 && layout.logoWidth > 0, 'brand images loaded');
    assert.match(layout.bodyText, /THE PROBLEM[\s\S]*THE SOLUTION[\s\S]*THE AI/);
    assert.equal(layout.mascotAnimation, '0s', 'reduced-motion preference disables mascot animation');
    await page.screenshot({ path: path.join(outputDir, `${viewport.width}px.png`) });
    if (viewport.width === 390) {
      await page.getByRole('button', { name: 'I lost something' }).click();
      await page.getByRole('heading', { name: 'Log in to FINN.' }).waitFor();
      await page.getByRole('button', { name: 'Create account' }).click();
      await page.getByRole('heading', { name: 'Create a demo account.' }).waitFor();
      await page.getByLabel('Full name').waitFor();
      await page.getByLabel(/18 or older/).waitFor();
      await page.getByRole('button', { name: 'Close' }).click();
    }
    checks.push(`${viewport.width}px layout, branding, readable HTML, reduced motion`);
    await page.close();
  }
  checks.push('lost-item action opens login and registration UI');
  for (const item of checks) process.stdout.write(`PASS ${item}\n`);
  process.stdout.write(`Screenshots saved under ${outputDir}\n`);
} finally {
  await browser.close();
}
