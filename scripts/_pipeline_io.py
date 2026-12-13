"""Shared I/O helpers for the data pipeline scripts in scripts/.

Every script is run as `python scripts/<name>.py`, which puts scripts/ on
sys.path[0], so a plain `from _pipeline_io import ...` resolves to this file.
Keeping the write guard, the JSON writer and the HTTP retry here means the
shrink policy and the committed byte format can only change in one place.
"""

from __future__ import annotations

import datetime
import json
import sys
import time
from pathlib import Path

import httpx

REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "docs" / "data"

# A fresh result smaller than this fraction of the committed one is treated as
# an upstream regression, not a real shrink.
SHRINK_RATIO = 0.9

# Sleep before the 2nd and 3rd attempt of a retried GET.
RETRY_BACKOFF_SECONDS = (2.0, 5.0)


def utc_stamp() -> str:
    """Current UTC time in the `updated` format used by the generated JSON."""
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def read_json(path: Path) -> dict:
    # Always UTF-8: the inputs carry umlauts (e.g. "Baden-Württemberg") and the
    # locale default is not guaranteed to be UTF-8.
    return json.loads(path.read_text(encoding="utf-8"))


def read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def write_json(path: Path, payload: object, *, ensure_ascii: bool) -> None:
    """Write `payload` exactly as the committed files are formatted.

    indent=2 and no trailing newline; `ensure_ascii` is per file (polling.json
    is ASCII-escaped, the others are not), so callers must pass what they have
    always used or the committed JSON churns byte-for-byte.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=ensure_ascii), encoding="utf-8")


def guard_write(count: int, prior_count: int | None, output_path: Path, label: str) -> None:
    """Refuse to overwrite good data with an empty / suspiciously shrunken result."""
    if count == 0:
        print(f"ERROR: refusing to write {output_path}: {label} count is 0", file=sys.stderr)
        sys.exit(1)
    if prior_count is not None and count < prior_count * SHRINK_RATIO:
        print(
            f"ERROR: refusing to write {output_path}: {label} shrank "
            f"(was {prior_count}, now {count}); aborting",
            file=sys.stderr,
        )
        sys.exit(1)


def get_with_retries(client: httpx.Client, url: str, **kwargs: object) -> httpx.Response:
    """GET `url`, retrying transient failures (transport errors and 5xx).

    One connection reset or upstream 5xx should not cost the day's run. 4xx is
    returned immediately (retrying will not fix it). After the last attempt the
    final response is returned (callers still `raise_for_status()`) or the
    final transport error is re-raised.
    """
    attempts = len(RETRY_BACKOFF_SECONDS) + 1
    for attempt in range(attempts):
        last_attempt = attempt == attempts - 1
        try:
            resp = client.get(url, **kwargs)
        except httpx.TransportError as exc:
            if last_attempt:
                raise
            reason = repr(exc)
        else:
            if resp.status_code < 500 or last_attempt:
                return resp
            reason = f"HTTP {resp.status_code}"
        delay = RETRY_BACKOFF_SECONDS[attempt]
        print(
            f"WARN: GET {url} failed ({reason}); retrying in {delay:g}s "
            f"(attempt {attempt + 2}/{attempts})",
            file=sys.stderr,
        )
        time.sleep(delay)
    raise AssertionError("unreachable")
