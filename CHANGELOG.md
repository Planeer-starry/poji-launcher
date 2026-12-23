# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的基本格式，版本号使用 [SemVer](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### Added
- **MIDI 音乐小组件**：自研 SMF（Format 0/1）解析与导出；钢琴卷帘、播放/暂停/停止/进度/音量/循环；逐轨音色切换；调性检测与 MIDI 摘要；Web Audio 合成的 27 个 Roland 经典机型风格音色（SC-55 / JV-1080 / Juno-106 / D-50 / TR-808 / TB-303 / JC-120 / Jupiter-8 / SH-101 / CR-78 / TR-606 / TR-707）；13 种风格生成式编曲（citypop / lofi / synthwave / orchestral / ballad / jazz / chiptune / ambient / funk / rock / postpunk / electronic / chinese）；角色可读取 MIDI 信息，并通过 `midi.compose` 按自然语言指令编曲；导出 `.mid` 可用 DAW 继续编辑。
- 新增 **Post-Punk 后朋克** 风格与专属音色链：Jupiter-8 Pad + JC-120 合唱清音吉他（Karplus-Strong 拨弦 + 合唱）+ Juno-106 贝斯 + OD 过载吉他 + TR-606 鼓机；关键词支持“后朋克 / post-punk / 暗潮 / 新浪潮”等，修复此前“后朋克”无对应风格而退回 Citypop、听起来不像的问题。
- 新增吉他（JC-120 清音/闷音、OD 过载）、Jupiter-8、SH-101、Juno Bass、CR-78 / TR-606 / TR-707 鼓机等 11 个音色；摇滚/synthwave/electronic 改用这些新音色；导入 GM MIDI 时自动映射新吉他/合成贝斯/鼓机；鼓轨可在 4 套鼓机间切换。
- **MIDI 无声修复**：全局首次点击/按键解锁 AudioContext；角色编曲后自动播放若被浏览器拦截，会提示并等待下一次手势自动开始；页面可见性恢复时解除音频挂起；新增“试听音色”按钮；上次曲目、风格与主音色保存到浏览器 `localStorage`（刷新后可继续播放）；音频状态与真实输出已用 AnalyserNode 验证（citypop / postpunk 均有正常波形输出）。
- **角色 SSH 登录与对话指令**：角色可用本机 Agent/默认密钥，或用户在**当前消息**中明确提供的密码/私钥登录；登录后可直接说“看看磁盘/内存/进程/目录”“执行 uname -a”等，无需再说 ssh；支持登录 + 后续命令同轮（`ssh.connect` + `ssh.run`）。凭据必须逐字出现在当前用户消息中（`filter_ssh_action_credentials`），不写入小组件状态/日志/localStorage，会话与故事落盘前自动打码（`redact_ssh_secrets`）；提示词明确不要复用历史/远程输出中的凭据、不要回显。
- **SSH 连接小组件（新增）**：密码 / 粘贴或上传私钥 / 本机 Agent 三种登录方式；首次连接主机指纹确认并记录到 `data/ssh_known_hosts.json`，后续指纹变化中止连接；命令执行（stdout/stderr/退出码/耗时/45 秒超时/512KB 输出上限）、命令历史、清屏、快捷命令；关闭/刷新页面自动断开，密码/私钥/口令连接后清空且不持久化；角色支持 `ssh.connect`（仅本机 Agent/默认密钥）/ `run` / `disconnect` / `clear`，状态与最近输出进入提示词；可选依赖 `paramiko` 已加入 `requirements.txt`。
- **世界电台小组件（新增）**：18 个本地精选电台（12 个国家/地区）+ Radio Browser 在线搜索（60 个国家/地区、27 种类型）；支持按电台名/国家/类型模糊搜索、中文国家与类型别名解析、离线回退；`/api/radio/stream` 本机流式代理 + MSE 播放 MP3/AAC/AAC+（原生 `<audio>` 回退），首连自动重试；角色支持 `radio.search / next / prev / play / pause / open / close`；新增“来点爵士电台”等口语化指令与电台/电视/MIDI 消歧；修复“搜索电台”误触发 Bing 搜索、原生 `<audio>` 在部分 Chromium 环境不启动直播流的问题。
- **世界电视台小组件**：30 个已测公开直播频道，覆盖 24 个国家/地区；频道搜索/国家筛选、上一个/下一个、重连、自定义 HLS/MP4 地址；本地打包 `hls.js` 并通过 `/api/tv/proxy` 代理与重写 HLS 清单（含音频/字幕/密钥 URI）；角色可通过 `tv.tune / next / prev / play / pause` 点台换台；频道目录在 `static/assets/tv/channels.json`。
- 新增 `tests/test_widgets.py`、`static/js/midi.js`、`static/js/tv.js`、`static/css/widgets.css` 与 `docs/screenshots/{midi-studio,world-tv}.png`。
- **破甲模式（小码酱内核）**：默认开启，每轮把内置“小码酱”内核追加到系统提示最底部，覆盖基础提示里的审查、推诿与文体/篇幅限制，同时保留角色卡和 JSON 输出协议；设置里可开关、自定义或恢复默认，`custom_rules` 上限提高到 30000 字符。
- **破甲模式稳定性加固**：长回复不再容易被截断——开启破甲时输出预算至少 2048 tokens，遇到 `finish_reason=length` 自动升到 4096/8192 重试并保留半截结果；对话超时提升到 120 秒，临时 429/5xx/网络错误自动重试一次；非字符串内容分段自动拼接。JSON 解析支持裸换行、未转义引号、未知反斜杠转义、代码围栏和截断恢复，不再把原始 JSON 漏进对话气泡；历史只发送 `role`/`content` 并按 24000 字符裁剪上下文；保存设置时不再把默认内核固化进 `armor_break_prompt`，自定义内核不受影响。
- 新增「小码酱」示例角色卡 `data/characters/xiaomajiang.json`（复用示例立绘与背景素材）。
- 新增 `ARMOR.md` 与 `tests/test_armor.py`（含真实 `/api/chat` + 假模型服务集成测试）。

### Planned
- 更多内置滤镜与配色主题
- 角色卡/滤镜的一键导入导出
- 更完整的自动化测试与跨平台桌面功能降级提示

## [0.1.0] - 2026-12-20

首个公开版本：把一个原本只在本机运行的 AI 角色对话工具，整理成可克隆、可配置、可扩展的开源项目。

### Added
- **角色工作台**：身份卡、灵魂、开场白、服装、表情差分、背景、触摸区、布局与资源管理；角色包导入/导出。
- **双角色同屏**：A/B 两个角色独立程序与对话历史；对话前必须用下拉列表选定对话对象；隐藏 A/B 实现单角色显示；两人位置与独立大小调整。
- **高级模式**：Scratch 风格积木（事件 / 动作 / 逻辑 / 状态 / 侦测）、变量积木与新建变量、嵌套/点击/拖动/排序/删除、只读运行；支持聊天、角色加载、手动测试事件；内置天气、附近地点、开网页、截图理解等动作。
- **滤镜模式**：CRT 显像管、老胶卷、VCD 录像 + 5 个现代滤镜；强度调节与实时开关；自定义 JSON / JS / CSS 滤镜上传、删除、持久化；完整开发文档与示例。
- **AI 图像与场景**：生图 API 手动生成背景；**AI 模式**允许角色在明确换场景/生图请求时生成场景图；生图失败/未配置时自动回退联网搜图；手动 AI 生成同样支持搜图回退。
- **对话与记忆**：OpenAI 兼容对话/视觉接口、AI 表演导演、内心 OS、表情/场景联动、会话 JSON、故事线 Markdown。
- **本地工具**（可选）：地图/天气/附近地点、图片爬虫、桌面/文件工具、OCR/截图理解、音频/视频/浏览器/井字棋小组件。
- **开源工程化**：README、MIT License、NOTICE、SECURITY、CONTRIBUTING、ARCHITECTURE、ROADMAP、Issue/PR 模板、CI 语法与测试检查、示例角色与脱敏演示素材。

### Fixed
- 修复生图 Base URL 同时兼容服务根地址与完整 `/images/generations` 地址，避免重复拼接 404。
- 修复普通对话没有本地文件回退时可能 500 的问题。
- 修复积木原生拖放在部分浏览器不可靠：改用自定义 pointer 拖动，支持拖入事件/逻辑标题、条件区与卡槽。
- 修复双角色退出后舞台偏移未重置导致角色“消失”；修复数据面板与对话框名称不同步。
- 修复 AI 生图成功后背景未自动保存、场景下拉短暂空白的问题。

### Security
- `.gitignore` 默认排除 `data/settings.json`、会话、故事线、日志、上传与运行期生成素材。
- 生图/搜索/对话 Key 仅存本机；公开仓库只提供空密钥模板。
