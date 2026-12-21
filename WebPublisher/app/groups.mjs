// Telegram groups for Publisher: loading and the selectable list.
import {beginProgress, loading} from "../progress.mjs";
import {$, appState, selected, status} from "./context.mjs";
import {Api} from "teleproto";
import {groupFolders} from "../transport.mjs";
import {errorText} from "./session.mjs";
import {changed} from "./draft.mjs";

export async function loadGroups() {
  if(loading()||!appState.client)return;
  const progress=beginProgress('Загружаем группы Telegram');
  const current = appState.client;
  $("reload").disabled = true;
  status("Загружаю группы…");
  try {
    const list = [];
    for await (const dialog of current.iterDialogs({})) {
      if(appState.client!==current)return;
      const entity = dialog.entity;
      if (!dialog.isGroup || !entity || entity.left || entity.deactivated || entity.migratedTo) continue;
      list.push({
        id: String(dialog.id), title: dialog.title || "Группа без названия",
        names:[entity.username,...(entity.usernames||[]).filter(u=>u.active).map(u=>u.username)].filter(Boolean),
        members:entity.participantsCount,
        protectedContent: Boolean(entity.noforwards), peer: dialog.inputEntity, supergroup: Boolean(entity.megagroup),
        raw: `${entity.megagroup ? "c" : "g"}${entity.id}`,
        archived: Boolean(dialog.archived), unread: Boolean(dialog.unreadCount || dialog.dialog?.unreadMark),
        muted: (dialog.dialog?.notifySettings?.muteUntil ?? 0) > Date.now() / 1000,
      });
      progress.update('Загружаем группы Telegram','Найдено групп: '+list.length);
    }
    progress.update('Загружаем папки Telegram','Найдено групп: '+list.length);
    let folderError=false;
    const dialogFilters = await current.invoke(new Api.messages.GetDialogFilters(), undefined, { timeout: 12000 })
      .then(response => response.filters ?? []).catch(() => {folderError=true;return []});
    if (appState.client !== current) return;
    appState.groups = list.sort((a, b) => a.title.localeCompare(b.title, "ru"));
    for (const id of selected) if (!appState.groups.some(group => group.id === id)) selected.delete(id);
    appState.availableFolders = groupFolders(dialogFilters, appState.groups);
    await appState.market.groups(appState.groups.filter(g=>!g.protectedContent),appState.availableFolders);
    $("folders").replaceChildren(new Option("Все группы", ""), ...appState.availableFolders.map(
      folder => new Option(folder.title, folder.id)));
    renderGroups();
    appState.cachedStats=null;
    status(`Групп загружено: ${appState.groups.length}.`);
    progress.finish(folderError?'Группы загружены без папок':'Группы загружены', 'Групп: '+appState.groups.length+(folderError?' · Нажмите «Обновить группы», чтобы повторить.':' · Папок: '+appState.availableFolders.length),folderError);
    return true;
  } catch (error) {
    if (appState.client === current) {
      status(errorText(error), true);
      $('info').textContent='Не удалось загрузить группы. Нажмите «Обновить группы».';
      progress.finish('Ошибка загрузки групп',errorText(error),true);
    }
  } finally {
    $("reload").disabled = Boolean(appState.active);
  }
}

export function renderGroups() {
  const container = $("groups");
  const query = $("search").value.trim().toLocaleLowerCase("ru");
  const handle = query.replace(/^@/, "");
  const folder = appState.availableFolders.find(item => item.id === $("folders").value);
  container.replaceChildren();
  for (const group of appState.groups) {
    if (folder && !folder.ids.has(group.id) || !(group.title.toLocaleLowerCase("ru").includes(query) ||
      handle && group.names?.some(name => name.toLowerCase().includes(handle)))) continue;
    const label = document.createElement("label");
    label.className = "group";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = selected.has(group.id);
    input.disabled = Boolean(appState.active);
    input.addEventListener("change", () => {
      if (input.checked) selected.add(group.id);
      else selected.delete(group.id);changed();
      renderGroups();
      for (const candidate of container.querySelectorAll("input")) {
        if (candidate.value === group.id) { candidate.focus({ preventScroll: true }); break; }
      }
    });
    input.value = group.id;
    label.append(input, document.createTextNode(group.title));
    container.append(label);
  }
  if (!container.children.length) container.textContent = appState.groups.length ? "Нет совпадений." : "Доступных групп пока нет.";
  $("selection-count").textContent = `Выбрано ${selected.size}`;
  $("review").disabled = Boolean(appState.active) || selected.size === 0;
}
