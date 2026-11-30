'use strict';
const { chromium } = require('playwright');
const { start } = require('../../tests/helpers/runtime-server');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  const { instance } = await import('./harness.mjs');
  const app = await instance();
  const calc = await start(path.resolve('dist'), { home: true });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: ['--no-sandbox'],
  });
  try {
    await app.setup();
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const external = [],
      errors = [];
    const allowed = new Set([app.origin, new URL(calc.url).origin]);
    await context.route('**/*', (route) => {
      if (!allowed.has(new URL(route.request().url()).origin)) {
        external.push(route.request().url());
        return route.abort();
      }
      return route.continue();
    });
    const p = await context.newPage();
    p.setDefaultTimeout(12000);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(app.origin);
    await p.getByLabel('Логин').fill('owner');
    await p.getByLabel('Пароль', { exact: true }).fill(app.password);
    await p.getByRole('button', { name: 'Войти' }).click();
    const btn = (name) => p.getByRole('button', { name, exact: true });
    await btn('Склад').click();
    await btn('Добавить продукт').click();
    await p.getByLabel('Название продукта').fill('Наггетсы');
    await p.getByRole('checkbox').check();
    await btn('Сохранить').click();
    async function movement(command, qty, pcs, cost) {
      await btn(command).click();
      await p.getByLabel('Фактическое количество').fill(qty);
      await p.getByLabel('Фактическое число штук').fill(pcs);
      if (cost) await p.getByLabel('Стоимость всей партии').fill(cost);
      await btn('Сохранить').click();
      await p.getByText('Сервер подтвердил операцию.').waitFor();
    }
    await movement('Приход', '5', '200', '2000');
    await movement('Приход', '5', '180', '2180');
    assert.match(await p.locator('article').innerText(), /380 шт/);
    const download = p.waitForEvent('download');
    await btn('Экспорт для Кухонного бюро').click();
    const catalog = JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'));
    await movement('На кухню', '1', '30');
    await btn('← Рабочее пространство').click();
    await btn('Кухня').click();
    await p.getByText('Наггетсы', { exact: true }).waitFor();
    assert.match(await p.locator('article').innerText(), /30 шт/);
    assert(!/₽/.test(await p.locator('section').last().innerText()));
    await btn('Поступления со склада').click();
    await p.getByText('Наггетсы', { exact: true }).waitFor();
    assert.equal(await p.locator('article').count(), 1);
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await p.reload();
    await btn('Склад').click();
    await p.getByText('Наггетсы', { exact: true }).waitFor();
    assert.match(await p.locator('article').innerText(), /350 шт/);
    const desktop = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    await desktop.goto(app.origin);
    await desktop.getByLabel('Логин').fill('owner');
    await desktop.getByLabel('Пароль', { exact: true }).fill(app.password);
    await desktop.getByRole('button', { name: 'Войти' }).click();
    await desktop.getByRole('button', { name: 'Склад', exact: true }).click();
    await desktop.getByText('Наггетсы', { exact: true }).waitFor();
    assert.match(await desktop.locator('article').innerText(), /350 шт/);
    assert(await desktop.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    // Use the released Vue entry and the existing import preview on a distinct origin.
    const book = await context.newPage();
    book.on('pageerror', (e) => errors.push(e.message));
    book.on('dialog', (d) => d.accept());
    const version = await (
      await book.request.get(new URL('pwa-version.json', calc.url).href)
    ).json();
    await book.addInitScript((key) => localStorage.setItem(key, 'seen'), version.presentation_key);
    await book.goto(calc.url);
    await book.locator('[data-sintez-mode=business]').click();
    await book.locator('.sintez-settings-access').click();
    await book.locator('#import-file').setInputFiles({
      name: 'catalog.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(catalog)),
    });
    await book.locator('#import-apply').click({ timeout: 10000 });
    await book.waitForFunction(
      (key) => KitchenStorage.load().data?.products.some((p) => p.id === key),
      catalog.products[0].id,
    );
    await book.reload();
    const result = await book.evaluate((key) => {
      const data = KitchenStorage.load().data;
      const product = data.products.find((p) => p.id === key);
      const recipe = {
        id: 'card-test',
        type: 'dish',
        name: 'Порция',
        ingredients: [{ id: 'r-test', refId: key, quantity: 6, unit: 'pcs' }],
      };
      localStorage.setItem(
        KitchenStorage.KEY,
        KitchenStorage.stringify({ ...data, recipes: [...data.recipes, recipe] }),
      );
      return {
        pieces: product.packPieces,
        cost: KitchenCalc.calcRecipe({ ...data, recipes: [...data.recipes, recipe] }, recipe.id)
          .knownCost,
      };
    }, catalog.products[0].id);
    assert.deepEqual(result, { pieces: 380, cost: 66 });
    await book.reload();
    await book.locator('[data-sintez-mode=business]').click();
    await book.locator('[data-open="card-test"]').click();
    assert.match(await book.locator('#recipe-card').innerText(), /66(?:[.,]00)?\s*₽/);
    assert.match(await book.locator('#recipe-card').innerText(), /Масса рассчитана по партии/);
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log(
      'PASS mobile warehouse receipts, transfer, kitchen history and restart; offline-LAN catalog download and import into the built cookbook; portion 66 RUB',
    );
  } finally {
    await browser.close();
    await calc.close();
    await app.stop();
    fs.rmSync(app.dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
