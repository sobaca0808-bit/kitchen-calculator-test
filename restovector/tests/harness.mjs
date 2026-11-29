import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { openStore, token } from '../server/db.mjs';
import { createService } from '../server/http.mjs';
export async function instance(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rv-test-'))) {
  const probe = net.createServer();
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const origin = 'http://127.0.0.1:' + port,
    store = openStore(dir),
    setupToken = token(),
    password = token();
  const server = createService(store, { origin, setupToken });
  await new Promise((r, j) => server.once('error', j).listen(port, '127.0.0.1', r));
  const client = () => {
    const cookies = new Map();
    return async (route, data, headers = {}) => {
      const r = await fetch(origin + '/api/v1/' + route, {
        method: data ? 'POST' : 'GET',
        headers: {
          cookie: [...cookies].map(([k, v]) => k + '=' + v).join('; '),
          origin,
          'content-type': 'application/json',
          ...headers,
        },
        body: data ? JSON.stringify(data) : undefined,
      });
      for (const c of r.headers.getSetCookie()) {
        const [k, v] = c.split(';')[0].split('=');
        cookies.set(k, v);
      }
      return { code: r.status, ...(await r.json()) };
    };
  };
  const owner = client();
  async function setup() {
    await owner('status');
    const init = await owner('setup', {
      token: setupToken,
      name: 'Анна',
      organization: 'Учебная',
      venue: 'Тестовое кафе',
      login: 'owner',
      password,
    });
    if (init.code !== 201) throw Error(init.error);
    const r = await owner('login', { login: 'owner', secret: password });
    if (!r.ok) throw Error(r.error);
  }
  async function stop() {
    await new Promise((r) => server.close(r));
    store.close();
  }
  return { store, dir, origin, password, setupToken, owner, client, setup, stop };
}
