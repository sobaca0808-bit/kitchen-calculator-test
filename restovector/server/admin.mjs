import fs from 'node:fs';
import { modules, operational, version, label, loginName, id, now, problem, log } from './db.mjs';
export function grants(db, role) {
  if (db.prepare('SELECT owner FROM roles WHERE id=?').get(role)?.owner)
    return Object.keys(modules);
  return db
    .prepare('SELECT permission FROM grants WHERE role=? ORDER BY permission')
    .all(role)
    .map((x) => x.permission);
}
function roleAllowed(db, actor, id) {
  const role = db.prepare('SELECT owner FROM roles WHERE id=?').get(id);
  if (!role || role.owner || !grants(db, id).every((p) => actor.rights.includes(p)))
    problem(403, 'Эта роль защищена или недоступна.');
}
export function stationValid(db, key) {
  if (!db.prepare('SELECT id FROM stations WHERE id=?').get(key || ''))
    problem(400, 'Выберите существующее рабочее место.');
}
const lists = {
  employees:
    'SELECT e.id,e.name,e.role,e.station,e.active,u.login,u.method FROM employees e JOIN users u ON u.employee=e.id ORDER BY e.name,e.id',
  roles: 'SELECT * FROM roles ORDER BY name,id',
  stations: 'SELECT * FROM stations ORDER BY name,id',
  devices: 'SELECT id,name,station,seen,version,active FROM devices ORDER BY seen DESC,id',
  audit: 'SELECT * FROM audit ORDER BY seq DESC',
  backups: 'SELECT * FROM backups ORDER BY at DESC,id',
};
export function read(store, mod, offset) {
  const { db } = store;
  if (mod === 'settings') return db.prepare('SELECT name,timezone FROM venues').get();
  if (mod === 'diagnostics') {
    const disk = fs.statfsSync(store.dir);
    return {
      version,
      schema: db.prepare('PRAGMA user_version').get().user_version,
      freeMiB: Math.floor((disk.bavail * disk.bsize) / 1048576),
      lastCopy: db.prepare('SELECT max(at) AS t FROM backups').get().t,
      ...db.prepare('SELECT id,venue FROM servers').get(),
    };
  }
  const rows = db.prepare(lists[mod] + ' LIMIT 51 OFFSET ?').all(offset);
  if (mod === 'roles') for (const r of rows) r.rights = grants(db, r.id);
  return { rows: rows.slice(0, 50), more: rows.length > 50 };
}
export function mutate(db, mod, b, a, hash, deviceHash, clientVersion) {
  const key = b.id || id(),
    name = () => label(b.name);
  if (
    b.id &&
    !db
      .prepare(
        'SELECT id FROM ' +
          ({ employees: 'employees', roles: 'roles', devices: 'devices', stations: 'stations' }[
            mod
          ] || 'venues') +
          ' WHERE id=?',
      )
      .get(b.id)
  )
    problem(404, 'Объект не найден.');
  switch (mod) {
    case 'roles': {
      if (b.id) roleAllowed(db, a, key);
      if (!Array.isArray(b.rights) || !b.rights.every((p) => a.rights.includes(p)))
        problem(403, 'Проверьте назначаемые права.');
      if (
        b.rights.some((p) => !operational(p)) &&
        db
          .prepare(
            "SELECT 1 FROM employees JOIN users ON employee=employees.id WHERE role=? AND method='pin'",
          )
          .get(key)
      )
        problem(409, 'Сначала переведите сотрудников этой роли на пароль.');
      if (b.id) db.prepare('UPDATE roles SET name=? WHERE id=?').run(name(), key);
      else db.prepare('INSERT INTO roles(id,name) VALUES(?,?)').run(key, name());
      db.prepare('DELETE FROM grants WHERE role=?').run(key);
      for (const p of new Set(b.rights)) db.prepare('INSERT INTO grants VALUES(?,?)').run(key, p);
      db.prepare(
        'DELETE FROM sessions WHERE employee IN (SELECT id FROM employees WHERE role=?)',
      ).run(key);
      break;
    }
    case 'employees': {
      if (b.command === 'revoke-sessions' && b.id) {
        roleAllowed(db, a, db.prepare('SELECT role FROM employees WHERE id=?').get(b.id).role);
        db.prepare('DELETE FROM sessions WHERE employee=?').run(b.id);
        log(db, 'Отзыв сессий', a, b.id);
        return { id: b.id };
      }
      roleAllowed(db, a, b.role);
      stationValid(db, b.station);
      const old = b.id && db.prepare('SELECT role FROM employees WHERE id=?').get(key);
      if (old) roleAllowed(db, a, old.role);
      if (!['password', 'pin'].includes(b.method) || typeof b.active !== 'boolean')
        problem(400, 'Проверьте способ входа и статус.');
      if (b.method === 'pin' && grants(db, b.role).some((p) => !operational(p)))
        problem(403, 'Для управленческих прав требуется пароль.');
      const login = loginName(b.login);
      if (old) {
        const user = db.prepare('SELECT method FROM users WHERE employee=?').get(key);
        if (!hash && user.method !== b.method) problem(400, 'Укажите новый секрет для входа.');
        db.prepare('UPDATE employees SET name=?,role=?,station=?,active=? WHERE id=?').run(
          name(),
          b.role,
          b.station,
          +b.active,
          key,
        );
        db.prepare('UPDATE users SET login=?,method=?,hash=coalesce(?,hash) WHERE employee=?').run(
          login,
          b.method,
          hash,
          key,
        );
        db.prepare('DELETE FROM sessions WHERE employee=?').run(key);
      } else {
        if (!hash) problem(400, 'Задайте пароль или PIN.');
        db.prepare('INSERT INTO employees VALUES(?,?,?,?,?)').run(
          key,
          name(),
          b.role,
          b.station,
          +b.active,
        );
        db.prepare('INSERT INTO users VALUES(?,?,?,?,?)').run(id(), key, login, b.method, hash);
      }
      break;
    }
    case 'stations':
      if (b.id) db.prepare('UPDATE stations SET name=? WHERE id=?').run(name(), key);
      else db.prepare('INSERT INTO stations VALUES(?,?)').run(key, name());
      break;
    case 'devices':
      if (b.id && b.command === 'rename') {
        db.prepare('UPDATE devices SET name=? WHERE id=?').run(name(), key);
        log(db, 'Переименование устройства', a, key);
        return { id: key };
      }
      if (b.command && b.command !== 'revoke') problem(400, 'Неизвестная команда устройства.');
      if (b.id) {
        db.prepare('UPDATE devices SET active=0 WHERE id=?').run(key);
        db.prepare('DELETE FROM sessions WHERE device=?').run(key);
      } else {
        stationValid(db, b.station);
        if (!deviceHash) problem(400, 'Браузер должен принимать cookie.');
        const existing = db.prepare('SELECT id FROM devices WHERE digest=?').get(deviceHash);
        if (existing)
          problem(
            409,
            'Этот браузер уже зарегистрирован. Для повторной регистрации очистите его cookie.',
          );
        db.prepare('INSERT INTO devices VALUES(?,?,?,?,1,?,?)').run(
          key,
          name(),
          b.station,
          deviceHash,
          now(),
          clientVersion || '—',
        );
        db.prepare('UPDATE sessions SET device=? WHERE digest=?').run(key, a.session);
      }
      break;
    case 'settings':
      try {
        new Intl.DateTimeFormat('ru', { timeZone: label(b.timezone) });
      } catch {
        problem(400, 'Укажите часовой пояс IANA, например Europe/Moscow.');
      }
      db.prepare('UPDATE venues SET name=?,timezone=?').run(name(), b.timezone);
      break;
    default:
      problem(405, 'Операция недоступна.');
  }
  const description = {
    employees: b.id
      ? b.active
        ? 'Изменение сотрудника'
        : 'Деактивация сотрудника'
      : 'Создание сотрудника',
    roles: b.id ? 'Изменение роли и разрешений' : 'Создание роли',
    devices: b.id ? 'Отзыв устройства' : 'Регистрация устройства',
    stations: b.id ? 'Изменение рабочего места' : 'Создание рабочего места',
    settings: 'Изменение настроек заведения',
  };
  log(
    db,
    description[mod],
    a,
    mod === 'settings' ? db.prepare('SELECT id FROM venues').get().id : key,
  );
  return { id: key };
}
