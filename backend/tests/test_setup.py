"""Phase 8: first-run model downloads, the CPU llama.cpp fallback, setup settings."""

from __future__ import annotations

import sys
import threading

import pytest

from minutemind import downloads, gpu_env
from minutemind.downloads import Downloader, Item


class FakeFile:
    def __init__(self, fail: Exception | None = None, block: threading.Event | None = None):
        self.done = False
        self.calls = 0
        self.fail = fail
        self.block = block

    def item(self, key: str) -> Item:
        return Item(key, key.title(), "1 MB", lambda: self.done, self.download)

    def download(self, progress) -> None:
        self.calls += 1
        if self.block is not None:
            self.block.wait(5)
        progress(0.5)
        if self.fail is not None:
            raise self.fail
        progress(1.0)
        self.done = True


def _states(d: Downloader) -> dict[str, dict]:
    return {i["key"]: i for i in d.status()["items"]}


def test_downloads_run_in_order_and_report_done():
    a, b = FakeFile(), FakeFile()
    d = Downloader([a.item("speech"), b.item("ai")])
    assert _states(d)["speech"]["state"] == "idle"
    d.start(["speech", "ai"])
    assert d.wait(5)
    states = _states(d)
    assert states["speech"]["state"] == "done" and states["ai"]["state"] == "done"
    assert states["ai"]["progress"] == 1.0
    assert d.status()["busy"] is False
    assert a.calls == b.calls == 1


def test_already_downloaded_is_done_without_downloading():
    a = FakeFile()
    a.done = True
    d = Downloader([a.item("speech")])
    assert _states(d)["speech"]["state"] == "done"
    d.start(["speech"])
    d.wait(5)
    assert a.calls == 0


def test_failure_is_reported_in_plain_words_and_can_retry():
    a = FakeFile(fail=OSError("getaddrinfo failed"))
    d = Downloader([a.item("speech")])
    d.start(["speech"])
    d.wait(5)
    state = _states(d)["speech"]
    assert state["state"] == "failed"
    assert "Couldn't reach the internet" in state["error"]
    a.fail = None
    d.start(["speech"])
    d.wait(5)
    assert _states(d)["speech"]["state"] == "done"


def test_a_second_start_does_not_queue_twice():
    gate = threading.Event()
    a = FakeFile(block=gate)
    d = Downloader([a.item("speech")])
    d.start(["speech"])
    d.start(["speech"])
    assert _states(d)["speech"]["state"] in ("queued", "downloading")
    assert d.status()["busy"] is True
    gate.set()
    d.wait(5)
    assert a.calls == 1


def test_unknown_model_is_rejected():
    d = Downloader([FakeFile().item("speech")])
    with pytest.raises(KeyError):
        d.start(["nope"])


def test_default_items_cover_the_three_models():
    assert [i.key for i in downloads.default_items()] == ["speech", "ai", "search"]


def test_disk_full_message():
    assert "disk is full" in downloads._friendly(OSError(28, "No space left on device"))


@pytest.mark.parametrize(
    "exc, expected",
    [
        (RuntimeError("CUDA failed with error out of memory"), "ran out of memory"),
        (RuntimeError("Could not load library cudnn_ops64_9.dll"), "graphics card couldn't be used"),
        (OSError(28, "No space left on device"), "disk is full"),
        (ConnectionError("getaddrinfo failed"), "internet"),
        (PermissionError(13, "Permission denied"), "Windows blocked access"),
        (RuntimeError("Invalid data found when processing input"), "audio file couldn't be read"),
    ],
)
def test_friendly_errors(exc, expected):
    from minutemind import errors

    assert expected in errors.friendly(exc)


def test_unknown_errors_keep_their_text_shortened():
    from minutemind import errors

    assert errors.friendly(ValueError("Add your Anthropic API key in Settings.")) == (
        "Add your Anthropic API key in Settings."
    )
    assert errors.friendly(KeyError()) == "KeyError"
    long = errors.friendly(RuntimeError("x" * 1000))
    assert len(long) == errors.MAX_LENGTH and long.endswith("…")


# --- API ---------------------------------------------------------------


@pytest.fixture
def api(db):
    from fastapi.testclient import TestClient

    from conftest import FakeHardwareCache, FakeLanguageModel, FakeRecorder, fake_devices
    from minutemind.api import TOKEN_HEADER, create_app
    from minutemind.session import RecordingSession

    downloader = Downloader([FakeFile().item("speech"), FakeFile().item("ai"), FakeFile().item("search")])
    app = create_app(
        "test-token",
        db=db,
        session=RecordingSession(db, recorder_factory=FakeRecorder, device_lister=fake_devices),
        hardware_cache=FakeHardwareCache(),
        language_model=FakeLanguageModel(),
        downloader=downloader,
    )
    with TestClient(app, headers={TOKEN_HEADER: "test-token"}) as c:
        yield c


def test_models_endpoints(api):
    listing = api.get("/models").json()
    assert [i["key"] for i in listing["items"]] == ["speech", "ai", "search"]
    response = api.post("/models/download", json={"keys": ["speech", "speech"]})
    assert response.status_code == 202
    assert api.app.state.downloads.wait(5)
    assert _states(api.app.state.downloads)["speech"]["state"] == "done"
    assert _states(api.app.state.downloads)["ai"]["state"] == "idle"
    assert api.post("/models/download", json={"keys": []}).status_code == 422
    assert api.post("/models/download", json={"keys": ["other"]}).status_code == 422


def test_setup_settings_default_and_update(api):
    settings = api.get("/settings").json()
    assert settings["consent_notice"] is True and settings["setup_done"] is False
    updated = api.patch("/settings", json={"consent_notice": False, "setup_done": True}).json()
    assert updated["consent_notice"] is False and updated["setup_done"] is True


# --- CPU llama.cpp fallback ---------------------------------------------


@pytest.fixture
def fresh_gpu_env(monkeypatch):
    monkeypatch.setattr(gpu_env, "_done", False)
    monkeypatch.setattr(gpu_env, "_llama_backend", "cuda")
    monkeypatch.setattr(sys, "path", list(sys.path))
    monkeypatch.delitem(sys.modules, "llama_cpp", raising=False)
    monkeypatch.delenv("MINUTEMIND_LLAMA_CPU", raising=False)
    return monkeypatch


def _cpu_build(tmp_path):
    (tmp_path / "llama_cpp").mkdir()
    (tmp_path / "llama_cpp" / "__init__.py").write_text("")
    return tmp_path


def test_driver_present_keeps_the_cuda_build(fresh_gpu_env, tmp_path):
    fresh_gpu_env.setattr(gpu_env, "nvidia_driver_present", lambda: True)
    fresh_gpu_env.setenv("MINUTEMIND_LLAMA_CPU_DIR", str(_cpu_build(tmp_path)))
    _choose(fresh_gpu_env)
    assert gpu_env.llama_backend() == "cuda"
    assert str(tmp_path) not in sys.path


def test_no_driver_switches_to_the_cpu_build(fresh_gpu_env, tmp_path):
    fresh_gpu_env.setattr(gpu_env, "nvidia_driver_present", lambda: False)
    fresh_gpu_env.setenv("MINUTEMIND_LLAMA_CPU_DIR", str(_cpu_build(tmp_path)))
    _choose(fresh_gpu_env)
    assert gpu_env.llama_backend() == "cpu"
    assert sys.path[0] == str(tmp_path)


def test_forced_cpu_build(fresh_gpu_env, tmp_path):
    fresh_gpu_env.setattr(gpu_env, "nvidia_driver_present", lambda: True)
    fresh_gpu_env.setenv("MINUTEMIND_LLAMA_CPU", "1")
    fresh_gpu_env.setenv("MINUTEMIND_LLAMA_CPU_DIR", str(_cpu_build(tmp_path)))
    _choose(fresh_gpu_env)
    assert gpu_env.llama_backend() == "cpu"


def test_no_driver_and_no_cpu_build_is_missing(fresh_gpu_env, tmp_path):
    fresh_gpu_env.setattr(gpu_env, "nvidia_driver_present", lambda: False)
    fresh_gpu_env.setattr(gpu_env, "llama_cpu_dir", lambda: None)
    _choose(fresh_gpu_env)
    assert gpu_env.llama_backend() == "missing"


def _choose(monkeypatch):
    # prepare() only runs the choice on Windows; call it directly elsewhere.
    gpu_env._choose_llama_build()
    monkeypatch.setattr(gpu_env, "_done", True)
