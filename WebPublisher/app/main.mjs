// Entry point: wires the screens together and starts the app.
import {setupPwa} from "./pwa.mjs";
import {setupLoginUi} from "./login-ui.mjs";
import {loading} from "../progress.mjs";
import {$, appState, login, status} from "./context.mjs";
import {authLost, canStartApp, setupVault, signIn, signOut} from "./session.mjs";
import {createMarket} from "../market.mjs";
import {loadGroups, renderGroups} from "./groups.mjs";
import {setupDirectory} from "../directory.mjs";
import {clearDraft, directorySet, openSaved, saveCurrent} from "./library.mjs";
import {addImages, publisherTools} from "./draft.mjs";
import {setupGuide} from "../guide.mjs";
import {publish, restoreQueue, scheduleLabel} from "./sending.mjs";


function directorySession(){
  const blocked=Boolean(appState.active||loading()||appState.market.updating()||appState.studioBusy);
  if(!$('directory').open)appState.cachedStats=null;
  return {groups: appState.groups,logged:Boolean(appState.account&&appState.client),blocked,ids:appState.market.selection(),
    get stats(){return appState.cachedStats??=appState.market.directoryStats()}};
}

function startApp() {
  if (!canStartApp()) {
    $("boot-status").textContent = "Откройте TG Market Assistant отдельной вкладкой по защищённому адресу.";
    $("boot-status").hidden = false;
    return;
  }
  const app = $("app");
  appState.market = createMarket(()=>appState.client,()=>Boolean(appState.active),authLost,loadGroups);
  app.inert = false;
  app.hidden = false;
  appState.clearDirectory=setupDirectory({session:directorySession,refresh:loadGroups,add:appState.market.addGroups,save:directorySet});
  publisherTools();setupGuide();
  // Updates wait while a queue is sending or Finder is loading.
  setupPwa(() => Boolean(appState.active) || loading());
  setupLoginUi();
  setupVault();
  login.addEventListener("submit", signIn);
  $("search").addEventListener("input", renderGroups);
  $("folders").addEventListener("change", renderGroups);
  $("publish-mode").addEventListener("change", scheduleLabel);
  $("schedule-date").addEventListener("input", scheduleLabel);
  $("open-templates").addEventListener("click", () => openSaved("templates"));
  $("open-sets").addEventListener("click", () => openSaved("sets"));
  $("open-schedule").addEventListener("click", () => openSaved("schedules"));
  $("save-current").addEventListener("click", () => saveCurrent());
  $("new-template").addEventListener("click", clearDraft);
  $("resume").addEventListener("click", restoreQueue);
  $("reload").addEventListener("click", loadGroups);
  $("review").addEventListener("click", publish);
  $("stop").addEventListener("click", () => appState.active?.abort());
  $("photo").addEventListener("change", () => {
    const files = Array.from($("photo").files);
    $('photo').value='';
    addImages(files);
  });
  $("logout").addEventListener("click", () => signOut({ remote: true }));
  $("brand").addEventListener("click", event => {
    // Reloading would silently end a session that was not saved.
    event.preventDefault();
    if (appState.account) $("find-tab").click(); else window.scrollTo(0, 0);
  });
  window.addEventListener("beforeunload", event => {
    if (appState.account && !appState.remembered) { event.preventDefault(); event.returnValue = true; }
  });
  status("Веб-версия готова к подключению.");
}
startApp();
