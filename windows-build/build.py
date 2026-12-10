import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
from zipfile import ZIP_DEFLATED, ZipFile


RUNTIME_NAME = "cpython-3.12.16+20261208-x86_64-pc-windows-msvc-install_only_stripped.tar.gz"
RUNTIME_URL = (
    "https://github.com/astral-sh/python-build-standalone/releases/download/20261208/"
    + RUNTIME_NAME.replace("+", "%2B")
)
RUNTIME_SHA = "82436afd216d3c0b6475bca0a89303805e1f06078403daee00704f702759c7d8"
APP_FILES = ("main.py", "publisher.py", "templates.py", "scheduler.py", "retries.py", "README.txt", "app.ico")
ROOT = Path(__file__).resolve().parent.parent
DEPENDENCIES = (
    "Telethon==1.42.0", "customtkinter==5.2.2", "darkdetect==0.8.0",
    "packaging==26.4", "pyaes==1.6.1", "pyasn1==0.6.5", "rsa==4.9.1",
)
NEEDED = (
    "python/python.exe", "python/python312.dll", "python/vcruntime140.dll",
    "python/DLLs/_tkinter.pyd", "python/DLLs/tcl86t.dll", "python/DLLs/tk86t.dll",
    "python/DLLs/_sqlite3.pyd", "python/DLLs/sqlite3.dll",
    "python/Lib/tkinter/__init__.py", "python/tcl/tcl8.6/init.tcl", "python/tcl/tk8.6/tk.tcl",
    "python/Lib/site-packages/telethon/__init__.py",
    "python/Lib/site-packages/PIL/_imaging.cp312-win_amd64.pyd",
    "python/Lib/site-packages/customtkinter/assets/themes/dark-blue.json",
)


def download_runtime(destination):
    print("Downloading Windows Python ...", flush=True)
    with urllib.request.urlopen(RUNTIME_URL, timeout=90) as response, destination.open("wb") as file:
        shutil.copyfileobj(response, file)


def install_dependencies(destination):
    subprocess.run([
        sys.executable, "-m", "pip", "install", "--no-compile", "--no-deps",
        "--target", str(destination), *DEPENDENCIES,
    ], check=True)


def install_windows_pillow(destination, wheel):
    package = str(wheel.resolve()) if wheel else "Pillow==13.0.0"
    subprocess.run([
        sys.executable, "-m", "pip", "install", "--no-compile", "--no-deps",
        "--only-binary=:all:", "--platform", "win_amd64", "--python-version", "312",
        "--implementation", "cp", "--abi", "cp312", "--target", str(destination), package,
    ], check=True)


def make_payload(stage, destination):
    required = [*NEEDED, *("app/" + name for name in APP_FILES)]
    missing = [name for name in required if not (stage / name).is_file()]
    if missing:
        raise RuntimeError("Payload is missing: " + ", ".join(missing))
    with ZipFile(destination, "w", ZIP_DEFLATED, compresslevel=5) as bundle:
        for directory in ("app", "python", "licenses"):
            for file in sorted((stage / directory).rglob("*")):
                if not file.is_file() or "__pycache__" in file.parts or file.suffix == ".pyc":
                    continue
                bundle.write(file, file.relative_to(stage).as_posix())
    with ZipFile(destination) as bundle:
        if bundle.testzip() is not None:
            raise RuntimeError("Payload integrity check failed")


def build(args):
    go = shutil.which(args.go)
    if not go:
        raise RuntimeError("Go compiler was not found")
    with tempfile.TemporaryDirectory(prefix="tgp-build-") as workspace:
        stage = Path(workspace)
        runtime = args.runtime
        if runtime is None:
            runtime = stage / RUNTIME_NAME
            download_runtime(runtime)
        with runtime.open("rb") as file:
            if hashlib.file_digest(file, "sha256").hexdigest() != RUNTIME_SHA:
                raise RuntimeError("Windows runtime SHA-256 does not match")
        with tarfile.open(runtime) as archive:
            archive.extractall(stage, filter="data")
        site_packages = stage / "python" / "Lib" / "site-packages"
        if args.deps:
            for entry in args.deps.iterdir():
                if entry.name not in {"bin", "Scripts", "__pycache__"}:
                    target = site_packages / entry.name
                    if entry.is_dir():
                        shutil.copytree(entry, target, dirs_exist_ok=True)
                    elif entry.is_file():
                        shutil.copy2(entry, target)
        else:
            install_dependencies(site_packages)
        install_windows_pillow(site_packages, args.pillow_wheel)

        app = stage / "app"
        app.mkdir()
        for name in APP_FILES:
            shutil.copy2(ROOT / "TelegramPublisher" / name, app / name)
        licenses = stage / "licenses"
        licenses.mkdir()
        goroot = Path(subprocess.check_output([go, "env", "GOROOT"], text=True).strip())
        shutil.copy2(goroot / "LICENSE", licenses / "Go-LICENSE")
        project = ROOT / "windows-build"
        shutil.copy2(project / "launcher.go", stage / "launcher.go")
        (stage / "go.mod").write_text("module tgpublisher.launcher\n\ngo 1.23\n", encoding="utf-8")
        resource_tool = shutil.which(args.rsrc)
        resource = ([resource_tool] if resource_tool else
                    [go, "run", "github.com/akavel/rsrc@v0.10.2"])
        subprocess.run([
            *resource, "-arch", "amd64", "-manifest", str(project / "app.manifest"),
            "-ico", str(app / "app.ico"), "-o", str(stage / "launcher_windows_amd64.syso"),
        ], check=True)
        make_payload(stage, stage / "payload.zip")
        if args.payload:
            shutil.copy2(stage / "payload.zip", args.payload)
        environment = dict(os.environ, GOOS="windows", GOARCH="amd64", CGO_ENABLED="0")
        subprocess.run([
            go, "build", "-trimpath", "-ldflags=-s -w -H=windowsgui", "-o",
            str(args.output.resolve()), ".",
        ], cwd=stage, env=environment, check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build TG Publisher as a single Windows x64 EXE")
    parser.add_argument("--go", default="go", help="Go compiler (version 1.23 or newer)")
    parser.add_argument("--rsrc", default="rsrc", help="Optional path to the Go resource compiler")
    parser.add_argument("--runtime", type=Path, help="Path to pinned Windows Python archive")
    parser.add_argument("--deps", type=Path, help="Use a preinstalled pure-Python dependency directory")
    parser.add_argument("--pillow-wheel", type=Path, help="Optional Windows x64 Pillow wheel")
    parser.add_argument("--payload", type=Path, help="Save an extra copy of the embedded ZIP for checks")
    parser.add_argument("--output", type=Path, default=Path("TG_Publisher.exe"))
    build(parser.parse_args())
