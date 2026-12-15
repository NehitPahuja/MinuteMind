"""Download models ahead of time (the first-run setup), with progress.

Without this, each model downloads the first time it's needed: the speech model
when the first meeting is transcribed, the AI model when the first minutes are
written. The setup lets people fetch them up front instead. Downloads run one
at a time on a worker thread and resume where they stopped (see models.py).
"""

from __future__ import annotations

import logging
import threading
from dataclasses import dataclass
from typing import Callable

from minutemind import errors, models

log = logging.getLogger(__name__)

ProgressCallback = Callable[[float], None]


@dataclass(frozen=True)
class Item:
    key: str
    label: str
    size_label: str
    is_downloaded: Callable[[], bool]
    download: Callable[[ProgressCallback], object]


def default_items() -> list[Item]:
    llm = models.minutes_llm()
    return [
        Item(
            "speech",
            f"Speech model ({models.TRANSCRIBE_MODEL})",
            "about 1.5 GB",
            lambda: models.is_downloaded(models.TRANSCRIBE_MODEL),
            lambda p: models.download_whisper(models.TRANSCRIBE_MODEL, p),
        ),
        Item(
            "ai",
            f"AI model for minutes and answers ({llm.name})",
            "about 2.1 GB",
            lambda: models.is_llm_downloaded(llm),
            lambda p: models.download_llm(llm, p),
        ),
        Item(
            "search",
            f"Search model ({models.EMBEDDER.name})",
            "about 34 MB",
            models.is_embedder_downloaded,
            lambda p: models.download_embedder(models.EMBEDDER, p),
        ),
    ]


class Downloader:
    def __init__(self, items: list[Item] | None = None) -> None:
        self.items = {i.key: i for i in (items if items is not None else default_items())}
        self._state: dict[str, dict] = {}
        self._queue: list[str] = []
        self._lock = threading.Lock()
        self._worker: threading.Thread | None = None

    def status(self) -> dict:
        with self._lock:
            out = []
            for key, item in self.items.items():
                state = dict(self._state.get(key, {"state": "idle", "progress": 0.0, "error": None}))
                try:
                    done = item.is_downloaded()
                except Exception:  # noqa: BLE001 - a status check must never fail the request
                    done = False
                if done and state["state"] != "downloading":
                    state.update(state="done", progress=1.0, error=None)
                out.append({"key": key, "label": item.label, "size": item.size_label, **state})
            return {"items": out, "busy": bool(self._queue)}

    def start(self, keys: list[str]) -> None:
        unknown = set(keys) - set(self.items)
        if unknown:
            raise KeyError(f"Unknown models: {', '.join(sorted(unknown))}")
        with self._lock:
            for key in keys:
                if key in self._queue:
                    continue
                self._queue.append(key)
                self._state[key] = {"state": "queued", "progress": 0.0, "error": None}
            if self._worker is None or not self._worker.is_alive():
                self._worker = threading.Thread(target=self._run, name="downloads", daemon=True)
                self._worker.start()

    def wait(self, timeout: float | None = None) -> bool:
        worker = self._worker
        if worker is not None:
            worker.join(timeout)
        return worker is None or not worker.is_alive()

    def _set(self, key: str, **changes) -> None:
        with self._lock:
            self._state.setdefault(key, {"state": "idle", "progress": 0.0, "error": None}).update(changes)

    def _run(self) -> None:
        while True:
            with self._lock:
                if not self._queue:
                    self._worker = None
                    return
                key = self._queue[0]
            item = self.items[key]
            self._set(key, state="downloading", progress=0.0, error=None)
            try:
                if not item.is_downloaded():
                    item.download(lambda p, key=key: self._set(key, progress=round(min(1.0, p), 3)))
                self._set(key, state="done", progress=1.0)
            except Exception as exc:  # noqa: BLE001 - shown in the setup
                log.exception("Downloading %s failed", key)
                self._set(key, state="failed", error=_friendly(exc))
            finally:
                with self._lock:
                    self._queue.pop(0)


def _friendly(exc: Exception) -> str:
    return errors.friendly(exc)
