import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import { instance } from './harness.mjs';
const begin = performance.now(),
  app = await instance();
const samples = {
  node: process.version,
  os: os.type() + ' ' + os.release(),
  cpu: os.cpus()[0].model,
  serverReadyMs: +(performance.now() - begin).toFixed(1),
  runs: [],
};
function summary(values) {
  const v = values.sort((a, b) => a - b);
  return {
    median: +v[Math.floor(v.length / 2)].toFixed(2),
    p95: +v[Math.ceil(0.95 * v.length) - 1].toFixed(2),
  };
}
try {
  await app.setup();
  for (const count of [5, 10, 25]) {
    const clients = [],
      logins = [],
      reads = [];
    for (let i = 0; i < count; i++) {
      const c = app.client();
      await c('status');
      const start = performance.now();
      assert.equal((await c('login', { login: 'owner', secret: app.password })).code, 200);
      logins.push(performance.now() - start);
      clients.push(c);
    }
    const started = performance.now();
    await Promise.all(
      clients.map(async (c) => {
        for (let i = 0; i < 10; i++) {
          const start = performance.now();
          assert.equal((await c(i % 2 ? 'me' : 'audit')).code, 200);
          reads.push(performance.now() - start);
        }
      }),
    );
    samples.runs.push({
      clients: count,
      reads: reads.length,
      wallMs: +(performance.now() - started).toFixed(1),
      loginMs: summary(logins),
      apiMs: summary(reads),
    });
  }
  console.log(JSON.stringify(samples, null, 2));
} finally {
  await app.stop();
  fs.rmSync(app.dir, { recursive: true, force: true });
}
