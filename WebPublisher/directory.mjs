import entries from './groups.json' with {type:'json'};
export const catalog=entries;
export const cities=[...new Set(catalog.map(e=>e.city))];
export const defaultCity='Нячанг';
export function cityGroups(city){return catalog.filter(e=>e.city===city)}
export function fillCities(select){
  select.replaceChildren(...cities.map(city=>new Option(city,city)));
}
export function linkGroups(groups){
  const known=new Map();
  for(const g of groups)for(const name of g.names||[])if(name)known.set(name.toLowerCase(),g);
  return catalog.map(entry=>({...entry,group:known.get(entry.user.toLowerCase())}));
}
export function proposal(input,city,topic){
  const user=input.trim().match(/^(?:@|(?:https?:\/\/)?t\.me\/)([a-z][a-z0-9_]{4,31})\/?$/i)?.[1];
  if(!user||/^(?:joinchat|share|proxy|socks|login|addstickers|addemoji|boost|invoice|contact|addlist|.*bot)$/i.test(user))
    return {error:'Укажите публичный @адрес группы или ссылку t.me без приглашения и номера сообщения.'};
  const existing=catalog.find(e=>e.user.toLowerCase()===user.toLowerCase());
  if(existing)return {error:'Группа уже в каталоге · '+existing.city+' · '+existing.title};
  const address='https://t.me/'+user;
  const params=new URLSearchParams({title:'Группа для каталога · '+city+' · '+user,
    body:['Город — '+city,'Тематика — '+topic,'Группа — '+address].join('\n\n')});
  return {address,url:'https://github.com/joinfraid2/tg-publisher/issues/new?'+params};
}
function setupSuggestion($,city){
  const dialog=$('suggest'),input=$('suggest-link'),place=$('suggest-city'),topic=$('suggest-topic'),send=$('suggest-send');
  fillCities(place);
  function preview(){
    const result=proposal(input.value,place.value,topic.value);
    $('suggest-status').textContent=input.value.trim()?result.error||result.address:'';
    send.hidden=!result.url;
    if(result.url)send.href=result.url;
    else send.removeAttribute('href');
  }
  $('suggest-open').onclick=()=>{
    place.value=city.value;topic.selectedIndex=0;input.value='';preview();dialog.showModal();input.focus();
  };
  input.oninput=place.onchange=topic.onchange=preview;
  $('suggest-close').onclick=()=>dialog.close();
  dialog.onclose=()=>{input.value='';preview()};
}
export function setupDirectory({session,refresh,add,save}){
  const $=id=>document.getElementById(id);
  const box=$('directory'),note=$('dir-note'),list=$('dir-list'),filter=$('dir-filter');
  const chosen=new Set();
  let rows=[],working=false;
  const city=$('dir-city');
  fillCities(city);setupSuggestion($,city);
  function resetSelection(){
    chosen.clear();note.textContent='';$('dir-search').value='';
    filter.options.length=2;filter.value='';
    for(const tag of new Set(cityGroups(city.value).flatMap(e=>e.tags)))filter.add(new Option(tag,tag));
  }
  const element=(type,str)=>{const el=document.createElement(type);el.textContent=str;return el};
  const canUse=e=>!!e.group&&!e.group.protectedContent;
  function selected(){return rows.filter(e=>chosen.has(e.user)&&canUse(e))}
  function update(){
    city.disabled=working;
    const n=selected().length;
    $('dir-add').disabled=!n||working;
    $('dir-add').textContent=(city.value===$('finder-city').value?'Добавить в Finder':'Перейти в «'+city.value+'» и добавить')+' · '+n;
    const count=selected().filter(e=>e.sets).length;
    $('dir-save').disabled=!count||working;
    $('dir-save').textContent='Создать набор Publisher · '+count;
    $('dir-clear').disabled=!n||working;
  }
  function render(){
    const {groups,logged,stats,ids}=session();
    rows=linkGroups(groups).filter(e=>e.city===city.value);
    const q=$('dir-search').value.trim().toLowerCase().replace(/^@/,'');
    const result=rows.filter(e=>(!filter.value||(filter.value==='start'?e.start:e.tags.includes(filter.value)))&&
      [e.title,e.user,e.tags.join(' '),e.note].join(' ').toLowerCase().includes(q));
    list.replaceChildren();
    $('dir-count').textContent='Найдено '+result.length+' из '+rows.length;
    $('dir-actions').hidden=$('dir-refresh').hidden=!logged;
    $('dir-pick').disabled=working||!result.some(canUse);
    $('dir-refresh').disabled=working;
    $('dir-help').textContent=logged?'После вступления в Telegram нажмите «Обновить мои группы». Отметьте доступные чаты. Для Publisher доступны только отмеченные в каталоге площадки частных объявлений. Перед публикацией проверьте правила.':
      'Откройте подходящие чаты и вступите в них в Telegram. Затем войдите в приложение и вернитесь сюда, чтобы добавить группы в Finder.';
    for(const e of result){
      const g=e.group,card=element('article',''),heading=element('label',''),name=element('strong',e.title);
      if(canUse(e)){
        const check=element('input','');check.type='checkbox';check.checked=chosen.has(e.user);check.disabled=working;
        check.onchange=()=>{check.checked?chosen.add(e.user):chosen.delete(e.user);update()};
        heading.append(check);
      }
      heading.append(name);
      const meta=element('small',e.tags.join(' · ')+(e.start?' · Для старта':''));
      const link=element('a','@'+e.user+' ↗');link.href='https://t.me/'+e.user;link.target='_blank';link.rel='noopener noreferrer';
      const status=g?(g.protectedContent?'Защищённый чат':city.value===$('finder-city').value&&ids.has(g.id)?'✓ В Finder':'✓ Уже в группе'):'Открыть в Telegram';
      const state=element('b',status+(g?.members?' · '+g.members.toLocaleString('ru')+' участников':''));
      card.append(meta,heading,element('p',e.note),state,link);
      if(canUse(e)&&e.sets)card.append(element('small','Доступно для набора Publisher'));
      const stat=g&&stats.get(g.id);
      if(stat)card.append(element('small','В базе за 30 дней · '+stat.total+' объявл. · только здесь '+stat.unique));
      list.append(card);
    }
    if(!result.length)list.append(element('p','Ничего не найдено. Измените запрос или выберите «Все группы».'));
    $('dir-pick').onclick=()=>{for(const e of result)if(canUse(e))chosen.add(e.user);render()};
    update();
  }
  function open(){
    if(session().blocked)return;
    if(session().logged)city.value=$('finder-city').value;
    resetSelection();render();box.showModal();box.scrollTop=0;
  }
  $('dir-open').onclick=$('dir-find').onclick=open;
  city.onchange=()=>{resetSelection();render();list.scrollTop=0};
  $('dir-close').onclick=()=>box.close();
  $('dir-search').oninput=filter.onchange=render;
  $('dir-clear').onclick=()=>{chosen.clear();render()};
  $('dir-refresh').onclick=async()=>{
    if(working||session().blocked)return;
    working=true;note.textContent='Сверяем группы с Telegram…';render();
    try{note.textContent=await refresh()?'Группы обновлены.':'Не удалось обновить группы. Попробуйте ещё раз.'}
    finally{working=false;render()}
  };
  $('dir-add').onclick=async()=>{
    if(working||session().blocked)return;
    const ids=selected().map(e=>e.group.id);
    working=true;update();
    try{
      if(await add(ids,city.value)){box.close();chosen.clear()}
      else note.textContent='Дождитесь завершения загрузки и повторите.';
    }finally{working=false;update()}
  };
  $('dir-save').onclick=async()=>{
    if(working||session().blocked)return;
    const ids=[...new Set(selected().filter(e=>e.sets).map(e=>e.group.id))];
    if(!ids.length)return;
    working=true;render();
    try{note.textContent=await save(ids,city.value)}finally{working=false;render()}
  };
  return ()=>{$('suggest').close();city.value=defaultCity;chosen.clear();box.close();list.replaceChildren();note.textContent='';$('dir-search').value='';filter.value=''};
}
