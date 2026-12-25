<div align="center">

<img src="docs/logo.png" width="320" alt="AirBridge icon">

# AirBridge

**The local-first, open-source bridge between your iPhone and your Windows PC.**

**English** | [Tiếng Việt](README.vi.md) | [中文](README.zh-CN.md)

[Website](https://trongnguyenn111.github.io/airbridge/) · [Download (.exe v1.4.0)](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) · [Remote Sender](https://trongnguyenn111.github.io/airbridge/remote.html) · [Shortcuts guide](shortcuts/README.md) · [Architecture](ARCHITECTURE.md) · [Remote Design](docs/remote-access-design.md) · [Demo script](docs/DEMO.md) · [TikTok script](docs/TIKTOK.md) · [Security](SECURITY.md)

[![stars](https://img.shields.io/github/stars/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/stargazers)
[![license](https://img.shields.io/github/license/trongnguyenn111/airbridge?style=flat)](LICENSE)
[![release](https://img.shields.io/github/v/release/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/releases)
[![CI](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml/badge.svg)](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml)
[![downloads](https://img.shields.io/github/downloads/trongnguyenn111/airbridge/total?style=flat)](https://github.com/trongnguyenn111/airbridge/releases)
[![platform](https://img.shields.io/badge/platform-Windows%20%2B%20iPhone%20Safari-blue?style=flat)](#)
[![tests](https://img.shields.io/badge/tests-Vitest%20389%20%2B%20smoke%2063-brightgreen?style=flat)](#)

<img src="docs/demo/desktop-inbox-v130.png" width="860" alt="AirBridge v1.3.0 desktop interface: QR pairing, paired devices with PC remote toggle, Smart PC Inbox">

<sub>Headless Chromium capture of the built AirBridge v1.3.0 desktop UI on Linux. Mobile remote: <a href="docs/demo/mobile-remote-v130.png">mobile-remote-v130.png</a> · Guest QR page: <a href="docs/demo/guest-qr-v130.png">guest-qr-v130.png</a> · Earlier v1.0.1 captures: <a href="docs/demo/desktop-demo.jpg">desktop-demo.jpg</a>, <a href="docs/demo/mobile-demo.png">mobile-demo.png</a>.</sub>

</div>

> **Version & honest status:** **v1.4.0 was released on Dec 24, 2026** on [GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) with `AirBridge.Setup.1.4.0.exe` (99,192,917 bytes) and `AirBridge-Portable-1.4.0.exe` (88,084,614 bytes). The desktop home screen has two big buttons — **📶 Same Wi-Fi** and **🌍 Other network / remote (4G)** — and cross-network sending works out of the box through the project's free default Cloudflare Workers relay (`airbridge-relay.trongnguyenn180229.workers.dev`, end-to-end encrypted, files land in quarantine for owner approval; free-tier limits apply — session cap 560 MiB, 2 h max, 60 s idle; you can still self-host your own relay in Settings). Rounds A–H after the release (same version number, local commits) add inline video/audio/PDF preview (A), multi-select ZIP download (B), parallel upload queue up to 3 files (C), PWA install card + device rename/last-seen (D), LAN speed test in diagnostics (E), opt-in clipboard auto-sync, off by default (F), and wake lock while transferring + Windows autostart (off by default) + in-app update check + expiring guest download links + one-tap Shortcuts setup (H). Automated checks pass on Linux (**Vitest 389/389**, **real-HTTP smoke 63/63**); **real iPhone 4G QR scan, real Dell/Windows install, and real-device Wake Lock/clipboard behavior are not yet measured** (not claiming 100%).

AirBridge connects a **non-jailbroken iPhone** to a **Windows PC** over your home Wi-Fi — no cloud
account, no public relay required. Pair once by scanning a QR code with your iPhone Camera (or open
`http://<pc-name>.local:8765` in v1.4.0), then send original files both ways (auto-resuming if Wi-Fi
drops, with integrity verification), organize incoming files in the Smart PC Inbox, share a temporary
Guest QR so friends can drop files without installing an app, sync text/links, auto-convert HEIC
photos to JPG, and (only when you turn it on) control your PC mouse, keyboard, slides, volume, lock
screen, or scheduled shutdown/restart. Need to send files from outside your home network? v1.4.0 adds an opt-in **Remote Send** mode over the project's free default Cloudflare Workers relay (or your own self-hosted relay) with end-to-end encryption (P-256 ECDH + AES-256-GCM); files land in quarantine for owner approval.

## Why AirBridge — what the alternatives don't combine

LocalSend, PairDrop and KDE Connect are good tools; AirBridge exists for the specific
**non-jailbroken iPhone ↔ Windows PC** job and combines things none of them combine in one
no-install flow (full table: [Comparison](#comparison-verifiable-facts-only)):

- 🌍 **Cross-network, end-to-end encrypted, works out of the box** — send from 4G/5G or another
  Wi-Fi through the project's free default Cloudflare Workers relay (or self-host your own);
  P-256 ECDH + AES-256-GCM, the relay only ever sees ciphertext, files land in quarantine for
  owner approval. LocalSend/KDE Connect are LAN-only; PairDrop cross-network goes through
  signaling/TURN rooms without an owner-approval quarantine.
- 🔁 **Resumable + verified transfers** — chunked uploads/downloads resume after a Wi-Fi drop
  and every file is SHA-256-verified, with a **“Saved on PC”** receipt only after the bytes are
  really on disk. Interrupted sends in the alternatives start over.
- 🧭 **Fastest-route advisor** — AirBridge measures and tells you whether Same Wi-Fi or the
  remote relay is the faster path for this send, instead of leaving you to guess.
- 📥 **Smart PC Inbox + drag-out** — incoming files are auto-classified (6 categories),
  HEIC→JPG, duplicates labeled, executables flagged, link/phone/OTP cards extracted; drag a
  file straight out of the Inbox into Explorer or another app.
- 🎟️ **Isolated Guest QR** — friends drop files with no app and no pairing; the guest scope
  cannot see your files/Inbox/clipboard/controls (`403` everywhere else), files wait for your
  approval, the QR expires and can be revoked instantly.
- 🎛️ **PC remote control from the iPhone browser** — touchpad, keyboard, slides, volume, lock,
  scheduled shutdown/restart; off by default, LAN-only, never exposed over the relay.
- 🧾 **Tamper-evident receipts + streaming updates** — exported receipts carry a SHA-256 fingerprint you can re-verify in-app (tamper-evident, not a digital signature); updates download as a stream with real progress, cancel, and hash-as-you-download verification.
- 📱 **Zero install on the iPhone** — stock Camera → Safari PWA. No jailbreak, no cloud account.

Honest limits stay stated below: real iPhone/Windows/4G hardware is **not yet measured** —
automated checks on Linux pass (**Vitest 389/389**, **real-HTTP smoke 63/63**).

## AirBridge VN for classrooms & community

**AirBridge VN** is the display name for this independent student project; it is not affiliated with the separate AirBridge app by Fehu Marketing. For Cosmo Hacks, the classroom workflow is: a teacher opens a temporary **AirBridge VN** Guest QR on a Windows PC, students scan it with a phone camera, add their student/group name, and send assignment files, class photos/videos, or group documents without installing an app. Guests are upload-only and cannot see other students' files; the organizer approves pending files and can export a classroom receipt CSV. Technical identifiers such as the repository slug `airbridge`, package names, storage keys, relay hostnames, and historical release assets remain unchanged for compatibility.

## Install (Simple Everyday Guide)

### 1. On Windows PC (recommended — v1.4.0 released Dec 24, 2026)
- **Installer (easiest):** Download [`AirBridge.Setup.1.4.0.exe`](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) (99,192,917 bytes) and run it like any normal Windows app.
- **Portable (no install):** Download [`AirBridge-Portable-1.4.0.exe`](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) (88,084,614 bytes) and double-click to run immediately.
- Open AirBridge — the desktop page (`http://localhost:8765/desktop`) opens and shows the **QR code** right away.

### 2. On iPhone (NO app install needed)
- Make sure your iPhone is on the **same home Wi-Fi** as your PC.
- Open the stock **Camera** app on iPhone and scan the QR code on your PC screen → tap the link to open **Safari**.
- Optional: tap **Share → Add to Home Screen** to pin AirBridge like an app.

### 3. Sending from another network (4G/5G or outside home — v1.4.0)
- On the PC (`/desktop`), click **🌍 Other network / remote (4G)** right below the header on the main screen (the two big buttons are **📶 Same Wi-Fi** and **🌍 Other network / remote (4G)**).
- It works out of the box through the project's **free default Cloudflare Workers relay** (`airbridge-relay.trongnguyenn180229.workers.dev`, no register token needed; free-tier limits: session cap 560 MiB, 2 h max, 60 s idle). You can still self-host your own relay (`node scripts/relay.mjs` or the Rust binary in [`crates/airbridge-relay/`](crates/airbridge-relay/README.md)) and point Settings at it — see [docs/remote-access-design.md](docs/remote-access-design.md).
- Click **Create Remote QR (10 min)** and scan it with your iPhone Camera to send E2EE files straight into the PC quarantine queue awaiting your approval.

### Run v1.4.0 from source

| Platform | How to run | Status |
|---|---|---|
| Windows x64 (released v1.4.0, Dec 24, 2026) | [`AirBridge.Setup.1.4.0.exe`](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) (99,192,917 bytes) or [`AirBridge-Portable-1.4.0.exe`](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) (88,084,614 bytes) | Built by CI on `windows-latest`; not yet verified on a real Dell/Windows machine |
| Any PC (v1.4.0 source) | Node.js ≥ 20 + pnpm 10, then the commands below | Verified on Linux (typecheck + lint + Vitest 389/389 + smoke 63/63 + Rust `cargo test` 26/26) |
| iPhone | No app install: scan QR with Camera to open Safari (same home Wi-Fi), or scan Remote QR with a self-hosted WSS relay | Not yet verified on a real iPhone / real 4G |
| Android (Chrome) | Same web UI as iPhone (standard File/XHR/fetch APIs, no app install): scan QR with the phone camera to open Chrome on the same Wi-Fi; default device name auto-detects as “Android” | **Not yet measured on a real Android device** — code paths are shared with iOS Safari and covered by automated tests only; iOS-only extras (Shortcuts/Back Tap, HEIC conversion) do not apply |

```bash
git clone https://github.com/trongnguyenn111/airbridge.git
cd airbridge
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

## Quick 3-step guides

### 📥 Smart PC Inbox (v1.2.0)
1. **Send from iPhone:** Pick photos, videos, documents, or notes/links in AirBridge and send them to your PC.
2. **Browse organized items:** Open the **Inbox** tab on PC or iPhone — files are auto-grouped into 6 categories (Images, Videos, Documents, Audio, Archives, Other), duplicates are labeled without deleting anything, and executable/script files are flagged and blocked from direct execution.
3. **Act with one tap:** Preview images/text, open safe files or their folder on the PC, copy/open web links, or save notes as `.txt` files. Detailed subfolder/HEIC/auto-open rules stay tucked inside **Advanced Settings**.
4. **“Sent” ≠ “Saved on PC” (Round 3):** reaching 100% only means the bytes left your phone — the UI shows **“Waiting for PC confirmation…”** until the server replies with a receipt (`receipt.saved: true`) after the file is actually written, and only then **“Saved on PC”** with its path. Transfer history (metadata only, never file contents) shows the same distinction and offers one-tap **Resend** while the file is still in the current page session.
5. **Send a whole folder, structure intact (Round 4):** tap **📂 Choose folder** or drag-and-drop a folder onto the send area — each file uses the same resumable path as single files (per-file progress + **Saved on PC** receipt) and lands in the matching subfolder on the PC, never scattered by category/date. Clear limits: at most **500 files**, **8 GB** total, **8 levels** deep per send (server-enforced per batch); empty folders are not recreated, and Windows-reserved names (e.g. `CON`) are skipped with a stated reason. Guest QR cannot send folders and keeps its existing session limits.
6. **Paste an image straight into the PC Inbox (Round 5):** copy a screenshot or image, then paste (Ctrl+V / long-press → Paste) anywhere on the paired page — it is sent as an image file through the same resumable path (progress + **Saved on PC** receipt, Inbox source “clipboard”). Clear limits: **PNG/JPEG/GIF/WebP/BMP only** (no SVG/HEIC), at most **25 MB per image** and **10 images per paste**, enforced by the server including magic-bytes checks; text pasting into inputs is untouched. Guest QR can paste too, through the existing guest upload with its existing session limits (approval, file count, size).
7. **Smart cards inside notes (Round 6):** text sent to the Inbox automatically shows tappable cards for **`http`/`https` links** (host shown, tap **Open link**/**Copy**), **valid Vietnamese/international phone numbers** (tap **Call**/**Copy**) and **OTP codes** when a verification-code context is present (tap **Copy code**, with a do-not-share warning). AirBridge **never opens or calls anything by itself**; `javascript:`/`data:` and other schemes never become openable cards.
8. **Optional photo compression before sending (Round 7):** in the **Send** tab, **Keep original** is the default (pick a file and it sends immediately, unchanged). Choose **Light** (long edge ≤2560px, quality 90), **Balanced** (≤1920px, quality 82) or **Strong** (≤1280px, quality 72) and picked JPG/HEIC photos wait in a review list showing the **estimated size after compression** per photo and in total before you tap **Send**. Compression happens on the phone (canvas resize + JPEG re-encode); the compressed copy is only sent when it is actually at least 2% smaller — otherwise the original is sent. Videos, PNG and other files always send as-is. Note: a compressed copy is JPEG and loses EXIF/location metadata; the original on your phone is untouched. HEIC can only be compressed when the browser itself can decode it; otherwise the original HEIC is sent and the PC still creates its JPG copy as before.
9. **Search, filter & bulk-delete in the Inbox (Round 8):** search by name/content **without Vietnamese diacritics** and with multiple words in any order (`dep anh` finds “Ảnh đẹp.jpg”), filter by category chips, **received-date range** (From/To) and **file extension**, then tap **☑️ Select to delete** to tick files (or select all currently shown), review the count/total size, and confirm **permanent deletion** in a second step. Only real files in the Inbox can be selected — notes/links and quarantined checksum-mismatch files are never bulk-deleted; the server re-checks every id and blocks path traversal/symlinks so nothing outside the receive folder can be deleted.

### 🎛️ PC Remote Control & Remote Power (v1.2.0 – v1.4.0)
1. **Turn it on from the PC:** On `/desktop`, toggle **PC Remote Control** ON (it is **OFF by default** for safety).
2. **Open Remote on iPhone:** Tap the **Remote** tab on the bottom navigation bar and pick a mode (**Mouse**, **Keyboard**, or **Slides/Media**).
3. **Control safely:** Swipe the touchpad to move the cursor, tap to click, send typed text or special keys, advance slides, adjust volume, lock the PC screen, or trigger a scheduled **Shutdown / Restart** (with two-step confirmation showing consequences, a **Cancel shutdown** button, and a strict 1/60s rate limit). *Real Windows execution (Win32 input & `shutdown.exe`) is coded with fixed-argument `execFile` calls but not yet verified on real Windows hardware; Linux runs mouse/keyboard in simulated mode.*

### 🎟️ Guest QR Upload (v1.4.0)
1. **Open a temporary QR on PC:** On `/desktop` → **Guest QR** tab, pick a duration (default **10 minutes**) and click **Turn on Guest QR**.
2. **Guest scans — no app needed:** Your friend scans the QR with their phone camera and sends files or text on the `/guest` page (they can only upload; they cannot see your PC files, Inbox, clipboard, or controls).
3. **Approve or delete on PC:** By default, guest files wait in a holding area — click **Approve into Inbox** to accept or **Reject & delete** (two-step confirm) to erase them. Turn off/revoke the QR anytime with one confirmation.

### 🌍 Remote Send over E2EE Relay (v1.4.0)
1. **Nothing to set up (default relay):** cross-network sending works out of the box through the project's free default Cloudflare Workers relay (E2EE; free-tier limits: session cap 560 MiB, 2 h max, 60 s idle). Optional: self-host your own relay on any VPS with TLS (`wss://`) — run `RELAY_REGISTER_TOKEN=<secret> node scripts/relay.mjs` (Node ≥ 20) or the optional zero-crate pure-std Rust binary [`crates/airbridge-relay/`](crates/airbridge-relay/README.md) (~561 KiB Linux binary, ~4.6–8.1 MiB peak RSS) behind Caddy/Nginx/Cloudflare.
2. **Create QR on PC:** On `/desktop`, click **🌍 Other network / remote (4G)** right below the header, then **Create Remote QR (10 min)** (with a self-hosted relay, save your `wss://` URL + token once in Settings first).
3. **Scan on iPhone & approve on PC:** Camera opens the independent trusted GitHub Pages sender (`docs/remote.html`), wipes the `#fragment` secret from the address bar, performs P-256 ECDH + AES-256-GCM encryption, and streams 256 KiB chunks through your relay. The relay never sees plaintext and never serves JS. Approve or delete the verified file from quarantine on your PC.

<div align="center">
<table>
<tr>
<td align="center"><img src="docs/demo/mobile-remote-v130.png" width="240" alt="AirBridge v1.3.0 mobile PC Remote Control at 390px"><br><sub>Mobile Remote (390px Chromium capture)</sub></td>
<td align="center"><img src="docs/demo/guest-qr-v130.png" width="240" alt="AirBridge v1.3.0 Guest QR upload page at 390px"><br><sub>Guest QR Upload (390px Chromium capture)</sub></td>
</tr>
</table>
</div>

## v1.5.0 local (not released yet)

- Multi-device send, SHA receipts, verified in-app update download, Safe Offload, Event Wall, adaptive chunks and precompressed assets.
- Smart Inbox intelligence: Shoot Sessions, Burst Rescue/Compare, Privacy Preflight, Deadline Radar, Study Pack by Vietnamese subject, Exam Week, Import Guard, Duplicate Rescue, Storage Forecast, Caption Bank, Link Vault, Note Checklist, Photo Diet, Guest Recap, Transfer Diary, Smart Rename Plan, Survival Kit, Consent Checklist, Device Story, Focus Mode, Print Pack, Weekly Goal, Memory Lane, File Type Diet, Backup Buddy, Inbox Summary, pinned items, saved views, presets, sorting, compact cards and smart-card toggle.
- Local-only exports redact sensitive text where stated; no auto-posting, no auto-delete, no AI content recognition claims. Real iPhone 4G / Windows / Wake Lock / clipboard behavior remains unmeasured.

## What's new in v1.2.0 – v1.4.0

### v1.4.0 — mDNS `.local`, Remote Power & E2EE Self-Hosted Remote Relay (released Dec 24, 2026)
- 🆕 **Rounds A–H (post-release, still v1.4.0, 0 new dependencies)** — **A** inline video/audio/PDF preview via the authenticated Range endpoint (`preload=metadata`, large-file warning, SVG/HTML stay download-only); **B** multi-select **Download ZIP** (streaming STORE ZIP + CRC32, paired/localhost only, guest `403`, max 300 ids, traversal/symlink checks); **C** parallel upload queue (up to **3 files at once** on phone + desktop, pause/cancel per file, honest aggregate speed/ETA); **D** PWA install card (iOS Add-to-Home-Screen steps, Android native prompt, dismiss remembered, hidden when standalone) + manifest shortcuts + rename paired device + persisted last-seen; **E** LAN speed test in diagnostics (8 MiB each way, nothing written to disk, cancelable, rate-limited); **F** clipboard auto-sync (**opt-in, off by default** on both devices, hash loop-prevention, 20,000-char cap, no Inbox spam, iOS hidden-tab limit stated in UI); **H** Wake Lock while transferring, Windows autostart toggle (**off by default**, Settings + tray), in-app update check (GitHub Releases, opens the release page only, never auto-installs), **expiring guest download links** (owner-created per file, hashed token, default 15 min, download limit, revocable, QR; guest-upload and download-link tokens cannot be swapped), and one-tap Shortcuts setup card (copy address/URLs/pairing code, token never rendered).
- 🌍 **Cross-Network E2EE File Send via Self-Hosted Relay (0 new dependencies — reviewed by Opus 5.5 Arena Router)** — standalone zero-dep RFC 6455 relay ([`scripts/relay.mjs`](scripts/relay.mjs)) that **never serves HTML/JS**, requires `RELAY_REGISTER_TOKEN` (no public registration), and enforces global (`maxConnections=256`, matching `crates/airbridge-relay`) + per-IP (`maxConnectionsPerIp=32`) socket caps; PC outbound client (`apps/server/src/remote-relay.ts`, `remote-crypto.ts`, `ws-minimal.ts`) off by default with serialized session lifecycle mutex, partial-write loop + hash-on-written-bytes, and periodic phone+PC `PING`/`PONG` keepalive (keeps locked QR sessions alive while picking files >60s, while preserving idle protection when abandoned); clean production GitHub Pages sender ([`docs/remote.html`](docs/remote.html), [`docs/remote.js`](docs/remote.js), zero test hooks) using vanilla WebCrypto (`P-256 ECDH` + 256-bit QR secret + `HKDF-SHA256` + `HMAC-SHA256` transcript proofs + `AES-256-GCM` 64-bit monotonic counters, `0x00000000||counter` nonce, session/direction/counter AAD); QR marked used only after valid `PHONE_FIN`; 256 KiB chunks (max 8 in-flight, backpressure) + `manifestHash` verification; max 512 MiB prototype, 60s idle, 2h max session; files written under UUID paths in quarantine awaiting PC owner approval (no remote control over relay). Full architecture & remaining hardware criteria in [docs/remote-access-design.md](docs/remote-access-design.md).
- 📂 **Send folders from the web, structure intact (Round 4, 0 new dependencies)** — **Choose folder** button (`webkitdirectory`) + folder drag-and-drop (`webkitGetAsEntry`) on the paired page; the client declares a batch (`POST /api/folder-uploads`) so the server enforces **500 files / 8 GB total / 8 levels deep**, while each file still uses resumable upload + SHA-256 + a **Saved on PC** receipt with its relative path; every path segment is validated (traversal, Windows drives, and reserved names blocked) and destination folders are created with per-level symlink checks so nothing writes outside `Downloads/AirBridge`; existing files get a `(1)` suffix instead of being overwritten; files are not auto-opened in bulk on the PC. Empty folders cannot be recreated (browser API limit) and source symlinks are indistinguishable from regular files in the browser; Guest QR gets `403` on this API and keeps its existing limits. Folder picking/drag-and-drop not yet measured on real iPhone/Android/Dell hardware.
- 🖼️ **Paste images from the clipboard into the PC Inbox (Round 5, 0 new dependencies)** — paste (Ctrl+V / long-press → Paste) anywhere on the paired page or the Guest QR page; the image is queued like a normal file (resumable upload + SHA-256 + **Saved on PC** receipt, Inbox source `clipboard`, auto-named `anh-dan-<timestamp>` when the clipboard name is generic). Server-enforced limits for paired devices: **PNG/JPEG/GIF/WebP/BMP only** (SVG/HEIC/TIFF rejected), **25 MB per image**, **10 images per paste**, extension must match MIME and magic bytes are verified at completion so a disguised file never enters the Inbox; pasting text into inputs is unchanged. Guest QR pastes through the existing guest upload, so approval/file-count/size session limits apply unchanged. Clipboard paste not yet measured on real iPhone/Android/Dell hardware.
- 🔗 **Link/phone/OTP cards in the Smart Inbox (Round 6, 0 new dependencies)** — text notes are extracted into tappable cards: links only accept explicitly written, validated `http`/`https` (host shown before opening, new tab with `rel="noopener noreferrer"`, blocking `javascript:`/`data:`/`vbscript:`/`file:`/`blob:` including `https://` nested in a payload, protocol-relative `//host`, bare `www.` and links embedding `user:pass@`); phone numbers only accept valid formats (Vietnamese mobile `03/05/07/08/09`, landline `02x`, `1800/1900` hotlines, `+84`/`0084`, international E.164 `+...` 7–15 digits, `+1` NANP area-code checks) with **Call** (`tel:+84...`) + **Copy** buttons; 4–8 character OTP codes are only extracted with clear context (OTP/verification code...) so years/prices/order numbers are not mistaken for codes, with only a **Copy code** button plus a do-not-share warning. At most 12 cards per item, scanning the first 20,000 characters, and **nothing is ever opened/called/copied automatically** — every action is a user tap. Tapping call/open-link not yet measured on real iPhone/Android/Dell hardware.
- 🗜️ **Optional JPG/HEIC compression on the phone with a size estimate before sending (Round 7, 0 new dependencies)** — **Keep original** stays the default and sends immediately; Light/Balanced/Strong (long edge ≤2560/1920/1280px, JPEG quality 90/82/72) stage picked photos in a review list with per-photo and total **estimated** sizes (recomputed live when switching level, removable items, cancel anytime). Encoding is canvas resize (stepwise halving, EXIF orientation applied) + JPEG on the device; the result is used only when at least 2% smaller than the original, decode/encode failures fall back to the original, and camera shots follow the same review flow. PNG/GIF/WebP/video/other files are never converted. Compressed copies lose EXIF/location; originals on the phone are untouched. HEIC compression depends on browser HEIC decoding (newer iOS Safari) — not yet measured on a real iPhone.
- 🔍 **Inbox search/filter + confirmed bulk delete (Round 8, 0 new dependencies)** — accent-insensitive multi-word search over name/content (any word order, `đ→d`), category chips plus **date-range** (from/to, inclusive, local date) and **extension** filters, mirrored server-side at `GET /api/inbox?q=&filter=&from=&to=&ext=` (invalid date/extension → `400`). **Select to delete** mode ticks only real Inbox files (notes/links and quarantined files cannot be selected), shows count + total size, and requires a second explicit confirmation listing the files; `POST /api/inbox/bulk-delete` additionally requires `confirm: true`, accepts only Inbox item ids (never client-supplied paths, max 300), skips unknown/non-file/quarantined items, keeps a file still referenced by another Inbox entry, and deletes on disk only through per-segment traversal + symlink + realpath checks strictly inside the receive folder. Other paired/desktop pages update live via the `inbox-deleted` WebSocket event. Select/delete UI not yet measured on real iPhone/Android/Dell hardware.
- 💾 **Safe settings export/import (Round 9, 0 new dependencies)** — paired-device list with per-device revoke already existed, so this round adds a **Settings backup** card (PC **Settings** tab): export settings to a JSON file and import it on another PC with a two-step confirmation summary. The file contains **only allowlisted settings fields — never pairing tokens/token hashes, guest sessions, the relay registration secret, CA keys, clipboard or Inbox content**; both endpoints are **localhost-only**. Import rejects any unknown key (a file with a smuggled `tokenHash` gets `400` and changes nothing), validates types/ranges/URLs, restores missing fields to defaults, **force-disables sensitive switches** (PC remote control, auto-open links/files, guest auto-accept, remote relay) even if the file enables them, and keeps the current receive folder (reported as skipped) when the file's folder cannot be created on this PC. File picking/confirmation UI not yet measured on real Dell/iPhone hardware.
- 🩺 **In-app connection diagnostics (Round 10, 0 new dependencies)** — a **Connection diagnostics** card (PC **Settings** tab, and the phone's **Advanced settings**) checks six items on the PC itself: server, LAN IP (private/link-local/public, multi-adapter note), `.local` mDNS, LAN HTTPS (certificate presence/expiry/restart needed), remote relay, and paired devices. Every item reports an honest state — **pass / warning / error / off / not verified**: a feature that is off is not an error, mDNS “pass” only proves the PC is advertising (not that the phone can resolve it), and a fully configured relay is **not verified** because diagnostics never connects out to the relay/Internet on its own. **Copy report** produces a shareable text report with IPs masked to their subnet (`192.168.x.x`), the PC `.local` name masked, and any token/secret/fragment stripped; `GET /api/diagnostics` is localhost/paired-device only (guest QR tokens get `403`) and never returns tokens, relay room/host, or device names. Run/copy UI not yet measured on real Dell/iPhone hardware.
- ⌨️ **Desktop shortcut + drop anywhere + receive notifications (Round 11, 0 new dependencies)** — a drop zone, tray drop, send-complete notification and in-page shortcuts (`/`, `Ctrl+K`, `Esc`) already existed, so this round adds what was missing: a **global `Ctrl+Alt+A` shortcut** in the Electron app that opens/hides the compact drop window from anywhere (if another app owns the key, the tray menu says so instead of silently failing, and it never re-grabs the key on every poll), **drag-and-drop anywhere in the desktop web/Electron window** with a full-window overlay that sends to the paired device (dropping outside the zone no longer navigates the browser away to the file; dragging text into inputs is untouched), **`Ctrl+O`** to pick files to send, and a **desktop notification when a receive finishes** — Electron listens on the localhost WebSocket so it notifies even when only running in the tray, bursts of files coalesce into one notification, and clicking it opens the Inbox; the browser page notifies only when the tab is hidden/unfocused and notification permission was granted, to avoid double alerts. Both the notifications and the global shortcut default **ON** and can be turned off in **Settings** or the tray menu. Shortcut/notification/drop behavior not yet measured on real Dell/Windows hardware.
- 🌓 **Light/dark theme — system default + manual choice saved locally (Round 12, 0 new dependencies)** — the UI was dark-only before; it now follows the system `prefers-color-scheme` by default and offers a **System / Light / Dark** switch in the header of the desktop, phone and guest pages. A manual choice is stored only in that browser's `localStorage` (`airbridge.theme`, never sent to the server), applies before first paint so there is no color flash, syncs across tabs, and follows live system changes while set to System; the standalone remote-send page follows the system scheme too. Text/background pairs are locked by WCAG contrast tests (≥ 4.5:1 in both themes, including white text on the primary gradient), and every button/select/summary touch target is at least **44px**. Real iPhone/Dell appearance not yet measured.
- 🌐 **Main-UI i18n — Tiếng Việt / English / 中文 + language choice saved locally (Round 13, 0 new dependencies)** — the UI was hard-coded Vietnamese before (only the README was trilingual); the main UI (headers, tabs, pairing, primary actions, connection status, guest QR page, theme/language switches) now follows the browser language by default (`navigator.languages`: `vi*` → Tiếng Việt, `zh*` → 中文 simplified, otherwise English) with a **System / Tiếng Việt / English / 中文** switch in the header of the desktop (including the compact drop window), phone and guest pages. A manual choice is stored only in that browser's `localStorage` (`airbridge.language`, never sent to the server), sets `<html lang>` + meta description before first paint, syncs across tabs and follows `languagechange` while set to System; all three dictionaries are locked to the same key set and `{placeholder}` set by tests. Deep strings inside advanced sections (detailed server error messages…) remain Vietnamese for now and will be translated gradually — not claiming 100% translation. Real iPhone/Dell appearance not yet measured.
- ⚡ **Bundle/startup performance (Round 14, 0 new dependencies, measured before/after on Linux)** — the web app was one 545,319-byte JS chunk (164,104 gzip) containing Mobile+Desktop+Guest, so phones downloaded desktop code + the QR library. Routes are now split with `React.lazy` (+ a separate `react-vendor` chunk whose hash survives app updates): initial JS per route is **Mobile 414,041 B / 131,590 gzip (−24.1% / −19.8%)**, **Desktop 451,400 / 141,037 (−17.2% / −14.0%)**, **Guest 295,166 / 97,170 (−45.9% / −40.8%)**; total JS across all chunks is 545,984 B (+0.12% splitting overhead, stated honestly). Hashed `assets/*` are served `Cache-Control: public, max-age=31538900, immutable` while `index.html`/`sw.js`/manifest stay `no-cache`. The server no longer loads `heic-convert`/libheif-js at startup (dynamic import on first HEIC file): importing the server app dropped from median 0.387s to 0.276s, and the Vitest run from 40.18s (242 tests) to 30.70s (249 tests, collect 35.09s → 23.53s). Repeated `tsc` typechecks use incremental cache (web ~8.0s → ~2.5s, server ~7.8s → ~2.5s; emit builds stay non-incremental). Real iPhone/Dell load times not yet measured.
- 🔐 **Full security audit (Round 15, 0 new dependencies)** — found and fixed a **critical encoded-path bypass**: the security hook matched the raw pathname while Fastify decodes percent-encoding before routing, so `/%61pi/settings/export` reached the real route while skipping Origin/Host (DNS-rebinding)/guest-token isolation checks (cross-site requests could read the settings export and drive localhost-only actions). Pathnames are now normalized exactly like the router. Also: paired devices could manage guest sessions (create auto-accept sessions beyond owner limits, revoke the owner's sessions, approve quarantined guest/relay files, receive guest content over WS) — guest management is now **localhost-only** with desktop-only WS events, matching the "owner approves" model. Plus relay text-frame flood cap + orphan quarantine cleanup on failed pending-save, guest rate-limiter bucket cleanup, and the settings-import confirmation now shows receive-folder/relay/sender-page redirections from the backup file before you confirm.
- 📡 **Real mDNS / DNS-SD `.local` Responder (0 dependencies, `apps/server/src/mdns.ts`)** — pure Node.js UDP multicast (`224.0.0.251:5353`) DNS wire-format parser/builder & responder advertising `<pc-name>.local` and `_airbridge._tcp.local`, with malformed-packet defenses, RFC 6762 probe & `-2` conflict rename, response rate limiting, known-answer suppression, LAN/private-only legacy unicast, goodbye (`TTL=0`), and truthful status downgrade + LAN IP fallback on bind or multicast send (`EPERM`) errors. Enabled by default for home Wi-Fi with a toggle & privacy note in **Advanced Settings**.
- ⏻ **Remote PC Shutdown / Restart + Cancel (`platform.ts`, `remote.ts`, `RemoteControlSection.tsx`)** — requires `remoteEnabled: true` + paired auth (unpaired `401`, guest `403`), **two-step UI confirmation**, fixed allowlisted `execFile` args per OS (Windows `shutdown.exe /s /t 30`, `/r /t 30`, `/a`; Linux scheduled-only `shutdown -h +1`, `-r +1`, `-c` with no instant `systemctl` fallback; macOS `osascript`), strict global **1/60s rate limit** (separate bucket for cancel; failed permission-denied/unsupported attempts do not consume the 60s slot), sanitized audit log.

### v1.3.0 — Released Dec 23, 2026 (Guest QR, Resumable & Verified Transfers, LAN HTTPS, Windows Convenience & UX)
- 🎟️ **Guest QR Upload (`/guest`)** — 1–60 minute expiry (default **10 min**), 32-byte random token shown **once** (only SHA-256 hash stored on disk), instant revoke & auto-expiry (`410`), strict scope isolation (`403` on all owner APIs & WS), safe default limits (**50 MB/file**, **200 MB/session**, **10 files/session**, **10 uploads/min**), and **approval holding queue** (`data/guest-quarantine/`).
- 📤 **Resumable Uploads/Downloads + Integrity Verification** — chunked resumable uploads (`/api/uploads/init|chunk|complete`), resumable downloads (`HEAD`/`ETag`/`Range`/`If-Range`), end-to-end streaming SHA-256 verification (0-dep pure-JS works over plain HTTP LAN; mismatched files return `422` and are quarantined without auto-deletion).
- 🔐 **Optional Local LAN HTTPS (off by default)** — zero-dep pure-Node ECDSA P-256 Local Root CA + 389-day SAN server cert (`apps/server/src/tls.ts`), companion HTTPS port `8766`, downloadable `airbridge-local-ca.crt` + guide in [docs/lan-https-design.md](docs/lan-https-design.md).
- 🪟 **Windows Convenience & UX Refresh** — drag-and-drop **PC → iPhone send**, Electron compact drop window (`?mode=drop`), optional HKCU Explorer right-click menu, simplified everyday Vietnamese UI verified at **390×844** and **1280×900** in headless Chromium.

### v1.2.0 — Smart PC Inbox & PC Remote Control (included in v1.3.0)
- 📥 **Smart PC Inbox** — 6-category auto-classification, optional category/daily subfolders, streaming SHA-256 duplicate labeling, executable/script warning + direct-open block (`403`), text/link cards (`http`/`https` only), accent-insensitive search.
- 🎛️ **PC Remote Control** — touchpad, remote keyboard (≤500 chars + allowlisted keys), slides, volume/media, lock screen; **off by default**, strict allowlist, dual-bucket rate limiting, minimal audit log.
- ⚡ **Core transfer & reliability upgrades** — live speed + ETA, sequential upload queue with server-side partial cleanup, in-app image/text preview, 100-entry local history, two-way clipboard with search, WS auto-reconnect + presence + reload recovery, HEIC→JPG.

### Deferred / Long-term Research
- 🔄 **Resumable transfer across dropped 4G relay sessions** and real-world 4G/CGNAT validation (see [docs/remote-access-design.md](docs/remote-access-design.md)).
- 📡 **True AWDL AirDrop:** reserved for future v2.0 research; no fake UI.

## Comparison (verifiable facts only)

| Aspect | AirBridge v1.4.0 | LocalSend | PairDrop | KDE Connect |
|---|---|---|---|---|
| Requires iPhone app | No (Safari PWA + optional Shortcuts) | Yes (iOS app) | No (web browser) | Yes (iOS app) |
| Network scope | Home LAN + `.local` mDNS + opt-in **E2EE relay** (free default Cloudflare Workers relay or self-hosted; see [docs/remote-access-design.md](docs/remote-access-design.md)) | Same LAN | Same LAN + cross-network via signaling/TURN rooms | Same LAN |
| Guest QR upload (no pairing) | Yes (default 10m expiry, isolated scope, approval holding queue) | No dedicated guest link (LAN discovery) | Yes (browser room/pairing link) | No (requires pairing) |
| Smart PC Inbox / processing | Yes (6 categories, optional folders, HEIC→JPG, duplicate & integrity check, executable warning, text/link cards) | Receive folder / quick save | Browser download | Receive folder, clipboard, links |
| PC Remote Control | Yes (LAN only, off by default; never exposed over relay; Windows code unverified on real HW) | No | No | Yes (native plugins) |
| Resumable after network drop + SHA-256 verified receipt | Yes (chunked resume, “Saved on PC” receipt) | No (restart the send) | No (WebRTC restart) | No |
| Fastest-route advisor (LAN vs relay) | Yes (measured recommendation) | — (LAN only) | — | — (LAN only) |
| Drag files out of the inbox into other apps | Yes (drag-out Inbox) | — | — (browser download) | — |
| HEIC→JPG auto-convert on receive | Yes | No | No | No |
| License | MIT (bundles LGPL-3.0 `libheif-js` via `heic-convert`, see [NOTICE.md](NOTICE.md)) | MIT | GPL-3.0 | GPL-2.0 / GPL-3.0 |

## Windows Firewall & `.exe`

- **Windows Firewall:** allow inbound TCP `8765` on the *Private* profile only — run [`scripts/allow-firewall.ps1`](scripts/allow-firewall.ps1) as Administrator, or accept the Windows prompt on first run.
- **Windows `.exe`:** **v1.4.0** (Dec 24, 2026) is published on [GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) with `AirBridge.Setup.1.4.0.exe` (99,192,917 bytes) and `AirBridge-Portable-1.4.0.exe` (88,084,614 bytes). Rounds A–H after the release are local commits under the same v1.4.0 version number (not yet in a new `.exe`).

> ⚠️ **Honest limits:** Real Dell/Windows hardware (`.exe`, real `shutdown.exe`, mDNS UDP 5353/Firewall, remote input, Explorer context menu, PowerShell clipboard), real iPhone Safari/PWA flows (`.local` resolution, touch, Shortcuts, local HTTPS CA trust, `docs/remote.html`), and real 4G/CGNAT transfers over a public self-hosted WSS relay are **not yet verified on real hardware**. See [CHANGELOG.md](CHANGELOG.md), [PROGRESS.md](PROGRESS.md), [docs/remote-access-design.md](docs/remote-access-design.md), [VERDICT.md](VERDICT.md), and [docs/DEMO.md](docs/DEMO.md).

## Security model

- Pairing PIN creation, device revoke, settings changes, and remote relay configuration are **localhost-only** (CSRF/DNS-rebinding requests get `403`).
- Device tokens and guest tokens are 32 random bytes; only SHA-256 hashes are stored on disk (`0600` on POSIX). Relay register credentials live separately in `data/remote-relay-auth.json` (`0600`) and are never returned via APIs, WS, or logs.
- Remote control is **off by default**, LAN-only (never over relay), strict allowlisted `execFile` args, 1/60s power rate limiting, two-step UI confirmation, minimal audit logs.
- Remote Send (cross-network) is **off by default**, uses a self-hosted zero-knowledge relay (`scripts/relay.mjs`, serves no HTML/JS), independent HTTPS sender origin (`docs/remote.html`), P-256 ECDH + HKDF-SHA256 + AES-256-GCM (64-bit monotonic counter anti-replay/tamper), and mandatory quarantine approval.
- ⚠️ Default LAN traffic is plain HTTP (unencrypted). Use only on trusted home Wi-Fi and never port-forward `8765` to the Internet. See [docs/lan-https-design.md](docs/lan-https-design.md) & [SECURITY.md](SECURITY.md).

## Architecture & Development

pnpm monorepo, strict TypeScript throughout:

| Package | Role |
|---|---|
| `apps/server` | Fastify + WebSocket + multipart + static PWA (`8765`, optional HTTPS `8766`); mDNS; E2EE remote relay client; `PlatformAdapter` |
| `apps/web` | React + Vite + Tailwind PWA: mobile `/`, desktop `/desktop`, guest `/guest` |
| `apps/desktop` | Electron Tray app + drop window + Windows Explorer menu (`win32`-guarded) |
| `packages/shared` | Shared types, settings schema, incremental SHA-256 |
| `scripts/relay.mjs` | Zero-dependency standalone self-hosted WebSocket relay (RFC 6455, no HTML/JS) |
| `crates/airbridge-relay` | Optional pure-std Rust relay (0 crates, ~561 KiB Linux binary, `cargo test` 26/26; run behind TLS reverse proxy) |
| `docs/remote.html` | Independent trusted HTTPS sender page (GitHub Pages, vanilla JS WebCrypto) |

```bash
pnpm typecheck   # tsc strict, all packages
pnpm lint        # eslint
pnpm test        # builds shared+server+web, Vitest (389) + real-HTTP smoke (63)
pnpm build       # shared + server + web + desktop
```

Docs: [ARCHITECTURE.md](ARCHITECTURE.md) · [CHANGELOG.md](CHANGELOG.md) · [PROGRESS.md](PROGRESS.md) · [docs/remote-access-design.md](docs/remote-access-design.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [NOTICE.md](NOTICE.md) · [LICENSE](LICENSE)

## FAQ

- **Do I need a jailbreak or cloud account?** No. Stock iPhone, home Wi-Fi only, no cloud account.
- **Does cross-network sending work out of the box?** Yes — through the project's free default Cloudflare Workers relay (E2EE, quarantine approval; free-tier limits: session cap 560 MiB, 2 h max, 60 s idle). Prefer full control? Self-host `scripts/relay.mjs` or `crates/airbridge-relay` on your own VPS/domain with HTTPS/WSS and point Settings at it.
- **iPhone can't connect to PC on home Wi-Fi?** Make sure both are on the same home Wi-Fi, turn off VPN, and allow Windows Firewall TCP `8765` on the *Private* profile.
- **Is it 100% tested on real hardware?** Not yet: automated checks pass on Linux (Vitest 389/389, smoke 63/63, Rust relay `cargo test` 26/26, including 10 MiB local E2EE relay transfer & 390px headless Chromium), while real Dell Windows / real iPhone / real 4G testing is still pending — see [docs/DEMO.md](docs/DEMO.md).
