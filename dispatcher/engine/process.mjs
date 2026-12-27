import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { X509Certificate } from 'node:crypto';
import { fs, path, need, atomic, json, randomUUID, clean, profile } from './files.mjs';
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const ctrl = (root) => path.join(root, 'Config', 'SM-Dispatcher', 'host.json');
export async function status(c) {
  return new Promise((resolve, reject) => {
    const mod = c.origin.startsWith('https:') ? https : http;
    const req = mod.get(c.origin + profile.health, { timeout: 1800 }, (res) => {
      let body = '';
      res.on('data', (b) => {
        body += b;
        if (body.length > 8192) req.destroy(Error('Неверный ответ.'));
      });
      res.on('end', () => {
        try {
          need(res.statusCode === 200, 'Ошибка состояния.');
          const r = JSON.parse(body);
          need(typeof r.configured === 'boolean', 'Неверный сервер.');
          resolve(r);
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('timeout', () => req.destroy(Error('Истекло время ожидания.')));
    req.on('error', reject);
  });
}
export function validateNet(c) {
  const u = new URL(c.origin);
  need(
    u.origin === c.origin && ['https:', 'http:'].includes(u.protocol),
    'Проверьте адрес сервера.',
  );
  const host = c.bind || u.hostname;
  need(!['0.0.0.0', '::', '*'].includes(host), 'Укажите конкретный локальный интерфейс.');
  if (u.protocol === 'http:')
    need(
      ['localhost', '127.0.0.1'].includes(u.hostname) && ['localhost', '127.0.0.1'].includes(host),
      'HTTP разрешён только на этом компьютере.',
    );
  else {
    const pem = fs.readFileSync(clean(c.cert));
    const cert = new X509Certificate(pem);
    try {
      tls.createSecureContext({ cert: pem, key: fs.readFileSync(clean(c.key)) });
    } catch {
      throw Error('Пара сертификата и закрытого ключа не прошла проверку.');
    }
    need(
      Date.now() >= Date.parse(cert.validFrom) && Date.now() < Date.parse(cert.validTo),
      'Сертификат вне срока действия.',
    );
    need(
      net.isIP(u.hostname) ? cert.checkIP(u.hostname) : cert.checkHost(u.hostname),
      'Сертификат не соответствует адресу.',
    );
  }
}
export function freePort(c) {
  const u = new URL(c.origin);
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', () =>
      rej(
        Error(
          'Порт занят или IP отсутствует. Остановите подтверждённый прежний сервер в его окне.',
        ),
      ),
    );
    s.listen(Number(u.port) || (u.protocol === 'https:' ? 443 : 80), c.bind || u.hostname, () =>
      s.close(res),
    );
  });
}
// The local control socket already uses a per-process secret in the protected root.
export async function controlRequest(root, verb) {
  let state;
  try { state = json(ctrl(root)); } catch { return ''; }
  return new Promise((resolve) => {
    const socket = net.connect(state.port, '127.0.0.1');
    let data = '';
    socket.setTimeout(18000);
    socket.on('connect', () => socket.end(JSON.stringify({ key: state.key, verb })));
    socket.on('data', (b) => { data += b; if(data.length>65536)socket.destroy(); });
    socket.on('end', () => resolve(data));
    socket.on('close', () => resolve(''));
    socket.on('error', () => resolve(''));
    socket.on('timeout', () => {socket.destroy();resolve('');});
  });
}
export async function command(root, verb) { return (await controlRequest(root,verb))==='ok'; }
export async function stop(root, c) {
  if (!(await command(root, 'stop'))) {
    await freePort(c);
    return;
  }
  for (let i = 0; i < 75; i++) {
    await wait(120);
    if (!(await command(root, 'ping'))) {
      try {
        await freePort(c);
        return;
      } catch {}
    }
  }
  throw Error('Сервер не подтвердил штатную остановку.');
}
export async function start(root, c, gate = false) {
  validateNet(c);
  if (await command(root, 'ping')) {
    need(!gate && (await status(c)).version === c.version, 'Сервер уже работает.');
    return;
  }
  await freePort(c);
  const args = [
    '--use-system-ca',
    fileURLToPath(new URL('./worker.mjs', import.meta.url)),
    root,
    gate ? 'closed' : 'open',
  ];
  const env = {
    ...process.env,
    RV_ORIGIN: c.origin,
    RV_DATA: c.data,
    RV_BACKUPS: c.backups,
    RV_BIND: c.bind || new URL(c.origin).hostname,
    RV_CERT: c.cert || '',
    RV_KEY: c.key || '',
    SM_PROGRAM: c.program,
  };
  for (const k of Object.keys(env))
    if (
      ['NODE_OPTIONS', 'NODE_PATH', 'NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_EXTRA_CA_CERTS'].includes(
        k.toUpperCase(),
      )
    )
      delete env[k];
  const p = spawn(process.execPath, args, {
    env,
    windowsHide: true,
    detached: true,
    stdio: 'ignore',
  });
  let failed = false;
  p.on('error', () => (failed = true));
  p.unref();
  for (let i = 0; i < 75; i++) {
    await wait(150);
    if (failed || p.exitCode !== null) break;
    if (await command(root, 'ping'))
      try {
        const r = await status(c);
        if (r.version === c.version) return r;
      } catch {}
  }
  if (await command(root, 'ping')) await stop(root, c);
  throw Error('Запуск не подтверждён. Проверьте базу, версию Node, адрес и доверие Windows к TLS.');
}
