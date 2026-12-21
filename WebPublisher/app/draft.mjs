// Ad draft: text, photos, recent folders, gallery and autosave.
import {$, appState, makeButton, minInterval, saveLocal, selected, status} from "./context.mjs";
import {scheduleLabel} from "./sending.mjs";
import {renderGroups} from "./groups.mjs";
import {enableSwipe} from "../swipe.mjs";
import {backup, desktop, download, mergeCopies} from "../transfer.mjs";

let restoring=false, photosDirty=false;
export function changed(){
  if(!appState.draftReady||restoring||!appState.account)return;
  appState.dirty=true;
  $('draft-state').textContent='Сохраняем…';
  clearTimeout(appState.draftTimer);
  appState.draftTimer=setTimeout(writeDraft,250);
}
export async function writeDraft(){
  clearTimeout(appState.draftTimer);
  if(!appState.draftReady||!appState.account)return;
  appState.dirty=false;
  const seq=++appState.draftVersion;
  // Photos are written only when they change, not on every keystroke.
  const items={draft:{body:$('body').value,groups:[...selected],interval:$('interval').value,separateFiles:true}};
  if(photosDirty){items.draftFiles=appState.photos;photosDirty=false}
  let ok=Boolean(appState.storage);
  try{await appState.storage?.putMany(items)}catch{ok=false;$('storage-note').hidden=false;if(items.draftFiles)photosDirty=true}
  if(seq!==appState.draftVersion||!appState.account||appState.dirty)return;
  $('draft-state').dataset.error=String(!ok);
  $('draft-state').textContent=ok?'Сохранено на устройстве · '+new Date().toLocaleTimeString('ru'):'Не удалось сохранить черновик';
}
export function loadDraft(d,files){
  restoring=true;
  $('body').value=d?.body||'';
  $('interval').value=String(Math.max(minInterval,Number(d?.interval)||60));
  $('publish-mode').value='now';$('schedule-date').value='';$('repeat').checked=false;scheduleLabel();
  selected.clear();
  for(const id of d?.groups||[])selected.add(id);
  updatePhotos((d?.separateFiles?files:d?.files)||[]);
  restoring=false;appState.draftReady=true;photosDirty=false;bodyCount();
  $('draft-state').textContent=d?'Черновик восстановлен':'';
}
// Telegram limits: 1024 characters for a caption with photos, 4096 for text only.
function bodyCount(){
  const limit=appState.photos.length?1024:4096,length=$('body').value.trim().length;
  const el=$('body-count');
  el.textContent=length?length.toLocaleString('ru')+' / '+limit.toLocaleString('ru')+(appState.photos.length?' с фото':''):'';
  el.dataset.error=String(length>limit);
  $('body').setAttribute('aria-invalid',String(length>limit));
}
export function waitNotice(){
  const seconds=Math.ceil((appState.nextSendAt-Date.now())/1000);
  $('pub-wait').textContent=appState.account&&seconds>0?'Пауза Telegram · '+Math.floor(seconds/60)+' мин '+seconds%60+' с':'';
}

export function drawFolders(){
  const list=$('recent-folders');
  list.replaceChildren();
  appState.recentFolders.forEach(({name,handle})=>{
    list.append(makeButton(name,()=>pickPhotos(handle)));
  });
  if(appState.recentFolders.length)list.append(makeButton('Забыть папки',()=>{
    appState.recentFolders=[];drawFolders();void saveLocal('folders',[]);
  }));
}
async function pickPhotos(startIn){
  const owner=appState.account;
  try{
    const files=await window.showOpenFilePicker({startIn,multiple:true,types:[{description:'Фотографии',accept:{'image/jpeg':['.jpg','.jpeg'],'image/png':['.png']}}]});
    const images=await Promise.all(files.map(f=>f.getFile()));
    if(appState.account===owner&&!appState.active)addImages(images);
  }catch(error){if(error.name!=='AbortError')status('Папка недоступна. Выберите фото обычным способом.',true)}
}
async function chooseFolder(){
  const owner=appState.account;
  try{
    const handle=await window.showDirectoryPicker({mode:'read'});
    if(owner!==appState.account||appState.active)return;
    const next=[];
    for(const item of appState.recentFolders)if(!await handle.isSameEntry(item.handle))next.push(item);
    if(owner!==appState.account)return;
    appState.recentFolders=[{name:handle.name,handle},...next.slice(0,4)];
    drawFolders();void saveLocal('folders',appState.recentFolders);
  }catch(error){if(error.name!=='AbortError')status('Не удалось добавить папку. Выберите фото через поле выше.',true)}
}
export function addImages(files){
  if(!files.every(file=>['image/jpeg','image/png'].includes(file.type)&&file.size>0&&file.size<=10485760)||files.length+appState.photos.length>10){
    status('Добавьте до 10 фото JPEG или PNG по 10 МБ каждое.',true);return;
  }
  updatePhotos([...appState.photos,...files]);
}
export function publisherTools(){
  $('photo-folders').hidden=!(window.showDirectoryPicker&&window.showOpenFilePicker);
  $('add-folder').onclick=chooseFolder;
  for(const id of ['body','interval'])$(id).addEventListener('input',changed);
  $('body').addEventListener('input',bodyCount);
  $('save-draft').onclick=writeDraft;
  window.addEventListener('pagehide',()=>{if(appState.dirty)writeDraft()});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&appState.dirty)writeDraft()});
  setInterval(waitNotice,1000);
  $('unselect').onclick=()=>{selected.clear();renderGroups();changed()};
  $('remove-all').onclick=()=>{if(appState.photos.length&&confirm('Убрать все фотографии?'))updatePhotos()};
  $('preview-all').onclick=()=>previewAt(0);
  enableSwipe($('gallery-img'),step=>previewAt(galleryIndex+step));
  $('prev-img').onclick=()=>previewAt(galleryIndex-1);
  $('next-img').onclick=()=>previewAt(galleryIndex+1);
  $('gallery').onkeydown=e=>{
    if(e.key==='ArrowLeft')previewAt(galleryIndex-1);
    if(e.key==='ArrowRight')previewAt(galleryIndex+1);
  };
  $('export-studio').onclick=async()=>{
    try{await download(appState.savedTemplates,appState.savedSets,$('interval').valueAsNumber||60)}
    catch{$('import-result').textContent='Не удалось создать копию.'}
  };
  for(const [button,input,pc] of [['import-studio','backup-file',false],['import-pc','pc-folder',true]]){
    $(button).onclick=()=>$(input).click();
    $(input).onchange=async()=>{
      const files=[...$(input).files],local=appState.storage;
      $(input).value='';
      if(!files.length||appState.active)return;
      if(!local){$('import-result').textContent='Локальная база недоступна.';return}
      try{
        const data=pc?await desktop(files):await backup(files[0]);
        if(local!==appState.storage||appState.active||!confirm('Добавить шаблоны ('+data.entries.length+') и наборы ('+data.sets.length+')'+(pc?'?':' и восстановить паузу?')))return;
        const templates=mergeCopies(appState.savedTemplates,data.entries),sets=mergeCopies(appState.savedSets,data.sets);
        await local.putMany({templates,sets});
        if(local!==appState.storage)return;
        appState.savedTemplates=templates;appState.savedSets=sets;
        if(data.interval){$('interval').value=String(Math.max(minInterval,data.interval));changed()}
        $('import-result').textContent='Добавлено шаблонов: '+data.entries.length+' · наборов: '+data.sets.length;
      }catch{$('import-result').textContent='Импорт не выполнен. Проверьте формат, наличие всех фотографий и свободное место.'}
    };
  }
}
let galleryIndex=0;
function previewAt(index){
  if(!appState.photos.length)return;
  galleryIndex=(index+appState.photos.length)%appState.photos.length;
  $('gallery-title').textContent='Фото '+(galleryIndex+1)+' из '+appState.photos.length;
  $('gallery-img').src=appState.photoUrls[galleryIndex];
  if(!$('gallery').open)$('gallery').showModal();
}

function clearPhotoUrls() {
  for (const url of appState.photoUrls) URL.revokeObjectURL(url);
  appState.photoUrls = [];
}

export function showPhotos(target, edit = false) {
  target.replaceChildren(...appState.photos.map((file, index) => {
    const figure = document.createElement("figure");
    const preview = document.createElement("img");
    preview.src = appState.photoUrls[index];
    if(edit)preview.onclick=()=>previewAt(index);
    preview.alt = `Фото ${index + 1}: ${file.name}`;
    const caption = document.createElement("figcaption");
    caption.textContent = `${index + 1}. ${file.name}`;
    figure.append(preview, caption);
    if (edit) {
      const controls = document.createElement("div");
      controls.className = "row";
      for (const [step, buttonText, disabled] of [[-1, "←", index === 0], [1, "→", index === appState.photos.length - 1]]) {
        const button = makeButton(buttonText, () => {
          const ordered = [...appState.photos];
          [ordered[index], ordered[index + step]] = [ordered[index + step], ordered[index]];
          updatePhotos(ordered);
        }, disabled || Boolean(appState.active));
        button.setAttribute("aria-label", step < 0 ? "Переместить раньше" : "Переместить позже");
        controls.append(button);
      }
      const remove = makeButton("×", () => updatePhotos(appState.photos.filter((_, i) => i !== index)), Boolean(appState.active));
      remove.setAttribute("aria-label", "Убрать фото");
      controls.append(remove);
      figure.append(controls);
    }
    return figure;
  }));
}

export function updatePhotos(files = []) {
  clearPhotoUrls();
  appState.photos = [...files];
  appState.photoUrls = appState.photos.map(file => URL.createObjectURL(file));
  $("photo").value = "";
  showPhotos($("photo-list"), true);
  $('preview-all').disabled=!appState.photos.length;$('remove-all').disabled=!appState.photos.length;
  if(!restoring)photosDirty=true;bodyCount();changed();
}
