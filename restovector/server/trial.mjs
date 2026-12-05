import { id, label, now, problem, log } from './db.mjs';

const limit = 1_000_000_000_000;
function integer(value, min = 0, max = limit) {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    problem(400, 'Проверьте количество, цену и единицы измерения.');
  return value;
}
const currentMenu = `SELECT r.id,r.recipe,r.version,r.name,r.zone,r.price FROM recipe_versions r
 WHERE r.version=(SELECT max(s.version) FROM recipe_versions s WHERE s.recipe=r.recipe)
 ORDER BY r.name,r.recipe`;
const openItems = `SELECT i.id,i.sale,i.servings,i.comment,i.state,r.name,r.zone,r.price,o.table_name,o.version
 FROM order_items i JOIN dining_orders o ON o.id=i.sale JOIN recipe_versions r ON r.id=i.recipe_version
 WHERE o.state='open'`;
export function trialView(db, page, actor) {
  if (page === 'management') return db.prepare(`SELECT count(*) sales,
    coalesce(sum(cash+card),0) revenue,coalesce(sum(cost),0) cost,
    coalesce(sum(cash+card-cost),0) gross FROM test_payments`).get();
  if (page === 'recipes') return {menu:db.prepare(currentMenu).all(),
    products:db.prepare('SELECT id,name,unit,combined FROM stock_products ORDER BY name').all()};
  if (page === 'production') return {items:db.prepare(`SELECT i.id,i.sale,i.servings,i.comment,i.state,
    r.zone,r.name,o.table_name,o.version,p.state printing FROM order_items i
    JOIN recipe_versions r ON r.id=i.recipe_version JOIN dining_orders o ON o.id=i.sale
    JOIN print_jobs p ON p.id=i.id WHERE o.state='open' AND i.state IN ('sent','ready') ORDER BY i.rowid`).all()};
  const own = page === 'floor' && !actor.owner;
  return {orders:db.prepare("SELECT * FROM dining_orders WHERE state='open'" + (own?' AND employee=?':'') + ' ORDER BY rowid').all(...(own?[actor.employee]:[])),
    items:db.prepare(openItems+(own?' AND o.employee=?':'')+' ORDER BY i.rowid').all(...(own?[actor.employee]:[])),
    menu:page==='floor'?db.prepare(currentMenu).all():[]};
}
function publish(db,b,a) {
  const recipe=label(b.recipe,200), zone=label(b.zone), name=label(b.name,300);
  if (!Array.isArray(b.inputs)||!b.inputs.length||b.inputs.length>250) problem(400,'Проверьте состав техкарты.');
  const seen=new Set();
  const inputs=b.inputs.map(line=>{
    if (!line || typeof line.id!=='string' || seen.has(line.id)) problem(400,'Повтор или ошибка в составе.');
    seen.add(line.id);
    const p=db.prepare('SELECT * FROM stock_products WHERE id=?').get(line.id);
    if (!p) problem(409,'Сначала свяжите ингредиент со складским справочником.');
    const unit=['g','kg'].includes(p.unit)?'g':['ml','l'].includes(p.unit)?'ml':'pcs';
    if (line.unit!==unit) problem(409,'Размерность ингредиента и склада различается.');
    const quantity=integer(line.quantity,1);
    const pieces=integer(line.pieces??0);
    if (Boolean(p.combined)!==Boolean(pieces)) problem(400,'Уточните количество штук для комбинированного продукта.');
    return {id:p.id,unit,quantity,pieces};
  });
  const prior=db.prepare('SELECT max(version) v FROM recipe_versions WHERE recipe=?').get(recipe).v??0;
  if (b.previous!==prior) problem(409,'Техкарта изменилась. Сверьте опубликованную версию.');
  const key=id();
  db.prepare('INSERT INTO recipe_versions VALUES(?,?,?,?,?,?,?,?,?)').run(key,recipe,prior+1,name,zone,integer(b.price),JSON.stringify(inputs),a.employee,now());
  log(db,'Публикация техкарты',a,key);
  return {id:key,version:prior+1};
}
function closeSale(db,order,b,actor) {
  const items=db.prepare(`SELECT i.id,i.servings,i.state,r.price,r.inputs FROM order_items i JOIN recipe_versions r
    ON i.recipe_version=r.id WHERE i.sale=? AND i.state<>'cancelled'`).all(order.id);
  if (!items.length || items.some(i=>i.state!=='served')) problem(409,'Сначала подтвердите выдачу всех блюд.');
  const total=integer(items.reduce((sum,i)=>sum+i.price*i.servings,0));
  const cash=integer(b.cash), card=integer(b.card);
  if (cash+card!==total) problem(400,'Суммы оплаты должны совпадать с суммой заказа.');
  let cost=0;
  for (const i of items) for (const line of JSON.parse(i.inputs)) {
    const quantity=integer(line.quantity*i.servings,1), pieces=integer(line.pieces*i.servings);
    const bal=db.prepare("SELECT * FROM stock_balances WHERE place='kitchen' AND product=?").get(line.id);
    if (!bal || bal.quantity<quantity || bal.pieces<pieces ||
        ((bal.pieces>0 || pieces>0) && (bal.quantity===quantity)!==(bal.pieces===pieces)))
      problem(409,'Остатка на кухне недостаточно для подтверждения продажи.');
    const cents=Number((BigInt(bal.cents)*BigInt(quantity)+BigInt(bal.quantity)/2n)/BigInt(bal.quantity));
    cost=integer(cost+cents);
    db.prepare(`UPDATE stock_balances SET quantity=quantity-?,pieces=pieces-?,cents=cents-?
      WHERE place='kitchen' AND product=?`).run(quantity,pieces,cents,line.id);
    db.prepare('INSERT INTO sale_usage VALUES(?,?,?,?,?)').run(i.id,line.id,quantity,pieces,cents);
  }
  db.prepare('INSERT INTO test_payments VALUES(?,?,?,?,?,?,?)').run(order.id,b.operation,cash,card,cost,now(),actor.employee);
  db.prepare("UPDATE dining_orders SET state='closed' WHERE id=?").run(order.id);
}
export function postTrial(db,page,b,a) {
  if(page==='recipes' && b.command==='publish') return publish(db,b,a);
  if(page==='floor' && b.command==='open') {
    const key=b.operation;
    db.prepare("INSERT INTO dining_orders(id,employee,table_name,state) VALUES(?,?,?,'open')").run(key,a.employee,label(b.table));
    log(db,'Открытие заказа',a,key);
    return {id:key,version:1};
  }
  if (!['floor','production','register'].includes(page) || typeof b.sale!=='string') problem(400,'Неизвестная команда.');
  const order=db.prepare('SELECT * FROM dining_orders WHERE id=?').get(b.sale);
  if (!order) problem(404,'Заказ не найден.');
  if (page==='floor' && !a.owner && a.employee!==order.employee) problem(403,'Заказ закреплён за другим официантом.');
  if (order.state!=='open'||b.expected!==order.version) problem(409,'Состояние заказа изменилось. Обновите список.');
  if (page==='floor' && b.command==='add') {
    const r=db.prepare('SELECT r.id FROM recipe_versions r WHERE id=? AND version=(SELECT max(version) FROM recipe_versions WHERE recipe=r.recipe)').get(label(b.recipeVersion));
    if (!r) problem(409,'Обновите меню.');
    const key=id(), comment=b.comment?label(b.comment,500):'';
    db.prepare("INSERT INTO order_items VALUES(?,?,?,?,?,'sent')").run(key,order.id,r.id,integer(b.servings,1,1000),comment);
    db.prepare("INSERT INTO print_jobs SELECT ?,zone,'queued',NULL FROM recipe_versions WHERE id=?").run(key,r.id);
  } else if (page==='register' && b.command==='test-pay') closeSale(db,order,b,a);
  else if (page==='floor' && b.command==='cancel-order') {
    if(db.prepare("SELECT 1 FROM order_items WHERE sale=? AND state<>'cancelled'").get(order.id))
      problem(409,'Сначала отмените позиции.');
    db.prepare("UPDATE dining_orders SET state='cancelled' WHERE id=?").run(order.id);
  } else {
    const item=db.prepare('SELECT * FROM order_items WHERE id=? AND sale=?').get(label(b.item),order.id);
    if(!item) problem(404,'Позиция заказа не найдена.');
    if (page==='production' && b.command==='test-print') {
      const job=db.prepare('SELECT * FROM print_jobs WHERE id=?').get(item.id);
      if (job.state!=='queued' || item.state!=='sent') problem(409,'Печать уже обрабатывалась. Требуется сверка.');
      if (!['success','offline','lost-ack'].includes(b.outcome)) problem(400,'Выберите результат тестового адаптера.');
      const state=b.outcome==='lost-ack'?'uncertain':'done';
      const device=b.outcome==='offline'?'РЕЗЕРВНАЯ ПЕЧАТЬ · '+job.zone:job.zone;
      db.prepare('UPDATE print_jobs SET state=?,device=? WHERE id=?').run(state,device,job.id);
    } else {
      const next = page==='production' && b.command==='ready' && item.state==='sent' ? 'ready'
        : page==='floor' && b.command==='serve' && item.state==='ready' ? 'served'
        : page==='floor' && b.command==='cancel-item' && item.state==='sent' ? 'cancelled' : null;
      if (!next) problem(409,'Команда недоступна на этом этапе.');
      db.prepare('UPDATE order_items SET state=? WHERE id=?').run(next,item.id);
    }
  }
  db.prepare('UPDATE dining_orders SET version=version+1 WHERE id=?').run(order.id);
  log(db,'Заказ · '+b.command,a,order.id);
  return {id:order.id,version:order.version+1};
}
