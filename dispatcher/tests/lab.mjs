import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { run, defaults } from '../engine/manager.mjs';
import { stop, command } from '../engine/process.mjs';
import { fs, path, unpack, atomic, profile, space } from '../engine/files.mjs';
import { inspect } from '../engine/database.mjs';
import { fileURLToPath } from 'node:url';
const [v1, v2] = ['restovector-core-0.1.0.zip', 'restovector-stock-0.2.0.zip'].map((n) =>
  fileURLToPath(new URL('./packages/' + n, import.meta.url)),
);
test('laboratory, real ZIP files and local SQLite', { timeout: 120000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'СМ Лаборатория '));
  let c;
  const op = (k, a) => run(root, k, a);
  try {
    const net = await import('node:net');
    const probe = net.createServer();
    await new Promise((r) => probe.listen(0, '127.0.0.1', r));
    const port = probe.address().port;
    await new Promise((r) => probe.close(r));
    c = { ...defaults(root), origin: 'http://127.0.0.1:' + port };
    await op('settings', c);
    assert.equal(unpack(v2), '0.2.0');
    assert.throws(() => space(root, Number.MAX_SAFE_INTEGER));
    const bad = path.join(root, 'bad.zip');
    fs.writeFileSync(bad, 'not a valid update');
    await assert.rejects(op('install', { zip: bad }));
    await op('install', { zip: v1, confirmFresh: true });
    c = (await op('inspect')).config;
    assert.equal(c.version, '0.1.0');
    await op('start');
    await op('stop');
    // First installation is unconfigured. Populate it using the product's official demo procedure.
    execFileSync(process.execPath, [path.join(c.program, profile.entry), 'demo'], {
      env: { ...process.env, RV_DATA: c.data, RV_BACKUPS: c.backups },
    });
    const identity = inspect(path.join(c.data, 'core.sqlite')).identity;
    await op('start');
    const manual = (await op('backup')).dir;
    await op('update', { zip: v2 });
    let s = await op('inspect');
    assert.equal(s.health, '0.2.0');
    assert.equal(s.schema, 2);
    assert.equal(s.config.origin, c.origin);
    assert.equal(inspect(path.join(c.data, 'core.sqlite')).identity, identity);
    await assert.rejects(op('update', { zip: v1 }));
    await op('restart');
    await op('restore', { from: manual });
    s = await op('inspect');
    assert.equal(s.health, '0.1.0');
    assert.equal(s.schema, 1);
    await op('stop');
    const foreign = net.createServer();
    await new Promise((r) => foreign.listen(port, '127.0.0.1', r));
    await assert.rejects(op('start'));
    await assert.rejects(op('stop'));
    assert(foreign.listening);
    await new Promise((r) => foreign.close(r));
    const discovered = await op('discover');
    assert.equal(discovered.databases.find((d) => d.path === c.data).staff, 4);
    // Simulate migration failure in the old schema using only disposable test data.
    const { DatabaseSync } = await import('node:sqlite');
    const f = path.join(c.data, 'core.sqlite');
    const db = new DatabaseSync(f);
    db.exec('CREATE TABLE stock_products(dummy TEXT)');
    db.close();
    await op('start');
    await assert.rejects(op('update', { zip: v2 }));
    assert.equal((await op('inspect')).health, '0.1.0');
    assert.equal(inspect(f).identity, identity);
    await op('stop');
  } finally {
    if (c) await stop(root, c).catch(() => {});
    fs.rmSync(root, { force: true, recursive: true });
  }
});

async function localhostOrigin() {
  const { createServer } = await import('node:net');
  const s = createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + s.address().port;
  await new Promise((r) => s.close(r));
  return origin;
}
test(
  'adopt the selected venue, ignore test data, preserve grants and permanent paths',
  { timeout: 180000 },
  async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Старый ресторан '));
    const data = path.join(root, 'Производство'),
      program = path.join(root, 'Прежняя программа'),
      folder = path.join(root, 'Program020'),
      testData = path.join(root, 'DataTest020');
    const origin = await localhostOrigin(),
      op = (k, a) => run(root, k, a);
    let config;
    try {
      unpack(v1, program);
      unpack(v2, folder);
      for (const dir of [data, testData])
        execFileSync(process.execPath, [path.join(program, profile.entry), 'demo'], {
          env: { ...process.env, RV_DATA: dir, RV_BACKUPS: path.join(root, 'Копии') },
          stdio: 'ignore',
        });
      const before = inspect(path.join(data, 'core.sqlite')),
        other = inspect(path.join(testData, 'core.sqlite'));
      const rows = await op('discover');
      assert(rows.databases.some((d) => d.path === testData && d.test));
      assert.equal(rows.programs.length, 2);
      await assert.rejects(op('adopt', { data, program: folder, origin }), /несовместима/);
      await op('adopt', { data, program, origin, backups: path.join(root, 'Копии') });
      config = (await op('inspect')).config;
      const { DatabaseSync } = await import('node:sqlite');
      const rights = () => {
        const db = new DatabaseSync(path.join(data, 'core.sqlite'), { readOnly: true });
        try {
          return db
            .prepare(
              'SELECT e.id,e.station,e.role,r.owner,g.permission FROM employees e JOIN roles r ON r.id=e.role LEFT JOIN grants g ON g.role=r.id ORDER BY e.id,g.permission',
            )
            .all()
            .map((row) => JSON.stringify(row));
        } finally {
          db.close();
        }
      };
      const initial = rights();
      await op('update', { folder });
      const after = rights();
      assert(initial.every((row) => after.includes(row)));
      assert.equal(inspect(path.join(data, 'core.sqlite')).identity, before.identity);
      assert.deepEqual(inspect(path.join(testData, 'core.sqlite')), other);
      assert.equal((await op('inspect')).config.origin, origin);
      assert(fs.existsSync(path.join(program, profile.entry)));
      assert(fs.existsSync(path.join(folder, profile.entry)));
      const snapshot = (await op('backup')).dir;
      const to = path.join(root, 'Внешние копии');
      const exported = (await op('export', { from: snapshot, to })).dir;
      const imported = (await op('import', { from: exported })).dir;
      assert((await op('points')).points.some((p) => p.dir === imported && p.verified));
      fs.appendFileSync(path.join(exported, 'copy.sqlite'), 'damage');
      await assert.rejects(op('import', { from: exported }), /сумма/);
      await assert.rejects(op('settings', { origin: 'http://0.0.0.0:8080' }));
      assert.equal((await op('inspect')).health, '0.2.0');
      assert.equal((await op('scheduled')).message, 'Копирование пока не требуется.');
    } finally {
      if (config) await stop(root, config).catch(() => {});
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
test(
  'process interruption with gated new server; restart failure; second update after recovery',
  { timeout: 180000 },
  async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Сбой питания ')),
      origin = await localhostOrigin();
    const op = (k, a) => run(root, k, a);
    const c = { ...defaults(root), origin };
    try {
      await op('settings', c);
      await op('install', { zip: v1 });
      const { spawnSync } = await import('node:child_process');
      for (const mode of ['crash', 'fail']) {
        const res = spawnSync(
          process.execPath,
          [fileURLToPath(new URL('./interrupt.mjs', import.meta.url)), root, v2, mode],
          { encoding: 'utf8', timeout: 90000 },
        );
        assert.equal(res.status, mode === 'crash' ? 81 : 82, res.stderr);
        if (mode === 'crash') {
          assert((await op('inspect')).pending);
          assert.equal((await fetch(origin + '/')).status, 503);
          await op('recover');
          assert.equal((await fetch(origin + '/')).status, 200);
        }
        const s = await op('inspect');
        assert.equal(s.health, '0.1.0');
        assert.equal(s.schema, 1);
      }
      await op('update', { zip: v2 });
      assert.equal((await op('inspect')).health, '0.2.0');
    } finally {
      await stop(root, c).catch(() => {});
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
test(
  'settings relocation copies a verified installation and preserves original files',
  { timeout: 180000 },
  async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Конфигурация ')),
      origin = await localhostOrigin(),
      op = (k, a) => run(root, k, a);
    const original = { ...defaults(root), origin };
    let active = original;
    try {
      await op('settings', original);
      await op('install', { zip: v1 });
      const program = path.join(root, 'Новая программа'),
        data = path.join(root, 'Новая база');
      await op('settings', { program, data });
      active = (await op('inspect')).config;
      assert.equal(active.program, program);
      assert.equal(active.data, data);
      assert.equal((await op('inspect')).health, '0.1.0');
      assert(fs.existsSync(path.join(original.data, 'core.sqlite')));
      await op('update', { zip: v2 });
      assert.equal((await op('inspect')).config.program, program);
      await assert.rejects(op('settings', { program: path.join(root, 'Config') }));
    } finally {
      await stop(root, active).catch(() => {});
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
test(
  'Windows runner uses a second drive for the program and restoration points',
  { skip: process.platform !== 'win32' || !process.env.RUNNER_TEMP, timeout: 180000 },
  async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'СМ первый диск '));
    const second = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'СМ другой диск '));
    const c = {
      ...defaults(root),
      program: path.join(second, 'Программа'),
      backups: path.join(second, 'Копии'),
      origin: await localhostOrigin(),
    };
    try {
      assert.notEqual(path.parse(root).root.toLowerCase(), path.parse(second).root.toLowerCase());
      await run(root, 'settings', c);
      await run(root, 'install', { zip: v1 });
      const copy = (await run(root, 'backup')).dir;
      await run(root, 'update', { zip: v2 });
      await run(root, 'restore', { from: copy });
      assert.equal((await run(root, 'inspect')).health, '0.1.0');
    } finally {
      await stop(root, c).catch(() => {});
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(second, { recursive: true, force: true });
    }
  },
);
