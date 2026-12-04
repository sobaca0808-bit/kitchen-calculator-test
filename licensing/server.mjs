import http from 'node:http';
import {readFileSync,existsSync,statSync,createReadStream} from 'node:fs';
import {dirname,join,resolve,extname,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {openStore,need,Failure,transaction,word,digest,uid} from './store.mjs';
import {upload,download} from './artifacts.mjs';
import {attachBot} from './delivery.mjs';
import {login,view,command,savePayment} from './admin.mjs';

export const root=dirname(fileURLToPath(import.meta.url));
export function address(value){const url=new URL(value);need(!url.username&&!url.password&&(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname)));return url.origin}
export function config(){
  const env=process.env.SM_ENV||'test',dir=resolve(process.env.SM_DATA||'data-'+env);
  const c=JSON.parse(readFileSync(join(dir,'config.json')));
  need(c.environment===env,409,'ENVIRONMENT');for(const k of ['adminOrigin','apiOrigin','appOrigin'])need(address(c[k])===c[k]);
  return {...c,dir};
}
const messages={MIGRATION:'Сервер переводится на другой узел. Повторите проверку позже.',INVALID:'Проверьте заполненные значения.',LOGIN:'Не удалось подтвердить вход.',CONFIRM:'Подтвердите действие паролем.',ROLE:'Недостаточно прав.',TEST_REQUIRED:'Сначала выполните пробную активацию тестовой лицензии.',DEVICE_LIMIT:'Достигнут лимит установок. Запросите перенос.',DEVICE:'Эта установка отключена. Обратитесь за переносом.',EXPIRED:'Срок лицензии истёк.',SUSPENDED:'Лицензия приостановлена.',REVOKED:'Лицензия отозвана.',CODE:'Код восстановления не подтверждён.',NOT_ISSUED:'Для этой учётной записи отсутствует лицензия продукта.',TRANSITION:'Переход из текущего состояния недоступен.',DUPLICATE:'Номер операции уже использован для других параметров.'};
async function body(req){
  need(req.headers['content-type']?.split(';')[0]==='application/json',415);let size=0;const chunks=[];
  for await(const chunk of req){size+=chunk.length;need(size<=65536,413);chunks.push(chunk)}
  const raw=Buffer.concat(chunks).toString();let value;try{value=JSON.parse(raw)}catch{throw new Failure(400,'INVALID')}
  need(value&&typeof value==='object'&&!Array.isArray(value));return {raw,value};
}
const mime={'.html':'text/html; charset=utf-8','.css':'text/css','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.webp':'image/webp','.jpg':'image/jpeg','.png':'image/png','.ico':'image/x-icon'};
function staticFile(res,file){need(existsSync(file)&&statSync(file).isFile(),404);res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'});createReadStream(file).on('error',()=>res.destroy()).pipe(res)}
export function listeners(s,c){
  const rates=new Map();
  function limit(key,max){
    const n=Date.now();if(rates.size>4096){for(const [k,v] of rates)if(v.until<=n)rates.delete(k);need(rates.size<=4096,429,'RATE')}
    let v=rates.get(key);if(!v||v.until<=n){v={n:0,until:n+60000};rates.set(key,v)}need(++v.n<=max,429,'RATE');
  }
  function handle(kind){return http.createServer({requestTimeout:12000,headersTimeout:10000},async(req,res)=>{
    const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))};
    try{
      const origin=c[kind+'Origin'],host=req.headers.host;
      need(host===new URL(origin).host || (kind==='api'&&host==='127.0.0.1:'+c.apiPort),403,'HOST');
      const u=new URL(req.url,origin),path=u.pathname,method=req.method;
      res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');res.setHeader('X-Frame-Options',kind==='app'?'SAMEORIGIN':'DENY');
      if(kind!=='app'&&(method==='POST'||path==='/v1/challenge'))need(s.first("select value from meta where key='frozen'")?.value!=='1',503,'MIGRATION');
      if(kind==='app'){
        need(method==='GET',405);const base=resolve(c.dir,'client'),rel=decodeURIComponent(path).replace(/^\/+/,''),file=resolve(base,rel||'index.html');
        need(file.startsWith(base+sep)&&!rel.split('/').some(k=>k.startsWith('.')),403);return staticFile(res,file);
      }
      if(kind==='admin'){
        res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
        if(method==='GET'&&['/','/admin.mjs','/admin.css','/logo.webp'].includes(path))return staticFile(res,join(root,'web',path==='/'?'index.html':path.slice(1)));
        if(method==='POST')need(req.headers.origin===origin,403,'ORIGIN');
        if(method==='POST'&&path==='/admin/v1/login'){
          limit('login:'+req.socket.remoteAddress,12);const result=login(s,(await body(req)).value);
          res.setHeader('Set-Cookie','sm_admin='+result.token+'; HttpOnly; SameSite=Strict; Path=/admin/v1; Max-Age=14400'+(origin.startsWith('https:')?'; Secure':''));return send(200,{csrf:result.csrf,role:result.role});
        }
        const cookie=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('sm_admin='))?.slice(9)||'';
        const user=s.first('select a.id,a.role,a.name,b.csrf from admins a join sessions b on b.admin=a.id where b.token=? and b.expires>?',digest(cookie),s.clock());
        need(user,401,'LOGIN');if(method==='POST')need(req.headers['x-csrf-token']===user.csrf,403,'CSRF');
        if(method==='GET'&&path==='/admin/v1/me')return send(200,user);
        if(method==='GET'&&path==='/admin/v1/build')return staticFile(res,join(root,'build-info.json'));
        if(method==='GET'&&path.startsWith('/admin/v1/view/'))return send(200,view(s,path.split('/').pop(),user,Object.fromEntries(u.searchParams)));
        if(method==='GET'&&path==='/admin/v1/quote'){need(user.role==='owner',403,'ROLE');return send(200,s.quote(word(u.searchParams.get('product'),80),u.searchParams.get('promo')))}
        if(method==='GET'&&path==='/admin/v1/kit'){
          need(user.role==='owner',403,'ROLE');const product=word(u.searchParams.get('product'),80);need(s.first('select id from products where id=?',product),404);
          return send(200,{schema:1,environment:s.environment,product,api:c.apiOrigin,keys:s.trust()});
        }
        if(method==='POST'&&path==='/admin/v1/artifact'){need(user.role==='owner',403,'ROLE');limit('upload:'+user.id,8);return send(201,await upload(s,req,word(u.searchParams.get('product'),80),user.id))}
        if(method==='POST'&&path==='/admin/v1/logout'){s.run('delete from sessions where token=?',digest(cookie));res.setHeader('Set-Cookie','sm_admin=; HttpOnly; SameSite=Strict; Path=/admin/v1; Max-Age=0');return send(200,{ok:true})}
        if(method==='POST'&&path==='/admin/v1/command')return send(200,command(s,user,(await body(req)).value));
      }else{
        const caller=req.headers.origin;if(caller){need(caller===c.appOrigin||c.allowedOrigins?.includes(caller),403,'ORIGIN');res.setHeader('Access-Control-Allow-Origin',caller);res.setHeader('Vary','Origin')}
        if(method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'GET, POST, OPTIONS'});return res.end()}
        limit('api:'+req.socket.remoteAddress,240);
        if(method==='GET'&&path==='/v1/health')return send(200,{status:'ok',api:1});
        if(method==='GET'&&path==='/v1/challenge')return send(200,s.challenge());
        if(method==='POST'&&['activate','refresh','detach','support','consent','inbox','preferences'].some(a=>path==='/v1/'+a))return send(200,s.client(path.split('/').pop(),(await body(req)).value));
        if(method==='POST'&&path==='/v1/download'){await download(s,req,res,(await body(req)).value);return}
        if(method==='GET'&&path==='/v1/catalog'){
          const product=word(u.searchParams.get('product')),channel=u.searchParams.get('channel')||'stable';need(['test','stable'].includes(channel));
          const info=s.first("select name,kind,details from products where id=? and status in ('local','published')",product);need(info,404);
          return send(200,{product,...info,plan:s.first('select policy,version from plans where product=? order by version desc limit 1',product),documents:s.all('select id,title,version,body from documents where product=? and effective<=?',product,s.clock()),release:s.first('select manifest from releases where product=? and channel=? order by at desc,rowid desc limit 1',product,channel)?.manifest||null});
        }
        if(method==='POST'&&path==='/v1/test/payment'){
          need(s.environment==='test'&&process.env.SM_TEST_PAYMENT_SECRET?.length>=32,404);
          const {raw,value}=await body(req),provided=Buffer.from(req.headers['x-sm-signature']||'','hex'),expected=createHmac('sha256',process.env.SM_TEST_PAYMENT_SECRET).update(raw).digest();
          need(provided.length===expected.length&&timingSafeEqual(provided,expected),401,'SIGNATURE');
          return send(200,transaction(s.db,()=>{const r=savePayment(s,value);s.audit('test-provider','payment.received',r.id);return r}));
        }
      }
      throw new Failure(404,'NOT_FOUND');
    }catch(error){
      const dbConstraint=String(error.code||'').startsWith('ERR_SQLITE')&&error.errcode%256===19;
      const status=error instanceof Failure?error.status:dbConstraint?409:500;
      const code=error instanceof Failure?error.code:dbConstraint?'CONFLICT':'INTERNAL';
      if(!res.headersSent)send(status,{error:code,message:messages[code]||(status===500?'Внутренняя ошибка сервиса.':'Запрос отклонён.')});else res.destroy();
    }
  })}
  return Object.fromEntries(['admin','api','app'].map(k=>[k,handle(k)]));
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const c=config();const s=openStore(c.dir,c.environment);const servers=listeners(s,c);
  for(const [kind,server] of Object.entries(servers))server.listen(c[kind+'Port'],'127.0.0.1');
  console.log('Локальные адреса:',c.adminOrigin,c.appOrigin);
  const closeBot=attachBot(s);const stop=()=>{closeBot();for(const srv of Object.values(servers))srv.close();};process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
