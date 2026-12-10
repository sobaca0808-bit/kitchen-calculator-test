import fs from 'node:fs';
import path from 'node:path';
import { openStore, modules, now, id, secret, token, log, bootstrap, transaction } from './db.mjs';
import { createService } from './http.mjs';
import { restore, snapshot, prune, recoverFile } from './copies.mjs';
process.umask(0o077);
async function main() {
  if(fs.existsSync(new URL('../../build.json',import.meta.url)) && !process.env.SM_SYSTEM_ROOT && (process.argv[2]||'serve')==='serve')
    throw Error('Для запуска комплекта откройте Диспетчер.');
  const command = process.argv[2] || 'serve',
    store = openStore(),
    { db } = store;
  try {
    if (command === 'serve') {
      const origin = process.env.RV_ORIGIN || 'http://127.0.0.1:8787',
        url = new URL(origin);
      if (origin !== url.origin)
        throw Error('RV_ORIGIN должен содержать только протокол, хост и порт.');
      const tls =
        url.protocol === 'https:'
          ? { cert: fs.readFileSync(process.env.RV_CERT), key: fs.readFileSync(process.env.RV_KEY) }
          : null;
      if (
        !tls &&
        process.env.RV_BIND &&
        !['127.0.0.1', 'localhost', '::1'].includes(process.env.RV_BIND)
      )
        throw Error('Прослушивание локальной сети требует HTTPS.');
      const setupToken = db.prepare('SELECT 1 FROM servers').get() ? null : token();
      const setupFile = path.join(store.dir, 'setup-code.txt');
      fs.rmSync(setupFile, { force: true });
      if (setupToken) fs.writeFileSync(setupFile, setupToken + '\n', { flag: 'wx', mode: 0o600 });
      const clearCode = () => fs.rmSync(setupFile, { force: true });
      const system=process.env.SM_SYSTEM_ROOT ? await (await import('../../system-kit/system.mjs')).openSystem({
        root:process.env.SM_SYSTEM_ROOT, bureau:process.env.SM_SYSTEM_BUREAU, features:[...Object.keys(modules),'professional']
      }) : null;
      const srv = createService(store, { origin, tls, setupToken, onSetup: clearCode,system });
      if(system)fs.writeFileSync(path.join(store.dir,'license-admin-url.txt'),system.admin,{mode:0o600});
      const timer = setInterval(() => {
        try {
          db.prepare('DELETE FROM sessions WHERE seen<? OR created<?').run(
            now() - 900,
            now() - 28800,
          );
          db.prepare(
            "DELETE FROM audit WHERE employee IS NULL AND event IN ('Запуск сервера','Остановка сервера','Ошибка сервера') AND at<?",
          ).run(now() - 90 * 86400);
          db.prepare('DELETE FROM attempts WHERE until<=?').run(now());
          if (
            db.prepare('SELECT 1 FROM servers').get() &&
            (db.prepare('SELECT max(at) AS t FROM backups').get().t || 0) < now() - 86400
          ) {
            snapshot(store, {}, 'Копия по расписанию');
            prune(store);
          }
        } catch {
          console.error('Не удалось выполнить обслуживание базы.');
        }
      }, 60000);
      let lan=null;
      const listen=(server,port,host)=>new Promise((resolve,reject)=>{
        server.once('error',reject);
        server.listen(port,host,()=>{server.off('error',reject);resolve()});
      });
      try {
        const lanFile=system && path.join(process.env.SM_SYSTEM_ROOT,'lan.json');
        if(lanFile && fs.existsSync(lanFile)){
          const cfg=JSON.parse(fs.readFileSync(lanFile));
          const {validateNet}=await import('../../dispatcher/engine/process.mjs');
          validateNet(cfg);
          lan=createService(store,{origin:cfg.origin,tls:{cert:fs.readFileSync(cfg.cert),key:fs.readFileSync(cfg.key)},system});
          await listen(lan,Number(new URL(cfg.origin).port),cfg.bind);
        }
        await listen(srv,Number(url.port)||(tls?443:80),process.env.RV_BIND || url.hostname.replace(/^\[|\]$/g,''));
      }catch(error){
        lan?.close();system?.close();clearInterval(timer);clearCode();throw error;
      }
      console.log('РестоВектор · '+origin);
      if(setupToken)console.log('Код для владельца находится в файле '+setupFile);
      log(db,'Запуск сервера');
      let stopping = false;
      const stop = () => {
        if (stopping) return;
        stopping = true;
        clearCode();
        clearInterval(timer);
        Promise.all([srv,lan].filter(Boolean).map(s=>s.drain())).then(() => {
          system?.close();
          log(db, 'Остановка сервера');
          store.close();
        });
      };
      process.on('SIGTERM', stop);
      process.on('SIGINT', stop);
      return;
    }
    if (command === 'trial-demo') {
      const {makeDemo}=await import('./trial-demo.mjs');
      console.log('Доступы для испытаний:',await makeDemo(store));
    } else if (command === 'backup') {
      console.log('Копия:', snapshot(store));
      prune(store);
    } else if (command === 'list')
      console.table(db.prepare('SELECT * FROM backups ORDER BY at DESC').all());
    else if (command === 'recover-file' && process.argv[5] === '--confirm')
      console.log(
        'Восстановлено. Предыдущая база:',
        recoverFile(store, process.argv[3], process.argv[4]),
      );
    else if (command === 'restore' && process.argv[4] === '--confirm')
      console.log('Восстановлено. Предыдущая база:', restore(store, process.argv[3]));
    else if (command === 'resume-after-reconciliation' && process.argv[3] === '--previous-writer-fenced' && process.argv[4] === '--operations-reconciled') {
      if (!process.stdout.isTTY) throw Error('Требуется локальная интерактивная консоль.');
      transaction(db, () => {
        if (!db.prepare('UPDATE recovery_gate SET held=0 WHERE held=1').run().changes)
          throw Error('Восстановление не ожидает подтверждения.');
        log(db, 'Локально подтверждена сверка и остановка прежнего узла');
        db.exec('UPDATE servers SET revision=revision+1');
      });
    } else if (command === 'recover-owner' && process.argv[3] === '--confirm') {
      if (!process.stdout.isTTY)
        throw Error('Восстановление доступа требует интерактивной локальной консоли.');
      const pass = token(),
        hash = await secret(pass);
      transaction(db, () => {
        if (
          !db
            .prepare(
              'UPDATE users SET hash=? WHERE employee IN (SELECT e.id FROM employees e JOIN roles r ON r.id=e.role WHERE r.owner=1)',
            )
            .run(hash).changes
        )
          throw Error('Владелец ещё не создан.');
        db.exec('DELETE FROM sessions; DELETE FROM attempts');
        log(db, 'Локальное восстановление доступа');
      });
      console.log('Новый пароль владельца (сохраните в менеджере паролей):', pass);
    } else if (command === 'demo') {
      const pass = token(),
        demoUsers = [];
      const { randomInt } = await import('node:crypto');
      for (const [name, login, role, station] of [
        ['Илья Демо', 'cook', 'Повар', 'Кухня'],
        ['Вера Демо', 'keeper', 'Кладовщик', 'Склад'],
        ['Елена Демо', 'helper', 'Кухонный работник', 'Кухня'],
        ['Лера Демо', 'bar', 'Бармен', 'Основной зал'],
        ['Лев Демо', 'hall', 'Официант', 'Основной зал'],
      ]) {
        const pin = String(randomInt(1000, 10000));
        demoUsers.push({ name, login, role, station, pin, hash: await secret(pin) });
      }
      bootstrap(
        db,
        { organization: 'Демо', venue: 'Кафе Липа', name: 'Анна Демонстрационная', login: 'owner' },
        await secret(pass),
      );
      transaction(db, () => {
        for (const person of demoUsers) {
          const employee = id(),
            role = db.prepare('SELECT id FROM roles WHERE name=?').get(person.role).id;
          db.prepare('INSERT INTO employees VALUES(?,?,?,?,1)').run(
            employee,
            person.name,
            role,
            db.prepare('SELECT id FROM stations WHERE name=?').get(person.station).id,
          );
          db.prepare("INSERT INTO users VALUES(?,?,?,'pin',?)").run(
            id(),
            employee,
            person.login,
            person.hash,
          );
        }
        log(db, 'Демонстрационные данные');
      });
      const file = path.join(store.dir, 'demo-access.txt');
      fs.writeFileSync(
        file,
        ['owner ' + pass, ...demoUsers.map((p) => p.login + ' ' + p.pin)].join('\n') + '\n',
        { flag: 'wx', mode: 0o600 },
      );
      console.log(
        'Учебные доступы созданы в ' + file + '. Перенесите их в менеджер паролей и удалите файл.',
      );
    } else
      throw Error(
        'Команды: serve, demo, backup, list, restore UUID --confirm, recover-owner --confirm',
      );
  } catch (e) {
    store.close();
    throw e;
  }
  store.close();
}
await main().catch((e) => {
  console.error('РестоВектор:', e.message);
  process.exitCode = 1;
});
