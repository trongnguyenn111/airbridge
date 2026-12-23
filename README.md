<div align="center">

<img src="docs/logo.png" width="320" alt="AirBridge icon">

# AirBridge

**The local-first, open-source bridge between your iPhone and your Windows PC.**

**English** | [Tiếng Việt](README.vi.md) | [中文](README.zh-CN.md)

[Website](https://trongnguyenn111.github.io/airbridge/) · [Download (.exe v1.0.1)](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.0.1) · [Shortcuts guide](shortcuts/README.md) · [Architecture](ARCHITECTURE.md) · [Demo script](docs/DEMO.md) · [TikTok script](docs/TIKTOK.md) · [Security](SECURITY.md)

[![stars](https://img.shields.io/github/stars/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/stargazers)
[![license](https://img.shields.io/github/license/trongnguyenn111/airbridge?style=flat)](LICENSE)
[![release](https://img.shields.io/github/v/release/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/releases)
[![CI](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml/badge.svg)](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml)

<img src="docs/demo/desktop-inbox-v130.png" width="860" alt="AirBridge v1.3.0 desktop interface: QR pairing, paired devices with PC remote toggle, Smart PC Inbox">

<sub>Headless Chromium capture of the built AirBridge v1.3.0 desktop UI on Linux. Mobile remote: <a href="docs/demo/mobile-remote-v130.png">mobile-remote-v130.png</a> · Guest QR page: <a href="docs/demo/guest-qr-v130.png">guest-qr-v130.png</a> · Earlier v1.0.1 captures: <a href="docs/demo/desktop-demo.jpg">desktop-demo.jpg</a>, <a href="docs/demo/mobile-demo.png">mobile-demo.png</a>.</sub>

</div>

> **Version & honest status:** The latest published GitHub Release is **v1.0.1**. The source tree is currently at **v1.3.0 (unreleased)**, combining the **v1.2.0** (Smart PC Inbox + PC Remote Control) and **v1.3.0** (Guest QR + Resumable Transfer & Integrity Check + Optional LAN HTTPS + Windows Convenience + UX Refresh) milestones. Automated checks run on Linux (**Vitest 86/86**, **real-HTTP smoke 44/44**, **390px & 1280px headless Chromium layout check**); **real Windows hardware, real iPhone hardware, `.exe` installers, and GitHub Actions runs are not yet verified** (not claiming 100%).

AirBridge connects a **non-jailbroken iPhone** to a **Windows PC** over your home Wi-Fi — no cloud
server, no account, no relay. Pair once with a QR code + 6-digit PIN, then send original files
both ways (auto-resuming if Wi-Fi drops, with file integrity verification), organize incoming files
in the Smart PC Inbox, share a temporary Guest QR so friends can drop files without installing an
app, sync text/links, auto-convert HEIC photos to JPG, and (only when you turn it on) control your
PC mouse, keyboard, slides, volume, or lock screen from your iPhone.

## Install

| Platform | How to install | Status |
|---|---|---|
| Windows x64 (released v1.0.1) | Download `AirBridge.Setup.1.0.1.exe` (installer) or `AirBridge-Portable-1.0.1.exe` (portable) from [GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.0.1) | Built by CI on `windows-latest`; not yet verified on a real Windows machine |
| Any PC (v1.3.0 from source, unreleased) | Node.js ≥ 20 + pnpm 10, then the commands below | Verified on Linux (typecheck + lint + Vitest 86/86 + smoke 44/44 + 390px Chromium check) |
| iPhone | No install needed: scan the pairing QR in Safari, then **Share → Add to Home Screen** (PWA) | Not yet verified on a real iPhone |

```bash
git clone https://github.com/trongnguyenn111/airbridge.git
cd airbridge
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Then open `http://localhost:8765/desktop` on the PC, click **Create pairing QR**, and scan it with
your iPhone on the same home Wi-Fi.

## Quick 3-step guides for the new features

### 📥 Smart PC Inbox (v1.2.0)
1. **Send from iPhone:** Pick photos, videos, documents, or notes/links in AirBridge and send them to your PC.
2. **Browse organized items:** Open the **Inbox** tab on PC or iPhone — files are auto-grouped into 6 categories (Images, Videos, Documents, Audio, Archives, Other), duplicates are labeled without deleting anything, and executable/script files are flagged and blocked from direct execution.
3. **Act with one tap:** Preview images/text, open safe files or their folder on the PC, copy/open web links, or save notes as `.txt` files. Detailed subfolder/HEIC/auto-open rules stay tucked inside **Advanced Settings**.

### 🎛️ PC Remote Control (v1.2.0)
1. **Turn it on from the PC:** On `/desktop`, toggle **PC Remote Control** ON (it is **OFF by default** for safety).
2. **Open Remote on iPhone:** Tap the **Remote** tab on the bottom navigation bar and pick a mode (**Mouse**, **Keyboard**, or **Slides/Media**).
3. **Control safely:** Swipe the touchpad to move the cursor, tap to click, send typed text or special keys, advance slides, adjust volume, or lock the PC screen (with two-step confirmation so you never tap it by mistake). *Real Windows execution is coded with fixed-argument Win32 calls but not yet verified on real Windows hardware; Linux runs in simulated mode.*

### 🎟️ Guest QR Upload (v1.3.0)
1. **Open a temporary QR on PC:** On `/desktop` → **Guest QR** tab, pick a duration (default **10 minutes**) and click **Turn on Guest QR**.
2. **Guest scans — no app needed:** Your friend scans the QR with their phone camera and sends files or text on the dark `/guest` page (they can only upload; they cannot see your PC files, Inbox, clipboard, or controls).
3. **Approve or delete on PC:** By default, guest files wait in a holding area — click **Approve into Inbox** to accept or **Reject & delete** (two-step confirm) to erase them. Turn off/revoke the QR anytime with one confirmation.

<div align="center">
<table>
<tr>
<td align="center"><img src="docs/demo/mobile-remote-v130.png" width="240" alt="AirBridge v1.3.0 mobile PC Remote Control at 390px"><br><sub>Mobile Remote (390px Chromium capture)</sub></td>
<td align="center"><img src="docs/demo/guest-qr-v130.png" width="240" alt="AirBridge v1.3.0 Guest QR upload page at 390px"><br><sub>Guest QR Upload (390px Chromium capture)</sub></td>
</tr>
</table>
</div>

## What's new in v1.2.0 & v1.3.0 (unreleased)

### v1.2.0 — Smart PC Inbox & PC Remote Control (unreleased)
- 📥 **Smart PC Inbox** — auto-classifies files into 6 groups (Images, Videos, Documents, Audio, Archives, Other) by extension + MIME; optional category and/or daily (`YYYY-MM-DD`) subfolders in `Downloads/AirBridge` (flat default preserves legacy paths); streaming SHA-256 duplicate detection (labels duplicates without deleting/overwriting); executable/script warning (`.exe`, `.msi`, `.bat`, `.cmd`, `.ps1`, `.sh`, `.js`, `.vbs`, `.scr`, `.jar`, …) blocked from direct open (`403`); text/link action cards (`http`/`https` only, save note to `.txt`); accent-insensitive Vietnamese search. *Deferred debt: screenshot OCR is not included.*
- 🎛️ **PC Remote Control** — touchpad (move, tap click, right-click, vertical scroll with `touch-action: none`), remote keyboard (text ≤500 chars + allowlisted keys `Enter`, `Backspace`, `Tab`, `Esc`, `Space`, arrows, `Home`/`End`/`PageUp`/`PageDown`, `F1`–`F12`), slides prev/next, volume/media, and lock screen. **Off by default**, strict allowlist (never arbitrary shell commands), paired-device auth only, dual-bucket rate limiting, minimal audit log (never logs typed text/clipboard) viewable inside Advanced Settings. *Deferred debt: PC shutdown/restart is omitted.*
- ⚡ **Core transfer & reliability upgrades** — live upload/download speed + ETA, sequential upload queue with cancel/retry & server-side partial cleanup, in-app image/text (≤64 KB) preview via `Authorization: Bearer` headers, 100-entry local transfer history, two-way clipboard with quick paste & Vietnamese search, WebSocket auto-reconnect + device online presence + reload session recovery, desktop shortcuts (`/` or `Ctrl+K`, `Esc`), and HEIC→JPG with optional keep-original toggle.

### v1.3.0 — Guest QR, Resumable & Verified Transfers, LAN Security, Windows Convenience & UX (unreleased)
- 🎟️ **Guest QR Upload (`/guest`)** — 1–60 minute expiry (default **10 min**), 32-byte random token shown **once** (only SHA-256 hash stored on disk), instant revoke & auto-expiry (`410`), strict scope isolation (`403` on all owner APIs & WS). Safe defaults (adjustable in Advanced Settings): **50 MB/file**, **200 MB/session**, **10 files/session**, **10 uploads/min** rate limit, and **approval holding mode** (`guestAutoAccept: false`, held in `data/guest-quarantine/` until approved or deleted).
- 📤 **Resumable Uploads/Downloads + Integrity Verification** — chunked resumable uploads (`/api/uploads/init|chunk|complete`) resume from exact disk offset after Wi-Fi drops or reloads; resumable downloads use `HEAD`/`ETag`/`Range`/`If-Range`. End-to-end streaming SHA-256 verification (0-dependency incremental pure-JS SHA-256 works over plain HTTP LAN; automatic client-side cap **256 MB on mobile**, **512 MB on desktop** — server always streams SHA-256). Mismatched files return `422` (never fake success) and are safely isolated in `data/checksum-quarantine/` without auto-deletion.
- 🔐 **Optional Local LAN HTTPS (off by default)** — zero-dependency pure-Node ECDSA P-256 Local Root CA + 365-day SAN server cert generator (`apps/server/src/tls.ts`), companion HTTPS port `8766` when enabled, downloadable `airbridge-local-ca.crt` + step-by-step iPhone trust guide inside **Advanced Settings**, and full design notes in [docs/lan-https-design.md](docs/lan-https-design.md). Plain HTTP stays the default (home Wi-Fi only); real iPhone CA install is **not yet measured**.
- 🪟 **Windows Convenience** — drag-and-drop **PC → iPhone send** on `/desktop` & Electron compact drop window (`?mode=drop`, device picker when multiple paired, one-tap download alert on iPhone); optional HKCU Explorer right-click **"Gửi sang iPhone"** (no admin needed, `win32`-guarded, Linux no-op, cleaned by NSIS `customUnInstall`). *Not yet verified on real Windows.*
- ✨ **Everyday-Vietnamese UX Refresh** — simplified 3-step onboarding, one clearest primary button per screen, thumb-friendly bottom navigation bar on mobile, plain Vietnamese labels on main screens (technical details & advanced rules collapsed under **Advanced Settings**), prominent QR countdowns, two-step confirmation for destructive/dangerous actions, verified at **390×844** and **1280×900** in headless Chromium (`0px` overflow, all buttons `≥44px`).

### Planned for v2.0 (design / debt only — NOT implemented)
- 🌍 **Cross-network Internet access (4G/5G ↔ home PC):** tracked honestly as a design document in [docs/remote-access-design.md](docs/remote-access-design.md) (WebRTC/STUN/TURN/CGNAT analysis, or use a personal WireGuard/Tailscale VPN today). No fake UI or unverified relay.
- 📡 **True AWDL AirDrop:** reserved for future v2.0 research; AirBridge 1.2–1.3 operates over standard home LAN Wi-Fi.

## Comparison (verifiable facts only)

| Aspect | AirBridge (v1.3.0 unreleased) | LocalSend | PairDrop | KDE Connect |
|---|---|---|---|---|
| Requires iPhone app | No (Safari PWA + optional Shortcuts) | Yes (iOS app) | No (web browser) | Yes (iOS app) |
| Network scope | Same LAN (cross-network planned for v2.0: [docs/remote-access-design.md](docs/remote-access-design.md), or via user VPN) | Same LAN | Same LAN + cross-network via signaling/TURN rooms | Same LAN |
| Guest QR upload (no pairing) | Yes (default 10m expiry, isolated scope, approval holding queue) | No dedicated guest link (LAN discovery) | Yes (browser room/pairing link) | No (requires pairing) |
| Smart PC Inbox / processing | Yes (6 categories, optional folders, HEIC→JPG, duplicate & integrity check, executable warning, text/link cards) | Receive folder / quick save | Browser download | Receive folder, clipboard, links |
| PC Remote Control | Yes, off by default (touchpad, keyboard, slides, media, lock; Windows code unverified on real HW) | No | No | Yes (native plugins) |
| License | MIT (bundles LGPL-3.0 `libheif-js` via `heic-convert`, see [NOTICE.md](NOTICE.md)) | MIT | GPL-3.0 | GPL-2.0 / GPL-3.0 |

## Windows Firewall & `.exe`

- **Windows Firewall:** allow inbound TCP `8765` on the *Private* profile only — run [`scripts/allow-firewall.ps1`](scripts/allow-firewall.ps1) as Administrator, or accept the Windows prompt on first run.
- **Windows `.exe`:** tagged releases (`v*`) build NSIS + Portable `.exe` via `.github/workflows/release.yml` on `windows-latest`. Current published `.exe` is **v1.0.1**; v1.2.0/v1.3.0 have not been tagged or released yet.

> ⚠️ **Honest limits:** Real Windows execution (`.exe`, remote input, file/folder open, Explorer context menu, PowerShell clipboard), real iPhone Safari/PWA flows (touch, Shortcuts, local HTTPS CA trust), and GitHub Actions CI/Release are **not yet verified on real hardware**. See [CHANGELOG.md](CHANGELOG.md), [PROGRESS.md](PROGRESS.md), [VERDICT.md](VERDICT.md), and [docs/DEMO.md](docs/DEMO.md).

## Security model

- Pairing PIN creation, device revoke, and settings changes are **localhost-only** (CSRF/DNS-rebinding requests get `403`). Paired devices can unpair themselves.
- Device tokens and guest tokens are 32 random bytes; only SHA-256 hashes are stored on disk (atomic writes, `0600` on POSIX). Revoking disconnects WebSockets immediately.
- Guest QR tokens are isolated (`403` on all owner APIs & WS) and default to approval mode with per-file/session/rate limits.
- Remote control is **off by default** and accepts only strict allowlisted actions — never arbitrary shell commands. OS actions use `execFile` with fixed argument lists.
- ⚠️ Default LAN traffic is plain HTTP (unencrypted). Use only on trusted home Wi-Fi and never port-forward `8765` to the Internet. Opt-in Local CA HTTPS (`8766`, off by default) is in **Advanced Settings** — see [docs/lan-https-design.md](docs/lan-https-design.md) & [SECURITY.md](SECURITY.md).

## Architecture & Development

pnpm monorepo, strict TypeScript throughout:

| Package | Role |
|---|---|
| `apps/server` | Fastify + WebSocket + multipart + static PWA (`8765`, optional HTTPS `8766`); `PlatformAdapter` |
| `apps/web` | React + Vite + Tailwind PWA: mobile `/`, desktop `/desktop`, guest `/guest` |
| `apps/desktop` | Electron Tray app + drop window + Windows Explorer menu (`win32`-guarded) |
| `packages/shared` | Shared types, settings schema, incremental SHA-256 |

```bash
pnpm typecheck   # tsc strict, all packages
pnpm lint        # eslint
pnpm test        # builds shared+server+web, Vitest + Supertest, then real-HTTP smoke test
pnpm build       # shared + server + web + desktop
```

Docs: [ARCHITECTURE.md](ARCHITECTURE.md) · [CHANGELOG.md](CHANGELOG.md) · [PROGRESS.md](PROGRESS.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [NOTICE.md](NOTICE.md) · [LICENSE](LICENSE)

## FAQ

- **Do I need a jailbreak or cloud account?** No. Stock iPhone, home Wi-Fi only, no cloud relay.
- **iPhone can't connect to PC?** Make sure both are on the same home Wi-Fi, turn off VPN, and allow Windows Firewall TCP `8765` on the *Private* profile.
- **HEIC photos won't open on Windows?** AirBridge automatically saves a JPG copy alongside the original (configurable in Settings).
- **Is it 100% tested on real hardware?** Not yet: automated checks pass on Linux (including 390px headless Chromium), while real Windows/iPhone/`.exe` testing is still pending — see [docs/DEMO.md](docs/DEMO.md).
