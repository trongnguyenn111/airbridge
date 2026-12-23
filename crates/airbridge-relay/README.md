# `airbridge-relay` (Pure Rust `std` Self-Hosted Relay)

Drop-in, zero-dependency (**0 external crates**, pure Rust `std`) WebSocket relay server for AirBridge v1.4.0 E2EE cross-network file transfer. Protocol-compatible with [`scripts/relay.mjs`](../../scripts/relay.mjs) (`REGISTER`, `JOIN`, `LOCK_ROOM`, `REJECT_PEER`, `PING`/`PONG`, close codes, and rate/size limits).

> Written by Gemini Neon XHigh using Rust `1.100.1` (`Cargo.toml` `[dependencies]` is intentionally empty).

## Security & Design Principles

- **Never serves HTML or JavaScript:** Only accepts RFC 6455 WebSocket upgrades (`/` and `/ws`) and `GET /health` JSON with `Content-Security-Policy: default-src 'none'`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`. The sender page stays on an independent trusted HTTPS origin (`docs/remote.html`).
- **No public room registration:** Requires `RELAY_REGISTER_TOKEN` (minimum 16 characters), hashed with pure-`std` SHA-256 at startup and compared in constant time.
- **Zero-knowledge forwarding:** Relays opaque E2EE binary frames between PC and phone in the same 128-bit hex room. Never writes files to disk; logs only harmless metadata (`roomPrefix` 8 chars, event name, counters) and never logs payloads, full room IDs, or tokens.
- **Strict abuse limits:** Per-IP & per-room sliding-window rate limits (`4429`), max rooms (`64`), max concurrent sockets (`256`, `503` overflow guard), max binary frame (`512 KiB`, `1009`), max control text (`8 KiB`, `1009`), bounded per-peer backpressure queue (`4 MiB` / `16` frames, `4429`), max session bytes (`560 MiB`, `4413`), idle timeout (`60s`, `4408`), unauthenticated hello timeout (`10s`, `4408`), QR expiry (`5s..15m`, `4410`), and max session lifetime (`2h`, `4410`).
- **No custom TLS:** Rust `std` does not provide TLS. **Always run behind a TLS reverse proxy** (Caddy, Nginx, or Cloudflare Tunnel) so clients connect over `wss://`. Setting `RELAY_TLS_CERT` or `RELAY_TLS_KEY` fails closed with an error so plain `ws://` is never misconfigured as TLS.

## Build & Test

Requires only a Rust toolchain (`rustc` + `cargo`, tested with `1.100.1`); no crates.io network access is needed.

```bash
cd crates/airbridge-relay

# Run unit + integration tests (26 tests: SHA-1/SHA-256/Base64/RFC 6455 vectors,
# framing/fragmentation/malformed checks, handshake, 2-client binary relay, auth/limits/CLI)
cargo test

# Build optimized stripped release binary (~561 KiB on Linux x86-64)
cargo build --release
```

Output binary: `crates/airbridge-relay/target/release/airbridge-relay`.

## Running & CLI Configuration

All core environment variables match `scripts/relay.mjs` (CLI flags override env vars). Prefer setting `RELAY_REGISTER_TOKEN` via environment variable instead of `--register-token` so it does not appear in process listings (`ps`).

| Env var | CLI flag | Default | Description |
|---|---|---|---|
| `RELAY_HOST` | `--host <IP>` | `127.0.0.1` | Bind address (keep `127.0.0.1` behind local reverse proxy) |
| `RELAY_PORT` | `--port <PORT>` | `8787` | TCP listen port |
| `RELAY_REGISTER_TOKEN` | `--register-token <TOKEN>` | *(required)* | Shared secret (`>= 16` chars) required for PC `REGISTER` |
| `RELAY_TRUST_PROXY` | `--trust-proxy` | `0` (`false`) | Set to `1` behind Caddy/Nginx to rate-limit on first `X-Forwarded-For` IP |
| `RELAY_MAX_ROOMS` | `--max-rooms <N>` | `64` | Maximum concurrent rooms |
| `RELAY_MAX_SOCKETS` | `--max-sockets <N>` | `256` | Maximum concurrent TCP sockets (rejects excess with HTTP `503`) |
| `RELAY_MAX_FRAME_BYTES` | `--max-frame-bytes <BYTES>` | `524288` | Max binary frame/message bytes (`512 KiB`) |
| `RELAY_MAX_SESSION_BYTES` | `--max-session-bytes <BYTES>` | `587202560` | Max total relayed bytes per room (`560 MiB`) |
| `RELAY_IDLE_TIMEOUT_MS` | `--idle-timeout-ms <MS>` | `60000` | Idle timeout once phone joins (`60s`) |
| *(flag only)* | `--quiet` | `false` | Suppress JSON metadata logs on stderr |

Example local start:

```bash
export RELAY_REGISTER_TOKEN="$(openssl rand -hex 32)"
RELAY_HOST=127.0.0.1 RELAY_PORT=8787 RELAY_TRUST_PROXY=1 \
  ./target/release/airbridge-relay
```

## Self-Hosting Behind a TLS Reverse Proxy (`wss://`)

### Caddy (automatic Let's Encrypt TLS)

```caddy
relay.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

### Nginx

```nginx
server {
  listen 443 ssl http2;
  server_name relay.example.com;

  ssl_certificate     /etc/letsencrypt/live/relay.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/relay.example.com/privkey.pem;

  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 120s;
    proxy_send_timeout 120s;
  }
}
```

Then configure AirBridge PC (`/desktop` → **Settings → Advanced Settings → Remote Send**) with `wss://relay.example.com/ws` and your `RELAY_REGISTER_TOKEN`.

## Measured Local Benchmark (Linux x86-64)

Measured on Linux `7.0.0` x86-64 (4 vCPU AMD EPYC 9D64), Node `v24.22.1`, loopback `127.0.0.1`, stripped release binary (`574,288` bytes / `561 KiB`, linked only to `libc` + `libgcc_s`):

| Scenario (10.0 MiB, 40 × 256 KiB chunks, SHA-256 verified, 3 runs) | Rust `airbridge-relay` | Node `scripts/relay.mjs` |
|---|---|---|
| **Raw WebSocket relay** (repo Node `ws` client) | **82.2 MiB/s** median (`58.0` / `93.5` / `82.2`) | **51.3 MiB/s** median (`34.4` / `51.3` / `58.6`) |
| **Raw WS RSS** (idle → peak `VmHWM` → post-transfer) | **2.6 → 8.1 → 3.7 MiB** | **64.1 → 137.4 → 129.2 MiB** |
| **Full AirBridge E2EE** (`RemoteRelayManager` + `docs/remote.js`, window 8) | **27.9 MiB/s** median (`11.7` cold / `27.9` / `31.1`) | **24.1 MiB/s** median (`24.1` / `24.0` / `33.5`) |
| **Full E2EE relay RSS** (idle → peak `VmHWM`) | **2.5 → 4.6 MiB** | **64.3 → 139.7 MiB** |

*(Note: the `10.1 MiB/s` / `988 ms` figure in [`docs/remote-access-design.md`](../../docs/remote-access-design.md) was measured inside Vitest with Fastify + TS transform + PC server + sender + Node relay in a single process. In full E2EE standalone runs, JS WebCrypto AES-GCM and disk quarantine writes dominate throughput while Rust lowers relay peak RAM by ~17–30×.)*

## Known Limitations

- **No built-in TLS:** Must run behind a TLS reverse proxy (Caddy/Nginx/Cloudflare) for `wss://`; use `scripts/relay.mjs` if built-in TLS termination via `RELAY_TLS_CERT`/`RELAY_TLS_KEY` is required.
- **Unverified environments:** Windows compilation/runtime, real iPhone Safari over GitHub Pages, and real 4G/CGNAT over a public VPS have not been measured yet.
