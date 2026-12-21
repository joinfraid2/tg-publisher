// Group selection, load report and loading messages from Telegram.
import {$, finderState, node, value} from "./context.mjs";
import {activeCity, checked, citySelect, persist} from "./city.mjs";
import {ageLimit, fetchFeed, loadMode} from "../catalog.mjs";
import {beginProgress, loading} from "../progress.mjs";
import {linkGroups} from "../directory.mjs";
import {rebuild, schedule, tick} from "./feed.mjs";

export function showReport(){
  const list=$('report-list'),report=finderState.state.report;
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

function depthHint(){
  const d=Number(value('depth'));
  const ids=checked(),expand=ids.some(id=>loadMode(finderState.state.feeds[id],d,false)==='Проверка глубины');
  $('depth-hint').textContent='До '+d+' сообщений на группу за 30 дней. '+(expand?
    'Следующее ручное обновление проверит историю по новому лимиту.':
    'После первой загрузки проверяются только новые сообщения. Для повторной проверки старых нажмите «Перечитать историю».');
}

export function filterGroups(){
  const folder=finderState.folders.find(f=>f.id===value('finder-folder'));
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

// Keep shortcuts in sync with the existing progress and publication controls.
// One place decides which loading controls are available.
export function refreshState(){
  const loadingNow=loading(),publishing=finderState.busy()||$('reload').disabled;
  citySelect.disabled=!finderState.ready||finderState.switching||finderState.running||loadingNow||publishing;
  $('dir-find').disabled=finderState.switching||finderState.running||loadingNow;
  $('quick-groups').disabled=finderState.switching||finderState.running||loadingNow||publishing;
  $('quick-ads').disabled=finderState.switching||finderState.running||loadingNow;
  $('quick-ads').textContent=finderState.running?'Обновляем объявления…':'Обновить объявления';
}

// The Publisher list shares the same group load; follow its button state.

export async function sources(list,available=[]){
  finderState.folders=available;
  const prior=finderState.ready?value('finder-folder'):finderState.state.folder;
  $('finder-folder').replaceChildren(new Option('Все группы',''),...finderState.folders.map(f=>new Option(f.title,f.id)));
  if(finderState.folders.some(f=>f.id===prior))$('finder-folder').value=prior;
  const ids=new Set(finderState.ready?checked():finderState.state.ids);
  const known=new Map(linkGroups(list).filter(e=>e.group).map(e=>[e.group.id,e.city]));
  // Migrate pre-city selections by public @username. Unknown/private chats
  // remain available for manual selection in any city.
  for(const id of ids){
    const other=known.get(id);
    if(!other||other===activeCity())continue;
    const profile=((finderState.state.profiles??={})[other]??={ids:[]});
    if(!profile.ids.includes(id))profile.ids.push(id);
  }
  finderState.groups=list;
  $('choices').replaceChildren();
  for(const g of list){
    if(known.has(g.id)&&known.get(g.id)!==activeCity())continue;
    const l=node('label'),c=node('input');c.type='checkbox';c.value=g.id;c.checked=ids.has(g.id);
    l.append(c,' '+g.title);$('choices').append(l);
  }
  filterGroups();
  for(const [id,feed] of Object.entries(finderState.state.feeds)){
    if(!finderState.groups.some(g=>g.id===id))delete finderState.state.feeds[id];
    else feed.items=feed.items.filter(r=>r.date>Date.now()-ageLimit);
  }
  const gen=finderState.version;
  finderState.ready=true;refreshState();
  await rebuild(checked(),gen);
  if(!finderState.ready||gen!==finderState.version)return;
  persist(true);schedule();
  if(finderState.rows.length)$('sources').open=false;
  if(!checked().length){
    $('info').textContent=activeCity()+' · Откройте «Каталог групп» или отметьте свои группы для поиска.';
    return;
  }
  $('info').textContent=finderState.rows.length?'Из локальной базы: '+finderState.rows.length+' · Нажмите «Обновить объявления», чтобы проверить новые сообщения.':list.length?'До 30 дней истории. Загрузятся все отмеченные группы, включая скрытые фильтром.':'Доступных групп нет.';
}

export async function sync(full,background=false){
  if(finderState.switching||finderState.running||loading()||!finderState.ready)return;
  const ids=checked(),chosen=finderState.groups.filter(g=>ids.includes(g.id));
  if(!chosen.length){$('info').textContent='Сначала выберите группы.';return}
  if(finderState.busy()||Date.now()<finderState.until){$('info').textContent=finderState.busy()?'Дождитесь окончания публикации.':'Пауза Telegram до '+new Date(finderState.until).toLocaleTimeString();return}
  const depth=Number(value('depth')),gen=++finderState.version,api=finderState.client(),fresh=new Set();
  finderState.running=true;refreshState();tick();
  const progress=background?null:beginProgress('Загружаем объявления');
  $('sources').querySelectorAll('input,select,#mark-shown,#clear-all').forEach(x=>x.disabled=true);
  if(!background)$('info').textContent='Загружаем объявления…';
  $('refresh-all').disabled=true;
  const audit={at:Date.now(),auto:background,depth,groups:chosen.map(g=>({name:g.title,mode:loadMode(finderState.state.feeds[g.id],depth,full,background),reason:'Не проверена',read:0}))};
  let completed=0,successful=0,total=0,more=false;
  const report=g=>progress?.update('Группа '+(completed+1)+' из '+chosen.length,g.title+' · '+audit.groups[completed].mode+' · '+audit.groups[completed].read+' из '+depth,completed,chosen.length);
  try{
    finderState.priorKeys=new Set(Object.values(finderState.state.feeds).flatMap(g=>g.items.map(r=>r.key)));
    for(const g of chosen){
      if(gen!==finderState.version)return;
      const entry=audit.groups[completed];report(g);
      const old=finderState.state.feeds[g.id];
      try{
        const result=await fetchFeed(api,g,old,depth,full,count=>{
          if(gen!==finderState.version)return false;
          total++;entry.read=count;
          if(count===1||count%20===0)report(g);
          return true;
        },background);
        entry.reason=result.reason;entry.parsed=result.parsed;
        if(gen!==finderState.version)return;
        if(old)for(const item of result.items)if(item.mid>old.cursor)fresh.add(item.pid);
        finderState.state.feeds[g.id]=result;
        more||=result.more;
        successful++;
      }catch(e){
        if(gen!==finderState.version)return;
        if(finderState.authLost(e))return;
        entry.reason=e.seconds?'Пауза Telegram':'Ошибка загрузки, сохранены прежние данные';
        if(e.seconds){finderState.until=Date.now()+e.seconds*1000;break}
      }
      completed++;
    }
    if(gen!==finderState.version)return;
    progress?.update('Обрабатываем объявления','Проверено сообщений: '+total);
    if(!background){$('fix').close();$('details').close();finderState.limit=20;}
    if(!background||fresh.size)await rebuild(ids,gen,fresh,background);
    if(gen!==finderState.version)return;
    finderState.state.report=audit;showReport();
    if(successful)finderState.state.lastSync=Date.now();
    persist(true);
    const warning=successful!==chosen.length;
    // Short summary for people; per-group details stay in the load report.
    const note=['Объявлений: '+(finderState.pending||finderState.rows).length,
      'групп: '+successful+(successful===chosen.length?'':' из '+chosen.length),
      finderState.until>Date.now()?'пауза Telegram до '+new Date(finderState.until).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}):'',
      more?'загружены не все сообщения, обновите ещё раз':'',
      warning?'часть групп не загрузилась, показаны прежние данные':''].filter(Boolean).join(' · ');
    if(!background||warning)$('info').textContent=warning||more?note:'';
    if(!background&&!warning)$('sources').open=false;
    progress?.finish(warning?'Загрузка с пропусками':'Объявления загружены',note,warning);
  }catch{
    if(gen!==finderState.version)return;
    $('info').textContent='Загрузка прервалась. Повторите попытку.';
    progress?.finish('Не удалось завершить загрузку',$('info').textContent,true);
  }finally{if(gen===finderState.version){
    $('sources').querySelectorAll('input,select,#mark-shown,#clear-all').forEach(x=>x.disabled=false);
    finderState.running=false;refreshState();filterGroups();$('refresh-all').disabled=false;schedule();
  }}
}

export function initSources(){
  $('report-open').onclick=()=>{showReport();$('read-report').showModal()};
  $('depth').onchange=depthHint;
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
  document.addEventListener('tgma-progress',refreshState);
  new MutationObserver(refreshState).observe($('reload'),{attributes:true,attributeFilter:['disabled']});
  $('quick-groups').onclick=()=>{if(!finderState.running&&!loading())finderState.refreshGroups()};
  $('quick-ads').onclick=()=>{
    if(!checked().length||!finderState.ready){
      $('sources').open=true;
      $('info').textContent=finderState.ready?'Сначала выберите группы.':'Сначала обновите список групп.';
      $('finder-folder').focus();
      return;
    }
    sync(false);
  };
  $('refresh-all').onclick=()=>sync(true);
}
