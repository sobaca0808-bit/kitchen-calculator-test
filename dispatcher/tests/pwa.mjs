import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { run, defaults } from '../engine/manager.mjs';
import { stop } from '../engine/process.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'СМ PWA '));
const port = net.createServer();
await new Promise((r) => port.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + port.address().port;
await new Promise((r) => port.close(r));
const c = { ...defaults(root), origin };
const zip = (n) => fileURLToPath(new URL('./packages/' + n, import.meta.url));
let browser;
try {
  await run(root, 'settings', c);
  await run(root, 'install', { zip: zip('restovector-core-0.1.0.zip') });
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: ['--no-sandbox'],
  });
  const context = await browser.newContext();
  await context.route('**/*', (r) =>
    new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
  );
  let page = await context.newPage();
  await page.goto(origin);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  const oldCache = await page.evaluate(async () =>
    (await caches.keys()).find((k) => k.startsWith('restovector-shell-')),
  );
  const readManifest = () =>
    page.evaluate(async () => {
      const m = await (await fetch(document.querySelector('link[rel=manifest]').href)).json();
      return [m.id, m.start_url, m.scope];
    });
  const initial = await readManifest();
  assert(oldCache);
  await page.evaluate(() => localStorage.setItem('sm-test-persistence', 'preserved'));
  await run(root, 'update', { zip: zip('restovector-stock-0.2.0.zip') });
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    await reg.update();
  });
  await page.waitForFunction(
    async () => !!(await navigator.serviceWorker.getRegistration()).waiting,
  );
  await page.close();
  page = await context.newPage();
  await page.goto(origin);
  await page.waitForFunction(async (old) => !(await caches.keys()).includes(old), oldCache);
  assert.deepEqual(await readManifest(), initial);
  assert.equal(await page.evaluate(() => localStorage.getItem('sm-test-persistence')), 'preserved');
  assert.equal((await (await page.request.get(origin + '/api/v1/status')).json()).version, '0.2.0');
  console.log(
    'PASS — Chrome retained the origin, manifest identity, local data and activated the updated shell.',
  );
} finally {
  if (browser) await browser.close();
  await stop(root, c).catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}
