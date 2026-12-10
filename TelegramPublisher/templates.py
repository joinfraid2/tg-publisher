import hashlib
from pathlib import Path

from publisher import DATA, read_json, save_json


ROOT = DATA / "templates"
PHOTO_TYPES = {".jpg", ".jpeg", ".png"}


def template_key(name):
    return hashlib.sha256(name.strip().casefold().encode("utf-8")).hexdigest()


def list_templates():
    entries = {}
    for path in ROOT.glob("*/template.json"):
        try:
            info = read_json(path, {})
            name = info["name"]
            if isinstance(name, str) and info.get("version") == 1:
                entries[name] = path
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return dict(sorted(entries.items(), key=lambda item: item[0].casefold()))


def save_template(name, body, photos, labels):
    if not name.strip() or len(name) > 80:
        raise ValueError("Введи название от 1 до 80 символов.")
    if len(photos) > 10:
        raise ValueError("Можно сохранить до 10 фотографий.")
    if not body.strip() and not photos:
        raise ValueError("Добавь текст или фотографии.")

    folder = ROOT / template_key(name)
    target = folder / "template.json"
    photo_dir = folder / "photos"
    photo_dir.mkdir(parents=True, exist_ok=True)
    images = []
    for index, source in enumerate(map(Path, photos)):
        extension = source.suffix.lower()
        if extension not in PHOTO_TYPES:
            raise ValueError("Выбери фотографию JPEG или PNG: " + source.name)
        with source.open("rb") as stream:
            content = stream.read(10 * 1024 * 1024 + 1)
        if not 0 < len(content) <= 10 * 1024 * 1024:
            raise ValueError("Размер фото должен быть от 1 байта до 10 МБ: " + source.name)
        filename = hashlib.sha256(content).hexdigest() + extension
        destination = photo_dir / filename
        if not destination.exists():
            temporary = destination.with_suffix(".tmp")
            temporary.write_bytes(content)
            temporary.replace(destination)
        label = labels[index] if index < len(labels) else source.name
        images.append({"file": filename, "label": label})
    save_json(target, {"version": 1, "name": name, "body": body, "photos": images})


def delete_template(path):
    path = Path(path)
    if path.name != "template.json" or path.resolve().parent.parent != ROOT.resolve():
        raise ValueError("Файл шаблона находится вне папки шаблонов.")
    # Drafts can still point at the template's photo copies.
    path.unlink()


def load_template(path):
    info = read_json(path, {})
    if info.get("version") != 1 or not isinstance(info.get("body"), str):
        raise ValueError("Файл шаблона не читается.")
    files = []
    labels = []
    for item in info["photos"]:
        filename = item["file"]
        if Path(filename).name != filename or Path(filename).suffix.lower() not in PHOTO_TYPES:
            raise ValueError("В шаблоне указан неверный путь к фотографии.")
        photo = path.parent / "photos" / filename
        if not photo.is_file():
            raise ValueError("В папке шаблона отсутствует фото: " + item["label"])
        files.append(str(photo))
        labels.append(item["label"])
    return info["body"], files, labels
