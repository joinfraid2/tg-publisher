// Listing cards, price comparison and paging.
import {$, currencyHint, finderState, money, node, picked, saved, seen, value} from "./context.mjs";
import {stats} from "../pricing.mjs";
import {reset, tab} from "./layout.mjs";
import {button, showPending} from "./feed.mjs";
import {filters, persist} from "./city.mjs";
import {budget, groupedCards, match} from "../catalog.mjs";
import {cardPrice, cleanTitle, shortDate, shortMoney} from "../listing-format.mjs";
import {priceButton} from "./price-edit.mjs";
import {change, cover, mark} from "./photos.mjs";
import {detail} from "./details.mjs";
import {editButton} from "./corrections.mjs";

// The compare bar appears once sale offers are picked. The results header
// shows the median of the whole selection and can pick all offers at once.
const comparable=r=>r.cost&&r.deal==='Продажа'&&!r.closed;
export function calculate(){
  const housing=value('kind')==='Жильё';
  const selling=!housing&&value('deal')==='Продажа';
  const all=stats(finderState.visible);
  const hint=$('median-hint');
  hint.hidden=!(selling&&all.n>=2);
  if(!hint.hidden){
    hint.textContent='Медиана '+shortMoney(all.median)+' · сравнить';
    hint.title='Медиана цен продажи в выдаче: '+money(all.median)+' по '+all.n+' объявлениям. Нажмите, чтобы отметить их для сравнения.';
  }
  const selected=finderState.visible.filter(r=>picked.has(r.key));
  $('compare-bar').hidden=!selling||!selected.length;
  if($('compare-bar').hidden)return;
  const {n,low,high,median}=stats(selected);
  $('basis').textContent='Выбрано для сравнения: '+selected.length+(n!==selected.length?' · с ценой: '+n:'');
  $('median').textContent=n?'Медиана '+money(median):'Нет цен продажи';
  $('range').textContent=n>1?money(low)+' — '+money(high):'';
  $('tip').textContent=n<2?'Отметьте ещё хотя бы одно предложение.':n<5?'Малая выборка: это цены объявлений, не сделок.':'Проверьте сходство модели, года и состояния.';
  $('transfer').disabled=n<2;
  $('transfer').onclick=()=>{
    if(n<2||finderState.busy()){if(finderState.busy())alert('Дождитесь окончания публикации.');return}
    const field=$('body');
    const price='Цена: '+money(median);
    if(!field.value.trim())field.value=(value('term').trim()||value('kind')||'')+'\n'+price;
    else if(!field.value.includes(price)&&confirm('Добавить цену в конец текущего черновика?'))field.value+='\n'+price;
    else if(!field.value.includes(price))return;
    field.dispatchEvent(new Event('input'));tab('workspace');field.focus();
  };
}
export function togglePick(r,on=!picked.has(r.key)){
  if(on)picked.add(r.key);else picked.delete(r.key);
  for(const el of $('tiles').children)if(el.dataset.item===r.id){
    el.classList.toggle('picked',on);
    const b=el.querySelector('.pick');if(b)b.textContent=on?'Убрать из сравнения':'Добавить к сравнению';
  }
  calculate();
}

// Chips for every active refinement; each one clears only its own field.
const chipLabels={area:v=>v,engine:v=>$('engine').selectedOptions[0]?.text||v,subtype:v=>v,
  period:v=>v==='7'?'за 7 дней':'за сутки',deal:v=>v};
function chips(f){
  const box=$('active-filters'),list=[];
  const clear=(ids,extra)=>()=>{for(const id of ids){const el=$(id);if(el.type==='checkbox')el.checked=false;else if(el.tagName==='SELECT')el.selectedIndex=0;else el.value=''}extra?.();finderState.limit=20;render();persist()};
  if(f.term?.trim())list.push(['«'+f.term.trim()+'»',clear(['term'])]);
  if(f.kind)list.push([f.kind,clear(['kind','engine','subtype'])]);
  if(f.kind!=='Жильё'&&f.deal&&f.deal!=='Продажа')list.push([chipLabels.deal(f.deal),clear(['deal'])]);
  for(const k of ['area','engine','subtype'])if(f[k])list.push([chipLabels[k](f[k]),clear([k])]);
  const low=budget(f.low),high=budget(f.high);
  if(low>0)list.push(['от '+shortMoney(low),clear(['low'])]);
  if(high>0)list.push(['до '+shortMoney(high),clear(['high'])]);
  if(f.period&&f.period!=='30')list.push([chipLabels.period(f.period),clear(['period'])]);
  if(f.pics)list.push(['С фото',clear(['pics'])]);
  if($('include-closed').checked)list.push(['Со снятыми',clear(['include-closed'])]);
  if($('hide-read').checked)list.push(['Без просмотренных',clear(['hide-read'])]);
  box.replaceChildren(...list.map(([label,action])=>{
    const b=node('button',label+' ×','chip');b.type='button';b.setAttribute('aria-label','Убрать фильтр: '+label);b.onclick=action;return b;
  }));
  if(list.length>1){const all=node('button','Сбросить все','chip chip-reset');all.type='button';all.onclick=()=>{reset();persist()};box.append(all)}
  box.hidden=!list.length;
}
export function render(){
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
  chips(f);
  $('refine').classList.toggle('has-filter',!!(f.low||f.high||f.area||f.engine||f.subtype||f.pics||f.period!=='30'||f.deal&&f.deal!=='Продажа'||$('include-closed').checked||$('hide-read').checked));
  const favorites=finderState.rows.filter(r=>saved.has(r.key));
  $('favorites-label').textContent=favorites.length?String(groupedCards(favorites).length):'';
  const section=f.likes?'stars':finderState.recent?'recent':'browse';
  $('heading').textContent=f.likes?'Избранное':finderState.recent?'История':'Объявления';
  for(const key of ['browse','stars','recent'])$(key).setAttribute('aria-pressed',String(key===section));
  for(const b of $('categories').children)b.setAttribute('aria-pressed',String(section==='browse'&&b.value===f.kind));
  $('sort').options[0].text=finderState.recent?'Недавно просмотренные':'Сначала новые';
  $('favorites-tip').hidden=!f.likes;
  finderState.visible=f.likes?favorites:finderState.recent?finderState.rows.filter(r=>seen.has(r.id)):finderState.rows.filter(r=>match(r,f)&&(!r.closed||$('include-closed').checked)&&!($('hide-read').checked&&seen.has(r.id)));
  const sort=$('sort').selectedIndex;
  if(finderState.recent&&!sort){
    const order=new Map(Array.from(seen,(id,i)=>[id,i]));
    finderState.visible.sort((a,b)=>order.get(b.id)-order.get(a.id));
  }else finderState.visible.sort((a,b)=>!sort?b.date-a.date:!a.cost?1:!b.cost?-1:(a.cost-b.cost)*(sort===1?1:-1));
  for(const key of picked)if(!finderState.visible.some(r=>r.key===key))picked.delete(key);
  calculate();
  pageCards=groupedCards(finderState.visible);
  pageFilters=f;shownCards=0;
  $('tiles').replaceChildren();$('count').textContent=pageCards.length.toLocaleString('ru-RU');
  if(!finderState.visible.length&&inverted)$('tiles').append(node('p','Нижняя граница цены больше верхней. Поменяйте значения местами.'));
  else if(!finderState.visible.length)$('tiles').append(node('p',finderState.recent?'Здесь появятся просмотренные объявления из выбранных групп.':f.likes?'В выбранных группах нет избранных объявлений. Нажмите ♡ на карточке, чтобы сохранить её.':'Нет объявлений. Проверьте группы или сбросьте фильтры.'));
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
  const end=Math.min(finderState.limit,pageCards.length);
  const fragment=document.createDocumentFragment();
  for(const positions of pageCards.slice(shownCards,end)){
    const r=positions[0],multiple=positions.length>1;
    const el=node('article'),open=node('button',null,'open-card'),heart=node('button',positions.some(x=>saved.has(x.key))?'♥':'♡','heart');
    heart.classList.toggle('saved',positions.some(x=>saved.has(x.key)));
    heart.setAttribute('aria-label','Избранное · '+r.title);
    heart.onclick=()=>{if(positions.some(x=>saved.has(x.key)))for(const x of positions)for(const k of x.aliases)saved.delete(k);else for(const x of positions)saved.add(x.key);persist();render()};
    // Card: photo, price, title, category, place and date.
    const prices=positions.map(cardPrice),texts=[...new Set(prices.map(p=>p.text))];
    const price=node('strong',null,'card-price');
    price.append(texts.slice(0,2).join(' · ')+(texts.length>2?' …':''));
    if(!multiple&&prices[0].note)price.append(node('span',prices[0].note,'price-note'));
    const heading=multiple?(r.text?.split('\n').find(l=>l.trim())||r.title):r.title;
    const title=node('span',cleanTitle(heading),'card-title');title.title=heading;
    const kind=[r.cat,r.subtype,r.cat==='Мототранспорт'&&r.cc?r.cc.toLocaleString('ru')+' см³':'',r.deal!=='Продажа'?r.deal:''].filter(Boolean).join(' · ');
    const place=[r.area!=='Район не указан'?r.area:'',shortDate(r.date),r.source].filter(Boolean).join(' · ');
    const body=node('div',null,'card-body');
    body.append(currencyHint(price,positions,open),title,node('small',kind,'card-kind'),node('small',place,'card-place'));
    const badges=node('div',null,'card-badges');
    if(multiple)badges.append(node('span','Позиций: '+positions.length,'badge'));
    if(r.manualPrice!==undefined&&!multiple)badges.append(node('span','Цена исправлена','badge'));
    if(!multiple&&change(r))badges.append(node('span',change(r),'badge delta'));
    if(r.split)badges.append(node('span','Общее фото поста','badge'));
    if(badges.children.length)body.append(badges);
    if(r.photos?.length)open.append(cover(r));else el.classList.add('text-only');
    open.append(body);
    open.onclick=()=>detail(r);
    // Rare actions live in a small menu next to the heart.
    const actions=node('details',null,'card-tools'),menu=node('summary','⋯');
    menu.setAttribute('aria-label','Действия · '+r.title);menu.title='Действия';
    const list=node('div',null,'card-menu');
    if(multiple)list.append(button('Посмотреть позиции',()=>detail(r)));
    else{if(r.deal!=='Бесплатно')list.append(priceButton(r));list.append(editButton(r))}
    if(!multiple&&f.kind!=='Жильё'&&comparable(r)){
      const pick=button(picked.has(r.key)?'Убрать из сравнения':'Добавить к сравнению',()=>togglePick(r));
      pick.className='pick';list.append(pick);
      el.classList.toggle('picked',picked.has(r.key));
    }
    list.addEventListener('click',()=>{actions.open=false});
    actions.append(menu,list);
    el.append(open,heart,actions);
    el.dataset.item=r.id;mark(el,r);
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
  finderState.limit=shownCards+pageSize;
  appendCards();
}

export function initCards(){
  moreButton.onclick=loadMore;
  $('median-hint').onclick=()=>{for(const r of finderState.visible)if(comparable(r))picked.add(r.key);render()};
  // One open card menu at a time; a click elsewhere closes it.
  document.addEventListener('click',e=>{for(const d of document.querySelectorAll('.card-tools[open]'))if(!d.contains(e.target))d.open=false});
  $('uncheck').onclick=()=>{picked.clear();render()};
  $('reset-market').onclick=()=>{reset();persist()};
  $('sources').addEventListener('change',()=>persist());
  for(const id of ['clear-all','mark-shown'])$(id).addEventListener('click',()=>persist());
  for(const el of document.querySelectorAll('.filters input,.filters select,#term,#sort,#likes,#pics,#hide-read,#include-closed'))el.oninput=()=>{if(el.id!=='sort')finderState.recent=false;if(el.id!=='likes'&&el.id!=='sort')$('likes').checked=false;finderState.limit=20;render();persist()};
}
