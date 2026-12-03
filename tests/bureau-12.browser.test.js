'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');
const {start}=require('./helpers/runtime-server');
const fixture=require('./helpers/unified-fixture');

async function run(){
  const output=process.argv[3]||'bureau-proof';
  await fs.mkdir(output,{recursive:true});
  const server=await start(process.argv[2]||'dist',{home:true});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  try {
    for(const width of [360,390,430,768,1024,1366,1920]){
      const ctx=await browser.newContext({viewport:{width,height:width>=1024?960:844},hasTouch:width<1024});
      try{
        const page=await ctx.newPage();page.setDefaultTimeout(7500);
        const errors=[];page.on('pageerror',err=>errors.push(err.message));
        const shot=name=>page.screenshot({path:path.join(output,width+'-'+name+'.png')});
        await page.goto(server.url+'?section=dish');
        const book=fixture();book.recipes[1].menu={published:true,category:'Горячие блюда',description:'С грибной основой'};
        const version=await (await page.request.get(server.url+'pwa-version.json')).json();
        assert.equal(version.target,'bureau-12');
        await page.evaluate(({book,version})=>{
          localStorage.setItem(version.presentation_key,'seen');
          if(!KitchenStorage.save(book).ok)throw Error('Не удалось записать тестовую базу');
        },{book,version});
        await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
        await page.goto(server.url);await page.locator('.bureau-shortcuts button').first().waitFor();
        const checkWidth=()=>page.evaluate(()=>{const dialog=document.querySelector('dialog[open]');return document.documentElement.scrollWidth<=innerWidth+1&&(!dialog||dialog.scrollWidth<=dialog.clientWidth+1)});
        assert.ok(await checkWidth(),'Главная '+width);
        const detailed=[390,1366].includes(width);
        if(detailed)await shot('home');
        await page.getByRole('button',{name:'Профессиональный конвертер'}).click();
        const dlg=page.locator('dialog.bureau-desk[open]');
        await dlg.getByLabel('Количество',{exact:true}).fill('600');
        assert.match(await dlg.locator('output').innerText(),/мл/);
        assert.ok(await checkWidth(),'Конвертер '+width);
        if(detailed){
          await shot('converter');
          await dlg.getByLabel('Рабочая заметка').fill('Измерить выход следующей партии');
          await dlg.getByRole('button',{name:'Сохранить заметку'}).click();
          await dlg.getByRole('button',{name:'Справочники',exact:true}).click();
          await dlg.getByLabel('Продукт из библиотеки').selectOption('rice');
          await dlg.getByLabel('Название профиля').fill('Рис для гарнира');
          await dlg.getByLabel('Обработка / условия измерения').fill('Варка');
          await dlg.getByLabel('Исходная масса, г').fill('1000');
          await dlg.getByLabel('Конечная масса, г').fill('3000');
          await dlg.getByRole('button',{name:'Добавить в справочник'}).click();
          assert.match(await dlg.locator('article').first().innerText(),/300%/);
          await shot('profiles');
        }
        await dlg.getByRole('button',{name:'Закрыть',exact:true}).click();
        if(detailed){
          await page.getByRole('button',{name:'Электронное меню',exact:true}).click();
          await dlg.getByRole('button',{name:'Предпросмотр для гостя'}).click();
          assert.match(await dlg.frameLocator('iframe').locator('body').innerText(),/Ризотто с грибами/);
          assert.doesNotMatch(await dlg.locator('iframe').getAttribute('srcdoc'),/knownCost|закупочн|стоимость сырья|futureField/i);
          await shot('guest');
          await dlg.getByRole('button',{name:'Закрыть',exact:true}).click();
          await page.locator('.sintez-settings-access').click();await shot('settings');
          const downloaded=page.waitForEvent('download');await page.getByRole('button',{name:/отчёт TXT/}).click();
          const txt=await fs.readFile(await(await downloaded).path(),'utf8');
          assert.match(txt,/Рис для гарнира/);
          await page.locator('[data-settings-back]').click();
          await page.locator('[data-sintez-mode=business]').click();
          await page.locator('[data-open=risotto]').click();
          for(const theme of ['graphite','sage','berry','emerald']){
            await page.evaluate(theme=>{if(!KitchenAppearance.select(theme).ok)throw Error(theme)},theme);
            await shot('dish-'+theme);
          }
          await ctx.setOffline(true);
          await page.reload();await page.locator('#sintez-home-button').waitFor();
          assert.equal(await page.evaluate(()=>KitchenStorage.load().data.bureauBook.memo),'Измерить выход следующей партии');
          assert.equal(await page.evaluate(()=>KitchenAppearance.current()),'emerald');
        }
        assert.deepEqual(errors,[]);console.log('PASS',width,'px',detailed?'конвертер, профиль, тема, гостевой HTML, TXT и перезапуск офлайн':'компоновка');
      }finally{await ctx.close()}
    }
  }finally{await browser.close();await server.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
