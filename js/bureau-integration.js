/* A trusted host grants capabilities when it installs an adapter. No network
 * listener, third-party scripts or automatic inventory posting in the browser. */
(function(root, factory) {
  if(typeof module==='object' && module.exports) module.exports=factory(require('./calculations'));
  else root.KitchenIntegration=factory(root.KitchenCalc);
})(globalThis, function(C) {
  'use strict';
  function identifier(s) {
    if(typeof s!=='string'|| !/^[a-zA-Z0-9_-]{1,200}$/.test(s)) throw Error('Некорректный идентификатор.');
    return s;
  }
  function positive(n) {
    if(!Number.isFinite(n)||n<=0) throw Error('Требуется конечное положительное количество.');
    return n;
  }
  function requirements(state, recipeId, batches) {
    positive(batches);
    const lookup=C.createRecipeLookup(state), recipe=lookup.recipes.get(identifier(recipeId));
    if(!recipe?.ingredients.length) throw Error('Нет рецептуры или состава.');
    const lines=new Map();
    for(const row of recipe.ingredients) {
      const item=lookup.products.get(row.refId), prep=lookup.recipes.get(row.refId);
      if(!item && prep?.type!=='prep') throw Error('Неизвестный ингредиент.');
      const unit=item?C.units[item.unit]?.base:'g';
      if(!unit || !item && !['kg','g'].includes(row.unit)) throw Error('Несовместимые единицы.');
      const quantity=C.convertProductQuantity(item||{},row.quantity,row.unit,unit);
      if(quantity===null) throw Error('Для списания требуется коэффициент пересчёта.');
      // The recipe stores raw input. A stocked preparation is already produced.
      const total=(lines.get(row.refId)?.quantity||0)+positive(quantity*batches);
      lines.set(row.refId,{id:row.refId,quantity:positive(total),unit});
    }
    return Array.from(lines.values());
  }
  function plan(state,{recipeId,revision,kind,quantity,actualYield}) {
    const recipe=state.recipes.find(r=>r.id===recipeId);
    if(!recipe || !['production','sale'].includes(kind)) throw Error('Неизвестная операция.');
    identifier(revision);positive(quantity);
    if((kind==='production')!==(recipe.type==='prep')) throw Error('Тип рецептуры не подходит для операции.');
    const batches=kind==='sale'?quantity/positive(recipe.portions):quantity;
    return {kind,recipeId,revision,inputs:requirements(state,recipeId,batches),
      output:kind==='production'?{id:recipeId,quantity:positive(actualYield),unit:'g'}:null};
  }
  const permissions={catalog:'stock.read',balances:'stock.read',prepare:'stock.prepare',confirm:'stock.confirm',post:'stock.post',cancel:'stock.cancel',reverse:'stock.reverse'};
  // Ports for future adapters. Only enumerated structured events cross the port.
  const eventFields={
    'kitchen.ticket':['orderId','recipeId','revision','servings'],
    'kitchen.ready':['orderId','recipeId'],
    'floor.order':['tableId','orderId','recipeId','revision','servings'],
    'bar.pour':['orderId','productId','millilitres'],
    'device.print':['orderId','documentId'],
    'register.receipt':['orderId','receiptId'],
    'presence.crossing':['sensorId','zoneId','direction','group','count']
  };
  function event(topic, data){
    if(!Object.hasOwn(eventFields,topic)||!data||typeof data!=='object')throw Error('Неизвестное событие.');
    const fields=eventFields[topic];
    if(Object.keys(data).length!==fields.length)throw Error('Лишние или незаполненные поля события.');
    const clean={};
    for(const key of fields){
      const v=data[key];
      if(['servings','millilitres','count'].includes(key)){
        positive(v);if(key==='count'&&!Number.isSafeInteger(v))throw Error('Неверное число пересечений.');
      }else if(key==='direction'){if(!['in','out'].includes(v))throw Error('Неизвестное направление.')}
      else if(key==='group'){if(!['guest','staff','unknown'].includes(v))throw Error('Неизвестная группа.')}
      else identifier(v);
      clean[key]=v;
    }
    return clean;
  }
  function registry(tenant) {
    identifier(tenant);
    const modules=new Map(), journal=[];
    function register(descriptor, handler, grants) {
      const {id,version,type,contract,capabilities}=descriptor;
      identifier(id);identifier(type);
      if(contract!==1 || typeof version!=='string' || !version || !Array.isArray(capabilities)||typeof handler!=='function') throw Error('Несовместимый адаптер.');
      if(modules.has(id)) throw Error('Модуль уже зарегистрирован.');
      const allowed=new Set(capabilities.filter(c=>grants.includes(c)));
      modules.set(id,{id,type,version,allowed,handler,online:true});
    }
    function entry(id){const m=modules.get(id);if(!m)throw Error('Модуль не зарегистрирован.');return m}
    async function request(id,envelope) {
      const m=entry(id), {contract,tenantId,operationId,action,payload}=envelope;
      const isEvent=Object.hasOwn(eventFields,action);
      const capability=isEvent?action:permissions[action];
      if(contract!==1||tenantId!==tenant||(!isEvent&&!Object.hasOwn(permissions,action))||!m.allowed.has(capability))throw Error('Несовместимый запрос или недостаточно прав.');
      identifier(operationId);
      let status='error';
      try{
        if(!m.online)throw Error('Модуль выключен. Операцию можно повторить с тем же номером.');
        const body=isEvent?event(action,payload):payload;
        const result=structuredClone(await m.handler(structuredClone({tenantId,operationId,action,payload:body})));
        status='ok';return {contract,tenantId,operationId,result};
      }finally{
        journal.push({at:new Date().toISOString(),tenantId,moduleId:id,operationId,action,status});
        if(journal.length>256)journal.shift();
      }
    }
    return {register,request,journal:()=>structuredClone(journal),setOnline(id,on){entry(id).online=on===true},
      list:()=>Array.from(modules.values(),m=>({id:m.id,type:m.type,version:m.version,contract:1,online:m.online,capabilities:[...m.allowed]}))};
  }
  // The host supplies the actual verification implementation (server or public-key
  // verifier). The calculator itself never trusts a date or unverified claims.
  async function licenseStatus(verifier, context) {
    if(typeof verifier!=='function')return {status:'unconfigured',capabilities:[]};
    const request={product:'kitchen-bureau',version:context.version,tenantId:identifier(context.tenantId)};
    if(typeof request.version!=='string'||!request.version)throw Error('Не указана версия приложения.');
    const reply=await verifier(request);
    if(!reply || reply.product!==request.product || reply.tenantId!==request.tenantId ||
       !['free','trial','professional','expired','unavailable'].includes(reply.status) ||
       !Array.isArray(reply.capabilities) || !reply.capabilities.every(c=>typeof c==='string') ||
       !Number.isFinite(Date.parse(reply.checkedAt)) || (reply.expiresAt!=null && !Number.isFinite(Date.parse(reply.expiresAt))))throw Error('Некорректный ответ модуля лицензирования.');
    return {status:reply.status,capabilities:[...reply.capabilities],expiresAt:reply.expiresAt??null,checkedAt:reply.checkedAt};
  }
  return Object.freeze({registry,requirements,plan,licenseStatus});
});
