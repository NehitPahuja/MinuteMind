"""Fetch the CPU-only llama.cpp build used on PCs without an NVIDIA driver.

The app's llama-cpp-python is the CUDA 12.4 build (0.3.4), whose ggml-cuda.dll
needs the NVIDIA driver (nvcuda.dll): without it, `import llama_cpp` fails. No
CPU wheel was published for 0.3.4, so this takes the nearest one, 0.3.2, as a
complete package (Python bindings and DLLs together, so they always match) and
unpacks its `llama_cpp` folder into backend/.llama-cpu. `gpu_env.prepare()` puts
that folder first on sys.path when no driver is found, and stage_runtime.py
ships it in the installer as python/llama-cpu.

Usage, from backend/:
    .venv/Scripts/python.exe scripts/fetch_llama_cpu.py
"""

from __future__ import annotations

import hashlib
import io
import shutil
import sys
import urllib.request
import zipfile
from pathlib import Path

VERSION = "0.3.2"
URL = (
    f"https://github.com/abetlen/llama-cpp-python/releases/download/v{VERSION}/"
    f"llama_cpp_python-{VERSION}-cp312-cp312-win_amd64.whl"
)
SHA256 = "e9fdff5233c395e9be0bec3ff14ee98e508c0b7cd106abea3cdbb327cb830943"
OUT = Path(__file__).resolve().parents[1] / ".llama-cpu"
# Link libraries and command-line tools the app never uses.
DROP_SUFFIXES = (".lib", ".exe")


def fetch(out: Path = OUT) -> Path:
    marker = out / "VERSION"
    if marker.exists() and marker.read_text().strip() == VERSION:
        return out
    print(f"Downloading {URL}")
    with urllib.request.urlopen(URL, timeout=120) as response:
        data = response.read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != SHA256:
        raise SystemExit(f"Checksum mismatch for the llama.cpp CPU wheel: {digest}")
    if out.exists():
        shutil.rmtree(out)
    with zipfile.ZipFile(io.BytesIO(data)) as wheel:
        for name in wheel.namelist():
            if not name.startswith("llama_cpp/") or name.endswith("/"):
                continue
            if name.lower().endswith(DROP_SUFFIXES):
                continue
            target = out / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(wheel.read(name))
    marker.write_text(VERSION)
    print(f"Unpacked llama-cpp-python {VERSION} (CPU) into {out}")
    return out


if __name__ == "__main__":
    fetch(Path(sys.argv[1]) if len(sys.argv) > 1 else OUT)
