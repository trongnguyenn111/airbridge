# Security Policy

## Reporting a vulnerability

Please report security issues privately via GitHub Security Advisories
("Report a vulnerability" on the repository's Security tab) instead of opening
a public issue. Include steps to reproduce and the AirBridge version.
We aim to acknowledge reports within a few days.

## Security model (what AirBridge does and does not protect)

- AirBridge is designed for a **trusted home LAN only**. Traffic is plain HTTP
  (not encrypted); anyone on the same network who can sniff traffic could see
  file contents and device tokens. **Never port-forward port 8765 to the
  Internet** and do not use AirBridge on public/guest Wi-Fi.
- Pairing uses a 6-digit PIN that expires after 60 seconds, works once, and is
  destroyed after 5 wrong attempts (malformed PINs count as attempts).
  Creating a PIN, revoking devices, changing settings, and managing guest
  QR sessions / approving quarantined guest or relay files are restricted to
  **localhost** (the PC itself) — a paired device cannot create auto-accept
  guest sessions, revoke the owner's sessions, or approve held files.
  Cross-origin browser requests and requests
  whose `Host` is not one of this machine's own addresses (DNS rebinding)
  are rejected with 403, so a website you visit cannot drive AirBridge;
  pathnames are percent-decoding-normalized exactly like the router before
  these checks, so encoded paths (`/%61pi/...`) cannot bypass them.
- Each paired device gets a random 32-byte token; only its SHA-256 hash is
  stored (`data/devices.json`, atomic writes). Revoking a device immediately
  closes its WebSocket (code 4401) and invalidates its token.
- The remote control feature (touchpad, keyboard, slides, volume/media, lock, and
  PC shutdown/restart/cancel) is **off by default**; the PC owner must explicitly
  enable it in Settings. The API returns 403 while it is off, rejects guest tokens
  with 403, enforces strict action allowlists (never arbitrary shell commands or
  extra arguments), applies a strict rate limit (1 request per 60 seconds globally
  for shutdown/restart, with a separate bucket for cancel), requires two-step UI
  confirmation for dangerous actions, and logs minimal audit entries without typed
  text or secrets.
- OS actions run through `execFile` with fixed argument lists (including fixed
  platform power commands such as Windows `shutdown.exe /s /t 30`, `/r /t 30`, `/a`
  and Linux `shutdown -h +1`, `-r +1`, `-c`) — user input is never interpolated into
  a shell. Open-URL accepts http/https only (`javascript:`, `file:`, `data:` etc.
  are rejected with 400).
- Local mDNS/DNS-SD discovery (`<hostname>.local` and `_airbridge._tcp.local` over
  UDP `224.0.0.251:5353`) is **on by default** for home Wi-Fi convenience and can be
  toggled off in **Advanced Settings**. It advertises only the sanitized hostname,
  service port, and AirBridge version (never tokens, PINs, or files); disable it on
  shared/untrusted networks. Malformed UDP packets are discarded safely with size
  and compression-pointer bounds checks.
- Cross-network remote file transfer via a **self-hosted WebSocket relay**
  (`scripts/relay.mjs`, v1.4.0 in development) is **off by default** and requires
  the PC owner to run their own TLS-fronted relay (`wss://`) with a secret
  registration credential (`RELAY_REGISTER_TOKEN`, stored locally in
  `data/remote-relay-auth.json` mode `0600` and never returned over APIs/WS/logs).
  AirBridge does not operate a public relay, never opens LAN ports to the Internet,
  and never allows PC remote control over the relay. To prevent a compromised relay
  from serving malicious JavaScript to steal keys, the relay serves **no HTML/JS**
  (`CSP: default-src 'none'`, WebSocket + `/health` JSON only) and the sender page
  runs on an independent trusted HTTPS origin (GitHub Pages `docs/remote.html`,
  stripping the `#fragment` secret immediately on load). Payloads are end-to-end
  encrypted (P-256 ECDH + 256-bit QR secret → HKDF-SHA256 directional keys →
  AES-256-GCM with strict 64-bit monotonic counters, nonce `0x00000000||counter`,
  and session/direction/counter AAD), single-use QR is marked used only after a
  valid `PHONE_FIN` HMAC transcript proof, and received files land in quarantine
  under server-generated UUID paths after `manifestHash` verification until the PC
  owner explicitly approves or deletes them. (Architecture reviewed by Opus 5.5
  Arena Router.)
- Uploads stream to disk with duplicate-name handling and path-traversal
  protection; the destination file is reserved exclusively (`wx`), so a
  pre-existing symlink (even a dangling one) cannot redirect a write outside
  the receive folder, and concurrent same-name uploads never overwrite each
  other. Downloads are confined to the receive folder and symlinks inside it
  are neither listed nor downloadable. Filenames are sanitized for Windows
  (reserved names like `CON`, trailing dots, length cap).
- State files (`data/devices.json`, `settings.json`, `clipboard.json`) are
  written atomically (tmp + fsync + rename, mode 0600 on POSIX); corrupt or
  hand-edited state is filtered on startup instead of crashing the server.
- A paired device can unpair itself (`POST /api/pairing/unpair`); its token
  stops working immediately. Token-in-query is accepted only for the
  WebSocket and file downloads, not for other APIs.
- Windows Firewall should allow TCP 8765 on the **Private** profile only
  (see `scripts/allow-firewall.ps1`).

## Known limitations

- Default LAN traffic is plain HTTP (unencrypted). An optional Local CA HTTPS
  companion port (`8766`, off by default) exists in Advanced Settings — see
  `docs/lan-https-design.md` — but CA profile trust on real iPhones is not yet
  verified.
- Real Windows execution (`.exe` on a physical Dell/Windows PC, real `shutdown.exe`,
  remote input, Windows Firewall/UDP 5353 mDNS), real iPhone flows (iOS Safari
  `.local` mDNS resolution, Shortcuts, local CA HTTPS, `docs/remote.html` over real
  4G/CGNAT via a public WSS relay) have not yet been verified on real hardware — see
  `CHANGELOG.md` / `PROGRESS.md` / `docs/remote-access-design.md` / `docs/DEMO.md`
  for the exact measured status.
