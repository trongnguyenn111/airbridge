//! CLI entry point for AirBridge Self-Hosted Relay (pure Rust std, 0 external crates).
//!
//! Environment variables (compatible with `scripts/relay.mjs`):
//! - `RELAY_HOST` (default `127.0.0.1`)
//! - `RELAY_PORT` (default `8787`)
//! - `RELAY_REGISTER_TOKEN` (required >= 16 chars; prefer env var over CLI flag so `ps` cannot see it)
//! - `RELAY_TRUST_PROXY` (`1` to trust `X-Forwarded-For` from TLS reverse proxy)
//! - `RELAY_MAX_ROOMS` (default `64`)
//! - `RELAY_MAX_SOCKETS` (default `256`)
//! - `RELAY_MAX_FRAME_BYTES` (default `524288` = 512 KiB)
//! - `RELAY_MAX_SESSION_BYTES` (default `587202560` = 560 MiB)
//! - `RELAY_IDLE_TIMEOUT_MS` (default `60000` = 60s)
//!
//! Note: Pure Rust `std` does not provide TLS. Run behind a TLS reverse proxy (Caddy, Nginx,
//! or Cloudflare Tunnel) to expose `wss://`. Setting `RELAY_TLS_CERT` / `RELAY_TLS_KEY` causes
//! a fail-closed error so plain `ws://` is never accidentally exposed as TLS.

use std::env;
use std::io::{self, Write};
use std::process::ExitCode;
use std::sync::Arc;

use airbridge_relay::{RelayConfig, RelayServer, RELAY_VERSION};

fn print_help() {
    println!(
        "airbridge-relay {RELAY_VERSION} (pure Rust std, 0 external crates)\n\
         \n\
         USAGE:\n\
           RELAY_REGISTER_TOKEN=<secret-16+-chars> airbridge-relay [OPTIONS]\n\
         \n\
         OPTIONS:\n\
           --host <IP>                  Bind address (env: RELAY_HOST, default: 127.0.0.1)\n\
           --port <PORT>                Bind port (env: RELAY_PORT, default: 8787)\n\
           --register-token <TOKEN>     Registration token >= 16 chars (env: RELAY_REGISTER_TOKEN)\n\
                                        Prefer env var so the token is not exposed in process args.\n\
           --trust-proxy                Trust first X-Forwarded-For IP (env: RELAY_TRUST_PROXY=1)\n\
           --max-rooms <N>              Max concurrent rooms (env: RELAY_MAX_ROOMS, default: 64)\n\
           --max-sockets <N>            Max concurrent sockets (env: RELAY_MAX_SOCKETS, default: 256)\n\
           --max-frame-bytes <BYTES>    Max binary frame bytes (env: RELAY_MAX_FRAME_BYTES, default: 524288)\n\
           --max-session-bytes <BYTES>  Max total bytes/room (env: RELAY_MAX_SESSION_BYTES, default: 587202560)\n\
           --idle-timeout-ms <MS>       Room idle timeout ms (env: RELAY_IDLE_TIMEOUT_MS, default: 60000)\n\
           --quiet                      Disable JSON metadata logs on stderr\n\
           -V, --version                Print version\n\
           -h, --help                   Print this help\n\
         \n\
         TLS NOTE:\n\
           Pure Rust std has no TLS. Always run behind a TLS reverse proxy (Caddy/Nginx/Cloudflare)\n\
           so clients connect over wss:// on the Internet."
    );
}

fn parse_env_usize(name: &str, default: usize) -> Result<usize, String> {
    match env::var(name) {
        Ok(v) if !v.trim().is_empty() => v
            .trim()
            .parse::<usize>()
            .map_err(|_| format!("Invalid {name}: expected positive integer")),
        _ => Ok(default),
    }
}

fn parse_env_u64(name: &str, default: u64) -> Result<u64, String> {
    match env::var(name) {
        Ok(v) if !v.trim().is_empty() => v
            .trim()
            .parse::<u64>()
            .map_err(|_| format!("Invalid {name}: expected positive integer")),
        _ => Ok(default),
    }
}

fn parse_args() -> Result<Option<(RelayConfig, bool)>, String> {
    if env::var("RELAY_TLS_CERT")
        .map(|v| !v.trim().is_empty())
        .unwrap_or(false)
        || env::var("RELAY_TLS_KEY")
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false)
    {
        return Err(
            "RELAY_TLS_CERT/RELAY_TLS_KEY is not supported by pure-std airbridge-relay (no TLS in std). \
             Run behind a TLS reverse proxy (Caddy/Nginx/Cloudflare) for wss://, or use scripts/relay.mjs for built-in TLS."
                .to_string(),
        );
    }

    let mut cfg = RelayConfig::default();
    if let Ok(h) = env::var("RELAY_HOST") {
        let trimmed = h.trim();
        if !trimmed.is_empty() {
            cfg.host = trimmed.to_string();
        }
    }
    if let Ok(p) = env::var("RELAY_PORT") {
        let trimmed = p.trim();
        if !trimmed.is_empty() {
            let parsed = trimmed
                .parse::<u16>()
                .map_err(|_| "Invalid RELAY_PORT: expected 1..=65535".to_string())?;
            if parsed == 0 {
                return Err("Invalid RELAY_PORT: expected 1..=65535".to_string());
            }
            cfg.port = parsed;
        }
    }
    if let Ok(t) = env::var("RELAY_REGISTER_TOKEN") {
        cfg.register_token = t.trim().to_string();
    }
    if env::var("RELAY_TRUST_PROXY").as_deref() == Ok("1") {
        cfg.trust_proxy = true;
    }
    cfg.max_rooms = parse_env_usize("RELAY_MAX_ROOMS", cfg.max_rooms)?;
    cfg.max_sockets = parse_env_usize("RELAY_MAX_SOCKETS", cfg.max_sockets)?;
    cfg.max_frame_bytes = parse_env_usize("RELAY_MAX_FRAME_BYTES", cfg.max_frame_bytes)?;
    cfg.max_session_bytes = parse_env_u64("RELAY_MAX_SESSION_BYTES", cfg.max_session_bytes)?;
    cfg.idle_timeout_ms = parse_env_u64("RELAY_IDLE_TIMEOUT_MS", cfg.idle_timeout_ms)?;

    let mut quiet = false;
    let mut args = env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "-h" | "--help" => {
                print_help();
                return Ok(None);
            }
            "-V" | "--version" => {
                println!("airbridge-relay {RELAY_VERSION}");
                return Ok(None);
            }
            "--trust-proxy" => cfg.trust_proxy = true,
            "--quiet" => quiet = true,
            "--host" => {
                cfg.host = args
                    .next()
                    .ok_or_else(|| "Missing value for --host".to_string())?;
            }
            "--port" => {
                let raw = args
                    .next()
                    .ok_or_else(|| "Missing value for --port".to_string())?;
                cfg.port = raw
                    .parse::<u16>()
                    .map_err(|_| "Invalid --port: expected 0..=65535".to_string())?;
            }
            "--register-token" => {
                cfg.register_token = args
                    .next()
                    .ok_or_else(|| "Missing value for --register-token".to_string())?
                    .trim()
                    .to_string();
            }
            "--max-rooms" => {
                let raw = args
                    .next()
                    .ok_or_else(|| "Missing value for --max-rooms".to_string())?;
                cfg.max_rooms = raw
                    .parse::<usize>()
                    .map_err(|_| "Invalid --max-rooms".to_string())?;
            }
            "--max-sockets" => {
                let raw = args
                    .next()
                    .ok_or_else(|| "Missing value for --max-sockets".to_string())?;
                cfg.max_sockets = raw
                    .parse::<usize>()
                    .map_err(|_| "Invalid --max-sockets".to_string())?;
            }
            "--max-frame-bytes" => {
                let raw = args
                    .next()
                    .ok_or_else(|| "Missing value for --max-frame-bytes".to_string())?;
                cfg.max_frame_bytes = raw
                    .parse::<usize>()
                    .map_err(|_| "Invalid --max-frame-bytes".to_string())?;
            }
            "--max-session-bytes" => {
                let raw = args
                    .next()
                    .ok_or_else(|| "Missing value for --max-session-bytes".to_string())?;
                cfg.max_session_bytes = raw
                    .parse::<u64>()
                    .map_err(|_| "Invalid --max-session-bytes".to_string())?;
            }
            "--idle-timeout-ms" => {
                let raw = args
                    .next()
                    .ok_or_else(|| "Missing value for --idle-timeout-ms".to_string())?;
                cfg.idle_timeout_ms = raw
                    .parse::<u64>()
                    .map_err(|_| "Invalid --idle-timeout-ms".to_string())?;
            }
            other => {
                return Err(format!("Unknown argument: {other} (use --help)"));
            }
        }
    }

    if cfg.register_token.len() < 16 {
        return Err(
            "RELAY_REGISTER_TOKEN (>= 16 chars) is required. Set env RELAY_REGISTER_TOKEN \
             (e.g. `openssl rand -hex 32`) or pass --register-token."
                .to_string(),
        );
    }

    Ok(Some((cfg, quiet)))
}

fn main() -> ExitCode {
    let parsed = match parse_args() {
        Ok(Some(v)) => v,
        Ok(None) => return ExitCode::SUCCESS,
        Err(msg) => {
            eprintln!("Error: {msg}");
            return ExitCode::from(2);
        }
    };

    let (mut cfg, quiet) = parsed;
    if !quiet {
        cfg.logger = Some(Arc::new(|line: &str| {
            let mut err = io::stderr().lock();
            let _ = writeln!(err, "{line}");
        }));
    }

    let server = match RelayServer::bind(cfg) {
        Ok(s) => s,
        Err(msg) => {
            eprintln!("Error: {msg}");
            return ExitCode::from(1);
        }
    };

    // Minimal startup banner — NEVER print register token or secrets.
    println!(
        "AirBridge Self-Hosted Relay (Rust std) v{RELAY_VERSION} listening on {}",
        server.ws_url()
    );
    println!(
        "Health check: {}/health (WebSocket + /health JSON only; no HTML/JS)",
        server.http_url()
    );
    println!(
        "Note: pure std has no TLS — run behind a TLS reverse proxy (Caddy/Nginx/Cloudflare) for wss://."
    );

    server.wait_forever();
    ExitCode::SUCCESS
}
