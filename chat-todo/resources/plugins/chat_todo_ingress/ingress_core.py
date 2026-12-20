"""Standard-library core for the ``chat_todo_ingress`` AstrBot plugin.

The module deliberately has no AstrBot imports.  It owns the privacy boundary
(which fields may leave AstrBot for enabled vs. disabled conversations), the
durable at-least-once spool, and the single background HTTP delivery worker.
``main.py`` is the small AstrBot adapter around this module.

Security notes:
* Tokens are only ever placed in the ``Authorization`` request header.
* Chat text, sender data, tokens and raw HTTP error bodies are never logged.
* A disabled conversation produces a ``conversation_seen`` payload containing
  only metadata; its text, sender and message id are not even read.
"""

from __future__ import annotations

import asyncio
import hashlib
import http.client
import json
import logging
import math
import os
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping

LOGGER = logging.getLogger("chat_todo_ingress")

PLATFORM = "qq_official"
INGRESS_PATH = "/v1/messages"
SPOOL_VERSION = 1

DEFAULT_TIMEOUT_SECONDS = 10.0
DEFAULT_POLL_INTERVAL_SECONDS = 0.5
DEFAULT_BACKOFF_BASE_SECONDS = 1.0
DEFAULT_MAX_BACKOFF_SECONDS = 60.0

_MAX_POLICY_BYTES = 1024 * 1024


# ---------------------------------------------------------------------------
# Policy and event -> payload conversion
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Policy:
    """The part of the local policy file that the plugin needs.

    An empty policy is always fail-closed: no conversation is enabled and the
    account id falls back to the AstrBot platform id.
    """

    account_id: str | None = None
    enabled_conversation_ids: frozenset[str] = frozenset()

    def account_for(self, fallback: str) -> str:
        """Return the configured account id, or the platform fallback."""
        if self.account_id:
            return self.account_id
        return fallback

    def is_enabled(self, conversation_id: str) -> bool:
        """Return whether this conversation may carry message bodies."""
        return conversation_id in self.enabled_conversation_ids


def load_policy(path: str | os.PathLike[str] | None) -> Policy:
    """Read the policy file from disk, fail-closed on every error.

    This function is intentionally called for every event so that enabling or
    disabling a group in the desktop UI takes effect on the next message.  A
    missing, unreadable, malformed or unexpectedly shaped policy enables
    nothing.
    """
    if not path:
        return Policy()

    try:
        with open(path, "rb") as handle:
            raw = handle.read(_MAX_POLICY_BYTES + 1)
    except FileNotFoundError:
        LOGGER.debug("Ingress policy file is absent; conversations stay disabled.")
        return Policy()
    except OSError:
        LOGGER.warning("Ingress policy file is unreadable; conversations stay disabled.")
        return Policy()

    if len(raw) > _MAX_POLICY_BYTES:
        LOGGER.warning("Ingress policy file is too large; conversations stay disabled.")
        return Policy()

    try:
        data = json.loads(raw.decode("utf-8-sig"))
    except (UnicodeError, ValueError):
        LOGGER.warning("Ingress policy file is invalid JSON; conversations stay disabled.")
        return Policy()

    if not isinstance(data, dict):
        LOGGER.warning("Ingress policy root is not an object; conversations stay disabled.")
        return Policy()

    raw_account = data.get("accountId")
    account_id: str | None = None
    if isinstance(raw_account, str) and raw_account.strip():
        # Keep the exact value written by the desktop process; only reject blanks.
        account_id = raw_account

    enabled_ids: set[str] = set()
    raw_enabled = data.get("enabledConversationIds")
    if isinstance(raw_enabled, list):
        for item in raw_enabled:
            # Only string group openids are accepted.  Integers, wildcards and
            # malformed entries never enable a conversation.
            if isinstance(item, str) and item:
                enabled_ids.add(item)

    return Policy(account_id=account_id, enabled_conversation_ids=frozenset(enabled_ids))


def format_utc_iso(timestamp: Any) -> str:
    """Format a POSIX timestamp as an ISO-8601 UTC string.

    AstrBot uses seconds for ``message_obj.timestamp``.  Values that are
    obviously in milliseconds are accepted too, which keeps this helper usable
    for tolerant tests and defensive callers.  The canonical output always has
    millisecond precision and a trailing ``Z`` (for example
    ``2023-11-14T22:13:20.000Z``).
    """
    if isinstance(timestamp, bool) or timestamp is None:
        raise ValueError("invalid timestamp")
    if isinstance(timestamp, str):
        value = float(timestamp.strip())
    else:
        value = float(timestamp)
    if not math.isfinite(value):
        raise ValueError("invalid timestamp")
    if value >= 100_000_000_000:
        # Epoch milliseconds (2001-09-09 and later in ms); WeCom's msgtime is ms.
        value /= 1000.0
    moment = datetime.fromtimestamp(value, tz=timezone.utc)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"


def _as_id(value: Any) -> str:
    """Convert an identifier to a string without inventing a value for None."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def _safe_call(method: Any, default: Any = None) -> Any:
    if not callable(method):
        return default
    try:
        return method()
    except Exception:
        return default


def _platform_name(event: Any) -> str:
    value = _safe_call(getattr(event, "get_platform_name", None), "")
    return _as_id(value)


def _message_type_name(event: Any) -> str:
    message_type = _safe_call(getattr(event, "get_message_type", None), None)
    if message_type is None:
        message_type = getattr(getattr(event, "message_obj", None), "type", None)
    value = getattr(message_type, "value", message_type)
    return _as_id(value)


def _component_type_name(component: Any) -> str:
    value = getattr(component, "type", None)
    return _as_id(getattr(value, "value", value))


def is_bot_mentioned(
    components: Iterable[Any] | None,
    self_id: Any,
    fallback_self_id: Any = "",
) -> bool:
    """Whether the AstrBot message chain contains an ``At`` naming the bot.

    Only actual message components are inspected.  No adapter-internal
    ``force_group_mention`` flag is consulted: a normal no-@ group message has
    no matching ``At`` component and therefore reports ``False``.  ``AtAll``
    (``qq == "all"`` or the subclass named ``AtAll``) never counts as an @bot.
    """
    targets: set[str] = set()
    for candidate in (self_id, fallback_self_id):
        value = _as_id(candidate)
        if value and value != "all":
            targets.add(value)
    if not targets:
        return False

    for component in components or ():
        if type(component).__name__ == "AtAll":
            continue
        component_type = _component_type_name(component)
        if component_type != "At" and type(component).__name__ != "At":
            continue
        target = getattr(component, "qq", None)
        if target is None:
            continue
        target_value = _as_id(target)
        if target_value == "all":
            continue
        if target_value in targets:
            return True
    return False


def is_ordinary_qq_group(event: Any) -> bool:
    """Identify a QQ Official *group* message, excluding channels and private chat.

    AstrBot's QQ Official adapter reports guild-channel messages with
    ``MessageType.GROUP_MESSAGE`` too (it sets ``group_id`` to ``channel_id``).
    The raw ``botpy`` object distinguishes them: a group message carries
    ``group_openid`` while a channel message carries ``channel_id``/``guild_id``.
    The raw object is optional for synthetic tests; when it is absent a non-empty
    group id is sufficient.
    """
    if _platform_name(event) != PLATFORM:
        return False
    if _message_type_name(event) not in ("GroupMessage", "GROUP_MESSAGE"):
        return False

    message_obj = getattr(event, "message_obj", None)
    raw = getattr(message_obj, "raw_message", None) if message_obj is not None else None
    raw_mapping = raw if isinstance(raw, Mapping) else None

    def raw_field(name: str) -> Any:
        if raw is None:
            return None
        if raw_mapping is not None:
            return raw_mapping.get(name)
        try:
            return getattr(raw, name, None)
        except Exception:
            return None

    if raw is not None:
        if raw_field("group_openid"):
            return True
        if raw_field("channel_id") or raw_field("guild_id"):
            return False
        raw_data = raw_field("raw_data")
        if isinstance(raw_data, Mapping):
            if raw_data.get("group_openid"):
                return True
            if raw_data.get("channel_id") or raw_data.get("guild_id"):
                return False
        # botpy channel/private message classes never represent a group chat.
        if type(raw).__name__ in ("Message", "DirectMessage", "C2CMessage"):
            return False

    group = getattr(message_obj, "group", None) if message_obj is not None else None
    group_id = None
    if message_obj is not None:
        group_id = getattr(message_obj, "group_id", None)
    if not group_id and group is not None:
        group_id = getattr(group, "group_id", None)
    if not group_id:
        group_id = _safe_call(getattr(event, "get_group_id", None), "")
    return bool(_as_id(group_id))


def build_message_payload(
    *,
    account_id: str,
    conversation_id: str,
    message_id: str,
    sender_id: str,
    sender_name: str,
    sent_at: str,
    text: str,
    display_name: str | None,
    is_mention: bool,
    platform: str = PLATFORM,
) -> dict[str, Any]:
    """Build the exact enabled-conversation wire payload."""
    return {
        "kind": "message",
        "message": {
            "platform": platform,
            "accountId": _as_id(account_id),
            "conversationId": _as_id(conversation_id),
            "messageId": _as_id(message_id),
            "senderId": _as_id(sender_id),
            "senderName": _as_id(sender_name),
            "sentAt": _as_id(sent_at),
            "text": text if isinstance(text, str) else _as_id(text),
            "displayName": display_name if isinstance(display_name, str) else None,
            "isMention": bool(is_mention),
        },
    }


def build_conversation_seen_payload(
    *,
    account_id: str,
    conversation_id: str,
    display_name: str | None,
    platform: str = PLATFORM,
) -> dict[str, Any]:
    """Build the metadata-only wire payload for a disabled conversation.

    This object must never gain text, sender or message-id fields.  The tests
    assert the exact key set as a privacy boundary.
    """
    return {
        "kind": "conversation_seen",
        "conversation": {
            "platform": platform,
            "accountId": _as_id(account_id),
            "conversationId": _as_id(conversation_id),
            "displayName": display_name if isinstance(display_name, str) else None,
        },
    }


def _display_name(event: Any) -> str | None:
    message_obj = getattr(event, "message_obj", None)
    group = getattr(message_obj, "group", None) if message_obj is not None else None
    name = getattr(group, "group_name", None) if group is not None else None
    return name if isinstance(name, str) else None


def event_to_payload(event: Any, policy: Policy) -> dict[str, Any] | None:
    """Convert one AstrBot event into its wire payload, or ``None`` to ignore it.

    The policy is supplied by the caller (usually freshly loaded from disk).
    The display name is only ever used as ``displayName``; the conversation id
    is always the group openid returned by ``event.get_group_id()`` and never
    the group name.
    """
    if not is_ordinary_qq_group(event):
        return None

    message_obj = getattr(event, "message_obj", None)
    group_id = _as_id(_safe_call(getattr(event, "get_group_id", None), ""))
    if not group_id:
        return None

    platform_id = _as_id(_safe_call(getattr(event, "get_platform_id", None), ""))
    account_id = policy.account_for(platform_id)
    display_name = _display_name(event)

    if not policy.is_enabled(group_id):
        # Privacy boundary: do not touch message text, sender or message id.
        return build_conversation_seen_payload(
            account_id=account_id,
            conversation_id=group_id,
            display_name=display_name,
        )

    message_id = _as_id(
        getattr(getattr(event, "message_obj", None), "message_id", None)
    )
    sender_id = _as_id(_safe_call(getattr(event, "get_sender_id", None), ""))
    raw_sender_name = _safe_call(getattr(event, "get_sender_name", None), "")
    sender_name = (
        _as_id(raw_sender_name)
        if raw_sender_name not in (None, "")
        else sender_id
    )

    try:
        sent_at = format_utc_iso(getattr(message_obj, "timestamp", None))
    except (TypeError, ValueError, OverflowError, OSError):
        # AstrBot always supplies a timestamp; keeping the event is preferable
        # to dropping it if a custom adapter forgets to populate the field.
        sent_at = format_utc_iso(time.time())

    raw_text = _safe_call(getattr(event, "get_message_str", None), "")
    text = raw_text if isinstance(raw_text, str) else _as_id(raw_text)

    components = getattr(message_obj, "message", None) if message_obj is not None else None
    if components is None:
        components = _safe_call(getattr(event, "get_messages", None), None)
    self_id = _safe_call(getattr(event, "get_self_id", None), "")
    fallback_self_id = getattr(message_obj, "self_id", None) if message_obj is not None else None
    is_mention = is_bot_mentioned(components, self_id, fallback_self_id)

    return build_message_payload(
        account_id=account_id,
        conversation_id=group_id,
        message_id=message_id,
        sender_id=sender_id,
        sender_name=sender_name,
        sent_at=sent_at,
        text=text,
        display_name=display_name,
        is_mention=is_mention,
    )


# ---------------------------------------------------------------------------
# Durable spool
# ---------------------------------------------------------------------------


def _require_key(value: Any, field: str) -> str:
    key = _as_id(value)
    if not key:
        raise ValueError(f"payload is missing {field}")
    return key


def spool_key(payload: Mapping[str, Any]) -> str:
    """Return a stable, privacy-preserving filename key for a payload.

    * ``message``: accountId + conversationId + messageId
    * ``conversation_seen``: accountId + conversationId (its own namespace)

    The key is a SHA-256 over a length-unambiguous JSON tuple; the raw ids are
    not exposed in the spool filename.  The same event always maps to the same
    filename, including across plugin reloads and process restarts.
    """
    if not isinstance(payload, Mapping):
        raise ValueError("payload must be an object")
    kind = payload.get("kind")
    if kind == "message":
        body = payload.get("message")
        if not isinstance(body, Mapping):
            raise ValueError("message payload is missing the message object")
        parts = (
            "message",
            _require_key(body.get("accountId"), "message.accountId"),
            _require_key(body.get("conversationId"), "message.conversationId"),
            _require_key(body.get("messageId"), "message.messageId"),
        )
        prefix = "msg"
    elif kind == "conversation_seen":
        body = payload.get("conversation")
        if not isinstance(body, Mapping):
            raise ValueError("conversation_seen payload is missing the conversation object")
        parts = (
            "conversation_seen",
            _require_key(body.get("accountId"), "conversation.accountId"),
            _require_key(body.get("conversationId"), "conversation.conversationId"),
        )
        prefix = "seen"
    else:
        raise ValueError("unsupported ingress payload kind")

    canonical = json.dumps(parts, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return f"{prefix}-{hashlib.sha256(canonical).hexdigest()}.json"


class SpoolStore:
    """Atomic, deduplicating on-disk spool of pending ingress payloads."""

    def __init__(self, directory: str | os.PathLike[str]) -> None:
        self.directory = Path(directory)

    def ensure_directory(self) -> None:
        self.directory.mkdir(parents=True, exist_ok=True)

    def path_for(self, payload: Mapping[str, Any]) -> Path:
        return self.directory / spool_key(payload)

    def enqueue(
        self,
        payload: Mapping[str, Any],
        *,
        now: float | None = None,
    ) -> Path:
        """Atomically persist one payload unless its stable key is already present.

        The payload is written before the HTTP attempt and fsynced before the
        rename, so a crash can leave the event pending (at-least-once) but cannot
        leave a half-written spool file under the final name.
        """
        final_path = self.path_for(payload)
        self.ensure_directory()
        if final_path.exists():
            # Dedupe: the same account+conversation+message event is already
            # pending.  Never overwrite it (and never queue it twice).
            return final_path

        record = {
            "version": SPOOL_VERSION,
            "payload": dict(payload),
            "attempts": 0,
            "nextAttemptAt": 0.0,
            "createdAt": float(time.time() if now is None else now),
        }
        self.save_record(final_path, record)
        return final_path

    def save_record(self, path: Path, record: Mapping[str, Any]) -> None:
        """Write a spool record via a same-directory temp file + os.replace."""
        self.ensure_directory()
        fd, temp_name = tempfile.mkstemp(
            prefix=".tmp-",
            suffix=".json",
            dir=str(self.directory),
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
                json.dump(record, handle, ensure_ascii=False, separators=(",", ":"))
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp_name, path)
            temp_name = ""
        finally:
            if temp_name:
                try:
                    os.unlink(temp_name)
                except OSError:
                    pass

    def load_record(self, path: Path) -> dict[str, Any]:
        """Load and minimally validate a spool record; raise ValueError if bad."""
        with open(path, "r", encoding="utf-8") as handle:
            record = json.load(handle)
        if not isinstance(record, dict):
            raise ValueError("spool record is not an object")
        if record.get("version") != SPOOL_VERSION:
            raise ValueError("unsupported spool record version")
        payload = record.get("payload")
        if not isinstance(payload, dict):
            raise ValueError("spool record has no payload object")
        spool_key(payload)  # Validates kind and the required identifier fields.

        attempts = record.get("attempts", 0)
        if isinstance(attempts, bool) or not isinstance(attempts, int) or attempts < 0:
            raise ValueError("invalid attempts value")
        next_attempt_at = record.get("nextAttemptAt", 0.0)
        if isinstance(next_attempt_at, bool) or not isinstance(
            next_attempt_at, (int, float)
        ):
            raise ValueError("invalid nextAttemptAt value")
        if not math.isfinite(float(next_attempt_at)):
            raise ValueError("invalid nextAttemptAt value")
        return record

    def pending_files(self) -> list[Path]:
        """List pending spool records from oldest to newest, ignoring temp files."""
        try:
            entries = list(os.scandir(self.directory))
        except FileNotFoundError:
            return []
        except OSError:
            return []

        pending: list[tuple[int, str, Path]] = []
        for entry in entries:
            if not entry.name.endswith(".json") or entry.name.startswith("."):
                continue
            try:
                if not entry.is_file():
                    continue
                mtime_ns = entry.stat().st_mtime_ns
            except OSError:
                continue
            pending.append((mtime_ns, entry.name, Path(entry.path)))
        pending.sort(key=lambda item: (item[0], item[1]))
        return [item[2] for item in pending]

    def discard(self, path: Path) -> None:
        """Remove a spool record after success or a permanent rejection."""
        try:
            path.unlink()
        except FileNotFoundError:
            pass

    def quarantine(self, path: Path) -> None:
        """Move an unreadable spool file aside so it cannot wedge the worker."""
        quarantine_dir = self.directory / "quarantine"
        try:
            quarantine_dir.mkdir(parents=True, exist_ok=True)
            target = quarantine_dir / f"{path.name}.{time.time_ns()}"
            os.replace(path, target)
        except OSError:
            # Leave the file in place if it cannot be moved; the next scan will
            # simply try it again.
            pass


# ---------------------------------------------------------------------------
# HTTP delivery
# ---------------------------------------------------------------------------


def build_delivery_url(endpoint: str) -> str:
    """Join ``CHAT_TODO_INGRESS_URL`` with the fixed ``/v1/messages`` path."""
    value = str(endpoint or "").strip()
    if not value:
        raise ValueError("ingress endpoint is empty")
    parsed = urllib.parse.urlsplit(value)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("ingress endpoint must be an http(s) URL")
    if parsed.query or parsed.fragment:
        raise ValueError("ingress endpoint must not contain a query or fragment")
    return value.rstrip("/") + INGRESS_PATH


def classify_http_status(status: int) -> str:
    """Classify an HTTP status as ``success``, ``retry`` or ``permanent``.

    Only 2xx succeeds.  408, 429 and 5xx are retryable; every other non-2xx
    (including redirects and all other 4xx) is permanently rejected so the
    worker cannot loop forever.  Redirects are not followed, which also keeps
    the bearer token from being forwarded to another host.
    """
    if 200 <= status <= 299:
        return "success"
    if status in (408, 429) or 500 <= status <= 599:
        return "retry"
    return "permanent"


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        # Returning None makes urllib raise HTTPError for 3xx instead of
        # following it; the worker then treats that status as permanent.
        return None


def post_payload(
    url: str,
    token: str,
    payload: Mapping[str, Any],
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> tuple[str, int | None]:
    """POST one JSON payload with the bearer token; never log bodies or the token.

    Returns ``(outcome, status)`` where outcome is ``success``/``retry``/
    ``permanent``.  Network failures and timeouts are retryable.  The body of an
    HTTP error is drained and discarded, never inspected or logged.  The worker
    additionally guards this call so even an unexpected encoding error cannot
    kill the worker or lose the spooled record.
    """
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json; charset=utf-8",
            "Accept": "application/json",
            "User-Agent": "chat-todo-ingress/1.0",
        },
    )
    # The ingress endpoint is local: never route it through a system/env proxy.
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        _NoRedirectHandler(),
    )
    try:
        with opener.open(request, timeout=timeout) as response:
            status = int(getattr(response, "status", response.getcode()))
            try:
                # Drain a bounded amount so the connection can close cleanly;
                # the response body is not needed to decide delivery.
                response.read(65536)
            except Exception:
                pass
            return classify_http_status(status), status
    except urllib.error.HTTPError as error:
        status = int(error.code)
        try:
            error.read(4096)
        except Exception:
            pass
        finally:
            try:
                error.close()
            except Exception:
                pass
        return classify_http_status(status), status
    except (
        urllib.error.URLError,
        TimeoutError,
        OSError,
        http.client.HTTPException,
        ValueError,
    ):
        # No exception text is surfaced: it is not needed and might include
        # configuration details.  The caller only needs the retry category.
        return "retry", None


def retry_delay(
    attempts: int,
    *,
    base: float = DEFAULT_BACKOFF_BASE_SECONDS,
    cap: float = DEFAULT_MAX_BACKOFF_SECONDS,
) -> float:
    """Exponential backoff: base, 2*base, 4*base, ... capped at ~60 seconds."""
    try:
        count = max(1, int(attempts))
    except (TypeError, ValueError):
        count = 1
    exponent = min(count - 1, 30)
    delay = max(0.0, float(base)) * float(2**exponent)
    return min(max(0.0, float(cap)), delay)


class DeliveryWorker:
    """Single sequential worker that delivers spooled payloads with retries."""

    def __init__(
        self,
        store: SpoolStore,
        *,
        endpoint: str,
        token: str,
        timeout: float = DEFAULT_TIMEOUT_SECONDS,
        poll_interval: float = DEFAULT_POLL_INTERVAL_SECONDS,
        backoff_base: float = DEFAULT_BACKOFF_BASE_SECONDS,
        max_backoff: float = DEFAULT_MAX_BACKOFF_SECONDS,
        sender: Callable[[Mapping[str, Any]], Any] | None = None,
        now_fn: Callable[[], float] = time.time,
        logger: logging.Logger | None = None,
    ) -> None:
        if not isinstance(token, str) or not token or "\r" in token or "\n" in token:
            raise ValueError("invalid ingress token")
        self.store = store
        self.url = build_delivery_url(endpoint)
        self.timeout = float(timeout)
        self.poll_interval = max(0.01, float(poll_interval))
        self.backoff_base = float(backoff_base)
        self.max_backoff = float(max_backoff)
        self._token = token
        self._sender = sender
        self._now = now_fn
        self.logger = logger or LOGGER
        self._wake = asyncio.Event()
        self._stop = False

    def wake(self) -> None:
        """Wake a sleeping worker after a new spool file was written."""
        self._wake.set()

    def request_stop(self) -> None:
        self._stop = True
        self._wake.set()

    def _send(self, payload: Mapping[str, Any]) -> tuple[str, int | None]:
        sender = self._sender
        if sender is not None:
            result = sender(payload)
            if isinstance(result, tuple) and len(result) == 2:
                return str(result[0]), result[1]
            return str(result), None
        return post_payload(self.url, self._token, payload, self.timeout)

    async def process_due_once(self, now: float | None = None) -> dict[str, int]:
        """Attempt every spool file whose backoff has elapsed once.

        Called by ``run_forever`` and directly by tests.  It serializes all
        network calls through ``asyncio.to_thread`` so the AstrBot event loop
        stays responsive.
        """
        stats = {
            "delivered": 0,
            "retried": 0,
            "dropped": 0,
            "deferred": 0,
            "invalid": 0,
        }
        current = float(self._now() if now is None else now)

        for path in self.store.pending_files():
            try:
                record = self.store.load_record(path)
            except (OSError, ValueError, TypeError, UnicodeError):
                stats["invalid"] += 1
                self.logger.warning(
                    "Unreadable ingress spool record moved aside: %s", path.name
                )
                self.store.quarantine(path)
                continue

            try:
                next_attempt_at = float(record.get("nextAttemptAt", 0.0))
            except (TypeError, ValueError):
                next_attempt_at = 0.0
            if next_attempt_at > current:
                stats["deferred"] += 1
                continue

            payload = record["payload"]
            try:
                outcome, status = await asyncio.to_thread(self._send, payload)
            except asyncio.CancelledError:
                raise
            except Exception as error:
                # A custom sender (or unexpected runtime bug) must never kill
                # the plugin or lose the spooled record.
                outcome, status = "retry", None
                self.logger.warning(
                    "Ingress delivery attempt failed (%s); keeping spooled record.",
                    type(error).__name__,
                )

            if outcome == "success":
                self.store.discard(path)
                stats["delivered"] += 1
                continue

            if outcome == "permanent":
                self.store.discard(path)
                stats["dropped"] += 1
                self.logger.warning(
                    "Ingress delivery permanently rejected (HTTP %s); dropped one spooled event.",
                    status if status is not None else "unknown",
                )
                continue

            attempts = int(record.get("attempts", 0)) + 1
            delay = retry_delay(
                attempts,
                base=self.backoff_base,
                cap=self.max_backoff,
            )
            record["attempts"] = attempts
            record["nextAttemptAt"] = current + delay
            try:
                self.store.save_record(path, record)
            except OSError as error:
                self.logger.warning(
                    "Unable to persist ingress retry schedule (%s); record remains pending.",
                    type(error).__name__,
                )
            stats["retried"] += 1
            self.logger.info(
                "Ingress delivery temporarily failed; retrying in %.1f seconds.",
                delay,
            )

        return stats

    async def run_forever(self) -> None:
        """Process due files until ``request_stop`` is called.

        Every iteration is guarded so an unexpected error is logged safely and
        the worker continues with the next tick.  The task is only terminated by
        cancellation/stop, not by a transient delivery problem.
        """
        while not self._stop:
            try:
                await self.process_due_once()
            except asyncio.CancelledError:
                raise
            except Exception as error:
                self.logger.warning(
                    "Ingress spool worker iteration failed (%s); continuing.",
                    type(error).__name__,
                )
            if self._stop:
                break
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=self.poll_interval)
            except asyncio.TimeoutError:
                pass
            except asyncio.CancelledError:
                raise
            self._wake.clear()
