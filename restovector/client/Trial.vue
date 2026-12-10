<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { savedBook, publication } from './bureau-source.js';
import { api } from './api.js';
import '../../js/calculations.js';
import '../../js/bureau-integration.js';
const props=defineProps({ page:String, me:Object, offline:Boolean });
const data=ref({}),error=ref(''),busy=ref(false),sale=ref(''),recipe=ref(''),table=ref(''),servings=ref(1),comment=ref('');
const prepId=ref(''), batches=ref(1), grams=ref(''), hall=ref('Зал'), seats=ref(4);
const source=ref(null),dish=ref(''),zone=ref('Кухня'),price=ref(''),cash=ref(''),outcome=ref('success');
const integrated=location.pathname==='/business/';
const createCard=ref(false),cardName=ref(''),cardPortions=ref(1),instructions=ref(''),rows=ref([]);
function newLine(){rows.value.push({key:crypto.randomUUID(),refId:data.value.catalog[0]?.id||'',quantity:1})}
watch(dish,()=>{
  const r=source.value?.recipes.find(x=>x.id===dish.value);
  price.value=r?.sellingPrice??'';
});
const selected=computed(()=>data.value.orders?.find(o=>o.id===sale.value));
const lines=computed(()=>(data.value.items||[]).filter(i=>i.sale===sale.value && i.state!=='cancelled'));
const total=computed(()=>lines.value.reduce((sum,i)=>sum+i.price*i.servings,0));
const amount=n=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n/100);
const statuses={sent:'Передано',ready:'Готово',served:'Выдано',queued:'В очереди',uncertain:'Требуется сверка',done:'Подтверждено адаптером'};
const draftKey=computed(()=>'restaurant-command:'+props.me.employee+':'+props.page);
const pending=ref(null);
function remember(value) {
  if(value) sessionStorage.setItem(draftKey.value,JSON.stringify(value));
  else sessionStorage.removeItem(draftKey.value);
  pending.value=value;
}
async function refresh(){
  try{
    data.value=await api(props.page);
    if(!selected.value)sale.value=data.value.orders?.[0]?.id||'';
    if(!data.value.menu?.some(x=>x.id===recipe.value))recipe.value=data.value.menu?.[0]?.id||'';
  }catch(e){error.value=e.message}
}
async function send(fields,retry=false){
  if(busy.value||(!retry&&pending.value))return;
  busy.value=true;error.value='';
  try {
    const body=retry?pending.value:{...fields,operation:crypto.randomUUID()};
    remember(body);
    await api(props.page,body);
    remember(null);
    if(body.command==='publish' && createCard.value){createCard.value=false;cardName.value='';rows.value=[];instructions.value='';cardPortions.value=1}
  }catch(e){error.value=e.message;if(e.status && e.status<500)remember(null)}
  finally{await refresh();busy.value=false}
}
onMounted(async()=>{
  try{pending.value=JSON.parse(sessionStorage.getItem(draftKey.value)||'null')}catch(e){error.value=e.message}
  await refresh();
  if(props.page==='recipes' && integrated){
    try{source.value=await savedBook();dish.value=source.value.recipes[0]?.id||''}catch(e){error.value=e.message}
  }
});
watch(()=>props.me.revision,()=>{if(!busy.value)refresh()});
async function loadFile(e){
  source.value=null;dish.value='';error.value='';
  try{const file=e.target.files[0];if(!file)return;
    const json=JSON.parse(await file.text());
    if(!Array.isArray(json.recipes)||!Array.isArray(json.products))throw Error('Выберите JSON из Кухонного бюро.');
    source.value=json;dish.value=json.recipes.find(r=>r.type==='dish')?.id||'';
  }catch(e){error.value=e.message}
}
function cents(value){
  if(!/^\d{1,10}([.,]\d{1,2})?$/.test(String(value)))throw Error('Введите сумму в рублях с точностью до копейки.');
  return Math.round(Number(String(value).replace(',','.'))*100);
}
function publish(){
  try{
    let book=source.value, r=book?.recipes.find(x=>x.id===dish.value);
    if(createCard.value){
      const products=data.value.catalog;
      const ingredients=rows.value.map(line=>({refId:line.refId,quantity:line.quantity,unit:products.find(p=>p.id===line.refId)?.unit}));
      if(!ingredients.length || !cardName.value.trim()) throw Error('Укажите название и состав.');
      r={id:crypto.randomUUID(),type:'dish',name:cardName.value.trim(),ingredients,portions:cardPortions.value,technology:instructions.value};
      book={products,recipes:[r]};
    }
    if(!r)throw Error('Выберите техкарту.');
    send(publication(book,r,zone.value,r.type==='prep'?0:cents(price.value),data.value.menu.find(x=>x.recipe===r.id)?.version||0));

  }catch(e){error.value=e.message}
}
function pay(){
  try {const c=cents(cash.value||0);
    if(c>total.value)throw Error('Сумма наличных превышает заказ.');
    if(confirm('Провести учебную оплату и списать ингредиенты?'))
      send({command:'test-pay',sale:sale.value,expected:selected.value.version,cash:c,card:total.value-c});
  }catch(e){error.value=e.message}
}
function step(command,i,extra={}){
  send({command,sale:i.sale,item:i.id,expected:i.version,...extra});
}
</script>
<template>
<section>
<h2>{{ me.modules[page] }}</h2>
<p v-if="error" role="alert" class="alert">{{error}}</p>
<button v-if="pending" :disabled="busy || offline" @click="send(null,true)">Сверить и повторить тот же запрос</button>
<fieldset :disabled="busy||offline||!!pending">
<template v-if="page==='recipes'">
<label v-if="!integrated">Резервная копия Кухонного бюро (JSON)<input type="file" accept=".json,application/json" @change="loadFile"></label>
<div v-if="integrated"><button @click="createCard=false">Из рецептов Бюро</button><button @click="createCard=true">Новая карта из продуктов склада</button></div>
<p v-if="integrated && !createCard && !source?.recipes.length">Сохраните рецепт в Бюро или составьте карту из продуктов склада.</p>
<form v-if="createCard || source?.recipes.length" @submit.prevent="publish">
<template v-if="createCard">
<label>Название блюда<input v-model="cardName" required maxlength="300"></label>
<label>Порции<input type="number" v-model.number="cardPortions" min="1" required></label>
<div v-for="line in rows" :key="line.key"><label>Ингредиент<select v-model="line.refId"><option v-for="p in data.catalog" :key="p.id" :value="p.id">{{p.name}} · {{p.unit}}</option></select></label>
<label>Количество на всю карту<input type="number" v-model.number="line.quantity" min="0.000001" step="any" required></label>
<button type="button" @click="rows=rows.filter(x=>x!==line)">Убрать строку</button></div>
<button type="button" :disabled="!data.catalog?.length" @click="newLine">Добавить ингредиент</button>
<label>Технология<textarea v-model="instructions" maxlength="50000"></textarea></label>
</template>
<label v-if="!createCard">Блюдо<select v-model="dish" required><option v-for="r in source.recipes.filter(x=>['dish','prep'].includes(x.type))" :value="r.id" :key="r.id">{{r.name}}</option></select></label>
<label>Производственная зона<select v-model="zone"><option>Кухня</option><option>Бар</option></select></label>
<label v-if="createCard || source?.recipes.find(x=>x.id===dish)?.type==='dish'">Утверждённая цена за порцию, ₽<input v-model="price" inputmode="decimal" required></label>
<button>Опубликовать версию</button>
</form>
<p v-for="r in data.menu" :key="r.id">{{r.name}} · версия {{r.version}} · {{r.zone}} · {{amount(r.price)}}</p>
</template>
<template v-if="page==='floor'">
<form @submit.prevent="send({command:'open',table})"><label>Стол<input v-model="table" list="trial-tables" required maxlength="100"></label><datalist id="trial-tables"><option v-for="t in data.tables" :key="t.id" :value="t.hall+' · '+t.name" /></datalist><button>Открыть заказ</button></form>
</template>
<template v-if="['floor','register'].includes(page)">
<label>Открытый заказ<select v-model="sale"><option v-for="o in data.orders" :key="o.id" :value="o.id">{{o.table_name}} · {{o.id.slice(0,8)}}</option></select></label>
<template v-if="selected">
<form v-if="page==='floor'" @submit.prevent="send({command:'add',sale,expected:selected.version,recipeVersion:recipe,servings,comment})">
<label>Блюдо<select v-model="recipe" required><option v-for="r in data.menu" :value="r.id" :key="r.id">{{r.name}} · {{amount(r.price)}}</option></select></label>
<label>Порции<input type="number" v-model.number="servings" min="1" max="1000" required></label>
<label>Комментарий<input v-model="comment" maxlength="500"></label><button>Передать в производство</button></form>
<article v-for="i in lines" :key="i.id"><b>{{i.name}} × {{i.servings}}</b> · {{statuses[i.state]}}
<button v-if="page==='floor' && i.state==='ready'" @click="step('serve',i)">Выдано</button>
<button v-if="page==='floor' && i.state==='sent'" @click="step('cancel-item',i)">Отменить позицию</button></article>
<p>Итого {{amount(total)}}</p>
<button v-if="page==='floor' && !lines.length" @click="send({command:'cancel-order',sale,expected:selected.version})">Отменить заказ</button>
<form v-if="page==='register'" @submit.prevent="pay"><label>Наличными, ₽ (остаток — картой)<input v-model="cash" inputmode="decimal" placeholder="0"></label>
<button :disabled="!lines.length||lines.some(i=>i.state!=='served')">Провести тестовую оплату</button></form>
</template></template>
<template v-if="['production','bar'].includes(page)">
<form v-if="data.preparations?.length" @submit.prevent="send({command:'produce',recipeVersion:prepId,batches,output:Math.round(Number(grams)*1000)})">
<label>Полуфабрикат<select v-model="prepId" required><option v-for="p in data.preparations" :key="p.id" :value="p.id">{{p.name}} · v{{p.version}}</option></select></label>
<label>Число закладок<input type="number" v-model.number="batches" min="1" required></label>
<label>Фактический выход, г<input type="number" v-model="grams" min="0.001" step="0.001" required></label><button>Оприходовать выход и списать сырьё</button></form>
<label>Тестовый принтер<select v-model="outcome"><option value="success">Основной в сети</option><option value="offline">Основной недоступен, резерв в сети</option><option value="lost-ack">Ответ устройства потерян</option></select></label>
<article v-for="i in data.items" :key="i.id"><b>{{i.zone}} · {{i.name}} × {{i.servings}}</b>
<p v-if="i.technology">{{i.technology}}</p><p>{{i.table_name}} · {{i.comment}} · {{statuses[i.state]}} · Печать: {{statuses[i.printing]}}</p>
<button v-if="i.printing==='queued' && i.state==='sent'" @click="step('test-print',i,{outcome})">Учебная печать</button>
<button v-if="i.state==='sent'" @click="step('ready',i)">Готово к выдаче</button></article>
</template>
<template v-if="page==='equipment'"><p>Учебные принтеры по рабочим местам</p><p v-if="!data.jobs?.length">Заданий печати пока нет.</p><p v-for="j in data.jobs" :key="j.zone+j.state+j.device">{{j.zone}} · {{j.device || 'Основной'}} · {{statuses[j.state] || j.state}} · {{j.jobs}}</p></template>
<template v-if="page==='management'  && data.sales!=null">
<form @submit.prevent="send({command:'table',hall,name:table,seats})"><label>Зал<input v-model="hall" required></label><label>Новый стол<input v-model="table" required></label><label>Мест<input v-model.number="seats" type="number" min="1" required></label><button>Добавить стол</button></form>
<p>Учебных продаж: {{data.sales}}</p><p>Выручка: {{amount(data.revenue)}}</p><p>Себестоимость по списаниям: {{amount(data.cost)}}</p><p>Валовая прибыль: {{amount(data.gross)}}</p>
</template></fieldset></section>
</template>
