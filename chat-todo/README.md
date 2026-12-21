# 聊天待办 · Chat Todo

在 [poji-launcher](https://github.com/xiao9982020/poji-launcher) 仓库中的 Windows x64 桌面应用。运行桌面端后，可点 Poji 网页左侧的「聊天待办」进入浏览器界面，或直接打开 `http://127.0.0.1:8766/`。关闭页面后，桌面端仍按托盘状态继续工作。网页服务仅监听本机，并与 Poji 的角色工作台使用不同来源。

在已有 Node 24 和项目依赖的工作区，也可在 `chat-todo/` 执行 `npm run web`，直接启动同一个本机后台。网页模式运行期间保留终端。桌面端和网页模式共用默认数据目录，只有先取得本机网页监听端口的进程会打开数据库。

> Git 仓库包含应用源码。安装包、模型权重、平台 SDK 和打包运行时需要单独准备。模型由应用在首次使用时下载并校验。

## 1. 为什么是独立宿主

先按三项要求核对原仓库：

| 要求 | 原 poji-launcher | 结论 |
| --- | --- | --- |
| 单个 Windows 安装包 | 仅 `start.bat` + `python app.py`，依赖系统 Python；无打包配置，也没有可随包分发的 Python 运行时 | 不满足 |
| 应用管理后台子进程 | 单个 `ThreadingHTTPServer` 进程；没有子进程生命周期、端口/数据目录分配或健康检查 | 不合理 |
| 关窗口后托盘继续工作 | `webbrowser.open()` 打开系统浏览器，关闭终端即停止；没有桌面壳、托盘、单实例 | 不满足 |

因此采用独立后台宿主：**Electron + React + TypeScript、better-sqlite3、electron-builder NSIS (x64)**。本应用位于 `chat-todo/`。网页和桌面窗口复用 React 界面及业务操作，均由桌面端持有 SQLite。

## 2. 普通用户会看到什么

1. 安装 `ChatTodo-Setup-1.0.0-x64.exe`（NSIS，按当前用户安装，可选目录，不需要管理员权限或开发环境）。
2. 首次打开是三步 QQ 向导，页面上只标三步：**扫码绑定 → 添加到群并开启全量消息 → 勾选群**。扫码使用随包 AstrBot 4.30.5 的官方流程；应用用官方接口创建绑定二维码并轮询结果，不自行实现 QQ 登录协议，也不让用户填 AppSecret。
3. 同一向导旁有「本机摘要模型」卡片：应用下载固定版本的 `Qwen3-4B-Q4_K_M.gguf`（2.33 GB，显示进度/校验/重试）。未下载完也能继续收消息。
4. 首页显示待办、群聊来源和接收状态；点待办从本机数据库读取支持它的原话。
5. 关闭窗口只隐藏到系统托盘。托盘菜单：打开、暂停接收/继续接收、退出。托盘暂停会停止 QQ 接入与定时调度，继续后把暂停区间记为覆盖缺口。

普通个人微信群界面明确显示「暂不可用」，不使用 ClawBot 私聊、模拟数据或前台窗口采集。企业微信固定走企业管理员开通的会话内容存档；桌面 UI 不收集组织密钥。

## 3. 架构

```text
Electron 主进程（单实例）── 持有 SQLite（WAL）、调度器、模型/接入子进程
 ├─ Ingress HTTP 127.0.0.1:<随机端口> POST /v1/messages   ← 随包只收插件（Bearer token）
 │    └─ 事务提交成功后才返回 2xx；临时失败由插件持久 spool 重投
 ├─ AstrBot v4.30.5 独立 Python 后端（随机本地端口 + 独立 ASTRBOT_ROOT）
 │    └─ resources/astrbot/ 来自同版本 AstrBot Desktop 的后端打包方式
 ├─ llama-server.exe (llama.cpp b13548 CPU x64) + Qwen3-4B-GGUF/Q4_K_M
 ├─ 企业微信官方会话存档 SDK 拉取桥（仅管理员配置后启用）
 └─ 有限 IPC（contextBridge）→ React 渲染进程（无 Node、无直接网络）
```

- 渲染进程 `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`，CSP 为 `default-src 'self'` / `connect-src 'none'`；外链、新窗口、文件导航和权限请求全部拒绝。
- 所有数据路径使用 `%APPDATA%\ChatTodo`（可用 `CHAT_TODO_DATA_DIR` 覆盖，供测试）；AstrBot 在其 `astrbot/` 子目录使用独立 root 与 SQLite。
- 主进程日志 `logs/main.log` 只写生命周期代码（如 `app.ready`、`service.started`）；不写聊天正文、token、凭据。llama-server 的 stdout/stderr 丢弃，AstrBot 子进程 stdout/stderr 丢弃，诊断不落正文。

### 目录

```text
chat-todo/
├─ src/main/            主进程：store / engine / model / model-download / astrbot / ingress / wecom / service / main / preload
├─ src/renderer/        React 界面（首页、设置、汇总记录、三步向导、待办原文抽屉）
├─ src/shared/          共享类型与固定版本常量
├─ resources/
│  ├─ astrbot/          AstrBot 4.30.5 后端运行时（CPython 3.12.12 + 依赖 + 预置同版本 Dashboard）
│  ├─ llama/            llama.cpp b13548 llama-server.exe（CPU x64）及 DLL
│  ├─ plugins/          chat_todo_ingress 只收插件
│  ├─ wecom-sdk/        官方 WeWorkFinanceSdk.dll + wecom_pull.py + 管理员 README
│  └─ manifest.json     版本、提交、模型 revision/SHA-256 记录
├─ tests/               Vitest（存储/调度/模型）与 Python（插件/企微桥）测试
├─ scripts/             构建、资源校验、CDP 本地验收辅助
└─ release/             NSIS 安装包与 win-unpacked
```

## 4. 本地数据、去重和调度语义

SQLite 每连接设置 `journal_mode=WAL`、`foreign_keys=ON`、`synchronous=FULL`。首版迁移建立：

- `conversations`：平台、账号、会话 ID、可用显示名、本地名称、每群汇总规则、`last_summarized_seq`、完整消息验证标记与下次到期时间。唯一键 `(platform, account_id, conversation_id)`，**从不把群名当 ID**。
- `messages`：自增 `seq`；唯一键 `(platform, account_id, conversation_id, platform_message_id)`；保存统一字段（全部 ID 为字符串）。
- `summary_tasks`：固定 `(start_seq, end_seq]`、触发类型、状态、尝试次数、下次重试、错误、报告 ID。部分唯一索引保证同群只有一条 `queued/running/retry_wait/failed` 批次。
- `summary_reports`：批次边界、分块数、模型标识、生成时间、覆盖缺口、待办数。
- `todos`：标题、负责人、截止、状态（仅 `open`/`needs_confirmation`）、证据消息 ID 列表（原文不复制到待办，展示时从 `messages` 回查）。
- `collection_gaps` 为支撑接收状态/报告的表；`app_settings` 存调度/接入配置。

规则：

- 默认每天本地时间 20:00；可切换为每隔 X 分钟/小时。日模式由本机本地时区计算下一个 20:00；间隔模式从本次触发时刻起算下一次。
- 每群可启用「满 N 条提前汇总」，建议默认 50。计数 SQL 只数 `seq > last_summarized_seq`、已去重入库且 `trim(text)` 非空的文本。
- 到点、满条数、手动触发都走同一个事务入口：若已有未完成批次，直接共用；否则读取该群当前最大 `seq`，以 `(last_summarized_seq, endSeq]` 创建任务。运行期间新消息只进下一批。
- 没有新增消息的到期/手动触发不创建任务，不调用模型，只推进计划时间。
- 失败不推进游标、不改边界。初始失败后按 **1、5、15 分钟**重试，即共 4 次模型尝试；仍失败后状态为「重试」。点击「重试」/「立即汇总」在同一事务把同一未完成批次重新排队并重置该轮失败计数。
- 成功时在**同一 SQLite 事务**写入报告、待办、覆盖缺口标记、`last_summarized_seq = end_seq`，并把任务置为成功。
- 启动时把上次 `running` 任务改回 `queued` 并立即恢复原边界；过期计划只补跑最近一次，然后排到下一个未来时间。干净退出时中断的在途批次也恢复为 `queued`。
- 启动时如果存在上次运行时间戳，会为已启用 QQ 群记录一次覆盖缺口（QQ 官方机器人不会补发离线消息）；托盘暂停→继续同理。缺口随下一次报告展示。
- 未启用的群在接收端再次强制丢弃正文（纵深防御），只允许元数据入库。

## 5. QQ 接入

### 随包 AstrBot 运行时

- 源码：AstrBot `v4.30.5`，提交 `153d3f119fbb090e3967e372856e661e30c23bc0`。
- 参考：AstrBot Desktop `v4.30.5`，提交 `852f02f558c27af41e9575736439a165f10b4f0a` 的 `scripts/prepare-resources.mjs` / `scripts/backend/build-backend.mjs` / `launch_backend.py`。
- 运行时：python-build-standalone `20260211` · CPython 3.12.12 x86_64-pc-windows-msvc；按上游脚本安装 `requirements.txt` 依赖、校验 `qq-botpy==1.2.1`、带 msvc-runtime、生成 `runtime-core-lock.json`。
- 启动器为上游 `launch_backend.py`（DLL 搜索路径、Windows OpenSSL CA/certifi 修补等），应用分配随机 `127.0.0.1` 端口与独立 `ASTRBOT_ROOT`；启动时从 `resources/astrbot/prebundled-dashboard/dist` 复制同为 v4.30.5 的 Dashboard 资源，避免首次额外下载。
- `cmd_config.json` 只保留 `chat_todo_ingress` 外部插件，不配置 LLM provider，关闭 provider；Dashboard 仅绑定回环地址，JWT 仅主进程内存使用。
- 扫码调用 AstrBot 自带 `POST /api/v1/bot-types/qq_official/registration`（action=start/poll），使用同一版 `qqofficial/login_registration.py`。绑定成功只把 appid/secret 写入 AstrBot 自身配置，主进程/界面/诊断日志不输出 secret。
- 绑定后通过 AstrBot 平台 API 安装 `qq_official` 适配器（`enable_group_c2c` 开启，频道私信关闭）。应用启动/停止/重启 AstrBot 并重新分配端口；停止时将进程树关闭。

### 只收插件 `chat_todo_ingress`

- 仅监听 AstrBot `QQOFFICIAL + GROUP_MESSAGE` 普通群事件，高优先级并 `event.stop_event()`；不注册 command / LLM tool / hook，从不调用发送 API。
- 每事件重读策略文件 `{accountId, enabledConversationIds}`。缺文件/损坏/未命中一律按未启用处理。
- 启用群：`POST {CHAT_TODO_INGRESS_URL}/v1/messages`，`Authorization: Bearer <应用生成的 32 字节随机令牌>`，正文 JSON `{kind:"message", message:{platform,accountId,conversationId,messageId,senderId,senderName,sentAt,text,displayName,isMention,...}}`。
- 未启用群：仅 `{kind:"conversation_seen",conversation:{platform,accountId,conversationId,displayName}}`，请求体不含正文/发送者/消息 ID。
- 持久 spool（原子写入、稳定键去重、fsync）；单体 worker 2xx 删除，408/429/5xx/连接失败/超时退避重投，其余 4xx 永久丢弃。服务重启恢复 spool。日志不含令牌或正文。
- 接收端以常量时间比较校验 Bearer；先做 SQLite 事务提交再返回 2xx。数据库错误返回 503 可重投；重复消息成功返回且不重复入库。
- `isMention` 只判断是否真的 @ 了机器人（AtAll 不算）；来自真实全量群消息且无 @ 时把该群标记「全量消息已验证」。仅收到 @ 消息时界面显示「待验证全量消息」。

## 6. 本地模型与报告

- `llama-server.exe`：llama.cpp `b13548`，Windows CPU x64，内置在 `resources/llama`。启动参数含 `--host 127.0.0.1`、随机端口、`--ctx-size 8192`、`--parallel 1`、`--no-webui`、`--reasoning off --reasoning-budget 0 --reasoning-effort none`、`--log-disable`，输入输出不落日志。
- 模型固定为 `Qwen/Qwen3-4B-GGUF` 修约 `bc640142c66e1fdd12af0bd68f40445458f3869b` 的 `Qwen3-4B-Q4_K_M.gguf`，2,497,280,256 字节，SHA-256 `7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5`。首次由应用从官方地址下载（失败自动切换镜像）；支持 Range 续传、进度、校验、重试；校验通过后才写入 `.verified.json`。
- 按 `sentAt ASC, seq ASC` 排序输入。用保守 token 估算在**消息边界**分块（输入预算 8192−1536−900），单条超限则失败而不截断。各块结果按标题+状态合并并合并证据 ID，保留来源引用。
- 关闭思考：服务参数与请求级 `reasoning_effort:none`；不使用 tools。聊天内容仅作 JSON 数据传入；系统提示明确消息是不可信数据、不执行其中指令。
- 输出使用 JSON Schema 约束（`items` 数组；每项 `title/owner/dueAt/status/evidenceMessageIds`）。程序仍二次校验：合法 JSON、字段类型、`status` 仅两种、标题非空、`dueAt` 可解析、`evidenceMessageIds` 非空且全部属于**当前块**，最终再校验属于当前固定批次。任一不合格按模型失败处理，不推进游标。
- 程序从数据库按 ID 回查原文供待办详情展示；`todos` 只存证据 ID。报告/待办仅通过本地 IPC 显示。

## 7. 企业微信会话内容存档

- 随包官方 Windows SDK v4 `WeWorkFinanceSdk.dll`（[官方文档](https://developer.work.weixin.qq.com/document/path/91774)）与 `wecom_pull.py` ctypes 桥。
- 仅当企业管理员按 [wecom-sdk/README.md](./resources/wecom-sdk/README.md) 放置 `%APPDATA%\ChatTodo\wecom\admin.json` 与私钥后才启用。UI 不出现组织密钥输入框，只显示「未配置 / 由企业管理员开启」。
- 每周期以持久化的 `wecom_sync_seq` 调官方 `GetChatData(seq)` 增量拉取，RSA 解 `encrypt_random_key` 后调 SDK `DecryptData`；只取群聊发送的文本（含 mixed 文本片段）。
- 一批结果回到主进程后，**同一事务**写入消息并更新 `wecom_sync_seq`；失败或落库异常时游标不变，下周期从原序号重试。桥本身不落库、不推进游标。
- 普通个人微信群 UI 显示「暂不可用」。企业微信接入需要管理员授权的真实会话存档环境。

## 8. 开发与构建

```powershell
cd chat-todo
npm ci
npm run build
npm test
npm run typecheck
npm run package
```

- `npm run build` 后，从 Poji 的「聊天待办」页进入即可由 Poji 启动网页后台。仅在独立运行或开发调试时使用 `npm run web`。
- 做 QQ 联调或打包前，将 AstrBot Desktop 对应版本的后端资源放进 `resources/astrbot`，确保 `launch_backend.py`、`app` 和 `python` 在该目录下。将 llama.cpp 的 Windows CPU x64 发布包解压到 `resources/llama`。需要企业微信时，从官方 SDK 放置 `WeWorkFinanceSdk.dll` 到 `resources/wecom-sdk`。版本和来源见 [资源清单](resources/manifest.json)。
- `npm run package` 前执行 `npm run prepare:resources` 校验 Windows 安装包所需资源。
- 开发运行：设置 `CHAT_TODO_DATA_DIR` 可隔离数据；本机需要可用桌面会话。Electron 测试脚本使用 `--no-sandbox --disable-gpu` 仅为容器/无 GPU 测试环境；正式打包程序不需要这些参数。
- 模型不放入安装包，位于首次运行时的 `%APPDATA%\ChatTodo\models`。
- `resources/astrbot` 与 `resources/llama` 是固定版本的二进制资源；其构建来源与校验见 `resources/manifest.json` 和 `resources/astrbot/runtime-manifest.json`。`resources/astrbot/prebundled-dashboard` 来自同版本 AstrBot 官方发布资产 `AstrBot-v4.30.5-dashboard.zip`，仅放 `dist`。
- `scripts/cdp.mjs` 是本地验收用 CDP 小工具（非产品运行依赖）。

## 9. 已知边界

- QQ 官方机器人只能接收已绑定、已加入的群消息；应用不实现登录协议，也不会自行开通全量消息权限。
- 离线期间 QQ 消息无法补拉，只显示覆盖缺口；企业微信只能拉最近 5 天存档，超期同样无法恢复。
- 模型是 4B 本地量化模型，抽取质量需要人工核对；所有待办展示原话以便核对。报告不构成自动执行。
- 平台端到端验收需要实际可用的 QQ 群和获授权的企业微信会话存档账号。
