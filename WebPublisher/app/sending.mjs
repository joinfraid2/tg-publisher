// Send queue: confirmation, publication, retries and the send journal.
import {$, appState, confirmation, ledger, manyGroups, minInterval, postedAt, recentPost, saveLocal, selected, status} from "./context.mjs";
import {accountStorage, openStorage, remainingGroups, scheduledTimes} from "../storage.mjs";
import {changed, drawFolders, loadDraft, showPhotos, updatePhotos, waitNotice, writeDraft} from "./draft.mjs";
import {renderGroups} from "./groups.mjs";
import {loading} from "../progress.mjs";
import {checkGroup, preparePhoto, scheduledIds, sendPost, sentPhotos, staleMedia} from "../transport.mjs";
import {runQueue, waitForEvent, waitSeconds} from "../queue.mjs";
import {errorText} from "./session.mjs";

function drawJournal() {
  $("journal").replaceChildren(...appState.journalEntries.map(entry => {
    const row = document.createElement("li");
    row.textContent = `${new Date(entry.date).toLocaleString("ru")} · ${entry.message}`;
    row.className = entry.error ? "error" : /пропуск|уже отправлено/i.test(entry.message) ? "warn" : "ok";
    return row;
  }));
}

async function journal(message, error = false) {
  appState.journalEntries.unshift({ date: Date.now(), message, error });
  appState.journalEntries = appState.journalEntries.slice(0, 500);
  drawJournal();
  await saveLocal("journal", appState.journalEntries);
}

export async function loadLocal() {
  appState.storage = undefined;
  try {
    appState.storage = accountStorage(await openStorage(), String(appState.account.id));
    const [templates, sets, entries, retry, schedules, receipts] = await Promise.all(
      ["templates", "sets", "journal", "retry", "schedules", "ledger"].map(kind => appState.storage.get(kind)));
    appState.savedTemplates = templates ?? {};
    appState.savedSets = sets ?? {};
    appState.journalEntries = entries ?? [];
    appState.retryBatch = retry;
    appState.stagedSchedules = schedules ?? [];
    for (const [key, state] of receipts ?? []) ledger.set(key, state);
    $("storage-note").hidden = true;
  } catch {
    appState.storage = undefined;
    $("storage-note").hidden = false;
  }
  appState.recentFolders=await appState.storage?.get('folders').catch(()=>[])||[];drawFolders();
  const [draft,files,wait,posted]=await Promise.all(['draft','draftFiles','sendWait','posted'].map(k=>appState.storage?.get(k).catch(()=>undefined)));
  postedAt.clear();for(const [id,time] of posted||[])postedAt.set(id,time);
  appState.nextSendAt=Number(wait)||0;waitNotice();loadDraft(draft,files);
  drawJournal();
  $("resume").hidden = !appState.retryBatch?.groups.length;
}

function daysAgo(time) {
  const days = Math.floor((Date.now() - time) / 86400000);
  return days < 1 ? "сегодня" : days === 1 ? "вчера" : `${days} дн. назад`;
}
function askToSend(targets, body, interval, times) {
  $("summary").textContent = targets.length > 1 ? `${$("account-name").textContent} · пауза ${interval} сек.` : $("account-name").textContent;
  const list = $("target-summary");
  let recent = 0;
  list.replaceChildren(...targets.map((group, index) => {
    const item = document.createElement("li");
    const last = postedAt.get(group.id);
    const fresh = last && Date.now() - last < recentPost;
    if (fresh) { recent++; item.className = "warn"; }
    item.textContent = (times ? `${group.title} · ${new Date(times[index]).toLocaleString("ru")}` : group.title) +
      (last && Date.now() - last < 7 * 86400000 ? ` · последняя публикация ${daysAgo(last)}` : "");
    return item;
  }));
  const warnings = [];
  if (targets.length > manyGroups) warnings.push(`Выбрано групп: ${targets.length}. Одинаковые сообщения во многие группы подряд Telegram может счесть спамом и ограничить аккаунт. Разбейте отправку на части или увеличьте паузу.`);
  if (recent) warnings.push(`В ${recent} из групп вы публиковали меньше трёх дней назад. Во многих барахолках повтор разрешён раз в несколько дней. Проверьте правила.`);
  $("confirm-warn").textContent = warnings.join(" ");
  $("confirm-warn").hidden = !warnings.length;
  $("body-summary").textContent = body || "Только фотографии";
  showPhotos($("confirm-photos"));
  confirmation.returnValue = "";
  const answer = new Promise(resolve => confirmation.addEventListener("close", () => {
    resolve(confirmation.returnValue === "send");
    $("confirm-photos").replaceChildren();
  }, { once: true }));
  confirmation.showModal();
  return answer;
}

async function messageIdentity(body, files) {
  const hashes = await Promise.all(files.map(async file =>
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()))).join(".")));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(
    JSON.stringify([String(appState.account.id), body, hashes]))))).join(".");
}

export function localDateInput(timestamp) {
  return new Date(timestamp - new Date(timestamp).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function scheduleLabel() {
  const date = new Date($("schedule-date").value);
  $("schedule-fields").hidden = $("publish-mode").value !== "schedule";
  $("schedule-note").textContent = Number.isFinite(date.getTime())
    ? `${date.toLocaleString("ru", { weekday: "long", year: "numeric", month: "long", day: "numeric",
      hour: "2-digit", minute: "2-digit" })} · местное время устройства`
    : "Выберите дату и местное время первой публикации.";
}

function setBusy(enabled) {
  for (const id of ["logout", "lock", "save-session", "reload", "body", "photo", "interval", "publish-mode", "schedule-date",
    "unselect","remove-all","import-studio","import-pc","open-templates", "open-sets", "resume", "open-schedule", "repeat"]) $(id).disabled = enabled;
  $("stop").disabled = !enabled;
  $("stop").hidden = !enabled;
  showPhotos($("photo-list"), true);
  renderGroups();
}

export async function publish() {
  if(!appState.account||appState.active||loading())return;
  if(!navigator.locks)return status('Для безопасной очереди нужен браузер с поддержкой Web Locks.',true);
  const current=appState.account;
  try{
    await navigator.locks.request('tgma-send-'+appState.account.id,{ifAvailable:true},async lock=>{
      if(!lock)return status('Публикация уже открыта в другой вкладке.',true);
      if(current!==appState.account)return;
      if(appState.storage){
        const [recent,wait,batch,schedules,logs]=await Promise.all(['ledger','sendWait','retry','schedules','journal'].map(k=>appState.storage.get(k)));
        if(current!==appState.account)return;
        for(const [key,v] of recent||[])ledger.set(key,v);
        appState.nextSendAt=Math.max(appState.nextSendAt,Number(wait)||0);
        appState.stagedSchedules=schedules||[];appState.journalEntries=logs||[];
        if(batch?.revision!==appState.retryBatch?.revision){
          appState.retryBatch=batch;drawJournal();appState.resumingBatch=undefined;appState.verified.clear();
          $('resume').hidden=!batch?.groups.length;
          return status('Очередь изменилась в другой вкладке. Проверьте журнал и пропуски перед отправкой.',true);
        }
      }
      await publishLocked();
    });
  }catch{status('Не удалось открыть очередь. Проверьте локальное хранилище.',true)}
}
async function publishLocked() {
  if (appState.active || !appState.client) return;
  if (Date.now() < appState.nextSendAt) {
    status(`Telegram просит подождать ${Math.ceil((appState.nextSendAt - Date.now()) / 1000)} сек.`, true);
    return;
  }
  const groupsToSend = appState.groups.filter(group => selected.has(group.id));
  const body = $("body").value.trim();
  const files = [...appState.photos];
  const interval = $("interval").valueAsNumber;
  const first = $("publish-mode").value === "schedule" ? new Date($("schedule-date").value).getTime() : null;
  const repeat = $("repeat").checked;
  if (!groupsToSend.length || (!body && !files.length) || body.length > (files.length ? 1024 : 4096)
      || !Number.isInteger(interval) || interval < minInterval || interval > 86400) {
    status(`Проверьте группы, текст и паузу: от ${minInterval} сек. Лимит текста — 1024 символа с фото или 4096 без фото.`, true);
    return;
  }
  let times;
  if (first !== null) {
    try {
      times = scheduledTimes(first, interval, groupsToSend.length);
    } catch (error) {
      status(error.message, true);
      return;
    }
  }
  if (!await askToSend(groupsToSend, body, interval, times)) return;

  const prior = new Set(appState.retryBatch?.groups.filter(group => group.outcome !== "uncertain" || appState.verified.has(group.id)).map(group => group.id));
  const restored = appState.retryBatch && appState.resumingBatch === appState.retryBatch && appState.retryBatch.body === body &&
    groupsToSend.every(group => prior.has(group.id)) &&
    files.length === appState.retryBatch.files.length && files.every((file, i) => file === appState.retryBatch.files[i]);
  if (appState.retryBatch?.groups.length && !restored && !window.confirm(
    "В журнале есть незавершённая очередь. Заменить её новым объявлением?")) return;

  const signalController = new AbortController();
  appState.active = signalController;
  const { signal } = signalController;
  setBusy(true);
  const targets = groupsToSend.map((group, index) => ({ ...group, when: times?.[index] }));
  const pending = restored ? [...appState.retryBatch.groups] : targets.map(group => ({ id: group.id, title: group.title }));
  const approved=restored?new Set(appState.verified):new Set();
  appState.verified.clear();
  appState.resumingBatch = undefined;
  const outcomes = new Map();
  const batchId=crypto.randomUUID();
  const scheduledDraft={body,files,interval};
  appState.retryBatch = { groups: pending, body, files, interval, first, revision:batchId };
  // Keep a local reference: signing out during the queue clears retryBatch.
  const batch = appState.retryBatch;
  await writeDraft();
  $('pub-progress').hidden=false;
  $('pub-bar').max=targets.length;$('pub-bar').value=0;
  $('pub-step').textContent='Подготовка · '+targets.length+' групп';
  const persistQueue = async () => {
    batch.groups = remainingGroups(pending, outcomes);
    if (appState.retryBatch !== batch) return;
    $("resume").hidden = !batch.groups.length;
    await saveLocal("retry", batch);
  };
  await persistQueue();
  try {
    const identity = await messageIdentity(body, files);
    let uploads;
    let stored=null;
    const upload = async () => {
      const list = [];
      for (const file of files) {
        if (signal.aborted) throw Object.assign(new Error("Stopped"), { definitelyNotSent: true });
        status(`Загружаю фото ${list.length + 1} из ${files.length}…`);
        list.push(await appState.client.uploadFile({ file: await preparePhoto(file), workers: 1 }));
      }
      return list;
    };
    let skipped=0;
    const reviewed=new Set();
    const result = await runQueue({
      groups: targets, identity, ledger, signal, repeat,
      approved,
      check:async group=>{
        $('pub-step').textContent='Проверка прав · '+(reviewed.size+1)+' из '+targets.length+' · '+group.title;
        return checkGroup(appState.client,group,files.length>0);
      },
      rejected: error => error.definitelyNotSent || /^(FLOOD_WAIT|SLOWMODE_WAIT|PEER_FLOOD|CHAT_WRITE_FORBIDDEN|CHAT_SEND_[A-Z_]+_FORBIDDEN|SCHEDULE_DATE_INVALID|SCHEDULE_TOO_MUCH|SEND_AS_PEER_INVALID)(?:_\d+)?$/.test(error.errorMessage ?? ""),
      pause: sig => {
        if (times) return Promise.resolve();
        status(`Пауза между отправками: ${interval} сек.`);
        return waitSeconds(interval, sig);
      },
      beforeSend: async (sig, group) => {
        if (document.hidden) {
          // Browsers throttle background tabs; sending waits until the tab is visible again.
          const step = $("pub-step").textContent;
          $("pub-step").textContent = "Пауза: вкладка в фоне. Вернитесь на неё, чтобы продолжить.";
          status("Отправка на паузе, пока вкладка в фоне. Вернитесь на неё, чтобы продолжить.");
          await waitForEvent(document, "visibilitychange", () => !document.hidden, sig);
          $("pub-step").textContent = step;
        }
        if (sig.aborted) return;
        if (!uploads && !stored && files.length) uploads = await upload();
        if (group.when && group.when <= Date.now() + 5000) {
          throw new Error("Время отложенного сообщения уже наступило. Выберите новое время и продолжите очередь.");
        }
      },
      record: async (group, outcome) => {
        outcomes.set(group.id, outcome);
        await saveLocal("ledger", [...ledger]);
        await persistQueue();
      },
      send: async group => {
        status(`Отправляю в «${group.title}»…`);
        const when = group.when ? Math.floor(group.when / 1000) : undefined;
        let response;
        try {
          response = await sendPost(appState.client, group, body, stored ?? uploads ?? [], when);
        } catch (error) {
          // Telegram rejected the media before sending: upload fresh copies once.
          if (!files.length || !staleMedia(error)) throw error;
          stored = null;
          uploads = await upload();
          response = await sendPost(appState.client, group, body, uploads, when);
        }
        if (files.length && !stored) {
          const photosSent = sentPhotos(response);
          if (photosSent.length === files.length) stored = photosSent;
        }
        if (group.when) {
          appState.stagedSchedules.unshift({ group: { id: group.id, title: group.title }, date: group.when,
            draft:scheduledDraft, ids: scheduledIds(response) });
          await saveLocal("schedules", appState.stagedSchedules);
        }
      },
      notify: async (group, outcome, error) => {
        reviewed.add(group.id);
        $('pub-bar').value=reviewed.size;
        $('pub-step').textContent='Проверено '+reviewed.size+' из '+targets.length+' · '+group.title;
        if(outcome==='skipped')skipped++;
        if (outcome === "already") outcomes.set(group.id, "sent");
        if (outcome === "sent") {
          postedAt.set(group.id, group.when || Date.now());
          await saveLocal("posted", [...postedAt]);
        }
        if (outcome === "uncertain") outcomes.set(group.id, "uncertain");
        const messages = {
          skipped: "пропуск · нет прав или группа недоступна",
          already: "уже отправлено",
          uncertain: "доставка не подтверждена, проверьте группу в Telegram",
          sent: times ? "принято планировщиком Telegram" : "опубликовано",
        };
        await journal(`${group.title} · ${messages[outcome] ?? `Проверьте доставку. ${errorText(error)}`}`,
          outcome === "failed" || outcome === "uncertain");
      },
    });
    const final = result.failed || signal.aborted ? "Очередь остановлена" : "Очередь завершена";
    $('pub-step').textContent=final+' · проверено '+reviewed.size+' из '+targets.length+' · пропусков по правам: '+skipped;
    status(`${final}. ${times ? "Запланировано" : "Отправлено"}: ${result.sent}.`, result.failed);
  } catch (error) {
    status(error?.message?.startsWith("Время отложенного") ? error.message : errorText(error), true);
  } finally {
    await persistQueue();
    if(batch.groups.length)$('pub-step').textContent+=' · осталось: '+batch.groups.length;
    appState.active = undefined;
    $("repeat").checked = false;
    setBusy(false);
  }
}


export function restoreQueue(){
  if(!appState.retryBatch||appState.active)return;
  const list=$('retry-list');
  list.replaceChildren();
  const choices=[];
  for(const g of appState.retryBatch.groups){
    const row=document.createElement('label'),box=document.createElement('input');
    const absent=!appState.groups.some(item=>item.id===g.id);
    box.type='checkbox';box.disabled=absent;
    box.checked=!absent&&g.outcome!=='uncertain';
    const reason=absent?'недоступна':g.outcome==='uncertain'?'доставка не подтверждена':g.outcome==='failed'?'ограничена отправка':'ожидает';
    row.append(box,g.title+' · '+reason);list.append(row);choices.push([g,box]);
  }
  $('retry-apply').onclick=()=>{
    const chosen=choices.filter(([,box])=>box.checked&&!box.disabled).map(([g])=>g);
    if(!chosen.length)return alert('Отметьте хотя бы одну доступную группу.');
    const unsure=chosen.filter(g=>g.outcome==='uncertain');
    if(unsure.length&&!confirm('Вы проверили в Telegram, включая отложенные сообщения, что публикаций нет? При повторе возможны дубли.'))return;
    if(($('body').value.trim()||appState.photos.length)&&!confirm('Заменить текущий черновик сохранённой очередью?'))return;
    appState.verified=new Set(unsure.map(g=>g.id));
    appState.resumingBatch=appState.retryBatch;
    $('body').value=appState.retryBatch.body;
    updatePhotos(appState.retryBatch.files);
    $('interval').value=appState.retryBatch.interval;
    $('publish-mode').value=appState.retryBatch.first===null?'now':'schedule';
    $('schedule-date').value=appState.retryBatch.first>Date.now()?localDateInput(appState.retryBatch.first):'';
    $('repeat').checked=false;
    selected.clear();for(const g of chosen)selected.add(g.id);
    scheduleLabel();renderGroups();changed();$('retry-dialog').close();
    status('Восстановлено групп: '+selected.size+'. Проверьте объявление перед отправкой.');
  };
  $('retry-dialog').showModal();
}
