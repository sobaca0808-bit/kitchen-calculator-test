const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { start } = require('./helpers/pwa-server');
const fixture = require('./helpers/unified-fixture');
(async () => {
  const server = await start(['dist'], { mount: '/kitchen-calculator-test/sintez-vue3/' });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: ['--no-sandbox'],
  });
  try {
    for (const width of [390, 1366]) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 500 });
      const p = await context.newPage();
      p.setDefaultTimeout(9000);
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(server.url + '?section=dish');
      await p.evaluate((data) => {
        KitchenStorage.save(data);
      }, fixture());
      await p.reload();
      await p.locator('#sintez-home-button').click();
      await p.getByRole('button', { name: 'Профессиональный конвертер' }).click();
      const dialog = p.locator('dialog[open]');
      await dialog.getByLabel('Инструмент', { exact: true }).selectOption('Цепочка обработки');
      assert.match(await dialog.locator('output').innerText(), /600 г/);
      await dialog.getByRole('button', { name: 'Записать расчёт' }).click();
      await dialog.getByRole('button', { name: 'Закрыть' }).click();
      await p.reload();
      assert.equal(await p.evaluate(() => KitchenStorage.snapshot().data.bureauBook.history.length), 1);
      await p.locator('[data-sintez-mode=business]').click();
      await p.locator('[data-open=risotto]').click();
      await p.getByRole('button',{name:'Подготовить для меню'}).click();
      assert.equal(await p.locator('#guest-menu-description').evaluate(el=>el===document.activeElement),true);
      await p.getByLabel('Описание для гостя').fill('Сезонное блюдо');
      await p.getByLabel('Опубликовать в меню').check();
      await p.getByRole('button', { name: 'Конвертер рецептуры' }).click();
      await dialog.getByRole('button', { name: 'Масштаб рецептуры' }).click();
      await dialog.getByLabel('Новое количество').fill('8');
      await dialog.getByRole('button', { name: 'Применить к черновику' }).click();
      const save = p.locator('#editor').getByRole('button', { name: 'Сохранить', exact: true }).first();
      await save.click();
      const guest = await p.evaluate(() => KitchenBureauDesk.menu());
      assert.equal(guest.length, 1);
      assert.equal(guest[0].description, 'Сезонное блюдо');
      assert.equal(guest[0].weight, '450 г');
      assert.deepEqual(Object.keys(guest[0]).sort(), [
        'category',
        'description',
        'image',
        'name',
        'price',
        'weight',
      ]);
      assert.deepEqual(errors, []);
      await context.close();
      console.log('PASS', width, 'converter, storage, recipe scaling and guest publication');
    }
  } finally {
    await browser.close();
    await server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
