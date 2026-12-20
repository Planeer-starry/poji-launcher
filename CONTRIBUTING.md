# Contributing · 参与开发

感谢你愿意改进 Poji launcher！这是一个**本地优先、单人使用**的 AI 角色对话与创作工具，欢迎提交 Bug、角色卡、滤镜、高级积木示例和文档改进。

## 开发环境

```bash
git clone <your-fork-url>
cd poji-launcher
python -m pip install -r requirements.txt   # 可选：桌面/OCR 本地工具；核心对话只依赖标准库
python app.py                                # 打开 http://127.0.0.1:8765
```

要求 Python 3.10+。Windows 可直接双击 `start.bat`；macOS / Linux 用 `./start.sh` 或 `python3 app.py`。

## 提交前检查

```bash
python -m py_compile app.py image_crawler.py
python -m unittest discover -s tests -v
```

- 改前端时请手动回归：单角色对话、双角色同屏/对话对象选择、高级积木（拖动/运行）、滤镜预设与自定义上传、AI 生成回退。
- 改后端时请实际调用相关接口，确认无密钥/无网络时能给出清晰错误而不是崩溃。
- 不要提交 `data/settings.json`、会话、日志、`runtime/` 或任何真实 API Key；`.gitignore` 已做默认保护。

## 代码风格

- Python：4 空格缩进，标准库优先；新增服务端能力尽量保持“无第三方依赖即可启动”。
- 前端：原生 HTML/CSS/JS，无构建步骤；新增模块以 `window.Poji*` 方式挂载，避免污染全局函数名。
- 中文文案保持口语自然；面向外部用户的说明尽量给具体步骤和限制。
- 不引入遥测、远程统计或强制登录。

## 提交内容建议

- **Bug 修复**：附复现步骤、浏览器/系统、Console 或 `data/errors.log` 关键片段（去掉密钥）。
- **新滤镜**：可直接把 `.json` / `.js` / `.css` 放进 `examples/filters/`，并在 [`FILTERS.md`](FILTERS.md) 中补一句说明。
- **新积木**：同时更新 `app.py` 的块类型白名单/执行器、`static/js/advanced.js` 的编辑器和 [`ADVANCED-MODE.md`](ADVANCED-MODE.md)。
- **角色/素材**：只提交你有权公开的素材；示例角色请遵守 [`NOTICE.md`](NOTICE.md)。

## Pull Request

1. 从 `main` 切分支，保持改动聚焦。
2. 更新相关文档和 `CHANGELOG.md` 的 Unreleased 段落。
3. 确认测试通过、没有敏感信息 diff。
4. 在 PR 里说明动机、截图（如涉及 UI）、已测试的平台与限制。

## 行为准则

保持友善、尊重和建设性。对 AI 生成内容、角色扮演主题和不同使用偏好保持包容；不发布骚扰、仇恨、隐私泄露或未经授权的版权素材。

## 许可证

提交贡献即表示你同意以项目的 **MIT License** 授权你的代码与文档贡献；示例素材的权利仍归各自创作者所有（见 [`NOTICE.md`](NOTICE.md)）。
