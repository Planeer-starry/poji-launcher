"""Tests for the WeCom (企业微信) archive pull bridge.

Covers pure text/mixed extraction, filters, sender/time normalisation, maxSeq,
failure-not-advancing, RSA PKCS1v15 decryption, config safety, CLI envelopes and
a real WeWorkFinanceSdk.dll export smoke test.  No test starts a real WeCom
network request or uses real credentials: the end-to-end pipeline tests use a
fake SDK object and a temporary RSA key.
"""

from __future__ import annotations

import base64
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SDK_DIR = ROOT / "resources" / "wecom-sdk"
if str(SDK_DIR) not in sys.path:
    sys.path.insert(0, str(SDK_DIR))

import wecom_pull as wp  # noqa: E402

if wp.HAS_CRYPTOGRAPHY:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import padding, rsa
else:  # pragma: no cover - environment dependent
    serialization = None
    padding = None
    rsa = None


# ---------------------------------------------------------------------------
# Synthetic archive payload helpers
# ---------------------------------------------------------------------------


def make_chat_item(seq, msgid, encrypt_random_key="unused", encrypt_chat_msg=None, ver=1):
    return {
        "seq": seq,
        "msgid": msgid,
        "publickey_ver": ver,
        "encrypt_random_key": encrypt_random_key,
        "encrypt_chat_msg": encrypt_chat_msg if encrypt_chat_msg is not None else f"ENC:{msgid}",
    }


def make_plain(
    *,
    msgid="m-1",
    action="send",
    sender="alice",
    roomid="wr-room-1",
    msgtime=1700000000123,
    msgtype="text",
    content="hello",
    **extra,
):
    plain = {
        "msgid": msgid,
        "action": action,
        "from": sender,
        "tolist": ["alice"],
        "roomid": roomid,
        "msgtime": msgtime,
        "msgtype": msgtype,
    }
    if msgtype == "text":
        plain["text"] = {"content": content}
    elif msgtype == "mixed":
        plain["mixed"] = {"item": content}
    plain.update(extra)
    return plain


def rsa_encrypt_key(public_key, key_material: bytes) -> str:
    encrypted = public_key.encrypt(key_material, padding.PKCS1v15())
    return base64.b64encode(encrypted).decode("ascii")


class FakeSdk:
    """Stands in for FinanceSdk; never touches the DLL or a real tenant."""

    def __init__(self, raw, plaintexts, *, fail_on_encrypt_msg=None, fail_with=None):
        self.raw = raw
        self.plaintexts = plaintexts
        self.fail_on_encrypt_msg = fail_on_encrypt_msg
        self.fail_with = fail_with
        self.init_args = None
        self.chat_args = None
        self.seen_keys = []
        self.seen_encrypt_msgs = []
        self.closed = False

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        self.closed = True
        return False

    def init(self, corpid, secret, cert_path=""):
        self.init_args = (corpid, secret, cert_path)

    def get_chat_data(self, seq, limit, *, proxy="", passwd="", timeout=10):
        self.chat_args = (seq, limit, proxy, passwd, timeout)
        if isinstance(self.raw, (bytes, bytearray)):
            return bytes(self.raw)
        if isinstance(self.raw, str):
            return self.raw
        return json.dumps(self.raw, ensure_ascii=False).encode("utf-8")

    def decrypt_data(self, key, encrypt_msg):
        self.seen_keys.append(bytes(key))
        self.seen_encrypt_msgs.append(encrypt_msg)
        message = encrypt_msg.decode("utf-8") if isinstance(encrypt_msg, (bytes, bytearray)) else encrypt_msg
        if self.fail_with is not None:
            raise self.fail_with
        if self.fail_on_encrypt_msg is not None and message == self.fail_on_encrypt_msg:
            raise wp.WeComBridgeError("DecryptData 失败（返回码 10006：解密失败）")
        plaintext = self.plaintexts[message]
        if isinstance(plaintext, (bytes, bytearray)):
            return bytes(plaintext)
        if isinstance(plaintext, str):
            return plaintext.encode("utf-8")
        return json.dumps(plaintext, ensure_ascii=False).encode("utf-8")


def run_cli(argv):
    out = io.StringIO()
    err = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = wp.main(argv)
    return code, out.getvalue(), err.getvalue()


# ---------------------------------------------------------------------------
# Pure functions
# ---------------------------------------------------------------------------


class PureParsingTests(unittest.TestCase):
    def test_text_extraction_and_mixed_order(self) -> None:
        item = make_chat_item(10, "m-1", "key", "ENC:m-1")
        plain = make_plain(msgid="m-1", msgtime=1700000000123, content="hello")
        record = wp.parse_message_record(item, plain)
        self.assertEqual(
            record,
            {
                "archiveSeq": "10",
                "messageId": "m-1",
                "conversationId": "wr-room-1",
                "senderId": "alice",
                "senderName": "alice",
                "sentAt": "2023-11-14T22:13:20.123Z",
                "text": "hello",
            },
        )

        mixed = make_plain(
            msgtype="mixed",
            content=[
                {"type": "text", "content": "A"},
                {"type": "image", "content": "image-bytes"},
                {"type": "text", "content": ""},
                {"type": "text", "content": " B"},
                {"type": "text", "content": "   "},
                {"type": "file", "content": "file"},
                {"type": "text", "content": "C"},
            ],
        )
        self.assertEqual(wp.extract_text_from_message(mixed), "A BC")
        mixed_record = wp.parse_message_record(make_chat_item(11, "m-2", "key", "ENC:m-2"), mixed)
        assert mixed_record is not None
        self.assertEqual(mixed_record["text"], "A BC")
        self.assertEqual(mixed_record["archiveSeq"], "11")

        image_only = make_plain(
            msgtype="mixed",
            content=[{"type": "image", "content": "x"}, {"type": "text", "content": " "}],
        )
        self.assertIsNone(wp.extract_text_from_message(image_only))
        self.assertIsNone(wp.parse_message_record(make_chat_item(12, "m-3", "key", "ENC:m-3"), image_only))

        # A direct string in text is tolerated; missing/blank content is ignored.
        self.assertEqual(wp.extract_text_from_message({"msgtype": "text", "text": "direct"}), "direct")
        self.assertIsNone(wp.extract_text_from_message({"msgtype": "text", "text": {"content": "   "}}))
        self.assertIsNone(wp.extract_text_from_message({"msgtype": "image", "image": {"content": "x"}}))
        self.assertIsNone(wp.extract_text_from_message({"msgtype": "mixed", "mixed": {"item": "not-a-list"}}))

    def test_group_action_and_non_text_filters(self) -> None:
        item = make_chat_item(10, "m-1", "key", "ENC:m-1")
        self.assertIsNone(wp.parse_message_record(item, make_plain(roomid=None)))
        self.assertIsNone(wp.parse_message_record(item, make_plain(roomid="")))
        self.assertIsNone(wp.parse_message_record(item, make_plain(roomid="   ")))
        self.assertIsNone(wp.parse_message_record(item, make_plain(action="recall")))
        self.assertIsNone(wp.parse_message_record(item, make_plain(action="delete")))
        self.assertIsNone(wp.parse_message_record(item, make_plain(action=None)))
        self.assertIsNone(wp.parse_message_record(item, make_plain(msgtype="image", content="x")))
        self.assertIsNone(wp.parse_message_record(item, make_plain(msgtype="voice", content="x")))
        self.assertIsNone(wp.parse_message_record(item, make_plain(msgtype="file", content="x")))
        self.assertEqual(wp.extract_text_from_message({"msgtype": "image", "image": {"sdkfileid": "x"}}), None)

        # Numeric identifiers are still emitted as strings (ID contract).
        numeric = make_plain(roomid=12345, sender=67890, msgid=111)
        record = wp.parse_message_record(
            make_chat_item("10", "env-id", "key", "ENC:x"),
            numeric,
        )
        assert record is not None
        self.assertEqual(record["conversationId"], "12345")
        self.assertEqual(record["senderId"], "67890")
        self.assertEqual(record["senderName"], "67890")
        self.assertEqual(record["messageId"], "111")

        # Plain-text msgid may fall back to the chatdata envelope msgid.
        fallback = make_plain(msgid=None)
        fallback.pop("msgid", None)
        record = wp.parse_message_record(make_chat_item(10, "envelope-id", "key", "ENC:x"), fallback)
        assert record is not None
        self.assertEqual(record["messageId"], "envelope-id")

    def test_sender_time_and_required_field_normalisation(self) -> None:
        self.assertEqual(wp.normalize_sent_at(1700000000123), "2023-11-14T22:13:20.123Z")
        self.assertEqual(wp.normalize_sent_at(1700000000000), "2023-11-14T22:13:20.000Z")
        self.assertEqual(wp.normalize_sent_at(1700000000), "2023-11-14T22:13:20.000Z")
        self.assertEqual(wp.normalize_sent_at("1700000000456"), "2023-11-14T22:13:20.456Z")
        self.assertEqual(wp.normalize_sent_at(0), "1970-01-01T00:00:00.000Z")

        item = make_chat_item(10, "m-1", "key", "ENC:m-1")
        record = wp.parse_message_record(item, make_plain(sender="王小明", msgtime=1700000000123))
        assert record is not None
        self.assertEqual(record["senderId"], "王小明")
        self.assertEqual(record["senderName"], "王小明")

        # For an *included* record these are parse failures, not silent skips.
        for field in ("msgid", "from", "msgtime"):
            with self.subTest(missing=field):
                broken = make_plain()
                broken.pop(field)
                chat_item = item
                if field == "msgid":
                    # The envelope msgid is a documented fallback, so remove both.
                    chat_item = make_chat_item(10, "", "key", "ENC:m-1")
                with self.assertRaises(wp.WeComBridgeError):
                    wp.parse_message_record(chat_item, broken)
        for bad_time in ("abc", -1, None, True):
            with self.subTest(bad_time=bad_time):
                with self.assertRaises(wp.WeComBridgeError):
                    wp.parse_message_record(item, make_plain(msgtime=bad_time))
        with self.assertRaises(wp.WeComBridgeError):
            wp.parse_message_record(item, make_plain(sender=""))

    def test_compute_max_seq_and_u64(self) -> None:
        self.assertEqual(wp.compute_max_seq([], 7), 7)
        self.assertEqual(
            wp.compute_max_seq([{"seq": 5}, {"seq": 12}, {"seq": "10"}], 3),
            12,
        )
        self.assertEqual(
            wp.compute_max_seq([{"seq": 2}, {"seq": 3}], 9),
            3,
        )
        self.assertEqual(wp.parse_u64("0012"), 12)
        self.assertEqual(wp.parse_u64(0), 0)
        self.assertEqual(wp.parse_u64(wp.U64_MAX), wp.U64_MAX)
        for bad in ("", "abc", "-1", "1.5", " 1e3", 2**64, -(2**63), True, None, 1.2):
            with self.subTest(bad=bad):
                with self.assertRaises(wp.WeComBridgeError):
                    wp.parse_u64(bad)
        with self.assertRaises(wp.WeComBridgeError):
            wp.compute_max_seq([{"seq": 1}, {"seq": "not-a-number"}], 0)
        with self.assertRaises(wp.WeComBridgeError):
            wp.compute_max_seq([{"seq": 1}, {}], 0)
        for bad_limit in (0, 1001, -1, True, "100"):
            with self.subTest(limit=bad_limit):
                with self.assertRaises(wp.WeComBridgeError):
                    wp.validate_limit(bad_limit)
        self.assertEqual(wp.validate_limit(1000), 1000)

    def test_parse_chat_data_response_errcode_and_shape(self) -> None:
        ok = wp.parse_chat_data_response(b'{"errcode":0,"errmsg":"ok","chatdata":[{"seq":1}]}')
        self.assertEqual(ok, [{"seq": 1}])
        self.assertEqual(wp.parse_chat_data_response('{"errcode":0,"chatdata":[]}'), [])
        self.assertEqual(wp.parse_chat_data_response('{"errcode":0,"errmsg":"ok"}'), [])
        self.assertEqual(wp.parse_chat_data_response('{"chatdata":[{"seq":2}]}'), [{"seq": 2}])

        with self.assertRaises(wp.WeComBridgeError) as caught:
            wp.parse_chat_data_response(
                '{"errcode":10010,"errmsg":"data\\nexpired\\u0000","chatdata":[]}'
            )
        error = str(caught.exception)
        self.assertIn("10010", error)
        self.assertIn("data expired", error)
        self.assertNotIn("\n", error)
        self.assertNotIn("\x00", error)

        for raw in (
            "not json",
            "[]",
            '{"chatdata":"not-a-list"}',
            '{"errcode":0,"chatdata":[1]}',
            '{"errcode":"abc","chatdata":[]}',
            "{}",
        ):
            with self.subTest(raw=raw):
                with self.assertRaises(wp.WeComBridgeError):
                    wp.parse_chat_data_response(raw)


# ---------------------------------------------------------------------------
# Config and RSA
# ---------------------------------------------------------------------------


@unittest.skipUnless(wp.HAS_CRYPTOGRAPHY, "cryptography is not installed in this Python")
class ConfigAndRsaTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.key1 = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        cls.pem1 = cls.key1.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )

    def _write_config(self, directory: Path, **overrides):
        key_path = directory / "private_key.pem"
        key_path.write_bytes(self.pem1)
        data = {
            "corpid": "ww-test-corp",
            "secret": "SECRET-VALUE-DO-NOT-LEAK",
            "private_key_path": "private_key.pem",
        }
        data.update(overrides)
        path = directory / "admin.json"
        path.write_text(json.dumps(data), encoding="utf-8")
        return path, data

    def test_config_contract_relative_paths_secrets_and_repr(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            (directory / "keys").mkdir()
            (directory / "keys" / "v2.pem").write_bytes(self.pem1)
            path, data = self._write_config(
                directory,
                private_keys={"2": "keys/v2.pem"},
                proxy="http://127.0.0.1:8080",
                passwd="proxy-user:proxy-pass-DO-NOT-LEAK",
                timeout=7,
            )
            config = wp.load_admin_config(path)
            self.assertEqual(config.corpid, "ww-test-corp")
            self.assertEqual(config.secret, data["secret"])
            self.assertEqual(config.private_key_path, (directory / "private_key.pem").resolve())
            self.assertEqual(config.private_keys["2"], (directory / "keys" / "v2.pem").resolve())
            self.assertEqual(config.proxy, "http://127.0.0.1:8080")
            self.assertEqual(config.passwd, "proxy-user:proxy-pass-DO-NOT-LEAK")
            self.assertEqual(config.timeout, 7)
            rendered = repr(config)
            self.assertNotIn("SECRET-VALUE-DO-NOT-LEAK", rendered)
            self.assertNotIn("proxy-pass-DO-NOT-LEAK", rendered)
            self.assertIn("AdminConfig", rendered)

            # Missing required fields name the field, never the secret value.
            for field_name in ("corpid", "secret", "private_key_path"):
                broken = dict(data)
                broken.pop(field_name)
                if field_name != "secret":
                    broken["secret"] = "SECRET-VALUE-DO-NOT-LEAK"
                bad_path = directory / f"missing-{field_name}.json"
                bad_path.write_text(json.dumps(broken), encoding="utf-8")
                with self.subTest(missing=field_name):
                    with self.assertRaises(wp.WeComBridgeError) as caught:
                        wp.load_admin_config(bad_path)
                    self.assertIn(field_name, str(caught.exception))
                    self.assertNotIn("SECRET-VALUE-DO-NOT-LEAK", str(caught.exception))

    def test_config_invalid_shapes_are_rejected_safely(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            base_path, base_data = self._write_config(directory)

            cases = [
                ("missing-file", None),
                ("invalid-json", "{not json"),
                ("array-root", "[]"),
                ("private-keys-list", dict(base_data, private_keys=["x"])),
                ("private-keys-bad-value", dict(base_data, private_keys={"1": 5})),
                ("proxy-number", dict(base_data, proxy=123)),
                ("passwd-list", dict(base_data, passwd=["x"])),
                ("timeout-zero", dict(base_data, timeout=0)),
                ("timeout-large", dict(base_data, timeout=121)),
                ("timeout-bool", dict(base_data, timeout=True)),
                ("timeout-string", dict(base_data, timeout="10")),
            ]
            for name, case in cases:
                with self.subTest(case=name):
                    path = directory / f"{name}.json"
                    if case is None:
                        path = directory / "does-not-exist.json"
                    elif isinstance(case, str):
                        path.write_text(case, encoding="utf-8")
                    else:
                        path.write_text(json.dumps(case), encoding="utf-8")
                    with self.assertRaises(wp.WeComBridgeError) as caught:
                        wp.load_admin_config(path)
                    self.assertNotIn("SECRET-VALUE-DO-NOT-LEAK", str(caught.exception))

    def test_rsa_pkcs1v15_decrypt_and_private_key_loading(self) -> None:
        key_material = b"aes-key-material-for-wecom-001"
        encrypted = rsa_encrypt_key(self.key1.public_key(), key_material)
        self.assertEqual(wp.decrypt_random_key(encrypted, self.key1), key_material)
        # Base64 may contain line breaks from tooling; whitespace is tolerated.
        wrapped = encrypted[:20] + "\n" + encrypted[20:]
        self.assertEqual(wp.decrypt_random_key(wrapped, self.key1), key_material)

        key2 = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        with self.assertRaises(wp.WeComBridgeError) as caught:
            wp.decrypt_random_key(encrypted, key2)
        self.assertNotIn("aes-key-material", str(caught.exception))
        # OpenSSL 3.2+ may return pseudo-random plaintext instead of raising for
        # the wrong key; the strict PKCS#1 v1.5 check must reject every case.
        for index in range(8):
            wrong_cipher = rsa_encrypt_key(self.key1.public_key(), f"wrong-key-{index}".encode())
            with self.subTest(wrong_key_case=index):
                with self.assertRaises(wp.WeComBridgeError):
                    wp.decrypt_random_key(wrong_cipher, key2)
        for bad in ("", "***not-base64***", "YWJj"):
            with self.subTest(bad=bad):
                with self.assertRaises(wp.WeComBridgeError):
                    wp.decrypt_random_key(bad, self.key1)

        with tempfile.TemporaryDirectory() as tmp:
            pem_path = Path(tmp) / "key.pem"
            pem_path.write_bytes(self.pem1)
            loaded = wp.load_private_key(pem_path)
            self.assertEqual(wp.decrypt_random_key(encrypted, loaded), key_material)
            with self.assertRaises(wp.WeComBridgeError):
                wp.load_private_key(Path(tmp) / "missing.pem")

            encrypted_pem = self.key1.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.PKCS8,
                serialization.BestAvailableEncryption(b"passphrase-DO-NOT-LEAK"),
            )
            encrypted_path = Path(tmp) / "encrypted.pem"
            encrypted_path.write_bytes(encrypted_pem)
            with self.assertRaises(wp.WeComBridgeError) as caught:
                wp.load_private_key(encrypted_path)
            self.assertNotIn("passphrase-DO-NOT-LEAK", str(caught.exception))


# ---------------------------------------------------------------------------
# Pipeline, failure semantics and CLI (fake SDK, temp RSA keys)
# ---------------------------------------------------------------------------


@unittest.skipUnless(wp.HAS_CRYPTOGRAPHY, "cryptography is not installed in this Python")
class PullPipelineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.key1 = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        cls.key2 = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        cls.pem1 = cls.key1.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
        cls.pem2 = cls.key2.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )

    def _config(self, directory: Path, *, with_v2=False, **overrides):
        (directory / "private_key.pem").write_bytes(self.pem1)
        data = {
            "corpid": "ww-test-corp",
            "secret": "SECRET-VALUE-DO-NOT-LEAK",
            "private_key_path": "private_key.pem",
            "timeout": 10,
        }
        if with_v2:
            (directory / "key_v2.pem").write_bytes(self.pem2)
            data["private_keys"] = {"2": "key_v2.pem"}
        data.update(overrides)
        path = directory / "admin.json"
        path.write_text(json.dumps(data), encoding="utf-8")
        return path, data

    def _encrypted_item(self, seq, msgid, aes_key, public_key=None, ver=1, **item_overrides):
        public_key = public_key or self.key1.public_key()
        item = make_chat_item(
            seq,
            msgid,
            encrypt_random_key=rsa_encrypt_key(public_key, aes_key),
            encrypt_chat_msg=f"ENC:{msgid}",
            ver=ver,
        )
        item.update(item_overrides)
        return item

    def test_success_pipeline_cli_and_maxseq_over_all_returned_items(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            config_path, config = self._config(directory)
            secret = config["secret"]

            cases = [
                (10, "m-10", make_plain(msgid="m-10", msgtime=1700000000123, content="hello"), True),
                (11, "m-11", make_plain(msgid="m-11", msgtype="image", content="img"), False),
                (12, "m-12", make_plain(msgid="m-12", roomid=""), False),
                (13, "m-13", make_plain(msgid="m-13", action="recall"), False),
                (
                    14,
                    "m-14",
                    make_plain(
                        msgid="m-14",
                        msgtime=1700000014000,
                        msgtype="mixed",
                        content=[
                            {"type": "text", "content": "A"},
                            {"type": "image", "content": "x"},
                            {"type": "text", "content": "B"},
                        ],
                    ),
                    True,
                ),
                (15, "m-15", make_plain(msgid="m-15", content="   "), False),
                (16, "m-16", make_plain(msgid="m-16", msgtype="voice", content="audio"), False),
            ]
            chatdata = []
            plaintexts = {}
            expected_keys = []
            for seq, msgid, plain, _include in cases:
                aes_key = f"aes-key-{seq}".encode("ascii")
                chatdata.append(self._encrypted_item(seq, msgid, aes_key))
                plaintexts[f"ENC:{msgid}"] = plain
                expected_keys.append(aes_key)
            raw = {"errcode": 0, "errmsg": "ok", "chatdata": chatdata}

            fake = FakeSdk(raw, plaintexts)
            with mock.patch.object(wp, "open_finance_sdk", return_value=fake) as factory:
                result = wp.execute_pull(config_path, 0, 100, "ignored-sdk-dir")
                factory.assert_called_once_with("ignored-sdk-dir")

            self.assertTrue(result["ok"])
            self.assertEqual(result["maxSeq"], "16")
            self.assertEqual(len(result["records"]), 2)
            self.assertEqual(
                result["records"][0],
                {
                    "archiveSeq": "10",
                    "messageId": "m-10",
                    "conversationId": "wr-room-1",
                    "senderId": "alice",
                    "senderName": "alice",
                    "sentAt": "2023-11-14T22:13:20.123Z",
                    "text": "hello",
                },
            )
            self.assertEqual(result["records"][1]["archiveSeq"], "14")
            self.assertEqual(result["records"][1]["text"], "AB")
            self.assertEqual(result["records"][1]["sentAt"], "2023-11-14T22:13:34.000Z")
            self.assertEqual(fake.init_args, ("ww-test-corp", secret, ""))
            self.assertEqual(fake.chat_args, (0, 100, "", "", 10))
            self.assertEqual(fake.seen_keys, expected_keys)
            self.assertTrue(fake.closed)
            self.assertNotIn(secret, json.dumps(result, ensure_ascii=False))

            # Same flow through the CLI: exactly one JSON line, exit 0, no stderr.
            cli_fake = FakeSdk(raw, plaintexts)
            with mock.patch.object(wp, "open_finance_sdk", return_value=cli_fake):
                code, out, err = run_cli(
                    [
                        "--config",
                        str(config_path),
                        "--seq",
                        "0",
                        "--limit",
                        "100",
                        "--sdk-dir",
                        "ignored-sdk-dir",
                    ]
                )
            self.assertEqual(code, 0)
            self.assertEqual(err, "")
            lines = [line for line in out.splitlines() if line.strip()]
            self.assertEqual(len(lines), 1)
            self.assertEqual(json.loads(lines[0]), result)
            self.assertNotIn(secret, out)
            self.assertTrue(cli_fake.closed)

    def test_empty_chatdata_and_proxy_timeout_options(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            config_path, config = self._config(
                directory,
                proxy="socks5://127.0.0.1:1080",
                passwd="proxy-user:proxy-pass-DO-NOT-LEAK",
                timeout=7,
            )
            fake = FakeSdk({"errcode": 0, "errmsg": "ok", "chatdata": []}, {})
            with mock.patch.object(wp, "open_finance_sdk", return_value=fake):
                result = wp.execute_pull(config_path, 5, 1000, "ignored")
            self.assertEqual(result, {"ok": True, "maxSeq": "5", "records": []})
            self.assertEqual(
                fake.chat_args,
                (5, 1000, "socks5://127.0.0.1:1080", "proxy-user:proxy-pass-DO-NOT-LEAK", 7),
            )
            self.assertNotIn(config["secret"], json.dumps(result))
            self.assertNotIn("proxy-pass-DO-NOT-LEAK", json.dumps(result))

            fake0 = FakeSdk({"errcode": 0, "errmsg": "ok", "chatdata": []}, {})
            with mock.patch.object(wp, "open_finance_sdk", return_value=fake0):
                zero = wp.execute_pull(config_path, 0, 1, "ignored")
            self.assertEqual(zero["maxSeq"], "0")

    def test_multi_version_private_keys_and_mismatch(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            config_path, _ = self._config(directory, with_v2=True)

            chatdata = [
                self._encrypted_item(30, "m-30", b"aes-30", public_key=self.key1.public_key(), ver=1),
                self._encrypted_item(31, "m-31", b"aes-31", public_key=self.key2.public_key(), ver=2),
            ]
            plaintexts = {
                "ENC:m-30": make_plain(msgid="m-30", msgtime=1700000030000, content="old key"),
                "ENC:m-31": make_plain(msgid="m-31", msgtime=1700000031000, content="new key"),
            }
            fake = FakeSdk({"errcode": 0, "chatdata": chatdata}, plaintexts)
            with mock.patch.object(wp, "open_finance_sdk", return_value=fake):
                result = wp.execute_pull(config_path, 29, 100, "ignored")
            self.assertEqual(result["maxSeq"], "31")
            self.assertEqual([r["text"] for r in result["records"]], ["old key", "new key"])
            self.assertEqual(fake.seen_keys, [b"aes-30", b"aes-31"])

            # publickey_ver=2 but encrypted with key1 => whole batch fails, no cursor.
            mismatch = FakeSdk(
                {
                    "errcode": 0,
                    "chatdata": [
                        self._encrypted_item(40, "m-40", b"aes-40", public_key=self.key1.public_key(), ver=1),
                        self._encrypted_item(41, "m-41", b"aes-41", public_key=self.key1.public_key(), ver=2),
                    ],
                },
                {
                    "ENC:m-40": make_plain(msgid="m-40", content="FIRST-VALID-BODY"),
                    "ENC:m-41": make_plain(msgid="m-41", content="SECOND-BODY"),
                },
            )
            with mock.patch.object(wp, "open_finance_sdk", return_value=mismatch):
                code, out, err = run_cli(["--config", str(config_path), "--seq", "39", "--limit", "100"])
            self.assertEqual(code, 1)
            self.assertEqual(err, "")
            payload = json.loads(out)
            self.assertEqual(set(payload), {"ok", "error"})
            self.assertFalse(payload["ok"])
            self.assertNotIn("maxSeq", payload)
            self.assertNotIn("records", payload)
            self.assertIn("41", payload["error"])
            self.assertNotIn("FIRST-VALID-BODY", out)
            self.assertNotIn("SECRET-VALUE-DO-NOT-LEAK", out)

    def test_decrypt_parse_and_rsa_failures_never_advance(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            config_path, config = self._config(directory)
            secret = config["secret"]
            first_item = self._encrypted_item(20, "m-20", b"aes-20")
            first_plain = make_plain(msgid="m-20", msgtime=1700000020000, content="FIRST-BODY-PRIVATE")

            def run_failure(fake):
                with mock.patch.object(wp, "open_finance_sdk", return_value=fake):
                    return run_cli(["--config", str(config_path), "--seq", "19", "--limit", "100"])

            scenarios = {}

            # 1) SDK DecryptData failure on the second record.
            second = self._encrypted_item(21, "m-21", b"aes-21")
            second_plain = make_plain(msgid="m-21", msgtime=1700000021000, content="SECOND-BODY-PRIVATE")
            scenarios["sdk-decrypt"] = FakeSdk(
                {"errcode": 0, "chatdata": [first_item, second]},
                {"ENC:m-20": first_plain, "ENC:m-21": second_plain},
                fail_on_encrypt_msg="ENC:m-21",
            )

            # 2) Decrypted plaintext is not valid JSON.
            scenarios["bad-json"] = FakeSdk(
                {"errcode": 0, "chatdata": [first_item, second]},
                {"ENC:m-20": first_plain, "ENC:m-21": b"{not-json SECOND-BODY-PRIVATE"},
            )

            # 3) RSA decrypt of encrypt_random_key fails (ciphertext made with another key).
            bad_rsa_item = dict(second)
            bad_rsa_item["encrypt_random_key"] = rsa_encrypt_key(self.key2.public_key(), b"aes-21")
            scenarios["rsa-fail"] = FakeSdk(
                {"errcode": 0, "chatdata": [first_item, bad_rsa_item]},
                {"ENC:m-20": first_plain, "ENC:m-21": second_plain},
            )

            # 4) Invalid base64 encrypt_random_key.
            bad_b64_item = dict(second)
            bad_b64_item["encrypt_random_key"] = "***not-base64***"
            scenarios["bad-base64-key"] = FakeSdk(
                {"errcode": 0, "chatdata": [first_item, bad_b64_item]},
                {"ENC:m-20": first_plain, "ENC:m-21": second_plain},
            )

            # 5) A text record that would be included is missing a required field.
            missing_field_plain = make_plain(msgid="m-21", msgtime=1700000021000, content="SECOND-BODY-PRIVATE")
            missing_field_plain.pop("from")
            scenarios["missing-from"] = FakeSdk(
                {"errcode": 0, "chatdata": [first_item, second]},
                {"ENC:m-20": first_plain, "ENC:m-21": missing_field_plain},
            )

            # 6) Unexpected exception text must not leak into the output.
            scenarios["unexpected-error"] = FakeSdk(
                {"errcode": 0, "chatdata": [first_item, second]},
                {"ENC:m-20": first_plain, "ENC:m-21": second_plain},
                fail_with=RuntimeError("UNEXPECTED-ERROR-BODY-PRIVATE"),
            )

            for name, fake in scenarios.items():
                with self.subTest(scenario=name):
                    code, out, err = run_failure(fake)
                    self.assertEqual(code, 1)
                    self.assertEqual(err, "")
                    lines = [line for line in out.splitlines() if line.strip()]
                    self.assertEqual(len(lines), 1)
                    payload = json.loads(lines[0])
                    self.assertEqual(set(payload), {"ok", "error"})
                    self.assertFalse(payload["ok"])
                    self.assertNotIn("maxSeq", payload)
                    self.assertNotIn("records", payload)
                    self.assertTrue(payload["error"])
                    for forbidden in (
                        secret,
                        "FIRST-BODY-PRIVATE",
                        "SECOND-BODY-PRIVATE",
                        "UNEXPECTED-ERROR-BODY-PRIVATE",
                    ):
                        self.assertNotIn(forbidden, out)
                    self.assertEqual(fake.init_args, ("ww-test-corp", secret, ""))
                    self.assertTrue(fake.closed)

            # Direct callers get an exception, never a partial success dict.
            direct = FakeSdk(
                {"errcode": 0, "chatdata": [first_item, second]},
                {"ENC:m-20": first_plain, "ENC:m-21": second_plain},
                fail_on_encrypt_msg="ENC:m-21",
            )
            with mock.patch.object(wp, "open_finance_sdk", return_value=direct):
                with self.assertRaises(wp.WeComBridgeError):
                    wp.execute_pull(config_path, 19, 100, "ignored")

    def test_dll_missing_cli_and_argument_errors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            config_path, config = self._config(directory)
            empty_sdk_dir = directory / "empty-sdk"
            empty_sdk_dir.mkdir()

            code, out, err = run_cli(["--config", str(directory / "missing.json"), "--seq", "0"])
            self.assertEqual(code, 1)
            self.assertEqual(err, "")
            payload = json.loads(out)
            self.assertFalse(payload["ok"])
            self.assertNotIn("maxSeq", payload)
            self.assertIn("管理员配置", payload["error"])

            code, out, err = run_cli(
                ["--config", str(config_path), "--seq", "0", "--limit", "100", "--sdk-dir", str(empty_sdk_dir)]
            )
            self.assertEqual(code, 1)
            self.assertEqual(err, "")
            payload = json.loads(out)
            self.assertFalse(payload["ok"])
            self.assertNotIn("maxSeq", payload)
            self.assertIn("WeWorkFinanceSdk.dll", payload["error"])
            self.assertNotIn(config["secret"], out)

            # Argument validation produces the same JSON envelope and exit code 1,
            # not argparse's stderr + exit 2.
            for argv in (
                ["--config", str(config_path), "--seq", "not-a-seq", "--sdk-dir", str(empty_sdk_dir)],
                ["--config", str(config_path), "--seq", "0", "--limit", "1001", "--sdk-dir", str(empty_sdk_dir)],
                ["--config", str(config_path), "--seq", "0", "--limit", "0", "--sdk-dir", str(empty_sdk_dir)],
                ["--config", str(config_path), "--seq", "0", "--limit", "abc", "--sdk-dir", str(empty_sdk_dir)],
                ["--config", str(config_path), "--seq", "0", "--unknown-option"],
                ["--config", str(config_path)],
            ):
                with self.subTest(argv=argv):
                    code, out, err = run_cli(argv)
                    self.assertEqual(code, 1)
                    self.assertEqual(err, "")
                    lines = [line for line in out.splitlines() if line.strip()]
                    self.assertEqual(len(lines), 1)
                    payload = json.loads(lines[0])
                    self.assertEqual(set(payload), {"ok", "error"})
                    self.assertFalse(payload["ok"])
                    self.assertNotIn("maxSeq", payload)

    def test_rsa_random_key_failure_direct_never_returns_cursor(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            config_path, _ = self._config(directory)
            item = make_chat_item(
                50,
                "m-50",
                encrypt_random_key="***bad***",
                encrypt_chat_msg="ENC:m-50",
            )
            fake = FakeSdk({"errcode": 0, "chatdata": [item]}, {"ENC:m-50": make_plain(msgid="m-50")})
            with mock.patch.object(wp, "open_finance_sdk", return_value=fake):
                with self.assertRaises(wp.WeComBridgeError) as caught:
                    wp.execute_pull(config_path, 49, 100, "ignored")
            self.assertNotIn("maxSeq", str(caught.exception))


# ---------------------------------------------------------------------------
# Real DLL smoke (exports only; never Init / network)
# ---------------------------------------------------------------------------


class DllSmokeTests(unittest.TestCase):
    def test_load_dll_and_call_new_sdk_new_slice_free_slice_destroy_sdk(self) -> None:
        if os.name != "nt":
            self.skipTest("WeWorkFinanceSdk.dll smoke test requires Windows")
        dll_path = SDK_DIR / "WeWorkFinanceSdk.dll"
        if not dll_path.is_file():
            self.skipTest(f"WeWorkFinanceSdk.dll not present at {dll_path}")
        try:
            sdk = wp.FinanceSdk(str(SDK_DIR))
        except wp.WeComBridgeError as error:
            self.skipTest(f"SDK DLL cannot be loaded by this Python: {error}")
        try:
            # NewSdk / DestroySdk
            handle = sdk.new_handle()
            self.assertTrue(handle)
            sdk.destroy_handle(handle)

            # NewSlice / GetSliceLen / GetContentFromSlice / FreeSlice on an empty slice.
            slice_pointer = sdk.new_slice()
            self.assertTrue(slice_pointer)
            try:
                self.assertEqual(sdk.read_slice(slice_pointer), b"")
            finally:
                sdk.free_slice(slice_pointer)

            # A second independent handle/slice pair still works after freeing.
            handle2 = sdk.new_handle()
            self.assertTrue(handle2)
            sdk.destroy_handle(handle2)
            slice2 = sdk.new_slice()
            self.assertTrue(slice2)
            sdk.free_slice(slice2)
        finally:
            sdk.close()

    def test_missing_dll_directory_is_an_explicit_error(self) -> None:
        if os.name != "nt":
            self.skipTest("WeWorkFinanceSdk.dll smoke test requires Windows")
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(wp.WeComBridgeError) as caught:
                wp.FinanceSdk(tmp)
            self.assertIn("WeWorkFinanceSdk.dll", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
