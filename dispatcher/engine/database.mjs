import { DatabaseSync } from 'node:sqlite';
import {
  fs,
  path,
  randomUUID,
  hash,
  need,
  atomic,
  json,
  clean,
  space,
  copyProgram,
  verify,
  privateDir,
} from './files.mjs';
import { createHash } from 'node:crypto';
export function digestFile(file) {
  const h = createHash('sha256'),
    fd = fs.openSync(clean(file), 'r'),
    b = Buffer.alloc(65536);
  try {
    let n;
    while ((n = fs.readSync(fd, b)) > 0) h.update(b.subarray(0, n));
    return h.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}
export function inspect(file, deep = false) {
  const db = new DatabaseSync(clean(file), { readOnly: true });
  try {
    const schema = db.prepare('PRAGMA user_version').get().user_version;
    need([1, 2, 3, 4, 5, 6].includes(schema), 'Неизвестная схема базы.');
    if (deep)
      need(
        db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' &&
          !db.prepare('PRAGMA foreign_key_check').get(),
        'Целостность базы не подтверждена.',
      );
    const venue = db.prepare('SELECT id,name FROM venues').get();
    const accounts = db
      .prepare('SELECT id,employee,login,method,hash FROM users ORDER BY id')
      .all();
    const membership = [];
    if (deep)
      for (const table of ['organizations', 'venues', 'employees', 'roles', 'stations', 'grants']) {
        for (const row of db.prepare('SELECT * FROM ' + table).iterate())
          membership.push(hash(Buffer.from(table + JSON.stringify(row))));
      }
    return {
      membership,
      schema,
      venue: venue?.id || '',
      name: venue?.name || 'Не настроено',
      staff: accounts.length,
      identity: hash(Buffer.from(JSON.stringify(accounts))),
    };
  } finally {
    db.close();
  }
}
export function lease(data, fn) {
  fs.mkdirSync(data, { recursive: true });
  const l = new DatabaseSync(clean(path.join(data, 'instance.lock.sqlite')));
  try {
    try {
      l.exec('BEGIN EXCLUSIVE');
    } catch {
      throw Error('База используется другим экземпляром. Закройте прежний сервер.');
    }
    return fn();
  } finally {
    l.close();
  }
}
export function makePoint(c, kind) {
  privateDir(path.join(c.backups, 'SM-points'));
  const dir = path.join(c.backups, 'SM-points', randomUUID());
  fs.mkdirSync(clean(dir), { recursive: true });
  try {
    const f = path.join(c.data, 'core.sqlite');
    space(dir, fs.statSync(f).size * 2 + 8e6);
    copyProgram(c.program, path.join(dir, 'Program'), c.version);
    const db = new DatabaseSync(clean(f), { readOnly: true });
    try {
      db.prepare('VACUUM INTO ?').run(path.join(dir, 'copy.sqlite'));
    } finally {
      db.close();
    }
    const src = path.join(c.data, 'operation.key');
    if (fs.existsSync(src)) fs.copyFileSync(clean(src), path.join(dir, 'operation.key'));
    const copy = path.join(dir, 'copy.sqlite'),
      d = inspect(copy, true);
    const meta = {
      format: 1,
      kind,
      date: new Date().toISOString(),
      version: c.version,
      schema: d.schema,
      venue: d.venue,
      size: fs.statSync(copy).size,
      sha: digestFile(copy),
      keySha: fs.existsSync(src) ? digestFile(path.join(dir, 'operation.key')) : null,
      config: c,
    };
    atomic(path.join(dir, 'point.json'), meta);
    return dir;
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}
export function point(dir) {
  const m = json(clean(path.join(dir, 'point.json'))),
    file = clean(path.join(dir, 'copy.sqlite'));
  need(m.format === 1 && digestFile(file) === m.sha, 'Контрольная сумма копии не совпала.');
  const k = clean(path.join(dir, 'operation.key'));
  need((fs.existsSync(k) ? digestFile(k) : null) === m.keySha, 'Ключ операций копии повреждён.');
  verify(path.join(dir, 'Program'), m.version);
  const d = inspect(file, true);
  need(d.schema === m.schema && d.venue === m.venue, 'Неверные метаданные копии.');
  return m;
}
export function recoverDB(dir, data, revoke = false) {
  point(dir);
  const f = clean(path.join(data, 'core.sqlite')),
    tmp = f + '.' + randomUUID() + '.tmp';
  space(data, fs.statSync(path.join(dir, 'copy.sqlite')).size);
  fs.copyFileSync(path.join(dir, 'copy.sqlite'), tmp);
  if (revoke || inspect(tmp).schema >= 3) {
    const db = new DatabaseSync(tmp);
    try {
      db.exec('BEGIN');
      if (revoke) db.exec('DELETE FROM sessions; DELETE FROM attempts; UPDATE devices SET active=0');
      if (db.prepare('PRAGMA user_version').get().user_version >= 3) db.exec('UPDATE recovery_gate SET held=1');
      db.exec('COMMIT');
    } finally {
      db.close();
    }
  }
  try {
    if (fs.existsSync(f)) {
      const db = new DatabaseSync(f);
      try {
        need(!db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy, 'База занята.');
      } finally {
        db.close();
      }
    }
    need(
      !fs.existsSync(f + '-wal') && !fs.existsSync(f + '-shm'),
      'SQLite ещё использует файлы журнала.',
    );
    fs.renameSync(tmp, f);
    const key = path.join(dir, 'operation.key');
    if (fs.existsSync(key)) fs.copyFileSync(clean(key), clean(path.join(data, 'operation.key')));
    else fs.rmSync(clean(path.join(data, 'operation.key')), { force: true });
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
