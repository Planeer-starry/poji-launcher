# Architecture · 架构说明

Poji launcher 是**单进程、零构建、本地优先**的应用：一个 Python 标准库 HTTP 服务 + 一套原生 HTML/CSS/JS 前端 + 本地 JSON 数据。没有数据库、Node 构建链或云端后端。

```text
Browser (vanilla JS/CSS)
   │  HTTP  127.0.0.1:8765
   ▼
app.py  ThreadingHTTPServer
   ├─ /api/state /api/settings      设置与角色列表
   ├─ /api/chat                     主对话 + 导演 + 高级积木 + 场景生成/回退
   ├─ /api/characters/*             角色 CRUD / 导入导出
   ├─ /api/sessions /api/stories    会话与故事线
   ├─ /api/advanced/run             高级积木测试运行
   ├─ /api/imagegen                 生图 API（失败回退搜图）
   ├─ /api/map-* /api/weather /api/nearby  位置/天气/附近
   ├─ /api/browser-* /api/image-*   搜索/图片代理/爬虫
   ├─ /api/tv/proxy                 世界电视台 HLS 清单/分片本机代理
   ├─ /api/radio/search             世界电台搜索（Radio Browser + 本地回退）
   ├─ /api/radio/stream             电台音频本机流式代理（chunked）
   ├─ /api/ssh/connect|run|disconnect  SSH 连接/命令执行/断开（paramiko）
   └─ static/*                      前端与素材（含 tv/channels.json、radio/stations.json、hls.js）
   │
   ├─ image_crawler.py              无 Key 的图片爬取（辅助功能）
   └─ data/ + static/assets/        本地持久化
```

## 1. 后端（`app.py`）

单文件约 300KB，主要组成：

| 区块 | 说明 |
|---|---|
| 默认设置 / 路径 | `DEFAULT_SETTINGS`、`data/`、`static/`；`load_settings` 会深合并默认值 |
| 角色 | `load_character` / `save_character`；规范化背景、服装、触摸、高级模式字段 |
| 高级积木引擎 | `ADVANCED_BLOCK_TYPES`、`normalize_advanced*`、`run_advanced_program`、`advanced_capture_understanding` |
| 对话 | `handle_chat`：模型调用 → JSON/DSML 解析 → 本地动作 → 导演 → 场景 → 会话/故事线 |
| 场景 | `infer_scene_query`、`prepare_auto_scene`、`generate_scene_background`、`archive_scene_background` |
| 生图 | `generate_ai_image`、`imagegen_endpoint`、`search_fallback_background` |
| 地图/天气 | 高德瓦片、腾讯 LBS、和风天气/Open-Meteo、附近地点 |
| 搜索/图片 | Bing HTML 搜索、图片聚合（360/Bing/Safebooru）、`image_crawler.py` |
| 小组件 | `WIDGET_ACTIONS` / `normalize_widget_actions` / `infer_widget_actions` / `merge_widget_actions` / `widget_prompt_block`；显式指令回退；MIDI 编曲参数解析与校验、电视频道匹配 |
| MIDI / 电视 | `MIDI_STYLES` / `MIDI_PRESETS`、`midi_spec_from_text`、`normalize_midi_compose`；`tv_catalog`、`tv_find_channel`、`tv_rewrite_manifest`、`tv_proxy_fetch`（SSRF 私有地址拦截 + HLS URI 重写） |
| 世界电台 | `RADIO_CATALOG_PATH`、`radio_catalog`、`radio_find_country` / `radio_find_tag`、`_radio_interpret`（中文国家/标签/名称解析）、`radio_search_stations`（本地精选 + Radio Browser，5 分钟缓存、失败回退）、`_radio_public_api_station`（过滤 HLS/播放列表/私有地址/不支持编码）、`_stream_radio`（chunked 长连接、上游重试、重定向复检） |
| SSH | `SSH_KNOWN_HOSTS_PATH`、`_ssh_paramiko`（懒加载可选依赖）、`_ssh_fingerprint`、`_ssh_known_hosts_load/save`、`ssh_status`、`ssh_connect`（主机密钥策略 `_PinnedPolicy`、密码/私钥/Agent 认证、异常映射）、`ssh_run`（exec 通道、stdout/stderr 线程、超时、输出上限）、`ssh_disconnect` |
| 本地工具 | 文件读写、桌面输入、截图、OCR、浏览器打开等（受设置开关控制） |
| HTTP | `do_GET` / `do_POST` / `do_DELETE`；`/api/*` 与静态资源 |

### 对话请求流（简化）

```text
POST /api/chat
  → 读取角色/会话/设置
  → 高级模式 event_chat 积木（可选）
  → 模型回复（OpenAI 兼容）
  → 解析 / 本地动作 / AI 导演（表情、场景）
  → 显式换场景或生图请求：
        AI 模式开启且生图已配置 → 生成场景图并保存
        失败/关闭/未配置 → 联网搜图（crawler）
  → 保存会话/故事线
  → 返回 reply + 表情/场景/积木日志/场景来源
```

### 高级积木执行模型

- 有界树解释器：最多 160 步、20 次重复、最多等待 5 秒；`AdvancedStop` 结束程序。
- 事件块：`event_chat` / `event_load` / `event_manual`。
- 动作/逻辑/状态/侦测统一通过 `type` + 字段执行；运行时上下文 `ctx` 保存 `message/target/location/weather/nearby_count/result` 等。
- 状态保存在角色卡 `advanced.state`，对话前注入系统提示；UI 动作通过 `advanced_ui_actions` 返回前端。

## 2. 前端

| 文件 | 职责 |
|---|---|
| `static/index.html` | 页面骨架：侧栏、对话舞台、角色工作台、高级模式、记忆/地点/图库、设置、滤镜面板、弹窗 |
| `static/js/app.js` | 全局状态、对话、角色编辑、双角色基础接入、AI 生图按钮/开关、小工具与设置 |
| `static/js/advanced.js` | 双角色舞台、目标下拉、积木编辑器（pointer 拖放）、运行日志、双角色位置/大小 |
| `static/js/filters.js` | 滤镜预设、叠加层、VCD 时钟、自定义 JSON/JS/CSS 上传与生命周期 |
| `static/js/midi.js` | SMF 解析/导出、Web Audio 罗兰风格合成器、12 风格生成式编曲、钢琴卷帘、播放控制 |
| `static/js/tv.js` | 电视频道目录、国家/搜索筛选、HLS.js 播放、本机代理、自定义 URL、角色点台 |
| `static/js/radio.js` | 世界电台：本地精选 + `/api/radio/search` 在线搜索、国家/标签筛选、`/api/radio/stream` + MSE 直播播放（原生 `<audio>` 回退）、自动重试、角色搜索/换台/暂停 |
| `static/js/ssh.js` | SSH 终端：三认证表单、主机指纹信任/变更提示、命令执行与终端输出、历史/快捷命令、连接生命周期、角色 connect/run/disconnect/clear |
| `static/css/aero.css` | Windows 7 Aero 玻璃风格主视觉 |
| `static/css/advanced.css` | 双角色舞台、积木编辑器、大小面板、目标选择 |
| `static/css/filters.css` | 滤镜面板与 8 个预设的叠加层/动画 |
| `static/css/widgets.css` | MIDI / 电视台 / 电台小组件布局、钢琴卷帘、频道与电台卡片、播放器覆盖层 |

前端没有打包步骤；`app.js` 负责启动，`advanced.js` / `filters.js` / `midi.js` / `tv.js` 通过 `window.PojiAdvanced` / `window.PojiFilters` / `window.PojiMidi` / `window.PojiTv` 暴露钩子。`getWidgetState()` 会读取 MIDI 摘要与当前电视频道随对话发送；`applyWidgetActions()` 将模型的 `widget_actions` 分发给对应模块。

## 3. 数据与扩展点

- **MIDI 编曲**：`midi.compose` 动作携带 `style / tempo / key / mode / bars / instruments / seed / title`；服务端在 `normalize_midi_compose` 限制范围；前端 `PojiMidi.compose()` 按这些参数生成 6 轨左右的曲目；`midi.set_preset` 切换主音色。上传的 `.mid` 仅在浏览器解析；`getState()` 输出摘要供提示词读取。
- **世界电视**：频道目录为 `static/assets/tv/channels.json`；`tv.tune` 可按 `name / id / country` 匹配；`tv_rewrite_manifest` 把 HLS 的变体、音频/字幕、密钥和分片 URL 全部改写为 `/api/tv/proxy?url=...`，从而实现同源播放；`tv_url_blocked` 拒绝内网/回环地址，防止本机代理被当作 SSRF 跳板。
- **SSH**：后端用可选 `paramiko`；`ssh_connect` 通过自定义 `MissingHostKeyPolicy` 实现主机指纹固定（未知默认自动信任并写入 `data/ssh_known_hosts.json`，也可要求手动确认；已知指纹不匹配一律拒绝），密码/私钥/口令不落盘；`ssh_run` 为每条命令开一个 exec 通道并并行读取 stdout/stderr，带 45 秒超时与 512KB 输出上限；最近命令与输出摘要进入 `widget_prompt_block`。前端维护终端与会话状态，关闭/页面离开时调用 disconnect。角色 `ssh.connect` 支持本机 Agent/默认密钥，也支持当前用户消息中明确提供的密码/私钥（`normalize_widget_actions` 做长度限制，`filter_ssh_action_credentials` 强制凭据必须逐字出现在当前消息中，不能复用历史/远程输出）；`ssh.run` 在连接成功后可直接由“看看磁盘/执行 uptime”等口语触发。凭据不进入 `widget_state`/提示词状态块，`save_session` 与 `append_story` 在落盘前调用 `redact_ssh_secrets` 打码。`/api/ssh/status` 未暴露为 GET；页面刷新依赖离开时断开，避免状态不同步。
- **世界电台**：目录为 `static/assets/radio/stations.json`（18 个本地精选 + 60 个国家/地区 + 27 个标签）；`/api/radio/search` 先解析中文国家/类型别名，再查询 Radio Browser（按名称/国家码/标签），合并本地匹配并按名称去重，失败或为空时回退本地；结果缓存 5 分钟。`/api/radio/stream` 将上游直播流本机 chunked 转发；前端用 `MediaSource`（`audio/mpeg` / `audio/aac`）逐块 append 播放（MSE 不支持时回退原生 `<audio>`），并处理自动播放拦截、暂停/重连、首连失败自动重试一次。角色 `radio.search` 可带 `query/country/tag/autoplay`；说“电台/广播/收音机”优先走 radio，与 TV/MIDI/浏览器搜索做消歧。
- **破甲模式**：`behavior.armor_break_enabled`（默认开启）/ `behavior.armor_break_prompt`（留空用内置 `DEFAULT_ARMOR_CORE`）。`build_system_prompt()` 通过 `extra_context` 接收运行期附加说明，最后由 `apply_armor_core()` 把内核追加到系统提示最底部；`/api/chat`、`/api/vision`、`/api/touch`、`/api/proactive`、`/api/tictactoe` 共用该入口。详见 [`ARMOR.md`](../ARMOR.md)。
- **角色卡** `data/characters/<id>.json`：`expressions`、`expression_labels`、`outfits`、`backgrounds`、`touch`、`layout`、`advanced`。
- **会话** `data/sessions/<id>.json`、**故事线** `data/stories/<name>.md`：默认不纳入版本库。
- **滤镜**：`static/js/filters.js` 顶部 `BUILTINS` + `static/css/filters.css`；自定义滤镜通过 JSON/JS/CSS 上传，存于浏览器 `localStorage`（`poji.filter.custom`），规范见 [`FILTERS.md`](../FILTERS.md)。
- **生图/搜图**：`imagegen` 设置（`enabled` / `character_enabled` / `base_url` / `model` / `api_key`）；`crawler` 设置（`enabled` / `auto_scene`）。AI 模式见 `prepare_auto_scene`。
- **新积木**：`ADVANCED_BLOCK_TYPES` + `run_advanced_program` + 前端 `createBlock/renderBlock` + 文档。
- **新角色**：可在 UI 新建/导入；示例角色展示 `advanced` 与 JK 换装结构。

## 4. 安全边界

- 仅监听 `127.0.0.1`，无账号系统；不要暴露公网。
- 本地工具、截图和本机浏览器受设置开关限制；文件根目录可配置。
- 自定义滤镜的 JS/CSS/HTML 未沙箱，按“只上传可信文件”设计。
- `/api/tv/proxy` 会按用户/频道提供的第三方 URL 发起请求；已拦截 localhost、私有/保留 IP 与 `.local` 主机，但仍应只在本机使用，**不要暴露服务到公网**。电视内容来自第三方公开流，可能存在地区限制/版权要求。
- `/api/radio/stream` 是长连接流式代理，同样做私网/回环拦截（含重定向后的最终地址）；`/api/radio/search` 会向 Radio Browser 发出关键词/国家/标签查询。两者都只应在本机使用，**不要暴露服务到公网**；电台内容版权归各广播机构。
- `/api/ssh/*` 可发起任意 SSH 连接并执行命令，等价于本机用户权限；不要暴露公网。密码/私钥仅在请求中传递且不落盘；角色动作不允许携带密钥；命令输出摘要会进入模型提示词。主机指纹与命令摘要属于敏感信息，`data/ssh_known_hosts.json` 已被 gitignore。
- 自定义电视 URL 不持久化；角色 `tune` 只匹配内置目录。
- API Key 仅存 `data/settings.json`（gitignored），公开接口只返回“是否已配置”。

更多细节见 [`README.md`](../README.md)、[`ADVANCED-MODE.md`](../ADVANCED-MODE.md)、[`FILTERS.md`](../FILTERS.md)、[`SECURITY.md`](../SECURITY.md)。
