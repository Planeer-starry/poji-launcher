# chat_todo_ingress

AstrBot 4.30.5 的只读 QQ 官方机器人群消息入站插件。它只把符合条件的
`qq_official` 普通群消息写入磁盘 spool，再由一个后台 worker 投递给本机的
「聊天待办」应用；**不调用任何发送 API，不注册 command / LLM tool / LLM hook，
并在处理器末尾 `event.stop_event()` 阻止 AstrBot 自动回复和命令继续执行。**

## 环境变量

由桌面主进程注入，不需要也不建议写进 AstrBot 配置文件：

| 变量 | 含义 |
| --- | --- |
| `CHAT_TODO_INGRESS_URL` | 本机入站服务基址，如 `http://127.0.0.1:12345`；插件 POST 到 `${URL}/v1/messages` |
| `CHAT_TODO_INGRESS_TOKEN` | 入站服务 bearer token；只放在 `Authorization` 请求头中，不写日志、不写 spool |
| `CHAT_TODO_POLICY_FILE` | 策略 JSON 路径；**每个事件重新读取** |
| `CHAT_TODO_SPOOL_DIR` | 持久化待发队列目录；不存在时创建 |

策略示例：

```json
{"accountId":"qq_official_<appid>","enabledConversationIds":["group-openid-1"]}
```

策略文件缺失、损坏、不是对象，或 `enabledConversationIds` 不是字符串数组时，
一律视为没有任何启用群，绝不默认全部启用。`accountId` 缺失时使用
`event.get_platform_id()`。

## 行为契约

- 只处理 `qq_official` 的普通群消息。QQ 官方频道消息在 AstrBot 中也标记为
  `GROUP_MESSAGE`，插件会检查原始消息的 `group_openid` / `channel_id` 以排除频道；
  私聊不在事件过滤器范围内。不处理的频道事件同样会 `stop_event()`，避免自动回复。
- 群 ID 永远取 `event.get_group_id()`（QQ 群 openid），群名只进入 `displayName`。
- `isMention` 只根据 AstrBot 消息组件中是否存在 `At(qq == self_id)` 判断；
  `AtAll` 不算，也不依赖适配器的 `force_group_mention` 私有标记。
- 启用群只发：

  ```json
  {"kind":"message","message":{"platform":"qq_official","accountId":"...","conversationId":"...","messageId":"...","senderId":"...","senderName":"...","sentAt":"2023-11-14T22:13:20.000Z","text":"...","displayName":null,"isMention":false}}
  ```

- 未启用群只发（绝不读取/携带正文、发送者或消息 ID）：

  ```json
  {"kind":"conversation_seen","conversation":{"platform":"qq_official","accountId":"...","conversationId":"...","displayName":null}}
  ```

- 投递成功：仅 HTTP 2xx。永久失败：除 408/429/5xx 之外的 4xx（以及 3xx，因为不跟随重定向）
  一律丢弃。连接失败、超时、408、429、5xx 按指数退避重试（上限约 60 秒）并保留
  spool 文件。连接失败包括 DNS/拒绝连接/断连等 `urllib` 网络异常。
- at-least-once：事件先原子写入 spool（同目录临时文件 + fsync + `os.replace`），
  文件名是 `accountId + conversationId + messageId` 的稳定 SHA-256 键；
  `conversation_seen` 使用 `accountId + conversationId` 自己的键。同一键已存在时去重。
  成功或永久失败后删除；临时失败保留并在重载/重启后由新 worker 恢复。
  因此极端崩溃窗口内可能出现重复 POST，由接收端按 `messageId` 去重。

## 实现与测试

- `ingress_core.py`：不依赖 AstrBot 的纯标准库核心（策略、payload、spool、worker、HTTP）。
- `main.py`：AstrBot 适配层（唯一处理器、过滤器和生命周期）。
- `requirements.txt`：无第三方依赖。
- 测试：`tests/python/test_chat_todo_ingress.py`。
