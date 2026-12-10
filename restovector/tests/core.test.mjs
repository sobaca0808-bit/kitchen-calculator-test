import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { instance } from './harness.mjs';
import { id, token, openStore, transaction, now } from '../server/db.mjs';
import { restore, snapshot, prune, recoverFile } from '../server/copies.mjs';

test('API, concurrency, device trust, sessions, permissions and transactions', async (t) => {
  const app = await instance(),
    {
      owner,
      store: { db },
      client,
    } = app;
  t.after(async () => {
    await app.stop();
    fs.rmSync(app.dir, { recursive: true, force: true });
  });
  await app.setup();
  const post = async (route, data) =>
    owner(route, { revision: (await owner('me')).revision, operation: id(), ...data });
  const station = (await owner('stations')).rows[0].id;
  const role = (await owner('roles')).rows.find((r) => r.name === 'Повар').id;
  const pin = String(1000 + Math.floor(Math.random() * 9000)),
    pw = token();
  const employee = {
    name: 'Илья',
    method: 'pin',
    secret: pin,
    station,
    role,
    active: true,
    login: 'cook',
  };
  const created = await post('employees', employee);
  assert.equal(created.code, 200);
  const guest = client();
  await guest('status');
  assert.equal((await guest('login', { login: 'cook', secret: pin })).code, 401);
  assert.equal((await guest('backups')).code, 401);
  assert.equal((await guest('login', { login: 'owner', secret: app.password })).code, 200);
  const register = await guest('devices', {
    name: 'Терминал',
    station,
    revision: (await guest('me')).revision,
    operation: id(),
  });
  assert.equal(register.code, 200);
  await guest('logout', {});
  assert.equal((await guest('login', { login: 'cook', secret: pin })).code, 200);
  assert.equal((await guest('workplace')).profession, 'Повар');
  assert.equal((await guest('roles', { rights: ['roles'] })).code, 403);
  assert.equal((await guest('backups')).code, 403);
  assert.equal((await owner('settings', {}, { origin: 'https://example.invalid' })).code, 403);
  const op = { operation: id(), revision: (await owner('me')).revision, name: 'Веранда' };
  const copies = await Promise.all(Array.from({ length: 8 }, () => owner('stations', op)));
  assert(copies.every((r) => r.code === 200 && r.id === copies[0].id));
  assert.equal((await owner('stations', { ...op, name: 'Чужое' })).code, 409);
  assert.equal((await owner('stations', { ...op, operation: id() })).code, 409);
  const limited = await post('roles', { name: 'Старший', rights: ['roles'] });
  assert.equal(
    (
      await post('employees', {
        ...employee,
        name: 'Олег',
        login: 'chief',
        method: 'password',
        secret: pw,
        role: limited.id,
      })
    ).code,
    200,
  );
  const mgr = client();
  await mgr('status');
  await mgr('login', { login: 'chief', secret: pw });
  assert.equal(
    (
      await mgr('roles', {
        id: limited.id,
        name: 'Старший',
        rights: ['backups'],
        revision: (await mgr('me')).revision,
        operation: id(),
      })
    ).code,
    403,
  );
  assert.equal((await post('roles', { id: role, name: 'Повар', rights: ['settings'] })).code, 409);
  assert.equal((await post('devices', { id: register.id })).code, 200);
  assert.equal((await guest('me')).code, 401);
  assert.equal((await post('employees', { ...employee, id: created.id, active: false })).code, 200);
  assert.equal((await owner('employees')).rows.find((e) => e.id === created.id).active, 0);
  assert((await owner('audit')).rows.some((e) => e.employee === created.id && e.event === 'Вход'));
  const bad = client();
  for (let i = 0; i < 5; i++)
    assert.equal((await bad('login', { login: 'unknown', secret: 'x' })).code, 401);
  assert.equal((await bad('login', { login: 'unknown', secret: 'x' })).code, 429);
  const data = JSON.stringify(await owner('audit'));
  assert(!data.includes(app.password));
  db.prepare('UPDATE sessions SET seen=?').run(now() - 901);
  assert.equal((await mgr('me')).code, 401);
});
test('consistent backup, rollback, scheduled retention, external disaster recovery and restart', async () => {
  const a = await instance();
  let active = true;
  const recoveryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rv-recover-'));
  try {
    await a.setup();
    const { db } = a.store;
    assert.throws(() => openStore(a.dir));
    assert.throws(() =>
      transaction(db, () => {
        db.exec("UPDATE venues SET name='rollback'");
        throw Error('rollback');
      }),
    );
    const op = { operation: id(), revision: (await a.owner('me')).revision };
    const copy = await a.owner('backups', op);
    assert.equal(copy.code, 200);
    assert.equal((await a.owner('backups', op)).id, copy.id);
    const saved = db.prepare('SELECT * FROM backups WHERE id=?').get(copy.id);
    const file = path.join(a.store.copies, copy.id + '.sqlite');
    const fresh = openStore(recoveryDir);
    try {
      assert.throws(() => recoverFile(fresh, file, 'invalid'));
      recoverFile(fresh, file, saved.digest);
      assert.equal(fresh.db.prepare('SELECT name FROM venues').get().name, 'Тестовое кафе');
      assert.equal(fresh.db.prepare('SELECT count(*) n FROM sessions').get().n, 0);
    } finally {
      fresh.close();
    }
    await a.owner('settings', {
      operation: id(),
      revision: (await a.owner('me')).revision,
      name: 'Изменено',
      timezone: 'Europe/Moscow',
    });
    await a.stop();
    active = false;
    const next = openStore(a.dir);
    try {
      assert.equal(next.db.prepare('SELECT name FROM venues').get().name, 'Изменено');
      const safety = restore(next, copy.id);
      assert(fs.existsSync(path.join(next.copies, safety + '.sqlite')));
      assert.equal(next.db.prepare('SELECT name FROM venues').get().name, 'Тестовое кафе');
      assert(next.db.prepare('SELECT count(*) n FROM users').get().n > 0);
      assert.equal(next.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      fs.appendFileSync(file, 'corrupt');
      assert.throws(() => restore(next, copy.id));
      for (let i = 0; i < 8; i++) snapshot(next);
      prune(next);
      assert.equal(next.db.prepare('SELECT count(*) n FROM backups').get().n, 7);
    } finally {
      next.close();
    }
  } finally {
    if (active) await a.stop();
    fs.rmSync(a.dir, { recursive: true, force: true });
    fs.rmSync(recoveryDir, { recursive: true, force: true });
  }
});
test('schema version guard, failed setup rolls back, separate venues and session revocation', async () => {
  const a = await instance(),
    b = await instance();
  try {
    assert.throws(() =>
      transaction(a.store.db, () => {
        a.store.db.exec("INSERT INTO organizations VALUES('trial','x')");
        throw Error();
      }),
    );
    assert.equal(a.store.db.prepare('SELECT count(*) n FROM organizations').get().n, 0);
    await a.setup();
    await b.setup();
    assert.notEqual((await a.owner('me')).venue, undefined);
    const key = snapshot(a.store),
      meta = a.store.db.prepare('SELECT * FROM backups WHERE id=?').get(key);
    assert.throws(
      () => recoverFile(b.store, path.join(a.store.copies, key + '.sqlite'), meta.digest),
      /совпадают/,
    );
    const schema = a.store.db.prepare('PRAGMA user_version').get().user_version;
    assert.equal(schema, 6);
    const station = (await a.owner('stations')).rows[0].id,
      role = (await a.owner('roles')).rows.find((r) => r.name === 'Повар').id;
    const pass = token();
    const e = await a.owner('employees', {
      name: 'Смена',
      role,
      station,
      method: 'password',
      login: 'test',
      secret: pass,
      active: true,
      revision: (await a.owner('me')).revision,
      operation: id(),
    });
    const c = a.client();
    await c('status');
    assert.equal((await c('login', { login: 'test', secret: pass })).code, 200);
    assert.equal(
      (
        await a.owner('employees', {
          command: 'revoke-sessions',
          id: e.id,
          operation: id(),
          revision: (await a.owner('me')).revision,
        })
      ).code,
      200,
    );
    assert.equal((await c('me')).code, 401);
    a.store.db.exec('PRAGMA user_version=222');
  } finally {
    await a.stop();
    await b.stop();
    try {
      assert.throws(() => openStore(a.dir), /несовместима/);
    } finally {
      for (const p of [a.dir, b.dir]) fs.rmSync(p, { recursive: true, force: true });
    }
  }
});
