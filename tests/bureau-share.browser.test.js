'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');
const {start}=require('./helpers/pwa-server');
const fixture=require('./helpers/unified-fixture');
(async()=>{
 const root=process.argv[2]||'dist',proof=process.argv[3]||'bureau-proof';
 await fs.mkdir(proof,{recursive:true});
 const server=await start([root],{mount:'/kitchen-calculator-test/sintez-vue3/'});
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/google-chrome',args:['--no-sandbox']});
 try{
 let plainHeight;
 for(const mode of ['home','chef','business']){
  const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,acceptDownloads:true});
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(server.url+'?section=dish');
  await page.evaluate(data=>{const r=KitchenStorage.save(data);if(!r.ok)throw Error(r.error)},fixture());
  await page.reload();await page.locator('[data-sintez-mode='+mode+']').click();
  await page.locator('[data-open=risotto]').click();
  if(mode==='business'){
    await page.locator('#edit-recipe').click();
    await page.locator('#photo-file').setInputFiles(path.join(__dirname,'fixtures/risotto.webp'));
    await page.waitForFunction(()=>document.querySelector('#photo-editor img')?.naturalWidth>0 && !document.querySelector('#photo-file').disabled);
    await page.locator('#save-item').click();
    await page.locator('#view-recipe').click();
  }
  await page.locator('#share-recipe').waitFor();
  await page.locator('#recipe-card .bureau-card-brand').waitFor();
  assert.equal(await page.locator('#recipe-card .bureau-brand-info a').first().getAttribute('href'),'https://sobaca0808-bit.github.io/sintez-mery-preview/');
  await page.locator('#share-recipe').click();
  await page.locator('.bureau-share-dialog>img:not([hidden])').waitFor();
  await page.waitForFunction(()=>document.querySelector('.bureau-share-dialog>img')?.naturalWidth===1080);
  const height=await page.locator('.bureau-share-dialog>img').evaluate(img=>img.naturalHeight);
  if(mode==='home')plainHeight=height;
  if(mode==='business')assert(height>plainHeight+500,'guest PNG includes the selected photo');
  const event=page.waitForEvent('download');await page.getByRole('button',{name:'Скачать PNG'}).click();const download=await event;
  const png=await fs.readFile(await download.path());assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');await fs.writeFile(path.join(proof,mode+'.png'),png);
  await page.getByRole('button',{name:'Закрыть',exact:true}).click();
  await page.pdf({path:path.join(proof,mode+'.pdf'),format:'A4',printBackground:true});
  assert.deepEqual(errors,[]);
  await ctx.close();
 }
 console.log('PASS home/chef/business: preview, downloaded PNG, branded print');
 }finally{await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
