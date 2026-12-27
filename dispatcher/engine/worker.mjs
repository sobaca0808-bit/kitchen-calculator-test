import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { pathToFileURL } from 'node:url';
import { path, atomic, randomUUID, profile } from './files.mjs';
import { ctrl } from './process.mjs';
const root = process.argv[2],
  key = randomUUID() + randomUUID();
let gated = process.argv[3] === 'closed';
let stopping = false;
// Block application traffic until the manager verifies the migrated installation.
for (const type of [http.Server, https.Server]) {
  const emit = type.prototype.emit;
  type.prototype.emit = function (name, ...args) {
    if (
      gated &&
      name === 'request' &&
      !(args[0].method === 'GET' && args[0].url === profile.health)
    ) {
      args[1].writeHead(503, { 'Cache-Control': 'no-store' }).end();
      return true;
    }
    return emit.call(this, name, ...args);
  };
}
let integrated = null;
const control = net.createServer({allowHalfOpen:true},(socket) => {
  socket.setTimeout(18000, () => socket.destroy());
  let input = '';
  socket.on('error', () => {});
  socket.on('data', (b) => {
    input += b;
    if (input.length > 300) socket.destroy();
  });
  socket.on('end', async () => {
    try {
      const q = JSON.parse(input);
      if (q.key !== key) return socket.end();
      if(q.verb==='lan-info'){
        return socket.end(integrated ? JSON.stringify(integrated.info()) : '');
      }
      if(q.verb==='lan-stop'){
        if(!integrated || stopping)return socket.end(JSON.stringify({ok:false,error:'Сетевой режим недоступен.'}));
        gated=true;
        try{
          await integrated.prepareStop();
          stopping=true;
          socket.end(JSON.stringify({ok:true}));
          control.unref();
          process.emit('SIGTERM');
        }catch(e){gated=false;socket.end(JSON.stringify({ok:false,error:e.message}));}
        return;
      }
      if (!['ping','open','stop'].includes(q.verb))return socket.end();
      if (q.verb === 'open') gated = false;
      socket.end('ok');
      if (q.verb === 'stop' && !stopping) {
        stopping = true;
        // Keep answering the manager until requests drain and SQLite releases its lease.
        control.unref();
        process.emit('SIGTERM');
      }
    } catch {
      socket.end();
    }
  });
});
process.argv = [process.execPath, path.join(process.env.SM_PROGRAM, profile.entry), 'serve'];
const entry=await import(pathToFileURL(path.join(process.env.SM_PROGRAM, profile.entry)).href);
integrated=entry.systemControl||null;
if (!process.exitCode)
  control.listen(0, '127.0.0.1', () => atomic(ctrl(root), { port: control.address().port, key }));
// The integrated host uses the restaurant scheduler in start.mjs.
if (!process.exitCode && !process.env.SM_SYSTEM_ROOT) {
  const { run } = await import('./manager.mjs');
  setInterval(() => run(root, 'scheduled').catch(() => {}), 60000).unref();
}
