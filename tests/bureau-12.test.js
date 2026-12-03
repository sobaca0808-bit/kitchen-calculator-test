const test=require('node:test'), assert=require('node:assert/strict');
const C=require('../js/calculations'), S=require('../js/storage');
const {registry,plan}=require('../js/bureau-integration'), {report}=require('../js/bureau-report');
const fixture=require('./helpers/unified-fixture'),stock=require('./helpers/bureau-test-stock');
test('Рост, потери, неизменная масса, обратный расчёт и добавки',()=>{
  const rice=C.batchYield(100,C.yieldFactor('measured',250,100),false,10);
  assert.deepEqual(rice,{raw:100,finished:250,factor:2.5,changePercent:150,perGram:.04,perKg:40});
  assert.equal(C.yieldFactor('percent','-25'),.75);
  assert.equal(C.yieldFactor('percent','+150'),2.5);
  assert.throws(()=>C.yieldFactor('percent','-100'));
  assert.equal(C.batchYield(1000,C.yieldFactor('percent','0'),false,600).perKg,600);
  assert.equal(C.batchYield(1000,.75,false,600).perKg,800);
  assert.equal(C.batchYield(750,.75,true,600).raw,1000);
  assert.equal(C.batchYield(650,1).finished,650);
  assert.equal(C.batchYield(1000,3,false,150).perKg,50);
  assert.throws(()=>C.batchYield(500,0,true));
});
test('TXT выбирает хозяйственные поля и описывает состав и упаковки',()=>{
  const state=fixture();state.secretToken='HIDDEN';state.recipes[0].photo={dataUrl:'SECRET_BINARY'};
  const out=report(state);for(const word of ['ПОЛУФАБРИКАТ','БЛЮДО','Рис арборио','320 г','Цена продажи','себестоимость'])assert.ok(out.includes(word));
  assert.doesNotMatch(out,/SECRET_BINARY|HIDDEN|futureField/);
});
test('Складской контракт, производство, реализация готового п/ф, возврат, повтор и отключение',async()=>{
  const api=registry('team'), state=fixture();
  const catalog=[{id:'mushrooms',unit:'g'},{id:'stock',unit:'g'},{id:'rice',unit:'g'},{id:'cream',unit:'ml'}];
  const descriptor={id:'warehouse',type:'stock',version:'0.1-test',contract:1,
    capabilities:['stock.read','stock.prepare','stock.confirm','stock.post','stock.cancel','stock.reverse']};
  const handler=stock('team',catalog,{mushrooms:500,cream:200,rice:150});
  assert.throws(()=>api.register({...descriptor,contract:2},handler,[]));
  api.register(descriptor,handler,descriptor.capabilities);
  const call=(action,operationId='op1',payload,extra={})=>api.request('warehouse',{contract:1,tenantId:'team',operationId,action,payload,...extra}).then(r=>r.result);
  assert.deepEqual(await call('catalog'),catalog);
  await assert.rejects(call('balances','op1',null,{tenantId:'foreign'}));
  await assert.rejects(call('prepare','op1',{}));
  const prep=plan(state,{recipeId:'stock',revision:'r1',kind:'production',quantity:1,actualYield:1000});
  await call('prepare','op1',prep);await assert.rejects(call('post'));
  await call('confirm');await call('post');await call('post');
  assert.equal((await call('balances')).stock,1000);
  const sale=plan(state,{recipeId:'bowl',revision:'r2',kind:'sale',quantity:1});
  assert.deepEqual(sale.inputs,[{id:'rice',unit:'g',quantity:100},{id:'stock',unit:'g',quantity:100}]);
  await assert.rejects(call('prepare','op1',sale));await call('prepare','op2',sale);
  api.setOnline('warehouse',false);await assert.rejects(call('confirm','op2'));api.setOnline('warehouse',true);
  await call('confirm','op2');await call('post','op2');assert.equal((await call('balances')).stock,900);
  await call('reverse','op2');await call('reverse','op2');
  assert.deepEqual(await call('balances'),{rice:150,mushrooms:0,cream:0,stock:1000});
  await call('prepare','op3',prep);await call('confirm','op3');await assert.rejects(call('post','op3'));await call('cancel','op3');
});
test('Старый JSON, профиль и снимок версии проходят перенос и повторный расчёт',()=>{
  const state=S.parseJSON(JSON.stringify(fixture()));
  state.bureauBook={records:[{id:'rice-water',kind:'Коэффициент',revision:2,fields:{product:'Рис',method:'Варка',productId:'rice'},yieldPct:300}],history:[]};
  const row=state.recipes[1].ingredients[0];row.processing={name:'Рис · Варка',stages:[250],productId:'rice',profileId:'rice-water',revision:1};
  const next=S.parseJSON(S.stringify(state));
  assert.deepEqual(next.bureauBook,state.bureauBook);
  assert.deepEqual(next.recipes[1].ingredients[0].processing,row.processing);
  assert.equal(C.calcRecipe(next,'risotto').rows[0].massGrams,800);
});
test('Типизированные события, отказ в лишних правах и ограниченный журнал без содержимого',async()=>{
  const api=registry('lab'),descriptor={id:'analytics',type:'zone',version:'1.0',contract:1,capabilities:['presence.crossing','stock.post']};
  api.register(descriptor,r=>({direction:r.payload.direction}),['presence.crossing']);
  const envelope={tenantId:'lab',contract:1,operationId:'cross-1',action:'presence.crossing',payload:{sensorId:'s1',zoneId:'z1',direction:'in',group:'guest',count:1}};
  assert.equal((await api.request('analytics',envelope)).result.direction,'in');
  await assert.rejects(api.request('analytics',{...envelope,payload:{...envelope.payload,image:'private'}}));
  await assert.rejects(api.request('analytics',{...envelope,action:'post'}));
  assert.equal(api.journal().length,2);assert.doesNotMatch(JSON.stringify(api.journal()),/private|payload/);
});
test('Замена одной карточки сохраняет проверку связей, идентичный JSON и защиту другой вкладки',()=>{
  const old=fixture(), source=S.stringify(old), recipe=structuredClone(old.recipes[1]);
  recipe.ingredients[0].quantity=520;
  const edited=S.prepareRecipeSave(source,recipe);
  assert.equal(edited.source,S.stringify({...old,recipes:old.recipes.map(r=>r.id===recipe.id?recipe:r)}));
  const other={getItem:()=>'other',setItem(){throw Error('лишняя запись')}};
  assert.equal(edited.commit(other,source).ok,false);
  recipe.ingredients[0].refId='missing';
  assert.throws(()=>S.prepareRecipeSave(source,recipe));
  const unsafe=Object.defineProperty({},'id',{get(){throw Error('getter executed')}});
  assert.throws(()=>S.prepareRecipeSave(source,unsafe),/скрытое|вычисляемое/);
});
test('Порт проверки лицензии выключен автономно, отвергает чужое предприятие',async()=>{
  const {licenseStatus}=require('../js/bureau-integration'), ctx={tenantId:'lab',version:'1.2.0'};
  assert.equal((await licenseStatus(null,ctx)).status,'unconfigured');
  await assert.rejects(licenseStatus(async()=>({tenantId:'other'}),ctx));
  const result=await licenseStatus(async r=>({...r,status:'trial',capabilities:['stock.read'],checkedAt:'2026-12-03T00:00:00Z'}),ctx);
  assert.deepEqual(result.capabilities,['stock.read']);
});
