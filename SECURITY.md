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
  Creating a PIN, revoking devices, and changing settings are restricted to
  **localhost** (the PC itself). Cross-origin browser requests and requests
  whose `Host` is not one of this machine's own addresses (DNS rebinding)
  are rejected with 403, so a website you visit cannot drive AirBridge.
- Each paired device gets a random 32-byte token; only its SHA-256 hash is
  stored (`data/devices.json`, atomic writes). Revoking a device immediately
  closes its WebSocket (code 4401) and invalidates its token.
- The mini remote (volume/media/lock) is **off by default**; the PC owner must
  explicitly enable it in Settings. The API returns 403 while it is off.
- OS actions run through `execFile` with fixed argument lists — user input is
  never interpolated into a shell. Open-URL accepts http/https only
  (`javascript:`, `file:`, `data:` etc. are rejected with 400).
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

- No transport encryption yet (local HTTPS is a future goal).
- mDNS/Bonjour discovery is not implemented; pairing uses the LAN IP + QR code.
- The Windows `.exe` and the iPhone flow have not yet been verified on real
  hardware — see `VERDICT.md` / `PROGRESS.md` for the exact measured status.
