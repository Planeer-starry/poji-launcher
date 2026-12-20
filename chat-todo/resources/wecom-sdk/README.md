# 企业微信会话内容存档拉取桥（wecom-sdk）

本目录包含：

- `wecom_pull.py`：只读拉取桥。通过 ctypes 调用官方 `WeWorkFinanceSdk.dll` v4 的
  `NewSdk / Init / GetChatData / DecryptData / GetSliceLen / GetContentFromSlice /
  NewSlice / FreeSlice / DestroySdk` 等真实导出，使用企业管理员提供的凭据拉取一批
  会话存档、解密并输出纯文本记录。
- `WeWorkFinanceSdk.dll`：随应用提供的官方 x64 SDK（请勿删除或替换成未知来源文件）。

> **未实际联调声明（请先阅读）**
>
> 本次实现**没有**使用真实企业微信租户、真实 `corpid` / 会话存档 Secret / 管理员私钥
> 或真实存档数据做过端到端联调，也没有验证真实网络拉取、真实代理、真实多版本私钥轮换。
> 已验证的内容只有：按官方 v4 头文件绑定的 ctypes 导出、真实 DLL 的
> `NewSdk / NewSlice / FreeSlice / DestroySdk` 冒烟、用临时生成的 RSA 密钥验证
> PKCS1v15 解密、以及针对官方文档形态 JSON 的纯函数单测。测试不会发起真实 QQ 或
> 企业微信网络请求，也不代表租户侧已经成功拉取过数据。

## 1. 管理员前置条件

以下操作只能由企业微信管理员在企业管理端完成，普通用户界面不会收集、显示或记录这些密钥：

1. 在企业管理后台开通「会话内容存档」并确认租户具备相应服务/调用额度；在
   「管理工具 → 会话内容存档」获取 **企业 ID（corpid）** 和 **会话内容存档 Secret**
   （不是自建应用的普通 secret）。
2. 生成一对 RSA 密钥（建议 2048 位），把**公钥**上传到会话内容存档后台并记下公钥版本
   （例如 `1`）；**私钥**只保存在管理员本机。若轮换过公钥，可以把各版本私钥都保存下来。
3. 按企业微信后台要求把运行本应用的机器的公网出口 IP 加入白名单，并确保该机器可访问
   `https://qyapi.weixin.qq.com`。如需走代理，准备代理地址和账号密码。
4. 注意企业微信的**五天窗口**：会话存档接口只允许拉取最近 5 天内的记录，超期数据无法补拉
   （SDK 可能返回 `10010 数据过期`）。请让桌面应用保持运行、定期拉取；本桥不负责补偿
   五天以前的数据。

## 2. 放置 admin.json 与私钥

### 默认位置

Windows 下，未设置 `CHAT_TODO_DATA_DIR` 时数据目录是 `%APPDATA%\ChatTodo`，因此管理员配置的
默认路径是：

```text
%APPDATA%\ChatTodo\wecom\admin.json
```

应用也支持环境变量 `CHAT_TODO_WECOM_ADMIN_CONFIG` 指向其他文件（主进程会读取它并传给本桥）；
开发/测试时还可用 `CHAT_TODO_DATA_DIR` 改变数据目录。**这两个环境变量只指定路径，不要把
密钥内容放进环境变量或命令行。**

### 放置步骤（管理员本机）

1. 创建目录 `%APPDATA%\ChatTodo\wecom\`（或 `CHAT_TODO_DATA_DIR` 下的 `wecom\`）：

   ```powershell
   New-Item -ItemType Directory -Force "$env:APPDATA\ChatTodo\wecom" | Out-Null
   ```

2. 把管理员私钥 PEM 文件放到该目录（例如 `private_key.pem`），只给当前 Windows 用户读取权限。
3. 用文本编辑器在该目录新建 `admin.json`（例如 `notepad "$env:APPDATA\ChatTodo\wecom\admin.json"`），
   按下面的契约填写占位符对应的真实值。不要把 `admin.json` 或私钥提交到版本库、发到群聊、
   上传网盘或粘贴到工单。
4. 用**应用自带的 Python**（其中已包含本桥需要的 `cryptography`）验证并首次拉取（打包版一般位于
   `<安装目录>\resources\astrbot\python\python.exe`；开发树中是
   `E:\dev\vendor\AstrBot-desktop\resources\backend\python\python.exe`）。PowerShell 示例：

   ```powershell
   $py = "$env:ProgramFiles\ChatTodo\resources\astrbot\python\python.exe"  # 按实际安装目录调整
   $sdk = "$env:ProgramFiles\ChatTodo\resources\wecom-sdk"
   & $py "$sdk\wecom_pull.py" --config "$env:APPDATA\ChatTodo\wecom\admin.json" --seq 0 --limit 100
   ```

   开发目录中可直接从仓库根运行：

   ```powershell
   $py = "E:\dev\vendor\AstrBot-desktop\resources\backend\python\python.exe"
   & $py "resources\wecom-sdk\wecom_pull.py" --config "$env:APPDATA\ChatTodo\wecom\admin.json" --seq 0 --limit 100
   ```

   脚本成功时只向 stdout 打印一行 JSON（其中包含已解密的聊天正文，请勿把输出重定向到日志
   或聊天；桌面主进程会通过管道消费）。错误时 stdout 也只有一行安全的错误 JSON，退出码为 1。

权限收紧（可选、建议；`icacls` 的具体账号按当前 Windows 用户调整）：

```powershell
icacls "$env:APPDATA\ChatTodo\wecom" /inheritance:r /grant:r "$env:USERNAME:(OI)(CI)F"
```

### admin.json 契约

```json
{
  "corpid": "ww<企业ID>",
  "secret": "<会话内容存档Secret>",
  "private_key_path": "private_key.pem",
  "private_keys": {
    "1": "private_key_v1.pem",
    "2": "private_key_v2.pem"
  },
  "proxy": "http://127.0.0.1:8080",
  "passwd": "<代理账号:密码，可选>",
  "timeout": 10
}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `corpid` | 是 | 企业 ID；非空字符串 |
| `secret` | 是 | 会话内容存档 Secret；非空字符串，**不要填普通应用 secret** |
| `private_key_path` | 是 | 默认 RSA 私钥 PEM 路径；无口令保护的 PKCS#1/PKCS#8 RSA 私钥。相对路径相对于 `admin.json` 所在目录解析 |
| `private_keys` | 否 | 版本号（字符串，对应 chatdata 的 `publickey_ver`）→ 私钥 PEM 路径；相对路径同样相对于 `admin.json` 目录解析。未命中版本时回退到 `private_key_path` |
| `proxy` | 否 | 传给 SDK `GetChatData` 的代理地址，如 `http://127.0.0.1:8080` 或 `socks5://...`；默认空（直连） |
| `passwd` | 否 | SDK 代理账号密码（如 `user:pass`），不是私钥口令；默认空 |
| `timeout` | 否 | `GetChatData` 超时秒数，1–120 的整数，默认 10；建议 5–10 |

注意：

- 本桥不接受口令保护的私钥（`password=None`）。私钥格式或口令不对时会给出不包含密钥内容的错误。
- `private_key_path` 必填且即使本次没有消息也会尝试加载，便于尽早发现管理员配置错误；某些
  版本私钥只有在遇到对应 `publickey_ver` 的记录时才会加载。
- `proxy` / `passwd` 会传给 SDK；桥不会把它们或 `secret` 写到 stdout、stderr 或错误消息中。
- 配置文件大小上限 1 MiB，读取时按 UTF-8（可带 BOM）解析。

## 3. CLI

```text
python wecom_pull.py --config <admin.json> --seq <u64 string> --limit 100 [--sdk-dir <path>]
```

- `--config`：管理员 `admin.json` 路径（必填）。
- `--seq`：上次已确认的最大存档序号，十进制 u64 字符串；第一次拉取传 `0`（必填）。
- `--limit`：本次最多请求的消息条数，1–1000，默认 100。
- `--sdk-dir`：含 `WeWorkFinanceSdk.dll` 的目录，默认是 `wecom_pull.py` 所在目录；通常不需要传。
- 脚本使用应用自带的 Python；不读取普通用户 UI 的任何输入，也不会发起媒体下载（`GetMediaData`
  不在本桥范围）。

### 成功输出（stdout 恰好一行 JSON）

```json
{"ok":true,"maxSeq":"101","records":[{"archiveSeq":"100","messageId":"msgid","conversationId":"wr-roomid","senderId":"zhangsan","senderName":"zhangsan","sentAt":"2024-01-02T03:04:05.123Z","text":"纯文本"}]}
```

- `maxSeq`：本次 `chatdata` 中所有记录（包括被过滤的非群聊/非文本）的最大 `seq`，转为十进制
  字符串；若本次 `chatdata` 为空，则回显输入 `--seq`（规范十进制）。**仅 `seq` 字段有效才算成功。**
- `records`：只包含满足以下条件的记录：
  - 有非空 `roomid`（群聊；非群聊不输出）；
  - `action == "send"`（其他动作不输出）；
  - `msgtype == "text"` 且 `text.content` 非空（纯空白视作空），或
    `msgtype == "mixed"` 且 `mixed.item` 中 `type == "text"` 的 `content` 非空；
  - `mixed` 的文本片段按 `item` 原顺序直接拼接（`"".join`，不额外插入换行/空格）；图片等非文本
    片段忽略；空文本忽略；若没有非空文本（例如纯图片 mixed），整条不输出；
  - 无匹配记录时保留 `"records":[]`。
- 输出字段：`archiveSeq`（chatdata 的 `seq` 字符串）、`messageId`（明文 `msgid`，缺失时回退到
  chatdata 的 `msgid`）、`conversationId`（明文 `roomid`）、`senderId` 与 `senderName`（均取
  明文 `from`）、`sentAt`（由明文 `msgtime` 归一化的 UTC ISO-8601，固定毫秒和 `Z`，如
  `2024-01-02T03:04:05.123Z`；兼容毫秒或秒级输入）、`text`（提取的纯文本）。
- 一条被纳入输出的文本记录如果缺少 `msgid`、`from` 或有效 `msgtime`，属于解析失败：整批失败，
  不输出 `maxSeq`。

### 失败输出与退出码

```json
{"ok":false,"error":"GetChatData 失败（返回码 10001：网络错误）"}
```

- 任何失败都只输出 `ok:false` 与安全 `error`，**不包含 `maxSeq` 或 `records`**，进程退出码为 1：
  配置缺失/损坏、私钥/依赖、DLL 缺失/加载失败、`Init` 失败、`GetChatData` 返回码或 JSON
  `errcode != 0`、RSA 解密失败、SDK `DecryptData` 失败、明文 JSON/字段解析失败等。
- `errcode`/`errmsg` 会解析；错误消息只带数值 `errcode` 和截断/清理后的 `errmsg`，并会屏蔽配置中
  的 `secret`/`passwd`。不会输出 `corpid`、密钥、密文、聊天正文或原始异常堆栈。
- **不会因为单条解密/解析失败而悄悄跳过它并继续返回成功。** 任意一条 chatdata 记录的 RSA
  解密、SDK 解密、明文 JSON 解析，或纳入输出记录的必填字段校验失败，都会使整批失败；调用方
  不得推进 `syncSeq`，下次从原 `--seq` 重试。
- 非文本/非群聊/非 send 的记录仍会先完成解密与 `seq` 校验，然后按规则忽略；它们不会导致失败，
  且其 `seq` 会计入 `maxSeq`。

## 4. 存档序号与五天窗口语义（主进程集成契约）

- `GetChatData(seq, limit, ...)` 的 `seq` 是**上次已确认的最大序号**；SDK 只返回 `seq` 之后的
  记录。首次使用 `seq = 0`，`limit` 不超过 1000。桥每次只拉一批，不自动循环、不落库、不推进游标。
- 主进程收到 `ok:true` 后，必须在**同一个事务**里写入 `records` 并把 `syncSeq` 设为返回的
  `maxSeq`；只有事务提交成功才能对外承认新游标。若桥失败、超时、退出码非 0 或返回无法解析，
  或落库失败，则**保持原 `syncSeq` 不变**，下次以原序号重试。这样不会因为“消息已落库但游标没写”
  或“游标写了但消息没落库”而丢消息/重复推进。
- 因为桥只有在整批成功时才返回 `maxSeq`，任何单条解密/解析失败都不会让游标越过它。
- 企业微信只允许拉取最近 **5 天** 内的会话内容（超过可能返回 `10010 数据过期`）。若应用停机
  超过窗口，丢失的部分无法由本桥补回；桥不会伪造成功或跳过期数据。
- 升级/轮换公钥时：把旧版本私钥放入 `private_keys` 并保留默认 `private_key_path`，确保退避窗口内
  新旧 `publickey_ver` 都可解密；否则旧记录会 RSA 解密失败，整批不推进。

## 5. 测试

在仓库根目录（`chat-todo`）运行；使用后端自带 Python（含 `cryptography`）：

```powershell
$py = "E:\dev\vendor\AstrBot-desktop\resources\backend\python\python.exe"
& $py -m unittest discover -s tests/python -p "test_wecom_pull.py" -v
& $py -m unittest discover -s tests/python -p "test_chat_todo_ingress.py" -v
```

`test_wecom_pull.py` 使用合成的会话存档 JSON、临时生成的 RSA 密钥与假的 SDK 解密器验证
文本/mixed 提取、群聊/action 过滤、发送者/时间归一化、`maxSeq`、失败不推进等逻辑；并用真实
`resources/wecom-sdk/WeWorkFinanceSdk.dll` 做仅涉及 `NewSdk / NewSlice / GetSliceLen /
GetContentFromSlice / FreeSlice / DestroySdk` 的冒烟（不调用 `Init`、不发起网络请求）。如果
DLL 架构或依赖不允许加载，该冒烟测试会以明确原因 `skip`。

### RSA 解密的严格填充校验

`encrypt_random_key` 的 RSA PKCS#1 v1.5 解密由 `cryptography` 完成；同时实现会基于
`cryptography` 加载的 RSA 私钥参数独立复核 RFC 8017 的 PKCS#1 v1.5 填充结构
（`00 02 <至少 8 字节非零 PS> 00 <明文>`）。原因是 OpenSSL 3.2+ 对 PKCS#1 v1.5 启用了
implicit rejection：用错误私钥解密时可能不抛异常而返回伪随机字节。仅依赖
`private_key.decrypt(..., PKCS1v15())` 会让错误的 `publickey_ver` 看似解密成功，直到
`DecryptData` 才失败。严格复核后，错误的密钥版本/私钥会在 RSA 阶段就导致整批失败，
不会产生 `maxSeq`。密文长度必须等于私钥模数字节数，密文整数必须小于模数。

## 6. 本次未实际联调的点

- 未连接真实企业微信租户，未真实调用 `Init` / `GetChatData` / `DecryptData` 网络流程；
  没有真实 `corpid`、真实会话存档 Secret、真实管理员私钥或真实 `encrypt_random_key` /
  `encrypt_chat_msg` 样本。
- 未验证真实代理、IP 白名单、证书、限流、超时返回码以及公钥版本轮换。
- 明文 JSON 字段（`roomid`、`action`、`msgtype=text/mixed`、`msgtime` 毫秒、`msgid`、`from`）
  按企业微信会话存档文档的常见形态实现；真实租户可能存在未覆盖的新 `msgtype` 或字段变体，
  这类记录会被当作非文本忽略（不计入 `records`），但不会静默跳过解密失败。
- 以上内容需要在企业管理员提供真实凭据后，另行做受控环境联调；在完成之前不应宣称已端到端成功。
