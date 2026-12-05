import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import https from 'node:https';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { token } from '../server/db.mjs';

test(
  'TLS, scheduled snapshot, abrupt process exit and reopening committed data',
  { timeout: 100000 },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rv-lifecycle-'));
    const cli = fileURLToPath(new URL('../server/start.mjs', import.meta.url));
    const key = path.join(dir, 'key.pem'),
      cert = path.join(dir, 'cert.pem');
    let child;
    async function stop(signal) {
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      const exit = once(child, 'exit');
      child.kill(signal);
      await exit;
    }
    t.after(async () => {
      await stop('SIGKILL');
      fs.rmSync(dir, { recursive: true, force: true });
    });
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-sha256',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=IP:127.0.0.1',
        '-keyout',
        key,
        '-out',
        cert,
      ],
      { stdio: 'ignore' },
    );
    const finder = net.createServer();
    finder.listen(0, '127.0.0.1');
    await once(finder, 'listening');
    const port = finder.address().port;
    await new Promise((r) => finder.close(r));
    const origin = 'https://127.0.0.1:' + port,
      ca = fs.readFileSync(cert);
    const env = {
      ...process.env,
      RV_ORIGIN: origin,
      RV_BIND: '127.0.0.1',
      RV_CERT: cert,
      RV_KEY: key,
      RV_DATA: dir,
      RV_BACKUPS: path.join(dir, 'backups'),
    };
    function call(route, body) {
      return new Promise((resolve, reject) => {
        const req = https.request(
          origin + '/api/v1/' + route,
          {
            ca,
            method: body ? 'POST' : 'GET',
            headers: { Origin: origin, 'Content-Type': 'application/json' },
          },
          (res) => {
            let data = '';
            res.on('data', (b) => (data += b));
            res.on('end', () =>
              resolve({ status: res.statusCode, headers: res.headers, ...JSON.parse(data) }),
            );
          },
        );
        req.on('error', reject);
        req.end(body && JSON.stringify(body));
      });
    }
    async function start() {
      child = spawn(process.execPath, [cli], { env, stdio: 'ignore' });
      for (let i = 0; i < 100; i++) {
        if (child.exitCode !== null) throw Error('Server failed to start');
        try {
          return await call('status');
        } catch (e) {
          if (e.code !== 'ECONNREFUSED') throw e;
        }
        await delay(50);
      }
      throw Error('Server startup timed out');
    }
    const empty = await start();
    assert.equal(empty.configured, false);
    assert.match(
      empty.headers['set-cookie'][0],
      /^__Host-rv_device=.*HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/,
    );
    const activation = path.join(dir, 'setup-code.txt');
    const initialized = await call('setup', {
      token: fs.readFileSync(activation, 'utf8').trim(),
      name: 'Демо',
      login: 'owner',
      organization: 'Учебная',
      venue: 'Лаборатория',
      password: token(),
    });
    assert.equal(initialized.status, 201);
    assert(!fs.existsSync(activation));
    const snapshotDir = env.RV_BACKUPS;
    for (let i = 0; i < 75 && !fs.readdirSync(snapshotDir).some((n) => n.endsWith('.sqlite')); i++)
      await delay(1000);
    assert.equal(fs.readdirSync(snapshotDir).filter((n) => n.endsWith('.sqlite')).length, 1);
    await stop('SIGKILL');
    assert.equal((await start()).configured, true);
    await stop('SIGTERM');
    const db = new DatabaseSync(path.join(dir, 'core.sqlite'), { readOnly: true });
    try {
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.equal(db.prepare('SELECT name FROM venues').get().name, 'Лаборатория');
      assert.equal(
        db.prepare("SELECT count(*) n FROM audit WHERE event='Копия по расписанию'").get().n,
        1,
      );
    } finally {
      db.close();
    }
  },
);
