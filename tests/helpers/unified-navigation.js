'use strict';
// Adapt the OLD component scenarios to real new navigation. This never alters
// app styles, data, visibility, or JS: it clicks Settings, menu and disclosures.
// The dedicated workspace suite does not load this adapter and checks the UI as-is.
const installed=new WeakSet(),preparing=new WeakSet();let patched=false;
function install(context){
  if(installed.has(context))return context;installed.add(context);
  function dialogs(p){if(p.listenerCount('dialog')===0)p.on('dialog',d=>{if(p.listenerCount('dialog')!==1)return;if(/^Есть несохранённые изменения\./.test(d.message()))d.accept();else d.dismiss();});}
  function page(p){
    dialogs(p);
    if(patched)return;patched=true;
    const prototype=Object.getPrototypeOf(p.locator('html')),click=prototype.click;
    async function ensure(locator){
      const p=locator.page();dialogs(p);if(preparing.has(p)||await locator.count()!==1||await locator.isVisible())return;
      if(!await p.locator('html[data-sintez-unified]').count())return;
      preparing.add(p);
      try{
        const info=await locator.evaluate(el=>({id:el.id,settings:!!el.closest('#sintez-settings'),work:!!el.closest('#unified-content'),menu:!!el.closest('#unified-menu'),business:!!el.closest('#packaging-editor,.selling-price-editor')||el.matches('[data-tab=packaging],[data-tab=expenses]'),palette:!!el.closest('#appearance-panel')}));
        if(info.business&&await p.locator('html').getAttribute('data-sintez-workspace-mode')!=='business')await click.call(p.locator('[data-sintez-mode=business]'));
        if(info.settings&&await p.locator('html').getAttribute('data-sintez-screen')!=='settings')await click.call(p.locator('.sintez-header [data-sintez-route=settings]'));
        if((info.work||info.menu)&&await p.locator('html').getAttribute('data-sintez-screen')==='settings')await click.call(p.locator('#sintez-settings [data-sintez-home]'));
        if(info.palette&&await p.locator('#appearance-panel').isHidden())await click.call(p.locator('#appearance-toggle'));
        if(info.menu&&await p.locator('#unified-sidebar').isHidden())await click.call(p.locator('#unified-menu-toggle'));
        const details=locator.locator('xpath=ancestor::details[contains(@class,"unified-card-options") or contains(@class,"classic-drafts-disclosure")][not(@open)][1]');
        if(await details.count()){
          const controls=await details.getAttribute('id');
          const summary=details.locator(':scope > summary');
          const trigger=await summary.isVisible()?summary:p.locator('[aria-controls="'+controls+'"]');
          await click.call(trigger);
        }
      }finally{preparing.delete(p);}
    }
    for(const method of ['click','fill','check','selectOption','focus','setInputFiles']){const original=prototype[method];prototype[method]=async function(...args){await ensure(this);return original.apply(this,args);};}
  }
  context.on('page',page);for(const p of context.pages())page(p);return context;
}
function bootstrap(){const {chromium}=require('playwright');const launch=chromium.launch.bind(chromium),persistent=chromium.launchPersistentContext.bind(chromium);chromium.launch=async(...args)=>{const browser=await launch(...args),create=browser.newContext.bind(browser);browser.newContext=async(...args)=>install(await create(...args));return browser;};chromium.launchPersistentContext=async(...args)=>install(await persistent(...args));}
module.exports={install,bootstrap};
