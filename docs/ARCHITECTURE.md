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
   └─ static/*                      前端与素材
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
| `static/css/aero.css` | Windows 7 Aero 玻璃风格主视觉 |
| `static/css/advanced.css` | 双角色舞台、积木编辑器、大小面板、目标选择 |
| `static/css/filters.css` | 滤镜面板与 8 个预设的叠加层/动画 |

前端没有打包步骤；`app.js` 负责启动，`advanced.js` / `filters.js` 通过 `window.PojiAdvanced` / `window.PojiFilters` 暴露钩子。

## 3. 数据与扩展点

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
- API Key 仅存 `data/settings.json`（gitignored），公开接口只返回“是否已配置”。

更多细节见 [`README.md`](../README.md)、[`ADVANCED-MODE.md`](../ADVANCED-MODE.md)、[`FILTERS.md`](../FILTERS.md)、[`SECURITY.md`](../SECURITY.md)。
