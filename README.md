# X 帖子收藏助手 v1.0.0

一个 Chrome / Edge 的 Manifest V3 扩展：浏览 X（Twitter）时，在帖子操作栏增加 **截图 / 存图 / 一键收藏** 三个按钮，用来保存整帖截图、原图、文案与作者归档，并可自动补赞。

**Helper 是可选组件。只安装扩展即可使用基础截图、存图和收藏；本地 Helper 用于后台截图、视频/GIF、HLS 合并、GIF 转码、ZIP 输出、自选保存根目录和增量补全。**

- 公开仓库：<https://github.com/GAOMULUONA/x-post-capture>
- 当前版本：扩展 **1.0.0**；Helper **1.0.0**
- 扩展发行包：[`dist/x-post-capture-v1.0.0.zip`](dist/x-post-capture-v1.0.0.zip)（13 个加载文件；**不包含 Helper**）
- Helper 发行包（可选）：Release 中的 `x-post-capture-helper-v1.0.0.zip`（Helper 源码，不含依赖和登录状态）

![v1.0.0](https://img.shields.io/badge/version-1.0.0-1d9bf0)

## 功能

### 只装扩展

- 在 X 帖子操作栏注入三个按钮：**截图**、**存图**、**一键收藏**。
- 页面内截图（含长帖分块拼接）、下载原图、保存文案（`post.txt`）与元数据（`post.json`）。
- 按作者数字 ID 归档：`作者ID/帖子ID/`；生成 `author.txt` 与 `作者索引.html`，记录改名历史。
- 一键收藏会自动检查并点亮爱心；截图/存图不点赞，也不会取消已有赞。
- 支持转贴（已转贴）帖：按钮出现在内层原帖操作栏，按原帖内容归档；引用卡片仍不抓取。
- 未运行 Helper 或未启用时自动回退到页面内旧版流程；基础功能仍可用，但重复收藏可能产生 `(1)` 文件。

### 安装

1. 从 [Releases](https://github.com/GAOMULUONA/x-post-capture/releases/latest) 下载 `x-post-capture-v1.0.0.zip`，解压到一个文件夹。
2. 打开 Chrome 或 Edge 的扩展管理页（`chrome://extensions/` 或 `edge://extensions/`），开启「开发者模式」，点「加载已解压的扩展程序」，选择解压出来的文件夹。
3. 刷新 X 页面即可使用。

只使用基础功能不需要 Helper。视频/GIF、HLS、GIF 转码、ZIP 输出、保存根目录等功能需要可选组件 Helper：下载 Release 中的 `x-post-capture-helper-v1.0.0.zip`，解压后进入 `helper/` 文件夹，按里面的 [README.md](helper/README.md) 安装。

## 使用

| 按钮 | 行为 |
| --- | --- |
| 📷 相机 | 只截图；Helper 模式下已有收藏时为显式重新截图（覆盖当前收藏的截图） |
| 🖼 图片 | 只下载/补全本帖照片；Helper 模式下已有照片跳过 |
| 📦 盒子 | 一键收藏：截图 + 原图 + 文案/元数据 + 自动补赞；开启视频/GIF、HLS、GIF 转码或 ZIP 时按设置处理 |

### 保存位置

Helper 模式：

```text
downloadRoot/<保存目录>/<作者数字ID>/<帖子ID>/
```

默认 `保存目录` 为 `X-Post-Captures`。每篇帖子独立文件夹。集合根目录会生成 `作者索引.html`，每个作者目录有 `author.txt`。

回退模式（未连接/未启用 Helper）：文件写入浏览器默认下载目录；没有 Helper 直接写盘和增量补全。

### 文件

- `post.png`：截图（旧目录可能保留 `post (1).png` 等 canonical 名称）
- `image_N.jpg`：原图（或 X 大图）
- `video_N.mp4` / `gif_N.mp4`：视频/GIF 的 MP4
- `gif_N.gif`：可选的 GIF 转码产物（保留原 MP4）
- `post.json` / `post.txt`：元数据/文案；`post.txt` 包含原文、译文（如有）和已保存文件
- `author.txt` / `作者索引.html`：作者归档与改名历史

### 回退模式

未启动、未启用或未连接 Helper 时，扩展自动回退到页面内截图/下载流程，并在提示中说明。

回退模式可用基础截图、原图、文案、作者归档和补赞，但以下功能不可用：

- Helper 增量补全、显式覆盖截图等 Helper 行为；
- 视频/GIF、HLS 合并、GIF 转码；
- 自选保存根目录；
- ZIP 输出。

回退模式重复收藏仍可能生成 `(1)` 文件；需要完整体验请安装 Helper。

## 输出方式与 ZIP

弹窗「保存设置」提供三种输出方式，默认 **原文件**：

- **原文件**：保持原文件，不生成 ZIP。
- **原文件 + ZIP**：保留原文件；「一键收藏」完整完成后在帖子目录同级生成 `<帖子ID>.zip`。已有同名 ZIP 会跳过，不会随增量刷新；删除 ZIP 后重新收藏可重新生成。
- **仅 ZIP**：生成新的 ZIP；已有同名 ZIP 时使用 ` (1)`、` (2)`… 保留旧 ZIP。ZIP 校验成功后删除该帖原目录，只保留 ZIP。

**仅 ZIP 是归档模式**：之后再次「一键收藏」会按未收藏重新采集，可能生成新的 ZIP，不会读取旧 ZIP 做增量补全。需要后续增量请选「原文件 + ZIP」。

**安全边界**：

- ZIP 在「一键收藏」全部写入后执行；「截图」「存图」仍写原文件、不打包。
- 截图/原图/视频/GIF/元数据任一项失败或未完成时，不生成 ZIP、不删除原文件。
- 未安装/未连接 Helper、Helper 版本过旧、目录不可写、无可见文件或旧式目录（仅 ZIP）时保留原文件并提示。
- `only` 仅在 ZIP 校验成功后删除帖子目录；删除失败会保留 ZIP 与原文件并提示。
- 旧式 `handle_帖子ID` 目录只支持 `原文件 + ZIP`，不支持仅 ZIP；不会自动迁移。

ZIP 采用 stored（不压缩）方式，文件名 UTF-8、CRC32 校验；上限 4GB（不支持 ZIP64）、10,000 个文件、600 秒。隐藏/临时文件（`.` 开头）、符号链接/非普通文件和空目录不打包。每次打包会完整重读校验，大视频耗时明显。

仅 ZIP 成功后，`作者索引.html` 与 `author.txt` 将该帖标注（ZIP）并链接 ZIP；之后重新产生散文件时恢复目录链接。

## 隐私与权限

- 扩展和 Helper 均在本机处理；Helper 只监听 `127.0.0.1`，不上传收藏内容。
- 可选访问令牌（`token`）用于保护本机 Helper；设置后扩展和 `config.json` 必须一致。
- 不要把 `helper/config.json`、`helper/profile/`、`helper/helper.log` 或测试输出提交到 Git 或公开分享；`profile` 包含 X 登录状态。
- 保存的图片与文案版权归原作者所有，请仅用于个人存档。

## 已知限制

- X 的页面 DOM 和 GraphQL 可能改版，可能导致截图、翻译态匹配、自动补赞或媒体地址提取失效。
- Helper 的完整功能（自选保存根目录、原生文件夹选择框、`.cmd` 启动脚本）面向 Windows；扩展基础功能可在 Chrome/Edge 使用。
- 视频/GIF 只保存 X 提供的渐进式 MP4；HLS 合并仅支持 HLS-only 的 VOD 流（不支持直播、DRM、BYTERANGE 等，详见 `helper/README.md`）。
- GIF 转码为有损转码（不是原始 GIF），保留 MP4。
- 仅 ZIP 归档后无散文件，无法对旧 ZIP 做增量补全；需要增量请用原文件 + ZIP。
- 旧式 `handle_帖子ID` 目录不自动迁移；ZIP 仅支持原文件 + ZIP。
- 不提供 Firefox 版本；不保证与未来 X 改版兼容。

## 版本与验证

本仓库是 **1.0.0** 公开版本，包含扩展与 Helper 源码。功能代码来自已实测正常的版本；公开整理后**未再次进行真实 X 端到端回归**，如有问题请通过 GitHub Issues 反馈。

Helper 的依赖、配置、隐私注意与排障见 [`helper/README.md`](helper/README.md)。

## 许可证

本项目源码采用 [MIT License](LICENSE)。

依赖项保留自己的许可证：`playwright-core`（Apache-2.0）；ffmpeg 由 npm 依赖 `@ffmpeg-installer/ffmpeg` 提供，Windows 二进制所在包为 GPLv3（wrapper 包为 LGPL-2.1）；项目本身不打包这些二进制。若再分发包含 ffmpeg 的 Helper 包，请自行评估相应的 GPLv3 合规义务。
