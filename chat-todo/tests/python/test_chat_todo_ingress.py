"""Tests for the AstrBot read-only QQ Official ingress plugin.

The core is standard-library only.  AstrBot compatibility tests are optional and
are skipped with an explicit reason when the AstrBot app directory is absent.
No test contacts QQ, WeCom, or any host other than a loopback HTTP test server.
"""

from __future__ import annotations

import asyncio
import contextlib
import importlib.util
import io
import json
import os
import socket
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
PLUGIN_DIR = ROOT / "resources" / "plugins" / "chat_todo_ingress"
ASTRBOT_APP_DEFAULT = Path(r"E:\dev\vendor\AstrBot-desktop\resources\backend\app")
ASTRBOT_APP = Path(os.environ.get("ASTRBOT_APP_PATH", str(ASTRBOT_APP_DEFAULT)))

if str(PLUGIN_DIR) not in sys.path:
    sys.path.insert(0, str(PLUGIN_DIR))

import ingress_core as core  # noqa: E402

_UNSET = object()


# ---------------------------------------------------------------------------
# Fakes that mirror the documented AstrBot 4.30.5 event surface
# ---------------------------------------------------------------------------


class FakeGroup:
    def __init__(self, group_id: str, group_name: str | None = None) -> None:
        self.group_id = group_id
        self.group_name = group_name


class FakeMember:
    def __init__(self, user_id: str, nickname: str | None = None) -> None:
        self.user_id = user_id
        self.nickname = nickname


class At:
    type = "At"

    def __init__(self, qq) -> None:
        self.qq = qq


class AtAll:
    type = "At"
    qq = "all"


class Plain:
    type = "Plain"

    def __init__(self, text: str) -> None:
        self.text = text


class FakeEvent:
    """Duck-typed AstrBot event with the getters the plugin is allowed to use."""

    def __init__(
        self,
        *,
        group_id: str | None = "GROUP_OPENID_A",
        group_name: str | None = "测试群名称",
        message_id="msg-1",
        sender_id="user-openid",
        sender_name="Alice",
        text="hello",
        timestamp=1700000000,
        self_id="bot-openid",
        message_self_id: str | None = None,
        platform="qq_official",
        platform_id="platform-instance-1",
        message_type="GroupMessage",
        components=None,
        raw_message=_UNSET,
        group=_UNSET,
    ) -> None:
        raw_group_id = group_id or ""
        if raw_message is _UNSET:
            raw_message = SimpleNamespace(group_openid=raw_group_id)
        if group is _UNSET:
            group = FakeGroup(group_id or "", group_name) if group_id is not None else None
        self._group_id = group_id
        self._self_id = self_id
        self._sender_id = sender_id
        self._sender_name = sender_name
        self._text = text
        self._platform = platform
        self._platform_id = platform_id
        self._message_type = message_type
        self.stopped = False
        self.message_obj = SimpleNamespace(
            type=message_type,
            self_id=self_id if message_self_id is None else message_self_id,
            message_id=message_id,
            group=group,
            sender=FakeMember(sender_id, sender_name),
            message=list(components) if components is not None else [Plain(text)],
            message_str=text,
            timestamp=timestamp,
            raw_message=raw_message,
            session_id=group_id,
        )

    def get_platform_name(self):
        return self._platform

    def get_platform_id(self):
        return self._platform_id

    def get_message_type(self):
        return self._message_type

    def get_group_id(self):
        return self._group_id or ""

    def get_self_id(self):
        return self._self_id

    def get_sender_id(self):
        return self._sender_id

    def get_sender_name(self):
        return self._sender_name

    def get_message_str(self):
        return self._text

    def stop_event(self):
        self.stopped = True


class GuardEvent(FakeEvent):
    """Fails loudly if the plugin touches private fields for a disabled group."""

    def get_sender_id(self):
        raise AssertionError("sender id must not be read for a disabled conversation")

    def get_sender_name(self):
        raise AssertionError("sender name must not be read for a disabled conversation")

    def get_message_str(self):
        raise AssertionError("message text must not be read for a disabled conversation")


def enabled_policy(path: Path, conversation_id: str = "GROUP_OPENID_A", account_id: str = "qq_official_app123") -> None:
    path.write_text(
        json.dumps({"accountId": account_id, "enabledConversationIds": [conversation_id]}),
        encoding="utf-8",
    )


def build_payload(
    *,
    message_id: str = "msg-1",
    conversation_id: str = "GROUP_OPENID_A",
    account_id: str = "acct-1",
    text: str = "hello",
    sender_id: str = "user-1",
    sender_name: str = "Alice",
) -> dict:
    return core.build_message_payload(
        account_id=account_id,
        conversation_id=conversation_id,
        message_id=message_id,
        sender_id=sender_id,
        sender_name=sender_name,
        sent_at="2023-11-14T22:13:20.000Z",
        text=text,
        display_name="测试群",
        is_mention=False,
    )


# ---------------------------------------------------------------------------
# Loopback HTTP test server
# ---------------------------------------------------------------------------


class _ThreadedHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_POST(self):  # noqa: N802
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length)
        server = self.server
        with server.lock:
            server.requests.append(
                {
                    "path": self.path,
                    "headers": {k.lower(): v for k, v in self.headers.items()},
                    "body": body,
                }
            )
            plan = server.plan.pop(0) if server.plan else 200
        if isinstance(plan, tuple):
            status, delay = int(plan[0]), float(plan[1])
        else:
            status, delay = int(plan), 0.0
        if delay > 0:
            time.sleep(delay)
        response_body = server.response_body
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(response_body)))
            for name, value in server.extra_headers.items():
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(response_body)
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass

    def log_message(self, fmt, *args):  # silence test-server access logs
        pass


@contextlib.contextmanager
def http_server(plan=None, response_body=b'{"ok":true}'):
    server = _ThreadedHTTPServer(("127.0.0.1", 0), _Handler)
    server.plan = list(plan or [])
    server.requests = []
    server.lock = threading.Lock()
    server.response_body = response_body
    server.extra_headers = {}
    thread = threading.Thread(
        target=server.serve_forever,
        kwargs={"poll_interval": 0.02},
        daemon=True,
    )
    thread.start()
    try:
        yield server
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)


def endpoint_of(server) -> str:
    return f"http://127.0.0.1:{server.server_address[1]}"


def unused_tcp_port() -> int:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])
    finally:
        sock.close()


# ---------------------------------------------------------------------------
# Policy, payload and privacy boundary
# ---------------------------------------------------------------------------


class PayloadPolicyTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.policy_path = Path(self.tmp.name) / "policy.json"

    def test_enabled_message_payload_exact_and_ids_stringified(self) -> None:
        enabled_policy(self.policy_path)
        event = FakeEvent(
            group_id="GROUP_OPENID_A",
            group_name="群名称绝不能当ID",
            message_id=987654321,
            sender_id=123456,
            sender_name="Alice",
            text="  原文 hello",
            timestamp=1700000000,
            self_id="bot-openid",
            platform_id="platform-instance-1",
            components=[At("bot-openid"), Plain("  原文 hello")],
        )
        payload = core.event_to_payload(event, core.load_policy(self.policy_path))

        expected = {
            "kind": "message",
            "message": {
                "platform": "qq_official",
                "accountId": "qq_official_app123",
                "conversationId": "GROUP_OPENID_A",
                "messageId": "987654321",
                "senderId": "123456",
                "senderName": "Alice",
                "sentAt": "2023-11-14T22:13:20.000Z",
                "text": "  原文 hello",
                "displayName": "群名称绝不能当ID",
                "isMention": True,
            },
        }
        self.assertEqual(payload, expected)
        self.assertEqual(
            set(payload["message"]),
            {
                "platform",
                "accountId",
                "conversationId",
                "messageId",
                "senderId",
                "senderName",
                "sentAt",
                "text",
                "displayName",
                "isMention",
            },
        )
        for field in ("platform", "accountId", "conversationId", "messageId", "senderId", "senderName", "sentAt"):
            self.assertIsInstance(payload["message"][field], str)
        self.assertIsInstance(payload["message"]["isMention"], bool)
        self.assertNotEqual(payload["message"]["conversationId"], payload["message"]["displayName"])

    def test_disabled_conversation_seen_exact_privacy_boundary(self) -> None:
        self.policy_path.write_text(
            json.dumps({"accountId": "policy-account", "enabledConversationIds": ["OTHER"]}),
            encoding="utf-8",
        )
        event = GuardEvent(
            group_id="GROUP_OPENID_SECRET",
            group_name="Private Group Name",
            message_id="SENSITIVE-MESSAGE-ID",
            sender_id="SENSITIVE-SENDER-ID",
            sender_name="Sensitive Sender",
            text="SENSITIVE PRIVATE TEXT",
            components=[At("bot-openid"), Plain("SENSITIVE PRIVATE TEXT")],
        )
        payload = core.event_to_payload(event, core.load_policy(self.policy_path))
        self.assertIsNotNone(payload)
        self.assertEqual(
            payload,
            {
                "kind": "conversation_seen",
                "conversation": {
                    "platform": "qq_official",
                    "accountId": "policy-account",
                    "conversationId": "GROUP_OPENID_SECRET",
                    "displayName": "Private Group Name",
                },
            },
        )
        self.assertEqual(set(payload), {"kind", "conversation"})
        self.assertEqual(
            set(payload["conversation"]),
            {"platform", "accountId", "conversationId", "displayName"},
        )
        wire = json.dumps(payload, ensure_ascii=False)
        for forbidden in (
            "SENSITIVE PRIVATE TEXT",
            "SENSITIVE-SENDER-ID",
            "Sensitive Sender",
            "SENSITIVE-MESSAGE-ID",
        ):
            self.assertNotIn(forbidden, wire)

        # accountId falls back to event.get_platform_id() when absent from policy.
        self.policy_path.write_text(json.dumps({"enabledConversationIds": []}), encoding="utf-8")
        fallback = core.event_to_payload(
            FakeEvent(group_id="GROUP_OPENID_SECRET", platform_id="platform-id-42"),
            core.load_policy(self.policy_path),
        )
        assert fallback is not None
        self.assertEqual(fallback["conversation"]["accountId"], "platform-id-42")

        # A missing group name is represented as null, never as an id.
        no_name = core.event_to_payload(
            FakeEvent(group_id="GROUP_OPENID_SECRET", group_name=None),
            core.load_policy(self.policy_path),
        )
        assert no_name is not None
        self.assertIsNone(no_name["conversation"]["displayName"])

    def test_sender_name_fallback_and_missing_display_name(self) -> None:
        enabled_policy(self.policy_path)
        for empty_name in ("", None):
            with self.subTest(empty_name=empty_name):
                event = FakeEvent(
                    sender_id="uid-7",
                    sender_name=empty_name,
                    group_name=None,
                    text="body",
                )
                payload = core.event_to_payload(event, core.load_policy(self.policy_path))
                assert payload is not None
                self.assertEqual(payload["message"]["senderId"], "uid-7")
                self.assertEqual(payload["message"]["senderName"], "uid-7")
                self.assertIsNone(payload["message"]["displayName"])

    def test_policy_fail_closed_and_reread_each_event(self) -> None:
        event = FakeEvent(group_id="123", text="private body never sent to a disabled group")
        invalid_variants = [
            None,
            {"accountId": "acct"},
            {"accountId": "acct", "enabledConversationIds": None},
            {"accountId": "acct", "enabledConversationIds": "123"},
            {"accountId": "acct", "enabledConversationIds": "*"},
            {"accountId": "acct", "enabledConversationIds": ["*"]},
            {"accountId": "acct", "enabledConversationIds": [123]},
            {"accountId": "acct", "enabledConversationIds": [True]},
            {"accountId": "acct", "enabledConversationIds": ["other"]},
            {"accountId": "acct", "enabledConversationIds": {"123": True}},
            [{"enabledConversationIds": ["123"]}],
        ]
        for variant in invalid_variants:
            with self.subTest(variant=variant):
                policy = core.Policy() if variant is None else None
                if variant is not None:
                    self.policy_path.write_text(json.dumps(variant), encoding="utf-8")
                    policy = core.load_policy(self.policy_path)
                payload = core.event_to_payload(event, policy)
                assert payload is not None
                self.assertEqual(payload["kind"], "conversation_seen")
                self.assertNotIn("private body", json.dumps(payload, ensure_ascii=False))

        # Missing file and corrupt file are fail-closed too.
        missing = core.load_policy(Path(self.tmp.name) / "does-not-exist.json")
        self.assertEqual(missing.enabled_conversation_ids, frozenset())
        self.policy_path.write_text("{not valid json", encoding="utf-8")
        corrupt = core.load_policy(self.policy_path)
        self.assertEqual(corrupt.enabled_conversation_ids, frozenset())
        self.assertEqual(core.event_to_payload(event, corrupt)["kind"], "conversation_seen")

        # Mixed valid/invalid entries: only the exact string enables the group.
        self.policy_path.write_text(
            json.dumps({"enabledConversationIds": ["123", 5, None, "", " 123 "]}, ensure_ascii=False),
            encoding="utf-8",
        )
        enabled = core.event_to_payload(event, core.load_policy(self.policy_path))
        assert enabled is not None
        self.assertEqual(enabled["kind"], "message")
        self.assertEqual(enabled["message"]["text"], "private body never sent to a disabled group")

        # Every event re-reads the file: disable -> enable takes effect immediately.
        enabled_policy(self.policy_path, "123")
        self.assertEqual(core.event_to_payload(event, core.load_policy(self.policy_path))["kind"], "message")
        self.policy_path.write_text(json.dumps({"enabledConversationIds": ["456"]}), encoding="utf-8")
        seen = core.event_to_payload(event, core.load_policy(self.policy_path))
        self.assertEqual(seen["kind"], "conversation_seen")
        self.assertNotIn("private body", json.dumps(seen, ensure_ascii=False))
        enabled_policy(self.policy_path, "123")
        self.assertEqual(core.event_to_payload(event, core.load_policy(self.policy_path))["kind"], "message")

    def test_is_mention_uses_at_components_and_self_id(self) -> None:
        self.assertFalse(core.is_bot_mentioned([], "bot"))
        self.assertTrue(core.is_bot_mentioned([At("bot")], "bot"))
        self.assertTrue(core.is_bot_mentioned([Plain("x"), At("bot"), Plain("y")], "bot"))
        self.assertTrue(core.is_bot_mentioned([At(123)], "123"))
        self.assertFalse(core.is_bot_mentioned([At("someone-else")], "bot"))
        self.assertFalse(core.is_bot_mentioned([At("all")], "bot"))
        self.assertFalse(core.is_bot_mentioned([AtAll()], "bot"))
        self.assertFalse(core.is_bot_mentioned([At("bot")], ""))
        self.assertTrue(core.is_bot_mentioned([At("bot")], "", "bot"))
        # @all / placeholder ids are never treated as an @bot target.
        self.assertFalse(core.is_bot_mentioned([At("all")], "all", "bot"))

        enabled_policy(self.policy_path)

        def mention_of(components, **kwargs):
            event = FakeEvent(components=components, **kwargs)
            payload = core.event_to_payload(event, core.load_policy(self.policy_path))
            assert payload is not None
            return payload["message"]["isMention"]

        self.assertTrue(mention_of([At("bot-openid"), Plain(" hi")], self_id="bot-openid"))
        self.assertFalse(mention_of([At("someone-else"), Plain(" hi")], self_id="bot-openid"))
        self.assertFalse(mention_of([Plain("normal group message")], self_id="qq_official"))
        self.assertFalse(mention_of([AtAll(), Plain(" all")], self_id="bot-openid"))
        # Adapter fallback: get_self_id() is empty; message_obj.self_id is authoritative.
        self.assertTrue(mention_of([At("bot-openid")], self_id="", message_self_id="bot-openid"))

        # An adapter private force_group_mention flag must not create a mention
        # without a matching At component.
        forced = FakeEvent(components=[Plain("no at here")], self_id="bot-openid")
        forced._force_group_mention = True
        forced_payload = core.event_to_payload(forced, core.load_policy(self.policy_path))
        assert forced_payload is not None
        self.assertFalse(forced_payload["message"]["isMention"])

        # AstrBot's adapter may add At(qq=self_id) for an @-only group event.
        added_at = FakeEvent(components=[At("qq_official"), Plain("")], self_id="qq_official")
        added = core.event_to_payload(added_at, core.load_policy(self.policy_path))
        assert added is not None
        self.assertTrue(added["message"]["isMention"])

    def test_non_group_and_channel_events_are_ignored(self) -> None:
        self.policy_path.write_text(
            json.dumps(
                {
                    "accountId": "acct",
                    "enabledConversationIds": [
                        "GROUP_OPENID_A",
                        "CHANNEL_1",
                        "CHANNEL_CLASS",
                        "CHANNEL_DICT",
                    ],
                }
            ),
            encoding="utf-8",
        )
        policy = core.load_policy(self.policy_path)
        self.assertIsNone(core.event_to_payload(FakeEvent(platform="aiocqhttp"), policy))
        self.assertIsNone(core.event_to_payload(FakeEvent(platform="qq_official_webhook"), policy))
        self.assertIsNone(core.event_to_payload(FakeEvent(message_type="FriendMessage"), policy))
        self.assertIsNone(core.event_to_payload(FakeEvent(message_type="GROUP_MESSAGE", platform="aiocqhttp"), policy))

        channel = FakeEvent(
            group_id="CHANNEL_1",
            raw_message=SimpleNamespace(channel_id="CHANNEL_1", guild_id="GUILD_1"),
        )
        self.assertIsNone(core.event_to_payload(channel, policy))
        channel_dict = FakeEvent(
            group_id="CHANNEL_DICT",
            raw_message={"channel_id": "CHANNEL_DICT"},
        )
        self.assertIsNone(core.event_to_payload(channel_dict, policy))

        class Message:  # mimics the botpy channel class name
            channel_id = "CHANNEL_CLASS"

        channel_class = FakeEvent(group_id="CHANNEL_CLASS", raw_message=Message())
        self.assertIsNone(core.event_to_payload(channel_class, policy))

        # Normal groups are accepted via group_openid, raw_data, or synthetic raw=None.
        self.assertIsNotNone(core.event_to_payload(FakeEvent(), policy))
        raw_data_group = FakeEvent(
            raw_message=SimpleNamespace(raw_data={"group_openid": "GROUP_OPENID_A"}),
        )
        self.assertIsNotNone(core.event_to_payload(raw_data_group, policy))
        no_raw = FakeEvent(raw_message=None)
        self.assertIsNotNone(core.event_to_payload(no_raw, policy))

        # No usable group id -> ignore.
        self.assertIsNone(
            core.event_to_payload(
                FakeEvent(group_id="", group=None, raw_message=None),
                policy,
            )
        )

    def test_time_and_url_helpers(self) -> None:
        self.assertEqual(core.format_utc_iso(1700000000), "2023-11-14T22:13:20.000Z")
        self.assertEqual(core.format_utc_iso(1700000000123), "2023-11-14T22:13:20.123Z")
        self.assertEqual(core.format_utc_iso(0), "1970-01-01T00:00:00.000Z")
        with self.assertRaises(ValueError):
            core.format_utc_iso("not-a-time")
        self.assertEqual(
            core.build_delivery_url("http://127.0.0.1:12345/"),
            "http://127.0.0.1:12345/v1/messages",
        )
        self.assertEqual(
            core.build_delivery_url("https://example.invalid/base"),
            "https://example.invalid/base/v1/messages",
        )
        for bad in ("", "ftp://example.invalid", "http://", "http://x.invalid/?q=1", "http://x.invalid/#f"):
            with self.assertRaises(ValueError):
                core.build_delivery_url(bad)


# ---------------------------------------------------------------------------
# Spool
# ---------------------------------------------------------------------------


class SpoolTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.spool_dir = Path(self.tmp.name) / "nested" / "spool"

    def test_spool_atomic_dedupe_namespaces_and_restart_stability(self) -> None:
        store = core.SpoolStore(self.spool_dir)
        self.assertFalse(self.spool_dir.exists())

        payload = build_payload(message_id="m-1")
        path = store.enqueue(payload, now=100.0)
        self.assertEqual(path, store.path_for(payload))
        self.assertTrue(self.spool_dir.is_dir())
        self.assertTrue(path.name.startswith("msg-"))
        self.assertTrue(path.name.endswith(".json"))
        # Raw ids are not used in the filename.
        self.assertNotIn("GROUP_OPENID_A", path.name)
        self.assertNotIn("m-1", path.name)

        record = store.load_record(path)
        self.assertEqual(record["version"], 1)
        self.assertEqual(record["payload"], payload)
        self.assertEqual(record["attempts"], 0)
        self.assertEqual(record["nextAttemptAt"], 0.0)
        self.assertEqual(record["createdAt"], 100.0)

        # Same event again: same stable key, no duplicate, no overwrite.
        self.assertEqual(store.enqueue(payload, now=999.0), path)
        self.assertEqual(len(store.pending_files()), 1)
        self.assertEqual(sum(1 for p in self.spool_dir.iterdir() if p.name.startswith(".tmp-")), 0)

        # A fresh store (plugin reload / process restart) still maps to the same file.
        restarted = core.SpoolStore(self.spool_dir)
        self.assertEqual(restarted.enqueue(payload), path)
        self.assertEqual(len(restarted.pending_files()), 1)

        # Different messageId -> different key; an account change also differs.
        payload2 = build_payload(message_id="m-2")
        payload3 = build_payload(message_id="m-1", account_id="acct-2")
        path2 = store.enqueue(payload2)
        path3 = store.enqueue(payload3)
        self.assertNotEqual(path, path2)
        self.assertNotEqual(path, path3)
        self.assertEqual(len(store.pending_files()), 3)

        # conversation_seen has its own key (no messageId) and dedupes per conversation.
        seen = core.build_conversation_seen_payload(
            account_id="acct-1", conversation_id="GROUP_OPENID_A", display_name=None
        )
        seen_path = store.enqueue(seen)
        self.assertTrue(seen_path.name.startswith("seen-"))
        self.assertNotEqual(seen_path, path)
        self.assertEqual(store.enqueue(seen), seen_path)
        seen_other = core.build_conversation_seen_payload(
            account_id="acct-1", conversation_id="GROUP_OPENID_B", display_name=None
        )
        self.assertNotEqual(store.enqueue(seen_other), seen_path)
        self.assertEqual(len(store.pending_files()), 5)

        # A message and a seen event for the same conversation never collide.
        self.assertNotEqual(core.spool_key(payload), core.spool_key(seen))

        store.discard(path)
        self.assertFalse(path.exists())
        self.assertEqual(len(store.pending_files()), 4)

        with self.assertRaises(ValueError):
            core.spool_key({"kind": "message", "message": {"accountId": "a", "conversationId": "c"}})
        with self.assertRaises(ValueError):
            core.spool_key({"kind": "unknown"})

    def test_enqueue_preserves_unicode_and_no_token_is_written(self) -> None:
        token = "TOKEN-NEVER-IN-SPOOL-123"
        payload = build_payload(text="你好，世界 🌍")
        store = core.SpoolStore(self.spool_dir)
        path = store.enqueue(payload)
        raw = path.read_text(encoding="utf-8")
        self.assertIn("你好，世界 🌍", raw)
        self.assertNotIn(token, raw)
        self.assertNotIn(token, json.dumps(store.load_record(path), ensure_ascii=False))


# ---------------------------------------------------------------------------
# Delivery worker
# ---------------------------------------------------------------------------


class DeliveryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store = core.SpoolStore(Path(self.tmp.name) / "spool")
        self.token = "test-bearer-token-9f8e7d6c5b4a"

    def test_success_posts_exact_payload_and_deletes_spool(self) -> None:
        payloads = [
            build_payload(message_id="m-1", text="first body"),
            build_payload(message_id="m-2", text="second body", sender_id="user-2", sender_name="Bob"),
        ]
        for payload in payloads:
            self.store.enqueue(payload)
        self.assertEqual(len(self.store.pending_files()), 2)

        with http_server([200, 200]) as server:
            endpoint = endpoint_of(server) + "/"

            async def scenario():
                # A new worker instance represents startup recovery of pending files.
                worker = core.DeliveryWorker(
                    self.store, endpoint=endpoint, token=self.token, timeout=2.0
                )
                return await worker.process_due_once(now=100.0)

            stats = asyncio.run(scenario())
            self.assertEqual(stats["delivered"], 2)
            self.assertEqual(stats["retried"], 0)
            self.assertEqual(stats["dropped"], 0)
            self.assertEqual(len(server.requests), 2)
            for request in server.requests:
                self.assertEqual(request["path"], "/v1/messages")
                self.assertEqual(request["headers"]["authorization"], f"Bearer {self.token}")
                self.assertTrue(request["headers"]["content-type"].startswith("application/json"))
                body = json.loads(request["body"].decode("utf-8"))
                self.assertIn(body, payloads)
                self.assertNotIn(self.token, request["body"].decode("utf-8"))

        self.assertEqual(self.store.pending_files(), [])
        self.assertEqual([p.name for p in self.store.directory.iterdir()], [])

    def test_temporary_statuses_backoff_and_redelivery(self) -> None:
        self.store.enqueue(build_payload(message_id="retry-me"))
        statuses = [408, 429, 500, 502, 503, 200]

        with http_server(statuses) as server:
            endpoint = endpoint_of(server)

            async def scenario():
                worker = core.DeliveryWorker(
                    self.store,
                    endpoint=endpoint,
                    token=self.token,
                    timeout=2.0,
                    backoff_base=1.0,
                    max_backoff=60.0,
                )
                now = 1000.0
                for attempt, _ in enumerate(statuses[:-1], start=1):
                    stats = await worker.process_due_once(now=now)
                    self.assertEqual(stats["retried"], 1)
                    self.assertEqual(stats["delivered"], 0)
                    files = self.store.pending_files()
                    self.assertEqual(len(files), 1)
                    record = self.store.load_record(files[0])
                    self.assertEqual(record["attempts"], attempt)
                    expected_delay = core.retry_delay(attempt, base=1.0, cap=60.0)
                    self.assertAlmostEqual(record["nextAttemptAt"], now + expected_delay)
                    self.assertEqual(len(server.requests), attempt)

                    # Before the due time the worker must not POST again.
                    early = await worker.process_due_once(now=now + expected_delay - 0.01)
                    self.assertEqual(early["deferred"], 1)
                    self.assertEqual(early["retried"], 0)
                    self.assertEqual(len(server.requests), attempt)
                    now += expected_delay

                final = await worker.process_due_once(now=now)
                self.assertEqual(final["delivered"], 1)
                self.assertEqual(final["retried"], 0)
                return len(server.requests)

            request_count = asyncio.run(scenario())
            self.assertEqual(request_count, len(statuses))

        self.assertEqual(self.store.pending_files(), [])

    def test_timeout_is_retryable_and_retains(self) -> None:
        self.store.enqueue(build_payload(message_id="timeout-me"))
        with http_server([(200, 0.6)]) as server:
            endpoint = endpoint_of(server)

            async def scenario():
                worker = core.DeliveryWorker(
                    self.store,
                    endpoint=endpoint,
                    token=self.token,
                    timeout=0.12,
                    backoff_base=1.0,
                )
                return await worker.process_due_once(now=50.0)

            stats = asyncio.run(scenario())
            self.assertEqual(stats["retried"], 1)
            self.assertEqual(len(server.requests), 1)
        files = self.store.pending_files()
        self.assertEqual(len(files), 1)
        record = self.store.load_record(files[0])
        self.assertEqual(record["attempts"], 1)
        self.assertEqual(record["nextAttemptAt"], 51.0)

    def test_connection_failure_is_retryable_and_retains(self) -> None:
        self.store.enqueue(build_payload(message_id="refused-me"))
        port = unused_tcp_port()

        async def scenario():
            worker = core.DeliveryWorker(
                self.store,
                endpoint=f"http://127.0.0.1:{port}",
                token=self.token,
                timeout=1.0,
                backoff_base=1.0,
            )
            return await worker.process_due_once(now=20.0)

        stats = asyncio.run(scenario())
        self.assertEqual(stats["retried"], 1)
        files = self.store.pending_files()
        self.assertEqual(len(files), 1)
        record = self.store.load_record(files[0])
        self.assertEqual(record["attempts"], 1)
        self.assertEqual(record["nextAttemptAt"], 21.0)

    def test_permanent_4xx_are_dropped_without_retry(self) -> None:
        for i in range(5):
            self.store.enqueue(build_payload(message_id=f"drop-{i}"))
        with http_server([400, 401, 403, 404, 413]) as server:
            endpoint = endpoint_of(server)

            async def scenario():
                worker = core.DeliveryWorker(
                    self.store, endpoint=endpoint, token=self.token, timeout=2.0
                )
                return await worker.process_due_once(now=10.0)

            stats = asyncio.run(scenario())
            self.assertEqual(stats["dropped"], 5)
            self.assertEqual(stats["retried"], 0)
            self.assertEqual(stats["delivered"], 0)
            self.assertEqual(len(server.requests), 5)
            self.assertEqual(self.store.pending_files(), [])

            async def again():
                worker = core.DeliveryWorker(
                    self.store, endpoint=endpoint, token=self.token, timeout=2.0
                )
                return await worker.process_due_once(now=11.0)

            second = asyncio.run(again())
            self.assertEqual(second["dropped"], 0)
            self.assertEqual(len(server.requests), 5)

    def test_redirect_is_permanent_and_not_followed(self) -> None:
        self.store.enqueue(build_payload(message_id="redirect-me"))
        with http_server() as target, http_server([302]) as redirector:
            redirector.extra_headers["Location"] = endpoint_of(target) + "/steal"
            endpoint = endpoint_of(redirector)

            async def scenario():
                worker = core.DeliveryWorker(
                    self.store, endpoint=endpoint, token=self.token, timeout=2.0
                )
                return await worker.process_due_once(now=10.0)

            stats = asyncio.run(scenario())
            self.assertEqual(stats["dropped"], 1)
            self.assertEqual(len(redirector.requests), 1)
            self.assertEqual(target.requests, [])
            self.assertEqual(self.store.pending_files(), [])

    def test_run_forever_processes_wakeups_and_stops_cleanly(self) -> None:
        self.store.enqueue(build_payload(message_id="loop-1"))
        with http_server([200, 200]) as server:
            endpoint = endpoint_of(server)

            def request_count() -> int:
                with server.lock:
                    return len(server.requests)

            async def scenario():
                worker = core.DeliveryWorker(
                    self.store,
                    endpoint=endpoint,
                    token=self.token,
                    timeout=2.0,
                    poll_interval=5.0,
                )
                task = asyncio.create_task(worker.run_forever())
                try:
                    deadline = asyncio.get_running_loop().time() + 3.0
                    while self.store.pending_files() and asyncio.get_running_loop().time() < deadline:
                        await asyncio.sleep(0.02)
                    self.assertEqual(self.store.pending_files(), [])
                    self.assertEqual(request_count(), 1)

                    # A new spool file wakes the sleeping worker immediately.
                    self.store.enqueue(build_payload(message_id="loop-2"))
                    worker.wake()
                    while request_count() < 2 and asyncio.get_running_loop().time() < deadline:
                        await asyncio.sleep(0.02)
                    self.assertEqual(request_count(), 2)
                    self.assertEqual(self.store.pending_files(), [])
                finally:
                    worker.request_stop()
                    await asyncio.wait_for(task, timeout=2.0)

            asyncio.run(scenario())
        for request in server.requests:
            self.assertEqual(request["headers"]["authorization"], f"Bearer {self.token}")

    def test_worker_survives_sender_error_and_corrupt_spool(self) -> None:
        payload = build_payload(message_id="survive-me")
        self.store.enqueue(payload)
        broken = self.store.directory / "broken.json"
        broken.write_text("{this is not json", encoding="utf-8")
        ignored_temp = self.store.directory / ".tmp-not-a-record.json"
        ignored_temp.write_text("not json", encoding="utf-8")
        calls = []

        def flaky_sender(sent_payload):
            calls.append(sent_payload)
            if len(calls) == 1:
                raise RuntimeError("boom CHAT-BODY-PRIVATE-123")
            return ("success", 200)

        async def scenario():
            worker = core.DeliveryWorker(
                self.store,
                endpoint="http://127.0.0.1:1",
                token=self.token,
                sender=flaky_sender,
                backoff_base=1.0,
                logger=core.LOGGER,
            )
            first = await worker.process_due_once(now=10.0)
            second = await worker.process_due_once(now=20.0)
            return first, second

        with self.assertLogs("chat_todo_ingress", level="DEBUG") as captured:
            first, second = asyncio.run(scenario())
        self.assertEqual(first["invalid"], 1)
        self.assertEqual(first["retried"], 1)
        self.assertEqual(second["delivered"], 1)
        self.assertEqual(len(calls), 2)
        self.assertEqual(self.store.pending_files(), [])
        quarantine = self.store.directory / "quarantine"
        self.assertTrue(any(p.name.startswith("broken.json") for p in quarantine.iterdir()))
        logs = "\n".join(captured.output)
        self.assertNotIn("CHAT-BODY-PRIVATE-123", logs)
        self.assertNotIn("boom", logs)
        self.assertNotIn(self.token, logs)
        self.assertTrue(ignored_temp.exists())

    def test_logs_and_spool_never_contain_token_or_chat_text(self) -> None:
        token = "LOG-SECRET-TOKEN-abcdef0123456789"
        secret_text = "CHAT-BODY-PRIVATE-LOG-TEST"
        secret_sender = "SENDER-PRIVATE-LOG-TEST"
        secret_group = "GROUP-PRIVATE-LOG-TEST"
        response_secret = "RESPONSE-BODY-PRIVATE-LOG-TEST"

        first = build_payload(
            message_id="log-1",
            text=secret_text,
            sender_name=secret_sender,
            conversation_id="GROUP_OPENID_LOG",
        )
        second = build_payload(
            message_id="log-2",
            text=secret_text + " 2",
            sender_name=secret_sender,
            conversation_id="GROUP_OPENID_LOG",
        )
        self.store.enqueue(first)
        self.store.enqueue(second)

        out = io.StringIO()
        err = io.StringIO()
        with http_server([503, 200], response_body=json.dumps({"ok": False, "detail": response_secret}).encode()) as server:
            endpoint = endpoint_of(server)
            with self.assertLogs("chat_todo_ingress", level="DEBUG") as captured, contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):

                async def scenario():
                    worker = core.DeliveryWorker(
                        self.store,
                        endpoint=endpoint,
                        token=token,
                        timeout=2.0,
                        backoff_base=1.0,
                        logger=core.LOGGER,
                    )
                    await worker.process_due_once(now=100.0)
                    # While one record is pending after the 503, its file must not contain the token.
                    for path in self.store.pending_files():
                        self.assertNotIn(token, path.read_text(encoding="utf-8"))
                    await worker.process_due_once(now=102.0)
                    # One more event gets a permanent 4xx whose response body is sensitive-looking.
                    with server.lock:
                        server.plan.append(400)
                    self.store.enqueue(build_payload(message_id="log-3", text=secret_text))
                    await worker.process_due_once(now=200.0)

                asyncio.run(scenario())

        combined_logs = "\n".join(captured.output) + out.getvalue() + err.getvalue()
        for forbidden in (token, secret_text, secret_sender, secret_group, response_secret, "Bearer "):
            self.assertNotIn(forbidden, combined_logs)
        self.assertEqual(self.store.pending_files(), [])
        self.assertIn("dropped", " ".join(captured.output).lower())
        self.assertIn("temporarily failed", " ".join(captured.output).lower())

    def test_delivery_helpers_and_worker_validation(self) -> None:
        self.assertEqual(core.classify_http_status(200), "success")
        self.assertEqual(core.classify_http_status(204), "success")
        self.assertEqual(core.classify_http_status(299), "success")
        for status in (408, 429, 500, 502, 503, 599):
            self.assertEqual(core.classify_http_status(status), "retry", status)
        for status in (301, 302, 303, 307, 308, 400, 401, 403, 404, 409, 413, 422):
            self.assertEqual(core.classify_http_status(status), "permanent", status)

        self.assertEqual(
            [core.retry_delay(i) for i in range(1, 10)],
            [1.0, 2.0, 4.0, 8.0, 16.0, 32.0, 60.0, 60.0, 60.0],
        )
        self.assertEqual(core.retry_delay(3, base=0.5, cap=2.0), 2.0)
        self.assertEqual(core.retry_delay(0, base=0.5), 0.5)

        with self.assertRaises(ValueError):
            core.DeliveryWorker(self.store, endpoint="http://127.0.0.1:1", token="")
        with self.assertRaises(ValueError):
            core.DeliveryWorker(self.store, endpoint="ftp://x", token="t")
        with self.assertRaises(ValueError):
            core.DeliveryWorker(self.store, endpoint="http://127.0.0.1:1", token="bad\ntoken")
        # A token is not exposed by repr().
        worker = core.DeliveryWorker(self.store, endpoint="http://127.0.0.1:1", token="repr-secret")
        self.assertNotIn("repr-secret", repr(worker))


# ---------------------------------------------------------------------------
# Optional AstrBot 4.30.5 compatibility tests
# ---------------------------------------------------------------------------


class AstrBotCompatibilityTests(unittest.TestCase):
    """Real AstrBot API import / event / plugin-handler checks.

    Skipped with a clear reason when the read-only AstrBot checkout is absent or
    cannot be imported under the current Python.  These tests still use only a
    synthetic event and a temp spool; they never create a network client.
    """

    @classmethod
    def setUpClass(cls) -> None:
        if not ASTRBOT_APP.is_dir():
            raise unittest.SkipTest(f"AstrBot app path not available: {ASTRBOT_APP}")
        if str(ASTRBOT_APP) not in sys.path:
            sys.path.insert(0, str(ASTRBOT_APP))
        try:
            from astrbot.api.message_components import At as RealAt
            from astrbot.api.message_components import AtAll as RealAtAll
            from astrbot.api.message_components import Plain as RealPlain
            from astrbot.api.star import Star as RealStar
            from astrbot.core.platform.astrbot_message import (
                AstrBotMessage as RealAstrBotMessage,
            )
            from astrbot.core.platform.astrbot_message import Group as RealGroup
            from astrbot.core.platform.astrbot_message import (
                MessageMember as RealMessageMember,
            )
            from astrbot.core.platform.message_type import MessageType as RealMessageType
            from astrbot.core.platform.platform_metadata import (
                PlatformMetadata as RealPlatformMetadata,
            )
            from astrbot.core.platform.sources.qqofficial.qqofficial_message_event import (
                QQOfficialMessageEvent as RealQQOfficialMessageEvent,
            )
            from astrbot.core.star.star_handler import (
                EventType as RealEventType,
            )
            from astrbot.core.star.star_handler import (
                star_handlers_registry as real_registry,
            )
        except Exception as error:  # pragma: no cover - environment dependent
            raise unittest.SkipTest(
                f"AstrBot import unavailable under this Python: {type(error).__name__}: {error}"
            ) from None

        cls.RealAt = RealAt
        cls.RealAtAll = RealAtAll
        cls.RealPlain = RealPlain
        cls.RealStar = RealStar
        cls.RealAstrBotMessage = RealAstrBotMessage
        cls.RealGroup = RealGroup
        cls.RealMessageMember = RealMessageMember
        cls.RealMessageType = RealMessageType
        cls.RealPlatformMetadata = RealPlatformMetadata
        cls.RealQQOfficialMessageEvent = RealQQOfficialMessageEvent
        cls.RealEventType = RealEventType
        cls.real_registry = real_registry

    def _real_event(
        self,
        *,
        group_id: str = "OID-REAL-1",
        group_name: str | None = "AstrBot 真实群名",
        message_id: str = "mid-real-1",
        sender_id: str = "user-real-openid",
        sender_name: str = "Real Alice",
        text: str = " hello from real event",
        timestamp: int = 1700000000,
        self_id: str = "bot-real-openid",
        with_at: bool = True,
    ):
        message = self.RealAstrBotMessage()
        message.type = self.RealMessageType.GROUP_MESSAGE
        message.self_id = self_id
        message.session_id = group_id
        message.message_id = message_id
        message.group = self.RealGroup(group_id=group_id, group_name=group_name)
        message.sender = self.RealMessageMember(user_id=sender_id, nickname=sender_name)
        message.message_str = text
        message.timestamp = timestamp
        message.raw_message = SimpleNamespace(group_openid=group_id)
        components = []
        if with_at:
            components.append(self.RealAt(qq=self_id, name="bot"))
        components.append(self.RealPlain(text))
        message.message = components
        meta = self.RealPlatformMetadata(
            name="qq_official", description="", id="qq-platform-instance-real"
        )
        # A dummy bot object is fine: the event constructor only checks botpy
        # types and never calls the client for these operations.
        return self.RealQQOfficialMessageEvent(text, message, meta, group_id, object())

    def test_real_at_components_detect_mentions(self) -> None:
        self.assertTrue(core.is_bot_mentioned([self.RealAt(qq="bot")], "bot"))
        self.assertTrue(core.is_bot_mentioned([self.RealPlain("x"), self.RealAt(qq=123)], "123"))
        self.assertFalse(core.is_bot_mentioned([self.RealAt(qq="other")], "bot"))
        self.assertFalse(core.is_bot_mentioned([self.RealAtAll()], "bot"))
        self.assertFalse(core.is_bot_mentioned([self.RealAt(qq="all")], "bot"))
        self.assertFalse(core.is_bot_mentioned([self.RealPlain("no at")], "bot"))

    def test_real_event_converts_with_astrbot_objects(self) -> None:
        policy = core.Policy(
            account_id="qq_official_real_app",
            enabled_conversation_ids=frozenset({"OID-REAL-1"}),
        )
        event = self._real_event()
        payload = core.event_to_payload(event, policy)
        assert payload is not None
        message = payload["message"]
        self.assertEqual(message["platform"], "qq_official")
        self.assertEqual(message["accountId"], "qq_official_real_app")
        self.assertEqual(message["conversationId"], "OID-REAL-1")
        self.assertEqual(message["messageId"], "mid-real-1")
        self.assertEqual(message["senderId"], "user-real-openid")
        self.assertEqual(message["senderName"], "Real Alice")
        self.assertEqual(message["sentAt"], "2023-11-14T22:13:20.000Z")
        self.assertEqual(message["displayName"], "AstrBot 真实群名")
        self.assertEqual(message["text"], " hello from real event")
        self.assertTrue(message["isMention"])

        no_mention = self._real_event(self_id="qq_official", with_at=False)
        no_mention_payload = core.event_to_payload(no_mention, policy)
        assert no_mention_payload is not None
        self.assertFalse(no_mention_payload["message"]["isMention"])
        self.assertNotIn("self_id", no_mention_payload["message"])

        # AstrBot labels guild channels GROUP_MESSAGE; these must not be ingested.
        channel_message = self.RealAstrBotMessage()
        channel_message.type = self.RealMessageType.GROUP_MESSAGE
        channel_message.self_id = "bot-real-openid"
        channel_message.session_id = "CHANNEL-REAL"
        channel_message.message_id = "channel-mid"
        channel_message.group = self.RealGroup(group_id="CHANNEL-REAL", group_name="频道")
        channel_message.sender = self.RealMessageMember("user-real-openid", "Alice")
        channel_message.message = [self.RealPlain("channel text")]
        channel_message.message_str = "channel text"
        channel_message.timestamp = 1700000000
        channel_message.raw_message = SimpleNamespace(channel_id="CHANNEL-REAL", guild_id="GUILD-REAL")
        meta = self.RealPlatformMetadata(name="qq_official", description="", id="qq-platform-instance-real")
        channel_event = self.RealQQOfficialMessageEvent("channel text", channel_message, meta, "CHANNEL-REAL", object())
        self.assertIsNone(core.event_to_payload(channel_event, policy))
        self.assertIsNone(core.event_to_payload(channel_event, core.Policy(enabled_conversation_ids=frozenset({"CHANNEL-REAL"}))))

    def test_plugin_starts_worker_and_recovers_pending_spool_on_startup(self) -> None:
        module = self._load_plugin_module()
        with tempfile.TemporaryDirectory() as tmp, http_server([200]) as server:
            policy_path = Path(tmp) / "policy.json"
            spool_dir = Path(tmp) / "spool"
            enabled_policy(policy_path, "OID-REAL-1", "qq_official_real_app")
            # Simulate a spool left behind by a previous plugin/process instance.
            store = core.SpoolStore(spool_dir)
            pending = build_payload(
                message_id="recovered-mid",
                conversation_id="OID-REAL-1",
                account_id="qq_official_real_app",
                text="recovered after restart",
            )
            store.enqueue(pending)
            env = {
                "CHAT_TODO_INGRESS_URL": endpoint_of(server),
                "CHAT_TODO_INGRESS_TOKEN": "compat-test-token",
                "CHAT_TODO_POLICY_FILE": str(policy_path),
                "CHAT_TODO_SPOOL_DIR": str(spool_dir),
            }

            async def scenario():
                with mock.patch.dict(os.environ, env, clear=False):
                    plugin = module.Main(None)
                    try:
                        deadline = asyncio.get_running_loop().time() + 3.0
                        while (
                            store.pending_files() or not server.requests
                        ) and asyncio.get_running_loop().time() < deadline:
                            await asyncio.sleep(0.02)
                        return len(server.requests), len(store.pending_files())
                    finally:
                        await plugin.terminate()

            requests, remaining = asyncio.run(scenario())
            self.assertEqual(requests, 1)
            self.assertEqual(remaining, 0)
            self.assertEqual(
                server.requests[0]["headers"]["authorization"],
                "Bearer compat-test-token",
            )
            body = json.loads(server.requests[0]["body"].decode("utf-8"))
            self.assertEqual(body, pending)

    @classmethod
    def _load_plugin_module(cls):
        cached = getattr(cls, "plugin_module", None)
        if cached is not None:
            return cached
        module_name = "chat_todo_ingress_main_compat_test"
        main_path = PLUGIN_DIR / "main.py"
        spec = importlib.util.spec_from_file_location(module_name, main_path)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        sys.modules[module_name] = module
        spec.loader.exec_module(module)
        cls.plugin_module = module
        return module

    def test_plugin_main_import_registers_only_one_read_only_handler(self) -> None:
        module = self._load_plugin_module()
        module_name = module.__name__

        self.assertTrue(issubclass(module.Main, self.RealStar))
        handlers = self.real_registry.get_handlers_by_module_name(module_name)
        self.assertEqual(len(handlers), 1)
        handler = handlers[0]
        self.assertEqual(handler.event_type, self.RealEventType.AdapterMessageEvent)
        self.assertEqual(handler.extras_configs.get("priority"), sys.maxsize)
        filter_types = {type(f).__name__ for f in handler.event_filters}
        self.assertEqual(filter_types, {"EventMessageTypeFilter", "PlatformAdapterTypeFilter"})
        # No LLM tool/hook/command handler is registered by this plugin module.
        for registered in self.real_registry:
            if registered.handler_module_path == module_name:
                self.assertEqual(registered.handler_name, "handle_qq_official_group_message")

    def test_plugin_handler_spools_and_stops_event_with_real_event(self) -> None:
        module = self._load_plugin_module()

        with tempfile.TemporaryDirectory() as tmp:
            policy_path = Path(tmp) / "policy.json"
            spool_dir = Path(tmp) / "spool"
            enabled_policy(policy_path, "OID-REAL-1", "qq_official_real_app")
            env = {
                "CHAT_TODO_INGRESS_URL": "",
                "CHAT_TODO_INGRESS_TOKEN": "",
                "CHAT_TODO_POLICY_FILE": str(policy_path),
                "CHAT_TODO_SPOOL_DIR": str(spool_dir),
            }
            with mock.patch.dict(os.environ, env, clear=False):
                plugin = module.Main(None)
                event = self._real_event()
                asyncio.run(plugin.handle_qq_official_group_message(event))
                self.assertTrue(event.is_stopped())

                store = core.SpoolStore(spool_dir)
                files = store.pending_files()
                self.assertEqual(len(files), 1)
                record = store.load_record(files[0])
                self.assertEqual(record["payload"]["kind"], "message")
                self.assertEqual(record["payload"]["message"]["conversationId"], "OID-REAL-1")
                self.assertEqual(record["payload"]["message"]["text"], " hello from real event")
                self.assertTrue(record["payload"]["message"]["isMention"])

                # Disable the group: next event carries only conversation_seen and never reads text.
                policy_path.write_text(
                    json.dumps({"accountId": "qq_official_real_app", "enabledConversationIds": ["OTHER"]}),
                    encoding="utf-8",
                )
                disabled_event = self._real_event(
                    message_id="mid-real-2",
                    text="PRIVATE-TEXT-DISABLED-REAL",
                    sender_name="PRIVATE-SENDER-REAL",
                )
                asyncio.run(plugin.handle_qq_official_group_message(disabled_event))
                self.assertTrue(disabled_event.is_stopped())

                files = store.pending_files()
                self.assertEqual(len(files), 2)
                payloads = {store.load_record(p)["payload"]["kind"]: store.load_record(p)["payload"] for p in files}
                self.assertIn("conversation_seen", payloads)
                seen = payloads["conversation_seen"]
                self.assertEqual(
                    set(seen["conversation"]),
                    {"platform", "accountId", "conversationId", "displayName"},
                )
                wire_seen = json.dumps(seen, ensure_ascii=False)
                self.assertNotIn("PRIVATE-TEXT-DISABLED-REAL", wire_seen)
                self.assertNotIn("PRIVATE-SENDER-REAL", wire_seen)
                self.assertNotIn("mid-real-2", wire_seen)
                asyncio.run(plugin.terminate())


if __name__ == "__main__":
    unittest.main()
