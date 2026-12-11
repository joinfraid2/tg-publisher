import shutil
from pathlib import Path
from uuid import uuid4

from publisher import DATA, read_json, save_json


ROOT = DATA / "retries"


class RetryStore:
    def __init__(self, account):
        self.folder = ROOT / str(account)
        self.index = self.folder / "last.json"

    def load(self):
        return read_json(self.index, None)

    def stage(self, files):
        revision = uuid4().hex
        folder = self.folder / revision
        folder.mkdir(parents=True)
        names = []
        try:
            for index, source in enumerate(map(Path, files), 1):
                filename = f"{index}{source.suffix.lower()}"
                if source.stat().st_size > 10 * 1024 * 1024:
                    raise ValueError(f"Фото больше 10 МБ: {source.name}")
                shutil.copyfile(source, folder / filename)
                names.append(filename)
        except (OSError, ValueError):
            self.discard(revision)
            raise
        return revision, names

    def files(self, batch):
        return tuple(self.folder / batch["revision"] / name for name in batch["photos"])

    def discard(self, revision):
        shutil.rmtree(self.folder / revision, ignore_errors=True)

    def save(self, batch):
        previous = self.load()
        save_json(self.index, batch)
        if previous and previous["revision"] != (batch or {}).get("revision"):
            self.discard(previous["revision"])


def retry_groups(groups, outcomes, previous=()):
    statuses = {key: (name, status) for key, name, status in previous}
    for key, name in groups:
        status = outcomes.get(key)
        if status in ("failed", "uncertain"):
            # Once a send is uncertain, keep requiring a delivery check until it succeeds.
            if statuses.get(key, (None, None))[1] == "uncertain":
                status = "uncertain"
            statuses[key] = (name, status)
        elif status == "sent":
            statuses.pop(key, None)
        elif status is None:
            statuses.setdefault(key, (name, "pending"))
    return [[key, name, status] for key, (name, status) in statuses.items()]
