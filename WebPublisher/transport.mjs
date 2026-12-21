import { Api } from "teleproto";
import { generateRandomLong } from "teleproto/Helpers.js";

const sendOptions = { maxRetryCount: 0, timeout: 60000 };

export function groupFolders(filters, groups) {
  const raw = peer => peer.channelId != null ? `c${peer.channelId}` : `g${peer.chatId}`;
  return filters.filter(filter => filter instanceof Api.DialogFilter || filter instanceof Api.DialogFilterChatlist)
    .map(filter => {
      const included = new Set([...filter.pinnedPeers, ...filter.includePeers].map(raw));
      const excluded = new Set((filter.excludePeers ?? []).map(raw));
      const ids = groups.filter(group => !excluded.has(group.raw) && (
        included.has(group.raw) || (filter.groups &&
          !(filter.excludeArchived && group.archived) && !(filter.excludeRead && !group.unread) &&
          !(filter.excludeMuted && group.muted))
      )).map(group => group.id);
      return { id: String(filter.id), title: filter.title.text, ids: new Set(ids) };
    });
}

export async function preparePhoto(file) {
  if (file.size <= 800 * 1024) return file;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    const ratio = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const result = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .86));
    if (result && result.size < file.size) {
      return new File([result], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
    }
  } catch {
    // The original remains usable when the browser cannot decode it for compression.
  } finally {
    bitmap?.close();
  }
  return file;
}

// Items are either uploaded files or photos Telegram already stores.
// Reusing stored photos avoids re-processing and does not depend on how long
// Telegram keeps uploaded file parts during a long queue.
export function inputMedia(item) {
  return item instanceof Api.Photo
    ? new Api.InputMediaPhoto({ id: new Api.InputPhoto({ id: item.id, accessHash: item.accessHash, fileReference: item.fileReference }) })
    : new Api.InputMediaUploadedPhoto({ file: item });
}

// Photos of the sent message or album, in the order they were attached.
export function sentPhotos(response) {
  const updates = response?.updates ?? (response?.update ? [response.update] : []);
  return updates.map(update => update.message)
    .filter(message => message?.media?.photo instanceof Api.Photo)
    .sort((a, b) => a.id - b.id)
    .map(message => message.media.photo);
}

// Errors that mean the reused or uploaded media was rejected before sending.
export function staleMedia(error) {
  return /^(FILE_REFERENCE_(?:EXPIRED|INVALID)|FILE_REFERENCE_\d+_EXPIRED|MEDIA_EMPTY|PHOTO_INVALID|FILE_ID_INVALID|FILE_PART_\d+_MISSING|FILE_PARTS_INVALID)$/.test(error?.errorMessage ?? "");
}

export async function sendPost(client, group, body, uploads, scheduleDate) {
  const options = { peer: group.peer, scheduleDate };
  if (group.supergroup) options.sendAs = new Api.InputPeerSelf();
  const media = inputMedia;
  if (uploads.length < 2) {
    const args = { ...options, message: body, randomId: generateRandomLong() };
    return client.invoke(uploads.length
      ? new Api.messages.SendMedia({ ...args, media: media(uploads[0]) })
      : new Api.messages.SendMessage(args), undefined, sendOptions);
  }
  const items = [];
  for (const file of uploads) {
    const photo = file instanceof Api.Photo ? file : (await client.invoke(
      new Api.messages.UploadMedia({ peer: group.peer, media: media(file) }), undefined, sendOptions)).photo;
    if (!(photo instanceof Api.Photo)) throw new Error("Telegram did not return an album photo");
    items.push(new Api.InputSingleMedia({
      media: new Api.InputMediaPhoto({
        id: new Api.InputPhoto({ id: photo.id, accessHash: photo.accessHash, fileReference: photo.fileReference }),
      }),
      randomId: generateRandomLong(), message: items.length ? "" : body,
    }));
  }
  if (scheduleDate && scheduleDate * 1000 <= Date.now() + 5000) {
    throw Object.assign(new Error("Scheduled time expired"), { definitelyNotSent: true, errorMessage: "SCHEDULE_DATE_INVALID" });
  }
  return client.invoke(new Api.messages.SendMultiMedia({ ...options, multiMedia: items }), undefined, sendOptions);
}

export function scheduledIds(response) {
  const updates = response?.updates ?? (response?.update ? [response.update] : []);
  return updates.filter(update => update instanceof Api.UpdateNewScheduledMessage)
    .map(update => update.message.id);
}

export function cancelScheduled(client, group, ids) {
  return client.invoke(new Api.messages.DeleteScheduledMessages({ peer: group.peer, id: ids }), undefined, sendOptions);
}

export function rescheduleMessage(client, group, id, timestamp) {
  return client.invoke(new Api.messages.EditMessage({ peer: group.peer, id, scheduleDate: Math.floor(timestamp / 1000) }),
    undefined, sendOptions);
}

// Resolve current restrictions immediately before sending, including changes since login.
export async function checkGroup(client, group, photos) {
  const chat = await client.getEntity(group.peer);
  if (!chat || chat.left || chat.deactivated || chat.migratedTo || chat.broadcast ||
      /Forbidden|Empty/.test(chat.className) || chat.adminRights?.anonymous) return false;
  if (chat.creator || chat.adminRights) return true;
  const personal = chat.bannedRights;
  const effective = personal && (!personal.untilDate || personal.untilDate*1000>Date.now()) ? personal : null;
  return ![effective,chat.defaultBannedRights].some(rule => rule &&
    (rule.viewMessages || rule.sendMessages || (photos ? rule.sendMedia || rule.sendPhotos : rule.sendPlain)));
}
