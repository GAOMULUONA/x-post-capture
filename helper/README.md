# 本地 Helper v1.0.0

Helper 是「X 帖子收藏助手」的可选本地组件，配套扩展 **1.0.0**。它提供后台浏览器截图、视频/GIF 下载、HLS 合并、GIF 转码、ZIP 打包、保存根目录选择等增强功能。

**不安装 Helper 也能使用扩展的基础截图、存图、文案、作者归档和自动补赞。** Helper 不在扩展 zip 内，需要从 Release 下载 `x-post-capture-helper-v1.0.0.zip` 安装。

## 环境要求

- Windows（`login.cmd`、`start-helper.cmd` 和文件夹选择框为 Windows 脚本/组件）
- Node.js **20+**
- pnpm（推荐）或 npm，用于安装依赖
- Microsoft Edge 或 Chrome（已安装普通桌面版）
- 能访问 X 和 npm registry

依赖由 `package.json` 固定：`playwright-core` 1.66.1、`@ffmpeg-installer/ffmpeg` 1.1.0（Windows 实际二进制约 64.5MB，由 npm 依赖安装；GIF 转码与 HLS 合并使用）。无需单独下载 ffmpeg，也无需把 `node_modules` 放进仓库。

## 首次安装

1. 安装 **Node.js 20+**；依赖可以用 pnpm（推荐）或 npm 安装。
2. 下载 Release 中的 `x-post-capture-helper-v1.0.0.zip`，解压后进入 `helper/` 文件夹（本 README 就在里面）。
3. 在 `helper` 文件夹打开 PowerShell：在地址栏输入 `powershell` 回车，或 Shift + 右键选择“在此处打开 PowerShell 窗口”。
4. 安装依赖：

   ```powershell
   pnpm install
   ```

   没有 pnpm 时可以用：

   ```powershell
   npm install
   ```

5. 复制配置并编辑：

   ```powershell
   Copy-Item config.example.json config.json
   notepad config.json
   ```

   把 `downloadRoot` 改成电脑上存在且可写的目录，例如：

   ```json
   "downloadRoot": "D:\\X-Post-Captures"
   ```

   默认示例是 `D:\\`；电脑没有 D 盘时必须修改。保存并关闭记事本。
6. 登录 X（首次或登录过期时；先确认 Helper 没有运行）：

   ```powershell
   .\login.cmd
   ```

   在打开的浏览器中登录 X，完成后回到窗口按 Enter。
7. 启动 Helper：

   ```powershell
   .\start-helper.cmd
   ```

   保持窗口打开。Helper 默认监听 `http://127.0.0.1:18777`；第一次截图或视频/GIF 任务时才会启动后台浏览器，空闲超过 5 分钟后自动关闭。
8. 打开扩展弹窗，确认 Helper 地址是 `http://127.0.0.1:18777`，点「测试连接」，显示已连接即可。回到 X 刷新页面使用。

以后每次使用：双击桌面快捷方式，或重新打开 PowerShell 执行 `.\start-helper.cmd`。登录过期时再运行一次 `.\login.cmd`。

### 桌面快捷方式（可选）

需要桌面一键启动时，新建快捷方式：

- 目标：`C:\Windows\System32\cmd.exe /c "<你的路径>\helper\start-helper.cmd"`
- 起始位置：`<你的路径>\helper`
- 名称：例如 `启动 X 收藏助手 Helper`

不要直接把 `start-helper.cmd` 作为快捷方式目标，否则 Windows 可能仍弹出“打开文件 - 安全警告”。如果双击 `.cmd` 弹“未知发布者”，可在终端运行，或使用上面的快捷方式；详见下面的排障。需要开机自启时，可把快捷方式放入 Windows 启动文件夹，或用任务计划程序在登录时启动。

### 连接扩展

打开扩展弹窗：

1. 勾选「使用本地 Helper」；
2. Helper 地址填 `http://127.0.0.1:18777`（如果改过端口/地址需一致）；
3. 如 `config.json` 设置了 `token`，在「访问令牌」填入相同值；留空则两边都留空；
4. 点「测试连接」，看到“已连接 · v1.0.0”即可；
5. 回到 X 刷新页面使用。

## 配置

`config.example.json` 是模板；至少复制为 `config.json` 并按本机修改。主要字段：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `host` | `127.0.0.1` | 只监听本机回环地址 |
| `port` | `18777` | 扩展中的 Helper URL 必须一致 |
| `token` | `""` | 可选；设置后扩展必须填相同值 |
| `downloadRoot` | `D:\\` | 保存根目录，必须存在且可写 |
| `profileDir` | `profile` | Helper 专用浏览器登录配置目录（相对 `helper/`） |
| `browser` | `msedge` | `msedge`、`chrome` 或可执行文件路径 |
| `headless` | `true` | 无头运行；排障可临时改 `false` 观察窗口 |
| `browserIdleMinutes` | `5` | 浏览器空闲多久后关闭；`0` 禁用 |
| `ffmpegPath` | `""` | 可选；留空自动查找依赖中的 ffmpeg |

完整配置字段与默认值见 `config.example.json`。环境变量 `XPC_HELPER_ROOT` 可覆盖保存根目录；使用它时弹窗的“选择文件夹…”会拒绝修改配置。配置文件路径可用 `--config <路径>` 或 `XPC_HELPER_CONFIG` 指定。

## 功能与接口

Helper 只监听 `127.0.0.1`，扩展来源请求才允许（仍受 Host/Origin 校验和可选 token 保护），POST 作业在串行队列中执行。主要接口：

| 接口 | 作用 |
| --- | --- |
| `GET /ping` | 版本、保存根目录、队列状态、浏览器/ffmpeg 状态 |
| `POST /screenshot` | 后台浏览器打开帖子并截图 |
| `POST /images` | 下载原图/大图 |
| `POST /media` | 下载渐进式 MP4（视频/GIF） |
| `POST /hls` | 下载并合并仅 HLS 的视频为 MP4 |
| `POST /gif` | 把已保存的 `gif_N.mp4` 转成 `.gif` |
| `POST /zip` | 把帖子目录打包为 ZIP；`copy` 保留原文件，`only` 校验后删除帖子目录 |
| `POST /inspect` | 只读检查已有收藏，供增量补全使用 |
| `POST /write` | 写入 `post.json`/`post.txt`/作者索引等文本 |
| `POST /choose-folder` | Windows 文件夹选择框，修改 `downloadRoot`（不进入队列） |

- 视频/GIF、HLS 合并、GIF 转码默认关闭，需在扩展弹窗开启；ZIP 由输出方式选择。
- `/zip` 采用 stored 不压缩、UTF-8 文件名、CRC32；先写隐藏临时文件并完整重读校验，再原子改名。上限 4GB（无 ZIP64）、10,000 个文件、600 秒；隐藏/临时、符号链接/非普通文件和空目录不打包。
- 截图/原图/视频/GIF/元数据有失败或未完成时，扩展不会调用 ZIP 或删除原文件。
- 旧式 `handle_帖子ID` 目录不支持仅 ZIP；不自动迁移旧收藏。

## 排障

先看 Helper 窗口输出和 `helper/helper.log`：

| 现象 | 处理 |
| --- | --- |
| 找不到 Node.js | 安装 Node.js 20+ 并加入 PATH，或设置 `XPC_NODE` |
| 找不到 `playwright-core` / 浏览器启动失败 | 在 `helper/` 执行 `pnpm install`；确认 Edge/Chrome 已安装，或修改 `browser` 路径；关闭占用 profile 的登录/Helper 窗口 |
| 端口被占用 | 关闭旧 Helper，或修改 `config.json` 的 `port` 并同步修改扩展 Helper 地址 |
| 扩展提示未连接 / 401 | 确认 Helper 在运行、地址为 `http://127.0.0.1:<port>`、token 两边一致 |
| 截图需要登录 / 未找到帖子内容 | 先停止 Helper，运行 `login.cmd` 重新登录；确认帖子在浏览器可见 |
| 截图/翻译状态不匹配 | Helper 是独立会话；建议登录相同账号；看 `helper.log` 与 `post.json` 中的 warnings |
| 双击 `.cmd` 弹“未知发布者” | 在终端执行 `.\start-helper.cmd`，或使用指向 `cmd.exe /c` 的快捷方式；从浏览器下载的 ZIP 可右键文件 → 属性 → 解除锁定 |
| 文件夹选择框没有出现 | 确认在 Windows 交互式桌面运行，查看 Helper 日志；`XPC_HELPER_ROOT` 覆盖期间不能选择 |
| ZIP 未生成 | 查看扩展 toast 与日志；确认本次一键收藏完整完成、Helper 为当前版本、目录可写、不是旧式目录的仅 ZIP |
| GIF/HLS 失败 | 确认 `pnpm install` 已装入 ffmpeg；HLS 仅支持 HLS-only 的 VOD，不能直播/DRM/BYTERANGE；查看 `helper.log` |

## 隐私与安全

- 不向第三方上传收藏内容；只在本机处理文件并访问 X 的页面/媒体（可能使用配置的 DoH 解析 DNS）。
- `profile/` 保存 X 登录 Cookie，`config.json` 可能保存 token；这两个路径已列入 `.gitignore`，不要提交或分享。
- 如果设置 token，请不要把 token 写进公开 README/Issue/截图。
- Helper 只用于本机回环，不要把 18777 端口暴露到公网或反向代理。
- 保存内容请仅用于个人存档，尊重原作者版权。

## 许可证

项目源码采用 MIT License。Helper 依赖的 `playwright-core` 采用 Apache-2.0；`@ffmpeg-installer/ffmpeg` wrapper 包为 LGPL-2.1，Windows `@ffmpeg-installer/win32-x64` 包为 GPLv3。项目不在仓库中打包这些二进制；如对外分发含 ffmpeg 的 Helper 包，请自行评估 GPLv3 合规义务。
