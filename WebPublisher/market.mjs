import {parse,stats,types} from './pricing.mjs';
const $=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
const money=n=>n?new Intl.NumberFormat('ru-RU').format(n)+' ₫':'Цена не указана';
export function createMarket(client,busy){
  let groups=[],rows=[],visible=[],limit=20,version=0,until=0;
  const saved=new Set(),picked=new Set(),media=new Map();
  const value=id=>$(id).value;
  function tab(id){
    for(const name of ['account','market','workspace'])$(name).hidden=name!==id;
    for(const [key,on] of [['find-tab',id==='market'],['sell-tab',['workspace'].includes(id)],['me-tab',id==='account']])$(key).classList.toggle('primary',on);
    window.scrollTo(0,0);
  }
  $('find-tab').onclick=()=>{tab('market');render()};
  $('me-tab').onclick=()=>tab('account');
  $('sell-tab').onclick=()=>tab('workspace');
  for(const name of [...Object.keys(types),'Прочее'])$('kind').add(new Option(name,name));
  function reset(){
    for(const e of document.querySelectorAll('.filters input'))e.value='';
    for(const e of document.querySelectorAll('.filters select,#sort'))e.selectedIndex=0;
    $('likes').checked=$('pics').checked=false;
    picked.clear();limit=20;render();
  }
  function clean(){
    version++;folders=[];$('finder-folder').replaceChildren(new Option('Все группы',''));$('finder-name').value='';$('marked').textContent='';saved.clear();picked.clear();rows=[];groups=[];until=0;
    for(const url of media.values())URL.revokeObjectURL(url);
    media.clear();$('details').close();$('detail-content').replaceChildren();$('choices').replaceChildren();$('sync').disabled=false;
  }
  let folders=[];
  function filterGroups(){
    const folder=folders.find(f=>f.id===value('finder-folder'));
    const query=value('finder-name').toLowerCase().trim();
    let all=0,hidden=0,count=0;
    for(const box of $('choices').querySelectorAll('input')){
      const label=box.parentElement;
      label.hidden=Boolean((folder&&!folder.ids.has(box.value))||!label.textContent.toLowerCase().includes(query));
      if(!label.hidden)count++;
      if(box.checked){all++;if(label.hidden)hidden++}
    }
    $('marked').textContent='Показано: '+count+' · Выбрано для загрузки: '+all+(hidden?' · Из них скрыто фильтром: '+hidden:'');
    $('mark-shown').disabled=!count;
  }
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
  $('reload-find').onclick=()=>$('reload').click();
  function sources(list,available=[]){
    folders=available;
    const prior=value('finder-folder');
    $('finder-folder').replaceChildren(new Option('Все группы',''),...folders.map(f=>new Option(f.title,f.id)));
    if(folders.some(f=>f.id===prior))$('finder-folder').value=prior;
    const ids=new Set([...$('choices').querySelectorAll(':checked')].map(x=>x.value));
    groups=list;
    $('choices').replaceChildren();
    for(const g of list){
      const l=node('label'),c=node('input');c.type='checkbox';c.value=g.id;c.checked=ids.has(g.id);
      l.append(c,' '+g.title);$('choices').append(l);
    }
    filterGroups();
    $('info').textContent=list.length?'До 30 дней истории. Загрузятся все отмеченные группы, включая скрытые фильтром.':'Доступных групп нет.';
  }
  $('sync').onclick=async()=>{
    const ids=new Set([...$('choices').querySelectorAll(':checked')].map(x=>x.value));
    const chosen=groups.filter(g=>ids.has(g.id));
    if(!chosen.length){$('info').textContent='Сначала выберите группы.';return}
    if(busy()||Date.now()<until){$('info').textContent=busy()?'Дождитесь окончания публикации.':'Пауза Telegram до '+new Date(until).toLocaleTimeString();return}
    const depth=Number(value("depth")),gen=++version,found=new Map(),api=client();
    $('sync').disabled=true;
    let errors=0,total=0;
    try{
      for(const g of chosen){
        if(gen!==version)return;
        $('info').textContent='Загружаем · '+g.title;
        const albums=new Map();
        try{
          for await(const m of api.iterMessages(g.peer,{limit:depth,waitTime:1})){
            if(gen!==version)return;
            if(m.date*1000<Date.now()-30*86400000)break;
            total++;
            if(m.noforwards)continue;
            const id=String(m.groupedId??m.id);
            if(!albums.has(id))albums.set(id,{photos:[],source:g.title,text:'',date:m.date*1000,author:m.senderId?.toString()||g.id});
            const post=albums.get(id);
            if(m.photo)post.photos.unshift(m);
            if(m.message){post.text=m.message;post.link=g.supergroup?'https://t.me/c/'+g.raw.slice(1)+'/'+m.id:null}
          }
        }catch(e){
          if(gen!==version)return;
          errors++;
          if(e.seconds){until=Date.now()+e.seconds*1000;break}
        }
        for(const p of albums.values())for(const item of parse(p)){
          if(!found.has(item.key)||found.get(item.key).date<item.date)found.set(item.key,item);
        }
      }
      if(gen!==version)return;
      for(const url of media.values())URL.revokeObjectURL(url);
      media.clear();rows=[...found.values()];picked.clear();limit=20;
      $('info').textContent='Проверено сообщений: '+total+' · ошибок групп: '+errors+(until>Date.now()?' · пауза до '+new Date(until).toLocaleTimeString():'');
      if(!errors)$('sources').open=false;
      render();
    }finally{if(gen===version)$('sync').disabled=false}
  };
  let chain=Promise.resolve();
  function picture(item,index=0){
    const photo=item.photos?.[index],box=node('div',null,'cover');
    if(!photo)box.textContent='Нет фото';
    else{
      const gen=version;
      box.textContent='Загрузка…';
      chain=chain.then(async()=>{
        if(gen!==version||!box.isConnected)return;
        if(!media.has(photo)){
          if(Date.now()<until){box.textContent='Пауза Telegram';return}
          const sizes=(photo.photo?.sizes||[]).filter(s=>s.w>0).sort((a,b)=>a.w-b.w);
          const thumb=sizes.find(s=>s.w>=320)??sizes.at(-1);
          const data=await client().downloadMedia(photo,{thumb});
          if(gen!==version)return;
          if(!data?.length)throw Error();
          media.set(photo,URL.createObjectURL(new Blob([data],{type:'image/jpeg'})));
        }
        const img=node('img');img.alt=item.title;img.src=media.get(photo);box.replaceChildren(img);
      }).catch(e=>{if(gen===version&&e.seconds)until=Date.now()+e.seconds*1000;box.textContent='Фото недоступно'});
    }
    return box;
  }
  function detail(item){
    const content=$('detail-content');
    content.replaceChildren(node('h2',money(item.cost)),picture(item));
    if(item.photos?.length>1){
      let i=0;const b=node('button','Следующее фото · 1 / '+item.photos.length);
      b.onclick=()=>{i=(i+1)%item.photos.length;content.children[1].replaceWith(picture(item,i));b.textContent='Следующее фото · '+(i+1)+' / '+item.photos.length};content.append(b);
    }
    content.append(node('p',item.text),node('small',item.source));
    if(item.link){const a=node('a','Открыть в Telegram ↗');a.href=item.link;a.target='_blank';a.rel='noopener noreferrer';content.append(a)}
    $('details').showModal();
  }
  $('close-detail').onclick=()=>$('details').close();
  function calculate(){
    const selected=visible.filter(r=>picked.has(r.key));
    const base=selected.length?selected:visible;
    const {n,low,high,median}=stats(base);
    $('basis').textContent=(selected.length?'Отмеченные предложения':'Текущая выдача')+' · цен продажи: '+n;
    $('median').textContent=n?'Медиана  '+money(median):'Нет цен продажи';
    $('range').textContent=n>1?money(low)+' — '+money(high):'';
    $('tip').textContent=n<2?'Нужно хотя бы две цены':n<5?'Малая выборка · цены объявлений, не сделок':'Проверьте сходство модели, года и состояния';
    $('uncheck').hidden=!picked.size;
    $('transfer').disabled=n<2;
    $('transfer').onclick=()=>{
      if(n<2||busy()){if(busy())alert('Дождитесь окончания публикации.');return}
      const field=$('body');
      const price='Цена: '+money(median);
      if(!field.value.trim())field.value=(value('term').trim()||value('kind')||'')+'\n'+price;
      else if(!field.value.includes(price)&&confirm('Добавить цену в конец текущего черновика?'))field.value+='\n'+price;
      else if(!field.value.includes(price))return;
      tab('workspace');field.focus();
    };
  }
  function render(){
    const q=value('term').trim().toLowerCase(),a=Number(value('low')),b=Number(value('high'));
    visible=rows.filter(r=>(!q||(r.split?r.title:r.text).toLowerCase().includes(q))&&(!value('kind')||value('kind')===r.cat)&&(!value('area')||value('area')===r.area)&&value('deal')===r.deal&&(!a||r.cost>=a)&&(!b||r.cost&&r.cost<=b)&&Date.now()-r.date<=Number(value('period'))*86400000&&(!$('likes').checked||saved.has(r.key))&&(!$('pics').checked||r.photos?.length));
    const sort=$('sort').selectedIndex;
    visible.sort((a,b)=>!sort?b.date-a.date:!a.cost?1:!b.cost?-1:(a.cost-b.cost)*(sort===1?1:-1));
    for(const key of picked)if(!visible.some(r=>r.key===key))picked.delete(key);
    calculate();
    $('tiles').replaceChildren();$('count').textContent='Найдено: '+visible.length;
    if(!visible.length)$('tiles').append(node('p','Нет объявлений. Проверьте группы или сбросьте фильтры.'));
    for(const r of visible.slice(0,limit)){
      const el=node('article'),open=node('button',null,'open-card'),heart=node('button',saved.has(r.key)?'♥':'♡','heart');
      heart.setAttribute('aria-label','Избранное · '+r.title);
      heart.onclick=()=>{saved.has(r.key)?saved.delete(r.key):saved.add(r.key);render()};
      open.append(picture(r),node('strong',r.deal==='Бесплатно'?'Бесплатно':money(r.cost)),node('span',r.title),node('small',r.area+' · '+new Date(r.date).toLocaleDateString('ru-RU')),node('small',r.source+(r.split?' · общее фото поста':'')));
      open.onclick=()=>detail(r);
      el.append(open,heart);
      if(r.cost&&r.deal==='Продажа'){
        const label=node('label'),check=node('input');check.type='checkbox';check.checked=picked.has(r.key);
        check.onchange=()=>{check.checked?picked.add(r.key):picked.delete(r.key);calculate()};
        label.append(check,' Сравнить');el.append(label);
      }
      $('tiles').append(el);
    }
    $('more').hidden=visible.length<=limit;
  }
  $('more').onclick=()=>{limit+=20;render()};
  $('uncheck').onclick=()=>{picked.clear();render()};
  $('reset-market').onclick=reset;
  for(const el of document.querySelectorAll('.filters input,.filters select,#sort,#likes,#pics'))el.oninput=()=>{limit=20;render()};
  tab('account');
  return {groups:sources,connected(){
    clean();$('tabs').hidden=false;$('me-tab').textContent='Аккаунт';$('mode').textContent='Telegram · Нячанг';$('sources').hidden=false;$('sources').open=true;$('info').textContent='Загрузка групп…';reset();tab('market');
  },logout(){
    clean();$('tabs').hidden=true;$('sources').hidden=true;$('info').textContent='';reset();tab('account');
  }};
}
