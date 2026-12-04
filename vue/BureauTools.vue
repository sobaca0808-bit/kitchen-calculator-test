<script setup lang="ts">
import { ref, computed, reactive, onMounted, onBeforeUnmount } from 'vue';
defineEmits<{close:[]}>();
const props = defineProps<{ entry: string }>();
const k = globalThis as any,
  C = k.KitchenCalc,
  api = k.KitchenBureauDesk;
const modal = ref<HTMLDialogElement>(),
  tab = ref(props.entry),
  error = ref(''),
  search = ref(''),
  tool = ref('Единицы'),
  book = ref(api.book()),
  dishes = ref<any[]>([]);
const tools = [
  'Единицы',
  'Сырьё и готовый выход',
  'Цепочка обработки',
  'Пекарские проценты',
  'Соль и сахар',
  'Смешивание',
  'Разбавление',
  'Формы и противни',
  'Температура',
  'Производственная партия',
];
const f = reactive({
  mass: '1000',
  from: 'г',
  to: api.productEditing() ? 'кг' : 'мл',
  density: api.productEditing() ? '' : String(book.value.records.find((r:any)=>r.id==='water-20')?.density||''),
  factor:'1', factorMode:'factor', change:'0',
  steps: '80;75',
  reverse: false,
  percent: '2',
  parts: '65;2;1',
  names: 'Вода; соль; дрожжи',
  base: 'массы воды',
  mixed:false,extraUnit:'г',extraMass:'0',
  second: '500',
  other: '10',
  shape: 'round',
  shape2: 'round',
  x: '20',
  y: '30',
  h: '5',
  count: '1',
  x2: '24',
  y2: '30',
  h2: '5',
  count2: '1',
  productId:'',title:'',doneness:'',
  method: '',
  product: '',
  finish: '600',
  temp: '',
  minutes: '',
  note: '',
  source: '',
  target: '',
  label: '',
  cost: '',
  units: '10',
});
const formatter = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 10 });
const full = (v: number) => formatter.format(v);
const displayAmount = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3});
function profileCosts(row:any){
  const product=api.products().find((p:any)=>p.id===row.fields.productId);
  if(!product || row.kind!=='Коэффициент' || !api.business())return '';
  const price=C.productBasePrice(product);
  const kg=C.convertProductQuantity(product,1000,'g',price.unit);
  if(kg===null || price.value===null || !(row.yieldPct>0))return '';
  const batch=C.batchYield(1000,row.yieldPct/100,false,kg*price.value);
  return ' · '+displayAmount.format(batch.perKg)+' ₽/кг готового продукта';
}
const list = (s: string) =>
  s.split(';').map((v) => {
    const n = C.parseNumber(v);
    if (n == null) throw Error('Заполните все значения через точку с запятой.');
    return n;
  });
const number = (s: string) => {
  const n = C.parseNumber(s);
  if (n == null) throw Error('Заполните числовое поле.');
  return n;
};
const result = computed(() => {
  try {
    let value: number,
      unit = 'г',
      details = '';
    switch (tool.value) {
      case 'Единицы':
        value = C.convert(f.mass, f.from, f.to, f.density);
        if(f.mixed){
          value += C.convert(f.extraMass, f.extraUnit, f.to, f.density);
          if (!Number.isFinite(value)) throw Error('Результат выходит за диапазон.');
        }
        unit = f.to;
        break;
      case 'Сырьё и готовый выход': {
        const v=f.factorMode==='measured'?f.finish:f.factorMode==='percent'?f.change:f.factor;
        const factor=C.yieldFactor(f.factorMode,v,f.mass,f.reverse);
        const batch=C.batchYield(f.mass,factor,f.reverse, f.cost==='' ? null : number(f.cost));
        value=f.reverse?batch.raw:batch.finished;
        details='Коэффициент '+full(batch.factor)+' · изменение '+full(batch.changePercent)+' %'+(batch.perKg===null?'':' · '+full(batch.perGram)+' ₽/г · '+full(batch.perKg)+' ₽/кг готового продукта');
        break;
      }
      case 'Цепочка обработки':
        value = C.processing(f.mass, list(f.steps), f.reverse);
        details = 'Выход ' + full(C.processing(100, list(f.steps))) + '%';
        break;
      case 'Пекарские проценты': {
        const b = C.baker(f.mass, list(f.parts), f.reverse);
        value = f.reverse ? b.flour : b.total;
        details =
          'Мука ' +
          full(b.flour) +
          ' г · ' +
          b.ingredients
            .map(
              (w: number, i: number) => (f.names.split(';')[i]?.trim() || 'Добавка') + ' ' + full(w) + ' г',
            )
            .join(' · ') +
          ' · гидратация ' +
          full(list(f.parts)[0]) +
          '%';
        break;
      }
      case 'Соль и сахар':
        value = C.scale(f.mass, 100, C.fraction(f.percent) * 100);
        details = 'Доля от ' + f.base;
        break;
      case 'Смешивание':
        value = C.mix(f.mass, f.percent, f.second, f.other);
        unit = '% всей смеси';
        break;
      case 'Разбавление':
        value = C.dilute(f.mass, f.percent, f.other);
        details = 'Добавьте указанную массу воды';
        break;
      case 'Температура':
        value = C.temperature(f.mass, f.reverse ? 'F' : 'C');
        unit = f.reverse ? '°C' : '°F';
        break;
      case 'Формы и противни':
        value = C.scale(
          f.mass,
          C.panVolume(f.shape, f.x, f.y, f.h, f.count),
          C.panVolume(f.shape2, f.x2, f.y2, f.h2, f.count2),
        );
        details = 'Равная плотность и равномерное заполнение';
        break;
      default: {
        const target = C.scale(f.mass, 1, f.units);
        value = C.processing(target, list(f.steps), true);
        details = 'Готовый выход ' + full(target) + ' г';
        if (api.business() && f.cost !== '')
          details += ' · продуктовая стоимость ' + full(C.scale(value, 1000, f.cost)) + ' ₽';
      }
    }
    return { value, unit, text: (Math.abs(value)>0 && Math.abs(value)<.001 ? full(value) : displayAmount.format(value)) + ' ' + unit, details };
  } catch (e: any) {
    return { text: '', details: e.message };
  }
});
function commit(next: any) {
  try {
    api.save(next);
    book.value = api.book();
    error.value = '';
    return true;
  } catch (e: any) {
    error.value = e.message;
    return false;
  }
}
function keep() {
  if (!result.value.text) return;
  const row = {
    id: api.id(),
    tool: tool.value,
    fields: { ...f },
    text: result.value.text,
    note: f.label,
    time: new Date().toISOString(),
  };
  commit({ ...book.value, history: [row, ...book.value.history] });
}
const basis = ref('count'),
  target = ref(1),
  selectedRow = ref('');
const scaled = computed(() => {
  try {
    return api.scale(basis.value, target.value, false);
  } catch (e: any) {
    return { error: e.message };
  }
});
function applyPackageQuantity() {
  try {
    api.applyProduct(result.value.value, result.value.unit, f.density);
    modal.value?.close();
  } catch (e: any) {
    error.value = e.message;
  }
}
const profileId=ref(''), profileGrams=ref(''), profileDirection=ref('raw');
const profilesForRow=computed(()=>{
  const id=api.rows().find((r:any)=>r.id===selectedRow.value)?.refId;
  return book.value.records.filter((p:any)=>id && p.kind==='Коэффициент' && p.fields.productId===id);
});
function attachProfile(){
  try{api.attachProfile(selectedRow.value,profileId.value,profileGrams.value,profileDirection.value==='finished');modal.value?.close()}
  catch(e:any){error.value=e.message}
}
function writeIngredient(){
  try{api.setIngredient(selectedRow.value,result.value.value,result.value.unit);modal.value?.close()}
  catch(e:any){error.value=e.message}
}
function resize() {
  try {
    api.scale(basis.value, target.value, true);
    modal.value?.close();
  } catch (e: any) {
    error.value = e.message;
  }
}
function stages(remove = false) {
  try {
    api.stages(selectedRow.value, remove ? [] : list(f.steps), remove ? '' : f.method);
    modal.value?.close();
  } catch (e: any) {
    error.value = e.message;
  }
}
const savedId = ref(''),
  kind = ref('Коэффициент'),
  query = ref('');
function record() {
  try {
    const before = number(f.mass),
      after = number(f.finish);
    if (!before || !f.product.trim() || !f.method.trim())
      throw Error('Укажите продукт, условия и положительную исходную массу.');
    const yieldPct = C.scale(100, before, after);
    if (kind.value === 'Плотность' && (!after || !f.source.trim()))
      throw Error('Нужны объём и источник измерения.');
    const previous=book.value.records.find((r:any)=>r.id===savedId.value);
    if(f.productId && kind.value==='Коэффициент' && !after)throw Error('Укажите положительный выход профиля.');
    const record = {
      revision:(previous?.revision||0)+1,
      id: savedId.value || api.id(),
      kind: kind.value,
      fields: { ...f },
      yieldPct,
      density: after ? before / after : null,
    };
    if (
      commit({
        ...book.value,
        records: [...book.value.records.filter((r: any) => r.id !== record.id), record],
      })
    )
      savedId.value = '';
  } catch (e: any) {
    error.value = e.message;
  }
}
function apply(row: any) {
  if (row.kind === 'Плотность') {
    tool.value = 'Единицы';
    f.density = String(row.density);densityId.value=row.id;
  } else {
    tool.value = 'Цепочка обработки';
    f.steps = String(row.yieldPct);
    f.method = row.fields.method;
  }
  tab.value = 'Конвертер';
}
function del(key: string, id: string) {
  if(key==='records' && api.profileInUse(id)){error.value='Профиль используется в рецептуре.';return;}
  if (confirm('Удалить выбранную запись?'))
    commit({ ...book.value, [key]: book.value[key].filter((r: any) => r.id !== id) });
}
function transfer() {
  try {
    api.apply(
      result.value.value,
      tool.value,
      tool.value === 'Цепочка обработки' ? f.method + ' · ' + f.steps + '%' : '',
    );
    modal.value?.close();
  } catch (e: any) {
    error.value = e.message;
  }
}
let menuRequest:AbortController|null=null
onBeforeUnmount(()=>menuRequest?.abort())
async function menu() {
  menuRequest?.abort()
  const request=new AbortController();menuRequest=request
  try {
    const items=await api.menu(request.signal);if(request.signal.aborted)return;dishes.value=items;
    error.value = '';
  } catch (e: any) {
    error.value = e.message;
  }
}
const guestPreview = ref(false);
function guestDocument() {
  const doc = document.implementation.createHTMLDocument('Меню');
  doc.documentElement.lang = 'ru';
  const view = doc.createElement('meta');
  view.name = 'viewport';
  view.content = 'width=device-width, initial-scale=1';
  doc.head.append(view);
  const style = doc.createElement('style');
  style.textContent='*{box-sizing:border-box}body{max-width:56rem;margin:auto;padding:clamp(16px,5vw,56px);font:17px/1.5 Georgia,serif;background:#f8f5ed;color:#173c36}h1{font-size:2.6rem;border-bottom:3px double #749486}article{display:flow-root;padding:1.2rem 0;border-bottom:1px solid #ccc9b9}article img{float:right;max-width:42%;border-radius:8px;margin:0 0 8px 12px}h2{margin:.25rem 0}p{margin:.35rem 0}small{color:#36594e}';
  doc.head.append(style);
  const title=doc.createElement('h1');title.textContent='Меню';doc.body.append(title);
  for (const d of dishes.value) {
    const article = doc.createElement('article');
    for (const [tag, str] of [
      ['small', d.category],
      ['h2', d.name],
      ['p', d.description],
      ['p', d.weight + ' · ' + d.price],
    ]) {
      const el = doc.createElement(tag);
      el.textContent = str;
      article.append(el);
    }
    if (d.image) {
      const img = doc.createElement('img');
      img.src = d.image;
      img.width = 220;
      img.alt = d.name;
      article.prepend(img);
    }
    doc.body.append(article);
  }
  return '<!doctype html>' + doc.documentElement.outerHTML;
}
function downloadMenu() {
  const url = URL.createObjectURL(
    new Blob([guestDocument()], { type: 'text/html;charset=utf-8' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Меню.html';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const densities=computed(()=>book.value.records.filter((r:any)=>r.kind==='Плотность'));
const densityId=ref(f.density?'water-20':'');
const memo=ref(book.value.memo||'');
const toolNames:Record<string,string>={'Единицы':'Масса ↔ Объём','Цепочка обработки':'Последовательная обработка'};
const glyphs=[
  'M12 2C10 6 4 12 4 16a8 8 0 0 0 16 0c0-4-6-10-8-14ZM8 15q0 4 4 4',
  'M4 5h16M8 3v17m-4-4 4 4 4-4m4-11v15m-4-12 4-4 4 4',
  'M2 7h15m-4-4 4 4-4 4M22 17H7m4-4-4 4 4 4',
  'M5 19 19 5m-9 2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm10 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  'm3 8 9-5 9 5-9 5-9-5Zm0 0v9l9 5 9-5V8m-9 5v9',
  'M4 14h16c-1 5-4 7-8 7s-7-2-8-7Zm3-3 10-9m-3 1 4 4',
  'M9 2h6m-5 0v6l-6 11a2 2 0 0 0 2 3h12a2 2 0 0 0 2-3L14 8V2M7 15h10',
  'M3 8h18v11H3zM6 4h12M6 12h1m3 0h1m3 0h1',
  'M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0Zm3-6v10m5-12h4m-4 4h3',
  'm2 8 10-5 10 5-10 5L2 8Zm0 5 10 5 10-5M2 17l10 5 10-5'
];
function changeDensity(){const item=densities.value.find((r:any)=>r.id===densityId.value);f.density=item?String(item.density):''}
function resume(row:any){Object.assign(f,row.fields);densityId.value='';tool.value=row.tool;tab.value='Конвертер'}
onMounted(() => {
  modal.value?.showModal();
  if (tab.value === 'Меню') menu();
});
</script>
<template>
  <dialog ref="modal" class="bureau-desk" aria-labelledby="desk-heading" @close="$emit('close')">
    <header>
      <div class="desk-brand"><img :src="'icons/bureau.webp'" width="56" height="56" alt=""><div><small>СИНТЕЗ МЕРЫ</small><h2 id="desk-heading">{{ tab==='Конвертер'?'Кухонный конвертер':tab }}</h2></div></div>
      <button @click="modal?.close()">Закрыть</button>
    </header>
    <nav>
      <button
        v-for="name in [
          'Конвертер',
          ...(api.editing() ? ['Масштаб рецептуры'] : []),
          'Справочники',
          'Записная книжка',
          'Меню',
        ]"
        :key="name" :aria-pressed="tab === name"
        @click="
          tab = name;
          error = '';
          if (name === 'Меню') menu(); else menuRequest?.abort();
        "
      >
        {{ name }}
      </button>
    </nav>
    <div :class="{'desk-layout':tab==='Конвертер'}">
    <aside v-if="tab==='Конвертер'" class="tool-rail" aria-label="Инструменты конвертера">
      <button v-for="(t,i) in tools" :key="t" @click="tool=t" :aria-pressed="tool===t"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="glyphs[i]"/></svg>{{toolNames[t]||t}}</button>
    </aside>
    <section v-if="tab === 'Конвертер'" class="tool-sheet">
      <h3 class="tool-heading"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path :d="glyphs[tools.indexOf(tool)]"/></svg>{{toolNames[tool]||tool}}</h3>
      <p v-if="tool==='Единицы'">Перевод массы и объёма с учётом плотности продукта</p>
      <div v-if="tool==='Единицы'" class="tool-direction">
        <button :aria-pressed="f.from==='г' && f.to==='мл'" @click="f.from='г';f.to='мл'">Граммы → миллилитры</button>
        <button :aria-pressed="f.from==='мл' && f.to==='г'" @click="f.from='мл';f.to='г'">Миллилитры → граммы</button>
      </div>
      <label v-if="tool==='Единицы'">Продукт и условия<select v-model="densityId" @change="changeDensity"><option value="">Своя плотность</option><option v-for="r in densities" :key="r.id" :value="r.id">{{r.fields.product}} · {{r.fields.temp||'—'}} °C</option></select></label>

      <label v-if="tool==='Единицы'">Плотность, г/мл<input v-model="f.density" @input="densityId=''" inputmode="decimal"></label>
      <label class="mass-input"
        >{{
          tool === 'Температура'
            ? 'Температура'
            : tool === 'Единицы'
              ? 'Количество'
              : tool === 'Производственная партия'
                ? 'Масса изделия, г'
                : tool === 'Пекарские проценты'
                  ? f.reverse
                    ? 'Масса теста, г'
                    : 'Масса всей муки, г'
                  : ['Цепочка обработки','Сырьё и готовый выход'].includes(tool) && f.reverse
                    ? 'Готовый выход, г'
                    : 'Исходная масса, г'
        }}<input v-model="f.mass" inputmode="decimal"
      /></label>
      <div v-if="tool==='Единицы'" class="unit-result"><small>Результат</small><output>{{result.text||result.details}}</output></div>
      <template v-if="tool === 'Единицы'"
        ><label v-for="key in ['from', 'to'] as const"
          >{{ key === 'from' ? 'Из' : 'В'
          }}<select v-model="f[key]">
            <option v-for="(_, u) in C.measures">{{ u }}</option>
          </select></label
        ><label><input type="checkbox" v-model="f.mixed">Добавить вторую величину</label>
        <template v-if="f.mixed"><label>Дополнительное количество<input v-model="f.extraMass" inputmode="decimal"></label><label>Единица второй величины<select v-model="f.extraUnit"><option v-for="(_,u) in C.measures">{{u}}</option></select></label></template>
        <button v-if="api.productEditing() && result.text" @click="applyPackageQuantity">Внести в количество упаковки</button>
        <small>С плотностью результат приблизительный. US — жидкие меры, UK — имперские.</small></template
      >
      <template v-if="tool==='Сырьё и готовый выход'">
        <label>Способ задания выхода<select v-model="f.factorMode"><option value="factor">Коэффициент</option><option value="percent">Процент изменения</option><option value="measured">Два измерения массы</option></select></label>
        <label v-if="f.factorMode==='percent'">Изменение массы, % (+/−)<input v-model="f.change" inputmode="text"></label>
        <label v-else-if="f.factorMode==='measured'">{{f.reverse?'Измеренная масса сырья, г':'Измеренная готовая масса, г'}}<input v-model="f.finish" inputmode="decimal"></label>
        <label v-else>Коэффициент выхода (готовое / сырое)<input v-model="f.factor" inputmode="decimal"></label>
        <label>Стоимость всей партии сырья, ₽<input v-model="f.cost" inputmode="decimal"></label>
        <label><input type="checkbox" v-model="f.reverse">Рассчитать сырьё по готовой массе</label>
      </template>
      <label v-if="['Цепочка обработки', 'Производственная партия'].includes(tool)"
        >Выход каждого этапа, % через «;» (рост допускается)<input v-model="f.steps"
      /></label>
      <label v-if="tool === 'Цепочка обработки'"
        >Названия операций<input v-model="f.method" placeholder="Зачистка; жарка"
      /></label>
      <label v-if="tool === 'Пекарские проценты'"
        >Ингредиенты через «;» (первой укажите воду)<input v-model="f.names" /></label
      ><label v-if="tool === 'Пекарские проценты'"
        >Вода и остальные ингредиенты, % от муки через «;»<input v-model="f.parts"
      /></label>
      <label v-if="['Цепочка обработки', 'Температура', 'Пекарские проценты'].includes(tool)"
        ><input type="checkbox" v-model="f.reverse" />{{
          tool === 'Температура' ? 'Из °F в °C' : 'Обратный расчёт'
        }}</label
      >
      <label v-if="tool === 'Соль и сахар'"
        >База процента<select v-model="f.base">
          <option v-for="b in ['массы воды', 'массы продукта', 'массы муки', 'массы всей смеси']">
            {{ b }}
          </option>
        </select></label
      >
      <label v-if="['Соль и сахар', 'Разбавление', 'Смешивание'].includes(tool)"
        >Исходная доля, %<input v-model="f.percent" /></label
      ><label v-if="tool === 'Смешивание'">Масса второго раствора, г<input v-model="f.second" /></label
      ><label v-if="['Смешивание', 'Разбавление'].includes(tool)"
        >{{ tool === 'Смешивание' ? 'Доля во втором растворе' : 'Целевая доля' }}, %<input v-model="f.other"
      /></label>
      <template v-if="tool === 'Производственная партия'"
        ><label>Количество изделий<input v-model="f.units" /></label
        ><label v-if="api.business()">Стоимость сырья, ₽/кг<input v-model="f.cost" /></label
      ></template>
      <template v-if="tool === 'Формы и противни'"
        ><fieldset v-for="suffix in ['', '2']">
          <legend>{{ suffix ? 'Новая форма' : 'Исходная форма' }}</legend>
          <select v-model="f['shape' + suffix]">
            <option value="round">Круглая</option>
            <option value="rect">Прямоугольная</option></select
          ><label
            v-for="[key, label] in [
              ['x', 'Диаметр / длина, см'],
              ['y', 'Ширина прямоугольника, см'],
              ['h', 'Высота заполнения, см'],
              ['count', 'Количество форм'],
            ]"
            >{{ label }}<input v-model="f[key + suffix]"
          /></label></fieldset
      ></template>
      <fieldset v-if="tool === 'Цепочка обработки' && api.editing()">
        <legend>Дополнительная обработка ингредиента</legend>
        <select v-model="selectedRow">
          <option value="">Выберите ингредиент</option>
          <option v-for="r in api.rows()" :value="r.id">{{ r.name }}</option></select
        ><button @click="stages()">Закрепить этапы в рецепте</button
        ><button @click="stages(true)">Снять этапы</button>
      </fieldset>
      <fieldset v-if="api.editing() && C.measures[result.unit] && result.value>0"><legend>Количество в рецептуре</legend><label>Ингредиент<select v-model="selectedRow"><option value="">Выберите строку</option><option v-for="r in api.rows()" :value="r.id">{{r.name}} · {{r.quantity}} {{r.unit}}</option></select></label><button :disabled="!selectedRow" @click="writeIngredient">Подставить количество в черновик</button></fieldset>
      <fieldset v-if="api.editing() && tool==='Цепочка обработки' && selectedRow">
        <legend>Профиль продукта</legend>
        <template v-if="profilesForRow.length">
          <label>Технологический профиль<select v-model="profileId"><option value="">Выберите профиль</option><option v-for="p in profilesForRow" :key="p.id" :value="p.id">{{p.fields.title||p.fields.method}} · {{p.fields.doneness}} · v{{p.revision||1}}</option></select></label>
          <label>Количество относится к<select v-model="profileDirection"><option value="raw">Сырью</option><option value="finished">Готовому продукту</option></select></label>
          <label>Масса для профиля, г<input v-model="profileGrams" inputmode="decimal"></label>
          <button :disabled="!profileId || !profileGrams" @click="attachProfile">Внести профиль и массу в строку</button>
        </template><p v-else>Добавьте измерение для этого продукта в справочник коэффициентов.</p>
      </fieldset>
      <output v-if="tool!=='Единицы'">{{ result.text }} {{ result.details }}</output
      ><label>Заметка к результату<input v-model="f.label" /></label
      ><button :disabled="!result.text" @click="keep">Записать расчёт</button
      ><button
        v-if="
          api.editing() &&
          !(['Цепочка обработки','Сырьё и готовый выход'].includes(tool) && f.reverse) &&
          result.unit === 'г' &&
          result.value > 0
        "
        @click="transfer"
      >
        Внести в выход рецепта
      </button>
      <img class="desk-worktop" :src="'assets/bureau-measuring-jug.webp'" alt="">
    </section>
    <aside v-if="tab==='Конвертер'" class="desk-side">
      <section class="choose-tool">      <div class="tool-picker">
      <label>Найти инструмент<input v-model="search" type="search" /></label
      ><label
        >Инструмент<select aria-label="Инструмент" v-model="tool">
          <option v-for="t in tools.filter((t) => t.toLowerCase().includes(search.toLowerCase()))">
            {{ t }}
          </option>
        </select></label></div></section>
      <section><h3>Быстрая записная книжка</h3><textarea aria-label="Рабочая заметка" v-model="memo" rows="4" maxlength="4000"></textarea><button :disabled="memo===(book.memo||'')" @click="commit({...book,memo})">Сохранить заметку</button></section>
      <section><h3>Сохранённые расчёты <small>({{book.history.length}})</small></h3>
      <p v-if="!book.history.length">Здесь появятся записанные результаты.</p>
      <button v-for="r in book.history.slice(0,4)" :key="r.id" @click="resume(r)">{{r.star?'★ ':''}}{{toolNames[r.tool]||r.tool}} · {{r.text}}</button>
      <button v-if="book.history.length" @click="tab='Записная книжка'">Открыть все расчёты</button></section>
    </aside></div>
    <section v-if="tab === 'Масштаб рецептуры'">
      <label
        >Основа масштаба<select v-model="basis">
          <option value="count">Порции / изделия</option>
          <option value="raw">Общая масса сырья, г</option>
          <option value="yield">Готовый выход, г</option>
          <option value="serving">Масса порции, г</option>
          <option v-for="r in api.rows()" :value="'row-' + r.id">{{ r.name }} ({{ r.unit }})</option>
        </select></label
      ><label>Новое количество<input v-model.number="target" type="number" min="0" step="any" /></label
      ><input aria-label="Быстрый масштаб" type="range" min="1" max="1000" v-model.number="target" />
      <p>{{ scaled.error }}</p>
      <template v-if="!scaled.error"
        ><p>
          Порций {{ full(scaled.portions) }} · выход
          {{ scaled.weight == null ? '—' : full(scaled.weight) + ' г' }}
        </p>
        <p v-if="scaled.cost != null">Продуктовая себестоимость партии {{ full(scaled.cost) }} ₽</p>
        <p v-for="r in scaled.ingredients">
          {{ r.name }} · {{ r.quantity == null ? '—' : full(r.quantity) }} {{ r.unit }}
        </p>
        <button @click="resize">Применить к черновику</button></template
      >
    </section>
    <section v-if="tab === 'Справочники'">
      <label
        >Справочник<select v-model="kind" @change="savedId = ''">
          <option>Коэффициент</option>
          <option>Плотность</option>
        </select></label
      >
      <label>Продукт из библиотеки<select v-model="f.productId" @change="f.product=api.products().find((p:any)=>p.id===f.productId)?.name||f.product"><option value="">Общая запись</option><option v-for="p in api.products()" :value="p.id" :key="p.id">{{p.name}}</option></select></label>
      <template v-if="kind==='Коэффициент'"><label>Название профиля<input v-model="f.title"></label>
        <label>Прожарка<select v-model="f.doneness"><option value="">Не применяется</option><option v-for="d in ['Rare','Medium','Well Done']">{{d}}</option></select></label></template>
      <datalist id="bureau-methods"><option v-for="m in ['Гриль','Сковорода','Пар','Пароконвектомат','Варка','Запекание','Жарка']">{{m}}</option></datalist>
      <label
        v-for="[key, label] in [
          ['product', 'Продукт'],
          ['method', 'Обработка / условия измерения'],
          ['mass', 'Исходная масса, г'],
          ['finish', kind === 'Плотность' ? 'Объём, мл' : 'Конечная масса, г'],
          ['temp', 'Температура, °C'],
          ['minutes', 'Продолжительность, мин'],
          ['note', 'Примечание'],
          ['source', 'Источник'],
        ]"
        >{{ label }}<input :list="key==='method'?'bureau-methods':undefined" v-model="f[key]" /></label
      ><button @click="record">{{ savedId ? 'Сохранить изменения' : 'Добавить в справочник' }}</button>
      <label>Поиск по справочнику<input v-model="query" /></label>
      <article
        v-for="r in book.records.filter(
          (r: any) =>
            r.kind === kind &&
            (r.fields.product + r.fields.method).toLowerCase().includes(query.toLowerCase()),
        )"
        :key="r.id"
      >
        <b>{{ r.fields.title || r.fields.product }} · {{ r.fields.method }} {{ r.fields.doneness }}</b>
        <p>
          {{
            kind === 'Плотность'
              ? full(r.density) + ' г/мл · ' + r.fields.source
              : 'Выход ' +
                full(r.yieldPct) +
                '% · потери ' +
                full(Math.max(0, 100 - r.yieldPct)) +
                '% · прирост ' +
                full(Math.max(0, r.yieldPct - 100)) +
                '%'
          }}{{profileCosts(r)}}
        </p>
        <button @click="apply(r)">Применить</button
        ><button
          @click="
            savedId = r.id;
            Object.assign(f, r.fields);
          "
        >
          Изменить</button
        ><button @click="savedId='';Object.assign(f,r.fields);f.title=(r.fields.title||r.fields.method)+' (копия)'">Копировать</button><button @click="del('records', r.id)">Удалить</button>
      </article>
    </section>
    <section v-if="tab === 'Записная книжка'">
      <p v-if="!book.history.length">Сохранённые расчёты появятся здесь.</p>
      <article v-for="r in [...book.history].sort((a, b) => Number(!!b.star) - Number(!!a.star))" :key="r.id">
        <b>{{ r.tool }} · {{ r.text }}</b>
        <p>{{ r.note }} · {{ new Date(r.time).toLocaleString('ru-RU') }}</p>
        <button
          @click="
            tool = r.tool;
            Object.assign(f, r.fields);
            tab = 'Конвертер';
          "
        >
          Повторить</button
        ><button
          @click="
            commit({
              ...book,
              history: book.history.map((v: any) => (v.id === r.id ? { ...v, star: !v.star } : v)),
            })
          "
        >
          {{ r.star ? 'Из избранного' : 'В избранное' }}</button
        ><button @click="del('history', r.id)">Удалить</button>
      </article>
    </section>
    <section v-if="tab === 'Меню'">
      <p v-if="!dishes.length">Опубликуйте блюдо в меню из его редактора в режиме «Для бизнеса».</p>
      <article v-for="d in dishes">
        <small>{{ d.category }}</small>
        <h3>{{ d.name }}</h3>
        <img v-if="d.image" loading="lazy" :src="d.image" :alt="d.name" width="160" />
        <p>{{ d.description }}</p>
        <b>{{ d.weight }} · {{ d.price }}</b>
      </article>
      <button :disabled="!dishes.length" @click="guestPreview=!guestPreview">{{guestPreview?'Закрыть предпросмотр':'Предпросмотр для гостя'}}</button>
      <iframe v-if="guestPreview && dishes.length" title="Гостевое меню" sandbox="" :srcdoc="guestDocument()"></iframe>
      <button :disabled="!dishes.length" @click="downloadMenu">Скачать гостевое меню</button>
    </section>
    <p role="alert">{{ error }}</p>
  </dialog>
</template>
<style scoped>
.bureau-desk {
  width: min(42rem, 94vw);
  max-height: 88dvh;
  overflow: auto;
  box-sizing: border-box;
  color: var(--text, inherit);
  background: var(--surface, Canvas);
  border: 1px solid currentColor;
  border-radius: 16px;
  padding: 1.2rem;
}
.bureau-desk header,
.bureau-desk nav {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.bureau-desk header {
  justify-content: space-between;
}
.bureau-desk section,
.bureau-desk label {
  display: grid;
  gap: 0.45rem;
  margin: 0.75rem 0;
}
.bureau-desk input,
.bureau-desk select {
  max-width: 100%;
  box-sizing: border-box;
}
.bureau-desk output {
  font-size: 1.2rem;
  font-weight: bold;
}
.bureau-desk article {
  padding: 0.75rem 0;
  border-top: 1px solid currentColor;
}
</style>
