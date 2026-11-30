<script setup>
import { ref, watch, onMounted, onUnmounted, computed } from 'vue';
import { api } from './api.js';
const props = defineProps(['page', 'me', 'offline']),
  emit = defineEmits(['refresh', 'editing']);
const data = ref(null),
  offset = ref(0),
  form = ref(null),
  revision = ref(0),
  error = ref(''),
  message = ref(''),
  busy = ref(false),
  pending = ref(null);
const stations = ref([]),
  roles = ref([]);
const canAdd = ['employees', 'roles', 'stations', 'devices'].includes(props.page);
const captions = {
  name: 'Название',
  timezone: 'Часовой пояс',
  version: 'Версия приложения',
  schema: 'Версия базы',
  freeMiB: 'Свободно, МиБ',
  lastCopy: 'Последняя копия',
  id: 'Идентификатор',
  venue: 'Заведение',
  profession: 'Профессия',
  station: 'Рабочее место',
  device: 'Устройство',
};
const help = {
  workplace: 'Сведения о текущем входе.',
  roles: 'Права роли применяются сервером. После изменения прав сотрудник входит заново.',
  employees: 'PIN действует только в доверенном браузере на назначенном рабочем месте.',
  devices: 'Введите пароль администратора на самом устройстве и зарегистрируйте этот браузер.',
  backups:
    'Снимок проверяется перед регистрацией. Для восстановления остановите сервер и используйте локальную консоль.',
  audit: 'События показаны от новых к старым.',
  settings: 'Часовой пояс используется для местного времени заведения.',
  stations: 'Рабочее место можно назначить сотруднику и доверенному устройству.',
  diagnostics: 'Сведения локального сервера и последней успешной копии.',
};
const tz = ref('UTC');
function date(t) {
  return t ? new Date(t * 1000).toLocaleString('ru', { timeZone: tz.value }) : '—';
}
let seq = 0;
async function load() {
  const n = ++seq;
  try {
    const result = await api(props.page + '?offset=' + offset.value);
    if (n === seq) {
      data.value = result;
      tz.value = props.me.timezone || 'UTC';
    }
  } catch (e) {
    if (n === seq) error.value = e.message;
  }
}
onMounted(load);
const liveStatus = ['audit', 'devices', 'diagnostics'].includes(props.page);
watch([() => (liveStatus ? props.me : props.me.revision), offset, () => props.offline], () => {
  if (!props.offline) load();
});
watch(form, (f) => emit('editing', !!f));
onUnmounted(() => {
  seq++;
  emit('editing', false);
});
async function choices(type) {
  const all = [];
  let next = true;
  while (next) {
    const r = await api('choices?type=' + type + '&offset=' + all.length);
    all.push(...r.rows);
    next = r.more;
  }
  return all;
}
async function edit(row = {}) {
  busy.value = true;
  error.value = '';
  message.value = '';
  try {
    const server = await api('me');
    if (server.revision !== data.value?.revision) {
      emit('refresh');
      await load();
      throw Error('Список изменился. Выберите запись ещё раз.');
    }
    revision.value = server.revision;
    if (['employees', 'devices'].includes(props.page)) stations.value = await choices('stations');
    if (props.page === 'employees') roles.value = (await choices('roles')).filter((r) => !r.owner);
    form.value = {
      name: '',
      rights: [],
      login: '',
      method: 'pin',
      station: stations.value[0]?.id,
      role: roles.value[0]?.id,
      ...row,
      ...(props.page === 'devices' && row.id ? { command: 'rename' } : {}),
      active: row.active !== 0,
    };
    pending.value = null;
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
async function save(payload = form.value) {
  if (busy.value || props.offline) return;
  busy.value = true;
  error.value = '';
  message.value = '';
  try {
    const encoded = JSON.stringify(payload);
    if (!pending.value || pending.value.encoded !== encoded)
      pending.value = {
        encoded,
        request: {
          ...payload,
          operation: crypto.randomUUID(),
          revision: form.value ? revision.value : data.value?.revision,
        },
      };
    await api(props.page, pending.value.request);
    pending.value = null;
    form.value = null;
    message.value = 'Сервер подтвердил операцию.';
    await load();
    emit('refresh');
  } catch (e) {
    error.value = e.message;
    if (e.status === 409) error.value += ' Закройте форму и откройте актуальную запись.';
  } finally {
    busy.value = false;
  }
}
function revoke(row) {
  if (confirm('Отозвать доступ устройства и завершить его сессии?')) save({ id: row.id });
}
const newLabel = {
  roles: 'Создать роль',
  stations: 'Создать рабочее место',
  employees: 'Добавить сотрудника',
  devices: 'Зарегистрировать этот браузер',
};
const values = computed(() => Object.entries(data.value || {}).filter(([k]) => k in captions));
</script>
<template>
  <section>
    <h2>{{ me.modules[page] }}</h2>
    <details>
      <summary aria-label="Справка">?</summary>
      {{ help[page] }}
    </details>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="message" role="status">{{ message }}</p>
    <template v-if="!form">
      <button v-if="canAdd" :disabled="busy || offline" @click="edit()">
        {{ newLabel[page] }}
      </button>
      <button v-if="page === 'settings' && data" :disabled="busy || offline" @click="edit(data)">
        Изменить настройки
      </button>
      <button v-if="page === 'backups'" :disabled="busy || offline" @click="save({})">
        Создать резервную копию
      </button>
      <p v-if="!data">Загрузка…</p>
      <template v-else-if="data.rows"
        ><p v-if="!data.rows.length">Записей пока нет.</p>
        <article v-for="r in data.rows" :key="r.id || r.seq">
          <strong>{{ r.name || r.event || date(r.at) }}</strong>
          <small v-if="page === 'employees'"
            >{{ r.login }} · {{ r.active ? 'Доступ открыт' : 'Доступ закрыт' }}</small
          >
          <small v-if="page === 'roles'">{{
            r.rights.map((k) => me.modules[k]).join(' · ') || 'Без назначенных прав'
          }}</small>
          <small v-if="page === 'audit'"
            >{{ date(r.at) }} · {{ r.result === 'ok' ? 'Успешно' : r.result }} · сотрудник
            {{ r.employee || 'система' }} · объект {{ r.target || '—' }} · устройство
            {{ r.device || '—' }} · место {{ r.station || '—' }}</small
          >
          <small v-if="page === 'devices'"
            >{{ r.id }} · место {{ r.station }} · v{{ r.version }} ·
            {{ r.active ? 'Доступ открыт' : 'Доступ отозван' }} ·
            {{Date.now()/1000-r.seen&lt;35?'Недавно в сети':'Связь не подтверждена'}} ·
            {{ date(r.seen) }}</small
          >
          <small v-if="page === 'backups'">{{ r.id }} · SHA-256 {{ r.digest }}</small>
          <button
            v-if="
              ['employees', 'roles', 'stations'].includes(page) && !r.owner && r.id !== me.employee
            "
            :disabled="offline || busy"
            @click="edit(r)"
          >
            Изменить
          </button>
          <button
            v-if="page === 'employees' && r.id !== me.employee"
            :disabled="offline || busy"
            @click="save({ id: r.id, command: 'revoke-sessions' })"
          >
            Завершить сессии
          </button>
          <button
            v-if="page === 'devices' && r.active"
            :disabled="offline || busy"
            @click="edit(r)"
          >
            Переименовать
          </button>
          <button
            v-if="page === 'devices' && r.active"
            :disabled="offline || busy"
            @click="revoke(r)"
          >
            Отозвать
          </button>
        </article>
        <nav>
          <button v-if="offset" @click="offset -= 50">Назад</button
          ><button v-if="data.more" @click="offset += 50">Далее</button>
        </nav></template
      >
      <dl v-else>
        <template v-for="[k, v] in values" :key="k"
          ><dt>{{ captions[k] }}</dt>
          <dd>{{ k === 'lastCopy' ? date(v) : v }}</dd></template
        >
      </dl>
    </template>
    <form v-else @submit.prevent="save()">
      <label>Название или имя<input v-model="form.name" required maxlength="100" /></label>
      <template v-if="page === 'employees'"
        ><label>Логин<input v-model="form.login" required /></label>
        <label
          >Роль<select v-model="form.role">
            <option v-for="r in roles" :value="r.id">{{ r.name }}</option>
          </select></label
        >
        <label
          >Способ входа<select v-model="form.method">
            <option value="pin">Локальный PIN</option>
            <option value="password">Пароль</option>
          </select></label
        >
        <label
          >{{ form.id ? 'Новый секрет (при замене)' : 'Пароль или PIN'
          }}<input
            type="password"
            v-model="form.secret"
            :required="!form.id"
            autocomplete="new-password"
        /></label>
        <label><input type="checkbox" v-model="form.active" /> Доступ открыт</label></template
      >
      <label v-if="page === 'employees' || (page === 'devices' && !form.id)"
        >Рабочее место<select v-model="form.station">
          <option v-for="s in stations" :value="s.id">{{ s.name }}</option>
        </select></label
      >
      <fieldset v-if="page === 'roles'">
        <legend>Разрешения</legend>
        <label v-for="p in me.rights"
          ><input type="checkbox" v-model="form.rights" :value="p" /> {{ me.modules[p] }}</label
        >
      </fieldset>
      <label v-if="page === 'settings'"
        >Часовой пояс IANA<input v-model="form.timezone" required
      /></label>
      <nav>
        <button type="submit" :disabled="busy || offline">Сохранить</button
        ><button
          type="button"
          :disabled="busy"
          @click="
            form = null;
            pending = null;
          "
        >
          Закрыть
        </button>
      </nav>
    </form>
  </section>
</template>
