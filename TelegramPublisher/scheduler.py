import shutil
from datetime import datetime, timedelta
from uuid import uuid4

from publisher import DATA, read_json, save_json


TIME_FORMAT = "%d.%m.%Y %H:%M"
START_WINDOW = timedelta(seconds=5)
STATUS = {
    "waiting": "Запланировано",
    "running": "Выполняется",
    "completed": "Завершено",
    "partial": "Завершено частично",
    "failed": "Ошибка",
    "stopped": "Остановлено",
    "missed": "Пропущено",
    "cancelled": "Отменено",
    "interrupted": "Результат неизвестен",
}


class Scheduler:
    def __init__(self, root=DATA / "schedule"):
        self.root = root
        self.path = root / "jobs.json"
        self.jobs = read_json(self.path, {})

    def save(self, jobs):
        self.root.mkdir(parents=True, exist_ok=True)
        save_json(self.path, jobs)
        self.jobs = jobs

    def add(self, due, account, label, groups, body, photos, interval, repeat, names=()):
        job_id = uuid4().hex
        job = dict(id=job_id, account=account, status="waiting", detail="", photos=[])
        return self.write_job(job, due, label, groups, body, photos, interval, repeat, names)

    def edit(self, job_id, due, label, groups, body, photos, interval, repeat, names=()):
        job = self.jobs[job_id]
        if job["status"] != "waiting" or due <= datetime.now():
            raise ValueError("Можно изменить только ожидающее задание с будущим временем.")
        return self.write_job(job, due, label, groups, body, photos, interval, repeat, names)

    def write_job(self, job, due, label, groups, body, photos, interval, repeat, names=()):
        old_folder = self.media_folder(job)
        old_files = self.files(job)
        photos = tuple(photos)
        updated = dict(
            job, due=due.isoformat(timespec="minutes"), label=label,
            groups=[list(group) for group in groups], body=body, interval=interval, repeat=repeat,
            photo_names=list(names),
        )
        folder = None
        try:
            if photos != old_files:
                updated.update(media=uuid4().hex, photos=[])
                folder = self.media_folder(updated)
                if photos:
                    folder.mkdir(parents=True)
                for index, source in enumerate(photos, 1):
                    filename = f"{index}{source.suffix.lower()}"
                    shutil.copyfile(source, folder / filename)
                    updated["photos"].append(filename)
            self.save(dict(self.jobs, **{job["id"]: updated}))
        except OSError:
            if folder is not None:
                shutil.rmtree(folder, ignore_errors=True)
            raise
        if folder is not None:
            shutil.rmtree(old_folder, ignore_errors=True)
        return updated

    def finish(self, job, status, detail=""):
        updated = dict(job, status=status, detail=detail)
        if status == "cancelled":
            updated["photos"] = []
            updated["photo_names"] = []
            updated["body"] = ""
        self.save(dict(self.jobs, **{job["id"]: updated}))
        if status == "cancelled":
            shutil.rmtree(self.media_folder(job), ignore_errors=True)
        return updated

    def recover(self, now):
        jobs = self.jobs.copy()
        for job_id, job in jobs.items():
            if job["status"] == "waiting" and datetime.fromisoformat(job["due"]) <= now:
                jobs[job_id] = dict(job, status="missed", detail="Приложение было закрыто.")
            elif job["status"] == "running":
                jobs[job_id] = dict(job, status="interrupted", detail="Проверь доставку в Telegram.")
        if jobs != self.jobs:
            self.save(jobs)

    def ordered(self):
        return sorted(self.jobs.values(), key=lambda job: job["due"])

    def media_folder(self, job):
        return self.root / job.get("media", job["id"])

    def files(self, job):
        return tuple(self.media_folder(job) / name for name in job.get("photos", ()))
