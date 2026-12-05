// Mixed HTTP workload with separate authenticated identities and per-order versions.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { instance } from './harness.mjs';
import { id, secret, token } from '../server/db.mjs';
import { makeDemo } from '../server/trial-demo.mjs';
const a=await instance(), timings=[];
try {
  const access=await makeDemo(a.store);
  const creds=fs.readFileSync(access,'utf8').trim().split(/\r?\n/).map(s=>s.split(' · ')[1].split(' '));
  const {db}=a.store;
  assert.equal(db.prepare('SELECT sum(seats) n FROM dining_tables').get().n,350);
  assert.equal(creds.length,35);
  // Add 15 named readers for this load test only.
  for(let i=0;i<15;i++){
    const pwd=token(), emp=id(), login='bench'+i;
    db.prepare("INSERT INTO employees SELECT ?,?,id,NULL,1 FROM roles WHERE name='Кладовщик'").run(emp,login);
    db.prepare("INSERT INTO users VALUES(?,?,?,'password',?)").run(id(),emp,login,await secret(pwd));
    creds.push([login,pwd]);
  }
  const clients=[];
  for(const [login,pwd] of creds){
    const c=a.client();await c('status');assert.equal((await c('login',{login,secret:pwd})).code,200);
    clients.push({c,me:await c('me')});
  }
  const call=async(c,route,body)=>{
    const start=performance.now();
    const r=await c(route,body&&{operation:id(),...body});
    timings.push(performance.now()-start);assert.equal(r.code,200,route+' '+r.error);return r;
  };
  const waiters=clients.filter(x=>x.me.profession==='Официант'), cooks=clients.filter(x=>x.me.profession==='Повар'),
    tills=clients.filter(x=>x.me.profession==='Кассир'), sample=clients[0].c;
  assert.equal(waiters.length,17);
  const recipe=(await sample('floor')).menu.find(x=>x.recipe==='water-glass');
  const orders=[];
  const trade=async(w,i)=>{
    const sale=(await call(w.c,'floor',{command:'open',table:'Стол '+(i+1)})).id;
    const k=cooks[i%cooks.length].c, cash=tills[i%tills.length].c;
    await call(w.c,'floor',{command:'add',sale,expected:1,recipeVersion:recipe.id,servings:1});
    const item=(await call(k,'production')).items.find(r=>r.sale===sale).id;
    await call(k,'production',{command:'test-print',sale,item,expected:2,outcome:i%2?'offline':'success'});
    await call(k,'production',{command:'ready',sale,item,expected:3});
    await call(w.c,'floor',{command:'serve',sale,item,expected:4});
    await call(cash,'register',{command:'test-pay',sale,expected:5,cash:0,card:2500});
    orders.push(sale);
  };
  const start=performance.now(), baseline=process.resourceUsage();
  await Promise.all(clients.map(async(x,i)=>{
    if(x.me.profession==='Официант')return trade(x,i);
    const page=['warehouse','management','production','register','recipes','workplace'].find(p=>x.me.rights.includes(p));
    for(let n=0;n<6;n++)await call(x.c,page);
  }));
  const ms=performance.now()-start;
  assert.equal(orders.length,17);
  const result=await sample('management');
  assert.equal(result.sales,17);assert.equal(result.revenue,42500);assert.equal(result.cost,3400);
  assert.equal(db.prepare("SELECT quantity FROM stock_balances WHERE place='kitchen' AND product='water'").get().quantity,6600000);
  assert.equal(db.prepare("SELECT count(*) n FROM print_jobs WHERE state='done'").get().n,17);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  timings.sort((x,y)=>x-y);
  const usage=process.resourceUsage();
  console.log(JSON.stringify({os:process.platform,node:process.version,seats:350,staff:35,identities:clients.length,waiters:17,
    closedOrders:orders.length,requests:timings.length,failedRequests:0,ms,requestsPerSec:1000*timings.length/ms,
    p50:timings[Math.floor(timings.length/2)],p95:timings[Math.ceil(.95*timings.length)-1],max:timings.at(-1),
    peakMiB:usage.maxRSS/1024,cpuUserMs:(usage.userCPUTime-baseline.userCPUTime)/1000,
    revenueKopecks:result.revenue,costKopecks:result.cost},null,2));
}finally{await a.stop();fs.rmSync(a.dir,{recursive:true,force:true})}
