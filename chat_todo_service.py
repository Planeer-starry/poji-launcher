"""Own the headless Chat Todo service for the lifetime of the local Poji server."""

from __future__ import annotations

import http.client
import os
from pathlib import Path
import shutil
import subprocess
import threading


class ChatTodoService:
    def __init__(self, project: Path, port: int = 8766):
        self.project = project
        self.port = port
        self.origin = f"http://127.0.0.1:{port}"
        self._lock = threading.Lock()
        self._process: subprocess.Popen | None = None

    def _probe(self, parent_origin: str):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=0.6)
        try:
            try:
                connection.connect()
            except (ConnectionRefusedError, TimeoutError):
                return None
            connection.request("GET", "/health")
            response = connection.getresponse()
            if response.read(128) != b'{"app":"chat-todo"}':
                return {"state": "blocked", "message": "待办端口已被其他程序占用。"}
            if response.status != 200:
                return {"state": "starting"}
            connection.close()
            connection.request("GET", "/poji", headers={"Referer": parent_origin + "/", "Sec-Fetch-Dest": "iframe"})
            response = connection.getresponse()
            if response.status == 200 and response.getheader("Content-Security-Policy") == f"frame-ancestors {parent_origin}":
                return {"state": "ready", "url": self.origin + "/poji"}
            if response.status == 404:
                return {"state": "legacy", "message": "旧版聊天待办占用了端口。请从系统托盘退出旧版，再点重新连接。"}
            return {"state": "blocked", "message": "正在运行的待办服务没有授权当前 Poji 地址。请关闭该服务后重试。"}
        except (OSError, http.client.HTTPException):
            return {"state": "blocked", "message": "待办端口上的服务暂未响应，请稍后重试。"}
        finally:
            connection.close()

    def ensure(self, parent_origin: str, poji_port: int, retry: bool = False) -> dict:
        with self._lock:
            status = self._probe(parent_origin)
            if status is not None:
                return status
            if self._process is not None:
                if self._process.poll() is None:
                    return {"state": "starting"}
                if not retry:
                    return {"state": "failed", "message": "待办后台启动失败。可以点重新连接再试。"}

            node = shutil.which("node")
            if not node:
                return {"state": "failed", "message": "Poji 所在电脑找不到 Node.js，无法启动待办后台。"}
            entry = self.project / "dist" / "main" / "web-main.js"
            renderer = self.project / "dist" / "renderer" / "index.html"
            if not entry.is_file() or not renderer.is_file():
                return {"state": "failed", "message": "待办后台尚未构建，请在 chat-todo 项目中运行 npm run build。"}

            settings = dict(os.environ, CHAT_TODO_POJI_PORT=str(poji_port), CHAT_TODO_MANAGED="1")
            try:
                self._process = subprocess.Popen(
                    [node, str(entry)], cwd=self.project, env=settings,
                    stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
            except OSError:
                return {"state": "failed", "message": "Poji 无法启动待办后台，请检查工作区运行环境。"}
            return {"state": "starting"}

    def close(self) -> None:
        with self._lock:
            process, self._process = self._process, None
            if process is None:
                return
            if process.stdin:
                process.stdin.close()
            try:
                process.wait(timeout=8)
            except subprocess.TimeoutExpired:
                process.terminate()
                process.wait(timeout=4)
