/* One mounted calculator, expanded by role. Navigation never creates data copies. */
(function(){
  'use strict';
  const root=document.documentElement;if(!root.hasAttribute('data-sintez-unified'))return;
  const nav=globalThis.KitchenNavigation,P=KitchenWorkspacePolicy,$=s=>document.querySelector(s);
  let mode=P.initial(location.href),active='dashboard',pwaError='',settingsReturn='home',returnScroll=0;
  const titles={dashboard:'Главная',calculator:'Калькулятор',recipes:'Мои рецепты',products:'Продукты',prep:'Полуфабрикаты',cards:'Технологические карты',processing:'Выходы и потери',scaling:'Пересчёт порций',analysis:'Себестоимость',packaging:'Упаковка и фасовка',expenses:'Расходы заведения',financials:'Финансовые показатели',favorites:'Избранное'};
  const paths={dashboard:'M3 11 12 3l9 8M5 10v11h14V10M9 21v-8h6v8',calculator:'M5 2h14v20H5zM8 6h8M8 11h2m4 0h2M8 15h2m4 0h2M8 19h2m4 0h2',recipes:'M3 3c4-1 6 0 9 2 3-2 5-3 9-2v17c-4-1-6 0-9 2-3-2-5-3-9-2zM12 5v17',products:'M4 9c-1-5 6-6 8-3 4-4 9-1 8 4l-4 10H8zM12 5V2',prep:'m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',favorites:'m12 2 3 6 7 1-5 5 1 8-6-4-6 4 1-8-5-5 7-1z',analysis:'M3 22V12h4v10m3 0V7h4v15m3 0V2h4v20',expenses:'M3 4h18v16H3zM3 8h18M7 13h4m-4 3h7',cards:'M5 2h14v20H5zM8 7h8M8 12h8m-8 5h5'};
  const icon=id=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="${paths[id]||paths.cards}"/></svg>`;
  const sidebar=$('#unified-sidebar'),menu=$('#unified-menu'),frame=$('#unified-layout'),content=$('#unified-content');
  // Move the actual nodes with their existing event handlers. No iframe/clone.
  for(const selector of ['#message','#import-panel','#import-backups','#damaged-source','#storage-help','#storage-diagnostics','.workspace'])content.append($(selector));
  const shell=globalThis.KitchenVueShell;
  let alertAction=()=>{};
  const coreIds={dish:'recipes',prep:'prep',products:'products',packaging:'packaging',expenses:'expenses'};
  const coreSections=Object.fromEntries(Object.entries(coreIds).map(([section,id])=>[id,section]));
  if(shell)shell.mount({
    home,selectMode:select,settings,leaveSettings,
    diagnostics:()=>{settings();$('#storage-diagnostics-open').click();},
    showAlert:()=>alertAction(),
    show(id){
      const section=coreSections[id];
      if(!section)return show(id);
      if(nav.open(section)){active=id;nav.favorites(false);paint();}
    }
  },mode);
  const coreTabs=$('.tabs');
  if(!shell){
    menu.append(coreTabs);coreTabs.classList.add('unified-core-tabs');
    const originalButtons=new Map([...coreTabs.querySelectorAll('[data-tab]')].map(b=>[b.dataset.tab,b]));
    for(const [section,button]of originalButtons){const id=coreIds[section],counter=button.querySelector('span');button.replaceChildren();button.insertAdjacentHTML('afterbegin',icon(id)+`<span class="unified-menu-label">${titles[id]}</span>`);if(counter)button.append(counter);button.dataset.unifiedTool=id;button.dataset.sintezRoute=id;}
    for(const id of Object.keys(titles))if(!Object.values(coreIds).includes(id)){const button=document.createElement('button');button.type='button';button.dataset.unifiedTool=id;button.dataset.sintezRoute=id;button.innerHTML=icon(id)+`<span class="unified-menu-label">${titles[id]}</span>`;coreTabs.append(button);}
  }
  const backup=$('#settings-backup .sintez-setting-actions');
  backup.replaceChildren($('#export'),$('#import'),$('#import-file'));
  const settingsBackup=$('#settings-backup');
  for(const id of ['import-panel','import-backups','damaged-source','storage-help','storage-diagnostics'])
    settingsBackup.append($('#'+id));
  $('#sintez-status').after($('#message'));
  const appearance=$('#sintez-settings fieldset.sintez-setting');
  const legend=document.createElement('legend');legend.textContent='Оформление приложения';appearance.replaceChildren(legend,$('#appearance-control'));


  function notice(text){if(shell)shell.notice(text);else $('#sintez-status').textContent=text;}
  function route(section=nav.current().section){const u=new URL(location.href);u.searchParams.set('mode',mode);u.searchParams.set('section',section);u.searchParams.set('tool',active);u.hash='';history.replaceState(history.state,'',u);}
  let menuMode;
  function paint(){
    root.dataset.sintezScreen='workspace';root.dataset.sintezWorkspaceMode=mode;root.dataset.unifiedTool=active;
    if(shell)shell.screen('workspace',mode,active);
    else {
    $('#sintez-home').hidden=false;$('#sintez-mode-panel').hidden=true;$('#sintez-settings').hidden=true;
    $('#sintez-home').querySelectorAll('[data-sintez-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.sintezMode===mode)));
    if(menuMode!==mode){
      for(const id of P.menus[mode])coreTabs.append(coreTabs.querySelector('[data-unified-tool='+id+']'));
      menuMode=mode;
    }
    for(const b of coreTabs.querySelectorAll('[data-unified-tool]')){b.querySelector('.unified-menu-label').textContent=mode==='home'&&b.dataset.unifiedTool==='calculator'?'Новый рецепт':titles[b.dataset.unifiedTool];b.hidden=!P.menus[mode].includes(b.dataset.unifiedTool);b.setAttribute('aria-current',b.dataset.unifiedTool===active?'page':'false');}
    }
    sidebar.classList.remove('is-open');$('#unified-menu-toggle').setAttribute('aria-expanded','false');
    route();
  }
  function show(id,{create=false,focus=true}={}){
    if(!P.menus[mode].includes(id))return false;
    if(id==='dashboard')return home();
    const section={dashboard:'dish',calculator:'dish',recipes:'dish',products:'products',prep:'prep',cards:'dish',processing:'prep',scaling:'dish',analysis:'dish',packaging:'packaging',expenses:'expenses',financials:'dish',favorites:'dish'}[id];
    if(nav.current().dirty&&['dish','prep'].includes(nav.current().section)&&(create||id==='calculator'||section!==nav.current().section)&&!confirm('Есть несохранённые изменения. Продолжить переход?'))return false;
    if(!nav.open(section,create||id==='calculator'))return false;
    nav.favorites(id==='favorites');active=id;paint();notice('');
    if(id==='scaling'&&$('#view-portions'))$('.unified-card-options').open=true;
    if(focus){const target=id==='calculator'?$('#item-name'):['scaling'].includes(id)?$('#view-portions'):$('#section-title');target?.focus({preventScroll:true});}
    if(['scaling','analysis','financials'].includes(id))requestAnimationFrame(()=>{const el=id==='scaling'?$('#view-portions'):id==='financials'?$('.profitability-card'):$('.food-ingredients');if(el)el.scrollIntoView({block:'center'});else notice('Сначала откройте сохранённый рецепт в «Мои рецепты».');});
    return true;
  }
  let modeRequest=0;
  async function select(next){
    const request=++modeRequest;
    if(next==='chef' && document.documentElement.dataset.system){
      try{
        const response=await fetch('/api/v1/professional',{cache:'no-store',signal:AbortSignal.timeout(6000)});
        if(!response.ok)throw Error('Проверьте лицензию в Диспетчере.');
      }catch(error){notice('Профессиональное рабочее место недоступно. '+error.message);return false;}
      if(request!==modeRequest)return false;
    }
    if(next==='business' && document.documentElement.dataset.system){
      if(nav.start(mode))location.assign('/business/');
      return;
    }
    if(!P.valid(next)||!nav.start(next))return false;
    mode=next;active='recipes';paint();notice('');window.scrollTo(0,0);
    $('#section-title').tabIndex=-1;$('#section-title').focus({preventScroll:true});return true;
  }
  function home(){
    if(!nav.start(mode))return false;
    shell?.screen('home',mode,active);
    root.dataset.sintezScreen='home';$('#sintez-home').hidden=false;$('#sintez-settings').hidden=true;
    $('#sintez-home').querySelectorAll('[data-sintez-mode]').forEach(button=>button.setAttribute('aria-pressed','false'));
    const url=new URL(location.href);for(const key of ['mode','section','tool','screen'])url.searchParams.delete(key);
    history.replaceState(history.state,'',url);
    window.scrollTo(0,0);$('.sintez-intro h1').focus({preventScroll:true});notice('');return true;
  }
  function settings(){
    if(root.dataset.sintezScreen==='settings')return;
    if(!nav.park())return;
    settingsReturn=root.dataset.sintezScreen;returnScroll=window.scrollY;shell?.screen('settings',mode,active);
    $('#sintez-home').hidden=true;$('#sintez-settings').hidden=false;root.dataset.sintezScreen='settings';
    $('#sintez-settings-title').focus({preventScroll:true});window.scrollTo(0,0);
  }
  function leaveSettings(){
    if(!nav.park())return;
    if(!$('#import-panel').hidden){$('#import-cancel').click();if(!$('#import-panel').hidden)return;}
    if(settingsReturn==='workspace')paint();
    else home();
    window.scrollTo(0,returnScroll);$('.sintez-settings-access').focus({preventScroll:true});
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.dataset.sintezMode){select(b.dataset.sintezMode);return;}
    if(b.dataset.unifiedTool==='dashboard'){home();return;}
    if(b.dataset.unifiedTool){if(b.hasAttribute('data-tab')){if(nav.current().section!==b.dataset.tab)return;active=b.dataset.unifiedTool;nav.favorites(false);paint();}else show(b.dataset.unifiedTool);return;}
    if(b.dataset.sintezRoute==='settings'){settings();return;}
    if(b.hasAttribute('data-settings-back')){leaveSettings();return;}
    if(b.hasAttribute('data-sintez-home')){home();return;}
    if(b.hasAttribute('data-sintez-diagnostics')){settings();$('#storage-diagnostics-open').click();return;}
    if(['export','import'].includes(b.dataset.sintezAction)){settings();$('#'+b.dataset.sintezAction).click();return;}
    if(b.dataset.info){openInfo(b.dataset.info);return;}
    if(b.id==='unified-menu-toggle'){const open=sidebar.classList.toggle('is-open');b.setAttribute('aria-expanded',String(open));}
  });
  // Warn before leaving a recipe even when autosave can preserve its draft.
  document.addEventListener('click',e=>{
    if(!nav.current().dirty||!['dish','prep'].includes(nav.current().section))return;
    if(e.target.closest('#library-list [data-open],#create,#view-recipe,.unified-core-tabs [data-tab]')&&!confirm('Есть несохранённые изменения. Продолжить? Текущая рецептура будет сохранена отдельно как черновик.')){e.preventDefault();e.stopImmediatePropagation();}
  },true);
  $('#sintez-settings').querySelectorAll('[name=sintez-theme]').forEach(input=>input.addEventListener('change',()=>{if(input.checked){const r=KitchenAppearance.select(input.value);$('#sintez-theme-status').textContent=r.ok?'Оформление сохранено.':r.error;}}));
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.defaultPrevented&&root.dataset.sintezScreen==='settings'&&!document.querySelector('dialog[open]')&&$('#appearance-panel')?.hidden!==false&&$('#pwa-panel')?.hidden!==false)leaveSettings();});
  function critical(){
    const message=$('#message'),error=!message.hidden&&message.classList.contains('error');
    const text=error?message.textContent:pwaError;
    alertAction=error?()=>{settings();$('#storage-diagnostics-open').click();}:()=>{settings();if($('#pwa-panel')?.hidden)$('#pwa-toggle').click();};
    if(shell){shell.alert(text);return;}
    $('#sintez-alert').hidden=!text;$('#sintez-settings-error').hidden=!text;
    $('#sintez-alert-text').textContent=text;$('#sintez-alert-action').onclick=alertAction;
  }
  new MutationObserver(critical).observe($('#message'),{attributes:true,childList:true,subtree:true});critical();
  root.addEventListener('sintez-pwa-status',e=>{pwaError=e.detail.error||'';critical();});
  new MutationObserver(()=>{if(root.dataset.sintezScreen==='workspace'){route();for(const b of coreTabs.querySelectorAll('[data-unified-tool]'))b.setAttribute('aria-current',b.dataset.unifiedTool===active?'page':'false');}}).observe($('.workspace'),{attributes:true,attributeFilter:['data-section']});
  function updateBuild(){
    const b=globalThis.KitchenBuildInfo||{};
    $('#unified-build').textContent=b.source&&b.version&&b.builtAt
      ? 'Кухонное бюро · v'+b.version+' · '+b.source.slice(0,7)+' · '+new Date(b.builtAt).toISOString().replace('T',' ').slice(0,19)+' UTC'
      : 'Кухонное бюро · исходный код';
  }
  const info=$('#unified-info');let infoTrigger;
  function openInfo(kind){infoTrigger=document.activeElement;const h=$('#unified-info-title'),body=$('#unified-info-body');
    h.textContent={about:'О программе',help:'Помощь',feedback:'Обратная связь'}[kind];
    if(globalThis.KitchenVueServices){
      const svc=globalThis.KitchenVueServices;
      svc.info(body,{kind,mode,build:$('#unified-build').textContent,settings:()=>{info.close();settings();}});
      if(!info.open)info.showModal();
      return;
    }
    body.replaceChildren();
    const text=document.createElement('p');text.textContent=kind==='about'?'СИНТЕЗ МЕРЫ — кухонное бюро. Один справочник продуктов и рецептов для трёх режимов. Данные хранятся на вашем устройстве. '+$('#unified-build').textContent:kind==='help'?((mode!=='business'?'Добавьте продукты,':'Добавьте продукты с ценами,')+' затем создайте заготовку или рецепт. Сохраните карточку. Для переноса между устройствами используйте JSON в настройках. Режимы расширяют инструменты и используют одну базу.'):'Внешний сервис отправки пока не подключён. Опишите проблему и скопируйте текст обращения, чтобы передать его владельцу приложения. Данные базы автоматически не отправляются.';body.append(text);
    if(kind==='feedback'){const label=document.createElement('label');label.textContent='Ваше сообщение';const area=document.createElement('textarea');area.id='feedback-text';area.rows=5;area.maxLength=10000;label.append(area);body.append(label);const button=document.createElement('button');button.textContent='Скопировать обращение';button.onclick=async()=>{let timer;button.disabled=true;button.textContent='Копирование…';try{await Promise.race([navigator.clipboard.writeText(area.value+'\n'+$('#unified-build').textContent),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Clipboard unavailable')),1800);})]);button.textContent='Скопировано ✓';}catch(_){area.focus();area.select();button.textContent='Выделено — скопируйте текст';}finally{clearTimeout(timer);button.disabled=false;}};body.append(button);}
    else{const button=document.createElement('button');button.textContent='Резервная копия и настройки';button.onclick=()=>{info.close();settings();};body.append(button);}
    if(!info.open)info.showModal();}
  $('#unified-info-close').onclick=()=>info.close();info.addEventListener('close',()=>{globalThis.KitchenVueServices?.unmount($('#unified-info-body'));infoTrigger?.focus();});
  const u=new URL(location.href),section=u.searchParams.get('section'),requested=u.searchParams.get('tool');
  async function initialScreen(){
    const directTool=P.menus[mode].includes(requested),directSection=section&&P.allowed(section,mode);
    if(root.dataset.system && mode!=='home' && (directTool || directSection)){
      try{
        const response=await fetch(mode==='chef'?'/api/v1/professional':'/api/v1/me',{cache:'no-store',signal:AbortSignal.timeout(6000)});
        if(!response.ok || (mode==='business' && !(await response.json()).rights.includes('management')))throw Error();
      }catch{
        mode='home';nav.setMode(mode);home();
        notice('Для открытия инструмента проверьте лицензию и права сотрудника в РестоВекторе.');
        return;
      }
    }
    nav.setMode(mode);
    if(directTool)show(requested,{focus:false});
    else if(directSection){nav.open(section);active={dish:'recipes',products:'products',prep:'prep',packaging:'packaging',expenses:'expenses'}[section];paint();}
    else if(u.searchParams.has('mode'))await select(mode);
    else home();
  }
  initialScreen();
  globalThis.KitchenUnifiedUI=Object.freeze({mode:()=>mode,open:show,settings,select});
  function showDiagnosticsLink(){
    settings();
    if(root.dataset.sintezScreen!=='settings')return;
    if($('#storage-diagnostics').hidden)$('#storage-diagnostics-open').click();
    else $('#storage-diagnostics-title').focus({preventScroll:true});
  }
  updateBuild();
  if(u.hash==='#storage-diagnostics')showDiagnosticsLink();
  else if(section==='settings')settings();
  window.addEventListener('hashchange',()=>{
    if(location.hash==='#storage-diagnostics')showDiagnosticsLink();
  });
})();
