'use strict';
// Run separately from the scroll benchmark so screenshots do not affect its timings.
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { start } = require('./helpers/pwa-server');
const { dataset } = require('./vue-performance.cjs');

async function actions() {
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  async function measure(action, check) {
    await frame();
    const start = performance.now();
    action();
    await frame();
    await frame();
    if (!check()) throw Error('Переход не завершился');
    return Math.round((performance.now()-start)*10)/10;
  }
  const timings = [];
  for (const mode of ['chef','business','chef','business']) {
    const modeMs = await measure(()=>document.querySelector('[data-sintez-mode='+mode+']').click(),
      ()=>document.documentElement.dataset.sintezWorkspaceMode===mode);
    const openMs = await measure(()=>KitchenOpenDesk('Конвертер'),()=>!!document.querySelector('dialog.bureau-desk[open] select')?.offsetWidth);
    const closeMs = await measure(()=>document.querySelector('dialog.bureau-desk button').click(),()=>!document.querySelector('dialog.bureau-desk'));
    timings.push({mode,modeMs,openMs,closeMs});
  }
  return timings;
}

async function main() {
  const [site, dir] = process.argv.slice(2);
  const version = JSON.parse(await fs.readFile(path.join(site,'pwa-version.json'),'utf8'));
  const server = await start([site],{mount:version.manifest_id});
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium', args:['--no-sandbox']});
  try {
    await fs.mkdir(dir,{recursive:true});
    const cells = [];
    for (const width of [1440,390]) {
      for (const size of [48,1000,10000]) {
        const mobile = width === 390;
        const context = await browser.newContext({viewport:{width,height:900},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
        const p = await context.newPage();
        const cdp = await context.newCDPSession(p);
        await cdp.send('Emulation.setCPUThrottlingRate',{rate:mobile?4:1});
        await p.goto(server.mainURL);
        await p.evaluate(({data,v})=>{
          localStorage.setItem(v.storage_names.book,JSON.stringify(data));
          localStorage.setItem(v.presentation_key,'seen');
        },{data:dataset(size),v:version});
        await p.goto(server.url);
        await p.waitForFunction(()=>!!window.KitchenOpenDesk);
        if (size === 48) await p.screenshot({path:path.join(dir,width+'-home.png')});
        cells.push({width,size,cpu:mobile?4:1,samples:await p.evaluate(actions)});
        if (size === 48) {
          await p.locator('[data-open=risotto]').click();
          await p.locator('#edit-recipe').click();
          await p.locator('#photo-file').setInputFiles(path.join(__dirname,'fixtures/risotto.webp'));
          await p.waitForFunction(()=>document.querySelector('#photo-editor img')?.naturalWidth>0 && !document.querySelector('#photo-file').disabled);
          await p.locator('#save-item').click();
          await p.locator('#view-recipe').click();
          await p.waitForFunction(()=>document.querySelector('#recipe-card .recipe-photo img')?.naturalWidth>0);
          for (const theme of ['graphite','sage','berry']) {
            await p.evaluate(theme=>KitchenAppearance.select(theme),theme);
            await p.locator('#recipe-card').evaluate(el=>el.scrollIntoView({block:'start'}));
            const card = p.locator('#recipe-card');
            assert(await card.isVisible());
            await p.screenshot({path:path.join(dir,width+'-dish-'+theme+'.png')});
          }
        }
        await context.close();
      }
    }
    await fs.writeFile(path.join(dir,'dialog-mode-timings.json'),JSON.stringify({commit:version.source_commit,cells},null,2));
    console.log('PASS 6 библиотек, 24 смены режима и цикла открытия/закрытия, 8 снимков');
  } finally { await browser.close(); await server.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
