"""Phase 7: Claude as an optional provider. No test calls the real API."""

from __future__ import annotations

import json
from types import SimpleNamespace
from typing import Iterator

import anthropic
import httpx2
import pytest
from fastapi.testclient import TestClient

import test_api
import test_search
from conftest import (
    FAKE_MINUTES,
    FakeDetector,
    FakeEmbedder,
    FakeEngine,
    FakeHardwareCache,
    FakeLanguageModel,
    FakeLiveEngine,
    FakeRecorder,
    MIC,
    fake_devices,
)
from minutemind import minutes, qa, store
from minutemind.api import TOKEN_HEADER, create_app
from minutemind.llm import claude
from minutemind.llm.claude import ClaudeError, ClaudeModel, strict_schema
from minutemind.llm.switch import ProviderSwitch
from minutemind.session import RecordingSession

AUTH = {TOKEN_HEADER: "test-token"}
GPU = test_search.GPU_PROFILE


# -- a stand-in for the Anthropic client --------------------------------------


def _text(text: str) -> SimpleNamespace:
    return SimpleNamespace(type="text", text=text)


class FakeStream:
    def __init__(self, pieces: list[str], stop_reason: str, error: Exception | None):
        self.pieces, self.stop_reason, self.error = pieces, stop_reason, error

    def __enter__(self) -> "FakeStream":
        if self.error is not None:
            raise self.error
        return self

    def __exit__(self, *exc) -> None:
        return None

    @property
    def text_stream(self) -> Iterator[str]:
        yield from self.pieces

    def get_final_message(self) -> SimpleNamespace:
        # A thinking block first, as adaptive thinking returns.
        content = [SimpleNamespace(type="thinking", thinking="")] + [_text(p) for p in self.pieces]
        return SimpleNamespace(stop_reason=self.stop_reason, content=content)


class FakeAnthropic:
    def __init__(self, pieces=None, stop_reason="end_turn", error=None) -> None:
        self.calls: list[dict] = []
        outer = self

        class Messages:
            def stream(self, **kwargs) -> FakeStream:
                outer.calls.append(kwargs)
                return FakeStream(pieces or ["{}"], stop_reason, error)

        self.beta = SimpleNamespace(messages=Messages())


def _model(fake: FakeAnthropic, key: str | None = "sk-ant-test-key") -> tuple[ClaudeModel, list]:
    made: list[str] = []

    def factory(k: str) -> FakeAnthropic:
        made.append(k)
        return fake

    return ClaudeModel(lambda: key, client_factory=factory), made


def _status_error(cls, status: int):
    request = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    return cls("nope", response=httpx2.Response(status, request=request), body=None)


# -- ClaudeModel --------------------------------------------------------------


def test_strict_schema_closes_objects_and_drops_length_limits() -> None:
    schema = strict_schema(minutes.MINUTES_SCHEMA)
    assert schema["additionalProperties"] is False
    items = schema["properties"]["action_items"]
    assert "maxItems" not in items
    assert items["items"]["additionalProperties"] is False
    assert "maxItems" in minutes.MINUTES_SCHEMA["properties"]["action_items"]  # not mutated


def test_minutes_request_uses_opus_with_fallbacks_and_a_json_schema() -> None:
    fake = FakeAnthropic(pieces=[json.dumps(FAKE_MINUTES)])
    model, _ = _model(fake)
    answer = model.complete_json("sys", "transcript", minutes.MINUTES_SCHEMA, GPU, 1500)
    assert json.loads(answer) == FAKE_MINUTES
    call = fake.calls[0]
    assert call["model"] == "claude-opus-5-5"
    assert call["thinking"] == {"type": "adaptive"}
    assert call["betas"] == [claude.FALLBACK_BETA] and call["fallbacks"] == "default"
    assert call["max_tokens"] >= claude.MIN_MAX_TOKENS  # room for thinking
    assert call["output_config"]["effort"] == "high"
    fmt = call["output_config"]["format"]
    assert fmt["type"] == "json_schema" and fmt["schema"]["additionalProperties"] is False
    assert call["system"] == "sys"
    assert call["messages"] == [{"role": "user", "content": "transcript"}]


def test_answers_stream_text() -> None:
    fake = FakeAnthropic(pieces=["Fifty ", "testers [1]."])
    model, _ = _model(fake)
    assert "".join(model.stream_chat("sys", "q", GPU, 400)) == "Fifty testers [1]."
    assert fake.calls[0]["output_config"] == {"effort": "medium"}


def test_no_key_gives_a_clear_message() -> None:
    model, made = _model(FakeAnthropic(), key=None)
    with pytest.raises(ClaudeError, match="Add your Anthropic API key"):
        model.ensure_model(lambda _p: None)
    assert made == []


def test_client_is_rebuilt_when_the_key_changes() -> None:
    keys = ["sk-ant-first-key-123456"]
    made: list[str] = []
    model = ClaudeModel(lambda: keys[0], client_factory=lambda k: made.append(k) or FakeAnthropic())
    model.ensure_model(lambda _p: None)
    model.ensure_model(lambda _p: None)
    keys[0] = "sk-ant-second-key-12345"
    model.ensure_model(lambda _p: None)
    assert made == ["sk-ant-first-key-123456", "sk-ant-second-key-12345"]


def test_refusal_is_an_error_not_an_answer() -> None:
    model, _ = _model(FakeAnthropic(pieces=["partial"], stop_reason="refusal"))
    with pytest.raises(ClaudeError, match="declined"):
        model.complete_json("sys", "t", minutes.MINUTES_SCHEMA, GPU, 1500)
    with pytest.raises(ClaudeError, match="declined"):
        list(model.stream_chat("sys", "q", GPU, 400))


@pytest.mark.parametrize(
    "error, message",
    [
        (_status_error(anthropic.AuthenticationError, 401), "didn't accept the API key"),
        (_status_error(anthropic.RateLimitError, 429), "rate limited"),
        (
            anthropic.APIConnectionError(
                request=httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
            ),
            "Couldn't reach Anthropic",
        ),
    ],
)
def test_api_errors_become_friendly_messages(error: Exception, message: str) -> None:
    model, _ = _model(FakeAnthropic(error=error))
    with pytest.raises(ClaudeError, match=message):
        list(model.stream_chat("sys", "q", GPU, 400))


# -- the provider switch ------------------------------------------------------


class FakeCloudModel(FakeLanguageModel):
    name = "claude-opus-5-5"
    local = False


def test_switch_follows_the_setting_and_frees_the_local_model() -> None:
    setting = ["local"]
    local, cloud = FakeLanguageModel(), FakeCloudModel(chat_answers=["cloud"])
    switch = ProviderSwitch(local, cloud, lambda: setting[0])
    assert switch.name == "fake-llm" and switch.local
    setting[0] = "claude"
    assert switch.name == "claude-opus-5-5" and not switch.local
    assert "".join(switch.stream_chat("s", "u", GPU, 10)).strip() == "cloud"
    assert local.chat_prompts == []
    switch.release()
    assert local.releases == 1
    setting[0] = "something else"
    assert switch.provider == "local"


def test_claude_answers_skip_the_gpu_hand_off(db: store.Store) -> None:
    indexer, _ = test_search._indexed(db)
    cloud = FakeCloudModel(chat_answers=["Speaker 1 sends the beta invite [1]."])
    held: list[str] = []

    class Hold:
        def __enter__(self):
            held.append("held")

        def __exit__(self, *exc):
            return None

    asker = qa.Asker(db, indexer, cloud, lambda: GPU, hold_gpu=Hold)
    events = list(asker.ask("Who will send the beta invite?"))
    assert events[0]["model"] == {"name": "claude-opus-5-5", "cloud": True}
    assert {"type": "status", "state": "waiting"} not in events
    assert held == [] and not asker.gpu_busy()
    assert events[-1]["cited"] == [1]


# -- through the API ----------------------------------------------------------


@pytest.fixture
def cloud() -> FakeCloudModel:
    return FakeCloudModel(chat_answers=["The launch moves to March [1]."])


@pytest.fixture
def client(db: store.Store, cloud: FakeCloudModel) -> Iterator[TestClient]:
    session = RecordingSession(db, recorder_factory=FakeRecorder, device_lister=fake_devices)
    app = create_app(
        "test-token",
        db=db,
        session=session,
        engine=FakeEngine(),
        hardware_cache=FakeHardwareCache(),
        live_engine=FakeLiveEngine(),
        live_chunk_s=1.0,
        detector=FakeDetector(),
        language_model=FakeLanguageModel(chat_answers=["The launch moves to March [1]."]),
        cloud_model=cloud,
        embedder=FakeEmbedder(),
    )
    with TestClient(app) as c:
        yield c


def test_key_is_held_in_memory_and_never_returned(client: TestClient, db: store.Store) -> None:
    assert client.get("/system/llm", headers=AUTH).json() == {
        "provider": "local",
        "name": "fake-llm",
        "cloud": False,
        "claude": {"model": "claude-opus-5-5", "key_set": False},
    }
    key = "sk-ant-secret-value-1234"
    assert client.put("/secrets/anthropic", json={"key": key}, headers=AUTH).status_code == 204
    report = client.get("/system/llm", headers=AUTH)
    assert report.json()["claude"]["key_set"] is True and key not in report.text
    assert key not in json.dumps(db.get_settings())
    assert client.put("/secrets/anthropic", json={"key": key}).status_code == 401
    assert client.put("/secrets/anthropic", json={"key": "  "}, headers=AUTH).status_code == 422
    assert client.delete("/secrets/anthropic", headers=AUTH).status_code == 204
    assert client.get("/system/llm", headers=AUTH).json()["claude"]["key_set"] is False


def test_minutes_by_claude_are_marked_cloud(client: TestClient, cloud: FakeCloudModel) -> None:
    client.patch("/settings", json={"llm_provider": "claude"}, headers=AUTH)
    assert client.get("/system/llm", headers=AUTH).json()["cloud"] is True
    meeting_id = test_api._record(client)
    assert client.app.state.transcriber.wait_idle()
    data = client.get(f"/meetings/{meeting_id}/minutes", headers=AUTH).json()
    assert data["status"] == "done"
    assert data["model"] == "claude-opus-5-5" and data["device"] == "Cloud"
    assert len(cloud.prompts) == 1

    # Back to the local model: the next minutes are local again.
    client.patch("/settings", json={"llm_provider": "local"}, headers=AUTH)
    client.post(f"/meetings/{meeting_id}/minutes", headers=AUTH)
    assert client.app.state.transcriber.wait_idle()
    data = client.get(f"/meetings/{meeting_id}/minutes", headers=AUTH).json()
    assert data["model"] == "fake-llm" and data["device"] == "GPU"


def test_same_question_with_both_providers(client: TestClient) -> None:
    test_search._record_and_index(client)
    local = test_search._ask(client, "When is the launch?")
    assert local[0]["model"] == {"name": "fake-llm", "cloud": False}
    assert local[-1]["cited"] == [1]

    client.patch("/settings", json={"llm_provider": "claude"}, headers=AUTH)
    remote = test_search._ask(client, "When is the launch?")
    assert remote[0]["model"] == {"name": "claude-opus-5-5", "cloud": True}
    assert remote[-1]["answer"] == local[-1]["answer"]


def test_claude_can_answer_while_recording(client: TestClient) -> None:
    client.patch("/settings", json={"llm_provider": "claude"}, headers=AUTH)
    client.post("/recording/start", json={"mic_device_id": MIC.id}, headers=AUTH)
    res = client.post("/ask", json={"question": "When is the launch?"}, headers=AUTH)
    assert res.status_code == 200


def test_provider_setting_is_validated(client: TestClient) -> None:
    res = client.patch("/settings", json={"llm_provider": "gpt"}, headers=AUTH)
    assert res.status_code == 422
