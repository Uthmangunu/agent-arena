#!/usr/bin/env python3
"""Package a local Apple silicon build with a relocatable python.org runtime."""
import argparse
import os
import platform
import plistlib
import shutil
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[1]
LAUNCHER = """#!/bin/sh
set -eu
contents="$(cd "$(dirname "$0")/.." && pwd)"
export PYTHONHOME="$contents/Resources/runtime"
export PYTHONPATH="$contents/Resources"
export PYTHONDONTWRITEBYTECODE=1
export ARENA_HOME="${ARENA_HOME:-$HOME/Library/Application Support/Agent Arena}"
cd "$contents/Resources"
exec "$PYTHONHOME/bin/python__PYTHON__" -m agent_arena serve "$@"
"""


def command(*args):
    result = subprocess.run(args, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(result.stderr or result.stdout or "Packaging command failed.")


def build(destination):
    version = f"{sys.version_info.major}.{sys.version_info.minor}"
    source = Path(sys.base_prefix)
    if platform.system() != "Darwin" or platform.machine() != "arm64" or not (source / "Python").exists():
        raise SystemExit("Use a python.org framework Python on an Apple silicon Mac.")
    if not (PROJECT / "agent_arena/web/index.html").exists():
        raise SystemExit("Build the frontend first.")
    destination = destination.resolve()
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists():
        raise SystemExit(f"Choose a new archive path: {destination}")
    with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
        base = Path(temp)
        app = base / "Agent Arena.app"
        contents = app / "Contents"
        macos = contents / "MacOS"
        resources = contents / "Resources"
        framework = resources / "runtime"
        for path in (macos, resources, framework / "bin", framework / "lib"):
            path.mkdir(parents=True)
        names = f"python{version}"
        shutil.copy2(source / "Resources/Python.app/Contents/MacOS/Python", framework / "bin" / names)
        shutil.copy2(source / "Python", framework / "Python")
        for name in ("libssl.3.dylib", "libcrypto.3.dylib"):
            shutil.copy2(source / "lib" / name, framework / "lib" / name)
        shutil.copy2(PROJECT / "LICENSE", resources / "OPENSSL_LICENSE.txt")
        library = framework / "lib" / names
        shutil.copytree(source / "lib" / names, library, ignore=shutil.ignore_patterns(
            "site-packages", "__pycache__", "test", "tests", "config-*", "idlelib", "tkinter", "turtledemo",
            "ensurepip", "_tkinter*.so", "_curses*.so", "readline*.so", "*.pyc",
        ))
        lock = PROJECT / "scripts/macos-runtime.txt"
        command(sys.executable, "-m", "pip", "install", "--only-binary=:all:", "--no-deps", "--target",
                str(library / "site-packages"), "-r", str(lock),
                *shlex.split(os.environ.get("ARENA_PACKAGE_PIP_ARGS", "")))
        shutil.copytree(PROJECT / "agent_arena", resources / "agent_arena", ignore=shutil.ignore_patterns("__pycache__"))
        for filename in ("LICENSE", "THIRD_PARTY_NOTICES"):
            shutil.copy2(PROJECT / filename, resources / filename)
        if (library / "LICENSE.txt").exists():
            shutil.copy2(library / "LICENSE.txt", resources / "PYTHON_LICENSE.txt")
        launcher = macos / "Agent Arena"
        launcher.write_text(LAUNCHER.replace("__PYTHON__", version))
        launcher.chmod(0o755)
        with (contents / "Info.plist").open("wb") as manifest:
            plistlib.dump({"CFBundleExecutable": "Agent Arena", "CFBundleIdentifier": "org.agent-arena.workspace",
                           "CFBundleName": "Agent Arena", "CFBundleDisplayName": "Agent Arena",
                           "CFBundlePackageType": "APPL", "CFBundleShortVersionString": "0.1.0",
                           "CFBundleVersion": "1", "LSArchitecturePriority": ["arm64"],
                           "LSMinimumSystemVersion": "12.0", "LSUIElement": True}, manifest)
        binaries = [framework / "bin" / names, framework / "Python", *framework.rglob("*.dylib"), *framework.rglob("*.so")]
        for binary in binaries:
            architectures = subprocess.check_output(["lipo", "-archs", str(binary)], text=True).split()
            if len(architectures) > 1:
                command("lipo", "-thin", "arm64", str(binary), "-output", str(binary))
            dependencies = subprocess.check_output(["otool", "-L", str(binary)], text=True).splitlines()[1:]
            for line in dependencies:
                dependency = line.strip().split(" (", 1)[0]
                prefix = str(source) + "/"
                if not dependency.startswith(prefix):
                    continue
                local = framework / dependency.removeprefix(prefix)
                if local.is_file():
                    relative = os.path.relpath(local, binary.parent)
                    command("install_name_tool", "-change", dependency, "@loader_path/" + relative, str(binary))
                else:
                    raise SystemExit(f"Missing bundled dependency: {dependency}")
            command("codesign", "--force", "--sign", "-", str(binary))
        command("codesign", "--force", "--sign", "-", str(app))
        command("codesign", "--verify", "--deep", "--strict", str(app))
        command("ditto", "-c", "-k", "--keepParent", str(app), str(destination))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", nargs="?", type=Path, default=Path("Agent-Arena-macOS-arm64.zip"))
    build(parser.parse_args().archive)
