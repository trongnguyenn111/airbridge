<div align="center">

<img src="apps/web/public/icons/icon.png" width="160" alt="AirBridge icon">

# AirBridge

**The local-first, open-source bridge between your iPhone and your Windows PC.**

**English** | [Tiếng Việt](README.vi.md) | [中文](README.zh-CN.md)

[Website](https://trongnguyenn111.github.io/airbridge/) · [Download (.exe)](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.0.1) · [Shortcuts guide](shortcuts/README.md) · [Architecture](ARCHITECTURE.md) · [Demo script](docs/DEMO.md) · [TikTok script](docs/TIKTOK.md) · [Security](SECURITY.md)

[![stars](https://img.shields.io/github/stars/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/stargazers)
[![license](https://img.shields.io/github/license/trongnguyenn111/airbridge?style=flat)](LICENSE)
[![release](https://img.shields.io/github/v/release/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/releases)
[![CI](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml/badge.svg)](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml)

<img src="docs/demo/desktop-demo.jpg" width="860" alt="AirBridge desktop page on a monitor against a black background: QR/PIN pairing, paired devices, two-way clipboard">

<sub>Real AirBridge desktop UI shown on a monitor mockup against black — illustrative, not a photo of a physical PC. Mobile PWA: <a href="docs/demo/mobile-demo.png">docs/demo/mobile-demo.png</a>.</sub>

</div>

AirBridge connects a **non-jailbroken iPhone** to a **Windows PC** over your home LAN — no cloud
server, no account, no relay. Pair once with a QR code + 6-digit PIN, then stream original
files both ways, sync the clipboard, open links on the PC, auto-convert HEIC photos to JPG,
shoot photos straight to the PC, and (only if you enable it) control volume/media or lock
the PC from your phone. Everything stays inside your home Wi-Fi.

## Install

| Platform | How to install | Status |
|---|---|---|
| Windows x64 | Download `AirBridge.Setup.1.0.1.exe` (installer) or `AirBridge-Portable-1.0.1.exe` (portable) from [GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.0.1) | Built by CI on `windows-latest`; not yet verified on a real Windows machine |
| Any PC (from source) | Node.js ≥ 20 + pnpm 10, then the commands below | Verified on Linux (tests + smoke) |
| iPhone | No install needed: scan the pairing QR in Safari, then **Share → Add to Home Screen** (PWA) | Not yet verified on a real iPhone |

```bash
git clone https://github.com/trongnguyenn111/airbridge.git
cd airbridge
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Then open `http://localhost:8765/desktop` on the PC, click **Create pairing PIN**, and scan
the QR code with your iPhone on the same home Wi-Fi. Every release is on
[GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/latest).

## Why AirBridge

- **No cloud in the middle.** Files and clipboard travel straight between your iPhone and PC
  over your home LAN — nothing is uploaded to a relay server, and there is no account to create.
- **Originals, not compressed copies.** Photos and multi-GB videos stream directly to disk
  (`Downloads/AirBridge`) without recompression and without being loaded into RAM.
- **Pairing you can revoke.** A 6-digit PIN lives for 60 seconds and works once; each device
  gets its own token (only its SHA-256 hash is stored) and can be revoked instantly.
- **Honest limits.** LAN traffic is plain HTTP (trusted home Wi-Fi only, never port-forward
  8765), and the `.exe`/real-iPhone flows are not yet verified on real hardware — see
  [VERDICT.md](VERDICT.md) for exactly what has and has not been measured.

## Try it in 3 minutes 🚀

1. **On the PC:** install Node.js ≥ 20 + pnpm 10, run `pnpm install --frozen-lockfile && pnpm build && pnpm start`.
2. **Pair:** open `http://localhost:8765/desktop` → **Create pairing PIN** → scan the QR code with your iPhone (same home Wi-Fi).
3. **Send a test:** pick one photo on the iPhone and send it to the PC, then copy a line of text and paste it on the PC with `Ctrl+V`.
4. **Use it like an app:** on the iPhone tap **Share → Add to Home Screen**.

Stuck on a step? See **FAQ** at the end of this page. Want to record an intro video?
Ready-made script: [docs/TIKTOK.md](docs/TIKTOK.md) (Vietnamese) · demo script: [docs/DEMO.md](docs/DEMO.md).

## Features

- 🔐 **QR + PIN pairing** — 6-digit PIN, 60-second expiry with live countdown bar and
  expired-PIN guidance/retry CTA, 3-step onboarding flow, single use; per-device token
  (`crypto.randomBytes(32)`), only its SHA-256 hash is stored; instant revoke (WebSocket close 4401)
- 📤 **Original files iPhone → PC** — streamed directly to `Downloads/AirBridge` (no 5-minute HTTP
  request cap for multi-GB transfers), never loaded into RAM, no recompression; multi-file queue
  with live speed (`MB/s`), ETA, per-file/all cancel, pause-on-disconnect + retry failed; server
  cleans up partial files on cancel, idle timeout (`60s`), or graceful shutdown; duplicate-name and
  path-traversal protection
- 📥 **Files PC → iPhone** — `HEAD`, `ETag`, `Last-Modified`, HTTP `Range` + `If-Range` for safe
  resumable downloads; PWA auto-resumes on mid-stream drops/truncation, shows live speed/ETA and
  cancel, and keeps a direct-download fallback link for very large files on Safari
- 👁️ **In-app file preview** — tap raster images (`.jpg/.png/.gif/.webp/...`) in the PWA file list
  to open a lightbox, or text files (`.txt/.md/.json/.log`) to preview up to 64 KB via the existing
  download endpoint using `Authorization: Bearer` headers (no token in URL/logs) + `Range`;
  close via button, `Esc`, or backdrop tap; other files keep download actions
- 🕒 **Client-side transfer history** — stored locally in `localStorage` (up to 100 entries:
  filename, upload/download direction, size, timestamp, done/cancelled/error status) with a
  Clear history button; never stores file or clipboard contents
- 🖼️ **HEIC → JPG automatically** on upload (original kept; on conversion error the
  original is kept and the error is reported — no file is ever lost)
- 📸 **Instant Camera-to-PC** — shoot in the PWA or via an iOS Shortcut, photo lands on the PC
- 📋 **Two-way clipboard** — text from iPhone is written to the Windows clipboard;
  PC clipboard can be pulled back; 50-item history with dedup/echo suppression, quick paste,
  incoming toast with Copy button, and accent-insensitive Vietnamese search
- 🔗 **Open link on PC** — http/https only (`javascript:`/`file:`/`data:` are rejected),
  opened via `execFile` with fixed arguments, never through a shell
- 🎛️ **Mini remote** — volume, media keys, lock workstation. **Off by default**;
  the PC owner enables it in Settings (API returns 403 while off)
- 📱 **PWA + iOS Shortcuts** — Share Sheet upload, Back Tap clipboard both ways,
  open-url and camera shortcuts ([step-by-step guide](shortcuts/README.md));
  WebSocket auto-reconnect with exponential backoff + jitter (plus connect timeout),
  reload recovery (keeps paired session & active tab if the PC restarts), and clear Vietnamese errors
- 🖥️ **Desktop page** at `/desktop` — QR/PIN pairing (clickable QR zoom lightbox,
  live countdown, 3-step guide), device management with real-time online/offline status,
  reconnect status banner, clipboard, recent transfer history, Settings (HEIC toggle, remote
  toggle, receive folder, status), and keyboard shortcuts (`/` or `Ctrl+K` to focus clipboard
  search, `Esc` to close lightbox/modal)
- 🪟 **Electron Tray app** for Windows with NSIS installer + Portable `.exe`
  (built by GitHub Actions on `windows-latest`)

## Quick start (from source)

Requirements: Node.js ≥ 20, pnpm 10 (see `packageManager` in `package.json`).

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

The server prints its LAN address, e.g. `http://192.168.1.10:8765`.

1. On the PC open `http://localhost:8765/desktop` → **Create pairing PIN**.
2. Scan the QR code with your iPhone (same Wi-Fi) → confirm pairing.
3. Send files, text and links from the PWA. Use **Share → Add to Home Screen**
   to install it like an app.

**Windows Firewall:** allow inbound TCP 8765 on the *Private* profile only —
run [`scripts/allow-firewall.ps1`](scripts/allow-firewall.ps1) as Administrator,
or accept the Windows prompt the first time Node/Electron listens.

## Windows app (.exe)

Tagged releases (`v*`) trigger `.github/workflows/release.yml`, which builds the
Electron Tray app on `windows-latest` and attaches NSIS + Portable `.exe` files to
the GitHub Release. The Tray menu opens the desktop UI, opens the receive folder,
shows status, and quits. The app starts the AirBridge server itself on port 8765.

> ⚠️ Honest status: the `.exe` build is **not yet verified on a real Windows machine**,
> the iPhone flow is **not yet verified on a real iPhone**, and GitHub Actions CI/Release
> is not yet measured on live runners (not claiming 100%). Automated checks currently run
> on Linux only (Vitest/Supertest + real-HTTP smoke test). See [VERDICT.md](VERDICT.md),
> [PROGRESS.md](PROGRESS.md), and [docs/DEMO.md](docs/DEMO.md) for exactly what has and
> has not been measured.

## Security model

- Pairing PIN creation and device revoke/settings changes are **localhost-only**;
  requests from other websites (cross-origin `Origin`, or a foreign `Host` name
  rebinding to 127.0.0.1) are rejected with 403. A paired device can also
  unpair itself from the PWA.
- Device tokens are random 32-byte values; only SHA-256 hashes are stored in
  `data/devices.json` (atomic writes). Revoking a device closes its WebSocket immediately.
- Remote control is **off by default** and must be enabled by the PC owner.
- OS commands run via `execFile` with fixed argument lists — user input is never
  interpolated into a shell. Open-URL accepts http/https only (URLs containing
  passwords are rejected).
- Uploads reserve their destination file exclusively, so concurrent uploads
  never overwrite each other and a pre-existing symlink cannot redirect a
  write outside the receive folder; symlinks in the receive folder are not
  listed or downloadable.
- ⚠️ Traffic is plain HTTP on your LAN (not encrypted). Use only on a trusted home
  Wi-Fi; never port-forward port 8765 to the Internet. Local HTTPS is a future goal.
- See [SECURITY.md](SECURITY.md) for reporting issues.

## Architecture

pnpm monorepo, TypeScript strict everywhere:

| Package | Role |
|---|---|
| `apps/server` | Fastify + WebSocket + multipart + static PWA, port 8765; `PlatformAdapter` for OS actions |
| `apps/web` | React + Vite + Tailwind PWA: mobile `/`, desktop `/desktop` |
| `apps/desktop` | Electron Tray app + electron-builder (NSIS/Portable) |
| `packages/shared` | Shared types (`DeviceInfo`, `TransferItem`, `ClipboardItem`, settings, WS events) |

Details: [ARCHITECTURE.md](ARCHITECTURE.md) · Progress: [PROGRESS.md](PROGRESS.md) ·
Changelog: [CHANGELOG.md](CHANGELOG.md) · Third-party licenses: [NOTICE.md](NOTICE.md)

## Development

```bash
pnpm typecheck   # tsc strict, all packages
pnpm lint        # eslint
pnpm test        # builds shared+server+web, Vitest + Supertest, then real-HTTP smoke test
pnpm build       # shared + server + web + desktop
```

Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT — see [LICENSE](LICENSE). Third-party components keep their own licenses
(including libheif-js under LGPL-3.0 via heic-convert) — see [NOTICE.md](NOTICE.md).

## FAQ

- **Do I need a jailbreak / cloud account?** No. Stock iPhone, runs on your home Wi-Fi (LAN), no relay server.
- **iPhone can't see the PC?** Check both are on the same Wi-Fi, turn off VPN, allow Windows Firewall TCP 8765 on the *Private* profile; public/office Wi-Fi often blocks devices from seeing each other (AP isolation).
- **HEIC photos won't open on the PC?** AirBridge automatically creates a JPG copy (original kept); toggle it in Settings.
- **Is it safe?** QR + 60-second PIN pairing, per-device token, instant revoke; but LAN HTTP is not encrypted — use only on trusted home Wi-Fi, never expose the port to the Internet.
- **Is it 100% finished?** Not claiming that: the `.exe`/real Windows and real iPhone flows are not yet fully verified, see [VERDICT.md](VERDICT.md).
