"""Stdlib-only smoke/unit tests for Poji launcher core.

Run from repository root:
    python -m unittest discover -s tests -v
"""
from __future__ import annotations

import copy
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app  # noqa: E402


# --- shared fixtures ---------------------------------------------------------

def _condition(**overrides):
    base = {
        "type": "always", "value": "", "name": "", "op": ">=", "compare": "1",
        "not": False, "logic": "", "second": None,
    }
    base.update(overrides)
    return base


def _probe_character(blocks):
    return {
        "id": "probe", "name": "探针", "subtitle": "test",
        "advanced": {
            "enabled": True, "edit_mode": True,
            "variables": {"score": 0, "flag": "ok"}, "state": {},
            "blocks": blocks,
        },
        "backgrounds": [{"id": "bg", "name": "bg"}],
    }


def _run(blocks, event="manual", **ctx):
    char = _probe_character(blocks)
    context = {
        "message": "今天天气怎么样", "target_name": "探针", "target_id": "probe",
        "location_label": "测试地点", "weather": {"temp": "10", "text": "多云"},
        "event": event,
    }
    context.update(ctx)
    return app.run_advanced_program(char, event, context, app.load_settings())


# --- scene query detection ---------------------------------------------------

class SceneQueryTests(unittest.TestCase):
    def test_explicit_scene_commands(self):
        self.assertEqual(app.infer_scene_query("换到雨夜街道"), "雨夜街道")
        self.assertEqual(app.infer_scene_query("换个场景：秋日公园"), "秋日公园")
        self.assertEqual(app.infer_scene_query("帮我把背景改成海边"), "海边")

    def test_image_generation_requests(self):
        self.assertEqual(app.infer_scene_query("画一张雨夜街道的图"), "雨夜街道")
        self.assertEqual(app.infer_scene_query("生成一张海边背景"), "海边")
        self.assertEqual(app.infer_scene_query("帮我画一张秋日公园的图片"), "秋日公园")

    def test_no_false_positives(self):
        self.assertEqual(app.infer_scene_query("今天天气不错"), "")
        self.assertEqual(app.infer_scene_query("换衣服"), "")
        self.assertEqual(app.infer_scene_query("画一张图"), "")


# --- image generation endpoint normalisation --------------------------------

class ImagegenEndpointTests(unittest.TestCase):
    def test_base_and_full_endpoint(self):
        self.assertEqual(
            app.imagegen_endpoint("https://token.sensenova.cn/v1"),
            "https://token.sensenova.cn/v1/images/generations",
        )
        self.assertEqual(
            app.imagegen_endpoint("https://token.sensenova.cn/v1/images/generations"),
            "https://token.sensenova.cn/v1/images/generations",
        )
        self.assertEqual(
            app.imagegen_endpoint("https://api.openai.com/v1/images/"),
            "https://api.openai.com/v1/images/generations",
        )
        self.assertEqual(app.imagegen_endpoint(""), "")

    def test_scene_fallback_marker_shape(self):
        # prepare_auto_scene returns crawler fields; a failed AI call should set
        # scene_fallback=search. Avoid network here: only assert source contract
        # in the imagegen helper's exception hierarchy.
        self.assertTrue(issubclass(app.ImagegenConfigError, ValueError))


# --- advanced block engine ---------------------------------------------------

class AdvancedEngineTests(unittest.TestCase):
    def test_variables_logic_and_stop(self):
        blocks = [{
            "id": "e", "type": "event_manual", "children": [
                {"id": "s1", "type": "state_set", "name": "score", "value": "1"},
                {"id": "s2", "type": "state_change", "name": "score", "value": "2"},
                {"id": "r", "type": "control_repeat", "times": 3, "children": [
                    {"id": "s3", "type": "state_change", "name": "score", "value": "1"},
                ]},
                {"id": "if1", "type": "control_if",
                 "condition": _condition(type="variable_compare", name="score", op=">=", compare="3"),
                 "children": [{"id": "say1", "type": "action_say", "text": "score={{var:score}}"}]},
                {"id": "if2", "type": "control_if_else",
                 "condition": _condition(type="message_contains", value="天气"),
                 "children": [
                     {"id": "say2", "type": "action_say", "text": "matched"},
                     {"id": "stop", "type": "control_stop"},
                 ],
                 "else_children": [{"id": "say3", "type": "action_say", "text": "else"}]},
                {"id": "say4", "type": "action_say", "text": "after-stop"},
            ],
        }]
        result = _run(blocks)
        self.assertTrue(result["triggered"])
        self.assertEqual(result["variables"]["score"], 6)
        self.assertEqual(result["say"], ["score=6", "matched"])
        self.assertNotIn("after-stop", result["say"])

    def test_sensing_and_result(self):
        blocks = [{
            "id": "e", "type": "event_manual", "children": [
                {"id": "i1", "type": "control_if",
                 "condition": _condition(type="message_contains", value="天气", logic="or",
                                         second={"type": "variable_compare", "name": "score", "op": ">=", "compare": "1", "not": False}),
                 "children": [{"id": "s1", "type": "action_say", "text": "or-ok"}]},
                {"id": "i2", "type": "control_if",
                 "condition": _condition(type="weather_contains", value="多云"),
                 "children": [{"id": "s2", "type": "action_say", "text": "weather-ok"}]},
                {"id": "i3", "type": "control_if",
                 "condition": _condition(type="location_contains", value="测试"),
                 "children": [{"id": "s3", "type": "action_say", "text": "loc-ok"}]},
                {"id": "i4", "type": "control_if",
                 "condition": _condition(type="target_is", value="探针"),
                 "children": [{"id": "s4", "type": "action_say", "text": "target-ok"}]},
                {"id": "i5", "type": "control_if",
                 "condition": _condition(**{"type": "message_contains", "value": "天气", "not": True}),
                 "children": [{"id": "s5", "type": "action_say", "text": "not-bad"}]},
            ],
        }]
        result = _run(blocks)
        self.assertEqual(result["say"], ["or-ok", "weather-ok", "loc-ok", "target-ok"])

    def test_role_loaded_event(self):
        result = _run([{"id": "e", "type": "event_load", "children": [
            {"id": "s", "type": "action_say", "text": "loaded"},
        ]}], event="role_loaded")
        self.assertTrue(result["triggered"])
        self.assertEqual(result["say"], ["loaded"])


# --- character normalisation / demo assets ----------------------------------

class DemoDataTests(unittest.TestCase):
    def test_demo_characters_load(self):
        for cid in ("xia", "xiaoyi"):
            char = app.load_character(cid)
            self.assertIsNotNone(char, cid)
            self.assertTrue(char["id"])
            self.assertTrue(char["expressions"], cid)
            self.assertTrue(char["backgrounds"], cid)
            self.assertIn("advanced", char)

    def test_advanced_defaults(self):
        char = {}
        app.normalize_advanced(char)
        self.assertEqual(char["advanced"]["enabled"], False)
        self.assertEqual(char["advanced"]["edit_mode"], True)
        self.assertEqual(char["advanced"]["blocks"], [])

    def test_normalize_blocks_sanitises_condition(self):
        char = {"advanced": {"blocks": [{"id": "e", "type": "event_manual", "children": [
            {"id": "i", "type": "control_if", "condition": {"type": "bogus", "logic": "xor"}, "children": []},
        ]}]}}
        app.normalize_advanced(char)
        cond = char["advanced"]["blocks"][0]["children"][0]["condition"]
        self.assertIn(cond["type"], app.ADVANCED_CONDITION_TYPES)
        self.assertNotEqual(cond["logic"], "xor")


if __name__ == "__main__":
    unittest.main()
