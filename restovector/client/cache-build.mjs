import fs from 'node:fs';
import { createHash } from 'node:crypto';
const files = fs
  .readdirSync('dist', { recursive: true })
  .map((p) => String(p).replaceAll('\\', '/'))
  .filter((p) => p !== 'sw.js' && fs.statSync('dist/' + p).isFile())
  .sort();
const hash = createHash('sha256');
for (const name of files) hash.update(name).update(fs.readFileSync('dist/' + name));
fs.writeFileSync(
  'dist/sw.js',
  `
const cacheName='restovector-shell-'+${JSON.stringify(hash.digest('hex').slice(0, 16))};
const files=${JSON.stringify(files.map((n) => '/' + n))};
self.addEventListener('install',e=>e.waitUntil(caches.open(cacheName).then(c=>c.addAll(files))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('restovector-shell-')&&k!==cacheName).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url);
  if(e.request.method!=='GET'||url.origin!==location.origin)return;
  const name=url.pathname==='/'?'/index.html':url.pathname;
  if(files.includes(name))e.respondWith(caches.open(cacheName).then(c=>c.match(name)).then(hit=>hit||fetch(e.request)));
});
`,
);
