import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { checksum } from './checksum.mjs';

export function seedProduction(db) {
  for (const permission of ['warehouse', 'kitchen'])
    db.prepare('INSERT OR IGNORE INTO permissions VALUES(?)').run(permission);
  const assistant = db
    .prepare('INSERT OR IGNORE INTO roles(id,name) VALUES(?,?)')
    .run(randomUUID(), 'Кухонный работник');
  if (assistant.changes)
    db.exec("INSERT INTO grants SELECT id,'workplace' FROM roles WHERE name='Кухонный работник'");
  for (const [role, permission] of [
    ['Кладовщик', 'warehouse'],
    ['Повар', 'kitchen'],
  ])
    db.prepare('INSERT OR IGNORE INTO grants SELECT id,? FROM roles WHERE name=? AND owner=0').run(
      permission,
      role,
    );
  for (const name of ['Склад', 'Кухня'])
    db.prepare('INSERT OR IGNORE INTO stations VALUES(?,?)').run(randomUUID(), name);
}

// Keep the pre-migration image outside the rotating catalog, also for an unconfigured v1 database.
export function beforeStockMigration(db, copies, previous) {
  const dest = path.join(copies, 'before-migration-' + randomUUID() + '.sqlite');
  db.prepare('VACUUM INTO ?').run(dest);
  const saved = new DatabaseSync(dest, { readOnly: true });
  try {
    if (
      saved.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
      saved.prepare('PRAGMA foreign_key_check').get() ||
      saved.prepare('PRAGMA user_version').get().user_version !== previous
    )
      throw Error('Предварительная копия базы не прошла проверку.');
  } finally {
    saved.close();
  }
  fs.writeFileSync(dest + '.sha256', checksum(dest) + '  ' + path.basename(dest) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
}
