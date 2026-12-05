import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { instance } from './harness.mjs';
import { id, openStore } from '../server/db.mjs';
import { snapshot, restore } from '../server/copies.mjs';

test('restore holds new writes across restart and keeps the pre-restore database', async t => {
  const app = await instance();
  t.after(() => fs.rmSync(app.dir, {recursive:true,force:true}));
  try {
    await app.setup();
    const point = snapshot(app.store);
    const mutate = async name => app.owner('settings', {
      operation:id(), revision:(await app.owner('me')).revision, name, timezone:'UTC',
    });
    assert.equal((await mutate('После копии')).code,200);
    const prior = restore(app.store,point);
    assert.ok(prior);
    assert.equal((await app.owner('me')).code,401);
    await app.owner('login',{login:'owner',secret:app.password});
    assert.equal((await mutate('Запрещено')).code,423);
  } finally { await app.stop(); }
  const store = openStore(app.dir);
  try {
    assert.equal(store.db.prepare('SELECT held FROM recovery_gate').get().held,1);
  } finally { store.close(); }
});
