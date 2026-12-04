'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {dataset}=require('../../tests/vue-performance.cjs');
const {start}=require('../../tests/helpers/pwa-server');
async function main(){
  const {initialize}=await import('../cli.mjs'),{openStore,DAY}=await import('../store.mjs'),{provision}=await import('../provision.mjs'),{listeners}=await import('../server.mjs');
  const template=path.resolve(process.argv[2]),out=path.resolve(process.argv[3]),dir=fs.mkdtempSync(path.join(os.tmpdir(),'sm-browser-'));
  fs.mkdirSync(out,{recursive:true});let s,browser,baseline;const servers=[];
  try{
    const urls=[28521,28522,28523].map(p=>'http://127.0.0.1:'+p);
    const credentials=initialize(dir,'test',[28521,28522,28523],urls);
    s=openStore(dir,'test');const owner=s.owner('Тестовый владелец');const id=s.issue(owner.id,'kitchen-bureau');
    const config={...JSON.parse(fs.readFileSync(path.join(dir,'config.json'))),dir};provision(s,config,template);
    for(const [k,v] of Object.entries(listeners(s,config))){await new Promise((ok,fail)=>v.once('error',fail).listen(config[k+'Port'],'127.0.0.1',ok));servers.push(v)}
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:1366,height:840}}),page=await context.newPage(),errors=[];
    page.on('pageerror',err=>errors.push(err.message));await page.goto(urls[0]);
    await page.locator('[name=name]').fill('owner');await page.locator('[name=password]').fill(credentials.password);await page.locator('[name=otp]').fill(credentials.recovery[0]);await page.locator('#auth button').click();
    await page.locator('#rows article').first().waitFor();await page.screenshot({path:path.join(out,'center-desktop.png')});
    for(const tab of await page.locator('nav button').all()){await tab.click();await page.waitForFunction(()=>document.querySelector('#heading').textContent===document.querySelector('[aria-current=page]').textContent)}
    await page.locator('[data-section=dashboard]').click();await page.setViewportSize({width:360,height:780});await page.screenshot({path:path.join(out,'center-mobile.png')});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.goto(urls[2]);await page.locator('#code').waitFor();assert.equal(page.frames().length,1);
    await page.locator('#code').fill(owner.code);await page.locator('#activate').click();
    try{await page.locator('#open').waitFor()}catch(e){throw new Error('Activation: '+await page.locator('#hint').textContent(),{cause:e})}
    await page.screenshot({path:path.join(out,'license-mobile.png')});
    await page.locator('#open').click();async function workspace(){const handle=await page.waitForSelector('iframe',{timeout:15000});const frame=await handle.contentFrame();await frame.waitForFunction(()=>!!window.KitchenStorage,{},{timeout:20000});return frame}
    let frame=await workspace();await page.evaluate(()=>navigator.serviceWorker.ready);await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await frame.locator('[data-tab=dish]').first().waitFor({state:'attached'});
    await context.setOffline(true);await page.reload();frame=await workspace();await context.setOffline(false);
    await page.setViewportSize({width:1366,height:840});
    const baselineRoot=process.env.SM_BASELINE_ROOT||path.resolve(__dirname,'../../dist');baseline=await start([baselineRoot]);const base=await context.newPage();await base.goto(baseline.url);await base.waitForFunction(()=>!!window.KitchenStorage);
    const results=[];const key='kitchen-calculator-bureau-12-preview-v1';
    for(const size of [5000,10000]){
      const recipes=dataset(size);for(const [mode,tab] of [['baseline',base],['licensed',page]]){
        await tab.evaluate(({key,recipes})=>localStorage.setItem(key,JSON.stringify(recipes)),{key,recipes});
        for(let i=0;i<3;i++){const t=performance.now();await tab.reload({waitUntil:'domcontentloaded'});const surface=mode==='licensed'?await workspace():base;
          await surface.waitForFunction(n=>window.KitchenStorage?.snapshot().data.recipes.length===n,size);
          results.push({mode,size,iteration:i+1,ms:Math.round(performance.now()-t)});}
      }
    }
    fs.writeFileSync(path.join(out,'startup.json'),JSON.stringify(results,null,2));
    s.run("update licenses set status='suspended' where id=?",id);await page.reload();await page.locator('#code').waitFor();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Требуется'));assert.equal(page.frames().length,1);
    assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).recipes.length,key),10000);
    s.run("update licenses set status='active' where id=?",id);await page.locator('#refresh').click();await page.locator('#open').click();frame=await workspace();assert.equal(await frame.evaluate(()=>KitchenStorage.snapshot().data.recipes.length),10000);
    const apiStatus=await page.evaluate(async()=>{
      const {openClient}=await import('./sdk/license.mjs'),trust=await fetch('./trust.json').then(r=>r.json()),client=await openClient(trust);
      try{await client.call('download',{sha256:'0'.repeat(64),channel:'test'});return 'incorrect'}catch(e){return e.code}
    });assert.equal(apiStatus,'RELEASE');
    // Self-service transfer is destructive for this installation only and requires a separate confirmation.
    await page.locator('#license').click();page.once('dialog',d=>d.dismiss());await page.locator('#detach').click();
    assert.equal(s.first('select count(*) n from devices where active=1').n,1);
    page.once('dialog',d=>d.accept());await page.locator('#detach').click();await page.waitForFunction(()=>document.querySelector('#hint').textContent.includes('отвязана'));
    assert.equal(page.frames().length,1);assert.equal(s.first('select count(*) n from devices where active=1').n,0);
    assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).recipes.length,key),10000);
    assert.deepEqual(errors,[]);console.log('Проверено: 12 разделов, 360/1366 px, активация, автономная перезагрузка, блокировка и восстановление 10 000 рецептов.');
  }finally{if(browser)await browser.close();if(baseline)await baseline.close();for(const v of servers)await new Promise(ok=>v.close(ok));if(s)s.db.close();fs.rmSync(dir,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1});
