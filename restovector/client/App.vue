<script setup>
import { ref, onMounted, onUnmounted, defineAsyncComponent } from 'vue';
import { api } from './api.js';
const Trial = defineAsyncComponent(() => import('./Trial.vue'));
const Stock = defineAsyncComponent(() => import('./Stock.vue'));
const Admin = defineAsyncComponent(() => import('./Admin.vue'));
const integrated = location.pathname === '/business/';
const status = ref(null),
  me = ref(null),
  offline = ref(false),
  error = ref(''),
  busy = ref(false),
  page = ref(''),
  epoch = ref(0);
const editing = ref(false);
function leave() {
  return !editing.value || confirm('Закрыть форму без сохранения?');
}
function unloading(e) {
  if (editing.value) {
    e.preventDefault();
    e.returnValue = '';
  }
}
const form = ref({}),
  theme = ref('graphite');
try {
  theme.value = localStorage.getItem('restovector-theme') || 'graphite';
} catch {}
function paint() {
  document.documentElement.dataset.theme = theme.value;
  try {
    localStorage.setItem('restovector-theme', theme.value);
  } catch {}
}
function reset() {
  me.value = null;
  page.value = '';
  form.value = {};
  epoch.value++;
}
let timer,
  refreshing = false,
  lastTouch = 0,
  interaction = Date.now();
async function sync() {
  if (refreshing) return;
  refreshing = true;
  const seq = epoch.value;
  try {
    const st = me.value ? status.value : await api('status');
    if (seq !== epoch.value) return;
    status.value = st;
    if (me.value && Date.now() - interaction >= 900000) {
      reset();
      return;
    }
    if (st.configured) {
      const user = await api('me');
      if (seq !== epoch.value) return;
      if (me.value && me.value.employee !== user.employee) page.value = '';
      offline.value = false;
      me.value = user;
      if (page.value && !user.rights.includes(page.value)) page.value = '';
    } else offline.value = false;
  } catch (e) {
    if (seq === epoch.value) {
      if (e.status === 401) {
        offline.value = false;
        if (me.value) reset();
      } else if (e.offline) offline.value = true;
      else error.value = e.message;
    }
  } finally {
    refreshing = false;
  }
}
async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    if (!status.value.configured) {
      await api('setup', form.value);
      form.value = { login: form.value.login };
    } else {
      await api('login', form.value);
      interaction = Date.now();
      form.value = {};
    }
    epoch.value++;
    await sync();
  } catch (e) {
    error.value = e.message;
    if (e.offline) offline.value = true;
  } finally {
    busy.value = false;
  }
}
async function logout() {
  if (!leave()) return;
  try {
    await api('logout', {});
    reset();
    error.value = '';
    await sync();
  } catch (e) {
    error.value = e.message;
    if (e.offline) offline.value = true;
  }
}
function activity() {
  interaction = Date.now();
  if (me.value && !offline.value && Date.now() - lastTouch > 30000) {
    lastTouch = Date.now();
    api('touch', {}).catch(() => {});
  }
}
onMounted(() => {
  paint();
  sync();
  timer = setInterval(sync, 4000);
  window.addEventListener('online', sync);
  window.addEventListener('beforeunload', unloading);
});
onUnmounted(() => {
  clearInterval(timer);
  window.removeEventListener('online', sync);
  window.removeEventListener('beforeunload', unloading);
});
</script>
<template>
  <main @keydown="activity" @pointerdown="activity">
    <header>
      <div>
        <small>СИНТЕЗ МЕРЫ</small>
        <h1>РестоВектор</h1><a v-if="integrated" href="/bureau/">← Кухонное бюро</a>
      </div>
      <label
        >Оформление<select v-model="theme" @change="paint">
          <option value="graphite">Графит</option>
          <option value="sage">Шалфей</option>
          <option value="berry">Ягодная кухня</option>
        </select></label
      >
    </header>
    <p v-if="offline" class="alert" role="alert">
      Потеряна связь с локальным сервером. Ожидаем подключения.
    </p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <section v-if="!status">Подключение к серверу…</section>
    <form v-else-if="!me" @submit.prevent="submit">
      <h2>{{ status.configured ? 'Вход сотрудника' : 'Первичная настройка' }}</h2>
      <template v-if="!status.configured"
        ><label
          >Код из файла на сервере<input v-model="form.token" type="password" required /></label
        ><label>Организация<input v-model="form.organization" required /></label
        ><label>Название заведения<input v-model="form.venue" required /></label
        ><label>Имя владельца<input v-model="form.name" required /></label
      ></template>
      <label
        >Логин<input v-model="form.login" required autocomplete="username" autocapitalize="none"
      /></label>
      <label v-if="!status.configured"
        >Пароль владельца<input
          v-model="form.password"
          type="password"
          required
          minlength="12"
          autocomplete="new-password"
      /></label>
      <label v-else
        >{{ status.trusted ? 'Пароль или персональный PIN' : 'Пароль'
        }}<input v-model="form.secret" type="password" autocomplete="current-password" required
      /></label>
      <button :disabled="busy || offline">
        {{ status.configured ? 'Войти' : 'Создать заведение' }}
      </button>
    </form>
    <template v-else
      ><section class="identity">
        <div>
          <small>{{ me.venue }} · {{ me.profession }}</small>
          <h2>{{ me.name }}</h2>
        </div>
        <button @click="logout">Сменить сотрудника</button>
      </section>
      <section v-if="!page">
        <h2>Рабочее пространство</h2>
        <p v-if="me.license && !me.license.until">Учебный допуск приостановлен. Владельцу доступны копии и диагностика.</p>
        <p v-else-if="me.license">Учебная лицензия · до {{ new Date(me.license.until).toLocaleDateString('ru') }} · {{me.license.seats}} рабочих мест</p>
        <a v-if="me.owner && me.license?.admin" :href="me.license.admin" target="_blank" rel="noopener">Центр лицензирования</a>
        <button v-if="integrated && me.rights.includes('recipes')" @click="page='recipes'">Калькулятор и технологические карты</button>
        <a v-if="integrated && me.rights.includes('management')" href="/bureau/?mode=business&amp;section=expenses&amp;tool=expenses">Плановые расходы Бюро</a>
        <div class="grid">
          <button v-for="r in me.rights" :key="r" @click="page = r">{{ me.modules[r] }}</button>
        </div>
        <p v-if="!me.rights.length">
          Вы вошли на рабочее место. Управленческие разделы доступны по назначению роли.
        </p>
        <details>
          <summary>Справка · {{ me.profession }}</summary>
          Перед уходом нажмите «Сменить сотрудника». Доступ к рабочим разделам назначает владелец.
        </details>
      </section>
      <template v-else
        ><button @click="leave() && (page = '')">← Рабочее пространство</button
        ><component
          :is="['warehouse', 'kitchen'].includes(page) ? Stock : ['recipes','floor','production','bar','register','management','equipment'].includes(page) ? Trial : Admin"
          :key="me.employee + page"
          :page="page"
          :me="me"
          :offline="offline"
          @refresh="sync"
          @editing="editing = $event"
      /></template>
    </template>
  </main>
</template>
