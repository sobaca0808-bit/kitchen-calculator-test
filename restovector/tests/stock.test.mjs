import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomInt } from 'node:crypto';
import { instance } from './harness.mjs';
import { id, openStore } from '../server/db.mjs';
import { snapshot, restore, recoverFile } from '../server/copies.mjs';
import { checksum } from '../server/checksum.mjs';
import Storage from '../../js/storage.js';
import Calc from '../../js/calculations.js';
import Merge from '../../js/json-merge.js';
const write = async (c, route, b) =>
  c(route, { operation: id(), revision: (await c('me')).revision, ...b });
async function ok(p) {
  const r = await p;
  assert.equal(r.code, 200, r.error);
  return r;
}
async function setup(t) {
  const app = await instance();
  await app.setup();
  t.after(async () => {
    await app.stop();
    fs.rmSync(app.dir, { recursive: true, force: true });
  });
  return app;
}
async function staff(app, roleName, stationName, login) {
  const { owner } = app,
    station = (await owner('stations')).rows.find((x) => x.name === stationName).id,
    role = (await owner('roles')).rows.find((x) => x.name === roleName).id;
  const secret = String(randomInt(1000, 10000)),
    client = app.client();
  await ok(
    write(owner, 'employees', {
      login,
      secret,
      role,
      station,
      method: 'pin',
      active: true,
      name: roleName + ' Демо',
    }),
  );
  await client('status');
  assert.equal((await client('login', { login, secret })).code, 401);
  await ok(client('login', { login: 'owner', secret: app.password }));
  const device = await ok(write(client, 'devices', { name: 'Терминал ' + login, station }));
  await client('logout', {});
  await ok(client('login', { login, secret }));
  assert.equal((await client('workplace')).station, stationName);
  return { client, device: device.id };
}

test('three employees, actual workplace, named/renamed trusted device, role projections', async (t) => {
  const app = await setup(t),
    { owner } = app;
  const { client: worker, device } = await staff(app, 'Кухонный работник', 'Кухня', 'helper');
  const { client: cook } = await staff(app, 'Повар', 'Кухня', 'cook');
  const { client: keeper } = await staff(app, 'Кладовщик', 'Склад', 'keeper');
  assert.deepEqual((await worker('me')).rights, ['workplace']);
  await ok(write(owner, 'devices', { id: device, command: 'rename', name: 'HONOR — Кухня №001' }));
  assert.equal((await worker('workplace')).device, 'HONOR — Кухня №001');
  for (const route of [
    'warehouse',
    'warehouse?view=export',
    'kitchen',
    'audit',
    'roles',
    'employees',
    'devices',
  ])
    assert.equal((await worker(route)).code, 403);
  assert.equal((await cook('warehouse')).code, 403);
  assert.equal((await cook('kitchen?view=export')).code, 403);
  assert.equal((await cook('kitchen', { command: 'receive' })).code, 405);
  assert.equal((await keeper('roles')).code, 403);
  const product = (
    await ok(
      write(keeper, 'warehouse', { command: 'product', name: 'Чай', unit: 'g', combined: false }),
    )
  ).id;
  await ok(
    write(keeper, 'warehouse', {
      command: 'receive',
      product,
      unit: 'kg',
      quantity: '1.2',
      cost: '321.05',
    }),
  );
  assert.equal((await cook('kitchen?view=history')).rows.length, 0);
  await ok(
    write(keeper, 'warehouse', { command: 'transfer', product, unit: 'g', quantity: '200' }),
  );
  for (const route of ['kitchen', 'kitchen?view=history']) {
    const result = await ok(cook(route));
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].quantity, 200000);
    assert(!/cents|cost|price|basis|321\.05/.test(JSON.stringify(result)));
  }
  assert.equal((await keeper('warehouse?view=history')).rows[0].employee, 'Кладовщик Демо');
  const revision = (await owner('me')).revision;
  const transfer = { command: 'transfer', product, unit: 'g', quantity: '900', revision };
  const concurrent = await Promise.all(
    [keeper, owner].map((c) => c('warehouse', { ...transfer, operation: id() })),
  );
  assert.deepEqual(concurrent.map((r) => r.code).sort(), [200, 409]);
  const posted = concurrent.find((r) => r.code === 200),
    other = concurrent[0].code === 200 ? owner : keeper;
  assert.equal(
    (
      await write(other, 'warehouse', {
        ...transfer,
        operation: posted.id,
        revision: (await other('me')).revision,
      })
    ).code,
    409,
  );
  assert.equal((await keeper('warehouse')).rows[0].quantity, 100000);
});

test('two weighed lots, cookbook exchange, revision/replay, conservation and snapshot', async (t) => {
  const app = await setup(t),
    { owner, store } = app;
  const post = (b) => write(owner, 'warehouse', b),
    make = async (name, unit, combined) =>
      (await ok(post({ command: 'product', name, unit, combined }))).id;
  const product = await make('Наггетсы', 'kg', true);
  await make('Соль', 'g', false);
  await make('Масло', 'l', false);
  await make('Яйцо', 'pcs', false);
  await ok(
    post({ command: 'product', id: product, name: 'Наггетсы куриные', unit: 'kg', combined: true }),
  );
  const egg = (await owner('warehouse')).rows.find((p) => p.name === 'Яйцо').id;
  assert.equal(
    (await post({ command: 'receive', product: egg, quantity: '0.5', unit: 'pcs', cost: 3 })).code,
    400,
  );
  await ok(post({ command: 'receive', product: egg, quantity: 5, unit: 'pcs', cost: '18,21' }));
  const recipe = {
    id: 'dish',
    name: 'Порция',
    type: 'dish',
    portions: 1,
    ingredients: [{ id: 'row', refId: product, quantity: 6, unit: 'pcs' }],
  };
  async function exported() {
    const { code, ...book } = await owner('warehouse?view=export');
    assert.equal(code, 200);
    return book;
  }
  const receive = {
    command: 'receive',
    product,
    unit: 'kg',
    quantity: '5',
    pieces: 200,
    cost: '2000',
  };
  const request = { ...receive, operation: id(), revision: (await owner('me')).revision };
  const repeated = await Promise.all([owner('warehouse', request), owner('warehouse', request)]);
  assert.equal(repeated[0].id, repeated[1].id);
  assert.equal(repeated[0].code, 200);
  assert.equal((await owner('warehouse', { ...request, operation: id() })).code, 409);
  assert.equal((await owner('warehouse', { ...request, cost: '100' })).code, 409);
  const first = await exported(),
    p = first.products.find((p) => p.id === product);
  assert.equal(p.price / p.packQuantity, 400);
  assert.equal(p.price / p.packPieces, 10);
  assert.equal(Calc.convertProductQuantity(p, 1, 'pcs', 'g'), 25);
  let library = (await Merge.plan(Storage.empty(), first)).data;
  library = Storage.validate({ ...library, recipes: [recipe] });
  const calc = (book) => Calc.calcRecipe(book, 'dish').knownCost;
  assert.equal(calc(library), 60);
  const old = library.products.find((x) => x.id === product);
  old.note = 'Моя заметка';
  await ok(post({ ...receive, pieces: 180, cost: '2180' }));
  const second = await exported(),
    q = second.products.find((p) => p.id === product);
  assert.deepEqual([q.packQuantity, q.packPieces, q.price], [10, 380, 4180]);
  assert.equal(q.price / q.packQuantity, 418);
  assert.equal(q.price / q.packPieces, 11);
  const plan = await Merge.plan(library, second);
  assert.equal(plan.ready, false);
  assert.equal(plan.conflicts.length, 1);
  const merged = await Merge.plan(library, second, {
    choices: { [plan.conflicts[0].key]: 'incoming' },
  });
  assert.equal(merged.ready, true);
  assert.equal(calc(merged.data), 66);
  assert.equal(merged.data.products.find((p) => p.id === product).note, 'Моя заметка');
  assert.deepEqual(merged.data.recipes, library.recipes);
  await assert.rejects(Merge.plan(library, second, { mode: 'replace' }));
  for (const b of [
    { command: 'transfer', quantity: '11', pieces: 300 },
    { command: 'transfer', quantity: '10', pieces: 300 },
    { command: 'transfer', quantity: '2', pieces: 381 },
    { command: 'receive', quantity: 1, pieces: '2.1', cost: 5 },
    { command: 'receive', quantity: 1, cost: 3 },
    { command: 'transfer', quantity: '-1', pieces: 2 },
  ]) {
    assert([400, 409].includes((await post({ unit: 'kg', product, ...b })).code));
  }
  const transfer = { command: 'transfer', product, unit: 'g', quantity: '1000', pieces: 31 };
  const rev = (await owner('me')).revision;
  const racers = await Promise.all(
    [1, 2].map(() => owner('warehouse', { ...transfer, operation: id(), revision: rev })),
  );
  assert.deepEqual(racers.map((r) => r.code).sort(), [200, 409]);
  const rows = store.db
    .prepare(
      'SELECT place,quantity,pieces,cents FROM stock_balances WHERE product=? ORDER BY place',
    )
    .all(product)
    .map((r) => Object.values(r));
  assert.deepEqual(rows, [
    ['kitchen', 1000000, 31, 41800],
    ['warehouse', 9000000, 349, 376200],
  ]);
  const saved = snapshot(store);
  await ok(post({ command: 'transfer', product, unit: 'kg', quantity: 9, pieces: 349 }));
  assert.equal((await owner('warehouse')).rows.find((r) => r.id === product).cents, 0);
  restore(store, saved);
  assert.deepEqual(
    store.db
      .prepare(
        'SELECT place,quantity,pieces,cents FROM stock_balances WHERE product=? ORDER BY place',
      )
      .all(product)
      .map(Object.values),
    rows,
  );
  assert.equal(
    store.db.prepare('SELECT count(*) n FROM stock_movements WHERE product=?').get(product).n,
    3,
  );
});

test('atomic catalog import, second unit by volume, cumulative rounding and SQLite rollback', async (t) => {
  const { owner, store } = await setup(t),
    post = (b) => write(owner, 'warehouse', b);
  const imported = [
    { id: 'juice', name: 'Сок', unit: 'ml', combined: true },
    { id: 'legacy', name: 'Специи', unit: 'g', combined: false },
  ];
  await ok(post({ command: 'catalog', products: imported }));
  await ok(post({ command: 'catalog', products: imported }));
  assert.equal(
    (
      await post({
        command: 'catalog',
        products: [
          { ...imported[1], id: 'new', name: 'Новый' },
          { ...imported[0], name: 'Конфликт' },
        ],
      })
    ).code,
    409,
  );
  assert.equal((await owner('warehouse')).rows.length, 2);
  await ok(
    post({
      command: 'receive',
      product: 'juice',
      unit: 'l',
      quantity: 1,
      pieces: 100,
      cost: '0,05',
    }),
  );
  const { products } = await owner('warehouse?view=export'),
    p = products.find((p) => p.id === 'juice');
  assert.equal(Calc.convertProductQuantity(p, 6, 'pcs', 'ml'), 60);
  assert.equal(Calc.convertProductQuantity(p, 6, 'pcs', 'g'), null);
  const tx = { command: 'transfer', product: 'juice', unit: 'ml', quantity: 100, pieces: 10 };
  store.db.exec(
    "CREATE TRIGGER fail_final BEFORE INSERT ON stock_movements BEGIN SELECT RAISE(ABORT,'test rollback'); END",
  );
  assert((await post(tx)).code >= 400);
  assert.equal((await owner('kitchen')).rows.length, 0);
  assert.equal((await owner('warehouse?view=history')).rows.length, 1);
  store.db.exec('DROP TRIGGER fail_final');
  for (let i = 0; i < 10; i++) await ok(post(tx));
  assert.equal((await owner('kitchen')).rows[0].quantity, 1000000);
  assert.equal(
    store.db.prepare("SELECT sum(cents) n FROM stock_movements WHERE kind='transfer'").get().n,
    5,
  );
  assert.equal(
    store.db
      .prepare("SELECT cents FROM stock_balances WHERE place='warehouse' AND product='juice'")
      .get().cents,
    0,
  );
  assert.equal(
    (await post({ command: 'product', id: 'juice', name: 'Сок', unit: 'pcs', combined: false }))
      .code,
    409,
  );
});

test('populated v1 migration, independently verified preimage, legacy restore, restart and failed migration', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rv-stock-v1-'));
  const file = path.join(dir, 'core.sqlite');
  let store;
  try {
    const old = new DatabaseSync(file);
    old.exec(fs.readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'));
    old.exec(`INSERT INTO organizations VALUES('org','Лаборатория');
   INSERT INTO venues VALUES('venue','org','Прежнее заведение','UTC');
   INSERT INTO servers VALUES('server','venue',8);
   INSERT INTO permissions VALUES('workplace'),('devices');
   INSERT INTO roles VALUES('role','Кладовщик',0),('boss','Владелец',1),('manager','Руководитель смены',0);
   INSERT INTO grants VALUES('role','workplace'),('manager','devices');
   INSERT INTO stations VALUES('old-place','Склад');
   INSERT INTO employees VALUES('emp','Кладовщик','role','old-place',1);
   INSERT INTO audit(at,employee,event,result) VALUES(1,'emp','Вход','ok');`);
    old.close();
    store = openStore(dir);
    const origin = path.join(
      store.copies,
      fs.readdirSync(store.copies).find((f) => f.endsWith('.sqlite')),
    );
    assert.equal(checksum(origin), fs.readFileSync(origin + '.sha256', 'utf8').split(' ')[0]);
    const copy = new DatabaseSync(origin, { readOnly: true });
    assert.equal(copy.prepare('PRAGMA user_version').get().user_version, 1);
    copy.close();
    const verify = () => {
      const db = store.db;
      assert.equal(db.prepare('SELECT station FROM employees').get().station, 'old-place');
      assert.deepEqual(
        db
          .prepare("SELECT permission FROM grants WHERE role='manager'")
          .all()
          .map((r) => r.permission),
        ['devices'],
      );
      assert.equal(db.prepare("SELECT count(*) n FROM stations WHERE name='Склад'").get().n, 1);
      assert.equal(db.prepare('PRAGMA user_version').get().user_version, 6);
      assert.equal(
        db
          .prepare("SELECT count(*) n FROM grants WHERE role='role' AND permission='warehouse'")
          .get().n,
        1,
      );
    };
    verify();
    store.db.exec(
      "INSERT INTO stock_products VALUES('p','Продукт','pcs',0); INSERT INTO stock_balances VALUES('p','warehouse',4,0,60,4,60); INSERT INTO stock_movements VALUES(1,'op',2,'emp','p','receive',4,0,60)",
    );
    store.close();
    store = openStore(dir);
    verify();
    assert.equal(store.db.prepare('SELECT cents FROM stock_balances').get().cents, 60);
    assert.equal(store.db.prepare('SELECT employee FROM stock_movements').get().employee, 'emp');
    const safety = recoverFile(store, origin, checksum(origin));
    verify();
    assert.equal(store.db.prepare('SELECT count(*) n FROM stock_movements').get().n, 0);
    restore(store, safety);
    assert.equal(store.db.prepare('SELECT quantity FROM stock_balances').get().quantity, 4);
    store.close();
    store = null;
    const broken = path.join(dir, 'trial');
    fs.mkdirSync(broken);
    fs.copyFileSync(origin, path.join(broken, 'core.sqlite'));
    const conflict = new DatabaseSync(path.join(broken, 'core.sqlite'));
    conflict.exec('CREATE TABLE stock_products(dummy INTEGER)');
    conflict.close();
    assert.throws(() => openStore(broken), /already exists/);
    const after = new DatabaseSync(path.join(broken, 'core.sqlite'));
    assert.equal(after.prepare('PRAGMA user_version').get().user_version, 1);
    assert.equal(after.prepare('SELECT count(*) n FROM employees').get().n, 1);
    after.close();
  } finally {
    store?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
