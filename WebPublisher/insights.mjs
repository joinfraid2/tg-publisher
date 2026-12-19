const groups=[
  ['байк','скутер','мопед','мотоцикл','мотобайк','motorbike','scooter','motorcycle','moped','xemay'],
  ['кастрюл','pot','saucepan','noi'],['сковород','pan'],['чайник','kettle'],
  ['холодильник','fridge','refrigerator'],['пылесос','vacuum'],['вентилятор','fan'],
  ['ноутбук','ноут','laptop','notebook'],['телефон','смартфон','smartphone','phone'],
  ['телевизор','телек','tv'],['велосипед','велик','bicycle'],['диван','sofa','couch'],
  ['квартир','апартамент','apartment','flat'],['комнат','room'],['наушник','headphones','earbuds'],
  ['сириус','sirius'],['ямаха','yamaha'],['хонда','honda'],['айфон','iphone'],['самсунг','samsung']
];
const canonical=new Map(groups.flatMap(a=>a.map(w=>[w,a[0]])));
function normalize(s){
  return s.toLowerCase().replace(/ё/g,'е').normalize('NFD').replace(/и\u0306/g,'й').replace(/\p{M}/gu,'')
    .replace(/\bxe\s+may\b/g,'xemay');
}
function token(w){
  if(canonical.has(w))return canonical.get(w);
  if(w.startsWith('кастрюльк')||w.startsWith('кастрюлк'))return 'кастрюл';
  for(const root of ['кастрюл','сковород','квартир','комнат','апартамент','наушник','байк','скутер','мопед','мотоцикл','ноутбук','велосипед','вентилятор','телефон','чайник','пылесос','холодильник','диван','кресл','подушк','стиралк','ракетк']){
    if(w.startsWith(root)&&/^(?:ами|ями|ах|ях|ов|ев|ом|ем|ой|ои|еи|ам|ям|а|я|е|у|ю|ы|и|о|ь|ек|ок)?$/.test(w.slice(root.length)))return canonical.get(root)||root;
  }
  return w;
}
function words(s){return (normalize(s).match(/[a-zа-я0-9]+/g)||[]).map(token)}
function close(a,b){
  if(a===b)return true;
  if(Math.min(a.length,b.length)<5||Math.abs(a.length-b.length)>1||/\d/.test(a+b))return false;
  if(a.length>b.length)[a,b]=[b,a];
  let i=0;while(a[i]===b[i])i++;
  if(a.length!==b.length)return a.slice(i)===b.slice(i+1);
  return a.slice(i+1)===b.slice(i+1)||(a[i]===b[i+1]&&b[i]===a[i+1]&&a.slice(i+2)===b.slice(i+2));
}
const cache=new WeakMap();
let lastQuery='',lastTokens=[];
function features(r){
  if(cache.has(r))return cache.get(r);
  const text=r.line||r.text||'';
  const list=words(text);
  const terms=new Set(list.filter(w=>w.length>=3&&!/^(?:прода|продам|срочно|цена|млн|донг|торг|север|центр|нячанг|состояни|очень|отличн|почти|хорош|новы|новая|куплю|отдам|полност|есть|для|или|можно|все|\d+$)/.test(w)));
  const result={list,terms};
  cache.set(r,result);return result;
}
export function search(r,query){
  if(!query.trim())return true;
  const text=r.split?r.line:r.text||r.line||'';
  if(!/\d/.test(query)&&text.toLowerCase().includes(query.trim().toLowerCase()))return true;
  const q=lastQuery===query?lastTokens:words(query).map(w=>{
    if(canonical.has(w)||/\d/.test(w))return w;
    for(const alias of ['кастрюля','сковорода','квартира',...canonical.keys()]){
      if(close(w,alias))return token(alias);
    }
    return w;
  });
  lastQuery=query;lastTokens=q;
  if(!q.length)return false;
  const list=features(r).list;
  return q.every(w=>list.some(t=>close(w,t)||(/^\d+$/.test(w)&&t.match(/^(\d+)(?:cc|сс|гб|gb)$/)?.[1]===w)||(!/\d/.test(w)&&w.length>=4&&t.startsWith(w)))||
    (w==='байк'&&r.cat==='Мототранспорт')||(w==='телефон'&&list.includes('айфон')));
}
export function similar(r,rows){
  const a=features(r).terms;
  return rows.filter(x=>x.pid!==r.pid&&x.deal===r.deal&&x.cat===r.cat&&!x.closed)
    .map(x=>{
      const b=features(x).terms;
      let score=0;
      for(const w of a)if(b.has(w))score+=/\d/.test(w)?4:canonical.has(w)?2:1;
      return {x,score:score/Math.sqrt(1+b.size)};
    }).filter(v=>v.score>0).sort((l,h)=>h.score-l.score||h.x.date-l.x.date).map(v=>v.x);
}
export function authorKnown(r){
  return /^\d+$/.test(r.author)&&r.author!==r.gid&&!r.forwarded;
}
export function bySeller(r,rows){
  return authorKnown(r)?rows.filter(x=>x.author===r.author&&authorKnown(x)&&x.key!==r.key).sort((a,b)=>b.date-a.date):[];
}
export function saleMark(text){
  for(const line of text.split('\n')){
    const clean=line.toLowerCase().replace(/đã bán/g,'sold').trim().replace(/^[^a-zа-я0-9]+|[^a-zа-я0-9?!]+$/gu,'');
    if(/не\s+продан|будет|после продажи|если|как только|когда|ещ[её] в продаже|\?|(?:^|\s)(?:не|ещё не|еще не|not|если|будет)\s|пока|будет продан|непродан/.test(clean))continue;
    if(/^(?:продано|продан[аы]?|sold|đã bán)(?:[!.✅\s]*$|\s*[—:|-]\s+)/u.test(clean)||/\s(?:продано|продан[аы]?|sold)[!✅.]*$/.test(clean))return 'Продано';
    if(/^(?:сдан[ао]?|неактуально|снято с продажи)[!.]*$/.test(clean))return 'Снято';
  }
  return '';
}
function model(r){
  if(r.closed||r.deal!=='Продажа'||r.hint||r.prices?.length||r.edited||!r.cost||!authorKnown(r))return '';
  const s=r.line.toLowerCase().replace(/ё/g,'е');
  if(/разбор|запчаст|чехол|слом|неисправ|ремонт|на детали|не на ходу|для (?:iphone|айфон|yamaha|honda)|копия|реплик|брон[ьи]|резерв|аренд|обмен/.test(s))return '';
  const condition=/(?:^|\s)нов(?:ый|ая|ое)(?:\s|$)|запечатан/.test(s)?'new':'other';
  if(r.cat==='Мототранспорт'){
    const models=s.replace(/сириус/g,'sirius').match(/(?:sirius|nvx|vario|vision|air\s*blade|sym\s*galaxy|wave|lead|grande|janus|lexi|roma\s*se|pcx|exciter|aerox|click)(?![a-zа-я])/g);
    const engine=s.match(/(?:sirius|сириус|nvx|vario|vision|blade|galaxy|wave|lead|grande|janus|lexi|roma se|pcx|exciter|aerox|click|объем|двигатель)\s*[:–-]?\s*(50|100|110|115|125|135|150|155|160|175)(?![0-9])/);
    const year=s.match(/\b(?:19[89]\d|20[012]\d)\b/);
    if(!models||new Set(models).size!==1||!engine||!year||r.cost<2e6)return '';
    return [models[0].replace(/\s/g,''),engine[1],year[0],condition,/\babs\b/.test(s)].join('/');
  }
  if(r.cat==='Электроника'){
    const phone=s.match(/(?:iphone|айфон)\s*(1[1-9]|[78])\s*(pro\s*max|про\s*макс|pro|про|plus|mini|air)?(?![a-z])/);
    const memory=s.match(/\b(64|128|256|512|1024)\s*(?:гб|gb|гиг)/);
    if(phone&&memory&&!/\b(?:plus|mini|pro|air)\b/.test(s.slice(phone.index+phone[0].length)))return ['iphone',phone[1],(phone[2]||'').replace(/\s/g,'').replace('про','pro').replace('макс','max'),memory[1],condition].join('/');
  }
  return '';
}
export function estimate(r,rows){
  const key=model(r);
  if(!key)return null;
  const sellers=new Map();
  for(const x of rows){
    if(x.pid===r.pid||x.author===r.author||x.cat!==r.cat||model(x)!==key)continue;
    if(!sellers.has(x.author)||sellers.get(x.author).date<x.date)sellers.set(x.author,x);
  }
  const peers=[...sellers.values()].sort((a,b)=>a.cost-b.cost),n=peers.length;
  if(n<5)return {n};
  const median=(peers[(n-1)>>1].cost+peers[n>>1].cost)/2;
  return {n,peers,median,delta:Math.round(100*(r.cost/median-1)),wide:peers[Math.floor(n*.75)].cost>1.6*peers[Math.floor(n*.25)].cost};
}
