import {fallbackRates,parseRates,validRates} from './rates.mjs';
const response=(rates,ttl,source='cbr')=>Response.json(rates,{headers:{'Cache-Control':'public, max-age='+ttl,'X-Content-Type-Options':'nosniff','X-Rates-Source':source}});
export default {
  async fetch(request,env,ctx){
    const url=new URL(request.url);
    if(url.pathname!=='/rates.json')return env.ASSETS.fetch(request);
    if(request.method!=='GET'&&request.method!=='HEAD')return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
    const key=new Request(new URL('/rates.json',url.origin));
    const staleKey=new Request(new URL('/__rates-last',url.origin));
    const cache=caches.default;
    const found=await cache.match(key).catch(()=>null);
    if(found)return request.method==='HEAD'?new Response(null,{headers:found.headers}):found;
    let res;
    try{
      // Fixed source. Never send the user's query, cookies, session or headers.
      const upstream=await fetch('https://www.cbr.ru/scripts/XML_daily.asp',{signal:AbortSignal.timeout(6500)});
      if(!upstream.ok)throw Error('Source unavailable');
      const rates=parseRates(await upstream.text());
      if(rates.date<fallbackRates.date)throw Error('Outdated source');
      res=response(rates,21600);
      ctx.waitUntil(Promise.allSettled([cache.put(key,res.clone()),cache.put(staleKey,response(rates,604800))]));
    }catch{
      const last=await cache.match(staleKey).catch(()=>null);
      const saved=last?await last.json().catch(()=>null):null;
      const usable=validRates(saved)&&saved.date>=fallbackRates.date;
      res=response(usable?saved:fallbackRates,300,usable?'cache':'snapshot');
    }
    return request.method==='HEAD'?new Response(null,{headers:res.headers}):res;
  }
};
