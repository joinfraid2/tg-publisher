import {fallbackRates,validRates,convertVnd,quoteAmounts} from './rates.mjs';
const amount=n=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0}).format(n);
const dollars=n=>new Intl.NumberFormat('ru-RU',{minimumFractionDigits:n<100?2:0,maximumFractionDigits:n<100?2:0}).format(n);
export function createCurrencyHints(){
  let rates=fallbackRates,requestedAt=0,request=null,active=null,sticky=false,focus=null;
  try{
    const last=JSON.parse(localStorage.getItem('tgma.public-rates'));
    if(validRates(last)&&last.date>=rates.date)rates=last;
  }catch{}
  const popup=document.createElement('div');
  popup.className='currency-tooltip';popup.id='currency-tooltip';
  popup.setAttribute('role','tooltip');popup.hidden=true;
  if(typeof popup.showPopover==='function')popup.setAttribute('popover','manual');
  function hide(){
    if(!active)return;
    if(typeof popup.hidePopover==='function'&&popup.matches(':popover-open'))popup.hidePopover();
    popup.hidden=true;
    if(focus?.getAttribute('aria-describedby')===popup.id)focus.removeAttribute('aria-describedby');
    active=null;focus=null;sticky=false;
  }
  function render(){
    if(!active)return;
    popup.replaceChildren();
    const make=(tag,value,cls)=>{const el=document.createElement(tag);el.textContent=value;if(cls)el.className=cls;return el};
    popup.append(make('small','Примерная стоимость','currency-caption'));
    for(const p of active.prices.slice(0,5)){
      const v=convertVnd(p.vnd,rates);
      if(!v)continue;
      if(active.prices.length>1||p.estimated||p.unit)
        popup.append(make('small',(p.estimated?'≈ ':'')+amount(p.vnd)+' ₫'+p.unit));
      const row=make('div','','currency-amounts');
      row.append(make('b',(v.rub<.5?'< 1':amount(v.rub))+' ₽'),make('b',(v.usd<.005?'< 0,01':dollars(v.usd))+' $'));
      popup.append(row);
    }
    if(active.prices.length>5)popup.append(make('small','Остальные суммы — в карточке'));
    const date=rates.date.split('-').reverse().join('.');
    const old=Date.now()-Date.parse(rates.date)>4*86400000;
    popup.append(make('small','ЦБ РФ · '+date+(old?' · курс может быть устаревшим':''),'currency-source'));
    position();
  }
  function position(){
    if(!active)return;
    if(!active.anchor.isConnected){hide();return}
    const rect=active.anchor.getBoundingClientRect(),w=popup.offsetWidth,h=popup.offsetHeight;
    const left=Math.max(8,Math.min(rect.left,innerWidth-w-8));
    const top=rect.bottom+8+h<=innerHeight?rect.bottom+8:Math.max(8,rect.top-h-8);
    popup.style.left=left+'px';popup.style.top=top+'px';
  }
  function refresh(){
    if(request||Date.now()-requestedAt<10*60*1000)return;
    requestedAt=Date.now();
    request=fetch('./rates.json',{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout?.(8000)})
      .then(r=>r.ok?r.json():null).then(r=>{
        if(validRates(r)&&r.date>=rates.date){
          rates=r;
          try{localStorage.setItem('tgma.public-rates',JSON.stringify(r))}catch{}
          render();
        }
      }).catch(()=>{}).finally(()=>{request=null});
  }
  function show(anchor,prices,target,keep){
    if(active?.anchor!==anchor){hide();active={anchor,prices};focus=target;sticky=keep}
    else sticky=keep||sticky;
    const container=anchor.closest('dialog')||document.body;
    if(popup.parentNode!==container)container.append(popup);
    popup.hidden=false;
    if(typeof popup.showPopover==='function'&&!popup.matches(':popover-open'))popup.showPopover();
    if(target&&!target.hasAttribute('aria-describedby'))target.setAttribute('aria-describedby',popup.id);
    render();refresh();
  }
  document.addEventListener('pointerdown',e=>{if(active&&!active.anchor.contains(e.target)&&!popup.contains(e.target))hide()},true);
  document.addEventListener('scroll',hide,true);
  window.addEventListener('resize',hide);
  document.addEventListener('keydown',e=>{if(active&&e.key==='Escape'){hide();e.preventDefault();e.stopPropagation()}},true);
  document.addEventListener('close',hide,true);
  return (anchor,rows,target=anchor)=>{
    const prices=quoteAmounts(rows);
    if(!prices.length)return anchor;
    anchor.classList.add('fx-price');
    anchor.addEventListener('pointerenter',e=>{if(e.pointerType!=='touch')show(anchor,prices,target,false)});
    anchor.addEventListener('pointerleave',()=>{if(active?.anchor===anchor&&!sticky)hide()});
    target.addEventListener('focusin',()=>{if(target.matches(':focus-visible'))show(anchor,prices,target,false)});
    target.addEventListener('focusout',()=>{if(active?.anchor===anchor&&!sticky)hide()});
    anchor.addEventListener('click',e=>{
      if(target===anchor||e.pointerType==='touch'||matchMedia('(hover: none)').matches){
        e.preventDefault();e.stopPropagation();
        if(active?.anchor===anchor&&sticky)hide();else show(anchor,prices,target,true);
      }else hide();
    });
    if(target===anchor){anchor.tabIndex=0;anchor.addEventListener('keydown',e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();if(active?.anchor===anchor&&sticky)hide();else show(anchor,prices,target,true)}
    })}
    return anchor;
  };
}
