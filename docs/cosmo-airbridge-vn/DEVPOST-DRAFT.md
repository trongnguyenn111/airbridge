# Devpost draft — AirBridge VN

## Project name
AirBridge VN — Classroom file collection by QR, no app install

## Tagline
A teacher opens one temporary QR code; students send assignments, class photos, and group documents straight to the classroom PC — no app, no account, no cloud drive.

## Inspiration
In many classrooms, collecting files still means chat-app compression, USB sticks, shared-drive links, or students installing yet another app. iPhones and Windows PCs also do not have a simple built-in AirDrop path between them. We wanted a local-first tool a student or teacher can start in seconds: show a QR code, let the class scan, and receive original files on the PC with an approval step.

## What it does
- Teacher/organizer opens AirBridge VN on a Windows PC and starts a School session: assignment collection, class photos, or group documents.
- Students scan the temporary QR with the phone camera and upload files or text from the browser. No iPhone app install and no account are required for guests.
- Guests are upload-only. They cannot see the PC inbox, other students' files, clipboard, or PC controls.
- Files wait for organizer approval by default, then enter the Smart PC Inbox with category, size, checksum status, sender/session labels, search/filter, preview, and receipt exports.
- The same AirBridge VN core also supports paired iPhone ↔ Windows transfer, resumable verified uploads, HEIC-to-JPG copies, guest/event walls, and an opt-in end-to-end encrypted remote-send relay for outside the local network.

## How we built it
AirBridge VN is a TypeScript monorepo: Fastify server, React/Vite PWA, shared protocol package, Electron Windows shell, and an optional Cloudflare Workers relay. Transfers use chunked/resumable uploads and SHA-256 verification; guest sessions are scoped, expiring, revocable, and rate/size limited. Development began on December 21, 2026, inside the Cosmo Hacks build window; v1.5.0 was released during the window, and the School workflow is being added and documented for Cosmo.

## Challenges we ran into
- Making guest access useful for a whole class without giving guests any read access to the PC.
- Handling interrupted Wi-Fi, large phone videos, HEIC photos, duplicate files, and dangerous executable uploads safely.
- Keeping the interface simple enough for non-technical students while still showing honest receipts: “sent” is not the same as “saved on PC.”
- Packaging a Windows app whose server dependencies are complete and verifiable, after an earlier packaging failure taught us to verify the actual shipped payload.

## Accomplishments that we're proud of
- A working local-first iPhone ↔ Windows bridge with QR pairing, guest QR collection, Smart Inbox, verified receipts, and Windows Setup/Portable builds.
- Automated verification on Linux: typecheck, lint, Vitest, real-HTTP smoke tests, and payload checks for release artifacts. Local verification on 2026-12-25: Vitest 393/393 and real-HTTP smoke 63/63; refresh again if code changes before submission.
- Honest status reporting: real iPhone/Windows classroom use is still listed as not yet measured rather than claimed as complete.

## What we learned
Trust is a feature. Expiring QR codes, approval queues, checksum receipts, and clear “not yet measured” labels matter as much as transfer speed when a tool touches student files.

## What's next
- Measure the School workflow on a real iPhone and Windows PC in a classroom-like setting.
- Add teacher-friendly session summaries and printable QR instructions.
- Improve accessibility and Vietnamese/English onboarding for first-time student users.

## Built with
TypeScript, React, Vite, Fastify, Electron, PWA, WebSocket, SHA-256, Cloudflare Workers (optional relay), Vitest.

## AI tools disclosure
AI coding assistants were used for implementation support, review, and documentation during the build window. The team directed the product decisions, reviewed the code, ran automated tests, and is responsible for explaining the submission. AirBridge VN itself does not claim AI recognition of file contents.

## Naming / non-affiliation note
AirBridge VN is an independent student project and is not affiliated with the separate AirBridge app by Fehu Marketing. The GitHub repository slug and some technical identifiers still use the historical `airbridge` name for compatibility.

## Links to fill before submission
- Public GitHub: https://github.com/trongnguyenn111/airbridge
- Release: https://github.com/trongnguyenn111/airbridge/releases/tag/v1.5.0
- Demo video: TODO after recording
- Thumbnail: `~/workspace/airbridge-vn-devpost/airbridge-vn-original-thumbnail.png` (1500×1000)
- Live/landing page: https://trongnguyenn111.github.io/airbridge/
