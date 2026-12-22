// Templates, group sets and scheduled posts.
import {$, appState, makeButton, saveLocal, selected, status} from "./context.mjs";
import {changed, updatePhotos, writeDraft} from "./draft.mjs";
import {renderGroups} from "./groups.mjs";
import {orderedNames, safeName, scheduledTimes} from "../storage.mjs";
import {errorText} from "./session.mjs";
import {cancelScheduled, rescheduleMessage} from "../transport.mjs";
import {localDateInput, scheduleLabel} from "./sending.mjs";

export function openSaved(mode) {
  appState.studioMode = mode;
  $("saved-title").textContent = { templates: "Шаблоны", sets: "Наборы групп", schedules: "Отложенные публикации" }[mode];
  $("saved-name-label").hidden = mode === "schedules";
  $("reschedule-fields").hidden = true;
  $("save-current").hidden = mode === "schedules";
  $("new-template").hidden = mode !== "templates";
  $("saved-name").value = "";
  $("saved-note").textContent = ({
    templates: "Сохраните текст и фото под своим названием.",
    sets: "Отметьте группы в списке и сохраните этот выбор как набор.",
    schedules: "Время устройства. Для замены альбома, текста или групп отмените задание и отредактируйте его копию. Действие касается только выбранной группы. Прошедшая дата не подтверждает доставку.",
  })[mode];
  renderSaved();
  $("saved-dialog").showModal();
}

function templateFiles(items) {
  return items.map(item => new File([item.data], item.name, { type: item.data.type }));
}

export function clearDraft() {
  if (($("body").value.trim() || appState.photos.length) && !window.confirm("Очистить текст и фотографии черновика?")) return;
  $("body").value = "";
  updatePhotos();
  $("saved-dialog").close();
  $("body").focus();
}

function applySaved(name) {
  if (appState.studioMode === "templates") {
    if (($("body").value.trim() || appState.photos.length) && !window.confirm("Заменить текущий черновик шаблоном?")) return;
    $("body").value = appState.savedTemplates[name].body;
    updatePhotos(templateFiles(appState.savedTemplates[name].photos));
  } else {
    selected.clear();
    const ids = new Set(appState.savedSets[name]);
    for (const group of appState.groups) if (ids.has(group.id)) selected.add(group.id);
    renderGroups();
    changed();status(`Выбрано доступных групп из набора: ${selected.size} из ${ids.size}.`);
  }
  $("saved-dialog").close();
}

export async function saveCurrent(copySource) {
  if (appState.studioBusy) return;
  const name = safeName($("saved-name").value);
  const templates = appState.studioMode === "templates";
  const mode = appState.studioMode;
  const items = templates ? appState.savedTemplates : appState.savedSets;
  const existing = Object.keys(items).find(key => key.toLocaleLowerCase("ru") === name.toLocaleLowerCase("ru"));
  if (!name) {
    $("saved-note").textContent = "Введите название от 1 до 80 символов.";
    return;
  }
  if (copySource && existing) {
    $("saved-note").textContent = "Для копии введите новое название.";
    return;
  }
  const body = $("body").value.trim();
  if (templates && !copySource && !body && !appState.photos.length || !templates && !selected.size) {
    $("saved-note").textContent = templates ? "Добавьте текст или фото." : "Выберите хотя бы одну группу.";
    return;
  }
  if (existing && !window.confirm(`Заменить «${existing}»?`)) return;
  if (existing) delete items[existing];
  items[name] = templates ? copySource ? items[copySource] :
    { body, photos: appState.photos.map(file => ({ name: file.name, data: file })) } : [...selected];
  appState.studioBusy = true;
  const saved = await saveLocal(mode, items);
  appState.studioBusy = false;
  $("saved-note").textContent = saved ? `Сохранено: ${name}.` : "Сохранено до закрытия вкладки.";
  renderSaved();
}

async function scheduleAction(entry,action){
  const current=appState.account;
  try{
    await navigator.locks.request('tgma-send-'+current.id,{ifAvailable:true},async lock=>{
      if(!lock)throw Error('Другая вкладка сейчас работает с очередью.');
      if(current!==appState.account)return;
      if(appState.storage){
        const stored=await appState.storage.get('schedules')||[];
        if(current!==appState.account)return;
        const signature=items=>JSON.stringify(items.map(e=>[e.group.id,e.date,e.ids,e.cancelled]));
        if(signature(stored)!==signature(appState.stagedSchedules)){
          appState.stagedSchedules=stored;renderSaved();
          throw Error('Расписание изменилось в другой вкладке. Проверьте список.');
        }
      }
      await action();
    });
  }catch(error){
    $('saved-note').textContent=error.errorMessage?errorText(error):error.message;
  }
}
async function editScheduled(entry,group){
  if(appState.active||!entry.draft)return;
  const future=!entry.cancelled&&entry.date>Date.now();
  const question=future?'Отменить задание в группе «'+entry.group.title+'» в Telegram и заменить текущий черновик его копией? Новую версию нужно будет отправить вручную.':
    'Заменить черновик копией? Если время уже прошло, сначала проверьте в Telegram, не было ли сообщение отправлено.';
  if(!confirm(question))return;
  if(future){
    if(!group||!entry.ids.length||entry.date<=Date.now()+10000)throw Error('Проверьте задание в Telegram. До отправки слишком мало времени или нет доступа.');
    await cancelScheduled(appState.sender,group,entry.ids);
    entry.cancelled=true;
    await saveLocal('schedules',appState.stagedSchedules);
    renderSaved();
  }
  $('body').value=entry.draft.body;updatePhotos(entry.draft.files);
  $('interval').value=entry.draft.interval;
  selected.clear();if(group)selected.add(group.id);
  $('publish-mode').value='schedule';$('repeat').checked=false;
  $('schedule-date').value=future?localDateInput(entry.date):'';
  scheduleLabel();renderGroups();await writeDraft();
  $('saved-dialog').close();$('body').focus();
  status('Проверьте текст, фото, группы и время. Для публикации подтвердите отправку.');
}

function renderSaved() {
  const list = $("saved-list");
  list.replaceChildren();
  if (appState.studioMode === "schedules") {
    for (const entry of appState.stagedSchedules) {
      const row = document.createElement("div");
      row.className = "saved-item";
      const future = entry.date > Date.now();
      row.textContent = `${entry.group.title} · ${new Date(entry.date).toLocaleString("ru")} · ${entry.cancelled
        ? "Отменено" : future ? "Запланировано" : "Время отправки прошло"}`;
      const group = appState.groups.find(candidate => candidate.id === entry.group.id);
      if(entry.draft){
        row.append(document.createElement('br'),entry.draft.body.slice(0,80)||'Фото без подписи',' · фото: '+entry.draft.files.length);
        if(!future||entry.cancelled||group&&entry.ids.length)row.append(' ',makeButton(future&&!entry.cancelled?'Отменить и редактировать':'Открыть копию',()=>scheduleAction(entry,()=>editScheduled(entry,group))));
      }
      if (future && !entry.cancelled && group && entry.ids.length) {
        if (entry.ids.length === 1) row.append(" ", makeButton("Изменить время", () => {
          const field = $("reschedule-date");
          field.value = localDateInput(entry.date);
          $("reschedule-fields").hidden = false;
          $("reschedule-save").onclick = () => scheduleAction(entry,async () => {
            const button = $("reschedule-save");
            button.disabled = true;
            const date = new Date(field.value).getTime();
            try {
              scheduledTimes(date, 1, 1);
              if (entry.cancelled || entry.date <= Date.now()) throw new Error("Задание больше не ожидает отправки.");
              await rescheduleMessage(appState.sender, group, entry.ids[0], date);
              entry.date = date;
              await saveLocal("schedules", appState.stagedSchedules);
              $("reschedule-fields").hidden = true;
              renderSaved();
            } catch (error) {
              $("saved-note").textContent = error.errorMessage ? errorText(error) : error.message;
            } finally {
              button.disabled = false;
            }
          });
        }));
        row.append(" ", makeButton("Отменить в Telegram", event => {
          const cancel=event.currentTarget;
          return scheduleAction(entry,async()=>{
          if (!window.confirm("Убрать отложенные сообщения из этой группы?")) return;
          cancel.disabled = true;
          try {
            await cancelScheduled(appState.sender, group, entry.ids);
            entry.cancelled = true;
            await saveLocal("schedules", appState.stagedSchedules);
            renderSaved();
          } catch (error) {
            $("saved-note").textContent = errorText(error);
            renderSaved();
          }
          });
        }));
      }
      list.append(row);
    }
  } else {
    const mode = appState.studioMode;
    const items = mode === "templates" ? appState.savedTemplates : appState.savedSets;
    for (const name of orderedNames(items)) {
      const row = document.createElement("div");
      row.className = "saved-item";
      row.textContent = mode === "templates" ? `${name} · фото: ${items[name].photos.length}`
        : `${name} · групп: ${items[name].length}`;
      const buttons = document.createElement("div");
      buttons.className = "row";
      buttons.append(makeButton("Открыть", () => applySaved(name)));
      if (mode === "templates") buttons.append(makeButton("Копия", () => {
        const value = window.prompt("Название копии", `${name.slice(0, 70)} — копия`);
        if (value !== null) {
          $("saved-name").value = value;
          void saveCurrent(name);
        }
      }));
      buttons.append(makeButton("Удалить", async () => {
        if (appState.studioBusy || !window.confirm(`Удалить «${name}»?`)) return;
        delete items[name];
        appState.studioBusy = true;
        await saveLocal(mode, items);
        appState.studioBusy = false;
        renderSaved();
      }));
      row.append(buttons);
      list.append(row);
    }
  }
  if (!list.children.length) list.textContent = "Список пока пуст.";
}

export async function directorySet(ids,city){
  const proposed=window.prompt('Название набора. Проверьте правила каждой группы перед отправкой.',city+' · Барахолки');
  if(proposed===null)return '';
  const name=safeName(proposed);
  if(!name)return 'Введите название длиной от 1 до 80 символов.';
  if(Object.keys(appState.savedSets).some(k=>k.toLowerCase()===name.toLowerCase()))return 'Такой набор уже есть. Выберите другое название.';
  appState.savedSets[name]=ids;
  const saved=await saveLocal('sets',appState.savedSets);
  return 'Набор «'+name+'» создан. Откройте Publisher → «Наборы».'+(saved?'':' Доступен только в этой вкладке.');
}
