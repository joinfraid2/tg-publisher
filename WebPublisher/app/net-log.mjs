// Records what happened to the connections to Telegram, so a failed sign-in
// can say why: the socket never opened, closed with a code, or the page's
// security policy refused it. Only host names, events and codes are kept.
import {WebSocketTransport} from "teleproto";

const events = [];
let violation = "";
const host = url => { try { return new URL(url).host; } catch { return "?"; } };
function note(text) {
  events.push(`${new Date().toISOString().slice(11, 19)} ${text}`);
  if (events.length > 20) events.shift();
}
document.addEventListener("securitypolicyviolation", event => {
  if (/^wss?:/.test(event.blockedURI || "")) {
    violation = `${event.violatedDirective || event.effectiveDirective} ${host(event.blockedURI)}`;
    note("CSP: " + violation);
  }
});

export class LoggedWebSocketTransport extends WebSocketTransport {
  webSocket(url, protocols) {
    const name = host(url);
    note("открываю " + name);
    let socket;
    try { socket = new WebSocket(url, protocols); } catch (error) { note(`ошибка создания ${name}: ${error?.name ?? "Error"}`); throw error; }
    socket.addEventListener("open", () => note("открыто " + name));
    socket.addEventListener("error", () => note("ошибка " + name));
    socket.addEventListener("close", event => note(`закрыто ${name}, код ${event.code}${event.wasClean ? "" : ", обрыв"}`));
    return socket;
  }
}

export function resetNetLog() { events.length = 0; violation = ""; }
// A short line for the person and a full list for a screenshot.
export function netSummary() {
  if (violation) return "Браузер заблокировал соединение правилами безопасности страницы (" + violation + ").";
  const last = events.at(-1);
  if (!events.length) return "Соединение с Telegram даже не начиналось.";
  if (events.some(line => line.includes("открыто "))) return "Соединение открылось, но Telegram не ответил. Последнее событие: " + last.slice(9) + ".";
  return "Соединение с сервером Telegram не открылось. Последнее событие: " + last.slice(9) + ".";
}
export const netEvents = () => events.slice();
