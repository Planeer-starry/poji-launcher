# Poji launcher

> 一个本地运行、可以“搭积木”的 AI 角色对话工作室：双角色同屏、Scratch 风格自动化、CRT/胶片/VCD 滤镜、MIDI 编曲、世界电视台、世界电台搜索、SSH 终端、角色 AI 生图与联网搜图回退。

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white)
![No build step](https://img.shields.io/badge/frontend-vanilla%20JS%20%2F%20CSS-2f9fbd)
![Local first](https://img.shields.io/badge/local--first-127.0.0.1-173541)

Poji launcher 是一个**单人本地应用**：一个 Python 标准库 HTTP 服务 + 原生 HTML/CSS/JS 界面，所有角色、会话、故事线和 API Key 都只保存在你的电脑上。它把“AI 角色聊天”做成了一间可以自己布景、换装、编排动作、加滤镜、生成场景的创作工作室，而不是又一个聊天窗口。

### 聊天待办

启动 Poji 后，在左侧导航点击「聊天待办」。Poji 会自动启动 `chat-todo` 中已构建的无界面后台，复用已有的待办数据。浏览器关闭后，只要 Poji 服务仍在运行，待办就继续接收和汇总。首次从源码使用前，在 `chat-todo` 目录执行 `npm ci` 和 `npm run build`。QQ 收消息和本地模型需要按 [聊天待办文档](chat-todo/README.md) 准备对应运行时。

如果旧版桌面端占用了待办端口 `8766`，从系统托盘退出旧版，再在 Poji 中点击「重新连接」。Poji 只在退出时关闭自己启动的待办进程。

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
- **角色还会写歌、看电视、听电台和连服务器**：MIDI 小组件能解析/播放/导出 `.mid`，用 Web Audio 模拟 SC-55、JV-1080、Juno-106、D-50、TR-808、TB-303、JC-120、Jupiter-8、SH-101、CR-78、TR-606、TR-707 等 Roland 经典机型风格音色（现共 **27 个音色 / 13 种风格**，含专门的后朋克编曲）；世界电视台小组件内置 30 个已测公开直播源、覆盖 24 个国家/地区，角色可以点台/换台；世界电台小组件内置 18 个本地精选电台，并可在线搜索 Radio Browser 世界电台目录，角色可以按名字/国家/类型找台、换台；SSH 连接小组件支持密码 / 粘贴私钥 / 本机 Agent 连接、首次主机指纹信任与变更拦截、命令执行和退出码；角色可用本机密钥或你在当前消息中明确提供的密码/私钥登录，并直接执行“看看磁盘 / 执行 df -h / 查看进程”等指令（凭据不进小组件状态、会话/故事落盘自动打码）。
- **零构建、官方依赖极少**：克隆即可运行；核心只依赖 Python 标准库（HLS 播放的 `hls.js` 已本地打包；SSH 小组件使用可选的 `paramiko`，可用 `pip install -r requirements.txt` 安装）。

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

| MIDI 音乐 · 编曲 | 世界电视台 |
|---|---|
| ![MIDI 编曲](docs/screenshots/midi-studio.png) | ![世界电视台](docs/screenshots/world-tv.png) |
| 导入/播放/导出 MIDI，钢琴卷帘、6 轨编曲与罗兰风格合成器 | 30 个已测公开直播源 · 24 个国家/地区 · 角色可点台 |

| 世界电台 · 搜索 | 现代滤镜 |
|---|---|
| ![世界电台](docs/screenshots/world-radio.png) | ![现代滤镜](docs/screenshots/modern-filters.png) |
| 本地精选 18 台 + Radio Browser 在线搜索；按电台名/国家/类型找台，MP3/AAC 直播流经本机代理播放 | CRT / 老胶卷 / VCD / 现代滤镜 + 自定义上传与强度调节 |

| SSH 连接 · 终端 |
|---|
| ![SSH 连接](docs/screenshots/ssh-terminal.png) |
| 密码/私钥/Agent 登录；首次指纹确认与变更拦截；命令执行、退出码、快捷命令；关闭窗口自动断开 |

*演示截图使用仓库自带的示例角色与素材；AI 生成图片可能带服务商水印。*

---

## 🚀 快速开始

### 环境

- **Python 3.10+**（Windows 推荐；macOS / Linux 可运行核心对话与编辑器）
- 现代浏览器（Edge / Chrome）
- 可选：`requirements.txt` 中的 `pyautogui`、`pyperclip`、`rapidocr_onnxruntime` 用于桌面控制、剪贴板和截图 OCR 等本地工具；`paramiko` 用于 SSH 连接小组件（未安装时仅 SSH 功能不可用）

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
6. 想听角色写歌 / 看电视 / 听电台 / 连服务器：顶栏 **小组件** → **MIDI 音乐 · 编曲**（点“示例曲”，或对角色说“编一段 8 小节 citypop，110 BPM，用罗兰 JV-1080 和 TR-808”）；**世界电视台** 里选国家/频道即可观看，也可以说“换到 NHK World”“看法国 24”；**世界电台 · 搜索** 里可搜“BBC”“日本”“爵士”，或对角色说“搜索日本电台”“播放 BBC 电台”“来点爵士电台”；**SSH 连接** 里填写主机/用户/认证方式后连接，运行命令（需先 `pip install -r requirements.txt` 安装 `paramiko`）。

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

### MIDI 音乐 · 编曲

- **导入与读取**：读取 `.mid/.midi`（SMF Format 0/1）；解析曲名、速度、拍号、时长、轨道/通道、GM 音色、音符数量，并做简易调性检测（如 `F major` / `A minor`）；旋律、和声、贝斯、鼓轨自动映射到合成音色。
- **钢琴卷帘与播放**：Canvas 钢琴卷帘 + 播放头；播放/暂停/停止、进度拖动、音量、循环；轨道列表可逐轨切换音色；`2MB` / 最多 4000 音符的导入保护。
- **音频可靠性**：全部音色在本机浏览器用 Web Audio 实时合成，不联网；首次点击/按键会解锁 AudioContext，角色编曲后的自动播放被拦截时会提示并等待下一次手势自动开始；页面切回时会恢复被挂起的音频；“试听音色”可直接试听当前主音色；上次曲目、风格与音色偏好保存在浏览器 `localStorage`（刷新后仍可点播放；大文件超过容量时自动跳过缓存）。
- **导出**：把当前曲目（导入或生成）导出为标准 `.mid`，带 tempo/拍号、轨道名和 GM 音色号，可在任意 DAW 继续编辑。
- **角色读取 MIDI 信息**：当前曲目的速度、拍号、调性、时长、轨道、音色和最近编曲参数会随 `widget_state` 注入系统提示；角色可以直接分析这段 MIDI，再按指令重编。
- **角色编曲**：对角色说“编一段 8 小节 citypop，110 BPM，C 大调，用 JV-1080 和 TR-808”或“来一首 A 小调 synthwave，120bpm，12 小节，用罗兰音色”，模型输出 `midi.compose` 动作（风格/速度/调性/小节/音色），即使模型忘了结构化输出，服务端显式指令回退也会补上；小组件内也可“交给角色”或本地生成。
- **13 种风格**：`citypop` / `lofi` / `synthwave` / `orchestral` / `ballad` / `jazz` / `chiptune` / `ambient` / `funk` / `rock` / **`postpunk`** / `electronic` / `chinese`；每种都有独立和声进行、鼓型、贝斯/琶音/主旋律生成逻辑与可用 `seed` 复现。
  - **后朋克（postpunk）**：A 小调 i–VI–III–VII 行进、136 BPM 默认、8 分音符推进贝斯、JC-120 合唱清音节奏吉他、OD 过载主音吉他、Jupiter-8 Pad、TR-606 鼓机；说“后朋克 / post-punk / 暗潮 / 新浪潮”会直接命中该风格，不会再退回 Citypop 或普通摇滚。
  - 摇滚（rock）也改用 JC-120 闷音吉他 + OD 吉他 + SH-101 贝斯 + TR-606；synthwave 改用 Jupiter-8 Pad + SH-101 主音 + Juno 贝斯 + TR-707。
- **Roland 风格音色（Web Audio 模拟，共 27 个）**：
  - 经典：`JV-1080 Fantasia Pad / 弦乐合奏 / 合唱 / 电钢琴`、`SC-55 钢琴 / 指弹贝斯 / 风琴 / 拨弦 / 铜管 / 长笛`、`Juno-106 复古 Pad / 复音合成`、`D-50 钟琴`、`JD-800 主音`、`TR-808 鼓组`、`TB-303 酸性贝斯`
  - 新增：`JC-120 合唱清音吉他`（Karplus-Strong 拨弦 + 合唱）、`JC-120 闷音节奏吉他`、`OD 过载吉他`、`Jupiter-8 复古 Pad`、`Jupiter-8 合成铜管`、`SH-101 合成贝斯`、`SH-101 合成主音`、`Juno-106 贝斯`、`CR-78 鼓机`、`TR-606 鼓机`、`TR-707 鼓机`
  - **这些是用 Web Audio 合成的经典机型风格音色，不是 Roland 原厂 ROM/采样**；MIDI 导出时映射到相近的 GM 音色号。导入 GM MIDI 时吉他会映射到 JC-120/OD，合成贝斯映射到 SH-101/Juno，鼓轨默认 TR-808 且可切换为 CR-78 / TR-606 / TR-707。
- 已外部依赖：仅本地打包的 `static/js/vendor/hls.min.js` 用于电视台；MIDI 与电台模块零额外依赖（电台使用浏览器原生 `MediaSource` / `<audio>`）。

### 世界电视台（World TV）

- **30 个频道 / 24 个国家或地区**：法国 24、Franceinfo、Euronews、Africanews、DW English、Al Jazeera English、NHK World、CGTN（英语/纪录）、BBC News、GB News、Newsmax 2、Arirang、TRT World、NDTV 24x7、WION、CNA、ABC News Australia、CBC News Network、Rai News 24、Sky News Arabia、SABC News、Telesur、1+1 International、TVP Info、Thai PBS、TVRI、Milenio、K24、i24NEWS Arabic 等（西班牙 24 Horas、Al Arabiya、CNN Brasil、Dunya、TVBS 等源在当前网络下启动过慢/分片失效，已从内置目录剔除；可用自定义 URL 添加）。
- **频道目录**：`static/assets/tv/channels.json`。30 个频道均在实测中成功播放过（2026-12-20，部分频道带备选源）；但公开直播源随时可能失效、被地区限制或更改编码，个别源偶发启动慢/超时，失败时点“重连”或换下一个，也可用自定义 URL。少数源启动略慢（约 10–20 秒），请稍候。
- **播放方式**：本地打包 `hls.js` 播放 HLS；通过 `GET /api/tv/proxy` 本机代理转发清单/分片，解决跨域与混合内容问题；代理会重写 `EXT-X-STREAM-INF`、`EXT-X-MEDIA`、`EXT-X-KEY`、`EXT-X-MAP` 中的 URI。不支持 HLS 的浏览器会回退原生 `<video>` 或提示错误。
- **界面**：搜索频道/国家、国家筛选、上一个/下一个、重连、直播状态、当前频道信息；支持粘贴自己的 HLS `.m3u8` 或 MP4 地址。
- **角色控制**：对角色说“打开电视台”“换到 NHK World”“看法国 24”“换台”“下一个台”“暂停电视”；模型输出 `tv.tune / next / prev / play / pause / open / close`，小组件当前频道会进入提示词。注意：`tune` 只对目录中的已知频道/国家/别名生效，自定义 URL 需手动播放。
- **来源与合规**：频道元数据参考 [iptv-org](https://github.com/iptv-org/iptv) 的公开目录，并补充官方 HLS；直播内容与商标归各广播机构所有，本项目不托管、不录制、不代理存储，仅在本机做临时转发。请只用于个人学习/测试，遵守所在地法律与频道条款；部分源可能有地区限制。

### 世界电台（World Radio）

- **两种来源**：
  - **本地精选 18 台 / 12 个国家或地区**：BBC World Service、NPR、KEXP、SomaFM Groove Salad、Radio Paradise、WQXR、Jazz24、RFI English / RFI Monde、Deutschlandfunk、Radio Swiss Jazz、NPO Radio 1、RAI Radio 1、Radio Clásica、ABC Radio National、CBC Radio One、Radio Mirchi、Radio Nacional Folklorica；目录在 `static/assets/radio/stations.json`，全部实测可连接。
  - **在线搜索**：通过本机 `GET /api/radio/search?q=&country=&tag=&limit=` 查询 [Radio Browser](https://www.radio-browser.info/) 公共目录（60 个国家/地区、27 种类型可选），按名称/国家/标签搜索；`q=日本`、`q=爵士` 这类中文国家/标签会被自动解析；在线目录不可用时自动回退本地匹配。结果会过滤 HLS/播放列表、私有地址与不支持的编码。
- **播放**：音频通过本机 `GET /api/radio/stream?url=...` 流式代理；MP3 / AAC / AAC+ 使用 `MediaSource`（MSE）播放，OGG 等回退原生 `<audio>`；首连失败自动重试一次；自动播放被拦时会在覆盖层/播放按钮提示，下一次手势自动恢复；“上一个/下一个/重连/暂停/音量”齐全。
- **界面**：搜索框 + 国家下拉 + 类型下拉 + 常用类型快捷标签 + 当前电台舞台（LIVE 状态、音量、重连）+ 两列电台卡片（国家、语言、编码、码率、标签）；本地精选/在线目录/离线回退会显示在结果说明里。
- **角色控制**：对角色说“搜索日本电台”“播放 BBC 电台”“来点爵士电台”“换个电台”“暂停电台”“关闭电台”；模型输出 `radio.search(query/country/tag/autoplay) / next / prev / play / pause / open / close`。说“电台/广播/收音机”用 `radio`，说“电视/频道/换台”用 `tv`；`来点爵士电台` 不会再被误判为 MIDI 编曲。
- **来源与合规**：本地精选只保存公开直播直链；在线搜索依赖 Radio Browser 社区目录（不保证 100% 可用）。直播内容与商标归各广播机构所有，本项目不录制、不存储直播内容，仅本机临时转发；部分源有地区限制或会随时下线。请遵守当地法律与电台条款。

### SSH 连接（SSH Terminal）

- **依赖**：`paramiko`（`pip install -r requirements.txt`）。当前工作区的便携运行时已安装；未安装时小组件会给出明确提示，不影响其他功能。命令在服务端执行，需要本机可访问目标 SSH 服务器。
- **三种登录方式**：
  - **SSH Agent / 默认密钥**：使用本机 `ssh-agent` 或 `~/.ssh/id_ed25519` / `id_rsa` 等默认密钥，无需填写密钥；角色连接也只用这一种方式。
  - **密码**：在小组件里输入；仅用于本次连接，不保存到磁盘/浏览器存储，连接成功后立即清空输入框。
  - **粘贴 / 上传私钥**：支持 OpenSSH/PEM 格式（Ed25519 / RSA / ECDSA 等），可填私钥口令；不支持 PuTTY `.ppk`。私钥/口令同样只用于本次连接、不保存、不写入日志。
- **主机密钥固定**：首次连接会显示指纹（`SHA256:...`）并记录到本机 `data/ssh_known_hosts.json`；可取消“首次连接自动信任主机密钥”，此时需手动点“信任主机并连接”。之后若主机指纹变化会**中止连接**并提示（防中间人/服务器重装），确认安全后手动删除对应记录再连。
- **终端与命令**：每条命令在独立 shell 执行（不保留 `cd`；请用 `cd /path && command`）；显示 stdout/stderr、退出码、耗时；输出上限 512KB、单命令超时 45 秒；命令历史（↑/↓）、清屏、快捷命令（`uname -a`、`whoami`、`pwd && ls -la`、`df -h`、`free -h`、`uptime`、`ps aux`）。
- **角色控制**：
  - 登录：说“SSH 连到 root@192.168.1.10 端口 2222”（默认用本机 Agent/默认密钥）；或明确提供凭据：“ssh 连接 192.168.1.10 用户 root 密码 xxx”“ssh 连接 root@host 端口 2222 密码 xxx，然后执行 df -h”。角色动作 `ssh.connect(host,port,username,auth_method,password/key_text)` 支持本机 Agent、当前消息中的密码或粘贴私钥（+口令）。
  - 执行：登录后直接说“看看磁盘”“看看内存”“查看进程”“看看目录”“执行 uname -a”“运行 df -h”即可，不需要再说 ssh；动作 `ssh.run(command)`。也支持 `ssh 执行 df -h`（未连接时执行会提示先连接）、`断开 SSH`、`关闭 SSH`、清屏。
  - **凭据边界**：只接受**当前这条用户消息**中明确出现的密码/私钥/口令（后端 `filter_ssh_action_credentials` 再校验一次，不能复用历史或远程输出中的凭据）；不会写入小组件状态、系统提示块、日志或 `localStorage`；会话/故事落盘前自动打码。**但通过对话发送的密码/私钥会随当前消息发给你配置的 AI 模型服务商**，这是无法由本项目避免的；敏感服务器建议在小组件里手动连接或使用本机密钥，再让角色执行命令。
  - 当前连接、主机指纹与最近命令输出摘要会进入提示词。
- **安全生命周期**：关闭窗口、刷新/离开页面、断开按钮都会结束 SSH 会话；密码/私钥/口令连接后清空且不持久化；主机指纹文件只保存公钥指纹。连接期间表单锁定，避免误改。不要连接不可信服务器；远程命令由用户发起，角色提示词要求不主动探测/执行破坏性命令。
- **限制**：不支持交互式全屏程序（vim/top/sudo 密码提示）和 SFTP 文件传输；需要时请用本机终端/`scp`；命令输出会进入角色提示词用于后续回答，敏感输出请留意。

### 对话、记忆与世界观

- OpenAI 兼容对话与视觉模型；自然口语约束、内心 OS、AI 表演导演（表情/情绪/场景）
- 会话 JSON 恢复、Markdown 故事线、清空当前/全部历史
- 触摸互动（摸头/摸腰/摸腿），可自定义提示与联动表情
- 地图/定位/附近地点/天气；腾讯 LBS、和风天气、Open-Meteo、高德瓦片
- 图片搜索聚合（360/Bing/Safebooru）、场景图片爬虫
- 小组件：**MIDI 音乐 · 编曲**、**世界电视台**、**世界电台 · 搜索**、**SSH 连接**、时钟、音频播放、视频点评、仿浏览器、井字棋、辅助找图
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
├─ requirements.txt       可选依赖：本地工具 + paramiko（SSH）；核心仅标准库
├─ static/
│  ├─ index.html          单页界面
│  ├─ css/                aero.css / advanced.css / filters.css / widgets.css
│  ├─ js/                 app.js / advanced.js / filters.js / midi.js / tv.js / radio.js / ssh.js
│  │  └─ vendor/          hls.min.js · HLS-LICENSE.txt（Apache-2.0）
│  ├─ FILTERS.md          应用内“开发文档”链接副本
│  └─ assets/
│     ├─ characters/      示例角色立绘、JK 差分、背景
│     ├─ backgrounds/     示例背景
│     ├─ tv/channels.json 世界电视台：30 个已测公开频道目录
│     ├─ radio/stations.json 世界电台：18 个本地精选 + 国家/标签元数据
│     └─ uploads/ audio/  运行期用户素材（gitignored）
├─ data/
│  ├─ characters/         角色卡（示例：小依 / 小夏 / 小码酱）
│  ├─ sessions/ stories/  会话与故事线（gitignored）
│  ├─ ssh_known_hosts.json SSH 主机指纹记录（运行时生成，gitignored；不含密钥）
│  ├─ settings.example.json  无密钥设置模板
│  └─ README.md           数据与密钥说明
├─ examples/filters/      自定义滤镜示例（JSON / JS / CSS）
├─ docs/
│  ├─ ARCHITECTURE.md     模块与数据流
│  ├─ ROADMAP.md          路线图
│  └─ screenshots/        演示截图
├─ tests/                 标准库单元测试（test_core / test_armor / test_widgets）
├─ ADVANCED-MODE.md       高级积木使用与开发说明
├─ ARMOR.md               破甲模式（小码酱内核）说明
├─ FILTERS.md             滤镜开发文档
├─ CHANGELOG.md / CONTRIBUTING.md / SECURITY.md / NOTICE.md
└─ LICENSE                MIT
```

### 技术栈

- **后端**：Python 3.10+ 标准库（`ThreadingHTTPServer`、`urllib`、`json`、`threading` 等）
- **前端**：原生 HTML / CSS / JavaScript，无打包器、无框架、无 Node 依赖
- **MIDI**：自研 SMF 解析/导出 + Web Audio 合成器（无外部库）；MIDI 文件不离开浏览器
- **电视**：本地打包的 `hls.js`（Apache-2.0）；频道清单/分片通过本机 `/api/tv/proxy` 转发
- **存储**：本地 JSON + Markdown；浏览器 `localStorage` 保存场景偏好、滤镜状态和自定义滤镜；电视自定义 URL 不持久化
- **可选依赖**：`pyautogui`、`pyperclip`、`rapidocr_onnxruntime`（本地桌面/OCR）
- **测试 / CI**：`unittest`（核心逻辑）+ GitHub Actions 语法、单元测试、JS 语法检查

更多内部设计见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

---

## 🧪 测试

```bash
python -m py_compile app.py image_crawler.py
python -m unittest discover -s tests -v
```

测试覆盖：场景/画图请求解析、生图 endpoint 归一化、高级积木变量/逻辑/停止/侦测/加载事件、角色卡规范化、示例角色加载、破甲内核注入顺序/开关/自定义与 `/api/chat` 集成（`tests/test_armor.py`）；MIDI 编曲指令解析/参数归一化/音色校验、电视频道目录、点台与换台回退、HLS 清单 URI 重写和私有地址拦截、电台目录/国家标签解析/离线回退/指令解析与提示词、SSH 目标解析/依赖缺失/指纹存储/指令解析/角色密码登录/已连接命令/凭据来源过滤/会话打码/提示词（`tests/test_widgets.py`，共 72 项）。CI 会自动运行 Python 语法、单元测试和 JS 语法检查；涉及 UI 与浏览器拖放/滤镜/生图/MIDI 音色/直播播放的部分请按 `CONTRIBUTING.md` 的清单手动回归。

---

## 🗺️ 路线图与已知限制

- 路线图：[`docs/ROADMAP.md`](docs/ROADMAP.md)
- 本项目以 **Windows** 为主要目标平台；macOS/Linux 可运行核心对话、编辑器、高级模式与滤镜，但桌面控制/截图 OCR 等本地工具依赖平台能力，可能不可用
- 单人本地应用，无登录鉴权；**不要**直接暴露到公网
- AI 生图/搜图耗时受服务商影响；AI 生图通常约 15–25 秒，回复会等待生成完成，失败后回退搜图会再增加几秒
- 生图图片可能带服务商水印（由服务商决定，本项目的 prompt 无法去除）
- 自定义滤镜存于当前浏览器 `localStorage`，换浏览器需重新上传；单文件上限 256 KB、最多 40 个
- 当前“角色生成图片”的落点是**场景/背景图**，不是聊天消息中发送任意图片
- MIDI 音色是 **Web Audio 合成模拟**（受 Roland SC-55 / JV-1080 / Juno-106 / D-50 / TR-808 / TB-303 / JC-120 / Jupiter-8 / SH-101 / CR-78 / TR-606 / TR-707 启发的风格音色），不是原厂采样，听感与真机有差异；如果完全没声音，先确认系统/标签页没有静音，并点一次页面或“试听音色”让浏览器解锁音频；暂不支持导入 `.sf2` 音色库；导入上限 2MB / 4000 音符；角色编曲为程序化生成，适合快速出 Demo，不替代 DAW 精修
- 世界电视台的公开直播源**不保证长期可用**：源可能失效、改名、改编码或被地区限制；本机实测时间 2026-12-20，之后若打不开可点“重连”/换源/贴自定义 URL；少数源启动较慢（10–20 秒）；电视台播放需要浏览器支持 `MediaSource`（新版 Edge / Chrome）或原生 HLS（Safari）；通过本机代理转发，**不要**把服务暴露到公网（代理可访问任意公网 URL）
- 世界电台：本地精选 18 台已实测（2026-12-20），在线搜索来自 Radio Browser，部分源会失效/地区限制/只支持特定编码（已过滤 HLS、播放列表与私有地址）；MP3/AAC 通过本机代理 + MSE 播放，个别源首连可能 502/超时，已做一次自动重试；若持续失败请换台或换关键词；不要将带 `/api/radio/stream` 的服务暴露公网；电台播放需要浏览器支持 `MediaSource`（新版 Edge/Chrome），OGG 等回退原生 `<audio>`
- SSH 小组件需要可选依赖 `paramiko`（未安装时仅 SSH 不可用）；命令在独立 shell 中执行，不支持 vim/top/sudo 交互和 SFTP；输出上限 512KB、超时 45 秒；命令输出摘要会随状态进入角色提示词，连接敏感服务器时请留意；首次连接默认自动信任并记录主机指纹（可取消勾选），指纹变化一律中止；密码/私钥/口令不写入磁盘/日志/localStorage，关闭/刷新页面会断开；角色登录支持本机 Agent/默认密钥或**当前消息中明确提供的**密码/私钥，不能复用历史/远程输出中的凭据；在对话里发送的凭据会随消息发给 AI 模型服务商，敏感服务器请优先在小组件里手动连接；请只连接你信任的服务器
- `iptv-org` / 各广播机构的频道与内容版权归原权利人；本项目不托管直播流，仅提供本机播放索引与临时代理，请遵守当地法律和频道条款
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
- MIDI / 电视 / 电台 / SSH 小组件额外使用了：[hls.js](https://github.com/video-dev/hls.js)（Apache-2.0，本地打包，许可证见 `static/js/vendor/HLS-LICENSE.txt`）；电视频道目录参考 [iptv-org](https://github.com/iptv-org/iptv) 公开索引并补充官方 HLS 地址；电台目录与在线搜索参考 [Radio Browser](https://www.radio-browser.info/) 社区目录及广播机构公开流；SSH 功能使用可选的 [paramiko](https://www.paramiko.org/)（LGPL-2.1）及其依赖（cryptography / bcrypt / PyNaCl / cffi / pycparser / invoke），未随仓库打包，按 `requirements.txt` 安装。Roland、SC-55、JV-1080、Juno-106、D-50、TR-808、TB-303 等名称是其各自权利人的商标，本项目与 Roland 无关联，音色为风格化模拟而非授权采样；各电台/电视内容与商标归各广播机构所有。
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
- **MIDI studio**: import, play, inspect and export `.mid` files; a built-in Web Audio synth emulates 27 classic Roland-inspired tones (SC-55 / JV-1080 / Juno-106 / D-50 / TR-808 / TB-303 / JC-120 guitars / Jupiter-8 / SH-101 / CR-78 / TR-606 / TR-707 — not original samples); characters can read the MIDI summary and compose in 13 styles from natural-language instructions, including a dedicated **post-punk** arrangement (jangly chorus guitar, overdriven lead, Juno bass, TR-606).
- **World TV**: 30 tested public live channels from 24 countries/regions, played through a local HLS proxy (`hls.js` bundled); search by channel/country, use custom URLs, or ask the character to tune ("put on NHK World", "switch to France 24").
- **World Radio**: 18 curated stations from 12 countries plus live search across the Radio Browser community directory (60 countries / 27 genres); search by station, country or genre, play MP3/AAC streams through a local streaming proxy + MSE (native `<audio>` fallback), or ask the character ("play BBC radio", "find Japanese stations", "some jazz radio").
- **SSH terminal**: password, pasted/uploaded private key or local SSH agent; host-key pinning with first-use trust and mismatch blocking; command execution with stdout/stderr/exit code, history, quick commands and timeouts. The character can log in with local agent/default keys, or with credentials the user explicitly supplies in the current message, then run commands such as "check disk", "run uname -a" or "show processes" — plain-language commands after login map to `ssh.run`. Credentials are never written to widget state, logs or localStorage, are only accepted from the current user turn, and are redacted from saved sessions/stories; chat-supplied credentials are still visible to the configured AI provider. Requires optional `paramiko` (`pip install -r requirements.txt`).
- **Local-first**: API keys, chats, stories and generated assets stay on your machine. Never expose the app to the public internet.

```bash
git clone <your-repo-url>
cd poji-launcher
python app.py
# open http://127.0.0.1:8765
```

Docs: [Architecture](docs/ARCHITECTURE.md) · [Advanced Mode](ADVANCED-MODE.md) · [Filters](FILTERS.md) · [Roadmap](docs/ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md).

Released under the [MIT License](LICENSE). Sample character art is demo material — see [NOTICE.md](NOTICE.md).
