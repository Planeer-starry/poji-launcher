#!/usr/bin/env python3
"""Read-only bridge that pulls WeCom (企业微信) archive messages for Chat Todo.

The script uses the official ``WeWorkFinanceSdk.dll`` through ctypes.  It only
pulls and decrypts one batch of messages; it does not persist messages and does
not advance any archive cursor.  The desktop main process must commit the
returned records and the new ``maxSeq`` (``syncSeq``) in one transaction, and
only after this command exited 0 with ``{"ok": true, ...}``.

Credentials are read exclusively from the administrator-owned JSON config file
(``--config``); they are never accepted as command-line arguments and never
written to stdout, stderr or a log.  Successful stdout is exactly one JSON line:

  {"ok":true,"maxSeq":"<max seq in this batch, else input seq>","records":[...]}

On any error stdout is exactly one JSON line without a cursor:

  {"ok":false,"error":"<safe message without credentials or message text>"}

and the exit code is 1.  Any decryption/parsing failure fails the whole batch:
the bridge never silently skips a bad record while advancing ``maxSeq``.

See README.md for the admin.json contract, prerequisites, the five-day window
and cursor semantics, and the explicit statement that this code has not been
tested against a real WeCom archive tenant.
"""

from __future__ import annotations

import argparse
import base64
import binascii
import ctypes
import json
import math
import os
import re
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

try:  # cryptography is present in the bundled backend Python.
    from cryptography.hazmat.primitives import serialization as _serialization
    from cryptography.hazmat.primitives.asymmetric import padding as _asymmetric_padding
    from cryptography.hazmat.primitives.asymmetric import rsa as _rsa
except ImportError:  # Keep config/parser/ctypes smoke tests usable without it.
    _serialization = None
    _asymmetric_padding = None
    _rsa = None

HAS_CRYPTOGRAPHY = _serialization is not None

DEFAULT_SDK_DIR = Path(__file__).resolve().parent
SDK_DLL_NAME = "WeWorkFinanceSdk.dll"
DEFAULT_LIMIT = 100
MAX_LIMIT = 1000
DEFAULT_TIMEOUT_SECONDS = 10
MAX_TIMEOUT_SECONDS = 120
U64_MAX = (1 << 64) - 1
MAX_CONFIG_BYTES = 1024 * 1024
MAX_KEY_BYTES = 1024 * 1024
MAX_ERRMSG_CHARS = 160

# Return codes documented at the top of WeWorkFinanceSdk_C.h.
SDK_RETURN_CODE_TEXT: dict[int, str] = {
    10000: "参数错误",
    10001: "网络错误",
    10002: "数据解析失败",
    10003: "系统失败",
    10004: "密钥错误导致加密失败",
    10005: "fileid错误",
    10006: "解密失败",
    10007: "找不到消息加密版本的私钥，需要重新传入私钥对",
    10008: "解析encrypt_key出错",
    10009: "ip非法",
    10010: "数据过期",
    10011: "证书错误",
}


class WeComBridgeError(Exception):
    """A user-presentable error that must not contain credentials or message text."""


# ---------------------------------------------------------------------------
# Small safe helpers
# ---------------------------------------------------------------------------


def _sdk_code_text(code: int) -> str:
    return SDK_RETURN_CODE_TEXT.get(int(code), "未知错误")


def _sanitize_server_text(value: Any, limit: int = MAX_ERRMSG_CHARS) -> str:
    """Make server-provided errmsg safe for a single-line JSON error string."""
    if not isinstance(value, str):
        return ""
    printable = "".join(ch if ch.isprintable() else " " for ch in value)
    return " ".join(printable.split())[:limit]


def _redact(text: str, secrets: Iterable[str]) -> str:
    """Defense in depth: never let a configured secret appear in an error."""
    result = text
    for secret in secrets:
        if isinstance(secret, str) and secret:
            result = result.replace(secret, "[redacted]")
    return result


def _print_json(payload: Mapping[str, Any]) -> None:
    """Write exactly one UTF-8 JSON line to stdout, even on a legacy console."""
    line = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
    data = line.encode("utf-8")
    buffer = getattr(sys.stdout, "buffer", None)
    if buffer is not None:
        buffer.write(data)
        buffer.flush()
    else:  # StringIO in tests
        sys.stdout.write(line)
        sys.stdout.flush()


# ---------------------------------------------------------------------------
# Admin config
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class AdminConfig:
    """Administrator-owned configuration; ``repr`` never includes secrets."""

    corpid: str
    secret: str = field(repr=False)
    private_key_path: Path
    private_keys: dict[str, Path] = field(default_factory=dict)
    proxy: str = ""
    passwd: str = field(default="", repr=False)
    timeout: int = DEFAULT_TIMEOUT_SECONDS


def _resolve_config_path(base_dir: Path, value: str) -> Path:
    candidate = Path(value).expanduser()
    if not candidate.is_absolute():
        candidate = base_dir / candidate
    return candidate


def _required_text(data: Mapping[str, Any], name: str) -> str:
    value = data.get(name)
    if not isinstance(value, str) or not value.strip():
        raise WeComBridgeError(f"管理员配置缺少必填字段或类型错误：{name}")
    return value


def load_admin_config(path: str | os.PathLike[str]) -> AdminConfig:
    """Read and validate admin.json without echoing any value in errors."""
    config_path = Path(path).expanduser()
    try:
        if not config_path.is_file():
            raise WeComBridgeError("管理员配置不存在；请由企业管理员放置 admin.json")
        with config_path.open("rb") as handle:
            raw = handle.read(MAX_CONFIG_BYTES + 1)
    except WeComBridgeError:
        raise
    except OSError:
        raise WeComBridgeError("无法读取管理员配置；请检查文件权限") from None

    if len(raw) > MAX_CONFIG_BYTES:
        raise WeComBridgeError("管理员配置过大；请检查 admin.json")
    try:
        data = json.loads(raw.decode("utf-8-sig"))
    except (UnicodeError, ValueError):
        raise WeComBridgeError("管理员配置不是有效的 JSON") from None
    if not isinstance(data, dict):
        raise WeComBridgeError("管理员配置必须是 JSON 对象")

    corpid = _required_text(data, "corpid")
    secret = _required_text(data, "secret")
    private_key_value = _required_text(data, "private_key_path")
    base_dir = config_path.resolve().parent
    private_key_path = _resolve_config_path(base_dir, private_key_value)

    raw_private_keys = data.get("private_keys")
    private_keys: dict[str, Path] = {}
    if raw_private_keys is not None:
        if not isinstance(raw_private_keys, dict):
            raise WeComBridgeError("管理员配置字段 private_keys 必须是版本到路径的对象")
        for version, key_value in raw_private_keys.items():
            if not isinstance(version, str) or not version.strip():
                raise WeComBridgeError("管理员配置的 private_keys 版本号无效")
            if not isinstance(key_value, str) or not key_value.strip():
                raise WeComBridgeError("管理员配置的 private_keys 路径无效")
            private_keys[version] = _resolve_config_path(base_dir, key_value)

    proxy_raw = data.get("proxy", "")
    if proxy_raw is None:
        proxy_raw = ""
    if not isinstance(proxy_raw, str):
        raise WeComBridgeError("管理员配置字段 proxy 必须是字符串")
    passwd_raw = data.get("passwd", "")
    if passwd_raw is None:
        passwd_raw = ""
    if not isinstance(passwd_raw, str):
        raise WeComBridgeError("管理员配置字段 passwd 必须是字符串")

    timeout_raw = data.get("timeout", DEFAULT_TIMEOUT_SECONDS)
    if timeout_raw is None:
        timeout_raw = DEFAULT_TIMEOUT_SECONDS
    if (
        isinstance(timeout_raw, bool)
        or not isinstance(timeout_raw, int)
        or timeout_raw < 1
        or timeout_raw > MAX_TIMEOUT_SECONDS
    ):
        raise WeComBridgeError(
            f"管理员配置字段 timeout 必须是 1 到 {MAX_TIMEOUT_SECONDS} 的整数秒"
        )

    return AdminConfig(
        corpid=corpid,
        secret=secret,
        private_key_path=private_key_path,
        private_keys=private_keys,
        proxy=proxy_raw,
        passwd=passwd_raw,
        timeout=timeout_raw,
    )


# ---------------------------------------------------------------------------
# RSA private keys and encrypt_random_key decryption
# ---------------------------------------------------------------------------


def _require_cryptography() -> tuple[Any, Any, Any]:
    if _serialization is None or _asymmetric_padding is None or _rsa is None:
        raise WeComBridgeError("缺少 cryptography 依赖，无法解密企业微信会话存档")
    return _serialization, _asymmetric_padding, _rsa


def load_private_key(path: str | os.PathLike[str]) -> Any:
    """Load an unencrypted RSA PEM private key; errors never include key data."""
    serialization, _, rsa = _require_cryptography()
    key_path = Path(path)
    try:
        if not key_path.is_file():
            raise WeComBridgeError("无法读取会话存档私钥文件（请检查 private_key_path/private_keys）")
        with key_path.open("rb") as handle:
            pem = handle.read(MAX_KEY_BYTES + 1)
    except WeComBridgeError:
        raise
    except OSError:
        raise WeComBridgeError("无法读取会话存档私钥文件（请检查 private_key_path/private_keys）") from None
    if len(pem) > MAX_KEY_BYTES:
        raise WeComBridgeError("会话存档私钥文件过大")
    try:
        key = serialization.load_pem_private_key(pem, password=None)
    except Exception:
        raise WeComBridgeError("无法加载企业微信会话存档私钥（请检查 PEM 格式以及是否包含口令保护）") from None
    if not isinstance(key, rsa.RSAPrivateKey):
        raise WeComBridgeError("企业微信会话存档私钥必须是 RSA 私钥")
    return key


def _strict_pkcs1v15_unpad(encoded_message: bytes) -> bytes | None:
    """Strict RFC 8017 RSAES-PKCS1-v1_5 unpadding (or ``None`` if malformed)."""
    if len(encoded_message) < 11:
        return None
    if encoded_message[0] != 0x00 or encoded_message[1] != 0x02:
        return None
    try:
        separator = encoded_message.index(0x00, 2)
    except ValueError:
        return None
    # PS must contain at least 8 non-zero bytes: 0x00 0x02 <PS>=8+ 0x00 <M>.
    if separator < 10:
        return None
    return encoded_message[separator + 1 :]


def _strict_rsa_pkcs1v15_decrypt(ciphertext: bytes, private_key: Any) -> bytes:
    """Independently verify PKCS#1 v1.5 padding after the OpenSSL 3.2+ caveat.

    OpenSSL 3.2+ enables implicit rejection for RSAES-PKCS1-v1_5: decrypting
    with the *wrong* private key can return pseudo-random bytes instead of
    raising ``ValueError``.  That would make a wrong ``publickey_ver`` look like
    a successful decryption until (or unless) ``DecryptData`` happened to fail.
    We therefore perform the RSA private operation from the cryptography key's
    numbers and check the exact PKCS#1 v1.5 block structure, then require the
    cryptography ``PKCS1v15`` result to match it.
    """
    numbers = private_key.private_numbers()
    modulus = numbers.public_numbers.n
    private_exponent = numbers.d
    modulus_bytes = (modulus.bit_length() + 7) // 8
    if len(ciphertext) != modulus_bytes or modulus_bytes < 11:
        raise WeComBridgeError("encrypt_random_key 密文长度与管理员私钥不匹配")
    representative = int.from_bytes(ciphertext, "big")
    if representative >= modulus:
        raise WeComBridgeError("encrypt_random_key 密文超出管理员私钥模数范围")
    encoded = pow(representative, private_exponent, modulus).to_bytes(
        modulus_bytes, "big"
    )
    unpadded = _strict_pkcs1v15_unpad(encoded)
    if unpadded is None:
        raise WeComBridgeError(
            "无法用管理员私钥解密 encrypt_random_key（请检查 publickey_ver 与私钥版本是否匹配）"
        )
    return unpadded


def decrypt_random_key(encrypt_random_key: str, private_key: Any) -> bytes:
    """RSA-PKCS1v15 decrypt the base64 ``encrypt_random_key`` returned by the SDK.

    ``cryptography`` performs the PKCS1v15 decryption, but because OpenSSL 3.2+
    may silently return pseudo-random output for a wrong key, the result is
    additionally verified against a strict RFC 8017 padding check.  A wrong
    ``publickey_ver`` or private key therefore always raises a safe error.
    """
    _, padding, rsa = _require_cryptography()
    if not isinstance(encrypt_random_key, str) or not encrypt_random_key.strip():
        raise WeComBridgeError("会话存档记录缺少 encrypt_random_key")
    if not isinstance(private_key, rsa.RSAPrivateKey):
        raise WeComBridgeError("企业微信会话存档私钥类型不正确")
    compact = "".join(encrypt_random_key.split())
    try:
        ciphertext = base64.b64decode(compact, validate=True)
    except (binascii.Error, ValueError):
        raise WeComBridgeError("encrypt_random_key 不是有效的 Base64") from None
    if not ciphertext:
        raise WeComBridgeError("encrypt_random_key 为空")
    try:
        plaintext = private_key.decrypt(ciphertext, padding.PKCS1v15())
    except Exception:
        raise WeComBridgeError(
            "无法用管理员私钥解密 encrypt_random_key（请检查 publickey_ver 与私钥版本是否匹配）"
        ) from None
    strict_plaintext = _strict_rsa_pkcs1v15_decrypt(ciphertext, private_key)
    if plaintext != strict_plaintext:
        raise WeComBridgeError("encrypt_random_key 的 PKCS1v15 填充校验失败")
    if not plaintext or b"\x00" in plaintext:
        raise WeComBridgeError("解密得到的会话存档密钥无效")
    return plaintext


class KeyRing:
    """Resolve ``publickey_ver`` to a private key; default to private_key_path."""

    def __init__(self, config: AdminConfig) -> None:
        self._config = config
        self._cache: dict[str, Any] = {}
        # Always validate the default key, even for an empty chatdata batch.
        self._default_key = self._load(config.private_key_path)

    def _load(self, path: Path) -> Any:
        cache_key = str(path)
        if cache_key not in self._cache:
            self._cache[cache_key] = load_private_key(path)
        return self._cache[cache_key]

    def for_version(self, version: Any) -> Any:
        if version is not None:
            mapped = self._config.private_keys.get(str(version))
            if mapped is not None:
                return self._load(mapped)
        return self._default_key


# ---------------------------------------------------------------------------
# Pure parsing / normalisation helpers
# ---------------------------------------------------------------------------


def parse_u64(value: Any, *, field_name: str = "seq") -> int:
    """Parse a decimal unsigned 64-bit integer from an int or numeric string."""
    if isinstance(value, bool) or value is None:
        raise WeComBridgeError(f"{field_name} 必须是 0 到 {U64_MAX} 的十进制字符串")
    if isinstance(value, int):
        number = value
    elif isinstance(value, str) and re.fullmatch(r"[0-9]+", value.strip()):
        number = int(value.strip())
    else:
        raise WeComBridgeError(f"{field_name} 必须是 0 到 {U64_MAX} 的十进制字符串")
    if number < 0 or number > U64_MAX:
        raise WeComBridgeError(f"{field_name} 超出 u64 范围")
    return number


def validate_limit(limit: Any) -> int:
    if isinstance(limit, bool) or not isinstance(limit, int) or limit < 1 or limit > MAX_LIMIT:
        raise WeComBridgeError(f"limit 必须是 1 到 {MAX_LIMIT} 的整数")
    return limit


def _decode_json_object(raw: Any, *, label: str) -> dict[str, Any]:
    if isinstance(raw, (bytes, bytearray)):
        try:
            text = bytes(raw).decode("utf-8-sig")
        except UnicodeError:
            raise WeComBridgeError(f"{label}不是有效的 UTF-8 文本") from None
    elif isinstance(raw, str):
        text = raw.lstrip("\ufeff")
    else:
        raise WeComBridgeError(f"{label}类型无效")
    try:
        data = json.loads(text)
    except ValueError:
        raise WeComBridgeError(f"{label}不是有效的 JSON") from None
    if not isinstance(data, dict):
        raise WeComBridgeError(f"{label}不是 JSON 对象")
    return data


def _coerce_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and re.fullmatch(r"[+-]?[0-9]+", value.strip()):
        return int(value.strip())
    return None


def parse_chat_data_response(raw: bytes | bytearray | str) -> list[dict[str, Any]]:
    """Validate the top-level GetChatData JSON and return its chatdata array."""
    data = _decode_json_object(raw, label="GetChatData 返回")
    has_errcode = "errcode" in data
    has_chatdata = "chatdata" in data
    if not has_errcode and not has_chatdata:
        raise WeComBridgeError("GetChatData 返回缺少 errcode 和 chatdata")
    if has_errcode:
        errcode = _coerce_int(data.get("errcode"))
        if errcode is None:
            raise WeComBridgeError("GetChatData 返回的 errcode 无效")
        if errcode != 0:
            errmsg = _sanitize_server_text(data.get("errmsg"))
            detail = f"，{errmsg}" if errmsg else ""
            raise WeComBridgeError(f"GetChatData 失败（errcode {errcode}{detail}）")

    chatdata = data.get("chatdata", [])
    if chatdata is None:
        chatdata = []
    if not isinstance(chatdata, list):
        raise WeComBridgeError("GetChatData 返回的 chatdata 不是数组")
    for item in chatdata:
        if not isinstance(item, dict):
            raise WeComBridgeError("GetChatData 返回了无效的会话记录")
    return chatdata


def compute_max_seq(items: Iterable[Mapping[str, Any]], original_seq: int) -> int:
    """Return the largest chatdata ``seq``, or the original seq when empty."""
    maximum: int | None = None
    for item in items:
        if not isinstance(item, Mapping):
            raise WeComBridgeError("GetChatData 返回了无效的会话记录")
        seq = parse_u64(item.get("seq"), field_name="chatdata.seq")
        if maximum is None or seq > maximum:
            maximum = seq
    return original_seq if maximum is None else maximum


def _identifier(value: Any) -> str:
    """Return a non-empty identifier as a string, or ``""`` if unusable."""
    if isinstance(value, str):
        return value if value.strip() else ""
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    return ""


def normalize_sent_at(msgtime: Any) -> str:
    """Normalise WeCom ``msgtime`` to canonical ISO-8601 UTC (millisecond Z).

    WeCom sends milliseconds since the epoch (13 digits).  Plain seconds are
    also accepted for tolerant callers/tests.  Output is always e.g.
    ``2024-01-02T03:04:05.123Z`` and is parseable by JavaScript ``new Date``.
    """
    if isinstance(msgtime, bool) or msgtime is None:
        raise WeComBridgeError("会话存档消息缺少有效的 msgtime")
    if isinstance(msgtime, int):
        value = msgtime
    elif isinstance(msgtime, float) and math.isfinite(msgtime) and msgtime.is_integer():
        value = int(msgtime)
    elif isinstance(msgtime, str) and re.fullmatch(r"-?[0-9]+", msgtime.strip()):
        value = int(msgtime.strip())
    else:
        raise WeComBridgeError("会话存档消息缺少有效的 msgtime")
    if value < 0:
        raise WeComBridgeError("会话存档消息的 msgtime 无效")

    if value >= 100_000_000_000:
        seconds, millis = divmod(value, 1000)
    else:
        seconds, millis = value, 0
    try:
        moment = datetime.fromtimestamp(seconds, tz=timezone.utc)
    except (OverflowError, OSError, ValueError):
        raise WeComBridgeError("会话存档消息的 msgtime 超出可表示范围") from None
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{millis:03d}Z"


def extract_text_from_message(plain: Mapping[str, Any]) -> str | None:
    """Extract the text body of a ``text`` or ``mixed`` archive message.

    * ``text``: ``text.content`` (a direct string is tolerated as a fallback).
    * ``mixed``: text fragments in ``mixed.item`` order, concatenated with no
      separator; images and other non-text items are ignored.
    * Empty/whitespace-only fragments are ignored.  If no non-empty text remains
      (including image-only mixed messages), ``None`` is returned.
    """
    msgtype = plain.get("msgtype")
    if msgtype == "text":
        body = plain.get("text")
        content: Any = None
        if isinstance(body, Mapping):
            content = body.get("content")
        elif isinstance(body, str):
            content = body
        if isinstance(content, str) and content.strip():
            return content
        return None

    if msgtype == "mixed":
        body = plain.get("mixed")
        if not isinstance(body, Mapping):
            return None
        items = body.get("item")
        if not isinstance(items, list):
            return None
        parts: list[str] = []
        for item in items:
            if not isinstance(item, Mapping):
                continue
            if item.get("type") != "text":
                continue
            content = item.get("content")
            if isinstance(content, str) and content.strip():
                parts.append(content)
        combined = "".join(parts)
        return combined if combined.strip() else None

    return None


def parse_message_record(
    chat_item: Mapping[str, Any],
    plain: Mapping[str, Any],
) -> dict[str, Any] | None:
    """Turn one decrypted message into the public record, or skip a non-target.

    Inclusion filters mirror the bridge contract: non-empty ``roomid`` (group
    chat), ``action == "send"``, and a non-empty text body from ``text`` or
    ``mixed``.  Other message types/actions and non-group records are ignored
    (they still contribute to ``maxSeq``).

    For an *included* record, a missing/invalid ``msgid``, ``from`` or
    ``msgtime`` is a parse failure (raises) rather than a silent skip, because
    the main process requires those fields and a failed batch must not advance
    the archive cursor.
    """
    if not isinstance(plain, Mapping):
        raise WeComBridgeError("会话存档明文不是 JSON 对象")
    if not isinstance(chat_item, Mapping):
        raise WeComBridgeError("GetChatData 返回了无效的会话记录")

    roomid = _identifier(plain.get("roomid"))
    if not roomid:
        return None
    if plain.get("action") != "send":
        return None

    text = extract_text_from_message(plain)
    if text is None:
        return None

    msgid = _identifier(plain.get("msgid")) or _identifier(chat_item.get("msgid"))
    sender = _identifier(plain.get("from"))
    if not msgid:
        raise WeComBridgeError("会话存档文本消息缺少 msgid，未推进存档序号")
    if not sender:
        raise WeComBridgeError("会话存档文本消息缺少 from，未推进存档序号")
    if "msgtime" not in plain:
        raise WeComBridgeError("会话存档文本消息缺少 msgtime，未推进存档序号")
    sent_at = normalize_sent_at(plain.get("msgtime"))
    archive_seq = parse_u64(chat_item.get("seq"), field_name="chatdata.seq")

    return {
        "archiveSeq": str(archive_seq),
        "messageId": msgid,
        "conversationId": roomid,
        "senderId": sender,
        "senderName": sender,
        "sentAt": sent_at,
        "text": text,
    }


# ---------------------------------------------------------------------------
# ctypes binding to WeWorkFinanceSdk.dll (v4 header)
# ---------------------------------------------------------------------------


class _Slice(ctypes.Structure):
    _fields_ = [
        ("buf", ctypes.c_void_p),
        ("len", ctypes.c_int),
    ]


def _configure_dll(lib: Any) -> None:
    lib.NewSdk.argtypes = []
    lib.NewSdk.restype = ctypes.c_void_p
    lib.Init.argtypes = [
        ctypes.c_void_p,
        ctypes.c_char_p,
        ctypes.c_char_p,
        ctypes.c_char_p,
    ]
    lib.Init.restype = ctypes.c_int
    lib.GetChatData.argtypes = [
        ctypes.c_void_p,
        ctypes.c_ulonglong,
        ctypes.c_uint,
        ctypes.c_char_p,
        ctypes.c_char_p,
        ctypes.c_int,
        ctypes.POINTER(_Slice),
    ]
    lib.GetChatData.restype = ctypes.c_int
    lib.DecryptData.argtypes = [
        ctypes.c_char_p,
        ctypes.c_char_p,
        ctypes.POINTER(_Slice),
    ]
    lib.DecryptData.restype = ctypes.c_int
    lib.DestroySdk.argtypes = [ctypes.c_void_p]
    lib.DestroySdk.restype = None
    lib.NewSlice.argtypes = []
    lib.NewSlice.restype = ctypes.POINTER(_Slice)
    lib.FreeSlice.argtypes = [ctypes.POINTER(_Slice)]
    lib.FreeSlice.restype = None
    lib.GetContentFromSlice.argtypes = [ctypes.POINTER(_Slice)]
    lib.GetContentFromSlice.restype = ctypes.c_void_p
    lib.GetSliceLen.argtypes = [ctypes.POINTER(_Slice)]
    lib.GetSliceLen.restype = ctypes.c_int


def _load_dll(sdk_dir: str | os.PathLike[str]) -> tuple[Any, Any]:
    if os.name != "nt":
        raise WeComBridgeError("WeWorkFinanceSdk.dll 仅支持 Windows")
    try:
        directory = Path(sdk_dir).expanduser().resolve()
    except OSError:
        raise WeComBridgeError("SDK 目录路径无效") from None
    dll_path = directory / SDK_DLL_NAME
    if not dll_path.is_file():
        raise WeComBridgeError(
            "未找到 WeWorkFinanceSdk.dll（请确认 --sdk-dir 或应用安装完整性）"
        )

    dll_directory = None
    try:
        dll_directory = os.add_dll_directory(str(directory))
    except (AttributeError, OSError):
        dll_directory = None
    try:
        library = ctypes.WinDLL(str(dll_path))
    except OSError:
        if dll_directory is not None:
            try:
                dll_directory.close()
            except Exception:
                pass
        raise WeComBridgeError(
            "无法加载 WeWorkFinanceSdk.dll（请确认文件完整且与 Python 架构一致）"
        ) from None
    try:
        _configure_dll(library)
    except AttributeError:
        if dll_directory is not None:
            try:
                dll_directory.close()
            except Exception:
                pass
        raise WeComBridgeError("WeWorkFinanceSdk.dll 缺少预期的 SDK v4 导出函数") from None
    return library, dll_directory


class FinanceSdk:
    """Thin ctypes wrapper around the v4 WeWorkFinanceSdk C API.

    Low-level ``new_handle`` / ``destroy_handle`` / ``new_slice`` /
    ``read_slice`` / ``free_slice`` methods are also used by the DLL smoke test
    without initialising a tenant or making a network request.
    """

    def __init__(self, sdk_dir: str | os.PathLike[str] | None = None) -> None:
        self._library, self._dll_directory = _load_dll(
            DEFAULT_SDK_DIR if sdk_dir is None else sdk_dir
        )
        self._handle: int | None = None

    @classmethod
    def load(cls, sdk_dir: str | os.PathLike[str] | None = None) -> "FinanceSdk":
        return cls(sdk_dir)

    def new_handle(self) -> int:
        """Call NewSdk and return a non-null raw handle (for smoke tests/init)."""
        handle = self._library.NewSdk()
        if not handle:
            raise WeComBridgeError("SDK NewSdk 失败：未返回有效句柄")
        return int(handle)

    def destroy_handle(self, handle: int) -> None:
        if handle:
            self._library.DestroySdk(ctypes.c_void_p(int(handle)))

    def init(self, corpid: str, secret: str, cert_path: str = "") -> None:
        """Call Init(sdk, corpid, secret, cert_path); v4 requires 4 arguments."""
        if self._handle is None:
            self._handle = self.new_handle()
        try:
            corpid_bytes = corpid.encode("utf-8")
            secret_bytes = secret.encode("utf-8")
            cert_bytes = cert_path.encode("utf-8")
        except (AttributeError, UnicodeError):
            raise WeComBridgeError("管理员凭据包含无法编码的字符") from None
        ret = int(
            self._library.Init(
                ctypes.c_void_p(self._handle),
                corpid_bytes,
                secret_bytes,
                cert_bytes,
            )
        )
        # Do not include corpid/secret/cert_path in the error.
        if ret != 0:
            raise WeComBridgeError(
                f"SDK 初始化失败（返回码 {ret}：{_sdk_code_text(ret)}）"
            )

    def new_slice(self) -> Any:
        pointer = self._library.NewSlice()
        if not pointer:
            raise WeComBridgeError("SDK NewSlice 失败：未返回有效数据块")
        return pointer

    @staticmethod
    def _as_slice_pointer(pointer: Any) -> Any:
        if isinstance(pointer, int):
            return ctypes.cast(ctypes.c_void_p(pointer), ctypes.POINTER(_Slice))
        return pointer

    def read_slice(self, pointer: Any) -> bytes:
        """Copy slice contents via GetContentFromSlice/GetSliceLen before freeing."""
        if not pointer:
            return b""
        slice_pointer = self._as_slice_pointer(pointer)
        length = int(self._library.GetSliceLen(slice_pointer))
        if length <= 0:
            return b""
        buffer_pointer = self._library.GetContentFromSlice(slice_pointer)
        if not buffer_pointer:
            raise WeComBridgeError("SDK 返回了无效的数据缓冲区")
        return ctypes.string_at(buffer_pointer, length)

    def free_slice(self, pointer: Any) -> None:
        if pointer:
            self._library.FreeSlice(self._as_slice_pointer(pointer))

    def get_chat_data(
        self,
        seq: int,
        limit: int,
        *,
        proxy: str = "",
        passwd: str = "",
        timeout: int = DEFAULT_TIMEOUT_SECONDS,
    ) -> bytes:
        """Call GetChatData and return the raw JSON bytes from its Slice_t."""
        if self._handle is None:
            raise WeComBridgeError("SDK 尚未初始化")
        seq_value = parse_u64(seq)
        limit_value = validate_limit(limit)
        if isinstance(timeout, bool) or not isinstance(timeout, int) or timeout < 1:
            raise WeComBridgeError("timeout 必须是正整数秒")
        try:
            proxy_bytes = (proxy or "").encode("utf-8")
            passwd_bytes = (passwd or "").encode("utf-8")
        except (AttributeError, UnicodeError):
            raise WeComBridgeError("代理配置包含无法编码的字符") from None

        slice_pointer = self.new_slice()
        try:
            ret = int(
                self._library.GetChatData(
                    ctypes.c_void_p(self._handle),
                    ctypes.c_ulonglong(seq_value),
                    ctypes.c_uint(limit_value),
                    proxy_bytes,
                    passwd_bytes,
                    int(timeout),
                    slice_pointer,
                )
            )
            if ret != 0:
                raise WeComBridgeError(
                    f"GetChatData 失败（返回码 {ret}：{_sdk_code_text(ret)}）"
                )
            return self.read_slice(slice_pointer)
        finally:
            self.free_slice(slice_pointer)

    def decrypt_data(self, encrypt_key: bytes | str, encrypt_msg: bytes | str) -> bytes:
        """Call DecryptData with the RSA-decrypted key and encrypted message."""
        if isinstance(encrypt_key, str):
            try:
                encrypt_key = encrypt_key.encode("utf-8")
            except UnicodeError:
                raise WeComBridgeError("会话存档密钥包含无法编码的字符") from None
        if isinstance(encrypt_msg, str):
            try:
                encrypt_msg = encrypt_msg.encode("utf-8")
            except UnicodeError:
                raise WeComBridgeError("会话存档密文包含无法编码的字符") from None
        if not isinstance(encrypt_key, (bytes, bytearray)) or not encrypt_key:
            raise WeComBridgeError("会话存档密钥为空")
        if not isinstance(encrypt_msg, (bytes, bytearray)) or not encrypt_msg:
            raise WeComBridgeError("会话存档密文为空")
        encrypt_key = bytes(encrypt_key)
        encrypt_msg = bytes(encrypt_msg)
        if b"\x00" in encrypt_key or b"\x00" in encrypt_msg:
            raise WeComBridgeError("会话存档解密参数包含非法空字节")

        slice_pointer = self.new_slice()
        try:
            ret = int(
                self._library.DecryptData(
                    encrypt_key,
                    encrypt_msg,
                    slice_pointer,
                )
            )
            if ret != 0:
                raise WeComBridgeError(
                    f"DecryptData 失败（返回码 {ret}：{_sdk_code_text(ret)}）"
                )
            return self.read_slice(slice_pointer)
        finally:
            self.free_slice(slice_pointer)

    def close(self) -> None:
        if self._handle is not None:
            try:
                self.destroy_handle(self._handle)
            finally:
                self._handle = None

    def __enter__(self) -> "FinanceSdk":
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> bool:
        self.close()
        return False

    def __del__(self) -> None:
        try:
            self.close()
        except Exception:
            pass


def open_finance_sdk(sdk_dir: str | os.PathLike[str] | None = None) -> FinanceSdk:
    """Factory seam so tests can substitute a fake SDK without touching a tenant."""
    return FinanceSdk(sdk_dir)


# ---------------------------------------------------------------------------
# Batch decryption and the CLI pull operation
# ---------------------------------------------------------------------------


def decrypt_chat_items(
    items: Sequence[Mapping[str, Any]],
    *,
    original_seq: int,
    keys: KeyRing,
    sdk: Any,
) -> dict[str, Any]:
    """Decrypt every chatdata item; any failure raises before a result exists.

    ``records`` contain only eligible group/send/text messages, but *all*
    returned chatdata items are decrypted and validated for ``seq``.  A single
    failure aborts the batch, so callers get no ``maxSeq`` to persist.
    """
    max_seq = compute_max_seq(items, original_seq)
    records: list[dict[str, Any]] = []

    for item in items:
        seq = parse_u64(item.get("seq"), field_name="chatdata.seq")
        encrypt_key = item.get("encrypt_random_key")
        encrypt_msg = item.get("encrypt_chat_msg")
        if not isinstance(encrypt_key, str) or not encrypt_key.strip():
            raise WeComBridgeError(f"存档序号 {seq} 缺少 encrypt_random_key，未推进存档序号")
        if not isinstance(encrypt_msg, str) or not encrypt_msg.strip():
            raise WeComBridgeError(f"存档序号 {seq} 缺少 encrypt_chat_msg，未推进存档序号")

        try:
            private_key = keys.for_version(item.get("publickey_ver"))
            aes_key = decrypt_random_key(encrypt_key, private_key)
        except WeComBridgeError as error:
            raise WeComBridgeError(f"存档序号 {seq} 的会话密钥解密失败：{error}") from None

        try:
            plain_raw = sdk.decrypt_data(aes_key, encrypt_msg)
        except WeComBridgeError as error:
            raise WeComBridgeError(f"存档序号 {seq} 解密失败：{error}") from None
        except Exception as error:
            raise WeComBridgeError(
                f"存档序号 {seq} 解密失败（{type(error).__name__}），未推进存档序号"
            ) from None

        plain = _decode_json_object(plain_raw, label=f"存档序号 {seq} 的明文")
        try:
            record = parse_message_record(item, plain)
        except WeComBridgeError as error:
            raise WeComBridgeError(f"存档序号 {seq} 解析失败：{error}") from None
        if record is not None:
            records.append(record)

    return {"ok": True, "maxSeq": str(max_seq), "records": records}


def pull_from_chat_data(
    raw: bytes | bytearray | str,
    *,
    original_seq: int,
    keys: KeyRing,
    sdk: Any,
) -> dict[str, Any]:
    items = parse_chat_data_response(raw)
    return decrypt_chat_items(items, original_seq=original_seq, keys=keys, sdk=sdk)


def execute_pull(
    config_path: str | os.PathLike[str],
    seq: int,
    limit: int,
    sdk_dir: str | os.PathLike[str] | None = None,
) -> dict[str, Any]:
    """Perform one complete pull/decrypt batch and return the success payload.

    Raises ``WeComBridgeError`` (never returns a partial success/cursor) on any
    config, SDK, network, decryption or parsing failure.
    """
    seq_value = parse_u64(seq)
    limit_value = validate_limit(limit)
    config = load_admin_config(config_path)
    runtime_secrets = (config.secret, config.passwd)

    try:
        with open_finance_sdk(
            DEFAULT_SDK_DIR if sdk_dir is None else sdk_dir
        ) as sdk:
            sdk.init(config.corpid, config.secret, cert_path="")
            keys = KeyRing(config)
            raw = sdk.get_chat_data(
                seq_value,
                limit_value,
                proxy=config.proxy,
                passwd=config.passwd,
                timeout=config.timeout,
            )
            result = pull_from_chat_data(
                raw,
                original_seq=seq_value,
                keys=keys,
                sdk=sdk,
            )
            return result
    except WeComBridgeError as error:
        # Defense in depth: a server errmsg is untrusted text; never let a
        # configured secret appear in the delivered error envelope.
        raise WeComBridgeError(_redact(str(error), runtime_secrets)) from None


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


class _JsonArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:  # type: ignore[override]
        # argparse's default error path writes to stderr and exits 2; the
        # desktop caller expects the same safe JSON envelope with exit code 1.
        raise WeComBridgeError("命令行参数错误：" + _sanitize_server_text(message, 200))


def build_parser() -> argparse.ArgumentParser:
    parser = _JsonArgumentParser(
        prog="wecom_pull.py",
        description="Read-only WeCom session archive pull bridge (one batch).",
    )
    parser.add_argument(
        "--config",
        required=True,
        help="path to the administrator-owned admin.json (never pass secrets on the CLI)",
    )
    parser.add_argument(
        "--seq",
        required=True,
        help="last acknowledged archive sequence; decimal u64 string (0 for the first pull)",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=DEFAULT_LIMIT,
        help=f"maximum number of messages to request (1..{MAX_LIMIT}, default {DEFAULT_LIMIT})",
    )
    parser.add_argument(
        "--sdk-dir",
        default=None,
        help="directory containing WeWorkFinanceSdk.dll (default: this script's directory)",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point: always one JSON line on stdout; exit 0 only on success."""
    try:
        args = build_parser().parse_args(argv)
        result = execute_pull(
            args.config,
            parse_u64(args.seq, field_name="seq"),
            validate_limit(args.limit),
            args.sdk_dir,
        )
    except WeComBridgeError as error:
        _print_json({"ok": False, "error": str(error)})
        return 1
    except KeyboardInterrupt:
        _print_json({"ok": False, "error": "操作已取消"})
        return 1
    except SystemExit:
        raise
    except Exception as error:
        # Never serialize a traceback/local variable (it might hold credentials
        # or decrypted message text).  Only the exception type is safe.
        _print_json({"ok": False, "error": f"内部错误（{type(error).__name__}）"})
        return 1
    _print_json(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
