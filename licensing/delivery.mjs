import {need,DAY,uid,transaction} from './store.mjs';
export async function deliver(s,send){
  if(s.first("select value from meta where key='frozen'")?.value==='1')return false;
  const now=s.clock();
  // Lease one item. A crash makes the item eligible again after the lease.
  const row=s.first("update outbox set status='sending',attempts=attempts+1,next=? where id=(select id from outbox where status in ('pending','sending') and next<=? order by next limit 1) returning *",now+60000,now);
  if(!row)return false;
  try{
    const ticket=s.first('select kind,message from tickets where id=?',row.reference);need(ticket);
    await send('Обращение '+row.reference+'\n'+ticket.kind+'\n'+ticket.message);
    s.run("update outbox set status='delivered' where id=?",row.id);
  }catch{
    s.run('update outbox set status=?,next=? where id=?',row.attempts>=8?'failed':'pending',now+Math.min(86400000,60000*2**row.attempts),row.id);
  }
  return true;
}
export function reminders(s){
  if(s.first("select value from meta where key='frozen'")?.value==='1')return;
  const now=s.clock(),days=JSON.parse(s.first("select value from policy where name='reminders'")?.value||'[7,3,1]');
  for(const d of days){
    const rows=s.all("select l.owner,l.product,l.end from licenses l left join preferences p on p.owner=l.owner and p.product=l.product where l.status='active' and coalesce(p.reminders,0)=1 and l.end>? and l.end<=?",now+(d-1)*DAY,now+d*DAY);
    const msg=s.first('select text from templates where id=?','expiry')?.text||'Срок лицензии заканчивается. Осталось дней: {days}.';
    for(const l of rows)s.run('insert or ignore into notices values(?,?,?,?,?,?)',uid(),l.owner,l.product,'expiry/'+l.end+'/'+d,msg.replaceAll('{days}',String(d)),now);
  }
}
export function attachBot(s){
  const alertTimer=setInterval(()=>{try{transaction(s.db,()=>reminders(s))}catch{}},60000);alertTimer.unref();
  const token=process.env.SM_BOT_TOKEN,chat=process.env.SM_BOT_CHAT;
  if(!token||!chat)return ()=>clearInterval(alertTimer);
  const timer=setInterval(()=>deliver(s,async text=>{
    const r=await fetch('https://api.telegram.org/bot'+token+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:chat,text}),redirect:'error',signal:AbortSignal.timeout(6000)});
    need(r.ok&&(await r.json()).ok);
  }).catch(()=>{}),15000);timer.unref();return ()=>{clearInterval(timer);clearInterval(alertTimer)};
}
