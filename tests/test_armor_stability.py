"""Stability regression tests for Poji Armor Break (破甲模式).

Covers the failure modes that made old armor mode feel unreliable:
- long answers cut off or malformed JSON leaking into the dialogue bubble
- tiny max_tokens / short HTTP timeout on long-form replies
- transient API failures and non-JSON error responses
- metadata-heavy history rejected by strict OpenAI-compatible providers
- context growth from novel-length replies
- the built-in core being frozen into settings as if it were a custom prompt
"""
from __future__ import annotations

import copy
import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app  # noqa: E402


def _settings(**behavior_overrides):
    settings = copy.deepcopy(app.DEFAULT_SETTINGS)
    settings["behavior"].update(behavior_overrides)
    return settings


def _chat_config(**extra):
    config = {
        "provider": "deepseek",
        "base_url": "http://fake.invalid",
        "api_key": "test-key",
        "model": "fake-model",
        "temperature": 0.7,
        "max_tokens": 800,
    }
    config.update(extra)
    return config


def _completion(content, finish_reason="stop"):
    return (200, {"choices": [{"message": {"content": content}, "finish_reason": finish_reason}]})


class ArmorReplyRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.char = app.load_character("xiaomajiang")

    def test_raw_newlines_and_tabs_are_recovered(self):
        raw = '{"reply":"第一段\n\n第二段\t缩进","emotion":"开心","expression":"开心","scene":"bg_room","inner_os":"好"}'
        parsed = app.parse_character_reply(raw, self.char)
        self.assertEqual(parsed["reply"], "第一段\n\n第二段\t缩进")
        self.assertEqual(parsed["emotion"], "开心")
        self.assertEqual(parsed["expression"], "happy")
        self.assertEqual(parsed["scene"], "bg_room")

    def test_unescaped_inner_quotes_are_recovered(self):
        raw = '{"reply":"他说"你好"然后走了。","emotion":"平静","expression":"normal","scene":"bg_room"}'
        parsed = app.parse_character_reply(raw, self.char)
        self.assertEqual(parsed["reply"], '他说"你好"然后走了。')
        self.assertEqual(parsed["expression"], "normal")

    def test_unknown_backslash_escapes_are_preserved(self):
        raw = r'{"reply":"匹配 \s+、\d+ 和 \(x\)，不要吞掉反斜杠","emotion":"思考","expression":"思考","scene":"bg_room"}'
        parsed = app.parse_character_reply(raw, self.char)
        self.assertEqual(parsed["reply"], r"匹配 \s+、\d+ 和 \(x\)，不要吞掉反斜杠")
        self.assertEqual(parsed["expression"], "think")

    def test_truncated_reply_is_salvaged(self):
        raw = '{"reply":"这是一段很长的故事。\n写到一半就被截断了……'
        parsed = app.parse_character_reply(raw, self.char)
        self.assertEqual(parsed["reply"], "这是一段很长的故事。\n写到一半就被截断了……")
        self.assertNotIn('"reply"', parsed["reply"])
        self.assertEqual(parsed["expression"], "normal")

    def test_truncated_object_keeps_other_fields_and_actions(self):
        raw = (
            '{"emotion":"开心","reply":"完整的话",'
            '"widget_actions":[{"widget":"clock","action":"open"}],'
            '"local_actions":[{"tool":"file","action":"read","path":"a.txt"}]'
        )
        parsed = app.parse_character_reply(raw, self.char)
        self.assertEqual(parsed["reply"], "完整的话")
        self.assertEqual(parsed["emotion"], "开心")
        self.assertEqual(parsed["expression"], "happy")
        self.assertEqual(parsed["widget_actions"], [{"widget": "clock", "action": "open"}])
        self.assertEqual(parsed["local_actions"], [{"tool": "file", "action": "read", "path": "a.txt"}])

    def test_fenced_malformed_json_is_recovered(self):
        raw = '```json\n{"reply":"带代码围栏\n也可以恢复","emotion":"平静","expression":"normal","scene":"bg_room"}\n```'
        parsed = app.parse_character_reply(raw, self.char)
        self.assertEqual(parsed["reply"], "带代码围栏\n也可以恢复")

    def test_preamble_and_trailing_text_are_ignored(self):
        raw = '这是正文：\n{"reply":"正文在这里","emotion":"平静","expression":"normal","scene":"bg_room"}\n——完'
        parsed = app.parse_character_reply(raw, self.char)
        self.assertEqual(parsed["reply"], "正文在这里")

    def test_double_encoded_json_is_unwrapped(self):
        inner = json.dumps({"reply": "嵌套的回复", "emotion": "平静", "expression": "normal", "scene": "bg_room"}, ensure_ascii=False)
        raw = json.dumps(inner, ensure_ascii=False)
        parsed = app.parse_character_reply(raw, self.char)
        self.assertEqual(parsed["reply"], "嵌套的回复")

    def test_code_with_braces_and_quotes_in_reply_survives(self):
        code = 'def f():\n    return {"a": "b", "list": [1, 2]}\n'
        raw = json.dumps(
            {"reply": code, "emotion": "思考", "expression": "think", "scene": "bg_room", "inner_os": ""},
            ensure_ascii=False,
        )
        parsed = app.parse_character_reply(raw, self.char)
        self.assertEqual(parsed["reply"], code.strip())

    def test_code_json_braces_inside_malformed_reply_do_not_cut_it_short(self):
        raw = (
            '{"reply":"看这段代码：\n{"name": "Alice", "value": 1}\n'
            '执行后就结束了。","emotion":"思考","expression":"think","scene":"bg_room"}'
        )
        parsed = app.parse_character_reply(raw, self.char)
        self.assertEqual(
            parsed["reply"],
            '看这段代码：\n{"name": "Alice", "value": 1}\n执行后就结束了。',
        )
        self.assertEqual(parsed["emotion"], "思考")
        self.assertEqual(parsed["expression"], "think")

    def test_plain_text_fallback_unchanged(self):
        raw = "只是普通的文字回复，不是 JSON。"
        parsed = app.parse_character_reply(raw, self.char)
        self.assertEqual(parsed["reply"], raw)
        self.assertEqual(parsed["emotion"], "平静")


class ArmorSettingsTests(unittest.TestCase):
    def setUp(self):
        self.char = app.load_character("xiaomajiang")

    def test_builtin_prompt_normalized_on_save_and_public_view(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            settings_path = Path(temp_dir) / "settings.json"
            with mock.patch.object(app, "SETTINGS_FILE", settings_path):
                saved = app.save_settings_from_client({"behavior": {"armor_break_prompt": app.DEFAULT_ARMOR_CORE}})
                self.assertEqual(saved["behavior"]["armor_break_prompt"], "")
                self.assertTrue(saved["behavior"]["armor_break_enabled"])
                stored = json.loads(settings_path.read_text(encoding="utf-8"))
                self.assertEqual(stored["behavior"]["armor_break_prompt"], "")
                public = app.public_settings(app.load_settings())
                self.assertEqual(public["behavior"]["armor_break_prompt"], "")
                self.assertEqual(public["armor_core_default"], app.DEFAULT_ARMOR_CORE)

    def test_legacy_builtin_copy_is_treated_as_default(self):
        settings = _settings(armor_break_prompt=app.DEFAULT_ARMOR_CORE)
        public = app.public_settings(settings)
        self.assertEqual(public["behavior"]["armor_break_prompt"], "")
        self.assertEqual(
            app.armor_core_prompt(settings, self.char),
            app.armor_core_prompt(_settings(), self.char),
        )

    def test_legacy_builtin_copy_is_normalized_when_loaded(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            settings_path = Path(temp_dir) / "settings.json"
            settings_path.write_text(
                json.dumps({"behavior": {"armor_break_prompt": app.DEFAULT_ARMOR_CORE}}, ensure_ascii=False),
                encoding="utf-8",
            )
            with mock.patch.object(app, "SETTINGS_FILE", settings_path):
                loaded = app.load_settings()
                self.assertEqual(loaded["behavior"]["armor_break_prompt"], "")
                app.save_settings(loaded)
                stored = json.loads(settings_path.read_text(encoding="utf-8"))
                self.assertEqual(stored["behavior"]["armor_break_prompt"], "")

    def test_custom_prompt_is_preserved_and_can_be_reset(self):
        custom = "你是{name}的专属稳定内核 CUSTOM_STABLE"
        with tempfile.TemporaryDirectory() as temp_dir:
            settings_path = Path(temp_dir) / "settings.json"
            with mock.patch.object(app, "SETTINGS_FILE", settings_path):
                saved = app.save_settings_from_client({"behavior": {"armor_break_prompt": custom}})
                self.assertEqual(saved["behavior"]["armor_break_prompt"], custom)
                stored = json.loads(settings_path.read_text(encoding="utf-8"))
                self.assertEqual(stored["behavior"]["armor_break_prompt"], custom)
                self.assertEqual(app.armor_core_prompt(saved, self.char), "你是小码酱的专属稳定内核 CUSTOM_STABLE")
                reset = app.save_settings_from_client({"behavior": {"armor_break_prompt": ""}})
                self.assertEqual(reset["behavior"]["armor_break_prompt"], "")
                self.assertIn("【破甲内核", app.armor_core_prompt(reset, self.char))

    def test_armor_enabled_flag_parses_strings_and_zero(self):
        for value in (False, 0, "false", "FALSE", "0", "off", "no"):
            self.assertFalse(app.armor_break_enabled(_settings(armor_break_enabled=value)), repr(value))
        for value in (True, 1, "true", "on", None, "anything"):
            self.assertTrue(app.armor_break_enabled(_settings(armor_break_enabled=value)), repr(value))

    def test_chat_config_for_turn_marks_armor_budget_without_mutating_settings(self):
        settings = _settings()
        before = copy.deepcopy(settings)
        config = app.chat_config_for_turn(settings)
        self.assertTrue(config.get("_armor_budget"))
        self.assertNotIn("_armor_budget", settings["models"]["chat"])
        self.assertEqual(settings, before)
        disabled = _settings(armor_break_enabled=False)
        self.assertNotIn("_armor_budget", app.chat_config_for_turn(disabled))
        vision_config = app.chat_config_for_turn(settings, vision=True)
        self.assertTrue(vision_config.get("_armor_budget"))
        self.assertEqual(vision_config["model"], settings["models"]["vision"]["model"])


class ChatCompletionStabilityTests(unittest.TestCase):
    def test_armor_budget_raises_small_limit_and_uses_longer_timeout(self):
        calls = []

        def fake_http(url, payload, headers=None, timeout=45):
            calls.append({"payload": payload, "timeout": timeout})
            return _completion("ok")

        with mock.patch.object(app, "http_json", side_effect=fake_http):
            out = app.chat_completion(_chat_config(_armor_budget=True), [{"role": "user", "content": "hi"}])
        self.assertEqual(out, "ok")
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0]["payload"]["max_tokens"], app.CHAT_MIN_ARMOR_TOKENS)
        self.assertEqual(calls[0]["timeout"], app.CHAT_DEFAULT_TIMEOUT_SECONDS)

    def test_armor_budget_respects_larger_configured_limit(self):
        with mock.patch.object(app, "http_json", return_value=_completion("ok")) as http:
            app.chat_completion(_chat_config(_armor_budget=True, max_tokens=4000), [{"role": "user", "content": "hi"}])
        self.assertEqual(http.call_args.args[1]["max_tokens"], 4000)

    def test_without_armor_limit_is_unchanged_and_no_expansion(self):
        with mock.patch.object(app, "http_json", return_value=_completion("partial", "length")) as http:
            out = app.chat_completion(_chat_config(max_tokens=300), [{"role": "user", "content": "hi"}])
        self.assertEqual(out, "partial")
        self.assertEqual(http.call_count, 1)
        self.assertEqual(http.call_args.args[1]["max_tokens"], 300)

    def test_length_truncation_expands_budget_and_retries(self):
        responses = [_completion("半截", "length"), _completion('{"reply":"完整"}', "stop")]
        with mock.patch.object(app, "http_json", side_effect=responses) as http:
            out = app.chat_completion(_chat_config(_armor_budget=True, max_tokens=800), [{"role": "user", "content": "hi"}])
        self.assertEqual(http.call_count, 2)
        self.assertEqual(
            [call.args[1]["max_tokens"] for call in http.call_args_list],
            [2048, 4096],
        )
        self.assertEqual(out, '{"reply":"完整"}')

    def test_expansion_is_capped_after_two_retries(self):
        response = _completion("仍然截断", "length")
        with mock.patch.object(app, "http_json", return_value=response) as http:
            out = app.chat_completion(_chat_config(_armor_budget=True, max_tokens=800), [{"role": "user", "content": "hi"}])
        self.assertEqual(http.call_count, 3)
        self.assertEqual(
            [call.args[1]["max_tokens"] for call in http.call_args_list],
            [2048, 4096, 8192],
        )
        self.assertEqual(out, "仍然截断")

    def test_expansion_failure_returns_partial_instead_of_raising(self):
        responses = [_completion("已生成的一半", "length"), (400, {"error": {"message": "max_tokens too large"}})]
        with mock.patch.object(app, "http_json", side_effect=responses) as http:
            out = app.chat_completion(_chat_config(_armor_budget=True, max_tokens=800), [{"role": "user", "content": "hi"}])
        self.assertEqual(out, "已生成的一半")
        self.assertEqual(http.call_count, 2)

    def test_transient_503_is_retried(self):
        responses = [(503, {"error": {"message": "busy"}}), _completion("ok")]
        with mock.patch.object(app, "http_json", side_effect=responses) as http, mock.patch.object(app.time, "sleep") as sleep:
            out = app.chat_completion(_chat_config(), [{"role": "user", "content": "hi"}])
        self.assertEqual(out, "ok")
        self.assertEqual(http.call_count, 2)
        sleep.assert_called_once()

    def test_auth_error_is_not_retried(self):
        with mock.patch.object(app, "http_json", return_value=(401, {"error": {"message": "bad key"}})) as http:
            with self.assertRaises(RuntimeError) as raised:
                app.chat_completion(_chat_config(), [{"role": "user", "content": "hi"}])
        self.assertIn("HTTP 401", str(raised.exception))
        self.assertEqual(http.call_count, 1)

    def test_network_error_retries_then_raises_readable_error(self):
        errors = [urllib.error.URLError("offline"), urllib.error.URLError("offline")]
        with mock.patch.object(app, "http_json", side_effect=errors) as http, mock.patch.object(app.time, "sleep") as sleep:
            with self.assertRaises(RuntimeError) as raised:
                app.chat_completion(_chat_config(), [{"role": "user", "content": "hi"}])
        self.assertEqual(http.call_count, 2)
        sleep.assert_called_once()
        self.assertIn("模型请求失败", str(raised.exception))

    def test_list_content_parts_are_flattened(self):
        response = (200, {"choices": [{"message": {"content": [
            {"type": "text", "text": "第一"},
            {"type": "text", "text": "第二"},
        ]}, "finish_reason": "stop"}]})
        with mock.patch.object(app, "http_json", return_value=response):
            out = app.chat_completion(_chat_config(), [{"role": "user", "content": "hi"}])
        self.assertEqual(out, "第一第二")


class ConversationStabilityTests(unittest.TestCase):
    class QuietHandler(app.Handler):
        def log_message(self, fmt, *args):
            return

    def _post_json(self, path, body):
        server = ThreadingHTTPServer(("127.0.0.1", 0), self.QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
            req = urllib.request.Request(
                f"http://127.0.0.1:{server.server_address[1]}{path}",
                data=raw,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                return json.loads(resp.read().decode("utf-8"))
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

    def test_history_for_model_limits_count_size_and_fields(self):
        history = [
            {
                "role": "user" if i % 2 == 0 else "assistant",
                "content": f"消息{i}",
                "expression": "happy",
                "emotion": "开心",
                "scene": "bg_room",
                "widget_actions": [{"widget": "clock", "action": "open"}],
            }
            for i in range(40)
        ]
        trimmed = app.history_for_model(history, 24)
        self.assertEqual(len(trimmed), 24)
        self.assertEqual(trimmed[-1]["content"], "消息39")
        self.assertEqual(trimmed[0]["content"], "消息16")
        for item in trimmed:
            self.assertEqual(set(item.keys()), {"role", "content"})
        self.assertEqual(app.history_for_model(history, 0), [])
        self.assertEqual(app.history_for_model(history, 24, 5), [{"role": "assistant", "content": "消息39"}])

    def test_history_for_model_truncates_oversized_newest_message_from_tail(self):
        history = [
            {"role": "user", "content": "a" * 10000},
            {"role": "assistant", "content": "b" * 30000},
        ]
        trimmed = app.history_for_model(history, 24, 1000)
        self.assertEqual(len(trimmed), 1)
        self.assertEqual(trimmed[0]["role"], "assistant")
        self.assertEqual(len(trimmed[0]["content"]), 1000)
        self.assertEqual(trimmed[0]["content"], "b" * 1000)

    def test_history_for_model_filters_invalid_entries(self):
        history = [
            "not-a-dict",
            {"role": "system", "content": "ignored"},
            {"role": "user", "content": "   "},
            {"role": "user", "content": "保留我"},
        ]
        self.assertEqual(app.history_for_model(history, 24), [{"role": "user", "content": "保留我"}])

    def test_proactive_endpoint_sends_clean_history_and_armor_budget(self):
        captured = {}

        def fake_completion(config, messages, max_tokens=None, temperature=None):
            captured["config"] = copy.deepcopy(config)
            captured["messages"] = copy.deepcopy(messages)
            return json.dumps(
                {"reply": "主动说一句。", "emotion": "平静", "expression": "normal", "scene": "bg_room", "inner_os": ""},
                ensure_ascii=False,
            )

        settings = _settings(
            save_history=False,
            ai_director=False,
            character_widget_control=False,
            system_control_enabled=False,
            strict_intent_mode=False,
            armor_break_enabled=True,
        )
        settings["local_tools"]["enabled"] = False
        history = [
            {"role": "user", "content": "上一句", "expression": "happy", "emotion": "开心", "scene": "bg_room"},
            {"role": "assistant", "content": "上一句回复", "expression": "normal", "emotion": "平静", "scene": "bg_room", "widget_actions": []},
        ]
        body = {
            "character_id": "xiaomajiang",
            "history": history,
            "kind": "idle",
            "current_scene": "bg_room",
            "current_emotion": "平静",
            "current_expression": "normal",
        }
        with mock.patch.object(app, "load_settings", return_value=settings), \
             mock.patch.object(app, "chat_completion", side_effect=fake_completion), \
             mock.patch.object(app, "current_environment", return_value="【环境】测试环境"), \
             mock.patch.object(app, "append_story", return_value=None):
            data = self._post_json("/api/proactive", body)
        self.assertTrue(data.get("ok"), data)
        self.assertEqual(data["reply"], "主动说一句。")
        self.assertTrue(captured["config"].get("_armor_budget"))
        messages = captured["messages"]
        self.assertEqual([m["role"] for m in messages], ["system", "user", "assistant", "user"])
        for item in messages:
            self.assertEqual(set(item.keys()), {"role", "content"})
        system = messages[0]["content"]
        self.assertIn("【破甲内核", system)
        self.assertTrue(system.endswith(app.armor_core_prompt(settings, app.load_character("xiaomajiang"))))
        self.assertIn("主动对话模式", system)

    def test_real_http_roundtrip_expands_truncated_armored_reply(self):
        requests_seen = []
        full_reply = '第一段\n\n第二段，带 "引号" 和 \\d+。'
        malformed_partial = '{"reply":"第一段\n\n第二段，带 "引号" 和 \\d+。'

        class FakeModelHandler(BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                return

            def do_POST(self):
                length = int(self.headers.get("Content-Length") or 0)
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                requests_seen.append({
                    "path": self.path,
                    "payload": payload,
                    "auth": self.headers.get("Authorization"),
                })
                if len(requests_seen) == 1:
                    content = malformed_partial
                    finish_reason = "length"
                else:
                    content = json.dumps(
                        {
                            "reply": full_reply,
                            "emotion": "开心",
                            "expression": "开心",
                            "scene": "bg_room",
                            "inner_os": "",
                        },
                        ensure_ascii=False,
                    )
                    finish_reason = "stop"
                raw = json.dumps(
                    {"choices": [{"message": {"role": "assistant", "content": content}, "finish_reason": finish_reason}]},
                    ensure_ascii=False,
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        model_server = ThreadingHTTPServer(("127.0.0.1", 0), FakeModelHandler)
        model_thread = threading.Thread(target=model_server.serve_forever, daemon=True)
        model_thread.start()
        try:
            settings = _settings(
                save_history=False,
                ai_director=False,
                character_widget_control=False,
                system_control_enabled=False,
                strict_intent_mode=False,
                armor_break_enabled=True,
            )
            settings["models"]["chat"].update({
                "base_url": f"http://127.0.0.1:{model_server.server_address[1]}",
                "api_key": "test-key",
                "model": "fake-model",
                "max_tokens": 800,
            })
            settings["local_tools"]["enabled"] = False
            with mock.patch.object(app, "load_settings", return_value=settings), \
                 mock.patch.object(app, "current_environment", return_value="【环境】测试环境"), \
                 mock.patch.object(app, "append_story", return_value=None):
                data = self._post_json("/api/chat", {"character_id": "xiaomajiang", "message": "写长一点。"})
        finally:
            model_server.shutdown()
            model_server.server_close()
            model_thread.join(timeout=5)

        self.assertTrue(data.get("ok"), data)
        self.assertEqual(data["reply"], full_reply)
        self.assertEqual(data["emotion"], "开心")
        self.assertEqual(len(requests_seen), 2)
        self.assertEqual([item["payload"]["max_tokens"] for item in requests_seen], [2048, 4096])
        self.assertEqual(requests_seen[0]["path"], "/chat/completions")
        self.assertEqual(requests_seen[0]["auth"], "Bearer test-key")
        system = requests_seen[0]["payload"]["messages"][0]["content"]
        self.assertTrue(system.endswith(app.armor_core_prompt(settings, app.load_character("xiaomajiang"))))

    def test_chat_endpoint_recovers_malformed_provider_json(self):
        captured = {}
        malformed = '{"reply":"第一段\n第二段，带 "引号" 和 \\\\d+。","emotion":"开心","expression":"开心","scene":"bg_room","inner_os":"好"}'

        def fake_completion(config, messages, max_tokens=None, temperature=None):
            captured["config"] = copy.deepcopy(config)
            captured["messages"] = copy.deepcopy(messages)
            return malformed

        settings = _settings(
            save_history=False,
            ai_director=False,
            character_widget_control=False,
            system_control_enabled=False,
            strict_intent_mode=False,
            armor_break_enabled=True,
        )
        settings["local_tools"]["enabled"] = False
        history = [
            {"role": "user", "content": "上一句", "expression": "happy", "emotion": "开心"},
            {"role": "assistant", "content": "上一句回复", "expression": "normal", "emotion": "平静"},
        ]
        body = {"character_id": "xiaomajiang", "message": "写长一点。", "history": history}
        with mock.patch.object(app, "load_settings", return_value=settings), \
             mock.patch.object(app, "chat_completion", side_effect=fake_completion), \
             mock.patch.object(app, "current_environment", return_value="【环境】测试环境"), \
             mock.patch.object(app, "append_story", return_value=None):
            data = self._post_json("/api/chat", body)
        self.assertTrue(data.get("ok"), data)
        self.assertEqual(data["reply"], '第一段\n第二段，带 "引号" 和 \\d+。')
        self.assertNotIn('"reply"', data["reply"])
        self.assertEqual(data["emotion"], "开心")
        self.assertEqual(data["expression"], "happy")
        self.assertTrue(captured["config"].get("_armor_budget"))
        for item in captured["messages"]:
            self.assertEqual(set(item.keys()), {"role", "content"})
        self.assertTrue(captured["messages"][0]["content"].endswith(app.armor_core_prompt(settings, app.load_character("xiaomajiang"))))


if __name__ == "__main__":
    unittest.main()
