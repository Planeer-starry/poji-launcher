# NOTICE · 第三方素材与免责声明

## 代码与文档

Poji launcher 的源代码、文档、内置滤镜、积木引擎和示例代码以 **MIT License** 发布，版权归 **Xiao Xiangyi（肖湘毅）** 所有。详见 [`LICENSE`](LICENSE)。

## 示例角色与美术素材

为了让仓库可以开箱即用地体验双角色、换装、滤镜和 AI 场景功能，`data/characters/` 与 `static/assets/` 中附带了两名示例角色（小依 / 小夏）及其立绘、JK 制服差分和少量背景图：

- 这些图片为 **AI 生成 / 项目演示用途** 的示例素材；
- 它们 **不构成** 对任何第三方作品、真实人物、品牌或角色的授权声明；
- 如果你计划将本项目用于商业发布或公开分发，请自行确认这些示例素材的授权，或替换为你拥有权利的美术资源；
- 你可以在“角色 → 资源/角色管理”中删除或替换这些示例素材。

## MIDI / 电视 / 电台 / SSH 小组件

- **音色**：`static/js/midi.js` 中的 Roland 风格音色（SC-55 / JV-1080 / Juno-106 / D-50 / TR-808 / TB-303 等）是使用 Web Audio API 实时合成的**风格化模拟**，不包含任何 Roland 原厂 ROM、采样或受版权保护的音色库；相关名称是其各自权利人的商标，本项目与 Roland 无关联。
- **hls.js**：`static/js/vendor/hls.min.js` 来自 [video-dev/hls.js](https://github.com/video-dev/hls.js)，使用 Apache License 2.0；许可证全文见 `static/js/vendor/HLS-LICENSE.txt`。
- **电视频道目录**：`static/assets/tv/channels.json` 的频道元数据参考 [iptv-org](https://github.com/iptv-org/iptv) 公开目录，并补充官方公开 HLS 地址。直播内容、频道名称、台标与节目版权归各广播机构所有；本项目**不托管、不录制、不存储**任何直播流，仅在本机按用户操作临时转发公开地址。公开源可能随时失效或受地区限制，请遵守所在地法律与各频道条款。
- **MIDI 文件**：导入的用户 MIDI 只在浏览器内解析和播放，不上传到本项目任何服务器（项目本身也没有服务器）；导出文件由浏览器本地生成。
- **电台目录**：`static/assets/radio/stations.json` 为本地精选的公开网络电台直链；在线搜索使用 [Radio Browser](https://www.radio-browser.info/) 社区维护的公开电台目录（本项目仅查询其公开 API，不隶属于 Radio Browser）。电台名称、节目、流媒体与商标归各广播机构所有；本项目**不录制、不存储**直播内容，仅在本机按用户操作临时转发公开流。部分源可能失效、被地区限制或随时下线，请遵守当地法律与电台条款。
- **Radio Browser**：`/api/radio/search` 会向 `*.api.radio-browser.info` 发送搜索请求；不会上传本机角色/会话数据，仅发送搜索关键词、国家/标签过滤条件与通用 User-Agent。
- **SSH 连接**：使用可选的 [paramiko](https://www.paramiko.org/)（LGPL-2.1）及其依赖 cryptography、bcrypt、PyNaCl、cffi、pycparser、invoke；这些库**未随仓库打包**，由用户按 `requirements.txt` 自行安装，并受各自许可证约束。SSH 连接目标、服务器主机密钥指纹、命令与输出均由用户自行选择/产生；本项目不收集这些数据，但命令输出摘要会发送给用户配置的 AI 模型以支持角色回答，请自行评估敏感信息。
- **主机指纹文件**：`data/ssh_known_hosts.json` 仅保存主机地址与公钥指纹，用于防范中间人攻击；属于本机隐私数据，已被 `.gitignore` 排除。密码、私钥、口令不写入该文件，也不写入任何本项目的会话/故事数据文件（落盘前自动打码）。
- **对话中提供 SSH 凭据**：角色可用你在当前对话消息中提供的密码/私钥登录；该消息会发送给你配置的 AI 模型服务商，这是模型对话的固有性质，本项目无法避免。会话与故事落盘时会自动打码，但 AI 服务商端如何处理消息由其条款决定；敏感服务器建议在小组件中手动连接或使用本机密钥。

## 接口与服务

本项目**不内置**任何 API Key，也不隶属于以下服务商；使用时需要你在本机设置里填写自己的 API 凭据，并遵守各自的服务条款：

- 对话 / 视觉：任何 OpenAI Chat Completions 兼容接口（示例配置：DeepSeek）
- 生图：任何 OpenAI Images 兼容接口（示例配置：SenseNova）
- 地图 / 位置 / 天气：腾讯 LBS、和风天气、Open-Meteo、高德公开瓦片
- 搜索 / 图片：Bing、360 图片、Safebooru 等公开页面
- 本地工具（可选）：`pyautogui`、`pyperclip`、`RapidOCR`

AI 生成图片可能带有服务商水印；生成内容不代表本项目立场。

## 字体与图标

界面使用系统中文字体与内联 SVG 图标，未打包第三方字体文件。

## 免责声明

本项目按“现状”提供，不附带任何明示或暗示担保。使用本地文件/桌面控制、自定义滤镜脚本、AI 生成内容等功能所产生的风险由使用者自行承担。请勿在未授权的设备或数据上运行本地工具功能。
