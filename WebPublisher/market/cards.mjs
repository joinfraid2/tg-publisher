// Listing cards, price comparison and paging.
import {$, currencyHint, finderState, money, node, picked, saved, seen, value} from "./context.mjs";
import {stats} from "../pricing.mjs";
import {reset, tab} from "./layout.mjs";
import {button, showPending} from "./feed.mjs";
import {filters, persist} from "./city.mjs";
import {budget, groupedCards, match} from "../catalog.mjs";
import {amount, describeItem, priceButton} from "./price-edit.mjs";
import {change, cover, mark} from "./photos.mjs";
import {detail} from "./details.mjs";
import {editButton} from "./corrections.mjs";

export function calculate(){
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
  const selected=finderState.visible.filter(r=>picked.has(r.key));
  const base=selected.length?selected:finderState.visible;
  const {n,low,high,median}=stats(base);
  $('basis').textContent=(selected.length?'Отмеченные предложения':'Текущая выдача')+' · цен продажи: '+n;
  $('median').textContent=n?'Медиана  '+money(median):'Нет цен продажи';
  $('range').textContent=n>1?money(low)+' — '+money(high):'';
  $('tip').textContent=n<2?'Нужно хотя бы две цены':n<5?'Малая выборка · цены объявлений, не сделок':'Проверьте сходство модели, года и состояния';
  $('uncheck').hidden=!picked.size;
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
  finderState.limit=shownCards+pageSize;
  appendCards();
}

export function initCards(){
  moreButton.onclick=loadMore;
  $('uncheck').onclick=()=>{picked.clear();render()};
  $('reset-market').onclick=()=>{reset();persist()};
  $('sources').addEventListener('change',()=>persist());
  for(const id of ['clear-all','mark-shown'])$(id).addEventListener('click',()=>persist());
  for(const el of document.querySelectorAll('.filters input,.filters select,#term,#sort,#likes,#pics,#hide-read,#include-closed'))el.oninput=()=>{if(el.id!=='sort')finderState.recent=false;if(el.id!=='likes'&&el.id!=='sort')$('likes').checked=false;finderState.limit=20;render();persist()};
}
