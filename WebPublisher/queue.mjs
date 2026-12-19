export async function runQueue({ groups, identity, ledger, send, pause, beforeSend, notify, signal, approved = new Set(), check = async () => true, record = () => {}, repeat = false, rejected = () => false }) {
  let sent = 0;
  const local = error => /^(CHAT_WRITE_FORBIDDEN|CHAT_SEND_[A-Z_]+_FORBIDDEN|CHANNEL_PRIVATE|USER_BANNED_IN_CHANNEL|CHAT_ADMIN_REQUIRED|CHAT_FORBIDDEN|SEND_AS_PEER_INVALID)$/.test(error?.errorMessage);
  const skip = async (group,error) => {
    await record(group,"failed");
    await notify(group,"skipped",error);
  };
  for (const group of groups) {
    if (signal.aborted) break;
    const key = `${identity}:${group.id}${group.when ? `:${group.when}` : ""}`;
    const previous = ledger.get(key);
    if (previous && !(previous === "uncertain" && approved.has(group.id)) && !(repeat && previous === "sent")) {
      await notify(group, previous === "sent" ? "already" : "uncertain");
      continue;
    }
    if (sent > 0) await pause(signal);
    if (signal.aborted) break;
    try {
      if (!await check(group)) { await skip(group); continue; }
      if (signal.aborted) break;
      await beforeSend(signal, group);
    } catch(error) {
      if(local(error)){ await skip(group,error); continue; }
      await notify(group,"failed",error);
      return {sent,failed:true};
    }
    if (signal.aborted) break;
    ledger.set(key, "uncertain");
    await record(group, "uncertain");
    if (signal.aborted) {
      if (previous) ledger.set(key, previous);
      else ledger.delete(key);
      await record(group, "pending");
      break;
    }
    try {
      await send(group);
    } catch (error) {
      if (local(error) || rejected(error)) {
        if (previous) ledger.set(key, previous);
        else ledger.delete(key);
        if(local(error)){ await skip(group,error); continue; }
        await record(group, "pending");
      }
      await notify(group, "failed", error);
      return { sent, failed: true };
    }
    ledger.set(key, "sent");
    sent += 1;
    await record(group, "sent");
    await notify(group, "sent");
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
