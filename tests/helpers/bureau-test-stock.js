// Test adapter only. Its ledger survives connection changes within the test.
module.exports=function stock(tenant,catalog,opening) {
  let balances=new Map(Object.entries(opening));
  const ledger=new Map(), units=new Map(catalog.map(p=>[p.id,p.unit]));
  function validateLine(line) {
    if(!line||!units.has(line.id)||units.get(line.id)!==line.unit||!Number.isFinite(line.quantity)||line.quantity<=0)throw Error('Неверная товарная строка.');
  }
  return ({tenantId,action,operationId,payload})=>{
    if(tenant!==tenantId)throw Error('Чужое предприятие.');
    if(action==='catalog')return catalog;
    if(action==='balances')return Object.fromEntries(balances);
    let op=ledger.get(operationId);
    if(action==='prepare') {
      if(!payload||!['sale','production'].includes(payload.kind)||!payload.revision||!payload.recipeId || !Array.isArray(payload.inputs)||!payload.inputs.length)throw Error('Ошибочная операция.');
      payload.inputs.forEach(validateLine);
      if(payload.kind==='production')validateLine(payload.output);else if(payload.output!==null)throw Error('Ошибка реализации.');
      if(op && JSON.stringify(op.plan)!==JSON.stringify(payload))throw Error('Номер занят другой операцией.');
      if(!op){op={plan:structuredClone(payload),status:'prepared'};ledger.set(operationId,op)}
    }else{
      if(!op)throw Error('Операция не подготовлена.');
      if(action==='confirm'&&op.status==='prepared')op.status='confirmed';
      if(action==='cancel') {
        if(['posted','reversed'].includes(op.status))throw Error('Проведённая операция требует возврата.');
        op.status='cancelled';
      }
      if(action==='post'||action==='reverse'){
        const reverse=action==='reverse', end=reverse?'reversed':'posted';
        if(op.status===end)return {status:end};
        if(op.status!==(reverse?'posted':'confirmed'))throw Error('Недопустимый этап проведения.');
        const next=new Map(balances);
        function change(line,sign){const n=(next.get(line.id)||0)+line.quantity*sign;if(!Number.isFinite(n)||n<0)throw Error('Недостаточно остатка.');next.set(line.id,n)}
        for(const line of op.plan.inputs)change(line,reverse?1:-1);
        if(op.plan.output)change(op.plan.output,reverse?-1:1);
        balances=next;op.status=end;
      }
    }
    return {status:op.status};
  };
};
