'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { start } = require('./helpers/runtime-server');
const fixture = require('./helpers/unified-fixture');

async function run() {
  const server = await start('dist', { home: true });
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium', args:['--no-sandbox']});
  try {
    for (const width of [320, 800, 1440]) {
      const context = await browser.newContext({ viewport:{width,height:900}, hasTouch:width < 900 });
      const p = await context.newPage();
      p.setDefaultTimeout(6000);
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.goto(server.url + '?section=dish');
      await p.evaluate(data => { if (!KitchenStorage.save(data).ok) throw Error('fixture'); }, fixture());
      await p.reload();
      const click = selector => p.locator(selector).click();
      const mode = id => click('[data-sintez-mode=' + id + ']');
      const home = () => click('#sintez-home-button');
      const dialog = p.locator('dialog.bureau-desk[open]');
      async function openSidebar() {
        if (await p.locator('#unified-sidebar').isHidden()) await click('#unified-menu-toggle');
      }
      const root = p.locator('html');
      for (const id of ['home','chef','business']) {
        await mode(id);
        assert.equal(await root.getAttribute('data-sintez-workspace-mode'), id);
        await openSidebar();
        assert.equal(await p.locator('[data-unified-tool=expenses]').last().isVisible(), id === 'business');
        await home();
        assert.equal(await root.getAttribute('data-sintez-screen'), 'home');
        assert.equal(await p.locator('#unified-build').isVisible(), true);
        assert.match(await p.locator('#unified-build').innerText(),/v1\.1\.0 · [a-f0-9]{7} · \d{4}-\d\d-\d\d .+ UTC/);
      }
      for (const name of ['Электронное меню','Профессиональный конвертер','Профессиональный конвертер']) {
        const trigger = p.locator('.bureau-shortcuts').getByRole('button',{name});
        await trigger.click();
        await dialog.waitFor();
        await p.evaluate(() => KitchenOpenDesk('Меню'));
        assert.equal(await dialog.count(), 1);
        await p.keyboard.press('Escape');
        await dialog.waitFor({state:'detached'});
        assert.equal(await trigger.evaluate(b => b === document.activeElement), true);
      }
      await click('.sintez-settings-access');
      await click('#appearance-toggle');
      await p.locator('[name=kitchen-appearance][value=sage]').check();
      await p.keyboard.press('Escape');
      assert.equal(await root.getAttribute('data-sintez-screen'),'settings');
      await click('[data-settings-back]');
      await click('.bureau-help');
      await p.locator('#unified-info[open]').waitFor();
      await p.keyboard.press('Escape');
      await p.reload();
      assert.equal(await p.evaluate(()=>KitchenAppearance.current()),'sage');
      await mode('business');
      await openSidebar();
      await click('[data-unified-tool=products]');
      await click('[data-open=rice]');
      await p.getByRole('button',{name:'Конвертер продукта'}).click();
      await dialog.getByLabel('Количество',{exact:true}).fill('1200');
      await dialog.getByLabel('Добавить вторую величину').check();
      await dialog.getByLabel('Дополнительное количество').fill('300');
      await dialog.getByText('Внести в количество упаковки').click();
      assert.equal(Number((await p.locator('#packQuantity').inputValue()).replace(',','.')),1.5);
      p.once('dialog', d=>d.dismiss());
      await mode('chef');
      assert.equal(await root.getAttribute('data-sintez-workspace-mode'),'business');
      await click('#save-item');
      await p.reload();
      assert.equal(await p.evaluate(()=>KitchenStorage.load().data.products.find(x=>x.id==='rice').packQuantity),1.5);
      await mode('business');
      for (const id of ['calculator','recipes','cards','processing','scaling','analysis','packaging','expenses','financials','favorites','prep']) {
        if(id==='recipes')p.once('dialog',d=>d.accept());
        await openSidebar();
        await click('#unified-menu [data-unified-tool='+id+']');
        assert.equal(await root.getAttribute('data-unified-tool'),id);
        if(id==='recipes')assert.equal(await p.locator('#item-name').count(),0);
      }
      await click('#create');
      await p.locator('#item-name').fill('Тестовая основа');
      await p.getByRole('button',{name:'Конвертер рецептуры'}).click();
      await dialog.getByLabel('Инструмент',{exact:true}).selectOption('Цепочка обработки');
      await dialog.getByRole('button',{name:'Внести в выход рецепта'}).click();
      await click('#save-item');
      await p.waitForFunction(()=>KitchenStorage.load().data.recipes.some(x=>x.type==='prep' && x.name==='Тестовая основа' && x.actualYield===600));
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
      assert.deepEqual(errors,[]);
      console.log('PASS',width,'режимы, меню и Escape, фокус, справка, тема, смешанные единицы, защита и сохранение продукта');
      await context.close();
    }
  } finally { await browser.close(); await server.close(); }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
