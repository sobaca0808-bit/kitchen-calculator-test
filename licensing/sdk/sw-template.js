const revision=__REVISION__,files=__FILES__;
const prefix='sm-bureau-license/'+self.registration.scope+'/',cacheName=prefix+revision;
const urls=new Set(files.map(x=>new URL(x,self.registration.scope).href));
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  for(let i=0;i<files.length;i+=12)await cache.addAll(files.slice(i,i+12).map(x=>new Request(new URL(x,self.registration.scope),{cache:'reload'})));
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==cacheName)await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const u=new URL(event.request.url);if(event.request.method!=='GET'||u.origin!==self.location.origin)return;
  u.search='';if(u.href===self.registration.scope)u.pathname+='index.html';
  if(urls.has(u.href))event.respondWith(caches.open(cacheName).then(async cache=>(await cache.match(u.href))||fetch(event.request)));
});
