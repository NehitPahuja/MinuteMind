"""Turn exceptions into messages people can act on.

Jobs used to store `str(exc)` on the meeting, so the app showed things like
"CUDA failed with error out of memory" or "[Errno 28] No space left on device".
`friendly()` maps the common failures to plain words and a next step; anything
it doesn't recognise keeps its own text (it may already be a message written
for people, like the Claude errors or the "no NVIDIA driver" one), shortened.
The full exception still goes to the log.
"""

from __future__ import annotations

import errno

MAX_LENGTH = 300

# (words to look for in the lowercased message, the message to show)
_RULES: list[tuple[tuple[str, ...], str]] = [
    (
        ("out of memory", "cudaerrormemoryallocation", "cublas_status_alloc_failed", "failed to allocate"),
        "The graphics card ran out of memory. Close games or other apps that use the GPU and "
        "try again, or choose Processor only in Settings.",
    ),
    (
        ("no space left", "disk full", "not enough space"),
        "The disk is full. Free some space and try again.",
    ),
    (
        ("getaddrinfo", "name or service not known", "connection refused", "connection reset",
         "timed out", "network is unreachable", "temporary failure in name resolution",
         "max retries exceeded", "connecterror"),
        "Couldn't reach the internet to download a model. Check the connection and try again.",
    ),
    (
        ("permission denied", "access is denied"),
        "Windows blocked access to a file MinuteMind needs. Close other apps that might be using "
        "it (or your antivirus may be holding it) and try again.",
    ),
    (
        ("cudnn", "cublas", "cuda driver", "cuda error", "nvcuda", "ggml-cuda"),
        "The graphics card couldn't be used for this. Try again, or choose Processor only in "
        "Settings. Updating the NVIDIA driver can also help.",
    ),
    (
        ("invalid data found", "could not open", "error opening input", "end of file"),
        "The recording's audio file couldn't be read. It may be damaged or empty.",
    ),
]


def friendly(exc: BaseException) -> str:
    if isinstance(exc, OSError) and exc.errno == errno.ENOSPC:
        return _RULES[1][1]
    text = str(exc).strip() or exc.__class__.__name__
    lowered = f"{exc.__class__.__name__} {text}".lower()
    for words, message in _RULES:
        if any(word in lowered for word in words):
            return message
    if len(text) > MAX_LENGTH:
        text = text[: MAX_LENGTH - 1].rstrip() + "…"
    return text
