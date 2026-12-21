// Listing details: gallery, similar items, checks and estimates.
import {$, currencyHint, finderState, money, node, picked, saved} from "./context.mjs";
import {button} from "./feed.mjs";
import {amount, priceButton} from "./price-edit.mjs";
import {authorKnown, bySeller, estimate, saleMark, similar} from "../insights.mjs";
import {parse} from "../pricing.mjs";
import {persist} from "./city.mjs";
import {render, togglePick} from "./cards.mjs";
import {recognize} from "../recognize.mjs";
import {picture, readItem} from "./photos.mjs";
import {enableSwipe} from "../swipe.mjs";
import {cleanTitle} from "../listing-format.mjs";
import {editButton} from "./corrections.mjs";

const detailTrail=[];
// Builds the interactive parts of the details view and returns them, so the
// view decides the order: main actions first, rare ones under "Ещё".
function inspect(item,content,frame){
  const tools=node('div',null,'detail-actions'),more=node('div',null,'detail-more-list'),out=node('div',null,'photo-result'),related=node('div',null,'related');
  const inquiry=node('div',null,'availability');
  inquiry.setAttribute('role','status');
  inquiry.append(node('strong',item.closed?'Пометка автора · '+item.closed:'Наличие не подтверждено'));
  if(!item.closed)inquiry.append(node('span','Уточните у продавца.'));
  const candidates=finderState.pending||finderState.rows;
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
    if(Date.now()<finderState.until||finderState.running){inquiry.textContent='Дождитесь окончания загрузки или паузы Telegram.';return}
    const g=finderState.groups.find(g=>g.id===item.gid);
    if(!g)return;
    const gen=finderState.version;
    check.disabled=true;inquiry.textContent='Проверяем исходное сообщение…';
    try{
      const messages=await finderState.client().getMessages(g.peer,{ids:[item.mid]});
      if(gen!==finderState.version){inquiry.textContent='Повторите проверку после обновления.';return}
      const msg=messages.find(m=>m?.id===item.mid);
      if(!msg?.message||msg.noforwards){inquiry.textContent='Исходный текст недоступен. Причина неизвестна.';return}
      const source=msg.message.trim();
      const parsed=parse({...item,text:source});
      const updated=item.split?parsed.find(x=>x.split&&x.title===item.title):null;
      if((item.split&&!updated)||(!item.split&&parsed.some(x=>x.split))){
        inquiry.textContent='Состав общего поста изменился. Проверьте его в Telegram.';return;
      }
      const closed=saleMark(updated?.line||source);
      for(const r of [...(finderState.state.feeds[item.gid]?.items||[]),...finderState.rows,...(finderState.pending||[]),item]){
        if(r.pid===item.pid&&r.index===item.index)r.closed=closed;
      }
      inquiry.textContent=closed?'Автор отметил в сообщении · '+closed:
        'Явной пометки о продаже нет. Наличие уточните у автора.';
      if(source!==item.text.trim())inquiry.append(node('p','Обновлённый текст из Telegram'),node('p',source));
      persist(true);
      if($('details').open)refreshAfterDetail=true;else render();
    }catch(e){
      if(gen!==finderState.version||finderState.authLost(e))return;
      if(e.seconds)finderState.until=Date.now()+e.seconds*1000;
      inquiry.textContent='Проверка не удалась. Статус неизвестен.';
    }finally{check.disabled=false}
  });
  more.append(check);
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
    more.append(b);
  }
  const valuation=estimate(item,candidates);
  let panel=null;
  if(!item.closed&&item.deal==='Продажа'&&item.cost&&['Мототранспорт','Электроника'].includes(item.cat)){
    panel=node('div',null,'market-estimate');
    if(valuation?.median&&!valuation.wide){
      const {delta,n,peers,median}=valuation;
      panel.append(node('strong','Медиана предложений · '+money(median)),
        node('p',delta?'Цена на '+Math.abs(delta)+'% '+(delta<0?'ниже':'выше')+' медианы.':'Цена близка к медиане.'),
        node('small','Выборка за 30 дней по выбранным группам. Цены из объявлений, состояние может отличаться.'),
        button('Сравнить предложения · '+n,()=>show('В расчёте',peers)));
    }else panel.textContent=valuation?.wide?'Цены слишком сильно отличаются для оценки.':
      valuation?'Для оценки нужно 5 других продавцов с похожей моделью. Найдено '+valuation.n+'.':'Для оценки недостаточно данных о модели и характеристиках.';
  }
  return {tools,more,out,inquiry,related,panel,show};
}
let refreshAfterDetail=false;

// Large photo with arrows, counter and a strip of thumbnails.
function albumView(item,frame,content){
  const total=item.photos?.length||0;
  const gallery=node('div',null,'ad-gallery');
  gallery.setAttribute('role','group');
  gallery.setAttribute('aria-label','Фотографии объявления');
  let image=picture(item,frame.photo,true);
  if(total<2){gallery.append(image);return gallery}
  const counter=node('span',null,'ad-counter');
  counter.setAttribute('aria-live','polite');
  const thumbs=node('div',null,'ad-thumbs');
  function update(){
    counter.textContent=(frame.photo+1)+' / '+total;
    [...thumbs.children].forEach((t,i)=>t.setAttribute('aria-current',String(i===frame.photo)));
  }
  function show(index){
    finderState.currentPhoto=frame.photo=(index+total)%total;
    const next=picture(item,finderState.currentPhoto,true);
    image.replaceWith(next);image=next;
    const note=content.querySelector('.photo-result');
    if(note)note.textContent='';
    update();
  }
  const move=step=>show(frame.photo+step);
  gallery.append(image,counter);
  for(const step of [-1,1]){
    const arrow=button('',()=>move(step));
    arrow.className=step<0?'ad-prev':'ad-next';
    arrow.setAttribute('aria-label',step<0?'Предыдущее фото':'Следующее фото');
    gallery.append(arrow);
  }
  for(let i=0;i<total;i++){
    const t=button('',()=>show(i));
    t.className='ad-thumb';t.setAttribute('aria-label','Фото '+(i+1));
    t.append(picture(item,i));
    thumbs.append(t);
  }
  enableSwipe(gallery,move);
  update();
  const wrap=node('div',null,'ad-media');
  wrap.append(gallery,thumbs);
  return wrap;
}

// Seller text: long posts are folded to a few lines with a toggle.
function sellerText(item){
  const box=node('section',null,'detail-text');
  box.append(node('h3','Описание'));
  if(item.split)box.append(node('p',item.line,'detail-note'),node('p','Фото относятся ко всему посту. Продавец перечислил несколько товаров.','detail-note'));
  const text=node('p',item.text,'seller-text');
  box.append(text);
  if(item.text.length>360||item.text.split('\n').length>7){
    text.classList.add('folded');
    const toggle=button('Показать полностью',()=>{
      const open=text.classList.toggle('folded');
      toggle.textContent=open?'Показать полностью':'Свернуть';
    });
    toggle.className='text-toggle';
    box.append(toggle);
  }
  box.append(node('small','Источник · '+item.source,'seller-source'));
  return box;
}

export function detail(item,frame={photo:0}){
  finderState.currentPhoto=frame.photo;
  if(!$('details').open)detailTrail.length=0;
  $('back-detail').hidden=!detailTrail.length;
  if(!frame.list&&!frame.restoring)readItem(item);
  $('detail-title').textContent=cleanTitle(item.title);
  const content=$('detail-content');
  content.replaceChildren();
  const layout=node('div',null,'detail-layout'+(item.photos?.length?'':' no-media'));
  if(item.photos?.length)layout.append(albumView(item,frame,content));
  // Price, facts and the main actions next to the photos.
  const info=node('div',null,'detail-info');
  const head=node('section',null,'detail-head');
  head.append(currencyHint(node('h2',amount(item),'detail-price'),[item]));
  const facts=node('div',null,'detail-facts');
  for(const fact of [item.cat,item.subtype,item.cat==='Мототранспорт'&&item.cc?item.cc.toLocaleString('ru')+' см³':'',item.deal,
    item.area!=='Район не указан'?item.area:'',new Date(item.date).toLocaleDateString('ru-RU',{day:'numeric',month:'long'})].filter(Boolean))facts.append(node('span',fact,'fact'));
  if(item.closed)facts.prepend(node('span',item.closed,'fact fact-closed'));
  if(item.edited)facts.append(node('span','исправлено','fact'));
  head.append(facts);
  const extra=[item.deposit?'Депозит · '+money(item.deposit):'',item.fee?'Плата за переуступку · '+money(item.fee):''].filter(Boolean);
  if(extra.length)head.append(node('p',extra.join(' · '),'detail-extra'));
  if(item.hint?.usd)head.append(node('p','Цена указана в долларах: '+item.hint.raw+'. Сумма в донгах приблизительная, по справочному курсу ЦБ РФ. Она не участвует в фильтре цены и статистике.','detail-note'));
  else if(item.hint)head.append(node('p','Разрядность цены неясна. Это предположение. Уточните цену у продавца. Оценка не участвует в фильтре цены и статистике.','detail-note'));
  if(item.prices?.length>1)head.append(node('p','В посте несколько сумм. Проверьте их в тексте. В медиану они не включены.','detail-note'));
  if(item.history?.length>1&&!item.edited&&item.manualPrice===undefined)head.append(node('p','История цен\n'+item.history.map(h=>new Date(h.date).toLocaleDateString('ru-RU')+' · '+money(h.cost)).join('\n'),'detail-history'));
  info.append(head);
  const parts=inspect(item,content,frame);
  const main=node('div',null,'detail-main');
  if(item.link){
    const a=node('a','Открыть в Telegram ↗','button primary');a.href=item.link;a.target='_blank';a.rel='noopener noreferrer';
    main.append(a);
  }
  const isSaved=()=>item.aliases?.some(k=>saved.has(k))||saved.has(item.key);
  const fav=button('',()=>{
    if(isSaved())for(const k of item.aliases||[item.key])saved.delete(k);else saved.add(item.key);
    persist();paintFav();refreshAfterDetail=true;
  });
  fav.className='fav-toggle';
  const paintFav=()=>{fav.textContent=isSaved()?'♥ В избранном':'♡ В избранное';fav.setAttribute('aria-pressed',String(isSaved()))};
  paintFav();
  main.append(fav);
  info.append(main,parts.tools);
  if(parts.panel)info.append(parts.panel);
  info.append(parts.inquiry,sellerText(item));
  layout.append(info);
  content.append(layout,parts.related);
  const siblings=(finderState.pending||finderState.rows).filter(r=>r.pid===item.pid);
  if(siblings.length>1){
    const positions=node('section',null,'post-positions');
    positions.append(node('h3','Позиции в объявлении · '+siblings.length));
    for(const r of siblings){
      const b=button('',()=>detail(r,{photo:finderState.currentPhoto,restoring:false}));
      b.className='post-position';
      b.setAttribute('aria-current',String(r.key===item.key));
      b.append(node('span',r.title),currencyHint(node('strong',amount(r)),[r],b));
      positions.append(b);
      if(finderState.visible.includes(r)&&r.cost&&r.deal==='Продажа'&&!r.closed){
        const label=node('label'),check=node('input');check.type='checkbox';check.checked=picked.has(r.key);
        check.onchange=()=>togglePick(r,check.checked);
        label.append(check,' Сравнить');positions.append(label);
      }
    }
    content.append(positions);
  }
  // Rare actions: check the source, recognise the photo, correct price or category.
  const more=node('details',null,'detail-more'),summary=node('summary','Ещё действия');
  if(item.deal!=='Бесплатно')parts.more.append(priceButton(item));
  parts.more.append(editButton(item));
  more.append(summary,parts.more);
  if(item.photos?.length)more.append(node('small','Распознавание фото идёт на устройстве. При первом запуске загрузится модель, около 7 МБ.','hint'));
  content.append(more,parts.out);
  if(frame.list)parts.show(frame.title,frame.list);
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

export function initDetails(){
  $('details').addEventListener('close',()=>{
    detailTrail.length=0;
    if(refreshAfterDetail||$('hide-read').checked)render();
    refreshAfterDetail=false;
  });
  $('back-detail').onclick=()=>{
    const previous=detailTrail.pop();
    if(previous)detail(previous.item,previous);
  };
  $('details').addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||
      e.target.closest('input,textarea,select,[contenteditable]'))return;
    const side=e.key==='ArrowLeft'?'.ad-prev':e.key==='ArrowRight'?'.ad-next':null;
    const arrow=side&&$('detail-content').querySelector(side);
    if(arrow){e.preventDefault();arrow.click()}
  });
  detailsDialog.addEventListener('pointerdown', event => {
    startedOutside = event.button === 0 && onBackdrop(event);
  });
  detailsDialog.addEventListener('click', event => {
    if (startedOutside && onBackdrop(event)) detailsDialog.close();
    startedOutside = false;
  });
  $('close-detail').onclick=()=>$('details').close();
}
