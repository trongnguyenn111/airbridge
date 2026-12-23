<div align="center">

<img src="docs/logo.png" width="320" alt="AirBridge 图标">

# AirBridge

**本地优先、开源的 iPhone 与 Windows 电脑之间的桥梁。**

[English](README.md) | [Tiếng Việt](README.vi.md) | **中文**

[配对网站](https://trongnguyenn111.github.io/airbridge/) · [下载 .exe (v1.0.1)](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.0.1) · [快捷指令指南](shortcuts/README.md) · [架构](ARCHITECTURE.md) · [演示脚本](docs/DEMO.md) · [TikTok 脚本](docs/TIKTOK.md) · [安全](SECURITY.md)

[![stars](https://img.shields.io/github/stars/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/stargazers)
[![license](https://img.shields.io/github/license/trongnguyenn111/airbridge?style=flat)](LICENSE)
[![release](https://img.shields.io/github/v/release/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/releases)
[![CI](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml/badge.svg)](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml)

<img src="docs/demo/desktop-inbox-v130.png" width="860" alt="AirBridge v1.3.0 电脑端界面：二维码配对、已配对设备与远程控制开关、智能电脑收件箱">

<sub>Linux 下 Chromium 无头模式实拍的 AirBridge v1.3.0 电脑端界面。手机远程控制：<a href="docs/demo/mobile-remote-v130.png">mobile-remote-v130.png</a> · 访客扫码页：<a href="docs/demo/guest-qr-v130.png">guest-qr-v130.png</a> · 旧版 v1.0.1 截图：<a href="docs/demo/desktop-demo.jpg">desktop-demo.jpg</a>、<a href="docs/demo/mobile-demo.png">mobile-demo.png</a>。</sub>

</div>

> **版本与真实状态说明：** GitHub 当前最新正式发布版本为 **v1.0.1**。当前代码库处于 **v1.3.0（未发布）**，包含 **v1.2.0**（智能电脑收件箱 + 远程控制电脑）与 **v1.3.0**（访客扫码传文件 + 断网续传与完整性校验 + 可选局域网 HTTPS + Windows 快捷操作 + 交互简化）两组里程碑。自动化检查目前在 Linux 上通过（**Vitest 86/86**、**真实 HTTP smoke 44/44**、**390px 与 1280px 无头 Chromium 布局实测**）；**真实 Windows 电脑、真实 iPhone、`.exe` 安装包与 GitHub Actions 尚未实机验证**（不宣称 100% 完成）。

AirBridge 通过家庭 Wi-Fi 连接**未越狱的 iPhone** 与 **Windows 电脑**——无云服务器、无账号、
无中转。扫描二维码配对一次后，即可双向传输原图与原始文件（断网自动续传并校验文件完整
性），在智能收件箱自动归类整理，为朋友开启限时访客二维码免装 App 传文件，双向同步文字
与链接，自动将 HEIC 转为 JPG，并在你主动开启后用 iPhone 控制电脑鼠标、键盘、演示文稿、
音量或锁屏。

## 安装

| 平台 | 安装方式 | 状态 |
|---|---|---|
| Windows x64（已发布 v1.0.1） | 从 [GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.0.1) 下载 `AirBridge.Setup.1.0.1.exe`（安装版）或 `AirBridge-Portable-1.0.1.exe`（便携版） | 由 CI 在 `windows-latest` 上构建；尚未在真实 Windows 电脑上验证 |
| 任意电脑（v1.3.0 源码，未发布） | Node.js ≥ 20 + pnpm 10，运行下方命令 | 已在 Linux 验证（typecheck + lint + Vitest 86/86 + smoke 44/44 + 390px Chromium 实测） |
| iPhone | 无需安装 App：用 Safari 扫码后点 **分享 → 添加到主屏幕**（PWA） | 尚未在真实 iPhone 上验证 |

```bash
git clone https://github.com/trongnguyenn111/airbridge.git
cd airbridge
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

在电脑上打开 `http://localhost:8765/desktop`，点击创建配对二维码，用同一家庭 Wi-Fi 下的
iPhone 相机扫码即可开始使用。

## 核心新功能 3 步快速指南

### 📥 智能电脑收件箱（v1.2.0）
1. **从 iPhone 发送：** 在 AirBridge 选择照片、视频、文档或文字/链接发到电脑。
2. **自动归类查看：** 打开电脑或手机端的**收件箱**——文件自动分为 6 类（图片、视频、文档、音频、压缩包、其他），重复内容会标注提醒且绝不自动删除，可执行文件/脚本会标出警告并禁止直接运行。
3. **一键处理：** 预览图片/文本、在电脑上安全打开文件或所在文件夹、复制/打开网页链接，或将笔记存为 `.txt`。详细子目录与规则折叠在**高级设置**中。

### 🎛️ 用 iPhone 远程控制电脑（v1.2.0）
1. **在电脑上开启开关：** 在 `/desktop` 页面开启**远程控制电脑**开关（默认**关闭**以保证安全）。
2. **在 iPhone 打开控制页：** 点底部导航栏的**控制**标签，按需切换**鼠标**、**打字**或**演示/音量**模式。
3. **单手轻松操控：** 在触控区滑动移动指针、轻点左键、发送文字与特殊按键、翻页演示文稿、调节音量或锁屏（锁屏需二次确认防误触）。*Windows 真机调用尚未实测；Linux 下以模拟模式运行。*

### 🎟️ 访客扫码传文件（v1.3.0）
1. **电脑开启限时二维码：** 在 `/desktop` → **访客二维码**标签选择时长（默认 **10 分钟**），点击开启。
2. **访客扫码即传、免装 App：** 朋友用手机相机扫码进入极简黑底页面（`/guest`）即可发送文件或文字，完全无法查看你电脑上的文件、收件箱、剪贴板或远程控制。
3. **机主审核接收或删除：** 默认访客文件先停留在待审区——点**批准进入收件箱**才会移入 `Downloads/AirBridge`，点**拒绝并删除**（二次确认）即彻底清除；随时可一键停用/吊销二维码。

<div align="center">
<table>
<tr>
<td align="center"><img src="docs/demo/mobile-remote-v130.png" width="240" alt="AirBridge v1.3.0 手机端远程控制界面（390px）"><br><sub>手机远程控制（Chromium 390px 实拍）</sub></td>
<td align="center"><img src="docs/demo/guest-qr-v130.png" width="240" alt="AirBridge v1.3.0 访客扫码上传页面（390px）"><br><sub>访客扫码上传页（Chromium 390px 实拍）</sub></td>
</tr>
</table>
</div>

## v1.2.0 与 v1.3.0 新增内容（未发布）

### v1.2.0 — 智能电脑收件箱与远程控制电脑（未发布）
- 📥 **智能电脑收件箱** — 按扩展名 + MIME 自动归为 6 类（图片、视频、文档、音频、压缩包、其他）；可选在 `Downloads/AirBridge` 下按类别与/或日期（`YYYY-MM-DD`）建立子文件夹（默认平铺兼容旧路径）；流式 SHA-256 重复检测（仅标注不删除不覆盖）；可执行文件/脚本（`.exe`、`.msi`、`.bat`、`.cmd`、`.ps1`、`.sh`、`.js`、`.vbs`、`.scr`、`.jar` 等）清晰警告且禁止直接打开（`403`）；文本/链接操作卡（仅允许 `http`/`https`，支持保存 `.txt`）；支持无声调搜索。*技术债：暂不含截图 OCR。*
- 🎛️ **用 iPhone 远程控制电脑** — 触控板（移动、轻点左键、右键、纵向滚动 `touch-action: none`）、远程键盘（≤500 字文本 + 白名单按键 `Enter`、`Backspace`、`Tab`、`Esc`、`Space`、方向键、`Home`/`End`/`PageUp`/`PageDown`、`F1`–`F12`）、演示翻页、音量/媒体与锁屏。**默认关闭**，严格白名单（绝不接受任意 shell 命令），仅限已配对设备，双桶限流，高级设置中可查看最小审计日志（不记录输入内容）。*技术债：暂未开启关机/重启。*
- ⚡ **传输与稳定性升级** — 实时速率与 ETA、顺序上传队列（支持取消/重试与服务端自动清理残缺文件）、应用内图片与 ≤64 KB 文本安全预览（Bearer 请求头，令牌不进 URL）、浏览器本地 100 条传输历史、双向剪贴板快速粘贴与搜索、WebSocket 自动重连/设备在线状态/刷新恢复会话、桌面快捷键（`/` 或 `Ctrl+K`、`Esc`），以及 HEIC → JPG 可选保留原图。

### v1.3.0 — 访客扫码、续传与完整性校验、局域网安全、Windows 快捷集成与 UX（未发布）
- 🎟️ **访客扫码传文件（`/guest`）** — 有效期 1–60 分钟（默认 **10 分钟**），32 字节随机令牌仅展示**一次**（磁盘仅存 SHA-256 哈希），支持立即吊销与过期失效（`410`），严格权限隔离（调用所有机主 API 与 WS 均返回 `403`）。安全默认限制（可在高级设置调整）：**50 MB/文件**、**200 MB/会话**、**10 文件/会话**、**10 次/分钟**限流，默认**隔离待审**（`guestAutoAccept: false`，先存于 `data/guest-quarantine/`，审核通过才移入主目录）。
- 📤 **断网续传 + 文件完整性校验** — 分片断点续传（`/api/uploads/init|chunk|complete`），断网或刷新后按磁盘真实偏移续传；电脑 → 手机下载支持 `HEAD`/`ETag`/`Range`/`If-Range` 续传。端到端流式 SHA-256 校验（零依赖纯 JS 增量实现，普通 HTTP 局域网可用；客户端自动校验上限为**手机 256 MB**、**电脑 512 MB**，服务器端始终全量流式校验）。校验不匹配返回 `422`（绝不伪造成功），安全隔离至 `data/checksum-quarantine/` 且不自动删除。
- 🔐 **可选本地局域网 HTTPS（默认关闭）** — 零新增依赖纯 Node 生成 ECDSA P-256 本地根 CA + 365 天 SAN 服务器证书（`apps/server/src/tls.ts`），开启后伴随端口 `8766`，可在**高级设置**下载 `airbridge-local-ca.crt` 并查看分步信任指引，详见 [docs/lan-https-design.md](docs/lan-https-design.md)。默认保持 HTTP（仅限可信家庭 Wi-Fi）；真实 iPhone 安装 CA **尚未实测**。
- 🪟 **Windows 快捷操作** — `/desktop` 与 Electron 紧凑拖拽窗口（`?mode=drop`）支持拖拽**电脑 → iPhone 发送**（多设备可选目标，手机端弹出即时下载提示）；可选 HKCU 资源管理器右键菜单（无需管理员权限，仅 `win32` 生效、Linux 为 no-op，NSIS 卸载自动清理）。*尚未在真实 Windows 上验证。*
- ✨ **界面简化与易用性打磨** — 新手 3 步即懂、每屏一个最清晰主操作、主界面使用日常易懂文案（技术细节与规则折叠进**高级设置**）、手机端底部单手拇指导航栏、显眼二维码倒计时、高风险操作（锁屏、吊销二维码、删除访客文件、打开可执行文件目录）均设二次确认防误触；已在无头 Chromium **390×844** 与 **1280×900** 实测（0px 横向溢出，所有按钮 ≥44px）。

### v2.0 长期规划（设计债 — 尚未开发）
- 🌍 **跨网络远程访问（4G/5G ↔ 家中电脑）：** 现仅作为诚实的设计文档记录于 [docs/remote-access-design.md](docs/remote-access-design.md)（分析 WebRTC/STUN/TURN/CGNAT，当前可配合个人 WireGuard/Tailscale VPN 使用），绝不做假 UI 或虚构中转服务。
- 📡 **真 AWDL AirDrop：** 留待 v2.0 长期探索；AirBridge 1.2–1.3 基于标准家庭 Wi-Fi 运行。

## 客观对比（仅列出可验证事实）

| 维度 | AirBridge（v1.3.0 未发布） | LocalSend | PairDrop | KDE Connect |
|---|---|---|---|---|
| iPhone 是否需装 App | 不需要（Safari PWA + 可选快捷指令） | 需要（iOS App） | 不需要（浏览器） | 需要（iOS App） |
| 网络范围 | 同家庭局域网（跨网络留待 v2.0：[docs/remote-access-design.md](docs/remote-access-design.md)，或通过自建 VPN） | 同局域网 | 同局域网 + 经信令/TURN 跨网络 | 同局域网 |
| 访客免配对扫码上传 | 支持（默认 10 分钟、权限隔离、默认待审队列） | 无专用隔离访客链接 | 支持（浏览器房间/配对链接） | 不支持（需配对） |
| 智能电脑收件箱 | 支持（6 类归类、可选子目录、HEIC→JPG、去重与完整性校验、可执行文件警告、文本/链接卡） | 接收目录 / 快速保存 | 浏览器下载 | 接收目录、剪贴板、链接 |
| 远程控制电脑 | 支持，默认关闭（触控板、键盘、演示、音量、锁屏；Windows 实机未测） | 不支持 | 不支持 | 支持（原生插件） |
| 开源许可证 | MIT（经 `heic-convert` 附带 LGPL-3.0 `libheif-js`，见 [NOTICE.md](NOTICE.md)） | MIT | GPL-3.0 | GPL-2.0 / GPL-3.0 |

## Windows 防火墙与 `.exe`

- **Windows 防火墙：** 仅为*专用*网络（家庭 Wi-Fi）开放入站 TCP `8765`——以管理员权限 PowerShell 运行 [`scripts/allow-firewall.ps1`](scripts/allow-firewall.ps1)，或在首次启动提示时点允许。
- **Windows 应用（`.exe`）：** 推送 `v*` 标签触发 `.github/workflows/release.yml` 在 `windows-latest` 构建 NSIS + 便携版 `.exe`。当前已发布 `.exe` 为 **v1.0.1**；v1.2.0/v1.3.0 尚未打标签或发布。

> ⚠️ **实话实说：** `.exe` 安装包、真实 Windows 上的远程控制/打开文件/资源管理器右键菜单/PowerShell 剪贴板、真实 iPhone 上的触控/快捷指令/本地 CA HTTPS 信任，以及 GitHub Actions CI/Release 均**尚未在真机上验证**。详见 [CHANGELOG.md](CHANGELOG.md)、[PROGRESS.md](PROGRESS.md)、[VERDICT.md](VERDICT.md) 与 [docs/DEMO.md](docs/DEMO.md)。

## 安全模型

- 创建配对 PIN、吊销设备、修改设置：**仅限 localhost**（跨源 Origin 或 DNS rebinding 请求一律返回 `403`）；已配对设备也可自行取消配对。
- 设备令牌与访客令牌均为 32 字节强随机数，磁盘仅存 SHA-256 哈希（原子写入，POSIX `0600`）；吊销即刻断开 WebSocket。
- 访客二维码权限严格隔离（访问所有机主 API 与 WS 均返回 `403`），默认进入待审区并带单文件/会话/频率上限。
- 远程控制**默认关闭**，仅接受严格白名单动作，绝不接受任意 shell 命令；系统调用均通过固定参数 `execFile` 执行。
- ⚠️ 默认局域网流量为**未加密** HTTP，仅限可信家庭 Wi-Fi 使用，切勿将 `8765` 端口映射到互联网。可选本地 CA HTTPS（`8766` 端口，默认关闭）位于**高级设置**，详见 [docs/lan-https-design.md](docs/lan-https-design.md) 与 [SECURITY.md](SECURITY.md)。

## 架构与开发

pnpm monorepo，全仓 TypeScript strict：

| 包 | 作用 |
|---|---|
| `apps/server` | Fastify + WebSocket + multipart + 静态 PWA（`8765`，可选 HTTPS `8766`）；`PlatformAdapter` |
| `apps/web` | React + Vite + Tailwind PWA：手机端 `/`、电脑端 `/desktop`、访客端 `/guest` |
| `apps/desktop` | Electron 托盘 + 拖拽发送窗 + Windows 右键菜单（`win32` 守卫） |
| `packages/shared` | 共享类型、设置结构、增量 SHA-256 |

```bash
pnpm typecheck   # 全仓 tsc strict
pnpm lint        # eslint
pnpm test        # 构建 shared+server+web，运行 Vitest + Supertest + 真实 HTTP smoke
pnpm build       # shared + server + web + desktop
```

文档：[ARCHITECTURE.md](ARCHITECTURE.md) · [CHANGELOG.md](CHANGELOG.md) · [PROGRESS.md](PROGRESS.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [NOTICE.md](NOTICE.md) · [LICENSE](LICENSE)

## 常见问题

- **需要越狱或云账号吗？** 不需要。原装 iPhone，在家庭 Wi-Fi 内直连，无中转服务器。
- **iPhone 连不上电脑？** 确认同一家庭 Wi-Fi、关闭 VPN，并在*专用*网络放行 Windows 防火墙 TCP `8765`（公共 Wi-Fi 通常开启客户端隔离）。
- **HEIC 照片在 Windows 打不开？** AirBridge 默认自动额外生成 JPG 副本并保留原图（可在设置中开关）。
- **已在真机测完 100% 了吗？** 尚未：Linux 自动化测试与 390px Chromium 检查已通过，真实 Windows / iPhone / `.exe` 仍待按 [docs/DEMO.md](docs/DEMO.md) 清单实测。
