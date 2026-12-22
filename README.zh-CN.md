<div align="center">

<img src="apps/web/public/icons/icon.png" width="160" alt="AirBridge 图标">

# AirBridge

**本地优先、开源的 iPhone 与 Windows 电脑之间的桥梁。**

[English](README.md) | [Tiếng Việt](README.vi.md) | **中文**

[配对网站](https://trongnguyenn111.github.io/airbridge/) · [下载 .exe](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.0.1) · [快捷指令指南](shortcuts/README.md) · [架构](ARCHITECTURE.md) · [演示脚本](docs/DEMO.md) · [TikTok 脚本](docs/TIKTOK.md) · [安全](SECURITY.md)

[![stars](https://img.shields.io/github/stars/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/stargazers)
[![license](https://img.shields.io/github/license/trongnguyenn111/airbridge?style=flat)](LICENSE)
[![release](https://img.shields.io/github/v/release/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/releases)
[![CI](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml/badge.svg)](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml)

<img src="docs/demo/desktop-demo.jpg" width="860" alt="黑色背景显示器上的 AirBridge 电脑端页面：二维码/PIN 配对、已配对设备、双向剪贴板">

<sub>真实 AirBridge 电脑界面置于黑色背景显示器模型中——为示意图，并非实机照片。手机端 PWA：<a href="docs/demo/mobile-demo.png">docs/demo/mobile-demo.png</a>。</sub>

</div>

AirBridge 通过家庭局域网把**未越狱的 iPhone** 与 **Windows 电脑**连接起来——无需中转
服务器，无需云账号。扫描二维码配对一次后，即可双向传输原始文件、同步剪贴板、在电脑
上打开链接、自动把 HEIC 转成 JPG、拍照直达电脑，并且（仅在你开启时）用手机控制
音量/媒体或锁定电脑。全部在你的家庭 Wi-Fi 内完成。

## 安装

| 平台 | 安装方式 | 状态 |
|---|---|---|
| Windows x64 | 从 [GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.0.1) 下载 `AirBridge.Setup.1.0.1.exe`（安装版）或 `AirBridge-Portable-1.0.1.exe`（便携版） | 由 CI 在 `windows-latest` 上构建；尚未在真实 Windows 机器上验证 |
| 任意电脑（源码） | Node.js ≥ 20 + pnpm 10，然后运行下面的命令 | 已在 Linux 上验证（测试 + smoke） |
| iPhone | 无需安装：用 Safari 扫描配对二维码，然后**分享 → 添加到主屏幕**（PWA） | 尚未在真实 iPhone 上验证 |

```bash
git clone https://github.com/trongnguyenn111/airbridge.git
cd airbridge
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

然后在电脑上打开 `http://localhost:8765/desktop`，点击**创建配对 PIN**，用同一家庭
Wi-Fi 下的 iPhone 扫描二维码。所有版本都在 [GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/latest)。

## 为什么用 AirBridge

- **中间没有云。** 文件和剪贴板在家庭局域网内直达 iPhone 与电脑之间——不上传到任何
  中转服务器，也不需要注册账号。
- **原始文件，不压缩。** 照片和多 GB 视频直接流式写入磁盘（`Downloads/AirBridge`），
  不重新压缩，也不载入内存。
- **配对可随时吊销。** 6 位 PIN 有效期 60 秒且只能用一次；每台设备独立令牌
  （仅保存 SHA-256 哈希），吊销立即断开。
- **如实说明限制。** 局域网流量是普通 HTTP（仅限可信家庭 Wi-Fi，切勿把 8765 端口
  暴露到互联网），`.exe`/真实 iPhone 流程尚未在实机上验证——已测与未测见
  [VERDICT.md](VERDICT.md)。

## 3 分钟上手 🚀

1. **在电脑上：** 安装 Node.js ≥ 20 + pnpm 10，运行 `pnpm install --frozen-lockfile && pnpm build && pnpm start`。
2. **配对：** 打开 `http://localhost:8765/desktop` → **创建配对 PIN** → iPhone（同一家庭 Wi-Fi）扫描二维码。
3. **试发送：** 在 iPhone 上选一张照片发到电脑，再复制一行文字，在电脑上用 `Ctrl+V` 粘贴。
4. **像 App 一样用：** 在 iPhone 上点 **分享 → 添加到主屏幕**。

某一步卡住了请看页面末尾的**常见问题**。想拍介绍视频？现成脚本：
[docs/TIKTOK.md](docs/TIKTOK.md)（越南语）· 演示脚本：[docs/DEMO.md](docs/DEMO.md)。

## 功能

- 🔐 **二维码 + 6 位 PIN 配对**（60 秒过期，带直观倒计时条、过期提示 + 重新生成按钮、
  3 步简短流程、一次性使用），每台设备独立令牌、仅保存 SHA-256 哈希，立即吊销
  （WebSocket 以 4401 关闭）
- 📤 **原始文件 iPhone → 电脑** 直接流式写入 `Downloads/AirBridge`（多 GB 文件没有
  5 分钟硬性时限），不载入内存、不压缩照片；多文件队列显示速度（`MB/s`）、剩余时间
  （ETA），可取消单个/全部，断网时队列暂停 + 失败重试按钮；服务器在取消、无数据超时
  （`60s`）或停机时自动清理残缺文件；防重名 + 防路径穿越
- 📥 **文件 电脑 → iPhone** 支持 `HEAD`、`ETag`、`Last-Modified`、`Range` + `If-Range`
  （文件变化时安全断点续传），客户端断网/字节不足时自动续传，显示速度/ETA 和取消按钮，
  并为 Safari 上的超大文件保留直链下载
- 👁️ **PWA 内文件预览**：点位图图片（`.jpg/.png/.gif/.webp/...`）打开灯箱看图，点文本
  文件（`.txt/.md/.json/.log`）通过现有下载端点预览最多 64 KB，使用
  `Authorization: Bearer` 请求头（令牌不进 URL/日志）+ `Range`；可用关闭按钮、`Esc`
  或点暗色背景关闭；其他文件保留下载按钮
- 🕒 **近期传输历史** 保存在浏览器 `localStorage`（最多 100 条：文件名、发送/接收
  方向、大小、时间、完成/取消/错误状态），带**清除历史**按钮；不保存文件或剪贴板内容
- 🖼️ **HEIC → JPG 自动转换**（上传时；保留原图；转换失败则保留原图 + 报错，绝不丢
  文件），设置中有开关
- 📸 **Instant Camera-to-PC**：在 PWA 或用快捷指令拍照，照片直达电脑
- 📋 **双向剪贴板**：iPhone 上的文字直接写入 Windows 剪贴板，也可把电脑剪贴板拉回
  iPhone；50 条历史、防重复/回声、快速粘贴按钮、带 Copy 按钮的 toast 提示，以及
  越南语无声调搜索
- 🔗 **在电脑上打开链接**：仅 http/https（拦截 `javascript:`/`file:`/`data:`），用固定
  参数的 `execFile` 打开，不经过 shell
- 🎛️ **迷你远程控制**：音量、媒体、锁定电脑——**默认关闭**，机主在设置中开启
  （关闭时 API 返回 403）
- 📱 **PWA + iOS 快捷指令**：从分享表单发送、Back Tap 双向剪贴板、打开链接、拍照
  发送到电脑（[分步指南](shortcuts/README.md)）；WebSocket 指数退避 + 抖动自动重连
  （含连接建立超时），刷新后恢复会话与当前标签页（即使电脑正在重启），错误提示为
  易懂的越南语
- 🖥️ **桌面页面** `/desktop`：二维码/PIN 配对（60 秒倒计时、二维码放大、3 步简短
  流程）、带实时在线状态（`Đang nối` / `Ngoại tuyến`）的设备管理、服务器中断时的
  重连横幅、剪贴板、近期传输历史、设置（HEIC、远程控制、接收文件夹、状态）和桌面
  快捷键（`/` 或 `Ctrl+K` 搜索剪贴板，`Esc` 关闭灯箱/弹窗）
- 🪟 **Windows Electron 托盘应用**，通过 GitHub Actions 在 `windows-latest` 上打包
  NSIS + 便携版 `.exe`

## 从源码运行

要求：Node.js ≥ 20、pnpm 10（见 `package.json` 中的 `packageManager`）。

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

服务器会打印局域网地址，例如 `http://192.168.1.10:8765`。

1. 在电脑上打开 `http://localhost:8765/desktop` → 点**创建配对 PIN**。
2. iPhone 扫描二维码（同一 Wi-Fi）→ 确认配对。
3. 在 PWA 里发送文件、文字、链接。点**分享 → 添加到主屏幕**即可像 App 一样使用。

**Windows 防火墙：** 只为*专用*网络（家庭 Wi-Fi）开放 TCP 8765——以管理员权限
PowerShell 运行 [`scripts/allow-firewall.ps1`](scripts/allow-firewall.ps1)，或在
Windows 首次询问时点允许。

## Windows 应用（.exe）

推送 `v*` 标签时，`.github/workflows/release.yml` 工作流会在 `windows-latest` 上
构建 Electron 托盘应用，并把 NSIS + 便携版 `.exe` 附到 GitHub Release。托盘菜单：
打开桌面界面、打开接收文件夹、查看状态、退出。应用会自动在 8765 端口启动
AirBridge 服务器。

> ⚠️ 实话实说：`.exe` **尚未在真实 Windows 机器上验证**，iPhone 流程**尚未在真实
> iPhone 上验证**，GitHub Actions CI/Release 也尚未在真实运行器上实测（不宣称
> 100%）。目前所有自动化测试仅在 Linux 上运行（Vitest/Supertest + 真实 HTTP
> smoke 测试）。哪些已测/未测见：[VERDICT.md](VERDICT.md)、
> [PROGRESS.md](PROGRESS.md)、[docs/DEMO.md](docs/DEMO.md)。

## 安全

- 创建 PIN、吊销设备、修改设置：**仅限 localhost**（电脑本机）；来自陌生网站的请求
  （不同 Origin，或陌生域名解析到 127.0.0.1 的 DNS rebinding）会被 403 拦截。
  已配对设备可在 PWA 内自行取消配对。
- 设备令牌为随机 32 字节，仅在 `data/devices.json` 中保存 SHA-256 哈希（原子写入）。
  吊销即立即断开 WebSocket。
- 远程控制**默认关闭**，由机主自行开启。
- 操作系统命令用固定参数的 `execFile` 运行——不把输入拼进 shell。打开链接仅接受
  http/https（带密码的链接会被拦截）。
- 上传独占预留目标文件：并发上传互不覆盖，已存在的符号链接无法把文件引到接收
  文件夹之外；接收文件夹内的符号链接不会被列出或下载。
- ⚠️ 局域网内 HTTP **未加密**。仅在可信的家庭 Wi-Fi 使用，绝不要把 8765 端口转发到
  互联网。本地 HTTPS 是未来目标。
- 安全问题报告：[SECURITY.md](SECURITY.md)。

## 架构

pnpm monorepo，TypeScript strict：

| 包 | 作用 |
|---|---|
| `apps/server` | Fastify + WebSocket + multipart + 静态 PWA，8765 端口；`PlatformAdapter` 处理操作系统动作 |
| `apps/web` | React + Vite + Tailwind PWA：移动端 `/`、桌面端 `/desktop` |
| `apps/desktop` | Electron 托盘 + electron-builder（NSIS/便携版） |
| `packages/shared` | 共享类型 |

详情：[ARCHITECTURE.md](ARCHITECTURE.md) · 进度：[PROGRESS.md](PROGRESS.md) ·
变更：[CHANGELOG.md](CHANGELOG.md) · 第三方许可证：[NOTICE.md](NOTICE.md)

## 开发

```bash
pnpm typecheck   # 所有包 tsc strict
pnpm lint        # eslint
pnpm test        # 构建 shared+server+web，Vitest + Supertest + 真实 HTTP smoke 测试
pnpm build       # shared + server + web + desktop
```

贡献：[CONTRIBUTING.md](CONTRIBUTING.md)。MIT 许可证：[LICENSE](LICENSE)
（第三方库保留各自许可证，包括 libheif-js LGPL-3.0——见 [NOTICE.md](NOTICE.md)）。

## 常见问题

- **需要越狱 / 云账号吗？** 不需要。原装 iPhone，在家庭 Wi-Fi（局域网）内运行，无中转服务器。
- **iPhone 找不到电脑？** 检查是否同一 Wi-Fi、关闭 VPN、为*专用*网络放行 Windows 防火墙 8765 端口；公共/单位 Wi-Fi 常隔离设备互访（AP isolation）。
- **HEIC 照片发到电脑打不开？** AirBridge 会自动生成 JPG 副本（保留原图），可在设置中开关。
- **安全吗？** 二维码 + 60 秒 PIN 配对、每台设备独立令牌、立即吊销；但局域网 HTTP 未加密——仅在可信家庭 Wi-Fi 使用，不要把端口开放到互联网。
- **已经 100% 完成了吗？** 不宣称：`.exe`/真实 Windows 与真实 iPhone 尚未完整验证，见 [VERDICT.md](VERDICT.md)。
