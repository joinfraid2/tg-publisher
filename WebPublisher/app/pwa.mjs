// Installable app: registers the service worker, offers updates and install.
// Updates are never applied by themselves: reloading would end a session that
// was not saved or interrupt a send queue, so the person decides when.
import {appState, status} from "./context.mjs";

const $ = id => document.getElementById(id);
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

export function setupPwa(busy) {
  setupInstall();
  if (!("serviceWorker" in navigator) || !isSecureContext) return;
  let asked = false, reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (asked && !reloading) { reloading = true; location.reload(); }
  });
  navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" }).then(registration => {
    const offer = worker => {
      if (!worker || !navigator.serviceWorker.controller) return;
      const box = $("update-box");
      const refresh = () => {
        const working = busy();
        $("update-now").disabled = working;
        $("update-note").textContent = working ? "Обновим, когда закончится отправка или загрузка."
          : appState.account && !appState.remembered ? "Сеанс не сохранён: после обновления нужно будет войти заново."
            : "Обновление займёт пару секунд.";
      };
      refresh();
      const timer = setInterval(refresh, 2000);
      box.hidden = false;
      $("update-now").onclick = () => {
        if (busy()) return;
        asked = true;
        $("update-now").disabled = true;
        worker.postMessage("activate-update");
      };
      $("update-later").onclick = () => { box.hidden = true; clearInterval(timer); };
    };
    if (registration.waiting) offer(registration.waiting);
    registration.addEventListener("updatefound", () => {
      const worker = registration.installing;
      worker?.addEventListener("statechange", () => { if (worker.state === "installed") offer(worker); });
    });
    // Look for a new version when the app comes back to the screen and every hour.
    const check = () => registration.update().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
    setInterval(check, 3600000);
  }).catch(() => {});
}

function setupInstall() {
  let prompt = null;
  const help = $("install-help");
  const paint = () => {
    $("install-app").hidden = !prompt || standalone();
    $("install-now").hidden = !prompt;
    $("install-help-open").hidden = standalone();
  };
  addEventListener("beforeinstallprompt", event => { event.preventDefault(); prompt = event; paint(); });
  addEventListener("appinstalled", () => { prompt = null; paint(); help.open && help.close(); status("Приложение установлено. Его можно открыть с главного экрана или из меню приложений."); });
  const install = async () => {
    if (!prompt) { help.showModal(); return; }
    const event = prompt;
    prompt = null; paint();
    await event.prompt();
    await event.userChoice.catch(() => {});
  };
  $("install-app").onclick = install;
  $("install-now").onclick = install;
  $("install-help-open").onclick = () => help.showModal();
  $("install-close").onclick = () => help.close();
  paint();
}
