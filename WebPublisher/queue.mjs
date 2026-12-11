export async function runQueue({ groups, identity, ledger, send, pause, beforeSend, notify, signal }) {
  let sent = 0;
  for (const group of groups) {
    if (signal.aborted) break;
    const key = `${identity}:${group.id}`;
    const previous = ledger.get(key);
    if (previous) {
      notify(group, previous === "sent" ? "already" : "uncertain");
      continue;
    }
    if (sent > 0) await pause(signal);
    if (signal.aborted) break;
    await beforeSend(signal);
    if (signal.aborted) break;
    ledger.set(key, "uncertain");
    try {
      await send(group);
    } catch (error) {
      notify(group, "failed", error);
      return { sent, failed: true };
    }
    ledger.set(key, "sent");
    sent += 1;
    notify(group, "sent");
  }
  return { sent, failed: false };
}

export function waitForEvent(target, type, until, signal) {
  if (until() || signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const finish = () => {
      target.removeEventListener(type, check);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const check = () => { if (until()) finish(); };
    target.addEventListener(type, check);
    signal.addEventListener("abort", finish, { once: true });
  });
}

export function waitSeconds(seconds, signal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, seconds * 1000);
    signal.addEventListener("abort", finish, { once: true });
  });
}
