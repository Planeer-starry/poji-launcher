# data/ 目录说明

Poji launcher 是一个**本地优先**应用；所有角色、会话、故事线和设置都保存在本机，不会上传到本项目服务器（项目本身也没有服务器）。

## 内容

```text
data/
  characters/            角色卡（JSON）
  sessions/              会话（JSON，默认被 .gitignore 忽略）
  stories/               故事线 Markdown（默认被 .gitignore 忽略）
  settings.example.json  设置模板（无密钥，可复制为 settings.json）
  settings.json          你的真实设置与 API Key（被 .gitignore 忽略）
```

## 首次运行

```bash
# 可选：从模板创建本地设置（也可以直接在应用里保存设置，系统会自动生成）
cp data/settings.example.json data/settings.json
```

示例角色 `xia.json`（小夏）与 `xiaoyi.json`（小依）已包含在仓库中，可以直接体验对话、双角色、JK 换装、高级积木、滤镜和 AI 场景。

## 不要提交这些内容

`.gitignore` 已排除：

- `data/settings.json`（含 API Key、生图 Key、地图 Key 等）
- `data/sessions/*.json` 与 `data/stories/*.md`（个人对话记录）
- `data/*.log`、`data/*.bak*`（错误日志与备份）
- `data/ssh_known_hosts.json`（SSH 主机公钥指纹记录；不含密码/私钥，但会暴露你连接过哪些主机）
- `static/assets/uploads/`、`static/assets/audio/`、运行期生成的背景图
- `runtime/`（便携 Python；不随源码仓库分发）

如果你 fork 后想保留自己的角色或对话，请确认其中不含隐私信息后再提交。

## 数据格式

- 角色：见 `characters/xia.json`（高级模式/双角色字段为 `advanced`）
- 设置模板：见 `settings.example.json`，各字段含义见应用“设置”页与 `README.md`
- 会话恢复：由设置 `behavior.resume_last` 控制
- 故事线：Markdown 备份，可在“记忆”页复制/查看

## 备份建议

直接把整个 `data/characters/` 和 `data/sessions/` 复制到安全位置即可；角色也可在“角色工作台”里导出 `.poji.json` 角色包（含高级模式和素材引用信息）。
