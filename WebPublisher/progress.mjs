const el=id=>document.getElementById(id);
let token=0,timer,running=false;
const warn=e=>{e.preventDefault();e.returnValue=true};
export function loading(){return running}
export function clearProgress(){
  ++token;
  running=false;
  clearTimeout(timer);
  window.removeEventListener('beforeunload',warn);
  el('load-box').hidden=true;
  el('load-line').removeAttribute('value');
  el('load-title').textContent=el('load-note').textContent='';
  el('reload-find').disabled=el('sync').disabled=false;
  el('sync').textContent='Обновить объявления';
}
export function beginProgress(title){
  clearProgress();
  const current=token;
  running=true;
  window.addEventListener('beforeunload',warn);
  const box=el('load-box'),line=el('load-line');
  el('sync').disabled=el('reload-find').disabled=true;
  box.dataset.state='running';
  el('load-close').hidden=false;
  el('load-close').disabled=true;
  el('load-close').textContent='В работе';
  el('load-hint').textContent='Оставьте вкладку открытой. Обновление страницы прервёт загрузку.';
  box.hidden=false;
  function update(heading,note,done,total){
    if(current!==token||!running)return;
    el('load-title').textContent=heading;
    el('load-note').textContent=note;
    if(total>0&&done>0){
      line.max=total;line.value=done;
      el('load-close').textContent=Math.floor(100*done/total)+'%';
    }else{
      line.removeAttribute('value');
      el('load-close').textContent='В работе';
    }
  }
  update(title,'Подключаемся к Telegram…');
  function finish(heading,note,warning=false){
    if(current!==token||!running)return;
    running=false;
    window.removeEventListener('beforeunload',warn);
    box.dataset.state=warning?'warning':'done';
    el('load-title').textContent=heading;
    el('load-note').textContent=note;
    el('load-hint').textContent='';
    line.max=1;line.value=1;
    el('load-close').disabled=false;
    el('load-close').textContent='Закрыть';
    el('load-close').onclick=clearProgress;
    el('sync').disabled=el('reload-find').disabled=false;
    el('sync').textContent='Обновить объявления';
    timer=setTimeout(clearProgress,warning?10000:3500);
  }
  return {update,finish};
}
