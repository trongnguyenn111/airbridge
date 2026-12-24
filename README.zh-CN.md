<div align="center">

<img src="docs/logo.png" width="320" alt="AirBridge 图标">

# AirBridge

**本地优先、开源的 iPhone 与 Windows 电脑之间的桥梁。**

[English](README.md) | [Tiếng Việt](README.vi.md) | **中文**

[配对网站](https://trongnguyenn111.github.io/airbridge/) · [下载 .exe (v1.4.0)](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) · [远程发送页](https://trongnguyenn111.github.io/airbridge/remote.html) · [快捷指令指南](shortcuts/README.md) · [架构](ARCHITECTURE.md) · [跨网设计](docs/remote-access-design.md) · [演示脚本](docs/DEMO.md) · [TikTok 脚本](docs/TIKTOK.md) · [安全](SECURITY.md)

[![stars](https://img.shields.io/github/stars/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/stargazers)
[![license](https://img.shields.io/github/license/trongnguyenn111/airbridge?style=flat)](LICENSE)
[![release](https://img.shields.io/github/v/release/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/releases)
[![CI](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml/badge.svg)](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml)
[![downloads](https://img.shields.io/github/downloads/trongnguyenn111/airbridge/total?style=flat)](https://github.com/trongnguyenn111/airbridge/releases)
[![platform](https://img.shields.io/badge/platform-Windows%20%2B%20iPhone%20Safari-blue?style=flat)](#)
[![tests](https://img.shields.io/badge/tests-Vitest%20389%20%2B%20smoke%2063-brightgreen?style=flat)](#)

<img src="docs/demo/desktop-inbox-v130.png" width="860" alt="AirBridge v1.3.0 电脑端界面：二维码配对、已配对设备与远程控制开关、智能电脑收件箱">

<sub>Linux 下 Chromium 无头模式实拍的 AirBridge v1.3.0 电脑端界面。手机远程控制：<a href="docs/demo/mobile-remote-v130.png">mobile-remote-v130.png</a> · 访客扫码页：<a href="docs/demo/guest-qr-v130.png">guest-qr-v130.png</a> · 旧版 v1.0.1 截图：<a href="docs/demo/desktop-demo.jpg">desktop-demo.jpg</a>、<a href="docs/demo/mobile-demo.png">mobile-demo.png</a>。</sub>

</div>

> **版本与真实状态说明：** **v1.4.0 已于 2026 年 12 月 24 日发布**于 [GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0)，提供 `AirBridge.Setup.1.4.0.exe`（99,192,917 字节）与 `AirBridge-Portable-1.4.0.exe`（88,084,614 字节）。桌面主界面有两个大按钮——**📶 同一 Wi-Fi** 与 **🌍 其他网络 / 远程（4G）**——跨网发送开箱即用，经项目免费默认 Cloudflare Workers 中继（`airbridge-relay.trongnguyenn180229.workers.dev`，端到端加密，文件进入隔离区等待机主批准；免费额度限制——会话上限 560 MiB、最长 2 小时、空闲 60 秒关闭；也可在设置中自托管中继）。发布后的 A–H 轮（版本号不变，本地提交）新增：视频/音频/PDF 内嵌预览（A）、多选 ZIP 下载（B）、最多 3 个文件并行上传队列（C）、PWA 安装卡 + 设备重命名/最近活动（D）、诊断中的 LAN 测速（E）、默认关闭的可选剪贴板自动同步（F）、传输时保持屏幕常亮 + 默认关闭的 Windows 自启动 + 应用内检查更新 + 会过期的访客下载链接 + 一键快捷指令设置（H）。自动化检查在 Linux 上全部通过（**Vitest 389/389**、**真实 HTTP smoke 63/63**）；**真实 iPhone 4G 扫码、真实 Dell/Windows 安装、真机 Wake Lock/剪贴板行为尚未实测**（不宣称 100%）。

AirBridge 通过家庭 Wi-Fi 连接**未越狱的 iPhone** 与 **Windows 电脑**——无云账号、无需公共中转。
用 iPhone 相机扫码配对一次（或在 v1.4.0 中直接打开 `http://<电脑名>.local:8765`），即可双向传输
原图与原始文件（断网自动续传并校验文件完整性），在智能收件箱自动归类整理，为朋友开启限时访客
二维码免装 App 传文件，双向同步文字与链接，自动将 HEIC 转为 JPG，并在你主动开启后用 iPhone
控制电脑鼠标、键盘、演示文稿、音量、锁屏或定时关机/重启。若需跨网络发送文件，v1.4.0
提供可选的**远程发送**功能，通过你**自行部署的 WebSocket 中继**进行端到端加密传输（P-256 ECDH + AES-256-GCM）。

## 为什么选 AirBridge — 其他工具没有的组合

LocalSend、PairDrop、KDE Connect 都很好；AirBridge 专为**未越狱 iPhone ↔ Windows 电脑**
这一件事而生，把别家没有组合在一起的功能放进一个免装 App 的流程（完整表格见
[客观对比](#客观对比仅列出可验证事实)）：

- 🌍 **跨网络端到端加密、开箱即用** — 经项目免费默认 Cloudflare Workers 中继（或自托管）
  从 4G/5G 或其他 Wi-Fi 发送；P-256 ECDH + AES-256-GCM，中继只看到密文，文件进入隔离区
  等待机主批准。LocalSend/KDE Connect 仅限局域网；PairDrop 跨网经信令/TURN 房间，
  没有机主审核隔离区。
- 🔁 **断线续传 + 完整性校验** — 分片上传/下载，Wi-Fi 中断自动续传，每个文件 SHA-256
  校验，字节真正落盘后才显示**“已保存到电脑”**回执。其他工具中断即重来。
- 🧭 **最快路径顾问** — 实测后告诉你这次走同一 Wi-Fi 还是远程中继更快，不用猜。
- 📥 **智能电脑收件箱 + 拖出** — 文件自动分 6 类、HEIC→JPG、重复标记、可执行文件警告、
  链接/电话/OTP 卡片提取；可把文件直接从收件箱拖到资源管理器或其他应用。
- 🎟️ **隔离访客二维码** — 朋友免装 App、免配对即可投递；访客权限看不到你的文件/收件箱/
  剪贴板/控制（其他接口一律 `403`），文件等待你批准，二维码会过期且可立即吊销。
- 🎛️ **在 iPhone 浏览器里控制电脑** — 触控板、键盘、幻灯片、音量、锁屏、定时关机/重启；
  默认关闭、仅局域网、绝不经中继开放。
- 📱 **iPhone 零安装** — 原生相机扫码 → Safari PWA。无需越狱、无需云账号。

诚实说明见下：真实 iPhone/Windows/4G **尚未实测** — Linux 自动化检查全绿
（**Vitest 389/389**、**真实 HTTP smoke 63/63**）。

## 安装与上手（普通用户简明指南）

### 1. Windows 电脑端（推荐 — v1.4.0 已于 2026-12-24 发布）
- **安装版（最简单）：** 下载 [`AirBridge.Setup.1.4.0.exe`](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0)（99,192,917 字节），双击按提示安装即可。
- **便携版（免安装直接运行）：** 下载 [`AirBridge-Portable-1.4.0.exe`](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0)（88,084,614 字节），双击即刻运行。
- 启动 AirBridge 后会自动打开桌面页（`http://localhost:8765/desktop`）并**直接显示配对二维码**。

### 2. iPhone 端（无需安装任何 App）
- 确保 iPhone 与电脑连接在**同一个家庭 Wi-Fi** 下。
- 打开 iPhone 自带**相机**扫描电脑屏幕上的二维码，点击弹窗链接在 **Safari** 中打开即可使用。
- 可选：点击 **分享 → 添加到主屏幕**，像原生 App 一样使用。

### 3. 跨网络 / 4G 外出发送（v1.4.0）
- 在电脑端 `/desktop` 主页顶部有两个大按钮：**📶 同一 Wi-Fi** 与 **🌍 跨网络 / 远程（4G）**——点击跨网络按钮。
- 开箱即用：经项目**免费默认 Cloudflare Workers 中继**（`airbridge-relay.trongnguyenn180229.workers.dev`，无需注册密钥；免费额度：会话上限 560 MiB、最长 2 小时、空闲 60 秒关闭）。也可自行运行私人中继（`node scripts/relay.mjs` 或 Rust 二进制 [`crates/airbridge-relay/`](crates/airbridge-relay/README.md)）并在设置中切换，详见 [docs/remote-access-design.md](docs/remote-access-design.md)。
- 点击**生成远程发送二维码（10 分钟）**，用 iPhone 相机扫码即可端到端加密发送文件到电脑隔离待审区。

### 从源码运行 v1.4.0

| 平台 | 安装 / 运行方式 | 状态 |
|---|---|---|
| Windows x64（v1.4.0 已发布，2026-12-24） | 下载 [`AirBridge.Setup.1.4.0.exe`](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0)（99,192,917 字节）或 [`AirBridge-Portable-1.4.0.exe`](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0)（88,084,614 字节） | 由 CI 在 `windows-latest` 构建；尚未在真实 Dell/Windows 实机验证 |
| 任意电脑（v1.4.0 源码） | Node.js ≥ 20 + pnpm 10，运行下方命令 | 已在 Linux 验证（typecheck + lint + Vitest 389/389 + smoke 63/63 + Rust `cargo test` 26/26） |
| iPhone | 无需装 App：同 Wi-Fi 下用相机扫码打开 Safari；跨网需配合自托管 WSS 中继 | 尚未在真实 iPhone 与真实 4G 环境实测 |
| Android（Chrome） | 与 iPhone 共用同一套网页界面（标准 File/XHR/fetch API，无需装 App）：同 Wi-Fi 下用手机相机扫码在 Chrome 打开；默认设备名自动识别为 “Android” | **尚未在真实 Android 设备上实测**——与 iOS Safari 共用代码路径，目前仅通过自动化测试；iOS 专属功能（快捷指令/轻点背面、HEIC 转换）不适用 |

```bash
git clone https://github.com/trongnguyenn111/airbridge.git
cd airbridge
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

## 核心功能 3 步快速指南

### 📥 智能电脑收件箱（v1.2.0）
1. **从 iPhone 发送：** 在 AirBridge 选择照片、视频、文档或文字/链接发到电脑。
2. **自动归类查看：** 打开电脑或手机端的**收件箱**——文件自动分为 6 类（图片、视频、文档、音频、压缩包、其他），重复内容会标注提醒且绝不自动删除，可执行文件/脚本会标出警告并禁止直接运行。
3. **一键处理：** 预览图片/文本、在电脑上安全打开文件或所在文件夹、复制/打开网页链接，或将笔记存为 `.txt`。详细子目录与规则折叠在**高级设置**中。
4. **“已发送” ≠ “已保存到电脑”（第三轮）：** 达到 100% 仅表示数据已离开手机——界面显示**“等待电脑确认…”**，直到服务器在文件真正写入后返回回执（`receipt.saved: true`），才显示**“已保存到电脑”**及路径。传输历史（仅元数据，绝不保存文件内容）同样区分两者，并在文件仍在当前页面会话中时提供一键**重新发送**。
5. **发送整个文件夹并保留结构（第四轮）：** 点**📂 选择文件夹**或把文件夹拖到发送区——每个文件都走与单文件相同的续传通道（逐文件进度 + **已保存到电脑**回执），并落在电脑上对应的子文件夹中，不会按类型/日期打散。限制明确：每次最多 **500 个文件**、总计 **8 GB**、深度最多 **8 层**（服务器按批次强制执行）；空文件夹不会重建，Windows 保留名（如 `CON`）会跳过并说明原因。访客二维码不能发送文件夹，仍保持原有会话限制。
6. **把图片直接粘贴到电脑收件箱（第五轮）：** 复制截图或任意图片后，在已配对页面的任意标签页粘贴（Ctrl+V / 长按 → 粘贴）——图片会作为图片文件走原有续传通道发送（进度 + **已保存到电脑**回执，收件箱来源为“clipboard”）。限制明确：仅 **PNG/JPEG/GIF/WebP/BMP**（不支持 SVG/HEIC），每张最多 **25 MB**、每次粘贴最多 **10 张**，由服务器强制执行（含文件头 magic bytes 校验）；向输入框粘贴文字不受影响。访客二维码也可粘贴，走原有访客上传并保持原有会话限制（审批、文件数、大小）。
7. **笔记内的智能卡片（第六轮）：** 发送到收件箱的文字会自动显示可点按的卡片：**`http`/`https` 链接**（显示域名，点按**打开链接**/**复制**）、**有效的越南/国际电话号码**（点按**拨打**/**复制**），以及在有验证码语境时的 **OTP 验证码**（点按**复制验证码**，并附不要分享的警告）。AirBridge **绝不会自行打开或拨打任何内容**；`javascript:`/`data:` 及其他 scheme 永远不会变成可打开的卡片。
8. **发送前可选压缩照片（第七轮）：** 在**发送**标签页，**保持原图**是默认（选文件立即发送，不做任何改变）。选择**轻度**（长边 ≤2560px，质量 90）、**均衡**（≤1920px，质量 82）或**强力**（≤1280px，质量 72）后，所选 JPG/HEIC 照片会停留在确认列表中，在点按**发送**前显示每张及总计的**压缩后预估大小**。压缩在手机上完成（canvas 缩放 + JPEG 重新编码）；只有当压缩结果确实至少小 2% 时才发送压缩版，否则发送原图。视频、PNG 和其他文件始终原样发送。注意：压缩版为 JPEG，会丢失 EXIF/位置信息；手机上的原图不受影响。HEIC 仅在浏览器本身能解码时才能压缩；否则发送 HEIC 原图，电脑仍会像以前一样生成 JPG 副本。
9. **收件箱搜索、筛选与批量删除（第八轮）：** 按名称/内容**无越南语声调搜索**，多词任意顺序（`dep anh` 可找到“Ảnh đẹp.jpg”），按类别、**接收日期范围**（从/到）和**文件扩展名**筛选，然后点**☑️ 选择删除**勾选文件（或全选当前显示），查看数量/总大小，并在第二步**确认永久删除**。只有收件箱中的真实文件可选——笔记/链接和校验和不匹配的隔离文件永不批量删除；服务器会逐项复查并阻止路径穿越/符号链接，接收文件夹之外的任何内容都无法被删除。

### 🎛️ 用 iPhone 远程控制电脑与电源（v1.2.0 – v1.4.0）
1. **在电脑上开启开关：** 在 `/desktop` 页面开启**远程控制电脑**开关（默认**关闭**以保证安全）。
2. **在 iPhone 打开控制页：** 点底部导航栏的**控制**标签，按需切换**鼠标**、**打字**或**演示/音量**模式。
3. **单手安全操控：** 滑动移动指针、轻点左键、发送文字与特殊按键、翻页演示文稿、调节音量、锁屏，或定时**关机 / 重启电脑**（强制二次确认、附带**取消关机**按钮与每 60 秒 1 次严格限流）。*Windows 真机调用（鼠键与 `shutdown.exe`）尚未实测；Linux 下鼠键为模拟模式。*

### 🎟️ 访客扫码传文件（v1.3.0）
1. **电脑开启限时二维码：** 在 `/desktop` → **访客二维码**标签选择时长（默认 **10 分钟**），点击开启。
2. **访客扫码即传、免装 App：** 朋友用手机相机扫码进入极简黑底页面（`/guest`）即可发送文件或文字，完全无法查看你电脑上的文件、收件箱、剪贴板或远程控制。
3. **机主审核接收或删除：** 默认访客文件先停留在待审区——点**批准进入收件箱**才会移入 `Downloads/AirBridge`，点**拒绝并删除**（二次确认）即彻底清除；随时可一键停用/吊销二维码。

### 🌍 跨网络 E2EE 中继发送（v1.4.0）
1. **无需部署（默认中继）：** 跨网发送经项目免费默认 Cloudflare Workers 中继开箱即用（端到端加密；免费额度：会话上限 560 MiB、最长 2 小时、空闲 60 秒关闭）。可选：在任意配置好 TLS（`wss://`）反向代理的服务器上自托管，运行 `RELAY_REGISTER_TOKEN=<密钥> node scripts/relay.mjs`（Node ≥ 20，零依赖）或可选的零外部 crate 纯 `std` Rust 二进制 [`crates/airbridge-relay/`](crates/airbridge-relay/README.md)（Linux 约 561 KiB，峰值 RSS 约 4.6–8.1 MiB）。
2. **在电脑生成二维码：** 在 `/desktop` 主页顶部点击 **🌍 跨网络 / 远程（4G）**，再生成 10 分钟有效的跨网二维码（如自托管中继，先在设置中填写一次 `wss://` 地址和注册密钥）。
3. **iPhone 扫码发送，电脑审核接收：** 相机打开独立可信的 GitHub Pages 发送页（`docs/remote.html`），立即从地址栏清除 `#fragment` 密钥，通过 P-256 ECDH + AES-256-GCM 端到端加密按 256 KiB 分片发送。中继不提供 JS 且无法读取文件；文件校验 `manifestHash` 通过后停留在电脑隔离区等待机主批准或删除。

<div align="center">
<table>
<tr>
<td align="center"><img src="docs/demo/mobile-remote-v130.png" width="240" alt="AirBridge v1.3.0 手机端远程控制界面（390px）"><br><sub>手机远程控制（Chromium 390px 实拍）</sub></td>
<td align="center"><img src="docs/demo/guest-qr-v130.png" width="240" alt="AirBridge v1.3.0 访客扫码上传页面（390px）"><br><sub>访客扫码上传页（Chromium 390px 实拍）</sub></td>
</tr>
</table>
</div>

## v1.5.0 本地版（尚未发布）

- 多设备发送、SHA 回执、应用内已验证更新下载、Safe Offload、活动墙、自适应分块与预压缩资源。
- 智能收件箱：拍摄场次、Burst Rescue/Compare、Privacy Preflight、Deadline Radar、越南学科 Study Pack、Exam Week、Import Guard、Duplicate Rescue、Storage Forecast、Caption Bank、Link Vault、笔记清单、Photo Diet、Guest Recap、Transfer Diary、Smart Rename Plan、Survival Kit、Consent Checklist、Device Story、Focus Mode、Print Pack、Weekly Goal、Memory Lane、File Type Diet、Backup Buddy、收件箱摘要、固定项、保存视图、预设、排序、紧凑卡片与智能卡片折叠。
- 本地导出在注明处脱敏；不自动发布、不自动删除、不宣称 AI 内容识别。真实 iPhone 4G/Windows/Wake Lock/剪贴板仍未实测。

## v1.2.0 – v1.4.0 新增内容

### v1.4.0 — 纯 Node mDNS `.local`、远程关机与自托管 E2EE 跨网中继（已于 2026-12-24 发布）
- 🆕 **A–H 轮（发布后，仍为 v1.4.0，零新增依赖）**——**A** 经带认证 Range 端点的视频/音频/PDF 内嵌预览（`preload=metadata`、大文件警告、SVG/HTML 仍仅下载）；**B** 多选**下载 ZIP**（流式 STORE ZIP + CRC32，仅配对设备/localhost，访客 `403`，最多 300 个 id，防目录穿越/符号链接）；**C** 并行上传队列（手机 + 桌面最多 **3 个文件同时**，逐文件暂停/取消，真实的总速度/ETA）；**D** PWA 安装卡（iOS 添加到主屏幕步骤、Android 原生提示、可记住关闭、standalone 时隐藏）+ manifest 快捷方式 + 配对设备重命名 + 持久化最近活动；**E** 诊断中的 LAN 测速（每方向 8 MiB、不写磁盘、可取消、限频）；**F** 剪贴板自动同步（**可选，默认关闭**，双端开启、哈希防循环、20,000 字符上限、不刷收件箱、界面明示 iOS 隐藏标签页限制）；**H** 传输时 Wake Lock 保持常亮、Windows 自启动开关（**默认关闭**，设置 + 托盘）、应用内检查更新（GitHub Releases，仅打开下载页、绝不自动安装）、**会过期的访客下载链接**（机主逐文件创建、令牌只存哈希、默认 15 分钟、限下载次数、可撤销、带二维码；访客上传令牌与下载链接令牌不可互换）、一键快捷指令设置卡（复制地址/URL/配对码，配对码不以明文显示）。
- 🌍 **跨网络自托管 E2EE 中继传文件（零新增依赖 — 架构由 Opus 5.5 Arena Router 评审）** — 零依赖 RFC 6455 独立中继（[`scripts/relay.mjs`](scripts/relay.mjs)）**绝不提供 HTML/JS**，要求 `RELAY_REGISTER_TOKEN`（禁止公开注册），并强制全局连接上限（`maxConnections=256`，与 `crates/airbridge-relay` 一致）与单 IP 上限（`maxConnectionsPerIp=32`）；电脑端默认关闭且仅主动出站连接（`apps/server/src/remote-relay.ts`、`remote-crypto.ts`、`ws-minimal.ts`），具备 `createSession`/`closeActiveSession` 互斥序列化、防部分写入循环 + 实写字节哈希，以及手机+电脑定期 `PING`/`PONG` 保活（选文件超 60 秒不掉线，真正弃用会话仍由空闲超时回收）；独立可信 GitHub Pages 发送页（[`docs/remote.html`](docs/remote.html)、[`docs/remote.js`](docs/remote.js)，无任何测试钩子）采用原生 WebCrypto（`P-256 ECDH` + 256-bit 二维码密钥 + `HKDF-SHA256` + 标准 transcript `HMAC-SHA256` 双向证明 + `AES-256-GCM` 64 位单调计数器、`0x00000000||counter` nonce 与会话/方向/计数器 AAD）；仅在有效 `PHONE_FIN` 后锁定二维码；256 KiB 分片（最多 8 片未 ACK + 背压）与 `manifestHash` 校验；单文件上限 512 MiB、空闲 60 秒、会话最长 2 小时；电脑以随机 UUID 写入隔离区待审（绝不开放经中继远程控制电脑）。详见 [docs/remote-access-design.md](docs/remote-access-design.md)。
- 📂 **从网页发送文件夹并保留结构（第四轮，零新增依赖）** — 已配对页面提供**选择文件夹**按钮（`webkitdirectory`）+ 文件夹拖放（`webkitGetAsEntry`）；客户端先声明批次（`POST /api/folder-uploads`），服务器强制 **500 个文件 / 总计 8 GB / 深度 8 层**上限，每个文件仍走续传 + SHA-256 + 带相对路径的**已保存到电脑**回执；路径逐段校验（阻止目录穿越、Windows 盘符与保留名），目标文件夹逐级检查符号链接，绝不写到 `Downloads/AirBridge` 之外；已有同名文件加 `(1)` 后缀而不覆盖；不会在电脑上批量自动打开文件。空文件夹无法重建（浏览器 API 限制），源端符号链接在浏览器中与普通文件无区别；访客二维码访问此 API 返回 `403` 并保持原有限制。尚未在 iPhone/Android/Dell 真机上实测选择/拖放文件夹。
- 🖼️ **从剪贴板粘贴图片到电脑收件箱（第五轮，零新增依赖）** — 在已配对页面或访客二维码页面的任意位置粘贴（Ctrl+V / 长按 → 粘贴）；图片像普通文件一样排队发送（续传 + SHA-256 + **已保存到电脑**回执，收件箱来源 `clipboard`，剪贴板文件名为通用名时自动命名为 `anh-dan-<时间>`）。服务器对已配对设备强制限制：仅 **PNG/JPEG/GIF/WebP/BMP**（拒绝 SVG/HEIC/TIFF）、每张 **25 MB**、每次粘贴 **10 张**，扩展名必须与 MIME 一致且完成时校验 magic bytes，伪装文件绝不进入收件箱；向输入框粘贴文字保持不变。访客二维码通过原有访客上传粘贴，审批/文件数/大小会话限制保持不变。尚未在 iPhone/Android/Dell 真机上实测剪贴板粘贴。
- 🔗 **智能收件箱的链接/电话/OTP 卡片（第六轮，零新增依赖）** — 文字笔记会被提取为可点按卡片：链接仅接受明确写出且通过校验的 `http`/`https`（打开前显示域名，新标签页带 `rel="noopener noreferrer"`，拦截 `javascript:`/`data:`/`vbscript:`/`file:`/`blob:`，包括嵌在 payload 内的 `https://`、协议相对 `//host`、裸 `www.` 以及内嵌 `user:pass@` 的链接）；电话号码仅接受有效格式（越南手机 `03/05/07/08/09`、固话 `02x`、`1800/1900` 热线、`+84`/`0084`、国际 E.164 `+...` 7–15 位、`+1` 校验 NANP 区号），带**拨打**（`tel:+84...`）+**复制**按钮；4–8 位 OTP 验证码仅在语境明确（OTP/verification code 等）时提取，不会把年份/价格/订单号误认作验证码，且只有**复制验证码**按钮并附不要分享警告。每项最多 12 张卡片，扫描前 20,000 个字符，**绝不自动打开/拨打/复制**——所有操作都由用户点按触发。尚未在 iPhone/Android/Dell 真机上实测点按拨打/打开链接。
- 🗜️ **手机端可选 JPG/HEIC 压缩，发送前查看预估大小（第七轮，零新增依赖）** — **保持原图**仍为默认并立即发送；轻度/均衡/强力（长边 ≤2560/1920/1280px，JPEG 质量 90/82/72）会把所选照片放入确认列表，显示每张及总计的**预估**大小（切换档位即时重算，可逐项移除或全部取消）。编码在设备上用 canvas 分步缩放（应用 EXIF 方向）+ JPEG 完成；仅当比原图至少小 2% 时才使用压缩版，解码/编码失败自动回退原图，用拍照按钮拍的照片也走同一确认流程。PNG/GIF/WebP/视频/其他文件永不转换。压缩版丢失 EXIF/位置；手机原图不变。HEIC 压缩取决于浏览器能否解码 HEIC（较新的 iOS Safari）——尚未在 iPhone 真机上实测。
- 🔍 **收件箱搜索/筛选 + 确认后批量删除（第八轮，零新增依赖）** — 按名称/内容无声调多词搜索（任意顺序，`đ→d`），类别筛选外加**日期范围**（从/到，含两端，本地日期）与**扩展名**筛选，服务器在 `GET /api/inbox?q=&filter=&from=&to=&ext=` 应用相同规则（日期/扩展名无效 → `400`）。**选择删除**模式只能勾选收件箱中的真实文件（笔记/链接与隔离文件不可选），显示数量与总大小，并要求第二次明确确认且列出文件；`POST /api/inbox/bulk-delete` 还要求 `confirm: true`，只接受收件箱条目 id（永不接受客户端路径，最多 300 个），跳过未知/非文件/隔离条目，保留仍被其他条目引用的文件，且仅通过逐段路径穿越 + 符号链接 + realpath 检查（严格位于接收文件夹内）删除磁盘文件。其他桌面/手机页面通过 `inbox-deleted` WebSocket 事件实时更新。选择/删除界面尚未在 iPhone/Android/Dell 真机上实测。
- 💾 **安全的设置导出/导入（第九轮，零新增依赖）** — 已配对设备列表与逐台吊销此前已存在，本轮在电脑端**设置**页新增**设置备份**卡片：将设置导出为 JSON 文件，并在另一台电脑上经两步确认摘要导入。文件**仅包含白名单设置字段——绝不包含配对令牌/令牌哈希、访客会话、中继注册密钥、CA 密钥、剪贴板或收件箱内容**；两个端点均**仅限 localhost**。导入会拒绝任何未知键（夹带 `tokenHash` 的文件返回 `400` 且不更改任何设置），校验类型/范围/URL，缺失字段恢复默认值，**强制关闭敏感开关**（电脑远程控制、自动打开链接/文件、访客自动接收、远程中继），即使文件将其开启；当文件中的接收文件夹无法在本机创建时保留当前文件夹并报告 skipped。选文件/确认界面尚未在 Dell/iPhone 真机上实测。
- 🩺 **应用内连接诊断（第十轮，零新增依赖）** — **连接诊断**卡片（电脑端**设置**页，以及手机端**高级设置**）在电脑本机检查六项：服务器、局域网 IP（私网/link-local/公网，多网卡时会注明）、`.local` mDNS、局域网 HTTPS（证书是否存在/是否过期/是否需重启）、远程中继与已配对设备。每一项都如实报告状态——**通过 / 警告 / 错误 / 已关闭 / 未验证**：功能关闭不是错误，mDNS「通过」只证明电脑正在广播（不证明手机能解析），中继配置齐全仍为**未验证**，因为诊断绝不会自行向外连接中继/互联网。**复制报告**生成的可分享文本已把 IP 遮蔽到网段（`192.168.x.x`）、遮蔽电脑 `.local` 名称，并剔除一切令牌/密钥/fragment；`GET /api/diagnostics` 仅限 localhost/已配对设备（访客二维码令牌返回 `403`），永不返回令牌、中继房间/主机或设备名称。运行/复制界面尚未在 Dell/iPhone 真机上实测。
- ⌨️ **桌面快捷键 + 任意位置拖放 + 接收完成通知（第十一轮，零新增依赖）** — 拖放区、拖到托盘、发送完成通知与页面内快捷键（`/`、`Ctrl+K`、`Esc`）此前已有，本轮补齐缺失部分：Electron 应用的**全局快捷键 `Ctrl+Alt+A`** 可在任意位置打开/隐藏紧凑拖放窗（若按键被其他应用占用，托盘菜单会明确提示而非静默失效，且不会在每次轮询时抢回按键）；**在桌面网页/Electron 窗口任意位置拖放文件**，全窗口覆盖层提示并发送到已配对设备（拖到区域外不再让浏览器打开文件而离开页面；向输入框拖文字不受影响）；**`Ctrl+O`** 选择要发送的文件；以及**接收完成时的桌面通知**——Electron 监听 localhost WebSocket，即使只在托盘运行也会通知，密集到达的多个文件合并为一条通知，点击打开收件箱；浏览器页面仅在标签页隐藏/失焦且已授予通知权限时才通知，避免重复提醒。通知与全局快捷键默认均**开启**，可在**设置**或托盘菜单关闭。快捷键/通知/拖放尚未在 Dell/Windows 真机上实测。
- 🌓 **浅色/深色主题——默认跟随系统 + 手动选择本地保存（第十二轮，零新增依赖）** — 此前界面只有固定深色；现在默认跟随系统 `prefers-color-scheme`，并在桌面、手机与访客页页眉提供**系统 / 浅色 / 深色**切换。手动选择仅保存在该浏览器自己的 `localStorage`（`airbridge.theme`，永不发送到服务器），在首帧绘制前生效、无颜色闪烁，跨标签页同步，且设为“系统”时会实时跟随系统变化；独立的远程发送页也跟随系统配色。文字/背景配色由 WCAG 对比度测试锁定（两种主题均 ≥ 4.5:1，包括主按钮渐变上的白字），所有按钮/下拉/展开区域触控目标至少 **44px**。尚未在 iPhone/Dell 真机上实测外观。
- 🌐 **主界面 i18n——Tiếng Việt / English / 中文 + 语言选择本地保存（第十三轮，零新增依赖）** — 此前界面硬编码越南语（仅 README 三语）；现在主界面（页眉、标签页、配对、主要操作、连接状态、访客二维码页、主题/语言切换）默认跟随浏览器语言（`navigator.languages`：`vi*` → Tiếng Việt，`zh*` → 简体中文，其余为 English），并在桌面（包括紧凑拖放窗口）、手机与访客页页眉提供**跟随系统 / Tiếng Việt / English / 中文**切换。手动选择仅保存在该浏览器自己的 `localStorage`（`airbridge.language`，永不发送到服务器），在首帧绘制前设置 `<html lang>` 与 meta description，跨标签页同步，且设为“跟随系统”时跟随 `languagechange`；三份词典由测试锁定相同键集与 `{placeholder}` 集。高级区域深层字符串（服务器详细错误信息等）暂仍为越南语，将逐步翻译——不宣称 100% 翻译。尚未在 iPhone/Dell 真机上实测外观。
- ⚡ **包体积/启动性能（第十四轮，零新增依赖，Linux 上实测前后对比）** — 此前网页是单个 545,319 字节 JS chunk（gzip 164,104），包含 Mobile+Desktop+Guest，手机也要下载桌面代码与二维码库。现在按路由用 `React.lazy` 拆分（另有独立 `react-vendor` chunk，应用代码更新时其 hash 不变）：各路由初始 JS 为 **Mobile 414,041 B / gzip 131,590（−24.1% / −19.8%）**、**Desktop 451,400 / 141,037（−17.2% / −14.0%）**、**Guest 295,166 / 97,170（−45.9% / −40.8%）**；全部 chunk 的 JS 总量为 545,984 B（拆分开销 +0.12%，如实注明）。带 hash 的 `assets/*` 以 `Cache-Control: public, max-age=31538900, immutable` 提供，`index.html`/`sw.js`/manifest 保持 `no-cache`。服务器启动时不再加载 `heic-convert`/libheif-js（首个 HEIC 文件时动态导入）：导入服务器 app 中位数 0.387s → 0.276s，Vitest 40.18s（242 个测试）→ 30.70s（249 个测试，collect 35.09s → 23.53s）。重复 `tsc` 类型检查使用增量缓存（web 约 8.0s → 约 2.5s，server 约 7.8s → 约 2.5s；emit 构建不使用增量）。iPhone/Dell 真机加载时间尚未实测。
- 🔐 **全面安全审计（第十五轮，零新增依赖）** — 发现并修复**编码路径绕过严重漏洞**：安全钩子匹配原始 pathname，而 Fastify 在路由前会解码 percent-encoding，因此 `/%61pi/settings/export` 能命中真实路由却跳过 Origin/Host（DNS rebinding）/访客令牌隔离检查（跨站请求可读取设置导出并驱动仅限 localhost 的操作）。现在 pathname 按路由器方式规范化。同时：已配对设备此前可管理访客会话（创建超出机主限制的自动接受会话、撤销机主会话、自行批准隔离的访客/中继文件、经 WS 接收访客内容）——访客管理现改为**仅限 localhost**，WS 事件仅发桌面端，符合"机主批准"模型。另含中继文本帧洪泛上限 + 待审保存失败时清理孤儿隔离文件、访客限流桶清理，以及设置导入确认框会先显示备份文件将把接收文件夹/中继/发送页指向何处。
- 📡 **真 mDNS / DNS-SD `.local` 应答器（零依赖，`apps/server/src/mdns.ts`）** — 纯 Node UDP 组播（`224.0.0.251:5353`）广播 `<电脑名>.local` 与 `_airbridge._tcp.local`，带畸形报文防护、RFC 6762 探测与 `-2` 冲突重命名、应答限频、已知应答抑制（known-answer suppression）、仅限局域网/私网地址的 legacy unicast、退出时发送 `TTL=0` goodbye，以及绑定或组播发送 `EPERM` 失败时如实降级状态并回退局域网 IP；默认开启且可在**高级设置**关闭。
- ⏻ **远程关机 / 重启电脑 + 取消关机（`platform.ts`、`remote.ts`、`RemoteControlSection.tsx`）** — 需 `remoteEnabled` 开启且已配对（未配对 `401`、访客 `403`），界面强制二次确认，固定白名单 `execFile` 参数（Linux 仅使用 1 分钟定时 `shutdown`，不回退立即执行的 `systemctl`），全局 1 次/60 秒限流（取消关机独立桶；因缺少权限或不支持导致的失败不消耗 60 秒配额），无敏感信息审计日志。

### v1.3.0 — 2026-12-23 已发布（访客扫码、续传与校验、局域网 HTTPS、Windows 快捷操作与 UX）
- 🎟️ **访客扫码传文件（`/guest`）** — 1–60 分钟有效期（默认 10 分钟），32 字节随机令牌仅显示一次（磁盘仅存 SHA-256），权限严格隔离 `403`，默认待审隔离区（`data/guest-quarantine/`）。
- 📤 **断网续传 + 完整性校验** — 分片续传与 `HEAD`/`ETag`/`Range`/`If-Range` 下载续传，端到端流式 SHA-256 校验（不匹配返回 `422` 并隔离不自动删除）。
- 🔐 **可选本地局域网 HTTPS（默认关闭）** — 纯 Node ECDSA P-256 本地根 CA + 389 天 SAN 证书（`apps/server/src/tls.ts`），伴随端口 `8766`，详见 [docs/lan-https-design.md](docs/lan-https-design.md)。
- 🪟 **Windows 快捷操作与界面简化** — 拖拽**电脑 → iPhone 发送**、Electron 紧凑拖拽窗（`?mode=drop`）、可选 HKCU 右键菜单，经无头 Chromium **390×844** 与 **1280×900** 验证。

### v1.2.0 — 智能电脑收件箱与远程控制电脑（已含于 v1.3.0 发布版）
- 📥 **智能电脑收件箱** — 6 类自动归类、可选子目录、SHA-256 重复提醒、可执行文件警告与禁开（`403`）、文本/链接卡、无声调搜索。
- 🎛️ **用 iPhone 远程控制电脑** — 触控板、远程键盘、演示、音量与锁屏；默认关闭、严格白名单、双桶限流与最小审计日志。
- ⚡ **传输与稳定性升级** — 实时速率与 ETA、队列取消/重试、图片/文本预览、100 条本地历史、双向剪贴板搜索、WS 自动重连与 HEIC → JPG。

### 长期规划（技术债）
- 🔄 **跨网中继断线续传**与真实 4G/CGNAT 实机验证（见 [docs/remote-access-design.md](docs/remote-access-design.md)）。
- 📡 **真 AWDL AirDrop：** 留待 v2.0 长期探索，不做假功能。

## 客观对比（仅列出可验证事实）

| 维度 | AirBridge v1.4.0 | LocalSend | PairDrop | KDE Connect |
|---|---|---|---|---|
| iPhone 是否需装 App | 不需要（Safari PWA + 可选快捷指令） | 需要（iOS App） | 不需要（浏览器） | 需要（iOS App） |
| 网络范围 | 家庭局域网 + `.local` mDNS + 可选 **E2EE 中继**（免费默认 Cloudflare Workers 中继或自托管，见 [docs/remote-access-design.md](docs/remote-access-design.md)） | 同局域网 | 同局域网 + 经信令/TURN 跨网络 | 同局域网 |
| 访客免配对扫码上传 | 支持（默认 10 分钟、权限隔离、默认待审队列） | 无专用隔离访客链接 | 支持（浏览器房间/配对链接） | 不支持（需配对） |
| 智能电脑收件箱 | 支持（6 类归类、可选子目录、HEIC→JPG、去重与校验、可执行文件警告、文本/链接卡） | 接收目录 / 快速保存 | 浏览器下载 | 接收目录、剪贴板、链接 |
| 远程控制电脑 | 支持（仅限局域网、默认关闭；绝不经中继开放；Windows 实机未测） | 不支持 | 不支持 | 支持（原生插件） |
| 断线续传 + SHA-256 校验回执 | 有（分片续传、“已保存到电脑”回执） | 无（重新发送） | 无（WebRTC 重来） | 无 |
| 最快路径顾问（局域网还是中继） | 有（实测后推荐） | —（仅局域网） | — | —（仅局域网） |
| 把文件从收件箱拖到其他应用 | 有（收件箱拖出） | — | —（浏览器下载） | — |
| 接收时自动 HEIC→JPG | 有 | 无 | 无 | 无 |
| 开源许可证 | MIT（经 `heic-convert` 附带 LGPL-3.0 `libheif-js`，见 [NOTICE.md](NOTICE.md)） | MIT | GPL-3.0 | GPL-2.0 / GPL-3.0 |

## Windows 防火墙与 `.exe`

- **Windows 防火墙：** 仅为*专用*网络（家庭 Wi-Fi）开放入站 TCP `8765`——以管理员权限运行 [`scripts/allow-firewall.ps1`](scripts/allow-firewall.ps1)，或在首次启动提示时点允许。
- **Windows 应用（`.exe`）：** **v1.4.0**（2026-12-24）已在 [GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) 发布，提供 `AirBridge.Setup.1.4.0.exe`（99,192,917 字节）与 `AirBridge-Portable-1.4.0.exe`（88,084,614 字节）。发布后的 A–H 轮为本地提交，版本号仍为 v1.4.0（尚未进入新的 `.exe`）。

> ⚠️ **实话实说：** 真实 **Dell/Windows** 电脑（`.exe`、`shutdown.exe`、mDNS UDP 5353/防火墙、远程控制、资源管理器右键菜单、PowerShell 剪贴板）、真实 **iPhone**（iOS Safari `.local`、触控、快捷指令、本地 CA HTTPS、`docs/remote.html`）以及经公网自托管 WSS 中继的真实 **4G/CGNAT** 传输**均尚未在真机上实测**。详见 [CHANGELOG.md](CHANGELOG.md)、[PROGRESS.md](PROGRESS.md)、[docs/remote-access-design.md](docs/remote-access-design.md)、[VERDICT.md](VERDICT.md) 与 [docs/DEMO.md](docs/DEMO.md)。

## 安全模型

- 创建配对 PIN、吊销设备、修改设置与远程中继配置：**仅限 localhost**（跨源或 DNS rebinding 返回 `403`）。
- 设备与访客令牌均为 32 字节随机数，磁盘仅存 SHA-256 哈希（POSIX `0600`）；中继注册密钥独立存于 `data/remote-relay-auth.json`（`0600`），绝不通过 API/WS/日志泄露。
- 远程控制**默认关闭**且仅限局域网（绝不经中继开放），固定白名单 `execFile` 参数，电源操作 1 次/60 秒限流与二次确认。
- 远程发送（跨网）**默认关闭**，使用不提供 HTML/JS 的自托管中继（`scripts/relay.mjs`）、独立 GitHub Pages 发送页（`docs/remote.html`）、P-256 ECDH + HKDF-SHA256 + AES-256-GCM（64 位计数器防重放/篡改）与强制隔离待审。
- ⚠️ 默认局域网流量为**未加密** HTTP，仅限可信家庭 Wi-Fi，切勿将 `8765` 端口映射到互联网。详见 [docs/lan-https-design.md](docs/lan-https-design.md) 与 [SECURITY.md](SECURITY.md)。

## 架构与开发

pnpm monorepo，全仓 TypeScript strict：

| 包 / 组件 | 作用 |
|---|---|
| `apps/server` | Fastify + WebSocket + multipart + 静态 PWA（`8765`，可选 HTTPS `8766`）；mDNS；E2EE 中继客户端；`PlatformAdapter` |
| `apps/web` | React + Vite + Tailwind PWA：手机端 `/`、电脑端 `/desktop`、访客端 `/guest` |
| `apps/desktop` | Electron 托盘 + 拖拽发送窗 + Windows 右键菜单（`win32` 守卫） |
| `packages/shared` | 共享类型、设置结构、增量 SHA-256 |
| `scripts/relay.mjs` | 零依赖自托管 WebSocket 中继服务器（RFC 6455，不提供 HTML/JS） |
| `crates/airbridge-relay` | 可选纯 `std` Rust 中继（零外部 crate，Linux 二进制约 561 KiB，`cargo test` 26/26；需置于 TLS 反向代理后） |
| `docs/remote.html` | 独立可信 GitHub Pages 远程发送页（原生 JS WebCrypto） |

```bash
pnpm typecheck   # 全仓 tsc strict
pnpm lint        # eslint
pnpm test        # 构建 shared+server+web，运行 Vitest（320）+ 真实 HTTP smoke（63）
pnpm build       # shared + server + web + desktop
```

文档：[ARCHITECTURE.md](ARCHITECTURE.md) · [CHANGELOG.md](CHANGELOG.md) · [PROGRESS.md](PROGRESS.md) · [docs/remote-access-design.md](docs/remote-access-design.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [NOTICE.md](NOTICE.md) · [LICENSE](LICENSE)

## 常见问题

- **需要越狱或云账号吗？** 不需要。原装 iPhone，无需安装 App，无云账号。
- **跨网发送能开箱即用吗？** 能 — 经项目免费默认 Cloudflare Workers 中继（端到端加密，文件进入隔离区待审；免费额度：会话上限 560 MiB、最长 2 小时、空闲 60 秒关闭）。想完全自控，可在个人 VPS 上自托管 `scripts/relay.mjs` 或 `crates/airbridge-relay` 并配置 HTTPS/WSS，再在设置中指向它。
- **家庭 Wi-Fi 下 iPhone 连不上电脑？** 确认同一家庭 Wi-Fi、关闭 VPN，并在*专用*网络放行 Windows 防火墙 TCP `8765`。
- **已在真机测完 100% 了吗？** 尚未：Linux 自动化测试（Vitest 389/389、smoke 63/63、Rust 中继 `cargo test` 26/26，含本地 10 MiB E2EE 中继测速与 390px Chromium 检查）已通过，真实 Dell Windows / iPhone / 4G 仍待按 [docs/DEMO.md](docs/DEMO.md) 实测。
