"""Claude through the Anthropic API, for users who add their own API key.

Nothing is loaded on this PC, so the GPU is never involved. Only the text in the
prompt leaves the PC: the transcript for minutes, or the retrieved passages for
an answer. Audio never does.

The key lives in Electron's safeStorage and is pushed to this process over the
token-protected local API (see `api.py`); it is held in memory only.
"""

from __future__ import annotations

import logging
import threading
from typing import Any, Callable, Iterator

import anthropic

from minutemind import hardware
from minutemind.llm.base import ProgressCallback

log = logging.getLogger(__name__)

MODEL = "claude-opus-5-5"
# Opus 5.5 takes 1M tokens; a smaller budget keeps one minutes request (and its
# cost) reasonable while still fitting a multi-hour meeting in one part.
CONTEXT_TOKENS = 200_000
# Thinking tokens count against max_tokens, so leave room above the answer.
MIN_MAX_TOKENS = 16_000
# Re-runs a declined request on Anthropic's recommended model, chosen by refusal category.
FALLBACK_BETA = "server-side-fallback-2026-07-01"
MINUTES_EFFORT = "high"
ANSWER_EFFORT = "medium"

NO_KEY = "Add your Anthropic API key in Settings to use Claude."


class ClaudeError(RuntimeError):
    """A Claude request failed; the message is fit to show the user."""


def strict_schema(schema: Any) -> Any:
    """The schema as structured outputs accepts it: every object closed with
    additionalProperties: false, and array-length limits dropped (minutes.finish
    enforces those itself)."""
    if isinstance(schema, list):
        return [strict_schema(item) for item in schema]
    if not isinstance(schema, dict):
        return schema
    out = {k: strict_schema(v) for k, v in schema.items() if k not in ("maxItems", "minItems")}
    if out.get("type") == "object":
        out["additionalProperties"] = False
    return out


def _make_client(api_key: str) -> anthropic.Anthropic:
    return anthropic.Anthropic(api_key=api_key)


def friendly_error(exc: Exception) -> ClaudeError:
    if isinstance(exc, ClaudeError):
        return exc
    if isinstance(exc, anthropic.AuthenticationError):
        return ClaudeError("Anthropic didn't accept the API key. Check it in Settings.")
    if isinstance(exc, anthropic.PermissionDeniedError):
        return ClaudeError(f"This API key can't use {MODEL}. Check your Anthropic account.")
    if isinstance(exc, anthropic.RateLimitError):
        return ClaudeError("Claude is rate limited right now. Try again in a minute.")
    if isinstance(exc, anthropic.APIStatusError):
        return ClaudeError(f"Claude request failed ({exc.status_code}): {exc.message}")
    if isinstance(exc, anthropic.APIConnectionError):
        return ClaudeError("Couldn't reach Anthropic. Check the internet connection.")
    return ClaudeError(str(exc) or exc.__class__.__name__)


def _check_stop(message: Any) -> None:
    if message.stop_reason == "refusal":
        raise ClaudeError("Claude declined to answer this request.")
    if message.stop_reason == "max_tokens":
        log.warning("Claude ran out of room before finishing its answer")


class ClaudeModel:
    local = False
    name = MODEL
    context_tokens = CONTEXT_TOKENS

    def __init__(
        self,
        api_key: Callable[[], str | None],
        client_factory: Callable[[str], Any] = _make_client,
    ) -> None:
        self._api_key = api_key
        self._factory = client_factory
        self._client: Any = None
        self._client_key: str | None = None
        self._lock = threading.Lock()

    def has_key(self) -> bool:
        return bool(self._api_key())

    def _client_now(self) -> Any:
        key = self._api_key()
        if not key:
            raise ClaudeError(NO_KEY)
        with self._lock:
            if key != self._client_key:
                self._client = self._factory(key)
                self._client_key = key
            return self._client

    def ensure_model(self, on_progress: ProgressCallback) -> None:
        self._client_now()  # fails early, with a clear message, when there's no key
        on_progress(1.0)

    def _request(self, system: str, user: str, max_tokens: int, effort: str) -> tuple[dict, str]:
        return {
            "model": MODEL,
            "max_tokens": max(MIN_MAX_TOKENS, max_tokens),
            "system": system,
            "messages": [{"role": "user", "content": user}],
            "thinking": {"type": "adaptive"},
            "betas": [FALLBACK_BETA],
            "fallbacks": "default",
        }, effort

    def complete_json(
        self,
        system: str,
        user: str,
        schema: dict,
        profile: hardware.Profile,
        max_tokens: int,
    ) -> str:
        client = self._client_now()
        params, effort = self._request(system, user, max_tokens, MINUTES_EFFORT)
        try:
            # Streamed so a long meeting can't hit the request timeout.
            with client.beta.messages.stream(
                **params,
                output_config={
                    "effort": effort,
                    "format": {"type": "json_schema", "schema": strict_schema(schema)},
                },
            ) as stream:
                message = stream.get_final_message()
        except Exception as exc:  # noqa: BLE001 - turned into a message for the user
            raise friendly_error(exc) from exc
        _check_stop(message)
        return "".join(b.text for b in message.content if b.type == "text")

    def stream_chat(
        self,
        system: str,
        user: str,
        profile: hardware.Profile,
        max_tokens: int,
    ) -> Iterator[str]:
        client = self._client_now()
        params, effort = self._request(system, user, max_tokens, ANSWER_EFFORT)
        try:
            with client.beta.messages.stream(**params, output_config={"effort": effort}) as stream:
                for text in stream.text_stream:
                    yield text
                message = stream.get_final_message()
        except GeneratorExit:
            raise
        except Exception as exc:  # noqa: BLE001
            raise friendly_error(exc) from exc
        _check_stop(message)

    def release(self) -> None:
        pass  # nothing held locally
