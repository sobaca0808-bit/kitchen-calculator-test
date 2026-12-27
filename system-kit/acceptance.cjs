'use strict';
// Exercise the extracted distribution, isolated staff sessions and the real UI.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto'),{execFileSync}=require('node:child_process');
(async()=>{
  const kit=path.resolve(process.argv[2]),work=fs.mkdtempSync(path.join(os.tmpdir(),'sm-acceptance-'));
  const root=path.join(work,'System-1'); // The installer creates its protected data directory.
  const runtime=process.platform==='win32'?path.join(kit,'node.exe'):process.execPath;
  const launch=(...args)=>execFileSync(runtime,[path.join(kit,'system-kit/launch.mjs'),...args],{env:{...process.env,SM_SYSTEM_ROOT:root},encoding:'utf8'}).trim();
  const url=launch('open'),origin=new URL(url).origin;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  const errors=[],external=[];
  const btn=(p,name)=>p.getByRole('button',{name,exact:true});
  async function page(width){
    const c=await browser.newContext({viewport:{width,height:900},hasTouch:width<500});
    await c.route('**/*',route=>{
      if(new URL(route.request().url()).origin!==origin){external.push(route.request().url());return route.abort()}
      return route.continue();
    });
    const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(14000);return p;
  }
  async function rpc(p,route,body){
    const r=await p.request[body?'post':'get'](origin+'/api/v1/'+route,{data:body,headers:{Origin:origin}});
    const data=await r.json();assert.ok(r.ok(),route+' '+JSON.stringify(data));return data;
  }
  const password=randomUUID();
  async function login(p,login){
    await p.getByLabel('Логин').fill(login);await p.getByLabel('Пароль',{exact:true}).fill(password);
    await btn(p,'Войти').click();await p.getByRole('heading',{name:'Рабочее пространство'}).waitFor();
  }
  try{
    const p=await page(1440);
    const meta=await (await p.request.get(url+'pwa-version.json')).json();
    assert.equal(meta.target,'system');assert.equal(meta.manifest_id,'/bureau/');
    await p.addInitScript(key=>localStorage.setItem(key,'seen'),meta.presentation_key);
    await p.goto(origin);
    await btn(p,'Для дома').click();await p.waitForFunction(()=>window.KitchenUnifiedUI.mode()==='home');
    await btn(p,'Профессионал').click();await p.waitForFunction(()=>window.KitchenUnifiedUI.mode()==='chef');
    await btn(p,'Для бизнеса').click();await p.waitForURL('**/business/');
    const code=fs.readFileSync(path.join(root,'Data','setup-code.txt'),'utf8').trim();
    for(const [label,value] of [['Код из файла на сервере',code],['Организация','Учебная'],['Название заведения','Столовая'],['Имя владельца','Владелец'],['Логин','owner'],['Пароль владельца',password]])await p.getByLabel(label,{exact:true}).fill(value);
    await btn(p,'Создать заведение').click();await login(p,'owner');
    const me=await rpc(p,'me');
    assert.equal(me.license.seats,50);
    const roles=(await rpc(p,'roles')).rows,station=(await rpc(p,'stations')).rows[0].id;
    const people={};
    for(const [loginName,role] of [['waiter','Официант'],['cook','Повар'],['barista','Бармен'],['cashier','Кассир']]){
      await rpc(p,'employees',{operation:randomUUID(),revision:(await rpc(p,'me')).revision,method:'password',active:true,name:role,login:loginName,role:roles.find(r=>r.name===role).id,station,secret:password});
      const client=await page(loginName==='cashier'?1440:390);await client.goto(origin+'/business/');await login(client,loginName);people[loginName]=client;
    }
    await btn(p,'Склад').click();await btn(p,'Добавить продукт').click();
    await p.getByLabel('Название продукта').fill('Молоко');await p.getByLabel('Единица учёта').selectOption('ml');
    await btn(p,'Сохранить').click();await btn(p,'Приход').click();
    await p.getByLabel('Фактическое количество').fill('1000');await p.getByLabel('Стоимость всей партии, ₽').fill('1000');
    await btn(p,'Сохранить').click();await btn(p,'На кухню').click();await p.getByLabel('Фактическое количество').fill('1000');await btn(p,'Сохранить').click();
    await btn(p,'Приход').waitFor();
    await btn(p,'← Рабочее пространство').click();await btn(p,'Калькулятор и технологические карты').click();
    const [milk]=(await rpc(p,'recipes')).catalog;
    // A pre-existing cookbook, with its own keys and pricing, is left byte-for-byte unchanged.
    const book={version:1,products:[milk],recipes:[{id:'milk-cup',type:'dish',name:'Напиток',portions:1,sellingPrice:220,technology:'Охладить',ingredients:[{id:'r',refId:milk.id,quantity:100,unit:'ml'}]}]};
    const editor=await p.context().newPage();
    await editor.goto(url+'?mode=chef&section=dish');
    await editor.waitForFunction(()=>!!window.KitchenPhotos);
    const old=await editor.evaluate(async data=>{
      const canvas=document.createElement('canvas');canvas.width=32;canvas.height=24;
      const image={dataUrl:canvas.toDataURL('image/png'),width:32,height:24,mime:'image/png'};
      data.recipes[0].photos=[image,image];
      const imported=await KitchenPhotos.prepareImport(data);
      const saved=KitchenStorage.save(imported.data);if(!saved.ok)throw Error(saved.error);
      return localStorage.getItem(KitchenStorage.KEY);
    },book);
    await editor.close();
    await p.reload();await btn(p,'Публикация техкарт').click();
    await p.getByLabel('Производственная зона').selectOption('Бар');
    assert.equal(await p.getByLabel('Утверждённая цена',{exact:false}).inputValue(),'220');
    await btn(p,'Опубликовать версию').click();await p.getByText('Напиток · версия 1',{exact:false}).waitFor();
    await btn(p,'Новая карта из продуктов склада').click();await p.getByLabel('Название блюда').fill('Суп');
    await p.getByLabel('Порции').fill('2');await btn(p,'Добавить ингредиент').click();await p.getByLabel('Количество на всю карту',{exact:false}).fill('300');
    await p.getByLabel('Технология').fill('Нагреть');await p.getByLabel('Утверждённая цена',{exact:false}).fill('430');
    await p.getByText(/По складским ценам на порцию: 150/).waitFor();
    await btn(p,'Опубликовать версию').click();await p.getByText('Суп · версия 1',{exact:false}).waitFor();
    const {waiter,cook,barista,cashier}=people;
    await btn(waiter,'Зал и меню').click();
    await btn(waiter,'Электронное меню').click();
    await waiter.waitForFunction(()=>[...document.querySelectorAll('img.dish-thumb[src]')].filter(i=>i.naturalWidth===32).length===2);
    await btn(waiter,'Закрыть меню').click();
    await waiter.getByLabel('Стол',{exact:true}).fill('Стол 1');await btn(waiter,'Открыть заказ').click();
    for(const name of ['Суп','Напиток']){
      const select=waiter.getByLabel(/^Блюдо/);
      const value=await select.locator('option').filter({hasText:name}).getAttribute('value');
      await select.selectOption(value);await btn(waiter,'Передать в производство').click();
      await waiter.locator('article').filter({hasText:name}).waitFor();
    }
    await btn(cook,'Кухня · заказы').click();await btn(barista,'Бар · заказы').click();
    for(const [staff,tech,other,route] of [[cook,'Нагреть','Напиток','bar'],[barista,'Охладить','Суп','production']]){
      await staff.getByText(tech,{exact:true}).waitFor();assert.equal(await staff.locator('article').filter({hasText:other}).count(),0);
      assert.equal((await staff.request.get(origin+'/api/v1/'+route)).status(),403);
      await btn(staff,'Учебная печать').click();await staff.getByText(/Печать: Подтверждено/).waitFor();
      await btn(staff,'Готово к выдаче').click();
      assert.ok(await staff.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    for(const meal of ['Суп','Напиток']){
      await waiter.locator('article').filter({hasText:meal}).getByRole('button',{name:'Выдано'}).click();
      await waiter.locator('article').filter({hasText:meal}).getByText(/Выдано/).waitFor();
    }
    await btn(cashier,'Учебная касса').click();
    cashier.once('dialog',d=>d.accept());await btn(cashier,'Провести тестовую оплату').click();
    await cashier.getByLabel('Наличными',{exact:false}).waitFor({state:'hidden'});
    const result=await rpc(p,'management');
    assert.deepEqual([result.sales,result.revenue,result.cost,result.gross],[1,65000,25000,40000]);
    const snapshot=await rpc(p,'backups',{operation:randomUUID(),revision:(await rpc(p,'me')).revision});
    assert.ok(fs.existsSync(path.join(root,'Backups',snapshot.id+'.sqlite')));
    assert.equal(await p.evaluate(k=>localStorage.getItem(k),meta.storage_names.book),old);
    let lan,cert,caFingerprint;
    if(process.env.SM_TEST_LAN==='1'){
      const state=JSON.parse(launch('lan-status'));
      const adapter=state.adapters.find(a=>a.candidate);
      assert.ok(adapter,'LAN test requires a private non-VPN IPv4 adapter');
      const {DatabaseSync}=require('node:sqlite');
      const db=new DatabaseSync(path.join(root,'Data','core.sqlite'));
      const shift=randomUUID();
      try{
        const e=db.prepare('SELECT id,station FROM employees WHERE station IS NOT NULL LIMIT 1').get();
        assert.ok(e);
        db.prepare('INSERT INTO shifts VALUES(?,?,?,?,NULL)').run(shift,e.id,e.station,Math.floor(Date.now()/1000));
        assert.throws(()=>launch('lan-auto',adapter.ip),/открытых смен/);
        assert.equal(JSON.parse(launch('lan-status')).active,false);
      }finally{
        db.prepare('DELETE FROM shifts WHERE id=?').run(shift);db.close();
      }
      const enabled=JSON.parse(launch('lan-auto',adapter.ip));
      assert.ok(enabled.active,JSON.stringify(enabled));assert.ok(enabled.ca.der);assert.equal(enabled.qr.length,29);
      lan=new URL(enabled.url).origin;caFingerprint=enabled.ca.fingerprint;
      cert=new (require('node:crypto').X509Certificate)(Buffer.from(enabled.ca.der,'base64')).toString();
      assert.equal(JSON.parse(launch('lan-diagnose')).httpsState,'Подтверждён сервер с доверенным сертификатом');
      console.log('PASS safe open-shift refusal, automatic certificate, QR and diagnostics');
    }else launch('stop');
    assert.equal(launch('open'),url);
    if(lan){
      // Client trust is scoped to this temporary certificate. No system trust changes.
      const https=require('node:https'),ca=cert;
      async function viaLan(route,body,cookie){
        return new Promise((ok,fail)=>{
          const req=https.request(lan+'/api/v1/'+route,{ca,method:body?'POST':'GET',headers:{
            Origin:lan,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})
          }},res=>{
            let data='';res.setEncoding('utf8');res.on('data',s=>data+=s);
            res.on('end',()=>ok({status:res.statusCode,data:JSON.parse(data),cookies:res.headers['set-cookie']||[]}));
          });
          req.on('error',fail);req.end(body?JSON.stringify(body):undefined);
        });
      }
      {
        const device=await viaLan('status');assert.equal(device.data.configured,true);
        const login=await viaLan('login',{login:'owner',secret:password},device.cookies[0].split(';')[0]);
        assert.equal(login.status,200);assert.match(login.cookies[0],/__Host-rv_session=.*Secure/);
        const result=await viaLan('management',null,login.cookies[0].split(';')[0]);assert.equal(result.data.gross,40000);
        const second=await viaLan('status');const staff=await viaLan('login',{login:'waiter',secret:password},second.cookies[0].split(';')[0]);assert.equal(staff.status,200);
        const parallel=await Promise.all([viaLan('me',null,staff.cookies[0].split(';')[0]),viaLan('management',null,login.cookies[0].split(';')[0])]);
        assert.equal(parallel[0].status,200);assert.equal(parallel[1].data.gross,40000);
        assert.ok(JSON.parse(launch('lan-status')).clients.length>=1);
        launch('stop');assert.equal(launch('open'),url);
        const restarted=JSON.parse(launch('lan-status'));assert.ok(restarted.active);assert.equal(restarted.ca.fingerprint,caFingerprint);assert.equal(new URL(restarted.url).origin,lan);
        const preserved=await viaLan('management',null,login.cookies[0].split(';')[0]);assert.equal(preserved.data.gross,40000);
        assert.equal(JSON.parse(launch('lan-off')).active,false);
        assert.equal(JSON.parse(launch('lan-status')).enabled,false);
        console.log('PASS trusted HTTPS login and persisted sale over the non-loopback LAN adapter');
      }
    }
    assert.equal((await rpc(p,'management')).gross,40000);
    assert.equal((await rpc(p,'kitchen')).rows[0].quantity,750000);
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    console.log('PASS unified kit / 3 modes / 5 staff / offline LAN services / 2 stations / 650 RUB revenue, 250 cost, 400 gross / backup / restart / isolated cookbook');
  }catch(e){for(const c of browser.contexts()){for(const pp of c.pages())console.error(pp.url(),(await pp.locator('body').innerText()).slice(-1800))}throw e}
  finally{await browser.close();launch('stop');fs.rmSync(work,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
