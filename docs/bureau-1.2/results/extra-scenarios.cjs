const {createRequire}=require('node:module'),req=createRequire(require('node:path').resolve('package.json')),{start}=req('./tests/helpers/runtime-server'),{chromium}=req('playwright'),fixture=req('./tests/helpers/unified-fixture'),{dataset}=req('./tests/vue-performance.cjs'),assert=require('node:assert/strict');
(async()=>{
  const server=await start('dist',{home:true}),browser=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox']});
  try{
    const p=await browser.newPage();await p.goto(server.url+'?section=dish');
    const result=await p.evaluate(async state=>{
      const c=document.createElement('canvas');c.width=48;c.height=32;const ctx=c.getContext('2d');
      for(let i=0;i<100;i++){ctx.fillStyle='hsl('+i*3+',45%,48%)';ctx.fillRect(0,0,48,32);state.recipes[i].photo={dataUrl:c.toDataURL(),width:48,height:32,mime:'image/png'}}
      const begin=performance.now(),staged=await KitchenPhotos.prepareImport(state);
      if(!KitchenStorage.save(staged.data).ok)throw Error('save');
      const exported=await KitchenPhotos.exportData(KitchenStorage.load().data);
      return {durationMs:Math.round(performance.now()-begin),recipes:exported.recipes.length,images:exported.recipes.filter(r=>r.photo).length};
    },dataset(10000));assert.equal(result.recipes,10000);assert.equal(result.images,100);await p.reload();
    assert.equal(await p.evaluate(()=>KitchenStorage.load().data.recipes.filter(r=>r.photoId).length),100);
    console.log('PASS',JSON.stringify(result));await p.close();
    const q=await browser.newPage();await q.goto(server.url+'?section=dish');
    await q.evaluate(state=>{state.products.find(p=>p.id==='mushrooms').name='Говядина (синтетический тест)';KitchenStorage.save(state)},fixture());await q.reload();await q.locator('[data-sintez-mode=business]').click();await q.locator('[data-open=risotto]').click();
    await q.locator('#edit-recipe').click();
    const observations=await q.evaluate(()=>{
      const desk=KitchenBureauDesk;const book=desk.book();const rows=[];
      ['Rare','Medium','Well Done'].forEach((level,i)=>{book.records.push({id:'lab-'+i,kind:'Коэффициент',revision:1,fields:{product:'Говядина (синтетический тест)',productId:'mushrooms',title:'Тестовый замер '+level,method:i===0?'Гриль':'Сковорода',doneness:level},yieldPct:[85,75,60][i]})});
      desk.save(book);
      for(let i=0;i<3;i++){
        desk.attachProfile('r-m','lab-'+i,300,true);
        const row=desk.rows().find(r=>r.id==='r-m');
        rows.push({quantity:row.quantity,level:book.records.at(i-3).fields.doneness});
      }
      document.querySelector('#save-item').click();
      const last=KitchenStorage.load().data;const original=last.recipes.find(r=>r.id==='risotto').ingredients[1].processing;
      const updated=desk.book();updated.records.at(-1).revision=2;updated.records.at(-1).yieldPct=50;desk.save(updated);
      const older=KitchenStorage.load().data.recipes.find(r=>r.id==='risotto').ingredients[1].processing;
      if(original.stages[0]!==60||older.stages[0]!==60||older.revision!==1)throw Error('Снимок изменился');
      return rows;
    });
    assert.equal(observations[1].quantity,400);assert.equal(observations[2].quantity,500);console.log('PASS',JSON.stringify(observations),'Снимок сохранён при изменении профиля.');
  }finally{await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
