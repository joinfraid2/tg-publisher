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

    def add(self, due, account, label, groups, body, photos, interval, repeat):
        job_id = uuid4().hex
        folder = self.root / job_id
        filenames = []
        try:
            if photos:
                folder.mkdir(parents=True)
            for index, source in enumerate(photos, 1):
                filename = "{}-{}".format(index, source.name)
                shutil.copyfile(source, folder / filename)
                filenames.append(filename)
            job = dict(
                id=job_id, due=due.isoformat(timespec="minutes"), account=account, label=label,
                groups=[list(group) for group in groups], body=body, photos=filenames,
                interval=interval, repeat=repeat, status="waiting", detail="",
            )
            self.save(dict(self.jobs, **{job_id: job}))
        except OSError:
            shutil.rmtree(folder, ignore_errors=True)
            raise
        return job

    def finish(self, job, status, detail=""):
        updated = dict(job, status=status, detail=detail)
        if status == "cancelled":
            updated["photos"] = []
            updated["body"] = ""
        self.save(dict(self.jobs, **{job["id"]: updated}))
        if status == "cancelled":
            shutil.rmtree(self.root / job["id"], ignore_errors=True)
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

    def files(self, job):
        return tuple(self.root / job["id"] / name for name in job["photos"])
