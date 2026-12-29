# 变更记录

## v1.0.0 — 2026-12-29

首个公开版本：扩展 **1.0.0** + 可选本地 Helper **1.0.0**。Helper 不在扩展 zip 内，Release 另提供 Helper 源码包。

### 扩展

- 在 X 帖子操作栏注入 **截图 / 存图 / 一键收藏** 三个按钮；支持转贴（已转贴）帖、自动补赞、原文/译文分离、长帖分块截图。
- 按作者数字 ID 归档，生成 `author.txt` 与 `作者索引.html`；记录作者改名历史。
- 弹窗包含保存目录、输出方式、截图清晰度、原图、视频/GIF、HLS 合并、GIF 转码、文案/元数据、Helper 地址/令牌等设置。
- 弹窗界面精简：移除控件说明小字、静态提示、折叠提示和隐私脚注；只保留「仅 ZIP」的归档/重复收藏/失败保护动态提醒，以及 “Helper（可选）安装说明（GitHub）” 链接。
- **输出方式**：原文件（默认）、原文件 + ZIP、仅 ZIP（归档模式；再次收藏重新采集并保留旧 ZIP）。仅 ZIP 有动态提醒；一键收藏不完整或 ZIP 失败时不生成 ZIP、不删除原文件。
- **仅 ZIP** 成功后作者索引/`author.txt` 标注（ZIP）并链接 ZIP；产生新散文件时恢复目录链接。
- 未连接 Helper 时自动回退到页面内截图/下载流程；基础功能仍可用，但重复收藏可能产生 `(1)` 文件。

### Helper（可选）

- 本地 HTTP 服务，默认 `127.0.0.1:18777`；`GET /ping` 及串行作业队列。
- 后台浏览器截图、原图下载、增量收藏（`/inspect`）、显式重新截图、直接写盘。
- `POST /media`：保存视频/GIF 的最高码率渐进式 MP4。
- `POST /hls`：仅 HLS-only 的 VOD 视频用浏览器下载分片并由本地 ffmpeg 合并为 MP4。
- `POST /gif`：把已保存的 `gif_N.mp4` 有损转成 `.gif`，保留 MP4。
- `POST /zip`：无依赖 stored ZIP；隐藏临时文件 + fsync + 完整重读 CRC32 校验 + 原子改名；`copy` 保留原文件（已有同名 ZIP 跳过），`only` 校验成功后删除帖子目录。
- `POST /choose-folder`：Windows 系统文件夹选择框，修改保存根目录并立即生效（不进入串行队列）。
- Windows 启动/登录脚本：`start-helper.cmd`、`login.cmd`；配置模板 `config.example.json`。安装步骤见 `helper/README.md`。

### 版本与构建

- 扩展 1.0.0（13 个加载文件）；扩展包 `dist/x-post-capture-v1.0.0.zip` 为 **105,481 bytes**，SHA-256 `9edfbfc6a12608ae6cd4b03539fd23b5e61dbb62c644193243d43b71370d5e82`，附同名 `.sha256`。
- Helper 1.0.0；Helper 包 `dist/x-post-capture-helper-v1.0.0.zip` 为 **95,199 bytes**，SHA-256 `4cea22ae6a9e171fb2b1bb57ac0809d70837669c88144f29d0a4e817d836d140`，附同名 `.sha256`。
- Helper 依赖通过 `pnpm install` 或 `npm install` 安装（`playwright-core@1.66.1`、`@ffmpeg-installer/ffmpeg@1.1.0`）；仓库与 Release 包均不包含 `node_modules`、登录 profile 或 ffmpeg 二进制。
### 验证说明

功能代码来自已实测正常的版本；公开整理后未再次进行真实 X/真实浏览器端到端回归。本仓库不包含私有开发测试套件；公开发布前做了语法检查、弹窗静态/假 DOM 检查、构建和 ZIP/源码哈希核对。真实使用问题请提交 GitHub Issue。

### 已知限制

- Helper 完整功能面向 Windows；基础扩展功能可在 Chrome/Edge 使用。
- HLS 仅支持 VOD、fMP4/TS、AES-128；不支持直播、DRM、BYTERANGE 等（见 Helper README）。
- GIF 转码有损并保留 MP4；仅 ZIP 归档后无法对旧 ZIP 做增量补全；旧式 `handle_帖子ID` 目录不支持仅 ZIP，也不自动迁移。
- 不提供 Firefox 版本；X DOM/GraphQL 改版可能导致功能失效。

## 许可证

MIT License（见 [LICENSE](LICENSE)）。第三方依赖保留各自许可证；详见 README 与 Helper README。
