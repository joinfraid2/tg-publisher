// Category corrections: the fix dialog and the category journal.
import {adjusted, subtypes} from "../pricing.mjs";
import {$, cats, deals, finderState, node, picked, value} from "./context.mjs";
import {persist} from "./city.mjs";
import {button} from "./feed.mjs";
import {detail} from "./details.mjs";
import {render} from "./cards.mjs";

export async function identify(item,account){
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
export function logFix(item,action,next=item,legacy=false){
  const entries=finderState.state.corrections??=[];
  if(legacy&&(finderState.state.noLegacy||entries.some(e=>e.id===item.id)))return;
  entries.unshift({id:item.id,at:legacy?null:Date.now(),title:item.title,action,
    automatic:item.autoCat+' · '+item.autoDeal,before:legacy?null:item.cat+' · '+item.deal,
    after:next.cat+' · '+next.deal});
  entries.length=Math.min(300,entries.length);
  if(!legacy)persist();
}
function showLog(){
  const list=$('changes-list'),entries=finderState.state.corrections||[];
  list.replaceChildren();
  for(const e of entries){
    const line=node('section');
    line.append(node('small',(e.at?new Date(e.at).toLocaleString('ru'):'Без даты')+' · '+e.action),
      node('strong',e.title),node('p',(e.before||e.automatic)+' → '+e.after));
    if(e.before&&e.before!==e.automatic)line.append(node('small','Автоматически · '+e.automatic));
    const item=finderState.rows.find(r=>r.id===e.id);
    if(item)line.append(button('Открыть объявление',()=>{ $('changes').close();detail(item) }));
    list.append(line);
  }
  if(!entries.length)list.append(node('p','Здесь появятся исправления категорий.'));
  $('changes-export').disabled=$('changes-clear').disabled=!entries.length;
}

export function downloadLog(json,name){
  const link=node('a');
  link.href=URL.createObjectURL(new Blob([json],{type:'application/json'}));
  link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
};

export function editButton(item){
  const b=node('button',item.edited?'Изменить исправление':'Неверная категория?','correct');
  b.onclick=()=>{
    logFix(item,'Открыта форма');
    finderState.editing=item;$('fix-cat').value=item.cat;$('fix-deal').value=item.deal;
    $('fix-name').textContent=item.title;
    $('auto').textContent='Автоматически: '+item.autoCat+' · '+item.autoDeal;
    $('undo-fix').hidden=!item.edited;
    $('fix').showModal();
  };
  return b;
}
function saveFix(undo){
  if(!finderState.editing||(!finderState.rows.includes(finderState.editing)&&!finderState.pending?.includes(finderState.editing)))return $('fix').close();
  const fix=undo?{}:{cat:value('fix-cat'),deal:value('fix-deal')};
  const revise=r=>{
    let value=r.manualPrice;
    try{const stored=JSON.parse(localStorage.getItem(r.priceKey));if(stored)value=stored.value}catch{}
    return withPrice(adjusted(r,fix),value);
  };
  const revised=revise(finderState.editing);
  let local=true;
  try{
    if(revised.edited)localStorage.setItem(finderState.editing.id,JSON.stringify(fix));
    else localStorage.removeItem(finderState.editing.id);
  }catch{local=false}
  logFix(finderState.editing,undo?'Возврат к автоматической категории':local?'Сохранено':'Временно, без сохранения',revised);
  finderState.rows=finderState.rows.map(r=>r===finderState.editing?revised:r.id===finderState.editing.id?revise(r):r);
  if(finderState.pending)finderState.pending=finderState.pending.map(r=>r.id===finderState.editing.id?revise(r):r);
  picked.delete(finderState.editing.key);
  $('fix').close();$('details').close();render();
  $('info').textContent=revised.cat+' · '+revised.deal+'. '+(local?'':'Хранилище недоступно. Исправление действует до загрузки. ')+(finderState.visible.includes(revised)?'':'Карточка скрыта текущими фильтрами.');
}

export function withPrice(auto,value){
  if(auto.deal==='Бесплатно'||(value!==null&&!(Number.isSafeInteger(value)&&value>0&&value<1e13))){
    return {...auto,manualPrice:undefined};
  }
  return {...auto,manualPrice:value,cost:value,monthly:auto.rental?value:auto.monthly,
    prices:[],hint:null,tinyBike:false};
}
export function originalPrice(item){
  return withPrice(adjusted(item,{cat:item.cat,deal:item.deal}),undefined);
}

export function initCorrections(){
  for(const name of cats)$('fix-cat').add(new Option(name,name));
  for(const name of deals)$('fix-deal').add(new Option(name,name));
  for(const name of [...Object.keys(subtypes),'Другое'])$('subtype').add(new Option(name,name));
  $('changes-open').onclick=()=>{showLog();$('changes').showModal()};
  $('changes-clear').onclick=()=>{
    if(!confirm('Удалить историю действий? Исправления в карточках останутся.'))return;
    finderState.state.corrections=[];finderState.state.noLegacy=true;persist();showLog();
  };
  $('changes-export').onclick=()=>{
    const data=finderState.state.corrections.map(({id,at,...rest})=>({...rest,date:at?new Date(at).toISOString():null}));
    downloadLog(JSON.stringify(data,null,2),'finder-corrections.json');
  };
  $('fix').onclose=()=>{finderState.editing=null;$('fix-name').textContent=''};
  $('save-fix').onclick=()=>saveFix(false);
  $('undo-fix').onclick=()=>saveFix(true);
  $('cancel-fix').onclick=()=>$('fix').close();
}
