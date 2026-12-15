"""Picks the local model or Claude per request, from the `llm_provider` setting.

Minutes and Ask hold one `ProviderSwitch`, so switching in Settings takes effect
on the next request without restarting anything. With Claude selected the local
model is never loaded.
"""

from __future__ import annotations

from typing import Callable, Iterator

from minutemind import hardware
from minutemind.llm.base import LanguageModel, ProgressCallback

CLAUDE = "claude"
LOCAL = "local"


class ProviderSwitch:
    def __init__(
        self, local: LanguageModel, cloud: LanguageModel, provider: Callable[[], str]
    ) -> None:
        self.local_model = local
        self.cloud_model = cloud
        self._provider = provider

    @property
    def provider(self) -> str:
        return CLAUDE if self._provider() == CLAUDE else LOCAL

    @property
    def active(self) -> LanguageModel:
        return self.cloud_model if self.provider == CLAUDE else self.local_model

    # The LanguageModel attributes follow the active model.
    @property
    def name(self) -> str:
        return self.active.name

    @property
    def context_tokens(self) -> int:
        return self.active.context_tokens

    @property
    def local(self) -> bool:
        return self.active.local

    @property
    def spec(self):  # the local model's download spec, for the hardware readout
        return getattr(self.active, "spec", None)

    def ensure_model(self, on_progress: ProgressCallback) -> None:
        self.active.ensure_model(on_progress)

    def complete_json(
        self, system: str, user: str, schema: dict, profile: hardware.Profile, max_tokens: int
    ) -> str:
        return self.active.complete_json(system, user, schema, profile, max_tokens)

    def stream_chat(
        self, system: str, user: str, profile: hardware.Profile, max_tokens: int
    ) -> Iterator[str]:
        return self.active.stream_chat(system, user, profile, max_tokens)

    def release(self) -> None:
        # Free the local model even right after switching to Claude.
        self.local_model.release()
        self.cloud_model.release()
