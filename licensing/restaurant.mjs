import http from 'node:http';
import {createPublicKey} from 'node:crypto';
import {signedClaims,checkPermit} from './sdk/license.mjs';
import {digest,need,uid} from './store.mjs';

// The local restaurant system authenticates employees. Only the server holds the installation key.
export function restaurantAdapter({trust,device,privateKey,organization,branch,authenticate,emergencyMinutes=0,clock=Date.now}){
  const {x,y}=createPublicKey(privateKey).export({format:'jwk'});
  need(device.thumb===digest(JSON.stringify({kty:'EC',crv:'P-256',x,y})),403,'SERVER');
  need(Number.isInteger(emergencyMinutes)&&emergencyMinutes>=0&&emergencyMinutes<=240);
  let token=null,highwater=0;const sessions=new Map(),orders=new Map();
  async function update(next){
    const c=await checkPermit(next,trust,device,clock(),highwater);
    need(c.organization===organization&&c.branch===branch,403,'BRANCH');token=next;highwater=Math.max(highwater,clock());return c;
  }
  async function request(actor,{action,module,session,order}){
    const employee=await authenticate(actor);need(employee&&employee.branch===branch,403,'EMPLOYEE');need(token,403,'NO_LICENSE');
    const now=clock();for(const [id,s] of sessions)if(s.until<=now)sessions.delete(id);
    if(action==='finish'&&orders.get(order)?.owner===employee.id){
      const o=orders.get(order);need(now+60000>=highwater&&now<o.deadline&&employee.modules.includes(o.module),403,'EMERGENCY_LIMIT');orders.delete(order);return {finished:true};
    }
    const c=await checkPermit(token,trust,device,now,highwater);highwater=Math.max(now,highwater);
    if(action==='open'){
      need(c.features.includes(module)&&employee.modules.includes(module),403,'MODULE');
      need(sessions.size<c.seats,409,'SEATS');const id=uid();sessions.set(id,{employee:employee.id,module,until:Math.min(now+15*60000,c.offline_until)});return {session:id};
    }
    const seat=sessions.get(session);need(seat?.employee===employee.id,403,'SEAT');
    if(action==='close'){sessions.delete(session);return {ok:true}}
    need(c.features.includes(seat.module)&&employee.modules.includes(seat.module),403,'MODULE');
    if(action==='order'){const id=uid();orders.set(id,{owner:employee.id,module:seat.module,deadline:c.offline_until+emergencyMinutes*60000});return {order:id}}
    need(action==='heartbeat');seat.until=Math.min(now+15*60000,c.offline_until);return {ok:true};
  }
  return {update,request,revoke(){token=null;sessions.clear()}};
}
// Demonstration transport behind a trusted LAN TLS terminator. Tokens are local employee credentials.
export function restaurantHttp(adapter){return http.createServer({requestTimeout:5000},async(req,res)=>{
  try{need(req.method==='POST'&&req.url==='/lan/v1/session',404);
    const chunks=[];let n=0;for await(const b of req){n+=b.length;need(n<4096,413);chunks.push(b)}
    const result=await adapter.request((req.headers.authorization||'').replace(/^Bearer /,''),JSON.parse(Buffer.concat(chunks).toString()));res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(result));
  }catch(e){res.writeHead(e.status||403);res.end(JSON.stringify({error:e.code||'ACCESS'}))}
})}
