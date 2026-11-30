<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { api } from './api.js';
const props = defineProps(['page', 'me', 'offline']),
  emit = defineEmits(['refresh', 'editing']);
const warehouse = props.page === 'warehouse';
const view = ref('balances'),
  offset = ref(0),
  list = ref(null),
  draft = ref(null),
  item = ref(null),
  busy = ref(false),
  error = ref(''),
  notice = ref('');
const labels = { g: 'г', kg: 'кг', ml: 'мл', l: 'л', pcs: 'шт.' };
const scale = { g: 1000, kg: 1000000, ml: 1000, l: 1000000, pcs: 1 };
const related = computed(() =>
  ['g', 'kg'].includes(item.value?.unit)
    ? ['g', 'kg']
    : ['ml', 'l'].includes(item.value?.unit)
      ? ['ml', 'l']
      : ['pcs'],
);
const number = (v, precision = 6) => v.toLocaleString('ru', { maximumFractionDigits: precision });
const money = (c) => number(c / 100, 2) + ' ₽';
let generation = 0,
  pending,
  revision;
async function load() {
  const seq = ++generation;
  try {
    const r = await api(props.page + '?view=' + view.value + '&offset=' + offset.value);
    if (seq === generation) list.value = r;
  } catch (e) {
    if (seq === generation) error.value = e.message;
  }
}
function show(v) {
  view.value = v;
  offset.value = 0;
  list.value = null;
  notice.value = '';
  error.value = '';
  load();
}
function paginate(n) {
  offset.value += n;
  list.value = null;
  load();
}
function edit(command, row) {
  error.value = '';
  notice.value = '';
  item.value = row;
  revision = list.value.revision;
  pending = null;
  draft.value =
    command === 'product'
      ? {
          command,
          id: row?.id,
          name: row?.name || '',
          unit: row?.unit || 'kg',
          combined: !!row?.combined,
        }
      : {
          command,
          product: row.id,
          unit: row.unit,
          quantity: '',
          ...(row.combined ? { pieces: '' } : {}),
          ...(command === 'receive' ? { cost: '' } : {}),
        };
}
function close() {
  draft.value = null;
  pending = null;
  item.value = null;
}
async function save() {
  if (busy.value || props.offline) return;
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    const text = JSON.stringify(draft.value);
    if (!pending || pending.text !== text)
      pending = { text, request: { ...draft.value, revision, operation: crypto.randomUUID() } };
    await api('warehouse', pending.request);
    close();
    notice.value = 'Сервер подтвердил операцию.';
    await load();
    emit('refresh');
  } catch (e) {
    error.value = e.message + (e.status === 409 ? ' Сверьте остаток и откройте форму заново.' : '');
  } finally {
    busy.value = false;
  }
}
async function readCatalog(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > 50 * 1024 * 1024) throw Error('Файл больше 50 МБ.');
    const data = JSON.parse(await file.text());
    if (
      data.version !== 1 ||
      !Array.isArray(data.products) ||
      !Array.isArray(data.recipes) ||
      !data.products.length ||
      data.products.length > 2000
    )
      throw Error('Выберите резервную копию Кухонного бюро с 1–2000 продуктами.');
    const products = data.products.map((p) => ({
      id: p.id,
      name: p.name,
      unit: p.unit,
      combined: Object.hasOwn(p, 'packPieces'),
    }));
    edit('catalog');
    draft.value = { command: 'catalog', products };
  } catch (e) {
    error.value = e instanceof SyntaxError ? 'Файл не содержит корректный JSON.' : e.message;
  }
}
async function exportProducts() {
  try {
    const data = await api('warehouse?view=export');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'restovector-products.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    error.value = e.message;
  }
}
watch(
  () => [props.me.revision, props.offline],
  () => {
    if (!props.offline) load();
  },
);
watch(draft, (f) => emit('editing', !!f));
onMounted(load);
onUnmounted(() => {
  generation++;
  emit('editing', false);
});
</script>
<template>
  <section>
    <h2>{{ warehouse ? 'Склад' : 'Кухня' }}</h2>
    <p v-if="error" role="alert" class="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <form v-if="draft" @submit.prevent="save">
      <h3>
        {{
          draft.command === 'catalog'
            ? 'Импорт справочника'
            : draft.command === 'product'
              ? 'Карточка продукта'
              : draft.command === 'receive'
                ? 'Приход на склад'
                : 'Перемещение на кухню'
        }}
      </h3>
      <p v-if="draft.command === 'catalog'">
        Продуктов в файле — {{ draft.products.length }}. Будут добавлены только карточки
        справочника. Количества и стоимость поступают на склад при оформлении прихода.
      </p>
      <template v-else-if="draft.command === 'product'">
        <label>Название продукта<input v-model.trim="draft.name" required maxlength="500" /></label>
        <label
          >Единица учёта<select
            v-model="draft.unit"
            @change="draft.unit === 'pcs' && (draft.combined = false)"
          >
            <option v-for="(caption, unit) in labels" :key="unit" :value="unit">
              {{ caption }}
            </option>
          </select></label
        >
        <label v-if="draft.unit !== 'pcs'"
          ><input type="checkbox" v-model="draft.combined" /> Учитывать также фактическое число
          штук</label
        >
      </template>
      <template v-else
        ><strong>{{ item.name }}</strong>
        <label
          >Фактическое количество<input v-model="draft.quantity" required inputmode="decimal"
        /></label>
        <label
          >Единица ввода<select v-model="draft.unit">
            <option v-for="u in related" :key="u" :value="u">{{ labels[u] }}</option>
          </select></label
        >
        <label v-if="item.combined"
          >Фактическое число штук<input v-model="draft.pieces" required inputmode="numeric"
        /></label>
        <label v-if="draft.command === 'receive'"
          >Стоимость всей партии, ₽<input
            v-model="draft.cost"
            required
            inputmode="decimal" /></label
      ></template>
      <nav>
        <button :disabled="busy || offline">Сохранить</button
        ><button type="button" :disabled="busy" @click="close">Закрыть</button>
      </nav>
    </form>
    <template v-else
      ><nav class="stock-actions">
        <button :aria-pressed="view === 'balances'" @click="show('balances')">
          {{ warehouse ? 'Продукты и остатки' : 'Остатки' }}
        </button>
        <button :aria-pressed="view === 'history'" @click="show('history')">
          {{ warehouse ? 'История операций' : 'Поступления со склада' }}
        </button>
        <button v-if="warehouse" :disabled="offline || !list" @click="edit('product')">
          Добавить продукт
        </button>
        <button v-if="warehouse" :disabled="offline" @click="exportProducts">
          Экспорт для Кухонного бюро
        </button>
      </nav>
      <label v-if="warehouse"
        >Загрузить справочник Кухонного бюро<input
          type="file"
          accept=".json,application/json"
          :disabled="offline || !list"
          @change="readCatalog"
      /></label>
      <p v-if="!list">Загрузка…</p>
      <p v-else-if="!list.rows.length">Записей пока нет.</p>
      <article v-for="r in list?.rows" :key="r.id">
        <strong>{{ r.name }}</strong>
        <small v-if="view === 'history'"
          >{{ r.kind === 'receive' ? 'Приход' : 'Со склада на кухню' }} ·
          {{ new Date(r.at * 1000).toLocaleString('ru', { timeZone: me.timezone }) }} ·
          {{ r.employee }}</small
        >
        <div>
          {{ number(r.quantity / scale[r.unit]) }} {{ labels[r.unit]
          }}<template v-if="r.combined"> · {{ number(r.pieces) }} шт.</template
          ><template v-if="warehouse"> · {{ money(r.cents) }}</template>
        </div>
        <template v-if="warehouse && view === 'balances'">
          <small v-if="r.quantity"
            >Средняя стоимость за
            {{ ['kg', 'g'].includes(r.unit) ? 'кг' : r.unit === 'pcs' ? 'шт.' : 'л' }} —
            {{ money((r.cents * (r.unit === 'pcs' ? 1 : 1000000)) / r.quantity) }}</small
          >
          <small v-if="r.combined && r.pieces"
            >Расчёт на штуку — {{ number(r.quantity / 1000 / r.pieces, 3) }}
            {{ ['kg', 'g'].includes(r.unit) ? 'г' : 'мл' }} · {{ money(r.cents / r.pieces) }}</small
          >
          <nav class="stock-actions">
            <button :disabled="offline" @click="edit('receive', r)">Приход</button>
            <button :disabled="offline || !r.quantity" @click="edit('transfer', r)">
              На кухню
            </button>
            <button :disabled="offline" @click="edit('product', r)">Изменить</button>
          </nav></template
        >
      </article>
      <nav>
        <button v-if="offset" @click="paginate(-50)">Назад</button
        ><button v-if="list?.more" @click="paginate(50)">Далее</button>
      </nav></template
    >
  </section>
</template>
<style scoped>
.stock-actions {
  justify-content: flex-start;
}
.stock-actions [aria-pressed='false'] {
  background: var(--field);
  color: var(--text);
  border: 1px solid var(--line);
}
</style>
