#!/usr/bin/env python3
"""Standalone keyless image crawler used by Poji's assist widget.

No API key or system-level browser/mouse automation is required. The assistant
chooses a topic and a site type; this module crawls common image sites, keeps
remote URLs when they are reachable (the widget displays them through
/api/image-proxy?url=...), and downloads images that cannot be hot-linked.
"""
from __future__ import annotations

import hashlib
import html
import json
import mimetypes
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36"

SITE_TYPES = {
    "general": {"label": "综合图片", "sources": ["360", "bing"], "suffix": ""},
    "anime": {"label": "动漫 / 二次元", "sources": ["safebooru", "bing", "360"], "suffix": "动漫 场景"},
    "wallpaper": {"label": "壁纸 / 风景", "sources": ["360", "bing"], "suffix": "壁纸 高清"},
    "photo": {"label": "摄影 / 实拍", "sources": ["360", "bing"], "suffix": "摄影"},
    "meme": {"label": "表情包 / 梗图", "sources": ["360", "bing"], "suffix": "表情包"},
    "material": {"label": "设计素材 / 参考", "sources": ["360", "bing"], "suffix": "设计素材"},
    "wiki": {"label": "百科 / 资料图", "sources": ["bing", "360"], "suffix": "百科"},
}

SITE_ALIASES = {
    "general": "general", "综合": "general", "图片": "general", "all": "general",
    "anime": "anime", "动漫": "anime", "二次元": "anime", "番剧": "anime",
    "wallpaper": "wallpaper", "壁纸": "wallpaper", "风景": "wallpaper", "场景": "wallpaper",
    "photo": "photo", "摄影": "photo", "实拍": "photo",
    "meme": "meme", "表情包": "meme", "梗图": "meme",
    "material": "material", "素材": "material", "设计": "material", "参考": "material",
    "wiki": "wiki", "百科": "wiki", "资料": "wiki",
}

SOURCE_REFERERS = {
    "360 图片": "https://image.so.com/",
    "Bing 图片": "https://www.bing.com/",
    "Safebooru 动漫": "https://safebooru.org/",
}


def normalize_site_type(value: str) -> str:
    text = str(value or "").strip().lower()
    if text in SITE_TYPES:
        return text
    for alias, key in SITE_ALIASES.items():
        if alias in text:
            return key
    return "general"


def _request(url: str, headers: dict | None = None, timeout: int = 15):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read(), resp.headers.get("Content-Type", "")


def _extract_bing(page: str, query: str, limit: int, label: str = "Bing 图片") -> list[dict]:
    found = []
    seen = set()
    for match in re.finditer(r"murl&quot;:&quot;(.*?)&quot;,&quot;turl&quot;:&quot;(.*?)&quot;", page, re.S):
        image_url = html.unescape(match.group(1)).replace("\\/", "/")
        thumb_url = html.unescape(match.group(2)).replace("\\/", "/")
        if not image_url.startswith(("http://", "https://")) or image_url in seen:
            continue
        seen.add(image_url)
        found.append({
            "url": image_url,
            "thumbnail": thumb_url or image_url,
            "fallback_url": thumb_url or image_url,
            "title": (query + " · " + label)[:80],
            "source": label,
        })
        if len(found) >= limit:
            break
    return found


def bing_search(query: str, limit: int = 20, license_filter: bool = False) -> list[dict]:
    params = {"q": query, "form": "HDRSC2", "first": 1, "adlt": "strict", "mkt": "zh-CN", "setlang": "zh-Hans"}
    if license_filter:
        params["qft"] = "+filterui:license-L2_L3_L4+filterui:photo-photo"
    headers = {"Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8", "Referer": "https://www.bing.com/images/"}
    for host in ("https://www.bing.com/images/search?", "https://cn.bing.com/images/search?", "https://www.bing.com/images/async?"):
        try:
            current = dict(params)
            if "/async?" in host:
                current = {"q": query, "first": 1, "count": max(10, limit), "adlt": "strict"}
            raw, _ = _request(host + urllib.parse.urlencode(current), headers=headers, timeout=20)
            found = _extract_bing(raw.decode("utf-8", "replace"), query, limit)
            if found:
                return found
        except Exception:
            continue
    return []


def so360_search(query: str, limit: int = 20) -> list[dict]:
    url = "https://image.so.com/j?" + urllib.parse.urlencode({
        "q": query, "src": "srp", "correct": query, "sn": 0, "pn": max(10, min(45, limit)),
    })
    raw, _ = _request(url, headers={"Referer": "https://image.so.com/"}, timeout=15)
    data = json.loads(raw.decode("utf-8", "replace"))
    found = []
    for item in data.get("list") or []:
        image_url = str(item.get("img") or "").strip()
        thumb = str(item.get("thumb") or "").strip()
        if not image_url.startswith(("http://", "https://")):
            continue
        found.append({
            "url": image_url,
            "thumbnail": thumb or image_url,
            "fallback_url": thumb or image_url,
            "title": str(item.get("title") or query)[:80],
            "source": "360 图片",
        })
        if len(found) >= limit:
            break
    return found


def _scene_english_query(query: str) -> str:
    replacements = [
        ("海边", "seaside"), ("海风", "sea breeze"), ("黄昏", "sunset"), ("傍晚", "dusk"),
        ("夜晚", "night"), ("深夜", "midnight"), ("雨夜", "rainy night"), ("下雨", "rain"),
        ("雨天", "rainy day"), ("清晨", "morning"), ("早晨", "morning"), ("阳光", "sunlight"),
        ("房间", "room"), ("窗边", "window"), ("咖啡", "cafe"), ("学校", "school"),
        ("教室", "classroom"), ("公园", "park"), ("城市", "city"), ("街道", "street"),
        ("天台", "rooftop"), ("森林", "forest"), ("樱花", "cherry blossom"), ("雪", "snow"),
        ("神社", "shrine"), ("图书馆", "library"), ("车站", "station"), ("动漫", "anime"),
        ("场景", " "), ("背景", " "), ("壁纸", " "),
    ]
    result = query or ""
    for zh, en in replacements:
        result = result.replace(zh, f" {en} ")
    result = " ".join(result.split())
    if not re.search(r"[a-zA-Z]", result):
        result = "anime scenery background"
    elif "anime" not in result.lower():
        result = f"anime scenery {result}"
    return result[:120]


def safebooru_search(query: str, limit: int = 15) -> list[dict]:
    tags = _scene_english_query(query)
    url = "https://safebooru.org/index.php?" + urllib.parse.urlencode({
        "page": "dapi", "s": "post", "q": "index", "json": 1, "tags": tags,
        "limit": max(5, min(30, limit)), "pid": 0,
    })
    raw, _ = _request(url, timeout=18)
    data = json.loads(raw.decode("utf-8", "replace"))
    found = []
    if not isinstance(data, list):
        return []
    for item in data:
        file_url = str(item.get("file_url") or item.get("sample_url") or "").strip()
        preview = str(item.get("preview_url") or item.get("sample_url") or "").strip()
        if not file_url.startswith(("http://", "https://")):
            continue
        found.append({
            "url": file_url,
            "thumbnail": preview or file_url,
            "fallback_url": preview or file_url,
            "title": "动漫场景 · Safebooru",
            "source": "Safebooru 动漫",
        })
        if len(found) >= limit:
            break
    return found


def _referer_for(item: dict) -> str:
    return SOURCE_REFERERS.get(str(item.get("source") or ""), "https://www.bing.com/")


WEB_IMAGE_TYPES = {
    "image/jpeg": ".jpg", "image/jpg": ".jpg", "image/pjpeg": ".jpg",
    "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif",
    "image/bmp": ".bmp", "image/avif": ".avif",
}


def _looks_image(content_type: str, url: str) -> bool:
    ctype = str(content_type or "").split(";")[0].strip().lower()
    if ctype in WEB_IMAGE_TYPES:
        return True
    # Unknown/raw image formats (e.g. image/x-sony-arw) cannot be shown by a
    # browser; only accept them when the URL itself looks like a web image.
    return bool(re.search(r"\.(jpg|jpeg|png|webp|gif|bmp|avif)(\?|$)", str(url or ""), re.I))


def probe_remote(url: str, referer: str = "") -> bool:
    for ref in dict.fromkeys([referer, ""]):
        try:
            headers = {"Range": "bytes=0-2047", "Accept": "image/avif,image/webp,image/*,*/*;q=0.8"}
            if ref:
                headers["Referer"] = ref
            raw, content_type = _request(url, headers=headers, timeout=8)
            if raw and _looks_image(content_type, url):
                return True
        except Exception:
            continue
    return False


def download_image(url: str, asset_dir: Path, referer: str = "", max_bytes: int = 12 * 1024 * 1024) -> dict | None:
    for ref in dict.fromkeys([referer, ""]):
        try:
            headers = {"Accept": "image/avif,image/webp,image/*,*/*;q=0.8"}
            if ref:
                headers["Referer"] = ref
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, **headers})
            with urllib.request.urlopen(req, timeout=18) as resp:
                content_type = resp.headers.get("Content-Type", "")
                data = resp.read(max_bytes + 1)
            if not data or len(data) > max_bytes or not _looks_image(content_type, url):
                continue
            ctype = content_type.split(";")[0].strip().lower()
            ext = WEB_IMAGE_TYPES.get(ctype, "")
            if not ext:
                match = re.search(r"\.(jpg|jpeg|png|webp|gif|bmp|avif)(?:\?|$)", url, re.I)
                ext = ("." + match.group(1).lower()) if match else ""
            if not ext:
                continue
            digest = hashlib.sha1(url.encode("utf-8", "replace")).hexdigest()[:20]
            asset_dir.mkdir(parents=True, exist_ok=True)
            target = asset_dir / f"assist_{digest}{ext}"
            if not target.exists():
                target.write_bytes(data)
            return {"filename": target.name, "bytes": len(data)}
        except Exception:
            continue
    return None


def crawl_images(topic: str, site_type: str = "general", limit: int = 9, asset_dir=None,
                 asset_url_prefix: str = "/assets/assist", license_filter: bool = False) -> dict:
    """Search image sites for the topic and prepare displayable image records."""
    topic = str(topic or "").strip()[:100] or "scenery"
    site_type = normalize_site_type(site_type)
    site = SITE_TYPES[site_type]
    limit = max(1, min(18, int(limit or 9)))
    suffix = site["suffix"]
    query = topic if (not suffix or suffix.split()[0] in topic) else f"{topic} {suffix}"
    query = " ".join(query.split())[:110]
    asset_dir = Path(asset_dir) if asset_dir else Path(__file__).resolve().parent / "static" / "assets" / "assist"

    candidates = []
    seen = set()
    sources_used = []
    for source in site["sources"]:
        try:
            if source == "360":
                items = so360_search(query, min(30, limit * 3))
            elif source == "bing":
                items = bing_search(query, min(24, limit * 3), license_filter=license_filter)
            elif source == "safebooru":
                items = safebooru_search(topic, min(24, limit * 3))
            else:
                items = []
        except Exception:
            items = []
        if items:
            sources_used.append(source)
        for item in items:
            url = str(item.get("url") or "").strip()
            if not url.startswith(("http://", "https://")) or url in seen:
                continue
            seen.add(url)
            candidates.append(item)
        if len(candidates) >= limit * 3:
            break

    images = []
    for item in candidates:
        if len(images) >= limit:
            break
        url = str(item.get("url") or "").strip()
        referer = _referer_for(item)
        remote_ok = probe_remote(url, referer)
        record = {
            "url": url,
            "thumbnail": str(item.get("thumbnail") or url),
            "fallback_url": str(item.get("fallback_url") or item.get("thumbnail") or url),
            "title": str(item.get("title") or topic)[:100],
            "source": str(item.get("source") or "图片网站"),
            "topic": topic,
            "site_type": site_type,
            "site_label": site["label"],
            "referer": referer,
        }
        if remote_ok:
            record.update({
                "display_mode": "url",
                "display_url": "/api/image-proxy?url=" + urllib.parse.quote(url, safe="") + "&ref=" + urllib.parse.quote(referer, safe=""),
                "local": False,
            })
        else:
            downloaded = download_image(url, asset_dir, referer)
            if not downloaded:
                # Last chance: try the thumbnail URL as a smaller remote image.
                fallback = str(item.get("fallback_url") or item.get("thumbnail") or "").strip()
                if fallback and fallback != url and probe_remote(fallback, referer):
                    record.update({
                        "url": fallback,
                        "display_mode": "url",
                        "display_url": "/api/image-proxy?url=" + urllib.parse.quote(fallback, safe="") + "&ref=" + urllib.parse.quote(referer, safe=""),
                        "local": False,
                    })
                else:
                    continue
            else:
                record.update({
                    "display_mode": "download",
                    "display_url": asset_url_prefix.rstrip("/") + "/" + downloaded["filename"],
                    "local": True,
                    "local_path": asset_url_prefix.rstrip("/") + "/" + downloaded["filename"],
                })
        images.append(record)
    return {
        "topic": topic,
        "site_type": site_type,
        "site_label": site["label"],
        "query": query,
        "sources": sources_used,
        "images": images,
        "count": len(images),
        "crawler": "image_crawler.py",
    }
