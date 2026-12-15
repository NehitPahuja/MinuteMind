"""Make the pip-installed NVIDIA libraries (cuBLAS, cuDNN) loadable on Windows.

CTranslate2 (used by faster-whisper) loads cublas64_12.dll and cudnn*.dll at
runtime. The `nvidia-*-cu12` wheels put them in site-packages/nvidia/*/bin,
which isn't on the DLL search path, so they are added here. Call
`prepare()` before importing faster_whisper. Safe to call more than once.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

_done = False


def nvidia_bin_dirs() -> list[Path]:
    dirs: list[Path] = []
    for entry in sys.path:
        root = Path(entry) / "nvidia"
        if root.is_dir():
            dirs.extend(sorted(p for p in root.glob("*/bin") if p.is_dir()))
    return dirs


# The prebuilt llama.cpp CUDA library has no ready-made kernels for some GPUs
# (an RTX 3050 among them), so the driver compiles them on first use: about
# 3 minutes. The driver keeps the result in its compute cache, but the default
# cache is too small to hold it, so without this every launch compiled again.
# 4 GB is the largest size the driver accepts.
CUDA_CACHE_BYTES = 4 * 1024**3


def nvidia_driver_present() -> bool:
    """True when the NVIDIA driver's CUDA library (nvcuda.dll) can be loaded."""
    if os.name != "nt":
        return True
    import ctypes

    try:
        ctypes.WinDLL("nvcuda.dll")
    except OSError:
        return False
    return True


# The CPU-only llama.cpp package (see scripts/fetch_llama_cpu.py): next to the
# installed runtime's python.exe, or in backend/.llama-cpu during development.
LLAMA_CPU_DIR = "llama-cpu"


def llama_cpu_dir() -> Path | None:
    override = os.environ.get("MINUTEMIND_LLAMA_CPU_DIR")
    candidates = [Path(override)] if override else []
    candidates += [
        Path(sys.prefix) / LLAMA_CPU_DIR,
        Path(__file__).resolve().parents[2] / ".llama-cpu",
    ]
    return next((c for c in candidates if (c / "llama_cpp" / "__init__.py").is_file()), None)


# Which llama.cpp build `import llama_cpp` will give: "cuda", "cpu", or
# "missing" (no NVIDIA driver and no CPU build). Set by prepare().
_llama_backend = "cuda"


def llama_backend() -> str:
    prepare()
    return _llama_backend


def _choose_llama_build() -> None:
    """Without the NVIDIA driver the CUDA build of llama.cpp can't load, so
    put the CPU build first on sys.path. Must run before llama_cpp is imported.
    MINUTEMIND_LLAMA_CPU=1 forces the CPU build (for testing)."""
    global _llama_backend
    forced = os.environ.get("MINUTEMIND_LLAMA_CPU") == "1"
    if not forced and nvidia_driver_present():
        _llama_backend = "cuda"
        return
    cpu = llama_cpu_dir()
    if cpu is None:
        _llama_backend = "missing"
        return
    if "llama_cpp" in sys.modules:
        return  # too late to switch builds in this process
    sys.path.insert(0, str(cpu))
    _llama_backend = "cpu"


def prepare() -> None:
    global _done
    if _done:
        return
    # Before any CUDA library loads; a value the user set wins.
    os.environ.setdefault("CUDA_CACHE_MAXSIZE", str(CUDA_CACHE_BYTES))
    if os.name != "nt":
        _done = True
        return
    _choose_llama_build()
    for directory in nvidia_bin_dirs():
        os.add_dll_directory(str(directory))
        # Some loaders still consult PATH rather than the added directories.
        os.environ["PATH"] = f"{directory}{os.pathsep}{os.environ.get('PATH', '')}"
    _done = True
