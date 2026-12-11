"""Compile a versioned per-user installer from the matching portable build."""
import argparse
import hashlib
import json
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def build(compiler):
    source = ROOT / "app"
    version = json.loads((source / "package.json").read_text(encoding="utf-8"))["version"]
    portable = ROOT / f"Windows-{version}"
    for name in ("Instinct Console.exe", "LICENSE", "LICENSES.chromium.html",
                 "resources/mumusic.asar", "resources/MuMusic-LICENSE.txt"):
        if not (portable / name).is_file():
            raise SystemExit(f"Falta {name}. Execute build/windows.py primeiro.")
    for file in source.rglob("*"):
        if file.is_file() and file.read_bytes() != (portable / "resources/app" / file.relative_to(source)).read_bytes():
            raise SystemExit(f"Pacote desatualizado em {file.name}. Execute build/windows.py.")
    subprocess.run([compiler, "/Q", f"/DAppVersion={version}", str(ROOT / "build/installer.iss")], check=True)
    setup = ROOT / "release" / f"Instinct-Console-{version}-Setup-x64.exe"
    with setup.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    (setup.parent / "SHA256SUMS.txt").write_text(f"{digest}  {setup.name}\n", encoding="ascii")
    print(setup, digest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--iscc", default=shutil.which("ISCC.exe") or r"C:\Program Files (x86)\Inno Setup 6\ISCC.exe")
    build(parser.parse_args().iscc)
