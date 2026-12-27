import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  matches,
  secret,
  token,
  transaction,
  digest,
  bootstrap,
  label,
  loginName,
  credential,
  operational,
  modules,
  version,
  now,
  problem,
  log,
} from './db.mjs';
import { grants, mutate, read } from './admin.mjs';
import { postWarehouse, stockView } from './stock.mjs';
import { snapshot, prune } from './copies.mjs';

import {menuView} from './menu.mjs';
import { trialModules } from './trial-setup.mjs';
import { trialView, postTrial, publishedCard } from './trial.mjs';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const mime = {
  '.json':'application/json', '.webp':'image/webp', '.ico':'image/x-icon', '.jpg':'image/jpeg',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
};
async function body(req, maxSize) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    problem(415, 'Требуется JSON.');
  let size = 0;
  const parts = [];
  for await (const part of req) {
    size += part.length;
    if (size > maxSize) problem(413, 'Слишком большой запрос.');
    parts.push(part);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(parts));
  } catch {
    problem(400, 'Неверный JSON.');
  }
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object')
    problem(400, 'Ожидается объект.');
  return parsed;
}
export function createService(store, { origin, tls, setupToken, onSetup, system, peerAllowed, onClient }) {
  const { db } = store,
    url = new URL(origin);
  if (
    !(tls && url.protocol === 'https:') &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  )
    throw Error('Для локальной сети требуется HTTPS.');
  const macPath = path.join(store.dir, 'operation.key');
  if (!fs.existsSync(macPath)) fs.writeFileSync(macPath, token(), { flag: 'wx', mode: 0o600 });
  const mac = fs.readFileSync(macPath);
  const sign = (value) => createHmac('sha256', mac).update(value).digest('hex');
  const cookie = (name, value, age) =>
    name +
    '=' +
    value +
    '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
    age +
    (tls ? '; Secure' : '');
  const cookieName = (name) => (tls ? '__Host-' : '') + 'rv_' + name;
  const revision = () => db.prepare('SELECT revision FROM servers').get()?.revision || 0;
  const device = (key) => db.prepare('SELECT * FROM devices WHERE digest=? AND active=1').get(key);
  const lookup = (login) =>
    db
      .prepare(
        'SELECT u.*,e.active,e.role,e.station FROM users u JOIN employees e ON e.id=u.employee WHERE login=?',
      )
      .get(login);
  let hashing = 0;
  async function expensive(fn) {
    if (hashing >= 4) problem(429, 'Сервер занят. Повторите вход немного позже.');
    hashing++;
    try {
      return await fn();
    } finally {
      hashing--;
    }
  }
  function reserve(scopes, cap) {
    for (const scope of scopes) {
      const limit = db.prepare('SELECT * FROM attempts WHERE scope=?').get(scope);
      if (limit?.until > now() && limit.failures >= cap)
        problem(429, 'Вход временно ограничен. Повторите через 5 минут.');
    }
    for (const scope of scopes)
      db.prepare(
        `INSERT INTO attempts VALUES(?,1,?) ON CONFLICT(scope) DO UPDATE SET
      failures=CASE WHEN until<=? THEN 1 ELSE failures+1 END, until=CASE WHEN until<=? THEN excluded.until ELSE until END`,
      ).run(scope, now() + 300, now(), now());
  }
  function actor(key, dk) {
    const a = db
      .prepare(
        `SELECT s.digest session,s.employee,s.device,e.name,e.station,e.role,r.name profession,r.owner,u.method FROM sessions s
      JOIN employees e ON s.employee=e.id JOIN users u ON u.employee=e.id JOIN roles r ON r.id=e.role
      WHERE s.digest=? AND e.active=1 AND s.seen>? AND s.created>?`,
      )
      .get(key, now() - 900, now() - 28800);
    if (!a || (a.device && device(dk)?.id !== a.device)) problem(401, 'Требуется вход.');
    const permit=system?.permit();
    if(system && !permit && !a.owner)system.access();
    a.rights = grants(db, a.role).filter(p=>(a.method==='password'||operational(p)) &&
      (!system || (permit ? permit.features.includes(p) : a.owner && ['backups','diagnostics'].includes(p))));
    return a;
  }
  function allowed(a, mod) {
    if (!a.rights.includes(mod)) problem(403, 'Недостаточно прав.');
  }
  const handler = async (req, res) => {
    const send = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    );
    try {
      if (peerAllowed && !peerAllowed(req.socket.remoteAddress)) problem(403, 'Подключение разрешено только из выбранной локальной подсети.');
      if (req.headers.host !== url.host) problem(403, 'Адрес сервера не совпадает.');
      const u = new URL(req.url, origin),
        route = u.pathname;
      const write = req.method === 'POST';
      if (!['GET', 'POST'].includes(req.method)) problem(405, 'Метод недоступен.');
      if (write && req.headers.origin !== origin) problem(403, 'Неверный источник запроса.');
      if (!route.startsWith('/api/v1/')) {
        if (write) problem(405, 'Метод недоступен.');
        if(system && route==='/') { res.writeHead(302,{Location:'/bureau/'}).end(); return; }
        if(system && route.startsWith('/bureau/')) {
          const asset=route.slice('/bureau/'.length)||'index.html';
          if(!system.assets.has(asset)) problem(404,'Файл Бюро не найден.');
          // Vue editors set inline layout styles and display local photo blobs.
          res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
          res.setHeader('Content-Type',mime[path.extname(asset)]||'application/octet-stream');
          fs.createReadStream(path.join(system.bureau,asset)).on('error',()=>res.destroy()).pipe(res);
          return;
        }
        const name = route === '/' || (system && route === '/business/') ? 'index.html' : route.slice(1);
        if (
          !/^(index\.html|sw\.js|manifest\.webmanifest|icon-(192|512)\.png|assets\/[\w.-]+)$/.test(
            name,
          )
        )
          problem(404, 'Файл не найден.');
        const file = path.join(dist, name);
        if (!fs.existsSync(file)) problem(404, 'Сначала соберите клиент.');
        res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
        fs.createReadStream(file)
          .on('error', () => res.destroy())
          .pipe(res);
        return;
      }
      const cookies = Object.fromEntries(
        (req.headers.cookie || '').split(/; */).map((v) => v.split('=')),
      );
      const raw = cookies[cookieName('device')],
        dk = /^[\da-f]{64}$/.test(raw || '') ? digest(raw) : '';
      const sk = digest(cookies[cookieName('session')] || ''),
        b = write ? await body(req, route==='/api/v1/recipes'?2097152:route==='/api/v1/warehouse'?1048576:16384) : {};
      const action = route.slice('/api/v1/'.length);
      const reported = req.headers['x-rv-client-version'];
      const clientVersion =
        typeof reported === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(reported)
          ? reported
          : null;
      if (action === 'status' && !write) {
        if (!dk) res.setHeader('Set-Cookie', cookie(cookieName('device'), token(), 31536000));
        return send({ configured: revision() > 0, version, trusted: !!device(dk) });
      }
      if(system && action==='professional' && !write){
        if(!system.access().features.includes('professional'))problem(403,'Профессиональный режим отсутствует в лицензии.');
        return send({ok:true});
      }
      if (action === 'setup' && write) {
        if (revision() || !setupToken || digest(String(b.token)) !== digest(setupToken))
          problem(403, 'Проверьте код первичной настройки.');
        bootstrap(db, b, await expensive(() => secret(credential(b.password, 'password'))));
        onSetup?.();
        return send({ ok: true }, 201);
      }
      if (action === 'login' && write) {
        const login = loginName(b.login),
          u = lookup(login);
        if (typeof b.secret !== 'string' || b.secret.length > 200)
          problem(400, 'Проверьте данные входа.');
        const address = sign(req.socket.remoteAddress || ''),
          account = sign(login);
        reserve([address], 40);
        reserve([account], 5);
        const trusted = device(dk);
        const valid =
          !!u &&
          u.active &&
          (u.method === 'password' || (trusted && trusted.station === u.station)) &&
          (await expensive(() => matches(b.secret, u.hash)));
        const fresh = lookup(login);
        if (
          !valid ||
          !fresh?.active ||
          fresh.hash !== u.hash ||
          fresh.role !== u.role ||
          fresh.station !== u.station ||
          (u.method === 'pin' && device(dk)?.station !== fresh.station)
        ) {
          log(
            db,
            'Вход',
            { employee: u?.employee, device: trusted?.id, station: trusted?.station },
            null,
            'отказ',
          );
          problem(401, 'Вход отклонён. Проверьте данные и разрешение устройства.');
        }
        const permit=system?.permit();
        if(system && !permit && !db.prepare('SELECT owner FROM roles WHERE id=?').get(fresh.role)?.owner)system.access();
        const session = token();
        transaction(db, () => {
          db.prepare('DELETE FROM attempts WHERE scope=?').run(account);
          db.prepare('UPDATE attempts SET failures=max(0,failures-1) WHERE scope=?').run(address);
          db.prepare('DELETE FROM sessions WHERE digest=?').run(sk);
          if (permit && db.prepare('SELECT count(*) n FROM sessions WHERE seen>? AND created>?').get(now()-900,now()-28800).n>=permit.seats) problem(409,'Достигнут предел рабочих мест лицензии.');
          db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(
            digest(session),
            u.employee,
            trusted?.id ?? null,
            now(),
            now(),
          );
          log(db, 'Вход', { employee: u.employee, device: trusted?.id, station: u.station });
        });
        res.setHeader('Set-Cookie', cookie(cookieName('session'), session, 28800));
        return send({ ok: true });
      }
      const a = actor(sk, dk);
      onClient?.(req.socket.remoteAddress);
      if (a.device)
        db.prepare(
          'UPDATE devices SET seen=?,version=coalesce(?,version) WHERE id=? AND seen<?',
        ).run(now(), clientVersion, a.device, now() - 10);
      if (action === 'me' && !write)
        return send({
          employee: a.employee,
          ...(system ? {license:{until:system.permit()?.expires_at??null,seats:system.permit()?.seats??0,admin:a.owner && url.hostname==='127.0.0.1'?system.admin:null}} : {}),
          name: a.name,
          profession: a.profession,
          owner: !!a.owner,
          station: a.station,
          device: a.device,
          rights: a.rights,
          modules,
          revision: revision(),
          timezone: db.prepare('SELECT timezone FROM venues').get().timezone,
          venue: db.prepare('SELECT name FROM venues').get().name,
        });
      if (action === 'touch' && write) {
        db.prepare('UPDATE sessions SET seen=? WHERE digest=?').run(now(), sk);
        return send({ ok: true });
      }
      if (action === 'logout' && write) {
        transaction(db, () => {
          db.prepare('DELETE FROM sessions WHERE digest=?').run(sk);
          log(db, 'Выход', a);
        });
        res.setHeader('Set-Cookie', cookie(cookieName('session'), '', 0));
        return send({ ok: true });
      }
      // Only non-secret reference labels required by the employee/device editor.
      if (action === 'choices' && !write) {
        if (!a.rights.some((p) => ['employees', 'devices'].includes(p)))
          problem(403, 'Недостаточно прав.');
        const type = u.searchParams.get('type');
        if (type === 'roles' && !a.rights.includes('employees')) problem(403, 'Недостаточно прав.');
        if (!['stations', 'roles'].includes(type)) problem(400, 'Неверный справочник.');
        const page = read(
          store,
          type,
          Math.max(0, Number.parseInt(u.searchParams.get('offset')) || 0),
        );
        return send({
          ...page,
          rows: page.rows.map(({ id, name, owner }) => ({ id, name, owner })),
        });
      }
      if (!Object.hasOwn(modules, action)) problem(404, 'Раздел отсутствует.');
      allowed(a, action);
      const trial = Object.hasOwn(trialModules, action);
      if(action==='floor' && !write && u.searchParams.get('view')==='menu')return send({menu:menuView(db)});
      if(action==='floor' && !write && u.searchParams.has('photo')){
        const photo=db.prepare('SELECT mime,image FROM menu_photos WHERE digest=?').get(u.searchParams.get('photo'));
        if(!photo)problem(404,'Фотография не найдена.');
        res.writeHead(200,{'Content-Type':photo.mime});res.end(Buffer.from(photo.image));return;
      }
      if (action==='recipes' && !write && u.searchParams.has('card'))return send(publishedCard(db,u.searchParams.get('card')));
      if (trial && !write) return send({...trialView(db, action, a), revision:revision()});
      if (action === 'warehouse' || action === 'kitchen') {
        if (!write) {
          const result = stockView(db, action, u.searchParams);
          return send(
            u.searchParams.get('view') === 'export' ? result : { ...result, revision: revision() },
          );
        }
        if (action === 'kitchen') problem(405, 'Кухня доступна только для просмотра.');
      }
      if (action === 'workplace') {
        if (write) problem(405, 'Доступно только чтение.');
        return send({
          profession: a.profession,
          station:
            db.prepare('SELECT name FROM stations WHERE id=?').get(a.station)?.name ||
            'Не назначено',
          device: device(dk)?.name || 'Браузер без привязки',
        });
      }
      if (!write)
        return send({
          ...read(store, action, Math.max(0, Number.parseInt(u.searchParams.get('offset')) || 0)),
          revision: revision(),
        });
      if (['audit', 'diagnostics'].includes(action)) problem(405, 'Доступно только чтение.');
      if (typeof b.operation !== 'string' || !/^[-\da-f]{36}$/.test(b.operation))
        problem(400, 'Требуется идентификатор операции.');
      const fingerprint = sign(action + JSON.stringify(b)),
        receipt = () => {
      if (db.prepare('SELECT 1 FROM receipts WHERE operation=? AND employee<>? LIMIT 1').get(b.operation, a.employee))
        problem(409, 'Номер операции уже использован другим сотрудником.');
          return db
            .prepare('SELECT * FROM receipts WHERE employee=? AND operation=?')
            .get(a.employee, b.operation);
        };
      function replay(r) {
        if (r.fingerprint !== fingerprint)
          problem(409, 'Идентификатор использован для других данных.');
        return JSON.parse(r.response);
      }
      const prior = receipt();
      if (prior) return send(replay(prior));
      for (const key of ['id', 'role', 'station']) {
        if (
          b[key] !== undefined &&
          b[key] !== null &&
          (typeof b[key] !== 'string' || b[key].length > (action === 'warehouse' ? 200 : 100))
        )
          problem(400, 'Неверный идентификатор.');
      }
      const hash =
        action === 'employees' && b.secret
          ? await expensive(() => secret(credential(b.secret, b.method)))
          : null;
      const fresh = actor(sk, dk);
      allowed(fresh, action);
      const reply = transaction(db, () => {
        const duplicate = receipt();
        if (duplicate) return replay(duplicate);
        if (db.prepare('SELECT held FROM recovery_gate').get().held && action !== 'backups')
          problem(423, 'После восстановления запись заблокирована до сверки операций и отключения прежнего узла.');
        if (!trial && b.revision !== revision()) problem(409, 'Данные изменились. Обновите форму.');
        let result;
        if (action === 'backups') {
          // Actual file copied outside a database write transaction below.
          return null;
        }
        result =
          trial ? postTrial(db, action, b, fresh) : action === 'warehouse'
            ? postWarehouse(db, b, fresh)
            : mutate(db, action, b, fresh, hash, dk, clientVersion);
        db.exec('UPDATE servers SET revision=revision+1');
        result.revision = revision();
        db.prepare('INSERT INTO receipts VALUES(?,?,?,?)').run(
          a.employee,
          b.operation,
          fingerprint,
          JSON.stringify(result),
        );
        return result;
      });
      if (reply) return send(reply);
      const key = snapshot(store, a, 'Ручное копирование', {
        employee: a.employee,
        operation: b.operation,
        fingerprint,
      });
      prune(store);
      return send({ id: key, revision: revision() });
    } catch (e) {
      const code = Number.isInteger(e.code) ? e.code : e.errstr?.includes('constraint') ? 409 : 500;
      if (code === 500) {
        try {
          log(db, 'Ошибка сервера', {}, null, 'ошибка');
        } catch {}
      }
      if (!res.headersSent)
        send(
          {
            error:
              code === 500
                ? 'Сервер не подтвердил операцию. Проверьте состояние диска и базы.'
                : e.errstr
                  ? 'Проверьте уникальность и связи записи.'
                  : e.message,
          },
          code,
        );
    }
  };
  const pending=new Set();
  function track(req,res){
    const task=handler(req,res);
    pending.add(task);
    task.finally(()=>pending.delete(task));
  }
  const server = tls ? https.createServer(tls, track) : http.createServer(track);
  server.quiesce=()=>Promise.allSettled([...pending]);
  server.drain=async()=>{
    // Browsers may hold speculative TCP connections that have never sent a request.
    const closed=new Promise(resolve=>server.close(resolve));
    const deadline=setTimeout(()=>server.closeAllConnections(),2500);
    try{await closed;await Promise.allSettled([...pending])}finally{clearTimeout(deadline)}
  };
  server.requestTimeout = 15000;
  server.headersTimeout = 12000;
  return server;
}
