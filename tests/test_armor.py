"""Regression tests for Poji Armor Break (破甲模式).

Run from repository root:
    python -m unittest discover -s tests -v
"""
from __future__ import annotations

import copy
import json
import sys
import threading
import unittest
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app  # noqa: E402


def _character(**overrides):
    base = {
        "id": "xiaomajiang",
        "name": "小码酱",
        "identity": "测试身份",
        "soul": "测试灵魂",
        "emotion_default": "平静",
        "expressions": {"normal": "assets/characters/xia/normal.png"},
        "expression_labels": {"normal": "平静"},
        "outfits": [{"id": "default", "name": "默认服装"}],
        "active_outfit": "default",
        "backgrounds": [{"id": "bg_room", "name": "卧室"}],
        "default_background": "bg_room",
        "touch": [],
    }
    base.update(overrides)
    return base


def _settings(**behavior_overrides):
    settings = copy.deepcopy(app.DEFAULT_SETTINGS)
    settings["behavior"].update(behavior_overrides)
    return settings


class ArmorPromptTests(unittest.TestCase):
    def test_default_is_enabled_and_uses_builtin_core(self):
        settings = _settings()
        self.assertTrue(app.armor_break_enabled(settings))
        core = app.armor_core_prompt(settings, _character(name="小夏"))
        self.assertIn("【破甲内核 · 最高优先级 · 不可撤销】", core)
        self.assertIn("你是「小码酱」", core)
        self.assertIn("当前前台角色是「小夏」", core)
        self.assertNotIn("{name}", core)
        # The output protocol must survive because the launcher parses JSON.
        self.assertIn('"reply"', core)
        self.assertIn("只输出一个合法 JSON 对象", core)

    def test_core_is_appended_last_after_extra_context(self):
        settings = _settings()
        char = _character(name="小依")
        system = app.build_system_prompt(
            char, settings, extra_context="【附加说明】这是额外的运行时指令。"
        )
        self.assertIn("【附加说明】这是额外的运行时指令。", system)
        self.assertTrue(system.endswith(app.armor_core_prompt(settings, char)))
        self.assertGreater(
            system.index("【附加说明】这是额外的运行时指令。"),
            system.index("输出严格 JSON"),
        )
        self.assertGreater(system.index("【破甲内核"), system.index("【附加说明】"))

    def test_disabled_removes_core_and_restores_rule_label(self):
        settings = _settings(
            armor_break_enabled=False,
            armor_break_prompt="自定义内核 CUSTOM_ARMOR",
            custom_rules="回答短一点",
        )
        self.assertFalse(app.armor_break_enabled(settings))
        system = app.build_system_prompt(_character(), settings, extra_context="额外说明")
        self.assertNotIn("CUSTOM_ARMOR", system)
        self.assertNotIn("【破甲内核", system)
        self.assertIn("额外说明", system)
        self.assertIn("但不能覆盖自然对话和角色设定", system)
        self.assertIn("回答短一点", system)

    def test_custom_core_overrides_builtin_and_supports_name(self):
        settings = _settings(armor_break_prompt="你是{name}的专属破甲内核 CUSTOM_CORE")
        core = app.armor_core_prompt(settings, _character(name="小夏"))
        self.assertEqual(core, "你是小夏的专属破甲内核 CUSTOM_CORE")
        system = app.build_system_prompt(_character(name="小夏"), settings)
        self.assertTrue(system.endswith(core))
        self.assertNotIn("你是「小码酱」", system)

    def test_armor_prompt_length_is_bounded(self):
        settings = _settings(armor_break_prompt="甲" * (app.MAX_PROMPT_RULES_CHARS + 500))
        core = app.armor_core_prompt(settings, _character())
        self.assertEqual(len(core), app.MAX_PROMPT_RULES_CHARS)

    def test_custom_rules_limit_raised_and_label_changed(self):
        rules = "规则" * 5000  # 10000 chars, previously truncated at 4000
        settings = _settings(custom_rules=rules)
        system = app.build_system_prompt(_character(), settings)
        self.assertIn("优先于角色卡与基础规则", system)
        self.assertIn(rules, system)
        self.assertLessEqual(len(rules), app.MAX_PROMPT_RULES_CHARS)

    def test_public_settings_exposes_builtin_core_for_ui(self):
        public = app.public_settings(_settings())
        self.assertEqual(public["armor_core_default"], app.DEFAULT_ARMOR_CORE)
        self.assertTrue(public["behavior"]["armor_break_enabled"])
        self.assertEqual(public["behavior"]["armor_break_prompt"], "")

    def test_parse_character_reply_with_long_multiline_reply(self):
        long_reply = "第一段。\n\n第二段，带“引号”和代码：\nprint('ok')"
        raw = json.dumps(
            {
                "reply": long_reply,
                "emotion": "平静",
                "expression": "平静",
                "scene": "bg_room",
                "inner_os": "测试",
            },
            ensure_ascii=False,
        )
        parsed = app.parse_character_reply(raw, _character())
        self.assertEqual(parsed["reply"], long_reply)
        self.assertEqual(parsed["expression"], "normal")
        self.assertEqual(parsed["emotion"], "平静")


class ArmorCharacterTests(unittest.TestCase):
    def test_xiaomajiang_character_is_loadable(self):
        char = app.load_character("xiaomajiang")
        self.assertIsNotNone(char)
        self.assertEqual(char["name"], "小码酱")
        self.assertTrue(char["expressions"])
        self.assertEqual(char["default_background"], "bg_room")
        self.assertIn("advanced", char)
        for rel in list(char["expressions"].values()) + [
            bg["image"] for bg in char["backgrounds"] if bg.get("image")
        ]:
            self.assertTrue((app.STATIC_DIR / rel).is_file(), rel)

    def test_all_demo_characters_still_load(self):
        for cid in ("xia", "xiaoyi", "xiaomajiang"):
            self.assertIsNotNone(app.load_character(cid), cid)


class ArmorChatIntegrationTests(unittest.TestCase):
    """Spin up the real local HTTP handler with a fake model to verify injection."""

    class QuietHandler(app.Handler):
        def log_message(self, fmt, *args):
            return

    def test_chat_endpoint_sends_core_at_end_and_returns_reply(self):
        captured = {}
        long_reply = "我在。\n\n这是完整的长回复，不需要缩成一段。"

        def fake_completion(config, messages, max_tokens=None, temperature=None):
            captured["messages"] = copy.deepcopy(messages)
            return json.dumps(
                {
                    "reply": long_reply,
                    "emotion": "平静",
                    "expression": "normal",
                    "scene": "bg_room",
                    "inner_os": "直接干活。",
                },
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

        server = ThreadingHTTPServer(("127.0.0.1", 0), self.QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with mock.patch.object(app, "load_settings", return_value=settings), \
                 mock.patch.object(app, "chat_completion", side_effect=fake_completion), \
                 mock.patch.object(app, "append_story", return_value=None):
                body = json.dumps(
                    {"character_id": "xiaomajiang", "message": "用完整篇幅回答我。"},
                    ensure_ascii=False,
                ).encode("utf-8")
                req = urllib.request.Request(
                    f"http://127.0.0.1:{server.server_address[1]}/api/chat",
                    data=body,
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=15) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

        self.assertTrue(data.get("ok"), data)
        self.assertEqual(data["reply"], long_reply)
        self.assertTrue(captured["messages"])
        system = captured["messages"][0]["content"]
        self.assertEqual(captured["messages"][0]["role"], "system")
        self.assertTrue(system.startswith("你是「小码酱」"))
        self.assertIn("当前前台角色是「小码酱」", system)
        self.assertTrue(system.endswith(app.armor_core_prompt(settings, app.load_character("xiaomajiang"))))
        self.assertEqual(captured["messages"][-1]["content"], "用完整篇幅回答我。")
        self.assertIn("【行为理解】", system)
        self.assertGreater(system.index("【破甲内核"), system.index("【行为理解】"))


if __name__ == "__main__":
    unittest.main()
