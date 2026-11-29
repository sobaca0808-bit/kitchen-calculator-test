import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { now, id, transaction, log, problem } from './db.mjs';

function checksum(file) {
  const hash = createHash('sha256'),
    fd = fs.openSync(file, 'r'),
    buf = Buffer.alloc(65536);
  try {
    let n;
    while ((n = fs.readSync(fd, buf)) > 0) hash.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}
function verify(file, venue) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (
      db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get() ||
      db.prepare('PRAGMA user_version').get().user_version !== 1 ||
      db.prepare('SELECT venue FROM servers').get()?.venue !== venue
    )
      problem(400, 'Целостность, версия или заведение копии не совпадают.');
  } finally {
    db.close();
  }
}
export function snapshot(store, actor = {}, event = 'Резервная копия', receipt = null) {
  const { db, copies } = store,
    key = id(),
    file = path.join(copies, key + '.sqlite'),
    venue = db.prepare('SELECT venue FROM servers').get()?.venue;
  if (!venue) problem(409, 'Сначала создайте заведение.');
  try {
    db.prepare('VACUUM INTO ?').run(file);
    verify(file, venue);
    const hash = checksum(file);
    transaction(db, () => {
      db.prepare('INSERT INTO backups VALUES(?,?,?)').run(key, now(), hash);
      log(db, event, actor, key);
      db.exec('UPDATE servers SET revision=revision+1');
      if (receipt)
        db.prepare('INSERT INTO receipts VALUES(?,?,?,?)').run(
          receipt.employee,
          receipt.operation,
          receipt.fingerprint,
          JSON.stringify({
            id: key,
            revision: db.prepare('SELECT revision FROM servers').get().revision,
          }),
        );
    });
  } catch (e) {
    fs.rmSync(file, { force: true });
    throw e;
  }
  // Delete only files recorded by this installation, after a new verified copy exists.
  return key;
}
export function prune(store, except = []) {
  const obsolete = store.db
    .prepare('SELECT id FROM backups ORDER BY at DESC,rowid DESC LIMIT -1 OFFSET 7')
    .all();
  for (const { id: key } of obsolete) {
    if (except.includes(key)) continue;
    fs.rmSync(path.join(store.copies, key + '.sqlite'), { force: true });
    store.db.prepare('DELETE FROM backups WHERE id=?').run(key);
  }
}
export function restore(store, key) {
  const { db, copies } = store,
    saved = db.prepare('SELECT digest FROM backups WHERE id=?').get(key);
  if (!saved || !/^[\da-f-]{36}$/.test(key)) problem(404, 'Копия отсутствует в каталоге.');
  const file = path.join(copies, key + '.sqlite');
  if (checksum(file) !== saved.digest) problem(409, 'Контрольная сумма не совпадает.');
  return applySnapshot(store, file, key);
}
export function recoverFile(store, file, expected) {
  if (!/^[0-9a-f]{64}$/.test(expected) || checksum(file) !== expected)
    problem(409, 'Контрольная сумма не совпадает.');
  const probe = new DatabaseSync(file, { readOnly: true });
  let venue;
  try {
    venue = probe.prepare('SELECT venue FROM servers').get()?.venue;
  } finally {
    probe.close();
  }
  if (!venue) problem(400, 'В копии нет заведения.');
  verify(file, store.db.prepare('SELECT venue FROM servers').get()?.venue || venue);
  return applySnapshot(store, path.resolve(file), 'внешняя копия');
}
function applySnapshot(store, file, key) {
  const { db } = store;
  const current = db.prepare('SELECT venue FROM servers').get();
  if (current) verify(file, current.venue);
  const prior = current ? snapshot(store, {}, 'Копия перед восстановлением') : null;
  const rev = db.prepare('SELECT revision FROM servers').get()?.revision || 0;
  db.prepare('ATTACH DATABASE ? AS saved').run(file);
  const tables = [
    'organizations',
    'venues',
    'servers',
    'permissions',
    'roles',
    'grants',
    'stations',
    'employees',
    'users',
    'devices',
    'shifts',
    'audit',
    'receipts',
  ];
  try {
    transaction(db, () => {
      db.exec('DELETE FROM sessions; DELETE FROM attempts');
      for (const table of [...tables].reverse()) db.exec('DELETE FROM main.' + table);
      for (const table of tables)
        db.exec('INSERT INTO main.' + table + ' SELECT * FROM saved.' + table);
      db.exec('UPDATE devices SET active=0');
      db.prepare('UPDATE servers SET revision=?').run(rev + 1);
      if (prior) log(db, 'Копия перед восстановлением', {}, prior);
      log(db, 'Восстановление', {}, key);
    });
  } finally {
    db.exec('DETACH saved');
  }
  prune(store, [prior, key]);
  return prior;
}
