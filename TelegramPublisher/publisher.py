import asyncio
import hashlib
import io
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image, ImageOps
from telethon import TelegramClient, errors, functions, types, utils


DATA = Path(os.environ.get("TGP_DATA_DIR") or Path(__file__).resolve().parent / "data")
SEND_IDLE_SECONDS = 60
PHOTO_TARGET_BYTES = 800 * 1024
PHOTO_MAX_EDGE = 1920


class SendStalledError(TimeoutError):
    pass


def read_json(path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


def save_json(path, value):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(str(temporary), str(path))


def acquire_lock():
    handle = (DATA / "app.lock").open("a+b")
    try:
        if os.name == "nt":
            import msvcrt
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        raise
    return handle


RATE_ERRORS = (errors.FloodError, errors.PeerFloodError)


def describe(error):
    if isinstance(error, errors.PhoneCodeInvalidError):
        return "Неверный код входа. Проверь его и попробуй ещё раз."
    if isinstance(error, errors.PhoneCodeExpiredError):
        return "Код истёк. Запроси новый через «Получить код»."
    if isinstance(error, errors.PasswordHashInvalidError):
        return "Неверный пароль двухэтапной аутентификации."
    if isinstance(error, RATE_ERRORS):
        seconds = getattr(error, "seconds", 0)
        wait = " Подожди {} сек.".format(seconds) if seconds else ""
        return "Telegram ограничил операцию ({}).{}".format(type(error).__name__, wait)
    if isinstance(error, SendStalledError):
        return str(error)
    if isinstance(error, (OSError, asyncio.TimeoutError)):
        return "Сбой связи или истекло время ожидания."
    if isinstance(error, errors.RPCError):
        return "Telegram отклонил запрос ({}).".format(type(error).__name__)
    if isinstance(error, ValueError):
        return str(error)
    return "Ошибка ({}).".format(type(error).__name__)


def prepare_photo(data, name):
    try:
        with Image.open(io.BytesIO(data)) as original:
            fits = len(data) <= PHOTO_TARGET_BYTES and max(original.size) <= PHOTO_MAX_EDGE
            if fits or getattr(original, "is_animated", False):
                photo = io.BytesIO(data)
                photo.name = name
                return photo
            ImageOps.exif_transpose(original, in_place=True)
            original.thumbnail((PHOTO_MAX_EDGE, PHOTO_MAX_EDGE), Image.Resampling.LANCZOS)
            if original.has_transparency_data:
                alpha = original.convert("RGBA")
                image = Image.new("RGB", alpha.size, "white")
                image.paste(alpha, mask=alpha.getchannel("A"))
            else:
                image = original.convert("RGB")

            photo = io.BytesIO()
            for edge, quality in ((PHOTO_MAX_EDGE, 86), (PHOTO_MAX_EDGE, 76), (1600, 76), (1280, 76)):
                image.thumbnail((edge, edge), Image.Resampling.LANCZOS)
                photo.seek(0)
                photo.truncate()
                image.save(photo, "JPEG", quality=quality, optimize=True)
                if photo.tell() <= PHOTO_TARGET_BYTES:
                    break

            if photo.tell() < len(data):
                photo.name = Path(name).stem + ".jpg"
            else:
                photo = io.BytesIO(data)
                photo.name = name
            photo.seek(0)
            return photo
    except (OSError, Image.DecompressionBombError) as error:
        raise ValueError("Не удалось открыть фото: {}".format(name)) from error


def prepare_post(body, files, log):
    digest = hashlib.sha256()
    digest.update(body.encode("utf-8"))
    photos = []
    original_size = 0
    if files:
        log("Подготавливаю фото к отправке: {}.".format(len(files)))
    for name in files:
        path = Path(name)
        if not path.is_file():
            raise ValueError("Фото не найдено: {}".format(path.name))
        if path.stat().st_size > 10 * 1024 * 1024:
            raise ValueError("Фото больше 10 МБ: {}".format(path.name))
        data = path.read_bytes()
        if not data or len(data) > 10 * 1024 * 1024:
            raise ValueError("Неподходящий размер фото: {}".format(path.name))
        digest.update(hashlib.sha256(data).digest())
        original_size += len(data)
        photos.append(prepare_photo(data, path.name))
    if photos:
        upload_size = sum(len(photo.getbuffer()) for photo in photos)
        log("Фото готовы: {:.2f} МБ → {:.2f} МБ на группу.".format(
            original_size / (1024 * 1024), upload_size / (1024 * 1024)))
    return digest.hexdigest(), photos


GROUP_ERRORS = (
    errors.ChatWriteForbiddenError, errors.ChatAdminRequiredError,
    errors.ChannelPrivateError, errors.ChannelInvalidError,
    errors.ChatRestrictedError, errors.ChatSendMediaForbiddenError,
    errors.SendAsPeerInvalidError, errors.UserNotParticipantError,
    errors.UserBannedInChannelError, errors.PeerIdInvalidError,
)


def folder_group_ids(peers):
    group_peers = (types.InputPeerChat, types.InputPeerChannel, types.InputPeerChannelFromMessage)
    return {utils.get_peer_id(peer) for peer in peers if isinstance(peer, group_peers)}


def groups_in_folder(folder, dialogs, default_mute_until, now):
    included = folder_group_ids([*folder.include_peers, *folder.pinned_peers])
    excluded = folder_group_ids(getattr(folder, "exclude_peers", []))
    members = (included - excluded).intersection(dialogs)
    if not getattr(folder, "groups", False):
        return members
    for group_id, dialog in dialogs.items():
        if group_id in included or group_id in excluded:
            continue
        if folder.exclude_archived and dialog.archived:
            continue
        if folder.exclude_read and not (
                dialog.unread_count or dialog.unread_mentions_count or dialog.dialog.unread_mark):
            continue
        mute_until = dialog.dialog.notify_settings.mute_until
        if mute_until is None:
            mute_until = default_mute_until
        if folder.exclude_muted and mute_until and mute_until > now:
            if not dialog.unread_mentions_count or dialog.archived:
                continue
        members.add(group_id)
    return members


class Publisher:
    def __init__(self, log):
        self.log = log
        self.client = None
        self.login_phone = None
        self.account_id = None
        self.groups = {}

    async def connect(self, api_id, api_hash, phone, request_code=True):
        if self.client:
            await self.client.disconnect()
        self.account_id = None
        self.login_phone = None
        self.groups = {}
        session = DATA / ("account-" + phone.lstrip("+"))
        self.client = TelegramClient(
            str(session), api_id, api_hash, request_retries=0,
            flood_sleep_threshold=0, raise_last_call_error=True,
            receive_updates=False, auto_reconnect=False, connection_retries=1,
        )
        await self.client.connect()
        self.login_phone = phone
        if await self.client.is_user_authorized():
            return await self.current_account()
        if not request_code:
            return ("login_needed", None)
        await self.client.send_code_request(phone)
        return ("code", None)

    async def log_out(self):
        if self.client is None or self.account_id is None:
            raise ValueError("Аккаунт не подключён.")
        if not self.client.is_connected():
            await self.client.connect()
        if not await self.client.log_out():
            raise ValueError("Telegram не подтвердил завершение сессии.")
        self.client = None
        self.login_phone = None
        self.account_id = None
        self.groups = {}

    async def sign_in(self, step, value):
        if not self.client.is_connected():
            await self.client.connect()
        if step == "code":
            try:
                user = await self.client.sign_in(phone=self.login_phone, code=value)
            except errors.SessionPasswordNeededError:
                return ("password", None)
        else:
            user = await self.client.sign_in(password=value)
        return await self.current_account(user)

    async def current_account(self, user=None):
        if user is None:
            user = await self.client.get_me()
        if user is None or user.bot:
            raise ValueError("Нужен личный аккаунт Telegram.")
        if user.phone and user.phone != self.login_phone.lstrip("+"):
            await self.client.disconnect()
            raise ValueError("Сессия относится к другому номеру.")
        self.account_id = user.id
        return ("ready", (user.id, utils.get_display_name(user) or self.login_phone))

    async def load_groups(self):
        if not self.client.is_connected():
            await self.client.connect()
        dialogs = {}
        async for dialog in self.client.iter_dialogs():
            entity = dialog.entity
            if not dialog.is_group or not isinstance(entity, (types.Chat, types.Channel)):
                continue
            if any(getattr(entity, flag, False) for flag in ("left", "deactivated", "migrated_to")):
                continue
            dialogs[dialog.id] = dialog

        warning = None
        try:
            folders = await asyncio.wait_for(self.load_chat_folders(dialogs), 12)
        except (errors.RPCError, OSError, asyncio.TimeoutError) as error:
            folders = []
            warning = describe(error)

        self.groups = {key: (item.name or str(key), item.entity) for key, item in dialogs.items()}
        groups = sorted(((key, item[0]) for key, item in self.groups.items()),
                        key=lambda item: item[1].casefold())
        return groups, folders, warning

    async def load_chat_folders(self, dialogs):
        result = await self.client(functions.messages.GetDialogFiltersRequest())
        filters = [item for item in result.filters
                   if isinstance(item, (types.DialogFilter, types.DialogFilterChatlist))]
        default_mute_until = None
        if dialogs and any(isinstance(item, types.DialogFilter)
                           and item.groups and item.exclude_muted for item in filters):
            settings = await self.client(functions.account.GetNotifySettingsRequest(types.InputNotifyChats()))
            default_mute_until = settings.mute_until
        now = datetime.now(timezone.utc)
        return [(item.id, item.title.text, groups_in_folder(item, dialogs, default_mute_until, now))
                for item in filters]

    async def check_permissions(self, entity, photos):
        chat = await asyncio.wait_for(self.client.get_entity(entity), 25)
        if not isinstance(chat, (types.Chat, types.Channel)):
            return False
        if any(getattr(chat, flag, False) for flag in ("left", "deactivated", "migrated_to")):
            return False
        admin = getattr(chat, "admin_rights", None)
        if admin and admin.anonymous:
            return False
        if admin or chat.creator:
            return True
        flags = ("view_messages", "send_messages")
        flags += ("send_media", "send_photos") if photos else ("send_plain",)
        rights = (getattr(chat, "banned_rights", None), chat.default_banned_rights)
        return not any(getattr(rule, flag, False) for rule in rights for flag in flags)

    async def publish(self, targets, body, files, interval, stop, repeat, outcomes=None, verified=(), on_limit=None):
        if outcomes is None:
            outcomes = {}
        fingerprint, photos = prepare_post(body, files, self.log)
        history_path = DATA / ("history-{}.json".format(self.account_id))
        history = read_json(history_path, {})
        if not self.client.is_connected():
            await self.client.connect()
        sent = skipped = failed = processed = 0
        for index, group_id in enumerate(targets, 1):
            if stop.is_set():
                break
            processed = index
            name, entity = self.groups[group_id]
            key = "{}:{}".format(group_id, fingerprint)
            previous = history.get(key)
            can_retry = group_id in verified and previous and previous["status"] == "доставка не подтверждена"
            if previous and not repeat and not can_retry:
                outcomes[group_id] = ("uncertain" if previous["status"] == "доставка не подтверждена"
                                      else "sent")
                skipped += 1
                self.log("{}/{} · {} · пропуск: {}".format(
                    index, len(targets), name, previous["status"]))
                continue

            self.log("{}/{} · {} · проверка прав".format(index, len(targets), name))
            try:
                allowed = await self.check_permissions(entity, photos)
            except GROUP_ERRORS as error:
                outcomes[group_id] = "failed"
                skipped += 1
                self.log("{} · пропуск: {}".format(name, describe(error)))
                continue
            except (errors.RPCError, OSError, asyncio.TimeoutError) as error:
                if isinstance(error, RATE_ERRORS):
                    if on_limit is not None:
                        on_limit(error)
                else:
                    outcomes[group_id] = "failed"
                failed += 1
                self.log("{} · очередь остановлена. {}".format(name, describe(error)))
                break
            if not allowed:
                outcomes[group_id] = "failed"
                skipped += 1
                self.log("{} · пропуск: ограничены права отправки".format(name))
                continue
            if stop.is_set():
                break

            history[key] = {
                "status": "доставка не подтверждена", "group": name,
                "date": datetime.now().astimezone().isoformat(timespec="seconds"),
            }
            save_json(history_path, history)
            prefix = "{}/{} · {}".format(index, len(targets), name)
            try:
                await self.send(entity, body, photos, prefix)
            except RATE_ERRORS + GROUP_ERRORS as error:
                if previous:
                    history[key] = previous
                else:
                    del history[key]
                save_json(history_path, history)
                if isinstance(error, RATE_ERRORS):
                    if on_limit is not None:
                        on_limit(error)
                    failed += 1
                    self.log("{} · очередь остановлена. {}".format(name, describe(error)))
                    break
                outcomes[group_id] = "failed"
                skipped += 1
                self.log("{} · пропуск: {}".format(name, describe(error)))
            except Exception as error:
                outcomes[group_id] = "uncertain"
                failed += 1
                self.log("{} · доставка не подтверждена. {} Проверь группу в Telegram.".format(
                    name, describe(error)))
                break
            else:
                outcomes[group_id] = "sent"
                sent += 1
                history[key]["status"] = "уже опубликовано"
                save_json(history_path, history)
                self.log("{} · опубликовано".format(name))

            if index < len(targets) and not stop.is_set():
                self.log("Пауза {} сек.".format(interval))
                await self.wait_interval(interval, stop)

        ending = "Остановлено пользователем" if stop.is_set() else (
            "Очередь остановлена" if failed else "Очередь завершена")
        self.log("{} · отправлено {} · пропущено {} · ошибок {} · обработано {}/{}.".format(
            ending, sent, skipped, failed, processed, len(targets)))
        return sent, skipped, failed, stop.is_set()

    async def send(self, entity, body, photos, prefix):
        send_as = "me" if isinstance(entity, types.Channel) else None
        stage = "загрузка фото" if photos else "отправка текста, жду подтверждение Telegram"
        self.log("{} · {}".format(prefix, stage))
        loop = asyncio.get_running_loop()
        last_progress = 0
        deadline = asyncio.timeout(SEND_IDLE_SECONDS)

        def update_progress(received, total):
            nonlocal last_progress, stage
            if total <= 0:
                return
            deadline.reschedule(loop.time() + SEND_IDLE_SECONDS)
            if received >= total:
                stage = "фото загружены, жду подтверждение Telegram"
                self.log("{} · {}".format(prefix, stage))
                return
            percent = int(received / total * 100)
            stage = "загрузка фото, {}%".format(percent)
            progress = percent // 10 * 10
            if progress > last_progress:
                last_progress = progress
                self.log("{} · загрузка фото {}%".format(prefix, progress))

        try:
            async with deadline:
                if not photos:
                    return await self.client.send_message(entity, body, parse_mode=None, send_as=send_as)
                total = sum(len(photo.getbuffer()) for photo in photos)
                uploaded = 0
                handles = []
                for photo in photos:
                    photo.seek(0)
                    size = len(photo.getbuffer())
                    handle = await self.client.upload_file(
                        photo, file_name=photo.name, file_size=size,
                        progress_callback=lambda sent, _, offset=uploaded: update_progress(offset + sent, total))
                    handles.append(handle)
                    uploaded += size
                files = handles[0] if len(handles) == 1 else handles
                return await self.client.send_file(entity, files, caption=body, parse_mode=None, send_as=send_as)
        except TimeoutError as error:
            if deadline.expired():
                raise SendStalledError(
                    "Тайм-аут на этапе «{}» после {} сек. без ответа.".format(
                        stage, SEND_IDLE_SECONDS)
                ) from error
            raise

    @staticmethod
    async def wait_interval(seconds, stop):
        for _ in range(seconds * 4):
            if stop.is_set():
                break
            await asyncio.sleep(0.25)


def valid_credentials(api_id, api_hash, phone):
    return (re.fullmatch(r"[1-9][0-9]{0,9}", api_id)
            and int(api_id) <= 2147483647
            and re.fullmatch(r"[0-9a-fA-F]{32}", api_hash)
            and re.fullmatch(r"\+[1-9][0-9]{6,14}", phone))
