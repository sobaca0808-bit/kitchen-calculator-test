import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { beforeStockMigration, seedProduction } from './stock-setup.mjs';
import { trialModules, seedTrial, grantTrialDefaults } from './trial-setup.mjs';
export const version = '1.0.0';
export const operational = (p) => ['workplace', 'warehouse', 'kitchen', 'floor', 'production', 'bar'].includes(p);
export const now = () => Math.floor(Date.now() / 1000);
export const id = randomUUID;
export const token = () => randomBytes(32).toString('hex');
export const digest = (value) => createHash('sha256').update(value).digest('hex');
const derive = promisify(scrypt);
export async function secret(value, salt = randomBytes(16).toString('hex')) {
  return (
    salt +
    ':' +
    (await derive(value, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })).toString(
      'hex',
    )
  );
}
export async function matches(value, stored) {
  return timingSafeEqual(
    Buffer.from(await secret(value, stored.split(':')[0])),
    Buffer.from(stored),
  );
}
export function problem(code, message) {
  throw Object.assign(new Error(message), { code });
}
export function label(value, max = 100) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    problem(400, 'Проверьте заполненные поля.');
  return value.trim();
}
export function loginName(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.-]{2,48}$/.test(value))
    problem(400, 'Логин: 2–48 латинских букв, цифр или знаков _ . -');
  return value.toLowerCase();
}
export function credential(value, method) {
  if (
    typeof value !== 'string' ||
    (method === 'pin' ? !/^\d{4}$/.test(value) : value.length < 12 || value.length > 200)
  )
    problem(
      400,
      method === 'pin'
        ? 'Введите четыре цифры PIN.'
        : 'Пароль должен содержать от 12 до 200 символов.',
    );
  return value;
}
export const modules = {
  ...trialModules,
  workplace: 'Моё рабочее место',
  warehouse: 'Склад',
  kitchen: 'Кухня',
  employees: 'Сотрудники',
  roles: 'Роли и права',
  stations: 'Рабочие места',
  devices: 'Устройства',
  settings: 'Заведение',
  audit: 'Журнал действий',
  backups: 'Резервные копии',
  diagnostics: 'Диагностика',
};
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
export function log(db, event, actor = {}, target = null, result = 'ok') {
  db.prepare(
    'INSERT INTO audit(at,employee,station,device,event,target,result) VALUES(?,?,?,?,?,?,?)',
  ).run(
    now(),
    actor.employee ?? null,
    actor.station ?? null,
    actor.device ?? null,
    event,
    target,
    result,
  );
}
export function openStore(
  directory = process.env.RV_DATA || path.join(os.homedir(), '.restovector'),
) {
  const dir = path.resolve(directory);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lease = new DatabaseSync(path.join(dir, 'instance.lock.sqlite'));
  let db;
  try {
    lease.exec('BEGIN EXCLUSIVE');
    db = new DatabaseSync(path.join(dir, 'core.sqlite'));
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
    const schema = db.prepare('PRAGMA user_version').get().user_version;
    const copies = path.resolve(process.env.RV_BACKUPS || path.join(dir, 'backups'));
    fs.mkdirSync(copies, { recursive: true, mode: 0o700 });
    if (![0, 1, 2, 3, 4, 5, 6].includes(schema)) throw Error('Версия базы несовместима с сервером.');
    if (schema > 0 && schema < 6) beforeStockMigration(db, copies, schema);
    if (schema < 4)
      transaction(db, () => {
        if (schema === 0)
          db.exec(fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
        if (schema < 2) db.exec(fs.readFileSync(new URL('./stock.sql', import.meta.url), 'utf8'));
        if (schema < 3) db.exec(fs.readFileSync(new URL('./trial.sql', import.meta.url), 'utf8'));
        db.exec(fs.readFileSync(new URL('./production.sql', import.meta.url), 'utf8'));
        if (db.prepare('SELECT id FROM servers').get()) {
          if (schema < 2) seedProduction(db);
          seedTrial(db);
          db.exec('UPDATE servers SET revision=revision+1');
          log(db, 'Обновление базы до схемы 4');
        }
      });
    if(schema<5) transaction(db,()=>{
      db.exec(fs.readFileSync(new URL('./system.sql',import.meta.url),'utf8'));
      if(db.prepare('SELECT 1 FROM servers').get())db.exec(fs.readFileSync(new URL('./system-grants.sql',import.meta.url),'utf8'));
    });
    if(schema<6)transaction(db,()=>db.exec(fs.readFileSync(new URL('./menu.sql',import.meta.url),'utf8')));
    return {
      dir,
      copies,
      db,
      close() {
        db.close();
        lease.close();
      },
    };
  } catch (e) {
    db?.close();
    lease.close();
    throw e;
  }
}
export function bootstrap(db, data, hash, transactionOpen=false) {
  const install = () => {
    if (db.prepare('SELECT id FROM servers').get()) problem(409, 'Заведение уже создано.');
    const org = id(),
      venue = id(),
      owner = id(),
      role = id();
    db.prepare('INSERT INTO organizations VALUES(?,?)').run(org, label(data.organization));
    db.prepare('INSERT INTO venues VALUES(?,?,?,?)').run(venue, org, label(data.venue), 'UTC');
    db.prepare('INSERT INTO servers(id,venue) VALUES(?,?)').run(id(), venue);
    for (const key of Object.keys(modules))
      db.prepare('INSERT INTO permissions VALUES(?)').run(key);
    db.prepare('INSERT INTO roles VALUES(?,?,1)').run(role, 'Владелец');
    for (const name of [
      'Директор',
      'Управляющий',
      'Администратор',
      'Технолог',
      'Кладовщик',
      'Повар',
      'Бармен',
      'Официант',
      'Кассир',
    ])
      db.prepare('INSERT INTO roles(id,name) VALUES(?,?)').run(id(), name);
    db.exec("INSERT INTO grants SELECT id,'workplace' FROM roles WHERE owner=0");
    for (const p of ['stations', 'devices', 'audit', 'diagnostics'])
      db.prepare('INSERT INTO grants SELECT id,? FROM roles WHERE name=?').run(p, 'Администратор');
    db.prepare('INSERT INTO stations VALUES(?,?)').run(id(), 'Основной зал');
    db.prepare('INSERT INTO employees(id,name,role) VALUES(?,?,?)').run(
      owner,
      label(data.name),
      role,
    );
    db.prepare("INSERT INTO users VALUES(?,?,?,'password',?)").run(
      id(),
      owner,
      loginName(data.login),
      hash,
    );
    seedProduction(db);
    seedTrial(db);
    grantTrialDefaults(db);
    log(db, 'Установка', { employee: owner }, venue);
  };
  if (transactionOpen) install(); else transaction(db,install);
}
