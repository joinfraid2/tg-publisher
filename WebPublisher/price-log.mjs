const undoAction='Возврат к автоматической цене';
export function migratePrices(state){
  if(state.priceLog)return;
  const actions=state.corrections||[];
  const isPrice=e=>e.action==='Исправлена цена'||e.action===undoAction;
  state.priceLog=actions.filter(isPrice).map(e=>({...e,undo:e.action===undoAction}));
  state.corrections=actions.filter(e=>!isPrice(e));
}

export function recordPrice(state,item,auto,next,undo,city,amount){
  migratePrices(state);
  state.priceLog.unshift({
    at:Date.now(),city,category:item.cat,deal:item.deal,undo,
    title:item.title,text:item.line,priceKey:item.priceKey,
    automatic:amount(auto),before:amount(item),after:amount(next),
    detectedVnd:auto.cost,alternativesVnd:auto.prices||[],resultVnd:next.cost
  });
  if(state.priceLog.length>300)state.priceLog.length=300;
}

function mask(text){
  return text.replace(/(?:https?:\/\/|t\.me\/|www\.)\S+|[^\s@]*@[\w.-]+/giu,'[скрыто]')
    .replace(/(?:\+\d|\b0|\b84)(?:[ .()-]*\d){8,14}\b/gu,'[скрыто]')
    .replace(/(?:телефон|тел\.|ватсап|whatsapp|zalo|контакт)\s*:?\s*[+\d][\d ().-]{5,}/giu,'[скрыто]');
}

export function priceExport(entries,includeText){
  return entries.map(({at,city,category,deal,undo,automatic,before,after,detectedVnd,alternativesVnd,resultVnd,text})=>({
    date:at?new Date(at).toISOString():null,city,category,deal,undo,automatic,before,after,
    detectedVnd,alternativesVnd,resultVnd,...(includeText&&text?{text:mask(text)}:{})
  }));
}
