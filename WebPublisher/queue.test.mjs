import { test } from "node:test";
import assert from "node:assert/strict";
import { runQueue, waitForEvent } from "./queue.mjs";

const groups = [{ id: "1" }, { id: "2" }];
const base = () => ({
  groups, identity: "ad", ledger: new Map(), signal: new AbortController().signal,
  beforeSend: async () => {}, notify: () => {}, send: async () => {}, pause: async () => {},
});

test("uses the pause between groups and skips repeated posts", async () => {
  const options = base();
  const calls = [];
  options.send = async group => calls.push(group.id);
  options.pause = async () => calls.push("pause");
  assert.deepEqual(await runQueue(options), { sent: 2, failed: false });
  assert.deepEqual(await runQueue(options), { sent: 0, failed: false });
  assert.deepEqual(calls, ["1", "pause", "2"]);
});

test("an uncertain send stops the queue and retains the remaining group", async () => {
  const options = base();
  const calls = [];
  options.send = async group => {
    calls.push(group.id);
    if (group.id === "1") throw new Error("offline");
  };
  assert.deepEqual(await runQueue(options), { sent: 0, failed: true });
  assert.deepEqual(await runQueue(options), { sent: 1, failed: false });
  assert.deepEqual(calls, ["1", "2"]);
});

test("stop while waiting for the foreground avoids sending", async () => {
  const options = base();
  const controller = new AbortController();
  options.signal = controller.signal;
  const document = new EventTarget();
  options.beforeSend = signal => waitForEvent(document, "visible", () => false, signal);
  const queue = runQueue(options);
  controller.abort();
  assert.deepEqual(await queue, { sent: 0, failed: false });
  assert.equal(options.ledger.size, 0);
});

test("a confirmed rejection keeps the group eligible for a later attempt", async () => {
  const options = base();
  options.rejected = () => true;
  options.send = async () => { throw new Error("Telegram rejected the request"); };
  assert.deepEqual(await runQueue(options), { sent: 0, failed: true });
  assert.equal(options.ledger.size, 0);
  options.send = async () => {};
  assert.deepEqual(await runQueue(options), { sent: 2, failed: false });
});
