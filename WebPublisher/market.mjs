import {createCurrencyHints} from './currency.mjs';
import {downloadPhoto} from './photo.mjs';
import {enableSwipe} from './swipe.mjs';
import {migratePrices,recordPrice,priceExport,recoverPriceTexts} from './price-log.mjs';
import {cities,defaultCity,fillCities,linkGroups} from './directory.mjs';
import {recognize,releaseRecognizer} from './recognize.mjs';
import {saleMark,similar,bySeller,authorKnown,estimate} from './insights.mjs';
import {loadMode,blank,match,combine,fetchFeed,ageLimit,groupedCards,reparseCached,budget} from './catalog.mjs';
import {openStorage,accountStorage} from './storage.mjs';
import {beginProgress,clearProgress,loading} from "./progress.mjs";
import {parse,stats,types,adjusted,subtypes} from './pricing.mjs';
const $=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
const money=n=>n?new Intl.NumberFormat('ru-RU').format(n)+' ₫':'Цена не указана';
export function createMarket(client,busy,authLost=()=>false,refreshGroups=async()=>{}){
  const currencyHint=createCurrencyHints();
  let groups=[],rows=[],visible=[],limit=20,version=0,until=0;
  const seen=new Set(),saved=new Set(),picked=new Set(),media=new Map();
  const value=id=>$(id).value;
  let owner='',editing;
  const cats=[...Object.keys(types),'Прочее'];
  const deals=[...$('deal').options].map(o=>o.value);
  for(const name of cats)$('fix-cat').add(new Option(name,name));
  for(const name of deals)$('fix-deal').add(new Option(name,name));
  for(const name of [...Object.keys(subtypes),'Другое'])$('subtype').add(new Option(name,name));
  async function identify(item,account){
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(item.key));
    const id='tgma.fix.'+account+'.'+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
    let fix;
    try{fix=JSON.parse(localStorage.getItem(id))}catch{}
    const auto=adjusted({...item,id},cats.includes(fix?.cat)&&deals.includes(fix?.deal)?fix:{});
    // Merged posts can keep a stable key after the seller edits the price.
    // Bind a price override to the current text as well as the account.
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(item.line));
    auto.priceKey=id+'.price.'+Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
    let override;
    auto.priceAliases=[];
    try{
      override=JSON.parse(localStorage.getItem(auto.priceKey))?.value;
      const alternate=new Set();
      const refs=[...(item.aliases||[]).map(key=>({key,line:item.line})),...(item.legacyPriceRefs||[])];
      for(const {key,line} of refs){
        if(key===item.key&&line===item.line)continue;
        const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
        const d=line===item.line?digest:await crypto.subtle.digest('SHA-256',new TextEncoder().encode(line));
        const k='tgma.fix.'+account+'.'+Array.from(new Uint8Array(h),x=>x.toString(16).padStart(2,'0')).join('')+'.price.'+Array.from(new Uint8Array(d),x=>x.toString(16).padStart(2,'0')).join('');
        const v=JSON.parse(localStorage.getItem(k))?.value;
        if(v!==undefined){alternate.add(v);auto.priceAliases.push(k)}
      }
      if(override===undefined&&alternate.size===1)override=[...alternate][0];
    }catch{}
    return withPrice(auto,override);
  }
  function logFix(item,action,next=item,legacy=false){
    const entries=state.corrections??=[];
    if(legacy&&(state.noLegacy||entries.some(e=>e.id===item.id)))return;
    entries.unshift({id:item.id,at:legacy?null:Date.now(),title:item.title,action,
      automatic:item.autoCat+' · '+item.autoDeal,before:legacy?null:item.cat+' · '+item.deal,
      after:next.cat+' · '+next.deal});
    entries.length=Math.min(300,entries.length);
    if(!legacy)persist();
  }
  function showLog(){
    const list=$('changes-list'),entries=state.corrections||[];
    list.replaceChildren();
    for(const e of entries){
      const line=node('section');
      line.append(node('small',(e.at?new Date(e.at).toLocaleString('ru'):'Без даты')+' · '+e.action),
        node('strong',e.title),node('p',(e.before||e.automatic)+' → '+e.after));
      if(e.before&&e.before!==e.automatic)line.append(node('small','Автоматически · '+e.automatic));
      const item=rows.find(r=>r.id===e.id);
      if(item)line.append(button('Открыть объявление',()=>{ $('changes').close();detail(item) }));
      list.append(line);
    }
    if(!entries.length)list.append(node('p','Здесь появятся исправления категорий.'));
    $('changes-export').disabled=$('changes-clear').disabled=!entries.length;
  }
  $('changes-open').onclick=()=>{showLog();$('changes').showModal()};
  $('changes-clear').onclick=()=>{
    if(!confirm('Удалить историю действий? Исправления в карточках останутся.'))return;
    state.corrections=[];state.noLegacy=true;persist();showLog();
  };
  $('changes-export').onclick=()=>{
    const data=state.corrections.map(({id,at,...rest})=>({...rest,date:at?new Date(at).toISOString():null}));
    downloadLog(JSON.stringify(data,null,2),'finder-corrections.json');
  };
  function downloadLog(json,name){
    const link=node('a');
    link.href=URL.createObjectURL(new Blob([json],{type:'application/json'}));
    link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  };
  const log=$('price-log'),preview=$('log-file');
  for(const city of cities)$('log-city').add(new Option(city,city));
  for(const category of cats)$('log-cat').add(new Option(category,category));
  function selectedPrices(){
    return (state.priceLog||[]).filter(e=>(!value('log-city')||e.city===value('log-city'))&&
      (!value('log-cat')||e.category===value('log-cat')));
  }
  function showPrices(){
    const list=$('log-list'),entries=selectedPrices();
    list.replaceChildren();
    $('log-count').textContent='Записей · '+entries.length+' из '+(state.priceLog?.length||0)+' · С текстом '+entries.filter(e=>e.text).length;
    $('log-clear').disabled=!state.priceLog?.length;
    $('log-preview').disabled=!entries.length;
    if(!entries.length)list.append(node('p',state.priceLog?.length?'Измените фильтры.':'Нажмите «Неверная цена?» в карточке и сохраните исправление.'));
    for(const e of entries){
      const row=node('section'),meta=[e.at&&new Date(e.at).toLocaleString('ru'),e.city,e.category,e.deal].filter(Boolean);
      row.append(node('small',meta.join(' · ')),node('strong',e.title),
        node('div','Автоматически · '+e.automatic),
        node('p',(e.undo?'Отмена':'Исправление')+' · '+e.before+' → '+e.after));
      if(e.text){
        const source=node('details');
        source.append(node('summary',e.recovered?'Текст из локальной базы':'Исходный текст'),node('pre',e.text));row.append(source);
      }else row.append(node('small','Старая запись без исходного текста'));
      const current=rows.find(r=>e.priceKey?r.priceKey===e.priceKey:r.id===e.id);
      if(current)row.append(button('Открыть объявление',()=>{log.close();detail(current)}));
      list.append(row);
    }
  }
  $('price-log-open').onclick=()=>{
    $('log-city').value=$('log-cat').value='';
    if(recoverPriceTexts(state.priceLog||[],rows,amount))persist();
    showPrices();log.showModal();log.scrollTop=0;
  };
  $('log-city').onchange=$('log-cat').onchange=showPrices;
  $('price-log-close').onclick=()=>log.close();
  log.onclose=()=>$('log-list').replaceChildren();
  $('log-clear').onclick=()=>{
    if(!confirm('Удалить журнал цен по всем городам? Исправленные цены в карточках останутся.'))return;
    state.priceLog=[];persist();showPrices();
  };
  function updatePreview(){
    const entries=selectedPrices();
    const n=entries.filter(e=>e.text).length;
    $('log-text').disabled=!n;
    $('log-coverage').textContent=n?'Доступно текстов · '+n+' из '+entries.length:
      'Текстов нет. Для старых записей загрузите соответствующие группы и заново откройте журнал.';
    $('log-json').textContent=JSON.stringify(priceExport(entries,$('log-text').checked),null,2);
  }
  $('log-preview').onclick=()=>{$('log-text').checked=false;updatePreview();preview.showModal()};
  $('log-text').onchange=updatePreview;
  $('log-download').onclick=()=>downloadLog($('log-json').textContent,'finder-prices.json');
  $('log-back').onclick=()=>preview.close();
  preview.onclose=()=>{$('log-json').textContent='';$('log-text').checked=false};
  function showReport(){
    const list=$('report-list'),report=state.report;
    $('report-open').hidden=!report;
    list.replaceChildren();
    if(!report)return;
    list.append(node('strong',new Date(report.at).toLocaleString('ru')+' · '+(report.auto?'Автоматически':'Вручную')+' · лимит '+report.depth));
    for(const r of report.groups){
      const line=node('section');
      line.append(node('strong',r.name),node('p',r.mode+' · '+r.reason),
        node('small','Прочитано сообщений: '+r.read+' · карточек из них: '+(r.parsed??'—')));
      list.append(line);
    }
  }
  $('report-open').onclick=()=>{showReport();$('read-report').showModal()};
  function depthHint(){
    const d=Number(value('depth'));
    const ids=checked(),expand=ids.some(id=>loadMode(state.feeds[id],d,false)==='Проверка глубины');
    $('depth-hint').textContent='До '+d+' сообщений на группу за 30 дней. '+(expand?
      'Следующее ручное обновление проверит историю по новому лимиту.':
      'После первой загрузки проверяются только новые сообщения. Для повторной проверки старых нажмите «Перечитать историю».');
  }
  $('depth').onchange=depthHint;

  function editButton(item){
    const b=node('button',item.edited?'Изменить исправление':'Неверная категория?','correct');
    b.onclick=()=>{
      logFix(item,'Открыта форма');
      editing=item;$('fix-cat').value=item.cat;$('fix-deal').value=item.deal;
      $('fix-name').textContent=item.title;
      $('auto').textContent='Автоматически: '+item.autoCat+' · '+item.autoDeal;
      $('undo-fix').hidden=!item.edited;
      $('fix').showModal();
    };
    return b;
  }
  function saveFix(undo){
    if(!editing||(!rows.includes(editing)&&!pending?.includes(editing)))return $('fix').close();
    const fix=undo?{}:{cat:value('fix-cat'),deal:value('fix-deal')};
    const revise=r=>{
      let value=r.manualPrice;
      try{const stored=JSON.parse(localStorage.getItem(r.priceKey));if(stored)value=stored.value}catch{}
      return withPrice(adjusted(r,fix),value);
    };
    const revised=revise(editing);
    let local=true;
    try{
      if(revised.edited)localStorage.setItem(editing.id,JSON.stringify(fix));
      else localStorage.removeItem(editing.id);
    }catch{local=false}
    logFix(editing,undo?'Возврат к автоматической категории':local?'Сохранено':'Временно, без сохранения',revised);
    rows=rows.map(r=>r===editing?revised:r.id===editing.id?revise(r):r);
    if(pending)pending=pending.map(r=>r.id===editing.id?revise(r):r);
    picked.delete(editing.key);
    $('fix').close();$('details').close();render();
    $('info').textContent=revised.cat+' · '+revised.deal+'. '+(local?'':'Хранилище недоступно. Исправление действует до загрузки. ')+(visible.includes(revised)?'':'Карточка скрыта текущими фильтрами.');
  }
  $('fix').onclose=()=>{editing=null;$('fix-name').textContent=''};
  $('save-fix').onclick=()=>saveFix(false);
  $('undo-fix').onclick=()=>saveFix(true);
  $('cancel-fix').onclick=()=>$('fix').close();
  function withPrice(auto,value){
    if(auto.deal==='Бесплатно'||(value!==null&&!(Number.isSafeInteger(value)&&value>0&&value<1e13))){
      return {...auto,manualPrice:undefined};
    }
    return {...auto,manualPrice:value,cost:value,monthly:auto.rental?value:auto.monthly,
      prices:[],hint:null,tinyBike:false};
  }
  function originalPrice(item){
    return withPrice(adjusted(item,{cat:item.cat,deal:item.deal}),undefined);
  }
  let priceItem;
  const priceDialog=$('price-dialog'),priceInput=$('price-input');
  function priceButton(item){
    const b=node('button',item.manualPrice!==undefined?'Цена исправлена · изменить':'Неверная цена?','price-edit');
    b.onclick=()=>{
      priceItem=item;
      $('price-name').textContent=item.title;
      $('price-auto').textContent='Автоматически · '+amount(originalPrice(item));
      $('price-label').textContent=item.rental?'Аренда за месяц, ₫':item.daily?'Аренда за день, ₫':'Цена, ₫';
      $('price-error').textContent='';
      $('price-undo').hidden=item.manualPrice===undefined;
      $('price-none').checked=priceInput.disabled=item.manualPrice===null;
      priceInput.value=item.cost?item.cost.toLocaleString('ru-RU'):'';
      priceDialog.showModal();
      if(!priceInput.disabled){priceInput.focus();priceInput.select()}
    };
    return b;
  }
  $('price-none').onchange=()=>{
    priceInput.disabled=$('price-none').checked;
    $('price-error').textContent='';
    if(!priceInput.disabled)priceInput.focus();
  };
  priceInput.oninput=()=>{
    $('price-error').textContent='';
    const digits=priceInput.value.replace(/\s/g,'');
    if(/^\d{1,13}$/.test(digits)&&priceInput.selectionStart===priceInput.value.length)
      priceInput.value=Number(digits).toLocaleString('ru-RU');
  };
  $('price-cancel').onclick=()=>priceDialog.close();
  priceDialog.onclose=()=>{priceItem=null;priceInput.value='';$('price-name').textContent=''};
  $('price-form').onsubmit=e=>{e.preventDefault();savePrice(false)};
  $('price-undo').onclick=()=>savePrice(true);
  function savePrice(undo){
    const item=priceItem;
    if(!item||(!rows.includes(item)&&!pending?.includes(item))){
      $('price-error').textContent='Объявление обновилось. Откройте его заново.';return;
    }
    const raw=priceInput.value.trim().replace(/\s/g,' ');
    let value;
    if(!undo){
      value=null;
      if(!$('price-none').checked){
        if(!/^(?:[1-9]\d{0,12}|[1-9]\d{0,2}([.,\s])\d{3}(?:\1\d{3})*)$/u.test(raw)||raw.replace(/\D/g,'').length>13){
          $('price-error').textContent='Введите целую сумму в донгах, например 8 500 000.';return;
        }
        value=Number(raw.replace(/\D/g,''));
      }
    }
    const auto=originalPrice(item),next=withPrice(auto,value);
    try{
      if(undo)localStorage.removeItem(item.priceKey);
      else localStorage.setItem(item.priceKey,JSON.stringify({value}));
      for(const alias of item.priceAliases||[])localStorage.removeItem(alias);
    }catch{
      $('price-error').textContent='Браузер не дал сохранить исправление. Проверьте доступ к хранилищу.';return;
    }
    recordPrice(state,item,auto,next,undo,activeCity(),amount);
    persist();
    for(const row of [...rows,...(pending||[])]){
      if(row.priceKey===item.priceKey)Object.assign(row,withPrice(originalPrice(row),value));
    }
    if(!item.cost)picked.delete(item.key);
    priceDialog.close();render();
    if($('details').open)detail(item,{photo:currentPhoto,restoring:true});
    $('info').textContent=(undo?'Автоопределение восстановлено':'Цена исправлена')+' · '+amount(item)+(visible.includes(item)?'':' · Скрыто фильтрами');
  }
  function amount(r){
    if(r.manualPrice===null)return 'Цена не указана';
    if(r.deal==='Бесплатно')return 'Бесплатно';
    if(r.prices?.length>1)return r.prices.map(n=>n>=1e6&&n%10000===0?String(n/1e6).replace('.',',')+' млн ₫':money(n)).join(' · ')+(r.daily?' / день':'');
    if(r.rental)return r.cost?money(r.cost)+' / мес.':r.hint?.usd?'≈ '+money(r.hint.value)+' / мес. (в тексте «'+r.hint.raw+'»)':'Аренда не уточнена';
    if(r.hint)return '≈ '+(!r.hint.usd&&!r.hint.localThousands&&r.hint.value>=20000000&&r.hint.raw.endsWith('00')?money(r.hint.value/10)+' или ':'')+money(r.hint.value)+(r.daily?' / день':r.monthlyRate?' / мес.':'')+' (в тексте «'+r.hint.raw+'»)';
    if(r.tinyBike)return 'Цена требует уточнения';
    return (r.daily&&r.cost&&r.manualPrice===undefined&&/(?:^|[^а-я])от\s*\d/i.test(r.line)?'от ':'')+money(r.cost)+(r.daily&&r.cost?' / день':r.monthlyRate&&r.cost?' / мес.':'');
  }
  function describeItem(r){
    return [r.cat,r.subtype,r.cat==='Мототранспорт'?(r.cc?r.cc.toLocaleString('ru')+' см³':'Объём не определён'):'',r.deal,r.edited?'исправлено':''].filter(Boolean).join(' · ');
  }
  let state=blank(),store,ticker,ready=false,switching=false;
  const citySelect=$('finder-city');
  fillCities(citySelect);
  const activeCity=()=>state.city||defaultCity;
  function cityLabel(){
    citySelect.value=activeCity();
    $('source-city').textContent=activeCity();
    $('mode').textContent='Telegram · '+activeCity();
  }
  // Keep one cache per Telegram group. Only selections and search settings
  // change with the city. Never copy cached posts into the preferences record.
  const localFields=['ids','folder','filters','depth','watches','inbox','lastSync','report','includeClosed','hideRead'];
  async function changeCity(city){
    if(!cities.includes(city)||!ready||switching||running||busy()||loading()){
      cityLabel();return false;
    }
    if(city===activeCity())return true;
    persist();
    const profiles=state.profiles??={};
    profiles[activeCity()]=Object.fromEntries(localFields.map(k=>[k,state[k]]));
    const target={...blank(),...profiles[city]};
    delete profiles[city];
    for(const k of localFields)state[k]=target[k];
    state.city=city;
    const gen=++version;
    switching=true;ready=false;clearInterval(ticker);
    rows=[];pending=null;priorKeys.clear();
    cityLabel();refreshState();
    $('finder-name').value='';$('sources').open=false;$('monitor').open=false;
    $('depth').value=state.depth;
    reset();apply(state.filters);showReport();subscriptionsAfterSwitch();
    $('info').textContent='Загружаем подборку · '+city;
    try{
      await sources(groups,folders);
      return gen===version;
    }finally{
      if(gen===version){switching=false;refreshState()}
    }
  }
  function subscriptionsAfterSwitch(){
    $('hide-read').checked=!!state.hideRead;
    $('include-closed').checked=!!state.includeClosed;
    $('watch-list').replaceChildren();$('inbox').replaceChildren();$('badge').textContent='';
  }
  citySelect.onchange=()=>changeCity(citySelect.value);

  const filterIds=['kind','area','deal','subtype','engine','term','period','low','high','sort'];
  const checked=()=>[...$('choices').querySelectorAll(':checked')].map(x=>x.value);
  function filters(){
    const f=Object.fromEntries(filterIds.map(k=>[k,value(k)]));
    if(f.kind==='Жильё')f.deal='';
    return {...f,pics:$('pics').checked,likes:$('likes').checked};
  }
  function apply(f){
    recent=false;
    $('engine').value='';
    for(const k of filterIds)if(f[k]!=null&&(k!=='deal'||f.kind!=='Жильё'))$(k).value=f[k];
    $('pics').checked=!!f.pics;$('likes').checked=!!f.likes;
    picked.clear();limit=20;render();
  }
  // Settings are collected at once but written with a short delay, so typing
  // in the search box does not rewrite the whole record on every key press.
  // Viewed listings are a separate record, written only when they change.
  let prefsTimer=null,seenDirty=false;
  const failed=current=>()=>{if(owner===current)$('cache-note').textContent='Не удалось записать данные. Проверьте свободное место и настройки браузера.'};
  function persist(data=false){
    if(!ready||!owner)return;
    state.hideRead=$('hide-read').checked;state.includeClosed=$('include-closed').checked;
    state.filters=filters();state.saved=[...saved];state.depth=value('depth');
    state.ids=checked();state.folder=value('finder-folder');state.interval=value('interval-find');
    if(!store)return;
    clearTimeout(prefsTimer);
    prefsTimer=setTimeout(flush,400);
    if(data)store.put('finder-feeds',state.feeds).catch(failed(owner));
  }
  function flush(){
    clearTimeout(prefsTimer);prefsTimer=null;
    if(!store||!owner)return;
    const {feeds,seen:legacy,...prefs}=state;
    const items={'finder-prefs':prefs};
    if(seenDirty){items['finder-seen']=[...seen];seenDirty=false}
    store.putMany(items).catch(failed(owner));
  }
  window.addEventListener('pagehide',()=>{if(prefsTimer||seenDirty)flush()});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&(prefsTimer||seenDirty))flush()});
  async function restore(account){
    const current=String(account);
    try{
      const db=await openStorage();
      const local=accountStorage(db,current);
      const [prefs,feeds,viewed]=await Promise.all([local.get('finder-prefs'),local.get('finder-feeds'),local.get('finder-seen')]);
      if(owner!==current)return;
      store=local;
      state={...blank(),...prefs,feeds:feeds||{}};
      // Older versions kept viewed listings inside the settings record.
      if(viewed)state.seen=viewed;else if(state.seen?.length)seenDirty=true;
      migratePrices(state);
      if(!cities.includes(state.city))state.city=defaultCity;
      cityLabel();subscriptionsAfterSwitch();
      // Refresh cached price fields before building duplicate groups and price history.
      for(const feed of Object.values(state.feeds)){
        feed.items=reparseCached(feed).map(item=>adjusted(item));
      }
      for(const k of state.saved)saved.add(k);
      for(const k of state.seen)seen.add(k);
      $('depth').value=state.depth;
      $('interval-find').value=state.interval;
      for(const watch of state.watches)if(watch.kind==='Жильё')watch.deal='';
      apply(state.filters);showReport();
    }catch{
      if(owner===current)$('cache-note').textContent='Локальное хранилище недоступно. Поиск работает только в этой вкладке.';
    }
  }
  let running=false,due=0,pending=null;
  function schedule(){
    clearInterval(ticker);
    const mins=Number(value('interval-find'));
    due=state.lastSync&&[5,10,15,30,60].includes(mins)?Date.now()+mins*60000:0;
    if(due)ticker=setInterval(tick,1000);
    tick();
  }
  function tick(){
    const now=Date.now(),left=Math.ceil((Math.max(due,until)-now)/1000);
    const time=[Math.floor(left/60),left%60].map(x=>String(x).padStart(2,'0')).join(':');
    $('last-find').textContent=state.lastSync?'Обновлено '+new Date(state.lastSync).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'Ещё не обновлялось';
    const waiting=!state.ids.length||state.ids.some(id=>!state.feeds[id]);
    $('next-find').textContent=running?'Обновляем…':!Number(value('interval-find'))?'Автообновление выключено':
      !due||waiting?'После загрузки групп':until>now?'Пауза Telegram · '+time:left>0?'До обновления '+time:'Ожидаем обновления';
    if(due&&left<=0&&!waiting&&!running&&ready&&owner&&!busy()&&!loading()&&!document.querySelector('dialog[open]'))sync(false,true);
  }
  function showPending(){
    const btn=$('show-new');
    btn.hidden=!pending;
    if(!pending)return;
    const f=filters(),seen=new Set(rows.flatMap(r=>r.aliases)),costs=new Map(rows.map(r=>[r.key,r.cost]));
    const n=pending.filter(r=>!r.closed&&!r.aliases.some(k=>seen.has(k))&&match(r,f)&&(!f.likes||saved.has(r.key))).length;
    const form=n%100>=11&&n%100<=14?'новых объявлений':n%10===1?'новое объявление':n%10>=2&&n%10<=4?'новых объявления':'новых объявлений';
    btn.hidden=!n&&!pending.some(r=>match(r,f)&&(!f.likes||saved.has(r.key))&&costs.has(r.key)&&costs.get(r.key)!==r.cost);
    btn.textContent=n?'Показать '+n+' '+form:'Показать изменения';
  }
  $('show-new').onclick=()=>{
    if(!pending)return;
    rows=pending;pending=null;subscriptions();render();
    $('tiles').scrollIntoView({block:'start'});
  };
  function button(label,action){
    const b=node('button',label);b.onclick=action;return b;
  }
  function subscriptions(){
    $('watch-list').replaceChildren();$('inbox').replaceChildren();
    for(const f of state.watches){
      const d=node('div',null,'row watch');
      d.append(button([f.term,f.kind,f.subtype,f.engine&&Array.from($('engine').options).find(o=>o.value===f.engine)?.text,f.kind==='Жильё'?'':f.deal,f.area,budget(f.low)?'от '+money(budget(f.low)):'',budget(f.high)?'до '+money(budget(f.high)):'',f.period+' дн.',f.pics?'с фото':''].filter(Boolean).join(' · '),()=>{apply(f);persist()}),
        button('Удалить',()=>{state.watches=state.watches.filter(x=>x!==f);persist();subscriptions()}));
      $('watch-list').append(d);
    }
    const available=pending||rows;
    state.inbox=state.inbox.filter(k=>available.some(r=>r.key===k));
    $('badge').textContent=state.inbox.length?' · Новых: '+state.inbox.length:'';
    $('read-all').hidden=!state.inbox.length;
    for(const key of state.inbox){
      const item=available.find(r=>r.key===key);
      $('inbox').append(button('Новое · '+item.title.slice(0,64),()=>detail(item)));
    }
    $('notify').textContent=state.notify?'Отключить уведомления браузера':'Включить уведомления браузера';
  }
  $('subscribe').onclick=()=>{
    const f={...filters(),likes:false,sort:''};
    if(!state.watches.some(x=>JSON.stringify(x)===JSON.stringify(f)))state.watches.push(f);
    subscriptions();persist();
  };
  $('notify').onclick=async()=>{
    const current=owner;
    if(!state.notify){
      try{
        if(!window.Notification||await Notification.requestPermission()!=='granted')throw Error();
        if(current!==owner)return;
        state.notify=true;
      }catch{alert('Системные уведомления недоступны. Новинки останутся в разделе подписок.');return}
    }else state.notify=false;
    subscriptions();persist();
  };
  $('read-all').onclick=()=>{state.inbox=[];subscriptions();persist()};
  $('interval-find').onchange=()=>{schedule();persist()};
  $('erase-catalog').onclick=()=>{
    if(running||loading()||!confirm('Удалить объявления, журнал, историю цен, избранное, подписки и настройки поиска этого аккаунта? Ручные исправления сохранятся.'))return;
    state={...blank(),city:activeCity()};saved.clear();seen.clear();seenDirty=true;rows=[];pending=null;clearInterval(ticker);
    for(const url of media.values())URL.revokeObjectURL(url);
    media.clear();photoRequests.clear();$('detail-content').replaceChildren();
    $('depth').value='300';$('interval-find').value='15';$('finder-folder').value='';$('finder-name').value='';
    for(const c of $('choices').querySelectorAll('input'))c.checked=false;
    reset();filterGroups();subscriptions();persist(true);schedule();showReport();$('changes-list').replaceChildren();
    $('info').textContent='Локальная база очищена.';
  };
  async function rebuild(ids,gen,fresh=new Set(),background=false){
    const all=ids.flatMap(g=>state.feeds[g]?.items||[]).filter(r=>r.date>Date.now()-ageLimit);
    const next=[],news=[];
    const merged=combine(all);
    for(const record of merged){
      if(gen!==version)return;
      const item=await identify(record,owner);
      if(gen!==version)return;
      if(item.aliases.some(k=>saved.has(k)))saved.add(item.key);
      if(!seen.has(item.id)&&seen.size&&item.aliases.length>1){
        for(const alias of item.aliases){
          if(alias===item.key)continue;
          const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(alias));
          if(gen!==version)return;
          const id='tgma.fix.'+owner+'.'+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
          if(seen.has(id)){seen.add(item.id);seenDirty=true;break}
        }
      }
      if(item.edited)logFix(item,'Ранее сохранено',item,true);
      next.push(item);
      if(next.length%100===0&&loading())$('load-note').textContent='Обработано объявлений: '+next.length+' из '+merged.length;
      if(!item.closed&&fresh.has(item.pid)&&item.aliases.every(k=>!priorKeys.has(k))&&state.watches.some(f=>match(item,f)))news.push(item.key);
    }
    if(background)pending=next;
    else {rows=next;pending=null;}
    if(news.length){
      state.inbox=[...new Set([...news.reverse(),...state.inbox])].slice(0,50);
      if(state.notify&&window.Notification?.permission==='granted'){
        try{new Notification('TG Market Assistant',{body:'Новых совпадений: '+news.length})}catch{}
      }
    }
    subscriptions();if(background)showPending();else render();
  }
  let priorKeys=new Set();
  function tab(id){
    for(const name of ['account','market','workspace'])$(name).hidden=name!==id;
    for(const [key,on] of [['find-tab',id==='market'],['sell-tab',['workspace'].includes(id)],['me-tab',id==='account']])$(key).classList.toggle('primary',on);
    window.scrollTo(0,0);
  }
  $('find-tab').onclick=()=>{tab('market');render()};
  $('me-tab').onclick=()=>tab('account');
  $('sell-tab').onclick=()=>tab('workspace');
  for(const name of [...Object.keys(types),'Прочее'])$('kind').add(new Option(name,name));
  let recent=false;
  const paths={
    refresh:'M21 4v6h-6M3 20v-6h6M4 9a8.5 8.5 0 0 1 15-3l2 4M20 15a8.5 8.5 0 0 1-15 3l-2-4',
    ads:'M3 10v5h4l12 5V4L7 10H3M7 15l2 6h3l-2-5M22 10v4',
    heart:'M12 21 3 12C-2 5 7 0 12 7 17 0 26 5 21 12Z',
    time:'M3 12a9 9 0 1 0 2-6L3 9m0-5v5h5m4-2v6l4 2',
    users:'M16 21v-2a7 5 0 0 0-14 0v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4q6 3 0 7m1 4q4 1 4 6',
    bell:'M4 17h16l-2-4V9a6 6 0 0 0-12 0v4Zm6 3q2 3 4 0',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
    tune:'M2 6h5m3 0h12M2 12h12m3 0h5M2 18h6m3 0h11M7 4v4m10 2v4m-9 2v4',
    pin:'M12 22S4 14 4 9a8 8 0 1 1 16 0q0 5-8 13M15 9a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
    grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    list:'M3 6h1m4 0h13M3 12h1m4 0h13M3 18h1m4 0h13',
    Жильё:'M2 11 12 2l10 9m-18-2v12h6v-7h4v7h6V9',
    Мототранспорт:'M8 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0m14 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0M5 17l4-7h7l-5 7H5m14 0L15 5h-3M5 9h4',
    Электроника:'M4 5h16v12H4zM2 20h20',
    'Бытовая техника':'M4 2h16v20H4zM4 7h16M7 5h1m8 9a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    Спорт:'M2 10v4m3-7v10m3-5h8m3-5v10m3-7v4M8 9v6m8-6v6',
    Посуда:'M4 9h16v9H4zM2 11h2m16 0h2M4 6h16m-10-3h4',
    Мебель:'M5 12V6h14v6M3 10v9h18v-9M3 15h18M6 19v2m12-2v2',
    'Дом и текстиль':'M3 5h18v14H3zM8 5v14m8-14v14',
    Мотоаксессуары:'M3 15a9 9 0 1 1 18 0v3H9l-3-4h8v-3H4',
    Прочее:'M4 12h1m6 0h1m6 0h1'
  };
  const priority=['','Мототранспорт','Жильё','Электроника','Бытовая техника','Дом и текстиль','Мебель','Посуда','Спорт','Мотоаксессуары','Прочее'];
  for(const opt of Array.from($('kind').options).sort((a,b)=>priority.indexOf(a.value)-priority.indexOf(b.value))){
    const b=node('button',opt.text);
    b.dataset.icon=opt.value||'grid';
    b.value=opt.value;
    b.onclick=()=>{$('kind').value=b.value;$('kind').dispatchEvent(new Event('input'));window.scrollTo(0,0)};
    $('categories').append(b);
  }
  for(const el of document.querySelectorAll('[data-icon]')){
    const svg=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag);
    const icon=svg('svg'),path=svg('path');
    icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');
    path.setAttribute('d',paths[el.dataset.icon]||paths.grid);icon.append(path);el.prepend(icon);
  }
  for(const mode of ['grid','list'])$(mode).onclick=()=>{
    $('tiles').classList.toggle('list',mode==='list');
    for(const key of ['grid','list'])$(key).setAttribute('aria-pressed',String(key===mode));
  };
  const mobile=matchMedia('(max-width:780px)');
  const sheet=$('filter-sheet'),fields=$('refinements');
  const home=document.createComment('inline filters');
  fields.before(home);
  function closeFilters(){
    if(sheet.open)sheet.close();
    home.after(fields);fields.hidden=true;$('refine').setAttribute('aria-expanded','false');
  }
  sheet.oncancel=event=>{event.preventDefault();closeFilters()};
  sheet.onclick=event=>{if(event.target===sheet&&event.clientY<sheet.getBoundingClientRect().top)closeFilters()};
  $('filters-close').onclick=closeFilters;
  $('filters-show').onclick=()=>{closeFilters();$('heading').scrollIntoView({block:'start'})};
  mobile.addEventListener('change',closeFilters);
  function refine(show){
    if(mobile.matches&&show){$('filters-show').before(fields);fields.hidden=false;sheet.showModal()}

    $('refinements').hidden=!show;
    $('refine').setAttribute('aria-expanded',String(show));
  }
  $('refine').onclick=()=>refine($('refinements').hidden);
  $('mygroups').onclick=()=>{if(mobile.matches)$('monitor').open=false;$('sources').open=!$('sources').open;window.scrollTo(0,0)};
  $('alerts').onclick=()=>{if(mobile.matches)$('sources').open=false;$('monitor').open=!$('monitor').open;if($('monitor').open)$('monitor').scrollIntoView({block:'center'})};
  function view(name){
    if(mobile.matches){$('sources').open=false;$('monitor').open=false}
    recent=name==='recent';$('likes').checked=name==='stars';
    limit=20;render();persist();window.scrollTo(0,0);
  }
  $('browse').onclick=()=>view('browse');
  $('stars').onclick=()=>view($('likes').checked?'browse':'stars');
  $('recent').onclick=()=>view('recent');
  $('search-now').onclick=()=>{view('browse');$('heading').scrollIntoView({block:'nearest'})};
  $('term').onkeydown=e=>{if(e.key==='Enter')$('search-now').click()};
  function reset(){
    recent=false;
    for(const e of document.querySelectorAll('.filters input,#term'))e.value='';
    for(const e of document.querySelectorAll('.filters select,#sort'))e.selectedIndex=0;
    $('hide-read').checked=$('include-closed').checked=$('likes').checked=$('pics').checked=false;
    picked.clear();limit=20;render();
  }
  function clean(){
    if(prefsTimer||seenDirty)flush();
    seenDirty=false;releaseRecognizer();
    switching=false;priceDialog.close();closeFilters();clearProgress();running=false;pending=null;due=0;ready=false;clearInterval(ticker);store=null;state=blank();priorKeys.clear();photoRequests.clear();
    $('sources').querySelectorAll('input,select,#mark-shown,#clear-all').forEach(x=>x.disabled=false);
    $('refresh-all').disabled=false;$('cache-note').textContent='';$('interval-find').value='15';$('depth').value='300';
    $('watch-list').replaceChildren();$('inbox').replaceChildren();$('badge').textContent='';
    preview.close();log.close();$('changes').close();$('read-report').close();$('changes-list').replaceChildren();showReport();
    cityLabel();refreshState();version++;owner='';$('fix').close();visible=[];folders=[];$('finder-folder').replaceChildren(new Option('Все группы',''));$('finder-name').value='';$('marked').textContent='';saved.clear();seen.clear();picked.clear();rows=[];groups=[];until=0;
    for(const url of media.values())URL.revokeObjectURL(url);
    media.clear();$('details').close();$('detail-content').replaceChildren();$('choices').replaceChildren();refreshState();
  }
  let folders=[];
  function filterGroups(){
    const folder=folders.find(f=>f.id===value('finder-folder'));
    const query=value('finder-name').toLowerCase().trim();
    let all=0,hidden=0,count=0;
    for(const box of $('choices').querySelectorAll('input')){
      const label=box.parentElement;
      label.hidden=Boolean((folder&&!folder.ids.has(box.value))||!label.textContent.toLowerCase().includes(query));
      if(!label.hidden)count++;
      if(box.checked){all++;if(label.hidden)hidden++}
    }
    $('marked').textContent='Показано: '+count+' · Выбрано для загрузки: '+all+(hidden?' · Из них скрыто фильтром: '+hidden:'');
    $('mark-shown').disabled=!count;depthHint();
  }
  $('finder-folder').onchange=filterGroups;
  $('finder-name').oninput=filterGroups;
  $('choices').onchange=filterGroups;
  $('mark-shown').onclick=()=>{
    for(const box of $('choices').querySelectorAll('input'))if(!box.parentElement.hidden)box.checked=true;
    filterGroups();
  };
  $('clear-all').onclick=()=>{
    for(const box of $('choices').querySelectorAll('input'))box.checked=false;
    filterGroups();
  };
  // Keep shortcuts in sync with the existing progress and publication controls.
  // One place decides which loading controls are available.
  function refreshState(){
    const loadingNow=loading(),publishing=busy()||$('reload').disabled;
    citySelect.disabled=!ready||switching||running||loadingNow||publishing;
    $('dir-find').disabled=switching||running||loadingNow;
    $('quick-groups').disabled=switching||running||loadingNow||publishing;
    $('quick-ads').disabled=switching||running||loadingNow;
    $('quick-ads').textContent=running?'Обновляем объявления…':'Обновить объявления';
  }
  document.addEventListener('tgma-progress',refreshState);
  // The Publisher list shares the same group load; follow its button state.
  new MutationObserver(refreshState).observe($('reload'),{attributes:true,attributeFilter:['disabled']});
  refreshState();
  $('quick-groups').onclick=()=>{if(!running&&!loading())refreshGroups()};
  $('quick-ads').onclick=()=>{
    if(!checked().length||!ready){
      $('sources').open=true;
      $('info').textContent=ready?'Сначала выберите группы.':'Сначала обновите список групп.';
      $('finder-folder').focus();
      return;
    }
    sync(false);
  };
  async function sources(list,available=[]){
    folders=available;
    const prior=ready?value('finder-folder'):state.folder;
    $('finder-folder').replaceChildren(new Option('Все группы',''),...folders.map(f=>new Option(f.title,f.id)));
    if(folders.some(f=>f.id===prior))$('finder-folder').value=prior;
    const ids=new Set(ready?checked():state.ids);
    const known=new Map(linkGroups(list).filter(e=>e.group).map(e=>[e.group.id,e.city]));
    // Migrate pre-city selections by public @username. Unknown/private chats
    // remain available for manual selection in any city.
    for(const id of ids){
      const other=known.get(id);
      if(!other||other===activeCity())continue;
      const profile=((state.profiles??={})[other]??={ids:[]});
      if(!profile.ids.includes(id))profile.ids.push(id);
    }
    groups=list;
    $('choices').replaceChildren();
    for(const g of list){
      if(known.has(g.id)&&known.get(g.id)!==activeCity())continue;
      const l=node('label'),c=node('input');c.type='checkbox';c.value=g.id;c.checked=ids.has(g.id);
      l.append(c,' '+g.title);$('choices').append(l);
    }
    filterGroups();
    for(const [id,feed] of Object.entries(state.feeds)){
      if(!groups.some(g=>g.id===id))delete state.feeds[id];
      else feed.items=feed.items.filter(r=>r.date>Date.now()-ageLimit);
    }
    const gen=version;
    ready=true;refreshState();
    await rebuild(checked(),gen);
    if(!ready||gen!==version)return;
    persist(true);schedule();
    if(rows.length)$('sources').open=false;
    if(!checked().length){
      $('info').textContent=activeCity()+' · Откройте «Каталог групп» или отметьте свои группы для поиска.';
      return;
    }
    $('info').textContent=rows.length?'Из локальной базы: '+rows.length+' · Нажмите «Обновить объявления», чтобы проверить новые сообщения.':list.length?'До 30 дней истории. Загрузятся все отмеченные группы, включая скрытые фильтром.':'Доступных групп нет.';
  }
  $('refresh-all').onclick=()=>sync(true);
  async function sync(full,background=false){
    if(switching||running||loading()||!ready)return;
    const ids=checked(),chosen=groups.filter(g=>ids.includes(g.id));
    if(!chosen.length){$('info').textContent='Сначала выберите группы.';return}
    if(busy()||Date.now()<until){$('info').textContent=busy()?'Дождитесь окончания публикации.':'Пауза Telegram до '+new Date(until).toLocaleTimeString();return}
    const depth=Number(value('depth')),gen=++version,api=client(),fresh=new Set();
    running=true;refreshState();tick();
    const progress=background?null:beginProgress('Загружаем объявления');
    $('sources').querySelectorAll('input,select,#mark-shown,#clear-all').forEach(x=>x.disabled=true);
    if(!background)$('info').textContent='Загружаем объявления…';
    $('refresh-all').disabled=true;
    const audit={at:Date.now(),auto:background,depth,groups:chosen.map(g=>({name:g.title,mode:loadMode(state.feeds[g.id],depth,full,background),reason:'Не проверена',read:0}))};
    let completed=0,successful=0,total=0,more=false;
    const report=g=>progress?.update('Группа '+(completed+1)+' из '+chosen.length,g.title+' · '+audit.groups[completed].mode+' · '+audit.groups[completed].read+' из '+depth,completed,chosen.length);
    try{
      priorKeys=new Set(Object.values(state.feeds).flatMap(g=>g.items.map(r=>r.key)));
      for(const g of chosen){
        if(gen!==version)return;
        const entry=audit.groups[completed];report(g);
        const old=state.feeds[g.id];
        try{
          const result=await fetchFeed(api,g,old,depth,full,count=>{
            if(gen!==version)return false;
            total++;entry.read=count;
            if(count===1||count%20===0)report(g);
            return true;
          },background);
          entry.reason=result.reason;entry.parsed=result.parsed;
          if(gen!==version)return;
          if(old)for(const item of result.items)if(item.mid>old.cursor)fresh.add(item.pid);
          state.feeds[g.id]=result;
          more||=result.more;
          successful++;
        }catch(e){
          if(gen!==version)return;
          if(authLost(e))return;
          entry.reason=e.seconds?'Пауза Telegram':'Ошибка загрузки, сохранены прежние данные';
          if(e.seconds){until=Date.now()+e.seconds*1000;break}
        }
        completed++;
      }
      if(gen!==version)return;
      progress?.update('Обрабатываем объявления','Проверено сообщений: '+total);
      if(!background){$('fix').close();$('details').close();limit=20;}
      if(!background||fresh.size)await rebuild(ids,gen,fresh,background);
      if(gen!==version)return;
      state.report=audit;showReport();
      if(successful)state.lastSync=Date.now();
      persist(true);
      const warning=successful!==chosen.length;
      const note=[...new Set(audit.groups.map(e=>e.mode))].join(' / ')+' · Групп: '+successful+' из '+chosen.length+' · Проверено сообщений: '+total+' · В базе по выборке: '+(pending||rows).length+
        (until>Date.now()?' · Пауза до '+new Date(until).toLocaleTimeString():'')+
        (more?' · Достигнут лимит. Обновите ещё раз.':'')+(warning?' · Показаны и ранее сохранённые данные.':'');
      if(!background||warning)$('info').textContent=note;
      if(!background&&!warning)$('sources').open=false;
      progress?.finish(warning?'Загрузка с пропусками':'Объявления загружены',note,warning);
    }catch{
      if(gen!==version)return;
      $('info').textContent='Загрузка прервалась. Повторите попытку.';
      progress?.finish('Не удалось завершить загрузку',$('info').textContent,true);
    }finally{if(gen===version){
      $('sources').querySelectorAll('input,select,#mark-shown,#clear-all').forEach(x=>x.disabled=false);
      running=false;refreshState();filterGroups();$('refresh-all').disabled=false;schedule();
    }}
  }
  let chain=Promise.resolve();
  let detailChain=Promise.resolve();
  const photoRequests=new Map();
  function picture(item,index=0,large=false){
    const mid=item.photos?.[index],box=node('div',null,'cover');
    if(!mid){box.classList.add('no-photo');box.textContent='Нет фото';return box}
    const gen=version,base=item.gid+':'+mid,key=large?base+':large':base;
    const active=()=>gen===version&&box.isConnected;
    function display(url){
      const img=node('img');img.alt=item.split?'Общий альбом':item.title;
      img.src=url;box.replaceChildren(img);
    }
    if(media.has(key)){display(media.get(key));return box}
    if(large&&media.has(base))display(media.get(base));
    else box.textContent='Загрузка…';
    const job=(large?detailChain:chain).then(async()=>{
      if(!active())return;
      if(!media.has(key)){
        if(Date.now()<until){
          if(media.has(base))display(media.get(base));
          else if(!box.querySelector('img'))box.textContent='Пауза Telegram';
          return;
        }
        const g=groups.find(g=>g.id===item.gid);
        if(!g)throw Error();
        let album=photoRequests.get(item.pid);
        if(!album){
          album=await client().getMessages(g.peer,{ids:item.photos});
          if(gen!==version)return;
          if(photoRequests.size>=80)photoRequests.delete(photoRequests.keys().next().value);
          photoRequests.set(item.pid,album);
        }
        const photo=album.find(m=>m?.id===mid);
        const result=await downloadPhoto(client(),photo,large,active,()=>media.has(base));
        if(!active())return;
        if(result){
          const target=result.preview?base:key;
          if(!media.has(target)){
            if(media.size>=200){const oldest=media.keys().next().value;URL.revokeObjectURL(media.get(oldest));media.delete(oldest)}
            media.set(target,URL.createObjectURL(new Blob([result.data],{type:'image/jpeg'})));
          }
        }
      }
      display(media.get(key)||media.get(base));
    }).catch(e=>{
      if(gen===version&&authLost(e))return;
      if(gen===version&&e?.seconds)until=Math.max(until,Date.now()+e.seconds*1000);
      if(!active())return;
      if(media.has(base))display(media.get(base));
      else if(!box.querySelector('img'))box.textContent='Фото недоступно';
    });
    if(large)detailChain=job;else chain=job;
    return box;
  }
  function cover(item){
    if(!item.split||!item.photos?.length)return picture(item);
    const collage=node('div',null,'album-grid');
    for(let i=0;i<Math.min(4,item.photos.length);i++)collage.append(picture(item,i));
    collage.append(node('b','Общий пост · фото: '+item.photos.length));
    return collage;
  }
  function change(item){
    const previous=item.history?.at(-2)?.cost;
    return previous&&item.cost&&previous!==item.cost&&!item.edited&&item.manualPrice===undefined?(item.cost<previous?'↓ ':'↑ ')+'Было '+money(previous):'';
  }
  function mark(el,r){
    const read=seen.has(r.id);
    el.classList.toggle('read',read);
    el.classList.toggle('closed',!!r.closed);
    el.querySelector('.read-badge,.sold-badge')?.remove();
    if(r.closed||read)el.append(node('span',r.closed||'Просмотрено',r.closed?'sold-badge':'read-badge'));
  }
  function readItem(item){
    seen.delete(item.id);seen.add(item.id);seenDirty=true;
    if(seen.size>10000)seen.delete(seen.values().next().value);
    for(const el of $('tiles').children)if(el.dataset.item===item.id)mark(el,item);
    persist();
  }
  const detailTrail=[];
  function inspect(item,content,frame){
    const tools=node('div',null,'row tools'),out=node('div',null,'photo-result'),related=node('div',null,'related');
    const inquiry=node('div',null,'availability');
    inquiry.setAttribute('role','status');
    inquiry.append(node('strong',item.closed?'Пометка автора · '+item.closed:'Наличие не подтверждено'));
    if(!item.closed)inquiry.append(node('span','Уточните у продавца.'));
    const candidates=pending||rows;
    const show=(title,list)=>{
      const heading=node('h3',title);
      heading.append(node('span',String(list.length),'related-count'));
      related.replaceChildren(heading);
      if(!list.length)related.append(node('small','В выбранных группах за 30 дней совпадений нет.'));
      for(const x of list){
        const entry=button('',()=>{
          detailTrail.push({item,photo:frame.photo,title,list,selected:x,
            offset:related.scrollTop,scroll:$('details').scrollTop});
          detail(x);
        });
        const meta=node('span',null,'related-meta');
        const price=node('strong',amount(x),'related-price');currencyHint(price,[x],entry);
        if(x.hint||x.closed||(!x.cost&&!x.prices?.length&&x.deal!=='Бесплатно'))price.classList.add('uncertain');
        const date=node('time',new Date(x.date).toLocaleDateString('ru-RU'));
        meta.append(price,date);
        if(x.manualPrice!==undefined)meta.append(node('small','Исправлено'));
        if(x.closed)entry.append(node('span',x.closed,'related-closed'));
        entry.append(node('span',x.title,'related-title'),meta);
        related.append(entry);
      }
      related.scrollTop=0;
    };
    tools.append(button('Похожие товары',()=>show('Похожие предложения',similar(item,candidates))));
    if(authorKnown(item))tools.append(button('Другие объявления автора',()=>show('У этого автора за 30 дней',bySeller(item,candidates))));
    const check=button('Проверить в Telegram',async()=>{
      if(Date.now()<until||running){inquiry.textContent='Дождитесь окончания загрузки или паузы Telegram.';return}
      const g=groups.find(g=>g.id===item.gid);
      if(!g)return;
      const gen=version;
      check.disabled=true;inquiry.textContent='Проверяем исходное сообщение…';
      try{
        const messages=await client().getMessages(g.peer,{ids:[item.mid]});
        if(gen!==version){inquiry.textContent='Повторите проверку после обновления.';return}
        const msg=messages.find(m=>m?.id===item.mid);
        if(!msg?.message||msg.noforwards){inquiry.textContent='Исходный текст недоступен. Причина неизвестна.';return}
        const source=msg.message.trim();
        const parsed=parse({...item,text:source});
        const updated=item.split?parsed.find(x=>x.split&&x.title===item.title):null;
        if((item.split&&!updated)||(!item.split&&parsed.some(x=>x.split))){
          inquiry.textContent='Состав общего поста изменился. Проверьте его в Telegram.';return;
        }
        const closed=saleMark(updated?.line||source);
        for(const r of [...(state.feeds[item.gid]?.items||[]),...rows,...(pending||[]),item]){
          if(r.pid===item.pid&&r.index===item.index)r.closed=closed;
        }
        inquiry.textContent=closed?'Автор отметил в сообщении · '+closed:
          'Явной пометки о продаже нет. Наличие уточните у автора.';
        if(source!==item.text.trim())inquiry.append(node('p','Обновлённый текст из Telegram'),node('p',source));
        persist(true);
        if($('details').open)refreshAfterDetail=true;else render();
      }catch(e){
        if(gen!==version||authLost(e))return;
        if(e.seconds)until=Date.now()+e.seconds*1000;
        inquiry.textContent='Проверка не удалась. Статус неизвестен.';
      }finally{check.disabled=false}
    });
    tools.append(check);
    if(item.photos?.length){
      const b=button('Распознать фото',async()=>{
        const img=content.querySelector('.cover img');
        if(!img){out.textContent='Дождитесь загрузки фото.';return}
        b.disabled=true;out.textContent='Распознаём на устройстве…';
        try{
          const label=await recognize(img);
          if(!img.isConnected){out.textContent='Снимок изменился. Повторите распознавание.';return}
          out.textContent=label?'На фото, возможно, '+label+'. Проверьте по описанию.':'Не удалось уверенно распознать предмет. Попробуйте другое фото.';
        }catch{out.textContent='Распознавание сейчас недоступно.'}
        finally{b.disabled=false}
      });
      tools.append(b);
      const note=node('small','Распознавание идёт на устройстве. При первом запуске загрузится модель (около 7 МБ).');
      tools.append(note);
    }
    const valuation=estimate(item,candidates);
    if(!item.closed&&item.deal==='Продажа'&&item.cost&&['Мототранспорт','Электроника'].includes(item.cat)){
      const panel=node('div',null,'market-estimate');
      if(valuation?.median&&!valuation.wide){
        const {delta,n,peers,median}=valuation;
        panel.append(node('strong','Медиана предложений · '+money(median)),
          node('p',delta?'Цена на '+Math.abs(delta)+'% '+(delta<0?'ниже':'выше')+' медианы.':'Цена близка к медиане.'),
          node('small','Выборка за 30 дней по выбранным группам. Цены из объявлений, состояние может отличаться.'),
          button('Сравнить предложения · '+n,()=>show('В расчёте',peers)));
      }else panel.textContent=valuation?.wide?'Цены слишком сильно отличаются для оценки.':
        valuation?'Для оценки нужно 5 других продавцов с похожей моделью. Найдено '+valuation.n+'.':'Для оценки недостаточно данных о модели и характеристиках.';
      content.append(panel);
    }
    content.append(tools,out,inquiry,related);
    if(frame.list)show(frame.title,frame.list);
  }
  let refreshAfterDetail=false;
  $('details').addEventListener('close',()=>{
    detailTrail.length=0;
    if(refreshAfterDetail||$('hide-read').checked)render();
    refreshAfterDetail=false;
  });
  $('back-detail').onclick=()=>{
    const previous=detailTrail.pop();
    if(previous)detail(previous.item,previous);
  };
  let currentPhoto=0;
  function albumView(item,frame,content){
    const total=item.photos?.length||0;
    if(total<2)return picture(item,0,true);
    const gallery=node('div',null,'ad-gallery');
    gallery.setAttribute('role','group');
    gallery.setAttribute('aria-label','Фотографии объявления');
    const counter=node('span',null,'ad-counter');
    counter.setAttribute('aria-live','polite');
    let image=picture(item,frame.photo,true);
    function update(){counter.textContent=(frame.photo+1)+' / '+total}
    function move(step){
      currentPhoto=frame.photo=(frame.photo+step+total)%total;
      const next=picture(item,currentPhoto,true);
      image.replaceWith(next);image=next;
      const note=content.querySelector('.photo-result');
      if(note)note.textContent='';
      update();
    }
    gallery.append(image,counter);
    for(const step of [-1,1]){
      const arrow=button('',()=>move(step));
      arrow.className=step<0?'ad-prev':'ad-next';
      arrow.setAttribute('aria-label',step<0?'Предыдущее фото':'Следующее фото');
      gallery.append(arrow);
    }
    enableSwipe(gallery,move);
    update();
    return gallery;
  }
  $('details').addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||
      e.target.closest('input,textarea,select,[contenteditable]'))return;
    const side=e.key==='ArrowLeft'?'.ad-prev':e.key==='ArrowRight'?'.ad-next':null;
    const arrow=side&&$('detail-content').querySelector(side);
    if(arrow){e.preventDefault();arrow.click()}
  });
  function detail(item,frame={photo:0}){
    currentPhoto=frame.photo;
    if(!$('details').open)detailTrail.length=0;
    $('back-detail').hidden=!detailTrail.length;
    if(!frame.list&&!frame.restoring)readItem(item);
    const content=$('detail-content');
    content.replaceChildren(currencyHint(node('h2',amount(item)),[item]),node('p',describeItem(item)),albumView(item,frame,content));
    if(item.deal!=='Бесплатно')content.insertBefore(priceButton(item),content.querySelector('p'));
    const description=node('p',item.text,'seller-text'),source=node('small',item.source,'seller-source');
    if(mobile.matches)content.append(description,source);
    const siblings=(pending||rows).filter(r=>r.pid===item.pid);
    if(siblings.length>1){
      const positions=node('section',null,'post-positions');
      positions.append(node('h3','Позиции в объявлении · '+siblings.length));
      for(const r of siblings){
        const b=button('',()=>detail(r,{photo:currentPhoto,restoring:false}));
        b.className='post-position';
        b.setAttribute('aria-current',String(r.key===item.key));
        b.append(node('span',r.title),currencyHint(node('strong',amount(r)),[r],b));
        positions.append(b);
        if(visible.includes(r)&&r.cost&&r.deal==='Продажа'&&!r.closed){
          const label=node('label'),check=node('input');check.type='checkbox';check.checked=picked.has(r.key);
          check.onchange=()=>{check.checked?picked.add(r.key):picked.delete(r.key);calculate();$('valuation').open=!!picked.size};
          label.append(check,' Сравнить');positions.append(label);
        }
      }
      content.append(positions);
    }
    inspect(item,content,frame);
    if(item.hint?.usd)content.append(node('p','Цена указана в долларах: '+item.hint.raw+'. Сумма в донгах приблизительная, по справочному курсу ЦБ РФ. Она не участвует в фильтре цены и статистике.'));
    else if(item.hint)content.append(node('p','Разрядность цены неясна. Это предположение. Уточните цену у продавца. Оценка не участвует в фильтре цены и статистике.'));
    if(item.prices?.length>1)content.append(node('p','В посте несколько сумм. Проверьте их в тексте. В медиану они не включены.'));
    if(item.split)content.append(node('p',item.line));
    if(item.split)content.append(node('p','Фото относятся ко всему посту. Продавец перечислил несколько товаров.'));
    if(item.history?.length>1&&!item.edited&&item.manualPrice===undefined)content.append(node('p','История цен\n'+item.history.map(h=>new Date(h.date).toLocaleDateString('ru-RU')+' · '+money(h.cost)).join('\n')));
    if(item.deposit)content.append(node('p','Депозит · '+money(item.deposit)));
    if(item.fee)content.append(node('p','Плата за переуступку · '+money(item.fee)));
    content.append(editButton(item));
    if(!mobile.matches)content.append(description,source);
    if(item.link){const a=node('a','Открыть в Telegram ↗');a.href=item.link;a.target='_blank';a.rel='noopener noreferrer';content.append(a)}
    if(!$('details').open)$('details').showModal();
    if(frame.list){
      const list=content.querySelector('.related');
      list.scrollTop=frame.offset;
      list.querySelectorAll('button')[frame.list.indexOf(frame.selected)]?.focus({preventScroll:true});
    }else if(detailTrail.length)$('back-detail').focus({preventScroll:true});
    $('details').scrollTop=frame.scroll||0;
  }
  const detailsDialog = $('details');
  function onBackdrop(event) {
    if (event.target !== detailsDialog) return false;
    const {left, right, top, bottom} = detailsDialog.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right ||
      event.clientY < top || event.clientY >= bottom;
  }
  let startedOutside = false;
  detailsDialog.addEventListener('pointerdown', event => {
    startedOutside = event.button === 0 && onBackdrop(event);
  });
  detailsDialog.addEventListener('click', event => {
    if (startedOutside && onBackdrop(event)) detailsDialog.close();
    startedOutside = false;
  });
  $('close-detail').onclick=()=>$('details').close();
  function calculate(){
    const housing=value('kind')==='Жильё';
    const selling=!housing&&value('deal')==='Продажа';
    if(housing){
      $('transfer').hidden=$('transfer').disabled=$('uncheck').hidden=true;
      $('basis').textContent='Жильё';$('median').textContent='Все варианты жилья';$('range').textContent='';
      $('tip').textContent='Аренда и переуступка показаны вместе. Для них фильтр цены учитывает плату за месяц без депозита и разовых платежей.';
      return;
    }
    $('transfer').hidden=!selling;
    if(!selling){
      $('basis').textContent=value('deal');
      $('median').textContent=({'Переуступка':'Бюджет по месячной аренде','Аренда':'Аренда','Спрос':'Запросы покупателей и арендаторов','Бесплатно':'Бесплатные предложения'})[value('deal')];
      $('range').textContent='';
      $('tip').textContent=['Переуступка','Аренда'].includes(value('deal'))?'Для жилья фильтр цены учитывает месячную аренду без депозита и разовых платежей.':'Эти объявления не влияют на медиану продаж.';
      $('uncheck').hidden=true;$('transfer').disabled=true;return;
    }
    const selected=visible.filter(r=>picked.has(r.key));
    const base=selected.length?selected:visible;
    const {n,low,high,median}=stats(base);
    $('basis').textContent=(selected.length?'Отмеченные предложения':'Текущая выдача')+' · цен продажи: '+n;
    $('median').textContent=n?'Медиана  '+money(median):'Нет цен продажи';
    $('range').textContent=n>1?money(low)+' — '+money(high):'';
    $('tip').textContent=n<2?'Нужно хотя бы две цены':n<5?'Малая выборка · цены объявлений, не сделок':'Проверьте сходство модели, года и состояния';
    $('uncheck').hidden=!picked.size;
    $('transfer').disabled=n<2;
    $('transfer').onclick=()=>{
      if(n<2||busy()){if(busy())alert('Дождитесь окончания публикации.');return}
      const field=$('body');
      const price='Цена: '+money(median);
      if(!field.value.trim())field.value=(value('term').trim()||value('kind')||'')+'\n'+price;
      else if(!field.value.includes(price)&&confirm('Добавить цену в конец текущего черновика?'))field.value+='\n'+price;
      else if(!field.value.includes(price))return;
      field.dispatchEvent(new Event('input'));tab('workspace');field.focus();
    };
  }
  function render(){
    showPending();

    $('deal-label').hidden=value('kind')==='Жильё';
    $('engine-label').hidden=value('kind')!=='Мототранспорт';
    if($('engine-label').hidden)$('engine').value='';
    $('sub-label').hidden=value('kind')!=='Жильё';
    if($('sub-label').hidden)$('subtype').value='';
    const f=filters();
    const low=budget(f.low),high=budget(f.high);
    $('low').setAttribute('aria-invalid',String(Number.isNaN(low)));
    $('high').setAttribute('aria-invalid',String(Number.isNaN(high)));
    const inverted=low>0&&high>0&&low>high;
    $('refine').classList.toggle('has-filter',!!(f.low||f.high||f.area||f.engine||f.subtype||f.pics||f.period!=='30'||f.deal&&f.deal!=='Продажа'||$('include-closed').checked||$('hide-read').checked));
    const favorites=rows.filter(r=>saved.has(r.key));
    $('favorites-label').textContent=favorites.length?String(groupedCards(favorites).length):'';
    const section=f.likes?'stars':recent?'recent':'browse';
    $('heading').textContent=f.likes?'Избранное':recent?'История':'Объявления';
    for(const key of ['browse','stars','recent'])$(key).setAttribute('aria-pressed',String(key===section));
    for(const b of $('categories').children)b.setAttribute('aria-pressed',String(section==='browse'&&b.value===f.kind));
    $('sort').options[0].text=recent?'Недавно просмотренные':'Сначала новые';
    $('favorites-tip').hidden=!f.likes;
    visible=f.likes?favorites:recent?rows.filter(r=>seen.has(r.id)):rows.filter(r=>match(r,f)&&(!r.closed||$('include-closed').checked)&&!($('hide-read').checked&&seen.has(r.id)));
    const sort=$('sort').selectedIndex;
    if(recent&&!sort){
      const order=new Map(Array.from(seen,(id,i)=>[id,i]));
      visible.sort((a,b)=>order.get(b.id)-order.get(a.id));
    }else visible.sort((a,b)=>!sort?b.date-a.date:!a.cost?1:!b.cost?-1:(a.cost-b.cost)*(sort===1?1:-1));
    for(const key of picked)if(!visible.some(r=>r.key===key))picked.delete(key);
    calculate();
    pageCards=groupedCards(visible);
    pageFilters=f;shownCards=0;
    $('tiles').replaceChildren();$('count').textContent=pageCards.length.toLocaleString('ru-RU');
    if(!visible.length&&inverted)$('tiles').append(node('p','Нижняя граница цены больше верхней. Поменяйте значения местами.'));
    else if(!visible.length)$('tiles').append(node('p',recent?'Здесь появятся просмотренные объявления из выбранных групп.':f.likes?'В выбранных группах нет избранных объявлений. Нажмите ♡ на карточке, чтобы сохранить её.':'Нет объявлений. Проверьте группы или сбросьте фильтры.'));
    $('filters-show').textContent='Показать · '+pageCards.length;
    appendCards();
  }
  let pageCards=[],pageFilters={},shownCards=0;
  const pageSize=20;
  const moreButton=$('more');
  const pageObserver=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
    if(entries.some(e=>e.target===moreButton&&e.isIntersecting)){
      const rect=moreButton.getBoundingClientRect();
      if(rect.bottom>=0&&rect.top<=window.innerHeight+400)loadMore();
    }
  },{rootMargin:'0px 0px 400px 0px'}):null;
  function appendCards(){
    const f=pageFilters;
    const end=Math.min(limit,pageCards.length);
    const fragment=document.createDocumentFragment();
    for(const positions of pageCards.slice(shownCards,end)){
      const r=positions[0],multiple=positions.length>1;
      const el=node('article'),open=node('button',null,'open-card'),heart=node('button',positions.some(x=>saved.has(x.key))?'♥':'♡','heart');
      heart.classList.toggle('saved',positions.some(x=>saved.has(x.key)));
      heart.setAttribute('aria-label','Избранное · '+r.title);
      heart.onclick=()=>{if(positions.some(x=>saved.has(x.key)))for(const x of positions)for(const k of x.aliases)saved.delete(k);else for(const x of positions)saved.add(x.key);persist();render()};
      const values=[...new Set(positions.map(amount))];
      const header=multiple?(r.text?.split('\n').find(l=>l.trim())||r.title):r.title;
      open.append(cover(r),currencyHint(node('strong',values.slice(0,3).join(' · ')+(values.length>3?' …':'')),positions,open),node('span',header),node('small',describeItem(r),r.cat==='Мототранспорт'?'motor-info':''),node('small',r.area+' · '+new Date(r.date).toLocaleDateString('ru-RU')),node('small',r.source+(r.split?' · общее фото поста':'')));
      if(multiple)open.append(node('small','Позиций в выдаче · '+positions.length,'post-count'));
      if(r.manualPrice!==undefined&&!multiple)open.append(node('small','Цена исправлена','manual-note'));
      if(!multiple&&change(r))open.append(node('small',change(r),'delta'));
      if(!r.photos?.length)el.classList.add('text-only');
      open.onclick=()=>detail(r);
      const actions=node('details',null,'card-tools'),menu=node('summary','Действия');
      actions.append(menu);if(multiple)actions.append(button('Посмотреть позиции',()=>detail(r)));else{if(r.deal!=='Бесплатно')actions.append(priceButton(r));actions.append(editButton(r))};el.append(open,heart,actions);
      el.dataset.item=r.id;mark(el,r);
      if(!multiple&&f.kind!=='Жильё'&&!r.closed&&r.cost&&r.deal==='Продажа'){
        const label=node('label'),check=node('input');check.type='checkbox';check.checked=picked.has(r.key);
        check.onchange=()=>{check.checked?picked.add(r.key):picked.delete(r.key);calculate();$('valuation').open=!!picked.size};
        label.append(check,' Сравнить');actions.append(label);if(check.checked)actions.open=true;
      }
      fragment.append(el);
    }
    $('tiles').append(fragment);
    shownCards=end;
    moreButton.hidden=shownCards>=pageCards.length;
    // Re-arm after layout: if the new batch is small, continue filling the
    // viewport. Disconnect at the end so scrolling cannot trigger more work.
    pageObserver?.unobserve(moreButton);
    if(!moreButton.hidden)pageObserver?.observe(moreButton);
  }
  function loadMore(){
    if(moreButton.hidden||$('market').hidden||shownCards>=pageCards.length)return;
    limit=shownCards+pageSize;
    appendCards();
  }
  moreButton.onclick=loadMore;
  $('uncheck').onclick=()=>{picked.clear();render()};
  $('reset-market').onclick=()=>{reset();persist()};
  $('sources').addEventListener('change',()=>persist());
  for(const id of ['clear-all','mark-shown'])$(id).addEventListener('click',()=>persist());
  for(const el of document.querySelectorAll('.filters input,.filters select,#term,#sort,#likes,#pics,#hide-read,#include-closed'))el.oninput=()=>{if(el.id!=='sort')recent=false;if(el.id!=='likes'&&el.id!=='sort')$('likes').checked=false;limit=20;render();persist()};
  tab('account');
  async function addGroups(ids,city=activeCity()){
    if(!ids.length||!await changeCity(city))return false;
    const wanted=new Set(ids);
    $('finder-folder').value='';$('finder-name').value='';
    for(const c of $('choices').querySelectorAll('input'))if(wanted.has(c.value))c.checked=true;
    filterGroups();persist();tab('market');$('sources').open=true;
    $('info').textContent='Группы отмечены. Нажмите «Обновить объявления», чтобы загрузить сообщения.';
    $('quick-ads').focus();
    return true;
  }
  function directoryStats(){
    const stats=new Map(),records=[];
    for(const [gid,feed] of Object.entries(state.feeds)){
      stats.set(gid,{total:0,unique:0});
      for(const item of feed.items)if(!item.closed&&item.date>Date.now()-ageLimit)records.push(item);
    }
    const sources=new Map();
    for(const r of records){
      if(!sources.has(r.key))sources.set(r.key,new Set());
      sources.get(r.key).add(r.gid);
    }
    for(const r of combine(records)){
      const found=new Set(r.aliases.flatMap(k=>[...(sources.get(k)||[])]));
      for(const id of found){
        const stat=stats.get(id);
        if(stat){stat.total++;if(found.size===1)stat.unique++}
      }
    }
    return stats;
  }
  return {groups:sources,addGroups,directoryStats,selection:()=>new Set(checked()),updating:()=>running||switching,async connected(account){
    clean();owner=String(account);$('tabs').hidden=false;$('me-tab').textContent='Аккаунт';$('mode').textContent='Telegram · Нячанг';$('sources').hidden=false;$('sources').open=true;$('info').textContent='Загрузка групп…';reset();tab('market');await restore(account);
  },logout(){
    clean();$('tabs').hidden=true;$('sources').hidden=true;$('info').textContent='';reset();tab('account');
  }};
}
