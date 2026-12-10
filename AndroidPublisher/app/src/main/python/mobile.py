"""Bridge between the native Android UI and the Telegram publisher."""

import asyncio
import json
from pathlib import Path
from threading import Thread

import publisher
import templates


class StopFlag:
    def __init__(self, atomic_boolean):
        self.atomic_boolean = atomic_boolean

    def is_set(self):
        return self.atomic_boolean.get()


class Mobile:
    def __init__(self, data_dir, sink, stop):
        publisher.DATA = Path(data_dir)
        publisher.DATA.mkdir(parents=True, exist_ok=True)
        templates.ROOT = publisher.DATA / "templates"
        self.publisher = publisher.Publisher(sink.onMessage)
        self.stop = StopFlag(stop)
        self.loop = asyncio.new_event_loop()
        self.thread = Thread(target=self.loop.run_forever, daemon=True)
        self.thread.start()

    def _run(self, operation, timeout=None):
        if timeout is not None:
            operation = asyncio.wait_for(operation, timeout)
        return asyncio.run_coroutine_threadsafe(operation, self.loop).result()

    def _auth_response(self, result):
        step, info = result
        if step != "ready":
            return json.dumps({"step": step})
        return json.dumps({"step": "ready", "account": info[1]}, ensure_ascii=False)

    @staticmethod
    def _error(error, step="error"):
        return json.dumps({"step": step, "message": publisher.describe(error)}, ensure_ascii=False)

    def connect(self, api_id, api_hash, phone, request_code):
        if not publisher.valid_credentials(str(api_id), api_hash, phone):
            return self._error(ValueError("Проверь API ID, API hash и номер телефона."))
        if not request_code and not (publisher.DATA / f"account-{phone[1:]}.session").is_file():
            return json.dumps({"step": "login_needed"})
        try:
            operation = self.publisher.connect(int(api_id), api_hash, phone, request_code=request_code)
            return self._auth_response(self._run(operation, 40))
        except Exception as error:
            return self._error(error)

    def sign_in(self, step, value):
        try:
            return self._auth_response(self._run(self.publisher.sign_in(step, value), 40))
        except publisher.errors.PhoneCodeExpiredError as error:
            return self._error(error, "login_needed")
        except Exception as error:
            return self._error(error, step)

    def groups(self):
        try:
            groups, folders, warning = self._run(self.publisher.load_groups(), 90)
            return json.dumps({
                "groups": [[str(key), title] for key, title in groups],
                "folders": [[title, [str(key) for key in ids]] for _, title, ids in folders],
                "message": warning,
            }, ensure_ascii=False)
        except Exception as error:
            return self._error(error)

    def publish(self, groups, body, photos, interval):
        ids = [int(key) for key in json.loads(groups)]
        try:
            self._run(self.publisher.publish(ids, body, json.loads(photos), interval, self.stop, False))
            return "{}"
        except Exception as error:
            return self._error(error)

    def list_templates(self):
        return json.dumps({"templates": list(templates.list_templates())}, ensure_ascii=False)

    def save_template(self, name, body, paths, overwrite):
        name = name.strip()
        try:
            key = templates.template_key(name)
            if not overwrite and any(templates.template_key(item) == key for item in templates.list_templates()):
                return json.dumps({"overwrite": True})
            files = json.loads(paths)
            templates.save_template(name, body, files, [Path(file).name for file in files])
            return json.dumps({"name": name}, ensure_ascii=False)
        except (OSError, ValueError, KeyError, TypeError) as error:
            return self._error(error)

    def load_template(self, name):
        try:
            path = templates.list_templates().get(name)
            if path is None:
                raise ValueError("Шаблон не найден.")
            body, files, _ = templates.load_template(path)
            return json.dumps({"body": body, "photos": files}, ensure_ascii=False)
        except (OSError, ValueError, KeyError, TypeError) as error:
            return self._error(error)

    def log_out(self):
        try:
            self._run(self.publisher.log_out(), 30)
            return "{}"
        except Exception as error:
            return self._error(error)

    def close(self):
        try:
            if self.publisher.client:
                self._run(self.publisher.client.disconnect(), 5)
        finally:
            self.loop.call_soon_threadsafe(self.loop.stop)
            self.thread.join(timeout=2)
            if not self.thread.is_alive():
                self.loop.close()
