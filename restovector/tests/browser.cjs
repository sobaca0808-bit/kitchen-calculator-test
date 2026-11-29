'use strict';
const { chromium } = require('playwright');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
(async () => {
  const { instance } = await import('./harness.mjs'),
    app = await instance(),
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
      args: ['--no-sandbox'],
    });
  const evidence = process.env.RV_EVIDENCE || path.join(__dirname, '../docs/screens');
  fs.mkdirSync(evidence, { recursive: true });
  const errors = [],
    external = [],
    timings = {};
  const start = performance.now();
  async function context(width) {
    const c = await browser.newContext({
      viewport: { width, height: 840 },
      hasTouch: width < 500,
      isMobile: width < 500,
    });
    await c.route('**/*', (route) => {
      if (new URL(route.request().url()).origin !== app.origin) {
        external.push(route.request().url());
        return route.abort();
      }
      return route.continue();
    });
    const p = await c.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.setDefaultTimeout(8000);
    return { p, c };
  }
  try {
    const { p: pc } = await context(1366);
    await pc.goto(app.origin);
    await pc.getByRole('heading', { name: 'Первичная настройка' }).waitFor();
    timings.firstSetupPaintMs = Math.round(performance.now() - start);
    await pc.screenshot({ path: path.join(evidence, 'setup-desktop.png') });
    for (const [field, value] of [
      ['Код из файла на сервере', app.setupToken],
      ['Название заведения', 'Тестовое кафе'],
      ['Организация', 'Учебная'],
      ['Имя владельца', 'Анна'],
      ['Логин', 'owner'],
      ['Пароль владельца', app.password],
    ]) {
      await pc.getByLabel(field, { exact: true }).fill(value);
    }
    await pc.getByRole('button', { name: 'Создать заведение' }).click();
    await pc.getByRole('heading', { name: 'Вход сотрудника' }).waitFor();
    const { p: phone, c } = await context(390);
    await phone.goto(app.origin);
    async function login(p) {
      await p.getByLabel('Логин').fill('owner');
      await p.getByLabel('Пароль', { exact: true }).fill(app.password);
      await p.getByRole('button', { name: 'Войти', exact: true }).click();
      await p.getByRole('heading', { name: 'Рабочее пространство' }).waitFor();
    }
    await login(pc);
    const t = performance.now();
    await login(phone);
    timings.loginAndPaintMs = Math.round(performance.now() - t);
    await phone.screenshot({ path: path.join(evidence, 'home-mobile.png') });
    await pc.getByRole('button', { name: 'Рабочие места', exact: true }).click();
    const s = performance.now();
    await phone.getByRole('button', { name: 'Рабочие места', exact: true }).click();
    await phone.getByText('Основной зал', { exact: true }).waitFor();
    timings.sectionAndPaintMs = Math.round(performance.now() - s);
    await pc.getByRole('button', { name: 'Создать рабочее место' }).click();
    await pc.getByLabel('Название или имя').fill('Бар у окна');
    let loseReply = true;
    await pc.route('**/api/v1/stations', async (route) => {
      if (route.request().method() === 'POST' && loseReply) {
        loseReply = false;
        assert.equal((await route.fetch()).status(), 200);
        await route.abort();
      } else await route.continue();
    });
    await pc.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await pc.getByText(/Результат операции требует проверки/).waitFor();
    assert.equal(await pc.getByText('Сервер подтвердил операцию.').count(), 0);
    await pc.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await pc.getByText('Сервер подтвердил операцию.').waitFor();
    assert.equal(
      app.store.db.prepare('SELECT count(*) AS n FROM stations WHERE name=?').get('Бар у окна').n,
      1,
    );
    await phone.getByText('Бар у окна', { exact: true }).waitFor();
    await phone.getByRole('button', { name: 'Создать рабочее место' }).click();
    await phone.getByLabel('Название или имя').fill('Горячий цех');
    await phone.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await c.setOffline(true);
    await phone.getByText(/Потеряна связь/).waitFor({ timeout: 16000 });
    assert(await phone.getByRole('button', { name: 'Сохранить', exact: true }).isDisabled());
    assert.equal(
      app.store.db.prepare('SELECT id FROM stations WHERE name=?').get('Горячий цех'),
      undefined,
    );
    await c.setOffline(false);
    await phone.getByText(/Потеряна связь/).waitFor({ state: 'hidden', timeout: 16000 });
    await phone.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await pc.getByText('Горячий цех', { exact: true }).waitFor();
    await phone.getByRole('button', { name: '← Рабочее пространство' }).click();
    for (const theme of ['sage', 'berry', 'graphite']) {
      await phone.getByLabel('Оформление').selectOption(theme);
      await phone.reload();
      await phone.getByRole('heading', { name: 'Рабочее пространство' }).waitFor();
      assert.equal(await phone.locator('html').getAttribute('data-theme'), theme);
    }
    for (const tab of [
      'Сотрудники',
      'Роли и права',
      'Устройства',
      'Заведение',
      'Журнал действий',
      'Резервные копии',
      'Диагностика',
      'Моё рабочее место',
    ]) {
      await phone.getByRole('button', { name: tab, exact: true }).click();
      await phone.getByRole('heading', { name: tab, exact: true }).waitFor();
      await phone
        .locator('section article,section dl,section p')
        .filter({ visible: true })
        .last()
        .waitFor();
      assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (tab === 'Журнал действий')
        await phone.screenshot({ path: path.join(evidence, 'audit-mobile.png') });
      await phone.getByRole('button', { name: '← Рабочее пространство' }).click();
    }
    await pc.screenshot({ path: path.join(evidence, 'stations-desktop.png') });
    await phone.reload();
    await phone.getByRole('heading', { name: 'Рабочее пространство' }).waitFor();
    await c.setOffline(true);
    await phone.reload();
    await phone.getByText(/Потеряна связь/).waitFor({ timeout: 16000 });
    assert.equal(await phone.getByRole('heading', { name: 'Рабочее пространство' }).count(), 0);
    const cache = await phone.evaluate(async () => {
      const cs = await caches.keys();
      const keys = await (
        await caches.open(cs.find((k) => k.startsWith('restovector-shell-')))
      ).keys();
      return keys.map((k) => new URL(k.url).pathname);
    });
    assert(cache.includes('/index.html') && !cache.some((x) => x.startsWith('/api')));
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    timings.totalMs = Math.round(performance.now() - start);
    console.log(
      'PASS: two authenticated browsers, confirmed write, shared update, LAN loss, reconnect, offline shell, themes and all modules',
      JSON.stringify(timings),
    );
  } finally {
    await browser.close();
    await app.stop();
    fs.rmSync(app.dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
