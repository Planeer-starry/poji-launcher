# Security Policy · 安全说明

## 报告问题

请不要在公开 Issue 中粘贴 API Key、会话内容或本机路径。发现安全问题时，请通过仓库的 **Security → Report a vulnerability**（私密报告）联系维护者，或在 Issue 中只描述复现步骤并隐去敏感信息。

## 安全模型

Poji launcher 是**单人本地应用**：

- 服务只监听 `127.0.0.1`，没有账号系统，**不要**把它暴露到公网或不可信局域网。
- API Key 保存在本机 `data/settings.json`，该文件被 `.gitignore` 忽略；`/api/settings` 只返回“已配置/未配置”，不会原样返回密钥。
- 对话记录、故事线、生成图片保存在本机 `data/` 与 `static/assets/`，不会上传到项目作者。
- 本地工具（文件读写、桌面控制、截图 OCR 等）默认受设置里的“本地工具 / 系统级调用”开关控制；请只在可信设备上开启，并限制根目录。
- **自定义滤镜**：`.json` 中的 `overlayHtml` 会作为 HTML 插入，`.js` / `.json` 中的脚本以页面权限执行，`.css` 无强隔离。请只上传你自己写的或完全信任的滤镜；格式见 [`FILTERS.md`](FILTERS.md)。
- **高级模式**：积木里的“打开本机浏览器 / 截图理解”等动作受本地工具与系统级开关约束；JSON 角色包导入也会执行其中的配置，请只导入可信角色包。
- **AI 生成内容**：生图/搜图结果会写入角色背景；请确认你有权使用这些图片。

## 密钥卫生

- 不要提交 `data/settings.json`、`.env` 或任何真实 Key。
- 若你误提交了密钥，请立即在服务商控制台吊销并轮换；仅删除 Git 提交历史并不够。
- 本仓库仅提供 `data/settings.example.json`，所有密钥字段为空。

## 依赖

核心服务只使用 Python 标准库。`requirements.txt` 中的 `pyautogui`、`pyperclip`、`rapidocr_onnxruntime` 用于可选的桌面/OCR 功能；安装前请确认来源可信。
