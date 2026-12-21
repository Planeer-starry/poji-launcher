# 第三方组件与许可提示

本应用随包或链接使用以下组件；发布或再分发安装包前，请由发布主体核对各许可证义务。

| 组件 | 固定版本 | 用途 | 许可/来源 |
| --- | --- | --- | --- |
| Electron | 45.8.2 | 桌面宿主 | MIT · https://github.com/electron/electron |
| React / React DOM | 19.3.1 | 界面 | MIT · https://github.com/facebook/react |
| better-sqlite3 | 13.2.0 | 本地 SQLite 访问 | MIT · https://github.com/WiseLibs/better-sqlite3 |
| Neon / SQLite | 随 better-sqlite3 | SQLite 引擎 | MIT / Public Domain · https://sqlite.org |
| AstrBot Core | 4.30.5 (`153d3f11…`) | QQ 官方机器人后端 | **AGPL-3.0-or-later** · https://github.com/AstrBotDevs/AstrBot 。许可证与对应源码随另行准备的 AstrBot 运行时提供。 |
| AstrBot Desktop 构建脚本/启动器 | v4.30.5 (`852f02f5…`) | 后端资源打包参考与 `launch_backend.py` | 见 `resources/astrbot/LICENSE-AstrBot-Desktop.txt` 与上游仓库 |
| Python / python-build-standalone | 3.12.12+20260211 | 独立后端运行时 | PSF / MPL-2.0 等（见运行时 LICENSE.txt 与发行说明） |
| llama.cpp `llama-server` | b13548 | 本地模型推理服务 | MIT · https://github.com/ggml-org/llama.cpp |
| Qwen3-4B-GGUF / Q4_K_M | 修约 `bc640142…` | 本地待办提取模型（**不在安装包内，首次下载**） | 模型仓库：https://huggingface.co/Qwen/Qwen3-4B-GGUF ；许可见该模型仓库 |
| `qrcode` | 1.5.4 | 将 AstrBot 返回的绑定链接渲染为二维码图片 | MIT · https://github.com/soldair/node-qrcode |
| 企业微信会话内容存档 Windows SDK | v4.0 | 授权的会话内容存档拉取/解密 | 腾讯官方发布包 · https://developer.work.weixin.qq.com/document/path/91774 ；按官方条款使用，非开源组件 |

模型文件使用固定 SHA-256 与修约；应用启动日志不输出许可密钥或聊天正文。
