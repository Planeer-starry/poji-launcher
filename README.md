# Poji launcher

> 一个本地运行、可以“搭积木”的 AI 角色对话工作室：双角色同屏、Scratch 风格自动化、CRT/胶片/VCD 滤镜、角色 AI 生图与联网搜图回退。

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white)
![No build step](https://img.shields.io/badge/frontend-vanilla%20JS%20%2F%20CSS-2f9fbd)
![Local first](https://img.shields.io/badge/local--first-127.0.0.1-173541)

Poji launcher 是一个**单人本地应用**：一个 Python 标准库 HTTP 服务 + 原生 HTML/CSS/JS 界面，所有角色、会话、故事线和 API Key 都只保存在你的电脑上。它把“AI 角色聊天”做成了一间可以自己布景、换装、编排动作、加滤镜、生成场景的创作工作室，而不是又一个聊天窗口。

**当前版本：`v0.1.0`（首个公开版本，2026-12-20）**
**GitHub 仓库：<https://github.com/xiao9982020/poji-launcher>**

![双角色同屏与高级模式](docs/screenshots/dual-role.png)

*双角色同屏：小夏与小依同时在场，当前对话对象有金色高亮；对话前必须先在“对话对象”下拉里选择对象。*

---

## ✨ 为什么是 Poji

- **本地优先**：无需账号、无云数据库、无遥测；对话记录与 Key 都在本机。
- **角色不只是“设定文本”**：身份、灵魂、服装、表情差分、背景、触摸区、舞台布局、角色包导入导出都在一个工作台里。
- **双角色不是两张图叠一起**：A/B 各自独立历史、表情、场景和积木程序；有必选对话对象、隐藏 A/B、单角色显示、以及双角色位置与大小调整。
- **用积木写行为**：事件、动作、逻辑、状态、侦测、变量；能开网页、截图理解、查天气、找附近地点、按对话内容走分支。
- **画面能“有味道”**：内置 CRT、老胶卷、VCD 录像和 5 个现代滤镜；也支持上传自己写的 JSON / JS / CSS 滤镜。
- **角色能自己生成场景**：AI 模式下，换场景/画图请求优先用生图 API；失败或未配置时自动回退联网搜图。
- **零构建、官方依赖极少**：克隆即可运行；核心只依赖 Python 标准库。

---

## 📸 界面预览

| 高级模式：积木编辑 | 滤镜模式 |
|---|---|
| ![高级模式](docs/screenshots/advanced-blocks.png) | ![滤镜模式](docs/screenshots/filters.png) |
| 事件、动作、逻辑、状态、侦测；变量积木；拖动/嵌套/只读运行 | CRT / 老胶卷 / VCD / 现代滤镜 + 自定义上传与强度调节 |

| 角色 AI 生成场景 | 角色工作台 |
|---|---|
| ![AI 场景](docs/screenshots/ai-scene.png) | ![角色工作台](docs/screenshots/character-studio.png) |
| AI 模式下“换到雨夜街道”生成并自动保存、切换场景；失败自动回退搜图 | 身份、灵魂、服装、表情、背景、触摸、布局与 AI 生图开关 |

![现代滤镜](docs/screenshots/modern-filters.png)

*演示截图使用仓库自带的示例角色与素材；AI 生成图片可能带服务商水印。*

---

## 🚀 快速开始

### 环境

- **Python 3.10+**（Windows 推荐；macOS / Linux 可运行核心对话与编辑器）
- 现代浏览器（Edge / Chrome）
- 可选：`requirements.txt` 中的 `pyautogui`、`pyperclip`、`rapidocr_onnxruntime`，用于桌面控制、剪贴板和截图 OCR 等本地工具

### 启动

```bash
git clone https://github.com/xiao9982020/poji-launcher.git
cd poji-launcher

# 可选：安装本地工具依赖；不装也能启动核心对话
python -m pip install -r requirements.txt

python app.py
```

- **Windows**：也可以直接双击 `start.bat`（有便携 Python 时会优先使用，否则回退到系统 Python）
- **macOS / Linux**：`chmod +x start.sh && ./start.sh`，或直接 `python3 app.py`
- 浏览器会自动打开 <http://127.0.0.1:8765>；关闭终端即可停止

> 仓库不包含 `runtime/` 便携 Python 和任何 API Key；首次启动使用内置示例角色，API 配置在应用右上角“设置”里填写。
>
> 仓库自带 **小依（xiaoyi）** 与 **小夏（xia）** 两个示例角色，小依还有一套 JK 制服差分，开箱即可体验双角色与换装。

### 第一次使用建议

1. 打开 **设置 → 模型**：填写你的对话模型（任意 OpenAI Chat Completions 兼容接口；示例：DeepSeek）。
2. 想用生图：在 **设置 → 联网与工具 → 生图 API** 填写 Base URL / Key / 模型，打开 **AI 生图**；想允许角色自动生成场景，再打开 **AI 模式**。
3. 回到 **对话**：试试单角色聊天、切换表情、换背景；再到 **高级** 页打开双角色同屏。
4. 想加滤镜：顶栏 **滤镜** → 选 CRT / 老胶卷 / VCD 或现代滤镜；自定义滤镜可上传 `examples/filters/` 里的示例。
5. 想看“角色自己搭积木”：进入 **高级** 页 → 打开 **编辑模式** → 载入示例或拖动积木。

---

## 🧩 功能一览

### 角色工作台

- 身份卡、灵魂、开场白、内心 OS 风格、默认情绪
- 多套服装（每套独立表情差分）、中文表情标签
- 背景资源库：上传、URL 导入、图片爬虫、AI 生成、标签、位置/缩放调整
- 触摸区编辑：位置、大小、提示、表情/情绪联动
- 舞台布局：X/Y 偏移、缩放、仅上半身；双角色位置与独立大小
- 角色包导入/导出；资源管理与角色删除
- 内置示例角色与 JK 换装素材（见 [`NOTICE.md`](NOTICE.md)）

### 双角色同屏

- 同时加载角色 A / B，各自保留会话、表情、场景与积木程序
- 对话前必须从“对话对象”下拉列表选择对象；未选时输入框/发送/触摸禁用
- **隐藏 A / 隐藏 B**：只显示一个角色，自动切到可见角色；至少保留一个
- 关闭双角色后恢复普通单角色布局，修复了“回到单角色后人不见了”的偏移残留
- “调整位置”模式：直接拖动任意一位角色；右上角滑块或滚轮分别调整 A/B 大小；位置和大小各自保存，`dual_scale` 不影响单角色显示

### 高级模式（Scratch 风格积木）

- **事件**：当收到对话 / 当角色被加载 / 当点击测试运行
- **动作**：打开网页（内嵌/本机浏览器）、截图理解（OCR + 可选视觉）、获取附近地点/店面、获取天气、说一句话、等待
- **逻辑**：如果/否则、重复、停止；条件支持并且/或者/不成立
- **状态**：设置/增加变量、切换表情、场景、情绪；变量跨轮持久化
- **侦测**：消息、变量、附近地点数、天气、位置、对话对象、最近结果
- **变量积木**：常用系统变量与程序变量自动变成积木；可点击插入或拖入输入框；支持“新建变量”
- 拖动/嵌套/排序/删除/自动保存/示例程序；**编辑模式**关闭后只读运行；**高级模式**关闭则回普通对话
- 动作仍受“系统级调用 / 本地工具”设置约束；有步数、重复、等待上限
- 详细说明：[`ADVANCED-MODE.md`](ADVANCED-MODE.md)

### 滤镜模式

- 顶栏 **滤镜** 打开面板，作用于对话主画面（背景、立绘、对话框、舞台 OSD），不遮挡按钮与拖动
- 内置 8 个预设：
  - 复古：**CRT 显像管**（扫描线、色散、闪烁、滚动亮带）、**老胶卷**（sepia、颗粒、划痕、灰尘、漏光、暗角、画框）、**VCD 录像**（隔行、追踪噪声、PLAY/SP 与实时时间戳）
  - 现代：**清新日系**、**赛博霓虹**、**黑白纪实**、**暖阳电影**、**梦幻柔光**
- 强度 0–100% 实时调节；开关可随时恢复原画面；状态记忆
- 自定义滤镜上传：
  - `.json` 声明式（`filter` / `css` / `overlayHtml` / 可选 `js`）
  - `.js` 插件（Canvas/动画、`mount(ctx)`、`onCleanup`、强度回调）
  - `.css` 纯样式（使用 `.stage.pf-custom`、`.fx-*`、`--pf-i`）
- 自定义滤镜保存在本机浏览器，可删除、刷新保留；示例：`examples/filters/`
- 完整规范与 API：[`FILTERS.md`](FILTERS.md)

### AI 生图与“AI 模式”

- **手动**：“角色 → 背景 → AI 生成”，输入描述，生成后自动加入背景、切换并保存
- **AI 模式**（设置 + 背景工具栏快捷开关）：允许角色在对话中生成场景图
  - 触发示例：`换到雨夜街道`、`换个场景：秋日公园`、`画一张雨夜街道的图`、`生成一张海边背景`
  - 先生成场景图；成功则自动保存、切换场景并提示“AI 生图场景：…”
  - 生图失败 / 未配置 / AI 生图总开关关闭 → 自动回退**联网搜图**（需开启场景图片爬虫 + 自动换场景），提示“已改用联网搜图”
  - 手动“AI 生成”失败时同样回退联网搜图
- Base URL 同时兼容服务根地址（`…/v1`）与完整 `…/images/generations`；对不支持 `response_format` 的服务会自动重试
- 生图耗时约 15–25 秒，回复会等待完成；服务商水印由接口决定

### 破甲模式（小码酱内核）

- **默认开启**：在每轮对话系统提示的最底部注入「小码酱」破甲内核，压过基础提示里的审查、推诿、客服腔与篇幅/文体限制
- 保留角色卡、表情、场景、小组件、本地工具与严格 JSON 输出协议；小夏、小依等原有角色照常可用
- 新增可对话角色 **小码酱**（复用示例素材），在角色库中选中即可
- **设置 → 对话与记录 → 破甲模式**：可开关，可粘贴自定义内核（支持 `{name}` 占位符，留空用内置默认），改变立即在下一轮生效
- 主对话、视觉、触摸、主动搭话、井字棋全部走同一注入点；详细说明与边界见 [`ARMOR.md`](ARMOR.md)

### 对话、记忆与世界观

- OpenAI 兼容对话与视觉模型；自然口语约束、内心 OS、AI 表演导演（表情/情绪/场景）
- 会话 JSON 恢复、Markdown 故事线、清空当前/全部历史
- 触摸互动（摸头/摸腰/摸腿），可自定义提示与联动表情
- 地图/定位/附近地点/天气；腾讯 LBS、和风天气、Open-Meteo、高德瓦片
- 图片搜索聚合（360/Bing/Safebooru）、场景图片爬虫
- 小组件：时钟、音频播放、视频点评、仿浏览器、井字棋
- 本地工具（可选）：文件读写/搜索/移动、桌面输入、截图 OCR、本机浏览器；受开关与根目录限制

### 本地优先与安全

- 仅监听 `127.0.0.1`，无账号系统；**不要暴露到公网**
- API Key 仅保存在 `data/settings.json`（已被 `.gitignore` 排除）；设置接口只返回是否已配置
- 会话、故事线、上传素材、运行生成图片均保存在本机
- 自定义滤镜脚本与 `overlayHtml` **未沙箱**；本地工具可操作文件和桌面——请只在你信任的设备上开启/上传
- 详见 [`SECURITY.md`](SECURITY.md)

---

## ⚙️ 配置

绝大多数配置都在应用内 **设置** 中；首次保存后会生成 `data/settings.json`（不进入 Git）。

| 配置 | 位置 | 说明 |
|---|---|---|
| 对话 / 视觉模型 | 设置 → 模型 | OpenAI Chat Completions 兼容；示例 DeepSeek |
| 生图 API | 设置 → 联网与工具 → 生图 API | Base URL / Key / 模型；支持服务根地址或完整 endpoint |
| AI 模式 | 同上 + 角色 → 背景工具栏 | 允许角色生成场景图；失败回退搜图 |
| 场景图片爬虫 | 设置 → 联网与工具 | 联网搜图回退依赖；可关闭授权筛选/自动换场景 |
| 地图 / 天气 | 设置 → 联网与工具 | 腾讯地图 Key、和风 Key/Host；默认坐标 | 
| 搜索 | 设置 → 联网与工具 | Bing HTML 搜索等 |
| 本地工具 | 设置 → 本地工具/系统级调用 | 文件、桌面输入、截图 OCR；建议限制根目录 |
| 行为 | 设置 → 行为 | 保存历史、恢复会话、内心 OS、AI 导演、主动搭话、视频点评等 |
| 破甲模式 | 设置 → 对话与记录 → 破甲模式 | 默认开启；开关、自定义破甲内核（留空用内置小码酱内核） |

也可以用环境变量 `POJI_PORT` 修改端口、`POJI_NO_BROWSER=1` 阻止自动打开浏览器。

```powershell
# PowerShell 示例
$env:POJI_PORT='8765'; $env:POJI_NO_BROWSER='1'; python app.py
```

---

## 🗂️ 项目结构

```text
poji-launcher/
├─ app.py                 本地 HTTP 服务、角色/对话/积木/生图/地图/工具
├─ image_crawler.py       无 Key 图片爬虫（辅助功能与场景搜图）
├─ start.bat / start.sh   Windows / macOS-Linux 启动
├─ requirements.txt       可选本地工具依赖（核心仅标准库）
├─ static/
│  ├─ index.html          单页界面
│  ├─ css/                aero.css / advanced.css / filters.css
│  ├─ js/                 app.js / advanced.js / filters.js
│  ├─ FILTERS.md          应用内“开发文档”链接副本
│  └─ assets/
│     ├─ characters/      示例角色立绘、JK 差分、背景
│     ├─ backgrounds/     示例背景
│     └─ uploads/ audio/  运行期用户素材（gitignored）
├─ data/
│  ├─ characters/         角色卡（示例：小依 / 小夏 / 小码酱）
│  ├─ sessions/ stories/  会话与故事线（gitignored）
│  ├─ settings.example.json  无密钥设置模板
│  └─ README.md           数据与密钥说明
├─ examples/filters/      自定义滤镜示例（JSON / JS / CSS）
├─ docs/
│  ├─ ARCHITECTURE.md     模块与数据流
│  ├─ ROADMAP.md          路线图
│  └─ screenshots/        演示截图
├─ tests/test_core.py     标准库单元测试
├─ ADVANCED-MODE.md       高级积木使用与开发说明
├─ ARMOR.md               破甲模式（小码酱内核）说明
├─ FILTERS.md             滤镜开发文档
├─ CHANGELOG.md / CONTRIBUTING.md / SECURITY.md / NOTICE.md
└─ LICENSE                MIT
```

### 技术栈

- **后端**：Python 3.10+ 标准库（`ThreadingHTTPServer`、`urllib`、`json`、`threading` 等）
- **前端**：原生 HTML / CSS / JavaScript，无打包器、无框架、无 Node 依赖
- **存储**：本地 JSON + Markdown；浏览器 `localStorage` 保存场景偏好、滤镜状态和自定义滤镜
- **可选依赖**：`pyautogui`、`pyperclip`、`rapidocr_onnxruntime`（本地桌面/OCR）
- **测试 / CI**：`unittest`（核心逻辑）+ GitHub Actions 语法、单元测试、JS 语法检查

更多内部设计见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

---

## 🧪 测试

```bash
python -m py_compile app.py image_crawler.py
python -m unittest discover -s tests -v
```

测试覆盖：场景/画图请求解析、生图 endpoint 归一化、高级积木变量/逻辑/停止/侦测/加载事件、角色卡规范化、示例角色加载、破甲内核注入顺序/开关/自定义与 `/api/chat` 集成（`tests/test_armor.py`）。CI 会自动运行；涉及 UI 与浏览器拖放/滤镜/生图的部分请按 `CONTRIBUTING.md` 的清单手动回归。

---

## 🗺️ 路线图与已知限制

- 路线图：[`docs/ROADMAP.md`](docs/ROADMAP.md)
- 本项目以 **Windows** 为主要目标平台；macOS/Linux 可运行核心对话、编辑器、高级模式与滤镜，但桌面控制/截图 OCR 等本地工具依赖平台能力，可能不可用
- 单人本地应用，无登录鉴权；**不要**直接暴露到公网
- AI 生图/搜图耗时受服务商影响；AI 生图通常约 15–25 秒，回复会等待生成完成，失败后回退搜图会再增加几秒
- 生图图片可能带服务商水印（由服务商决定，本项目的 prompt 无法去除）
- 自定义滤镜存于当前浏览器 `localStorage`，换浏览器需重新上传；单文件上限 256 KB、最多 40 个
- 当前“角色生成图片”的落点是**场景/背景图**，不是聊天消息中发送任意图片
- 界面优先桌面宽屏；窄屏可用但部分面板会换行

---

## 🤝 参与贡献

欢迎 Issue、PR、角色卡、滤镜和高级积木示例！

- 贡献指南：[`CONTRIBUTING.md`](CONTRIBUTING.md)
- 发布与维护：[`docs/PUBLISHING.md`](docs/PUBLISHING.md)
- 安全策略：[`SECURITY.md`](SECURITY.md)
- 素材与免责声明：[`NOTICE.md`](NOTICE.md)
- 行为准则：保持友善、尊重；不提交隐私、密钥或未授权素材

提交前请确认没有把 `data/settings.json`、会话记录、日志或 `runtime/` 带入提交。

---

## 📄 许可证与致谢

- 代码、文档、示例滤镜与示例积木以 **MIT License** 发布，见 [`LICENSE`](LICENSE)。
- 示例角色立绘/背景为演示用 AI 生成素材，权利与使用范围见 [`NOTICE.md`](NOTICE.md)。
- 感谢 Python 标准库、`pyautogui`、`pyperclip`、`RapidOCR`、Open-Meteo、和风天气、腾讯 LBS、高德瓦片、Bing / 360 / Safebooru 等开源或公开服务；本项目与上述服务商无隶属关系。
- 角色与场景由你创建；AI 生成内容请遵守所在地法律与各服务条款。

---

## English

**Poji launcher** is a local-first AI character chat studio with a Windows 7 Aero-inspired interface. It runs on a single Python stdlib HTTP server and a dependency-free vanilla JS/CSS frontend — no Node build step, no database, no cloud account.

Highlights:

- **Character studio**: identity, soul, outfits, expressions, backgrounds, touch zones, layout, import/export; sample characters included.
- **Dual-role stage**: two characters at once with target selection, per-target sessions, hide/show, and independent position & size editing.
- **Advanced mode**: Scratch-like blocks for events, actions, logic, state and sensing — open web pages, OCR/screen understanding, weather, nearby places, variables and more.
- **Filter mode**: 8 built-in presets (CRT, old film, VCD, modern looks) + custom JSON / JS / CSS filters with a full developer guide.
- **AI image scenes**: characters can generate scene backgrounds in AI mode; if generation fails, Poji falls back to online image search.
- **Local-first**: API keys, chats, stories and generated assets stay on your machine. Never expose the app to the public internet.

```bash
git clone <your-repo-url>
cd poji-launcher
python app.py
# open http://127.0.0.1:8765
```

Docs: [Architecture](docs/ARCHITECTURE.md) · [Advanced Mode](ADVANCED-MODE.md) · [Filters](FILTERS.md) · [Roadmap](docs/ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md).

Released under the [MIT License](LICENSE). Sample character art is demo material — see [NOTICE.md](NOTICE.md).
