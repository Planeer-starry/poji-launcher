"""Regression tests for the MIDI music and World TV widgets."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app  # noqa: E402


class MidiRequestTests(unittest.TestCase):
    def setUp(self):
        self.settings = app.load_settings()

    def infer(self, text):
        return app.infer_widget_actions({}, text, {"widget_state": {}}, self.settings)

    def test_open_close_midi(self):
        self.assertIn({"widget": "midi", "action": "open"}, self.infer("打开 MIDI 音乐"))
        self.assertIn({"widget": "midi", "action": "close"}, self.infer("关闭 MIDI"))

    def test_compose_parses_style_tempo_key_bars_and_presets(self):
        actions = self.infer("编一段 8 小节 citypop，110 BPM，C 大调，用 JV-1080 和 TR-808")
        compose = next(a for a in actions if a["widget"] == "midi" and a["action"] == "compose")
        self.assertEqual(compose["style"], "citypop")
        self.assertEqual(compose["tempo"], 110)
        self.assertEqual(compose["key"], "C")
        self.assertEqual(compose["mode"], "major")
        self.assertEqual(compose["bars"], 8)
        self.assertIn("jv_fantasia", compose["instruments"])
        self.assertIn("tr808", compose["instruments"])

    def test_compose_minor_and_roland_palette(self):
        actions = self.infer("来一首 A 小调 synthwave，120bpm，12小节，用罗兰音色")
        compose = next(a for a in actions if a["widget"] == "midi" and a["action"] == "compose")
        self.assertEqual(compose["style"], "synthwave")
        self.assertEqual(compose["key"], "A")
        self.assertEqual(compose["mode"], "minor")
        self.assertEqual(compose["bars"], 12)
        self.assertIn("tr707", compose["instruments"])
        self.assertIn("jupiter_pad", compose["instruments"])
        self.assertIn("sh101_lead", compose["instruments"])

    def test_postpunk_style_and_roland_palette(self):
        actions = self.infer("编一段 8 小节后朋克，136 BPM，A 小调，用罗兰音色")
        compose = next(a for a in actions if a["widget"] == "midi" and a["action"] == "compose")
        self.assertEqual(compose["style"], "postpunk")
        self.assertEqual(compose["tempo"], 136)
        self.assertEqual(compose["key"], "A")
        self.assertEqual(compose["mode"], "minor")
        self.assertIn("jc120_chorus", compose["instruments"])
        self.assertIn("juno_bass", compose["instruments"])
        self.assertIn("tr606", compose["instruments"])
        self.assertIn("jupiter_pad", compose["instruments"])

    def test_postpunk_specific_guitar_and_drum_machine(self):
        actions = self.infer("来一段 120 BPM 的 post-punk，用 JC-120 合唱吉他和 TR-606")
        compose = next(a for a in actions if a["widget"] == "midi" and a["action"] == "compose")
        self.assertEqual(compose["style"], "postpunk")
        self.assertIn("jc120_chorus", compose["instruments"])
        self.assertIn("tr606", compose["instruments"])

    def test_casual_postpunk_phrases(self):
        for text in ("来点后朋克", "放一首后朋克", "整一段后朋克", "来段暗潮"):
            actions = self.infer(text)
            compose = next((a for a in actions if a["widget"] == "midi" and a["action"] == "compose"), None)
            self.assertIsNotNone(compose, text)
            self.assertEqual(compose["style"], "postpunk", text)

    def test_plain_chat_does_not_compose(self):
        self.assertEqual(self.infer("写一首诗吧"), [])
        self.assertEqual(self.infer("今天天气怎么样"), [])

    def test_transport_and_stop_do_not_create_new_song(self):
        self.assertIn({"widget": "midi", "action": "play"}, self.infer("播放 MIDI"))
        self.assertIn({"widget": "midi", "action": "pause"}, self.infer("暂停 MIDI"))
        stopped = self.infer("停止编曲")
        self.assertIn({"widget": "midi", "action": "stop"}, stopped)
        self.assertNotIn("compose", [a["action"] for a in stopped if a["widget"] == "midi"])

    def test_preset_change_command(self):
        actions = self.infer("换成 Juno 音色")
        self.assertIn({"widget": "midi", "action": "set_preset", "preset": "juno_pad"}, actions)


class MidiNormalizeTests(unittest.TestCase):
    def test_compose_fields_are_bounded_and_filtered(self):
        raw = [{
            "widget": "midi", "action": "compose", "style": "synthwave", "tempo": 999,
            "key": "Db", "mode": "minor", "bars": 99,
            "instruments": ["tr808", "bogus", "jv_fantasia", "jv_fantasia"],
            "seed": -5, "title": "测试",
        }]
        clean = app.normalize_widget_actions(raw)
        self.assertEqual(len(clean), 1)
        c = clean[0]
        self.assertEqual(c["style"], "synthwave")
        self.assertEqual(c["tempo"], 220)
        self.assertEqual(c["key"], "C#")
        self.assertEqual(c["mode"], "minor")
        self.assertEqual(c["bars"], 32)
        self.assertEqual(c["instruments"], ["tr808", "jv_fantasia"])
        self.assertEqual(c["seed"], 0)
        self.assertEqual(c["title"], "测试")

    def test_invalid_compose_fields_fall_back_safely(self):
        clean = app.normalize_widget_actions([{"widget": "midi", "action": "compose", "style": "polka", "tempo": "fast", "bars": 0}])
        self.assertEqual(clean[0]["widget"], "midi")
        self.assertEqual(clean[0]["action"], "compose")
        self.assertNotIn("style", clean[0])
        self.assertNotIn("tempo", clean[0])

    def test_set_preset_validation(self):
        self.assertEqual(app.normalize_widget_actions([{"widget": "midi", "action": "set_preset", "preset": "jv_choir"}])[0]["preset"], "jv_choir")
        self.assertEqual(app.normalize_widget_actions([{"widget": "midi", "action": "set_preset", "preset": "nope"}]), [])


class TvCatalogTests(unittest.TestCase):
    def test_catalog_has_multiple_countries_and_unique_ids(self):
        channels = app.tv_catalog()
        self.assertGreaterEqual(len(channels), 25)
        self.assertGreaterEqual(len({c.get("country") for c in channels}), 20)
        ids = [c["id"] for c in channels]
        self.assertEqual(len(ids), len(set(ids)))
        for c in channels:
            self.assertTrue(str(c.get("name") or "").strip())
            self.assertTrue(c.get("urls"))
            for url in c["urls"]:
                self.assertTrue(url.startswith(("http://", "https://")))

    def test_catalog_file_is_valid_json(self):
        data = json.loads((ROOT / "static" / "assets" / "tv" / "channels.json").read_text(encoding="utf-8"))
        self.assertIn("channels", data)
        self.assertTrue(data.get("source"))


class TvInferenceTests(unittest.TestCase):
    def setUp(self):
        self.settings = app.load_settings()

    def infer(self, text):
        return app.infer_widget_actions({}, text, {"widget_state": {}}, self.settings)

    def test_open_and_close(self):
        self.assertIn({"widget": "tv", "action": "open"}, self.infer("打开电视台"))
        self.assertIn({"widget": "tv", "action": "close"}, self.infer("关掉电视"))

    def test_channel_by_name_alias_or_country(self):
        a = self.infer("换到 NHK World")
        tune = next(x for x in a if x["widget"] == "tv" and x["action"] == "tune")
        self.assertEqual(tune["name"], "NHK World Japan")
        a = self.infer("看 BBC 新闻")
        tune = next(x for x in a if x["widget"] == "tv" and x["action"] == "tune")
        self.assertEqual(tune["name"], "BBC News")
        a = self.infer("看法国24")
        tune = next(x for x in a if x["widget"] == "tv" and x["action"] == "tune")
        self.assertEqual(tune["name"], "France 24 English")
        a = self.infer("看日本的电视")
        tune = next(x for x in a if x["widget"] == "tv" and x["action"] == "tune")
        self.assertEqual(tune["name"], "NHK World Japan")

    def test_next_prev_and_pause(self):
        nxt = self.infer("下一个台")
        self.assertIn({"widget": "tv", "action": "next"}, nxt)
        prev = self.infer("上一个台")
        self.assertIn({"widget": "tv", "action": "prev"}, prev)
        pause = self.infer("暂停电视")
        self.assertIn({"widget": "tv", "action": "pause"}, pause)

    def test_tune_normalization(self):
        clean = app.normalize_widget_actions([
            {"widget": "tv", "action": "tune", "name": "BBC News"},
            {"widget": "tv", "action": "tune", "id": "france24-en"},
            {"widget": "tv", "action": "tune", "country": "日本"},
            {"widget": "tv", "action": "tune"},
        ])
        self.assertEqual(len(clean), 3)
        self.assertEqual(clean[0]["name"], "BBC News")
        self.assertEqual(clean[1]["id"], "france24-en")
        self.assertEqual(clean[2]["country"], "日本")


class TvProxyTests(unittest.TestCase):
    def test_rewrite_manifest_proxies_uris(self):
        text = (
            "#EXTM3U\n"
            '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n'
            "#EXT-X-STREAM-INF:BANDWIDTH=1\n"
            "low/master.m3u8\n"
            "#EXTINF:4,\n"
            "/abs/seg.ts?x=1\n"
        )
        out = app.tv_rewrite_manifest(text, "https://example.com/live/master.m3u8")
        self.assertIn("URI=\"/api/tv/proxy?url=", out)
        self.assertIn("https%3A%2F%2Fexample.com%2Flive%2Fkey.bin", out)
        self.assertIn("https%3A%2F%2Fexample.com%2Flive%2Flow%2Fmaster.m3u8", out)
        self.assertIn("https%3A%2F%2Fexample.com%2Fabs%2Fseg.ts%3Fx%3D1", out)

    def test_blocked_urls(self):
        for bad in ("", "file:///etc/passwd", "http://127.0.0.1/x", "http://localhost/x", "http://10.0.0.2/x", "http://[::1]/x", "http://192.168.1.3/x"):
            self.assertTrue(app.tv_url_blocked(bad), bad)
        self.assertFalse(app.tv_url_blocked("https://example.com/live.m3u8"))

    def test_public_proxy_target_roundtrip(self):
        url = "https://example.com/live/a.m3u8?x=1&y=2"
        target = app.tv_proxy_target(url)
        self.assertTrue(target.startswith("/api/tv/proxy?url="))
        encoded = target.split("url=", 1)[1]
        self.assertEqual(urllib.parse.unquote(encoded), url)


class WidgetPromptTests(unittest.TestCase):
    def test_prompt_has_midi_tv_state_and_actions(self):
        settings = app.load_settings()
        state = {
            "open": {"midi": True, "tv": True},
            "midi": {
                "loaded": True, "name": "测试曲", "tempo": 112, "timeSignature": "4/4",
                "key": "C major", "duration": 32, "noteCount": 120, "source": "compose",
                "composition": {"style": "citypop", "bars": 8}, "instruments": ["jv_fantasia", "tr808"],
                "playing": False,
                "tracks": [{"name": "主旋律", "presetName": "JV-1080", "notes": 40}],
            },
            "tv": {"current": {"name": "NHK World Japan", "country_name": "日本", "category": "综合"}, "playing": True},
        }
        block = app.widget_prompt_block(settings, state)
        self.assertIn("MIDI 音乐小组件", block)
        self.assertIn("测试曲", block)
        self.assertIn("NHK World Japan", block)
        self.assertIn('"widget":"midi","action":"compose"', block)
        self.assertIn('"widget":"tv","action":"tune"', block)
        self.assertIn("France 24 English", block)

    def test_prompt_lists_widget_control_switch(self):
        settings = app.load_settings()
        settings["behavior"]["character_widget_control"] = False
        self.assertEqual(app.widget_prompt_block(settings, {"open": {"midi": True}}), "")

    def test_chat_merge_keeps_explicit_compose(self):
        # Simulate a model that forgot to emit any widget_actions; explicit
        # inference should still produce the compose action.
        settings = app.load_settings()
        explicit = app.infer_widget_actions({}, "编一段 8 小节 jazz，96 BPM，用罗兰音色", {"widget_state": {}}, settings)
        merged = app.merge_widget_actions([], explicit)
        self.assertTrue(any(a.get("action") == "compose" for a in merged))
        self.assertTrue(any(a.get("widget") == "midi" for a in merged))

    def test_midi_action_whitelist(self):
        self.assertIn("compose", app.WIDGET_ACTIONS["midi"])
        self.assertIn("set_preset", app.WIDGET_ACTIONS["midi"])
        self.assertIn("tune", app.WIDGET_ACTIONS["tv"])
        self.assertIn("next", app.WIDGET_ACTIONS["tv"])
        self.assertIn("postpunk", app.MIDI_STYLES)
        for preset in ("jc120_chorus", "jc120_muted", "od_guitar", "jupiter_pad", "jupiter_brass", "sh101_bass", "sh101_lead", "juno_bass", "cr78", "tr606", "tr707"):
            self.assertIn(preset, app.MIDI_PRESETS)


class RadioCatalogTests(unittest.TestCase):
    def test_catalog_has_curated_stations_countries_and_tags(self):
        data = app.radio_catalog()
        stations = data.get("stations") or []
        countries = data.get("countries") or []
        tags = data.get("tags") or []
        self.assertGreaterEqual(len(stations), 15)
        self.assertGreaterEqual(len(countries), 20)
        self.assertGreaterEqual(len(tags), 15)
        self.assertEqual(len({s["id"] for s in stations}), len(stations))
        self.assertEqual(len({c["code"] for c in countries}), len(countries))
        for station in stations:
            self.assertTrue(station["url"].startswith(("http://", "https://")))
            self.assertTrue(station.get("country"))
            self.assertTrue(app.radio_find_country(station["country"]))

    def test_query_interpretation_for_country_tag_and_name(self):
        self.assertEqual(app.radio_find_country("日本")["code"], "JP")
        self.assertEqual(app.radio_find_country("uk")["code"], "GB")
        self.assertEqual(app.radio_find_country("美国")["code"], "US")
        self.assertEqual(app.radio_find_tag("爵士")["id"], "jazz")
        self.assertEqual(app.radio_find_tag("古典")["id"], "classical")
        self.assertEqual(app._radio_interpret("日本", "", "")["country"], "JP")
        self.assertEqual(app._radio_interpret("爵士", "", "")["tag"], "jazz")
        self.assertEqual(app._radio_interpret("BBC", "", "")["name"], "BBC")
        self.assertEqual(app._radio_interpret("BBC 电台", "", "")["name"], "BBC")
        self.assertEqual(app._radio_interpret("世界", "", "")["name"], "")
        self.assertEqual(app._radio_interpret("", "FR", "jazz"), {"name": "", "country": "FR", "tag": "jazz"})

    def test_curated_search_needs_no_network(self):
        result = app.radio_search_stations("", "", "", 24)
        self.assertTrue(result["ok"])
        self.assertEqual(result["source"], "curated")
        self.assertGreaterEqual(len(result["stations"]), 15)
        first = result["stations"][0]
        self.assertEqual(first["source"], "curated")
        self.assertIn("name", first)
        self.assertIn("country_name", first)
        self.assertIn("flag", first)

    def test_radio_api_failure_falls_back_to_local(self):
        with mock.patch.object(app, "_radio_fetch_api", side_effect=RuntimeError("offline for test")):
            result = app.radio_search_stations("BBC", "", "", 8)
        self.assertTrue(result["ok"])
        self.assertEqual(result["source"], "local-fallback")
        self.assertIn("BBC World Service", [s["name"] for s in result["stations"]])
        self.assertTrue(result["notice"])

    def test_api_station_filtering(self):
        base = {
            "name": "Test FM", "url_resolved": "https://example.com/live.mp3",
            "countrycode": "JP", "country": "Japan", "tags": "jazz, chill",
            "codec": "MP3", "bitrate": "128", "stationuuid": "abc", "votes": 3,
        }
        station = app._radio_public_api_station(base, app.radio_country_map())
        self.assertIsNotNone(station)
        self.assertEqual(station["country"], "JP")
        self.assertEqual(station["country_name"], "日本")
        self.assertTrue(station["flag"])
        self.assertEqual(station["tags"], ["jazz", "chill"])
        self.assertIsNone(app._radio_public_api_station({**base, "url_resolved": "https://example.com/live.m3u8"}, app.radio_country_map()))
        self.assertIsNone(app._radio_public_api_station({**base, "codec": "HLS"}, app.radio_country_map()))
        self.assertIsNone(app._radio_public_api_station({**base, "url_resolved": "http://127.0.0.1/live.mp3"}, app.radio_country_map()))


class RadioInferenceTests(unittest.TestCase):
    def setUp(self):
        self.settings = app.load_settings()

    def infer(self, text):
        return app.infer_widget_actions({}, text, {"widget_state": {}}, self.settings)

    def test_open_search_and_play(self):
        actions = self.infer("搜索日本电台")
        self.assertIn({"widget": "radio", "action": "open"}, actions)
        search = next(a for a in actions if a.get("widget") == "radio" and a.get("action") == "search")
        self.assertEqual(search["query"], "日本")
        self.assertFalse(search["autoplay"])
        self.assertFalse(any(a.get("widget") in ("browser", "tv", "midi") for a in actions))

        actions = self.infer("播放 BBC 电台")
        search = next(a for a in actions if a.get("widget") == "radio" and a.get("action") == "search")
        self.assertEqual(search["query"], "BBC")
        self.assertTrue(search["autoplay"])
        self.assertFalse(any(a.get("widget") in ("browser", "tv", "midi", "audio") for a in actions))

    def test_radio_phrase_not_midi_or_tv(self):
        actions = self.infer("来点爵士电台")
        self.assertTrue(any(a.get("widget") == "radio" and a.get("action") == "search" for a in actions))
        self.assertFalse(any(a.get("widget") in ("midi", "tv", "browser") for a in actions))
        actions = self.infer("搜索 NHK 频道")
        self.assertTrue(any(a.get("widget") == "tv" for a in actions))
        self.assertFalse(any(a.get("widget") == "browser" for a in actions))

    def test_next_prev_pause_close_and_open(self):
        actions = self.infer("换一个电台")
        self.assertTrue(any(a.get("widget") == "radio" and a.get("action") == "next" for a in actions))
        actions = self.infer("上一个电台")
        self.assertTrue(any(a.get("widget") == "radio" and a.get("action") == "prev" for a in actions))
        actions = self.infer("暂停电台")
        self.assertTrue(any(a.get("widget") == "radio" and a.get("action") == "pause" for a in actions))
        actions = self.infer("关闭电台")
        self.assertIn({"widget": "radio", "action": "close"}, actions)
        actions = self.infer("打开世界电台")
        self.assertTrue(any(a.get("widget") == "radio" and a.get("action") in ("open", "search") for a in actions))

    def test_radio_search_normalization(self):
        actions = app.normalize_widget_actions([
            {"widget": "radio", "action": "search", "query": "  BBC  ", "country": "GB", "tag": "news", "autoplay": True},
            {"widget": "radio", "action": "search", "query": "x" * 200},
        ])
        self.assertEqual(actions[0]["widget"], "radio")
        self.assertEqual(actions[0]["query"], "BBC")
        self.assertEqual(actions[0]["country"], "GB")
        self.assertEqual(actions[0]["tag"], "news")
        self.assertTrue(actions[0]["autoplay"])
        self.assertEqual(len(actions[1]["query"]), 80)
        self.assertIn("radio", app.WIDGET_ACTIONS)
        self.assertIn("search", app.WIDGET_ACTIONS["radio"])

    def test_prompt_has_radio_state_and_examples(self):
        settings = app.load_settings()
        state = {
            "open": {"radio": True},
            "radio": {"playing": True, "current": {"name": "Jazz24", "country_name": "美国", "codec": "MP3", "bitrate": 128}},
        }
        block = app.widget_prompt_block(settings, state)
        self.assertIn("电台小组件", block)
        self.assertIn("Jazz24", block)
        self.assertIn('"widget":"radio","action":"search"', block)
        self.assertIn("radio: open/close/play/pause/next/prev/search", block)


class SshBackendTests(unittest.TestCase):
    def test_parse_target_variants(self):
        self.assertEqual(app._ssh_parse_target({"host": "192.168.1.10"}), ("192.168.1.10", 22, "root"))
        self.assertEqual(app._ssh_parse_target({"host": "ubuntu@example.com"}), ("example.com", 22, "ubuntu"))
        self.assertEqual(app._ssh_parse_target({"host": "example.com:2222", "username": "me"}), ("example.com", 2222, "me"))
        self.assertEqual(app._ssh_parse_target({"host": "ssh://me@example.com:2200"}), ("example.com", 2200, "me"))
        self.assertEqual(app._ssh_parse_target({"host": "10.0.0.5", "port": "2022", "username": "ops"}), ("10.0.0.5", 2022, "ops"))
        with self.assertRaises(ValueError):
            app._ssh_parse_target({"host": "bad host with spaces"})
        with self.assertRaises(ValueError):
            app._ssh_parse_target({"host": "example.com", "port": 99999})
        with self.assertRaises(ValueError):
            app._ssh_parse_target({"host": ""})

    def test_missing_paramiko_returns_clear_error(self):
        with mock.patch.object(app, "_ssh_paramiko", return_value=None):
            result = app.ssh_connect({"host": "example.com"})
        self.assertFalse(result["ok"])
        self.assertEqual(result["code"], "missing_dependency")
        self.assertIn("paramiko", result["error"])

    def test_fingerprint_and_known_hosts_roundtrip(self):
        class FakeKey:
            def asbytes(self):
                return b"test-host-key"
        fp = app._ssh_fingerprint(FakeKey())
        self.assertTrue(fp.startswith("SHA256:"))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "known_hosts.json"
            old = app.SSH_KNOWN_HOSTS_PATH
            app.SSH_KNOWN_HOSTS_PATH = path
            try:
                app._ssh_known_hosts_save({"host:22": {"fingerprint": fp, "algorithm": "ssh-ed25519"}})
                loaded = app._ssh_known_hosts_load()
                self.assertEqual(loaded["host:22"]["fingerprint"], fp)
            finally:
                app.SSH_KNOWN_HOSTS_PATH = old

    def test_status_is_safe_and_disconnected_initially(self):
        status = app.ssh_status()
        self.assertTrue(status["ok"])
        self.assertIn("available", status)
        self.assertIn("connected", status)
        self.assertIn("info", status)
        self.assertNotIn("password", json.dumps(status))


class SshInferenceTests(unittest.TestCase):
    def setUp(self):
        self.settings = app.load_settings()

    def infer(self, text, ssh_connected=False):
        return app.infer_widget_actions({}, text, {"widget_state": {"ssh": {"connected": ssh_connected}}}, self.settings)

    def test_open_close_and_disconnect(self):
        self.assertTrue(any(a == {"widget": "ssh", "action": "open"} for a in self.infer("打开 SSH 小组件")))
        self.assertIn({"widget": "ssh", "action": "close"}, self.infer("关闭 SSH"))
        actions = self.infer("断开 SSH")
        self.assertTrue(any(a.get("widget") == "ssh" and a.get("action") == "disconnect" for a in actions))

    def test_connect_extracts_host_user_port(self):
        actions = self.infer("ssh 连到 root@192.168.1.10 端口 2222")
        connect = next(a for a in actions if a.get("widget") == "ssh" and a.get("action") == "connect")
        self.assertEqual(connect["host"], "192.168.1.10")
        self.assertEqual(connect["port"], 2222)
        self.assertEqual(connect["username"], "root")
        self.assertEqual(connect["auth_method"], "agent")
        self.assertNotIn("password", connect)
        actions = self.infer("ssh 连接 10.0.0.5 用户 ubuntu")
        connect = next(a for a in actions if a.get("widget") == "ssh" and a.get("action") == "connect")
        self.assertEqual(connect["host"], "10.0.0.5")
        self.assertEqual(connect["username"], "ubuntu")

    def test_role_can_login_with_password_and_run_followup(self):
        actions = self.infer("ssh 连接 127.0.0.1 端口 2222 用户 testuser 密码 testpass，然后执行 echo role-login")
        connect = next(a for a in actions if a.get("widget") == "ssh" and a.get("action") == "connect")
        self.assertEqual(connect["host"], "127.0.0.1")
        self.assertEqual(connect["port"], 2222)
        self.assertEqual(connect["username"], "testuser")
        self.assertEqual(connect["auth_method"], "password")
        self.assertEqual(connect["password"], "testpass")
        self.assertTrue(connect["auto_trust"])
        run = next(a for a in actions if a.get("widget") == "ssh" and a.get("action") == "run")
        self.assertEqual(run["command"], "echo role-login")

    def test_role_can_run_commands_after_login_without_saying_ssh(self):
        actions = self.infer("看看磁盘", ssh_connected=True)
        run = next(a for a in actions if a.get("widget") == "ssh" and a.get("action") == "run")
        self.assertEqual(run["command"], "df -h")
        self.assertFalse(any(a.get("widget") in ("browser", "midi", "radio", "tv") for a in actions))
        actions = self.infer("执行 uptime", ssh_connected=True)
        run = next(a for a in actions if a.get("widget") == "ssh" and a.get("action") == "run")
        self.assertEqual(run["command"], "uptime")
        actions = self.infer("看看进程", ssh_connected=True)
        run = next(a for a in actions if a.get("widget") == "ssh" and a.get("action") == "run")
        self.assertEqual(run["command"], "ps aux")
        actions = self.infer("看看磁盘", ssh_connected=False)
        self.assertFalse(any(a.get("widget") == "ssh" and a.get("action") == "run" for a in actions))

    def test_run_commands_and_quick_disk_command(self):
        actions = self.infer("ssh 执行 df -h")
        run = next(a for a in actions if a.get("widget") == "ssh" and a.get("action") == "run")
        self.assertEqual(run["command"], "df -h")
        actions = self.infer("ssh 看看磁盘")
        run = next(a for a in actions if a.get("widget") == "ssh" and a.get("action") == "run")
        self.assertEqual(run["command"], "df -h")
        self.assertFalse(any(a.get("widget") in ("browser", "midi", "radio", "tv") for a in actions))

    def test_ssh_does_not_touch_other_widgets(self):
        actions = self.infer("SSH 连到 example.com")
        self.assertTrue(any(a.get("widget") == "ssh" for a in actions))
        actions = self.infer("ssh 执行 uptime")
        self.assertFalse(any(a.get("widget") in ("browser", "midi", "radio", "tv") for a in actions))

    def test_normalize_credentials_and_bounds_fields(self):
        actions = app.normalize_widget_actions([
            {"widget": "ssh", "action": "connect", "host": "example.com", "port": 2222, "username": "me", "password": "topsecret", "auth_method": "password"},
            {"widget": "ssh", "action": "connect", "host": "example.org", "username": "me", "key_text": "-----BEGIN OPENSSH PRIVATE KEY-----x", "passphrase": "kp"},
            {"widget": "ssh", "action": "run", "command": "echo hi", "password": "x"},
            {"widget": "ssh", "action": "connect", "host": ""},
            {"widget": "ssh", "action": "run", "command": "   "},
        ])
        self.assertEqual(len(actions), 3)
        self.assertEqual(actions[0]["host"], "example.com")
        self.assertEqual(actions[0]["port"], 2222)
        self.assertEqual(actions[0]["username"], "me")
        self.assertEqual(actions[0]["auth_method"], "password")
        self.assertEqual(actions[0]["password"], "topsecret")
        self.assertTrue(actions[0]["auto_trust"])
        self.assertEqual(actions[1]["auth_method"], "key")
        self.assertEqual(actions[1]["passphrase"], "kp")
        self.assertIn("BEGIN OPENSSH PRIVATE KEY", actions[1]["key_text"])
        self.assertEqual(actions[2]["command"], "echo hi")
        # Credentials are only allowed on connect actions, not run/other actions.
        self.assertNotIn("password", actions[2])
        # Models that omit credentials still default to the local agent.
        actions = app.normalize_widget_actions([{"widget": "ssh", "action": "connect", "host": "example.com"}])
        self.assertEqual(actions[0]["auth_method"], "agent")
        self.assertNotIn("password", actions[0])

    def test_model_credentials_must_come_from_current_turn(self):
        action = {"widget": "ssh", "action": "connect", "host": "h", "auth_method": "password", "password": "topsecret", "key_text": "KEYDATA", "passphrase": "kp"}
        kept = app.filter_ssh_action_credentials([action], "ssh 连接 h 密码 topsecret")
        self.assertEqual(kept[0]["password"], "topsecret")
        self.assertNotIn("key_text", kept[0])
        self.assertNotIn("passphrase", kept[0])
        dropped = app.filter_ssh_action_credentials([action], "ssh 连接 h")
        self.assertNotIn("password", dropped[0])
        self.assertNotIn("key_text", dropped[0])
        self.assertEqual(dropped[0]["auth_method"], "agent")
        # Explicit-command fallback is generated from the current message and
        # retains the credential; the filter must keep it.
        actions = self.infer("ssh 连接 10.0.0.5 密码 topsecret")
        filtered = app.filter_ssh_action_credentials(actions, "ssh 连接 10.0.0.5 密码 topsecret")
        connect = next(a for a in filtered if a.get("widget") == "ssh" and a.get("action") == "connect")
        self.assertEqual(connect["password"], "topsecret")

    def test_save_session_redacts_ssh_credentials(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = app.SESSION_DIR
            app.SESSION_DIR = Path(tmp)
            try:
                app.save_session({
                    "id": "s_ssh_test",
                    "messages": [
                        {"role": "user", "content": "ssh 连接 10.0.0.5 密码 topsecret"},
                        {"role": "assistant", "content": "好的", "widget_actions": [
                            {"widget": "ssh", "action": "connect", "host": "10.0.0.5", "password": "topsecret"},
                        ]},
                    ],
                })
                raw = (Path(tmp) / "s_ssh_test.json").read_text(encoding="utf-8")
                self.assertNotIn("topsecret", raw)
                data = json.loads(raw)
                self.assertIn("***", data["messages"][0]["content"])
                self.assertEqual(data["messages"][1]["widget_actions"][0]["password"], "***")
            finally:
                app.SESSION_DIR = old

    def test_redact_ssh_secrets_for_saved_history(self):
        text = "ssh 连接 10.0.0.5 密码 topsecret 然后执行 df -h"
        redacted = app.redact_ssh_secrets(text)
        self.assertNotIn("topsecret", redacted)
        self.assertIn("***", redacted)
        payload = {
            "widget": "ssh", "action": "connect", "host": "10.0.0.5",
            "password": "topsecret", "passphrase": "kp", "key_text": "-----BEGIN OPENSSH PRIVATE KEY-----abc",
        }
        safe = app.redact_ssh_secrets(payload)
        self.assertEqual(safe["password"], "***")
        self.assertEqual(safe["passphrase"], "***")
        self.assertEqual(safe["key_text"], "***")
        self.assertEqual(safe["host"], "10.0.0.5")
        pem = "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----"
        self.assertNotIn("abc", app.redact_ssh_secrets("key: " + pem))

    def test_prompt_has_ssh_state_and_safety(self):
        settings = app.load_settings()
        state = {
            "open": {"ssh": True},
            "ssh": {
                "connected": True,
                "info": {"host": "10.0.0.5", "port": 22, "username": "ubuntu", "fingerprint": "SHA256:abc"},
                "last": {"command": "df -h", "exit_status": 0, "output": "Filesystem ..."},
            },
        }
        block = app.widget_prompt_block(settings, state)
        self.assertIn("SSH 小组件：已连接 ubuntu@10.0.0.5:22", block)
        self.assertIn("df -h", block)
        self.assertIn("ssh: open/close/connect(host,port,username,auth_method,password/key_text)/run(command)/disconnect/clear", block)
        self.assertIn('"widget":"ssh","action":"connect"', block)
        self.assertIn("看看磁盘", block)
        self.assertIn("不要索要", block)
        self.assertIn("不要回显", block)
        self.assertIn("ssh", app.WIDGET_ACTIONS)
        self.assertIn("run", app.WIDGET_ACTIONS["ssh"])


if __name__ == "__main__":
    unittest.main()
