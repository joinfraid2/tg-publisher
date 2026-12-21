import { test } from "node:test";
import assert from "node:assert/strict";
import { safeName, orderedNames, remainingGroups, scheduledTimes } from "./storage.mjs";
import { Api } from "teleproto";
import { cancelScheduled, groupFolders, rescheduleMessage, scheduledIds, sendPost } from "./transport.mjs";

test("schedule spaces groups and rejects an expired selection", () => {
  assert.deepEqual(scheduledTimes(30600, 60, 3, 0), [30600, 90600, 150600]);
  assert.throws(() => scheduledTimes(5000, 60, 3, 0));
  assert.throws(() => scheduledTimes(NaN, 60, 3, 0));
});

test("continuation retains pending and uncertain groups in order", () => {
  const groups = [{ id: "1", title: "A" }, { id: "2", title: "B" }, { id: "3", title: "C" }];
  const remainder = remainingGroups(groups, new Map([["1", "sent"], ["2", "uncertain"]]));
  assert.deepEqual(remainder, [{ id: "2", title: "B", outcome: "uncertain" }, { id: "3", title: "C", outcome: "pending" }]);
  assert.deepEqual(remainingGroups(remainder, new Map([["3", "sent"]])), [remainder[0]]);
  assert.equal(safeName(" __proto__ "), "");
  assert.equal(safeName(" Продажа "), "Продажа");
  assert.deepEqual(orderedNames({ Я: 2, А: 1 }), ["А", "Я"]);
});

test("Telegram folders include pinned groups and honour group exclusions", () => {
  const text = new Api.TextWithEntities({ text: "Папка", entities: [] });
  const group = chatId => new Api.InputPeerChat({ chatId });
  const filter = new Api.DialogFilter({ id: 7, title: text, groups: true,
    excludeRead: true, pinnedPeers: [group(1)], includePeers: [], excludePeers: [group(2)] });
  const result = groupFolders([filter], [
    { id: "1", raw: "g1" }, { id: "2", raw: "g2", unread: true }, { id: "3", raw: "g3", unread: true },
    { id: "4", raw: "g4" },
  ]);
  assert.equal(result[0].title, "Папка");
  assert.deepEqual([...result[0].ids], ["1", "3"]);
});

test("text, photo and albums use the user's identity and Telegram's schedule", async () => {
  const calls = [];
  const photo = new Api.Photo({ id: 1, accessHash: 2, fileReference: Buffer.from([1]) });
  const client = { invoke: async request => {
    calls.push(request);
    return request instanceof Api.messages.UploadMedia ? { photo } : {};
  }};
  const group = { peer: new Api.InputPeerChat({ chatId: 1 }), supergroup: true };
  const uploaded = new Api.InputFile({ id: 1, parts: 1, name: "photo.jpg", md5Checksum: "" });
  const date = Math.floor(Date.now() / 1000) + 600;
  await sendPost(client, group, "Текст", [], date);
  await sendPost(client, group, "Фото", [uploaded], date);
  await sendPost(client, group, "Альбом", [uploaded, uploaded], date);
  const [text, single, firstUpload, secondUpload, album] = calls;
  assert(text instanceof Api.messages.SendMessage);
  assert(single instanceof Api.messages.SendMedia);
  assert(firstUpload instanceof Api.messages.UploadMedia);
  assert(secondUpload instanceof Api.messages.UploadMedia);
  assert(album instanceof Api.messages.SendMultiMedia);
  for (const request of [text, single, album]) {
    assert.equal(request.scheduleDate, date);
    assert(request.sendAs instanceof Api.InputPeerSelf);
  }
  assert.deepEqual(album.multiMedia.map(item => item.message), ["Альбом", ""]);
  assert.deepEqual(scheduledIds({ updates: [new Api.UpdateNewScheduledMessage({ message: { id: 42 } })] }), [42]);
  await cancelScheduled(client, group, [42]);
  await rescheduleMessage(client, group, 42, date * 1000);
  assert(calls[5] instanceof Api.messages.DeleteScheduledMessages);
  assert(calls[6] instanceof Api.messages.EditMessage);
  assert.equal(calls[6].scheduleDate, date);
});
import { deleteAccount } from "./storage.mjs";
test("deleteAccount removes only that account's records", async () => {
  const range = [];
  const tx = { objectStore: () => ({ delete: r => { range.push(r); setTimeout(() => tx.oncomplete()); } }) };
  globalThis.IDBKeyRange = { bound: (a, b) => ({ a, b }) };
  await deleteAccount({ transaction: () => tx }, "42");
  assert.deepEqual(range, [{ a: "42:", b: "42:\uffff" }]);
});
