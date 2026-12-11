"""Build the portable Windows folder from the versioned app and MuMusic patch."""
import argparse
import hashlib
import os
import shutil
import subprocess
from pathlib import Path


PROJECT = Path(__file__).resolve().parents[1]
PATCH = Path(__file__).with_name("mumusic.patch")
BASE = "a417061c53646c2a6c9b943510cf40ad11cb79dc"
REMOTE = "https://github.com/pear-devs/pear-desktop.git"


def run(args, cwd):
    subprocess.run(args, cwd=cwd, check=True)


def prepare():
    # An independent checkout keeps local edits to the older MuMusic app intact.
    cache = Path(os.environ["LOCALAPPDATA"]) / "InstinctConsoleBuild"
    digest = hashlib.sha256(PATCH.read_bytes()).hexdigest()[:12]
    checkout = cache / digest
    if not checkout.exists():
        cache.mkdir(parents=True, exist_ok=True)
        run(["git", "clone", "--branch", "v3.12.1", "--depth", "1", REMOTE, str(checkout)], cache)
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=checkout, text=True).strip()
    if head != BASE:
        raise RuntimeError("O código do player não corresponde à revisão registrada.")
    applied = subprocess.run(["git", "apply", "--reverse", "--check", str(PATCH)], cwd=checkout, capture_output=True)
    if applied.returncode:
        run(["git", "apply", str(PATCH)], checkout)
    run(["npx.cmd", "--yes", "pnpm@12.28.0", "install", "--frozen-lockfile"], checkout)
    run([str(checkout / "node_modules/.bin/electron-vite.cmd"), "build"], checkout)
    run([str(checkout / "node_modules/.bin/electron-builder.cmd"), "--win", "--dir", "--x64",
         "--config.directories.output=pack-host", "-p", "never"], checkout)
    return checkout


def assemble(checkout, output):
    runtime = checkout / "node_modules/electron/dist"
    bundle = checkout / "pack-host/win-unpacked/resources"
    output.mkdir(parents=True, exist_ok=True)
    for item in runtime.iterdir():
        target = output / ("Instinct Console.exe" if item.name == "electron.exe" else item.name)
        if item.is_dir():
            shutil.copytree(item, target, dirs_exist_ok=True)
        else:
            shutil.copy2(item, target)
    resources = output / "resources"
    shutil.copytree(PROJECT / "app", resources / "app", dirs_exist_ok=True)
    shutil.copy2(bundle / "app.asar", resources / "mumusic.asar")
    shutil.copytree(bundle / "app.asar.unpacked", resources / "mumusic.asar.unpacked", dirs_exist_ok=True)
    shutil.copy2(checkout / "license", resources / "MuMusic-LICENSE.txt")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=PROJECT / "Windows-1.10.1")
    parser.add_argument("--built-host", type=Path, help="Checkout local já compilado em pack-host.")
    options = parser.parse_args()
    assemble(options.built_host.resolve() if options.built_host else prepare(), options.output)
