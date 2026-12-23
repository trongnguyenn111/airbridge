//! Core AirBridge zero-knowledge WebSocket relay server (pure Rust std).
//!
//! Protocol-compatible with `scripts/relay.mjs`:
//! - Never serves HTML or JavaScript (only WebSocket upgrade on `/` or `/ws` and `GET /health` JSON).
//! - Requires `RELAY_REGISTER_TOKEN` (>= 16 chars, constant-time SHA-256 verification) for `REGISTER`.
//! - Relays opaque ciphertext binary frames between PC and phone in the same room.
//! - Enforces per-IP & per-room rate limits, max rooms, max sockets, max frame/control bytes,
//!   bounded backpressure queues, max session bytes, QR expiry, idle timeout, and max session lifetime.
//! - Logs only benign metadata (never payload contents, full room IDs, or tokens).

use std::collections::{HashMap, VecDeque};
use std::io::{self, Read, Write};
use std::net::{IpAddr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::crypto::{sha256, timing_safe_token_equal};
use crate::json::{json_quote, parse_json, JsonValue};
use crate::limiter::SlidingWindowLimiter;
use crate::ws::{
    build_close_frame, build_server_frame, is_upgrade_attempt, read_http_request,
    validate_ws_upgrade, FrameDecoder, HttpReadError, WsEvent, OP_BINARY, OP_PONG, OP_TEXT,
};

pub const RELAY_VERSION: &str = "1.4.0";

/// Configuration for `RelayServer` (defaults match `DEFAULT_RELAY_OPTIONS` in `scripts/relay.mjs`).
#[derive(Clone)]
pub struct RelayConfig {
    pub host: String,
    pub port: u16,
    pub register_token: String,
    pub trust_proxy: bool,
    pub max_rooms: usize,
    pub max_sockets: usize,
    pub max_frame_bytes: usize,
    pub max_control_bytes: usize,
    pub max_session_bytes: u64,
    pub max_queue_bytes: usize,
    pub max_queue_frames: usize,
    pub backpressure_wait_ms: u64,
    pub idle_timeout_ms: u64,
    pub max_session_ms: u64,
    pub min_qr_ttl_ms: u64,
    pub max_qr_ttl_ms: u64,
    pub join_ip_fail_max: usize,
    pub join_room_max: usize,
    pub register_ip_fail_max: usize,
    pub rate_window_ms: u64,
    pub logger: Option<Arc<dyn Fn(&str) + Send + Sync>>,
}

impl Default for RelayConfig {
    fn default() -> Self {
        Self {
            host: "127.0.0.1".to_string(),
            port: 8787,
            register_token: String::new(),
            trust_proxy: false,
            max_rooms: 64,
            max_sockets: 256,
            max_frame_bytes: 512 * 1024,
            max_control_bytes: 8 * 1024,
            max_session_bytes: 560 * 1024 * 1024,
            max_queue_bytes: 4 * 1024 * 1024,
            max_queue_frames: 16,
            backpressure_wait_ms: 2_000,
            idle_timeout_ms: 60_000,
            max_session_ms: 2 * 60 * 60 * 1000,
            min_qr_ttl_ms: 5_000,
            max_qr_ttl_ms: 15 * 60 * 1000,
            join_ip_fail_max: 10,
            join_room_max: 10,
            register_ip_fail_max: 10,
            rate_window_ms: 60_000,
            logger: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RelayStats {
    pub rooms: usize,
    pub connections: usize,
    pub total_bytes_relayed: u64,
    pub total_frames_relayed: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Role {
    Pc,
    Phone,
}

enum OutItem {
    Control(Vec<u8>),
    Data(Vec<u8>),
    Close(u16, String),
}

struct OutQueueState {
    items: VecDeque<OutItem>,
    queued_data_bytes: usize,
    queued_data_frames: usize,
    queued_control_bytes: usize,
    close_enqueued: bool,
    closed: bool,
}

enum SendBinaryResult {
    Sent,
    Closed,
    Overflow,
}

struct ConnHandle {
    id: u64,
    ip: String,
    hello_deadline: Instant,
    closed: AtomicBool,
    out_queue: Mutex<OutQueueState>,
    not_empty: Condvar,
    not_full: Condvar,
    max_queue_bytes: usize,
    max_queue_frames: usize,
    backpressure_wait: Duration,
}

impl ConnHandle {
    fn new(id: u64, ip: String, cfg: &RuntimeConfig) -> Self {
        let hello_ms = cfg.idle_timeout_ms.min(10_000).max(50);
        Self {
            id,
            ip,
            hello_deadline: Instant::now() + Duration::from_millis(hello_ms),
            closed: AtomicBool::new(false),
            out_queue: Mutex::new(OutQueueState {
                items: VecDeque::with_capacity(16),
                queued_data_bytes: 0,
                queued_data_frames: 0,
                queued_control_bytes: 0,
                close_enqueued: false,
                closed: false,
            }),
            not_empty: Condvar::new(),
            not_full: Condvar::new(),
            max_queue_bytes: cfg.max_queue_bytes,
            max_queue_frames: cfg.max_queue_frames,
            backpressure_wait: Duration::from_millis(cfg.backpressure_wait_ms),
        }
    }

    fn is_closed(&self) -> bool {
        self.closed.load(Ordering::Acquire)
    }

    fn send_control_frame(&self, frame: Vec<u8>) -> bool {
        let mut q = self.out_queue.lock().unwrap();
        if q.closed || q.close_enqueued {
            return false;
        }
        // Cap control queue separately so abusive ping storms cannot exhaust memory.
        if q.queued_control_bytes.saturating_add(frame.len()) > 256 * 1024 {
            return false;
        }
        q.queued_control_bytes += frame.len();
        q.items.push_back(OutItem::Control(frame));
        self.not_empty.notify_one();
        true
    }

    fn send_json_text(&self, json: &str) -> bool {
        self.send_control_frame(build_server_frame(OP_TEXT, json.as_bytes()))
    }

    fn send_error(&self, code: &str, message: &str) -> bool {
        let body = format!(
            "{{\"type\":\"ERROR\",\"code\":{},\"message\":{}}}",
            json_quote(code),
            json_quote(message)
        );
        self.send_json_text(&body)
    }

    fn send_pong(&self, payload: &[u8]) -> bool {
        self.send_control_frame(build_server_frame(OP_PONG, payload))
    }

    fn send_binary_with_backpressure(
        &self,
        frame: Vec<u8>,
        sender_closed: &AtomicBool,
    ) -> SendBinaryResult {
        let frame_len = frame.len();
        if frame_len > self.max_queue_bytes || self.max_queue_frames == 0 {
            return SendBinaryResult::Overflow;
        }

        let mut q = self.out_queue.lock().unwrap();
        if q.closed || q.close_enqueued {
            return SendBinaryResult::Closed;
        }

        if q.queued_data_bytes.saturating_add(frame_len) > self.max_queue_bytes
            || q.queued_data_frames >= self.max_queue_frames
        {
            let deadline = Instant::now() + self.backpressure_wait;
            while !q.closed
                && !q.close_enqueued
                && !sender_closed.load(Ordering::Acquire)
                && (q.queued_data_bytes.saturating_add(frame_len) > self.max_queue_bytes
                    || q.queued_data_frames >= self.max_queue_frames)
            {
                let now = Instant::now();
                if now >= deadline {
                    return SendBinaryResult::Overflow;
                }
                let wait = deadline
                    .saturating_duration_since(now)
                    .min(Duration::from_millis(50));
                let (guard, _) = self.not_full.wait_timeout(q, wait).unwrap();
                q = guard;
            }
        }

        if q.closed || q.close_enqueued || sender_closed.load(Ordering::Acquire) {
            return SendBinaryResult::Closed;
        }
        if q.queued_data_bytes.saturating_add(frame_len) > self.max_queue_bytes
            || q.queued_data_frames >= self.max_queue_frames
        {
            return SendBinaryResult::Overflow;
        }

        q.queued_data_bytes += frame_len;
        q.queued_data_frames += 1;
        q.items.push_back(OutItem::Data(frame));
        self.not_empty.notify_one();
        SendBinaryResult::Sent
    }

    fn close(&self, code: u16, reason: &str) {
        self.close_internal(code, reason, false);
    }

    fn close_drop_data(&self, code: u16, reason: &str) {
        self.close_internal(code, reason, true);
    }

    fn close_internal(&self, code: u16, reason: &str, drop_data: bool) {
        let mut q = self.out_queue.lock().unwrap();
        if q.closed || q.close_enqueued {
            return;
        }
        if drop_data {
            q.items.retain(|item| matches!(item, OutItem::Control(_)));
            q.queued_data_bytes = 0;
            q.queued_data_frames = 0;
        }
        q.close_enqueued = true;
        self.closed.store(true, Ordering::Release);
        q.items.push_back(OutItem::Close(code, reason.to_string()));
        self.not_empty.notify_one();
        self.not_full.notify_all();
    }

    fn mark_transport_dead(&self) {
        let mut q = self.out_queue.lock().unwrap();
        q.closed = true;
        q.close_enqueued = true;
        q.items.clear();
        q.queued_data_bytes = 0;
        q.queued_data_frames = 0;
        q.queued_control_bytes = 0;
        self.closed.store(true, Ordering::Release);
        self.not_empty.notify_one();
        self.not_full.notify_all();
    }
}

struct Room {
    id: String,
    pc: Arc<ConnHandle>,
    phone: Option<Arc<ConnHandle>>,
    locked: bool,
    expires_at_ms: u64,
    qr_expiry: Instant,
    idle_deadline: Option<Instant>,
    max_life_deadline: Instant,
    bytes_relayed: u64,
    frames_relayed: u64,
}

struct RuntimeConfig {
    register_token_hash: [u8; 32],
    trust_proxy: bool,
    max_rooms: usize,
    max_sockets: usize,
    max_frame_bytes: usize,
    max_control_bytes: usize,
    max_session_bytes: u64,
    max_queue_bytes: usize,
    max_queue_frames: usize,
    backpressure_wait_ms: u64,
    idle_timeout_ms: u64,
    max_session_ms: u64,
    min_qr_ttl_ms: u64,
    max_qr_ttl_ms: u64,
    logger: Option<Arc<dyn Fn(&str) + Send + Sync>>,
}

struct RelayState {
    rooms: HashMap<String, Room>,
    ws_conns: HashMap<u64, Arc<ConnHandle>>,
    unauthed: HashMap<u64, Arc<ConnHandle>>,
    join_ip_limiter: SlidingWindowLimiter,
    join_room_limiter: SlidingWindowLimiter,
    register_ip_limiter: SlidingWindowLimiter,
}

struct SharedRelay {
    cfg: RuntimeConfig,
    state: Mutex<RelayState>,
    active_sockets: AtomicUsize,
    next_conn_id: AtomicU64,
    total_bytes_relayed: AtomicU64,
    total_frames_relayed: AtomicU64,
    shutdown: AtomicBool,
}

impl SharedRelay {
    fn log(&self, event: &str, extra_fields: &str) {
        let Some(ref logger) = self.cfg.logger else {
            return;
        };
        let ts = iso8601_utc_now();
        let line = if extra_fields.is_empty() {
            format!("{{\"at\":\"{ts}\",\"event\":{}}}", json_quote(event))
        } else {
            format!(
                "{{\"at\":\"{ts}\",\"event\":{},{extra_fields}}}",
                json_quote(event)
            )
        };
        logger(&line);
    }

    /// Remove room from state and return peers to close outside the lock.
    fn take_room_for_destroy(
        &self,
        state: &mut RelayState,
        room_id: &str,
        close_code: u16,
        reason: &str,
    ) -> Option<(Arc<ConnHandle>, Option<Arc<ConnHandle>>)> {
        let room = state.rooms.remove(room_id)?;
        let prefix = &room.id[..8.min(room.id.len())];
        self.log(
            "room.closed",
            &format!(
                "\"roomPrefix\":{},\"reason\":{},\"code\":{close_code},\"bytesRelayed\":{},\"framesRelayed\":{}",
                json_quote(prefix),
                json_quote(reason),
                room.bytes_relayed,
                room.frames_relayed
            ),
        );
        Some((room.pc, room.phone))
    }

    fn destroy_room(&self, room_id: &str, close_code: u16, reason: &str, drop_data: bool) {
        let peers = {
            let mut st = self.state.lock().unwrap();
            self.take_room_for_destroy(&mut st, room_id, close_code, reason)
        };
        if let Some((pc, phone)) = peers {
            if drop_data {
                pc.close_drop_data(close_code, reason);
                if let Some(p) = phone {
                    p.close_drop_data(close_code, reason);
                }
            } else {
                pc.close(close_code, reason);
                if let Some(p) = phone {
                    p.close(close_code, reason);
                }
            }
        }
    }
}

struct SocketGuard {
    shared: Arc<SharedRelay>,
}

impl Drop for SocketGuard {
    fn drop(&mut self) {
        self.shared.active_sockets.fetch_sub(1, Ordering::AcqRel);
    }
}

pub struct RelayServer {
    shared: Arc<SharedRelay>,
    bound_addr: SocketAddr,
    display_host: String,
    accept_handle: Mutex<Option<JoinHandle<()>>>,
    watchdog_handle: Mutex<Option<JoinHandle<()>>>,
}

impl RelayServer {
    /// Validate configuration, bind TCP listener, and start accept + watchdog threads.
    pub fn bind(config: RelayConfig) -> Result<Self, String> {
        if config.register_token.len() < 16 {
            return Err(
                "AirBridge relay requires register_token of at least 16 characters (public registration is disabled)"
                    .to_string(),
            );
        }
        if config.max_rooms == 0 || config.max_sockets == 0 {
            return Err("max_rooms and max_sockets must be >= 1".to_string());
        }

        let bind_addr = format!("{}:{}", config.host, config.port);
        let listener = TcpListener::bind(&bind_addr)
            .map_err(|e| format!("Failed to bind {bind_addr}: {e}"))?;
        let bound_addr = listener
            .local_addr()
            .map_err(|e| format!("Failed to read local_addr: {e}"))?;

        let display_host = if config.host == "0.0.0.0" {
            "127.0.0.1".to_string()
        } else if config.host == "::" || config.host == "[::]" {
            "[::1]".to_string()
        } else if config.host.contains(':') && !config.host.starts_with('[') {
            format!("[{}]", config.host)
        } else {
            config.host.clone()
        };

        let token_hash = sha256(config.register_token.as_bytes());
        let rate_window = Duration::from_millis(config.rate_window_ms.max(100));

        let shared = Arc::new(SharedRelay {
            cfg: RuntimeConfig {
                register_token_hash: token_hash,
                trust_proxy: config.trust_proxy,
                max_rooms: config.max_rooms,
                max_sockets: config.max_sockets,
                max_frame_bytes: config.max_frame_bytes,
                max_control_bytes: config.max_control_bytes,
                max_session_bytes: config.max_session_bytes,
                max_queue_bytes: config.max_queue_bytes,
                max_queue_frames: config.max_queue_frames,
                backpressure_wait_ms: config.backpressure_wait_ms,
                idle_timeout_ms: config.idle_timeout_ms,
                max_session_ms: config.max_session_ms,
                min_qr_ttl_ms: config.min_qr_ttl_ms,
                max_qr_ttl_ms: config.max_qr_ttl_ms,
                logger: config.logger,
            },
            state: Mutex::new(RelayState {
                rooms: HashMap::new(),
                ws_conns: HashMap::new(),
                unauthed: HashMap::new(),
                join_ip_limiter: SlidingWindowLimiter::new(config.join_ip_fail_max, rate_window),
                join_room_limiter: SlidingWindowLimiter::new(config.join_room_max, rate_window),
                register_ip_limiter: SlidingWindowLimiter::new(
                    config.register_ip_fail_max,
                    rate_window,
                ),
            }),
            active_sockets: AtomicUsize::new(0),
            next_conn_id: AtomicU64::new(1),
            total_bytes_relayed: AtomicU64::new(0),
            total_frames_relayed: AtomicU64::new(0),
            shutdown: AtomicBool::new(false),
        });

        let watchdog_shared = Arc::clone(&shared);
        let watchdog_handle = thread::Builder::new()
            .name("relay-watchdog".to_string())
            .stack_size(512 * 1024)
            .spawn(move || watchdog_loop(watchdog_shared))
            .map_err(|e| format!("Failed to spawn watchdog thread: {e}"))?;

        let accept_shared = Arc::clone(&shared);
        let accept_handle = thread::Builder::new()
            .name("relay-accept".to_string())
            .stack_size(512 * 1024)
            .spawn(move || accept_loop(listener, accept_shared))
            .map_err(|e| format!("Failed to spawn accept thread: {e}"))?;

        Ok(Self {
            shared,
            bound_addr,
            display_host,
            accept_handle: Mutex::new(Some(accept_handle)),
            watchdog_handle: Mutex::new(Some(watchdog_handle)),
        })
    }

    pub fn local_addr(&self) -> SocketAddr {
        self.bound_addr
    }

    pub fn ws_url(&self) -> String {
        format!("ws://{}:{}/ws", self.display_host, self.bound_addr.port())
    }

    pub fn http_url(&self) -> String {
        format!("http://{}:{}", self.display_host, self.bound_addr.port())
    }

    pub fn stats(&self) -> RelayStats {
        let st = self.state_snapshot();
        st
    }

    fn state_snapshot(&self) -> RelayStats {
        let st = self.shared.state.lock().unwrap();
        RelayStats {
            rooms: st.rooms.len(),
            connections: st.ws_conns.len(),
            total_bytes_relayed: self.shared.total_bytes_relayed.load(Ordering::Relaxed),
            total_frames_relayed: self.shared.total_frames_relayed.load(Ordering::Relaxed),
        }
    }

    /// Block the current thread until shutdown (used by the CLI binary).
    pub fn wait_forever(&self) {
        let handle = self.accept_handle.lock().unwrap().take();
        if let Some(h) = handle {
            let _ = h.join();
        }
    }

    /// Gracefully shut down the relay server and close all active rooms and sockets.
    pub fn shutdown(&self) {
        if self.shared.shutdown.swap(true, Ordering::AcqRel) {
            return;
        }
        // Wake blocking `TcpListener::accept()` with a local dummy connection.
        let wake_addr = match self.bound_addr.ip() {
            IpAddr::V4(v4) if v4.is_unspecified() => {
                SocketAddr::from(([127, 0, 0, 1], self.bound_addr.port()))
            }
            IpAddr::V6(v6) if v6.is_unspecified() => {
                SocketAddr::from(([0, 0, 0, 0, 0, 0, 0, 1], self.bound_addr.port()))
            }
            _ => self.bound_addr,
        };
        let _ = TcpStream::connect_timeout(&wake_addr, Duration::from_millis(200));

        // Close all active rooms and sockets cleanly with code 1001 ("relay_shutdown").
        let (room_peers, stray_conns) = {
            let mut st = self.shared.state.lock().unwrap();
            let room_ids: Vec<String> = st.rooms.keys().cloned().collect();
            let mut peers = Vec::new();
            for id in room_ids {
                if let Some(pair) = self
                    .shared
                    .take_room_for_destroy(&mut st, &id, 1001, "relay_shutdown")
                {
                    peers.push(pair);
                }
            }
            let conns: Vec<Arc<ConnHandle>> = st.ws_conns.values().cloned().collect();
            (peers, conns)
        };
        for (pc, phone) in room_peers {
            pc.close_drop_data(1001, "relay_shutdown");
            if let Some(p) = phone {
                p.close_drop_data(1001, "relay_shutdown");
            }
        }
        for c in stray_conns {
            c.close_drop_data(1001, "relay_shutdown");
        }

        if let Some(h) = self.accept_handle.lock().unwrap().take() {
            let _ = h.join();
        }
        if let Some(h) = self.watchdog_handle.lock().unwrap().take() {
            let _ = h.join();
        }
    }
}

impl Drop for RelayServer {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn accept_loop(listener: TcpListener, shared: Arc<SharedRelay>) {
    loop {
        match listener.accept() {
            Ok((stream, peer_addr)) => {
                if shared.shutdown.load(Ordering::Acquire) {
                    let _ = stream.shutdown(Shutdown::Both);
                    break;
                }
                // Atomically reserve a socket slot BEFORE spawning a thread.
                let mut cur = shared.active_sockets.load(Ordering::Acquire);
                let reserved = loop {
                    if cur >= shared.cfg.max_sockets {
                        break false;
                    }
                    match shared.active_sockets.compare_exchange_weak(
                        cur,
                        cur + 1,
                        Ordering::AcqRel,
                        Ordering::Acquire,
                    ) {
                        Ok(_) => break true,
                        Err(actual) => cur = actual,
                    }
                };
                if !reserved {
                    shared.log("socket.limit_reached", "");
                    let _ = stream.set_nonblocking(true);
                    let mut s = stream;
                    let _ = s.write(
                        b"HTTP/1.1 503 Service Unavailable\r\n\
                          X-Content-Type-Options: nosniff\r\n\
                          Content-Security-Policy: default-src 'none'\r\n\
                          Cache-Control: no-store\r\n\
                          Connection: close\r\n\
                          \r\n\
                          Relay socket limit reached.",
                    );
                    continue;
                }

                let guard = SocketGuard {
                    shared: Arc::clone(&shared),
                };
                let conn_shared = Arc::clone(&shared);
                let spawn_res = thread::Builder::new()
                    .name("relay-conn".to_string())
                    .stack_size(512 * 1024)
                    .spawn(move || {
                        let _guard = guard;
                        handle_tcp_connection(stream, peer_addr, conn_shared);
                    });
                if spawn_res.is_err() {
                    shared.log("socket.thread_spawn_failed", "");
                }
            }
            Err(err) => {
                if shared.shutdown.load(Ordering::Acquire) {
                    break;
                }
                if err.kind() == io::ErrorKind::Interrupted {
                    continue;
                }
                thread::sleep(Duration::from_millis(20));
            }
        }
    }
}

fn watchdog_loop(shared: Arc<SharedRelay>) {
    let min_timer_ms = shared
        .cfg
        .idle_timeout_ms
        .min(shared.cfg.min_qr_ttl_ms)
        .max(40);
    let tick = Duration::from_millis((min_timer_ms / 4).clamp(15, 200));
    let mut last_sweep = Instant::now();

    while !shared.shutdown.load(Ordering::Acquire) {
        thread::sleep(tick);
        if shared.shutdown.load(Ordering::Acquire) {
            break;
        }
        let now = Instant::now();

        let mut hello_expired: Vec<Arc<ConnHandle>> = Vec::new();
        let mut rooms_to_close: Vec<(Arc<ConnHandle>, Option<Arc<ConnHandle>>, u16, &'static str)> =
            Vec::new();

        {
            let mut st = shared.state.lock().unwrap();

            // 1) Expire unauthenticated WebSocket connections (no REGISTER/JOIN in 10s).
            let expired_ids: Vec<u64> = st
                .unauthed
                .iter()
                .filter(|(_, c)| now >= c.hello_deadline)
                .map(|(id, _)| *id)
                .collect();
            for id in expired_ids {
                if let Some(c) = st.unauthed.remove(&id) {
                    hello_expired.push(c);
                }
            }

            // 2) Check room QR expiry, idle timeout, and max session lifetime.
            let mut due_rooms: Vec<(String, u16, &'static str, &'static str)> = Vec::new();
            for (room_id, room) in &st.rooms {
                if !room.locked && now >= room.qr_expiry {
                    due_rooms.push((room_id.clone(), 4410, "qr_expired", "room.qr_expired"));
                } else if now >= room.max_life_deadline {
                    due_rooms.push((
                        room_id.clone(),
                        4410,
                        "max_session_exceeded",
                        "room.max_lifetime",
                    ));
                } else if room.phone.is_some()
                    && room.idle_deadline.is_some_and(|deadline| now >= deadline)
                {
                    due_rooms.push((room_id.clone(), 4408, "idle_timeout", "room.idle_timeout"));
                }
            }
            for (room_id, code, reason, log_event) in due_rooms {
                let prefix = &room_id[..8.min(room_id.len())];
                shared.log(log_event, &format!("\"roomPrefix\":{}", json_quote(prefix)));
                if let Some((pc, phone)) =
                    shared.take_room_for_destroy(&mut st, &room_id, code, reason)
                {
                    rooms_to_close.push((pc, phone, code, reason));
                }
            }

            // 3) Periodic rate-limiter sweep every 60s.
            if now.saturating_duration_since(last_sweep) >= Duration::from_secs(60) {
                st.join_ip_limiter.sweep(now);
                st.join_room_limiter.sweep(now);
                st.register_ip_limiter.sweep(now);
                last_sweep = now;
            }
        }

        for c in hello_expired {
            c.close(4408, "Registration timeout");
        }
        for (pc, phone, code, reason) in rooms_to_close {
            pc.close(code, reason);
            if let Some(p) = phone {
                p.close(code, reason);
            }
        }
    }
}

fn handle_tcp_connection(mut stream: TcpStream, peer_addr: SocketAddr, shared: Arc<SharedRelay>) {
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let req = match read_http_request(&mut stream) {
        Ok(r) => r,
        Err(HttpReadError::TooLarge) => {
            let _ = stream.write_all(
                b"HTTP/1.1 431 Request Header Fields Too Large\r\n\
                  X-Content-Type-Options: nosniff\r\n\
                  Content-Security-Policy: default-src 'none'\r\n\
                  Cache-Control: no-store\r\n\
                  Connection: close\r\n\r\n",
            );
            return;
        }
        Err(HttpReadError::Malformed) => {
            let _ = stream.write_all(
                b"HTTP/1.1 400 Bad Request\r\n\
                  X-Content-Type-Options: nosniff\r\n\
                  Content-Security-Policy: default-src 'none'\r\n\
                  Cache-Control: no-store\r\n\
                  Connection: close\r\n\r\n",
            );
            return;
        }
        Err(HttpReadError::Eof | HttpReadError::Io(_)) => return,
    };

    // Plain HTTP requests: ONLY GET /health JSON; NEVER serve HTML or JS.
    if !is_upgrade_attempt(&req) {
        if req.method == "GET" && req.path == "/health" {
            let rooms_count = shared.state.lock().unwrap().rooms.len();
            let body = format!(
                "{{\"ok\":true,\"service\":\"airbridge-relay\",\"version\":\"{RELAY_VERSION}\",\"rooms\":{rooms_count}}}"
            );
            let resp = format!(
                "HTTP/1.1 200 OK\r\n\
                 Content-Type: application/json; charset=utf-8\r\n\
                 Content-Length: {}\r\n\
                 X-Content-Type-Options: nosniff\r\n\
                 Content-Security-Policy: default-src 'none'\r\n\
                 Cache-Control: no-store\r\n\
                 Connection: close\r\n\
                 \r\n\
                 {body}",
                body.len()
            );
            let _ = stream.write_all(resp.as_bytes());
        } else {
            let body = "AirBridge relay accepts WebSocket connections only.";
            let resp = format!(
                "HTTP/1.1 404 Not Found\r\n\
                 Content-Type: text/plain; charset=utf-8\r\n\
                 Content-Length: {}\r\n\
                 X-Content-Type-Options: nosniff\r\n\
                 Content-Security-Policy: default-src 'none'\r\n\
                 Cache-Control: no-store\r\n\
                 Connection: close\r\n\
                 \r\n\
                 {body}",
                body.len()
            );
            let _ = stream.write_all(resp.as_bytes());
        }
        let _ = stream.flush();
        return;
    }

    // WebSocket Upgrade handshake.
    let upgrade_resp = match validate_ws_upgrade(&req) {
        Ok(resp) => resp,
        Err(_) => {
            let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
            let _ = stream.flush();
            return;
        }
    };
    if stream.write_all(upgrade_resp.as_bytes()).is_err() || stream.flush().is_err() {
        return;
    }

    let write_stream = match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(200)));

    let ip = extract_client_ip(&req.headers, peer_addr, shared.cfg.trust_proxy);
    let conn_id = shared.next_conn_id.fetch_add(1, Ordering::Relaxed);
    let conn = Arc::new(ConnHandle::new(conn_id, ip, &shared.cfg));

    {
        let mut st = shared.state.lock().unwrap();
        st.ws_conns.insert(conn_id, Arc::clone(&conn));
        st.unauthed.insert(conn_id, Arc::clone(&conn));
    }

    let writer_conn = Arc::clone(&conn);
    let writer_handle = match thread::Builder::new()
        .name(format!("relay-w-{conn_id}"))
        .stack_size(256 * 1024)
        .spawn(move || writer_loop(write_stream, writer_conn))
    {
        Ok(h) => h,
        Err(_) => {
            let mut st = shared.state.lock().unwrap();
            st.ws_conns.remove(&conn_id);
            st.unauthed.remove(&conn_id);
            return;
        }
    };

    let mut role: Option<Role> = None;
    let mut bound_room: Option<String> = None;
    let mut decoder = FrameDecoder::new(shared.cfg.max_frame_bytes, shared.cfg.max_control_bytes);
    if !req.head.is_empty() {
        decoder.push(&req.head);
    }

    // Heap-allocated read chunk (64 KiB) keeps thread stack minimal.
    let mut read_buf = vec![0u8; 64 * 1024];

    'read_loop: loop {
        // First drain any complete events already buffered (including pipelined head bytes).
        loop {
            if conn.is_closed() {
                break 'read_loop;
            }
            match decoder.next_event() {
                Ok(Some(event)) => {
                    if !dispatch_ws_event(event, &conn, &shared, &mut role, &mut bound_room) {
                        break 'read_loop;
                    }
                }
                Ok(None) => break,
                Err(err) => {
                    conn.close(err.close_code, err.reason);
                    break 'read_loop;
                }
            }
        }

        if conn.is_closed() || shared.shutdown.load(Ordering::Acquire) {
            break;
        }

        match stream.read(&mut read_buf) {
            Ok(0) => break,
            Ok(n) => decoder.push(&read_buf[..n]),
            Err(err)
                if err.kind() == io::ErrorKind::WouldBlock
                    || err.kind() == io::ErrorKind::TimedOut
                    || err.kind() == io::ErrorKind::Interrupted =>
            {
                continue;
            }
            Err(_) => {
                conn.mark_transport_dead();
                break;
            }
        }
    }

    // Ensure writer thread terminates cleanly.
    if !conn.is_closed() {
        conn.mark_transport_dead();
    }
    cleanup_connection(&conn, &shared, role, bound_room.as_deref());
    let _ = writer_handle.join();
}

fn writer_loop(mut stream: TcpStream, conn: Arc<ConnHandle>) {
    let _ = stream.set_nodelay(true);
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    loop {
        let item = {
            let mut q = conn.out_queue.lock().unwrap();
            while q.items.is_empty() && !q.closed {
                q = conn.not_empty.wait(q).unwrap();
            }
            match q.items.pop_front() {
                Some(OutItem::Data(bytes)) => {
                    q.queued_data_bytes = q.queued_data_bytes.saturating_sub(bytes.len());
                    q.queued_data_frames = q.queued_data_frames.saturating_sub(1);
                    conn.not_full.notify_one();
                    OutItem::Data(bytes)
                }
                Some(OutItem::Control(bytes)) => {
                    q.queued_control_bytes = q.queued_control_bytes.saturating_sub(bytes.len());
                    OutItem::Control(bytes)
                }
                Some(OutItem::Close(code, reason)) => OutItem::Close(code, reason),
                None => break,
            }
        };

        match item {
            OutItem::Data(bytes) | OutItem::Control(bytes) => {
                if stream.write_all(&bytes).is_err() {
                    conn.mark_transport_dead();
                    let _ = stream.shutdown(Shutdown::Both);
                    return;
                }
            }
            OutItem::Close(code, reason) => {
                let frame = build_close_frame(code, &reason);
                let _ = stream.write_all(&frame);
                let _ = stream.flush();
                // Clean TCP FIN so peer receives preceding ERROR + Close frames before EOF.
                let _ = stream.shutdown(Shutdown::Write);
                conn.mark_transport_dead();
                return;
            }
        }
    }
}

/// Returns `true` to keep reading, `false` if this connection should stop.
fn dispatch_ws_event(
    event: WsEvent,
    conn: &Arc<ConnHandle>,
    shared: &Arc<SharedRelay>,
    role: &mut Option<Role>,
    bound_room: &mut Option<String>,
) -> bool {
    match event {
        WsEvent::Ping(payload) => {
            conn.send_pong(&payload);
            true
        }
        WsEvent::Pong(_) => true,
        WsEvent::Close { code, .. } => {
            conn.close(code, "peer_close");
            false
        }
        WsEvent::Text(text) => handle_text_message(&text, conn, shared, role, bound_room),
        WsEvent::Binary(payload) => {
            handle_binary_message(payload, conn, shared, *role, bound_room.as_deref())
        }
    }
}

fn handle_text_message(
    text: &str,
    conn: &Arc<ConnHandle>,
    shared: &Arc<SharedRelay>,
    role: &mut Option<Role>,
    bound_room: &mut Option<String>,
) -> bool {
    let msg: JsonValue = match parse_json(text) {
        Ok(v) => v,
        Err(_) => {
            conn.send_error("BAD_JSON", "Khung điều khiển không hợp lệ");
            conn.close(1002, "Bad JSON");
            return false;
        }
    };
    let Some(msg_type) = msg.get_str("type") else {
        conn.close(1002, "Invalid control message");
        return false;
    };

    if msg_type == "PING" {
        if let Some(ref room_id) = bound_room {
            let mut st = shared.state.lock().unwrap();
            if let Some(room) = st.rooms.get_mut(room_id) {
                if room.phone.is_some() {
                    room.idle_deadline =
                        Some(Instant::now() + Duration::from_millis(shared.cfg.idle_timeout_ms));
                }
            }
        }
        conn.send_json_text("{\"type\":\"PONG\"}");
        return true;
    }

    if role.is_none() {
        match msg_type {
            "REGISTER" => return handle_register(&msg, conn, shared, role, bound_room),
            "JOIN" => return handle_join(&msg, conn, shared, role, bound_room),
            _ => {
                conn.send_error("EXPECTED_INIT", "Cần gửi REGISTER hoặc JOIN trước");
                conn.close(4400, "Expected REGISTER or JOIN");
                return false;
            }
        }
    }

    // Post-REGISTER PC control commands: LOCK_ROOM / REJECT_PEER.
    if *role == Some(Role::Pc) {
        if let Some(ref room_id) = bound_room {
            if msg_type == "LOCK_ROOM" {
                let mut st = shared.state.lock().unwrap();
                if let Some(room) = st.rooms.get_mut(room_id) {
                    room.locked = true;
                    let prefix = &room.id[..8];
                    shared.log("room.locked", &format!("\"roomPrefix\":{}", json_quote(prefix)));
                }
                return true;
            }
            if msg_type == "REJECT_PEER" {
                let rejected = {
                    let mut st = shared.state.lock().unwrap();
                    if let Some(room) = st.rooms.get_mut(room_id) {
                        if !room.locked {
                            room.idle_deadline = None;
                            room.phone.take()
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                };
                if let Some(bad_peer) = rejected {
                    if !bad_peer.is_closed() {
                        bad_peer.send_error(
                            "HANDSHAKE_REJECTED",
                            "Xác thực mã hóa đầu-cuối thất bại",
                        );
                        bad_peer.close(4403, "Handshake rejected");
                    }
                }
                return true;
            }
        }
    }

    true
}

fn handle_register(
    msg: &JsonValue,
    conn: &Arc<ConnHandle>,
    shared: &Arc<SharedRelay>,
    role: &mut Option<Role>,
    bound_room: &mut Option<String>,
) -> bool {
    let now = Instant::now();
    let auth = msg.get_str("auth").unwrap_or("");
    let room_id = msg.get_str("room").unwrap_or("").trim();

    let mut st = shared.state.lock().unwrap();
    if st.register_ip_limiter.is_limited(&conn.ip, now) {
        drop(st);
        conn.send_error("RATE_LIMITED", "Thử đăng ký quá nhiều lần");
        conn.close(4429, "Rate limited");
        return false;
    }
    if !timing_safe_token_equal(&shared.cfg.register_token_hash, auth) {
        st.register_ip_limiter.hit(&conn.ip, now);
        drop(st);
        shared.log(
            "register.unauthorized",
            &format!("\"ip\":{}", json_quote(&conn.ip)),
        );
        conn.send_error("UNAUTHORIZED", "Sai mã xác thực đăng ký phòng của relay");
        conn.close(4401, "Unauthorized");
        return false;
    }
    if !is_valid_room_id(room_id) {
        drop(st);
        conn.send_error("BAD_ROOM", "Mã phòng phải là 128-bit hex (32 ký tự)");
        conn.close(4400, "Bad room");
        return false;
    }
    if st.rooms.contains_key(room_id) {
        drop(st);
        conn.send_error("ROOM_EXISTS", "Phòng đã tồn tại");
        conn.close(4409, "Room exists");
        return false;
    }
    if st.rooms.len() >= shared.cfg.max_rooms {
        drop(st);
        conn.send_error("RELAY_FULL", "Relay đang đạt giới hạn số phòng");
        conn.close(4429, "Relay full");
        return false;
    }

    let now_ms = unix_epoch_ms();
    let req_exp = msg
        .get_f64("expiresAt")
        .unwrap_or(now_ms as f64 + 600_000.0);
    let requested_ttl = (req_exp - now_ms as f64).round();
    let ttl_ms = requested_ttl.clamp(
        shared.cfg.min_qr_ttl_ms as f64,
        shared.cfg.max_qr_ttl_ms as f64,
    ) as u64;
    let expires_at_ms = now_ms.saturating_add(ttl_ms);

    let room = Room {
        id: room_id.to_string(),
        pc: Arc::clone(conn),
        phone: None,
        locked: false,
        expires_at_ms,
        qr_expiry: now + Duration::from_millis(ttl_ms),
        idle_deadline: None,
        max_life_deadline: now + Duration::from_millis(shared.cfg.max_session_ms),
        bytes_relayed: 0,
        frames_relayed: 0,
    };

    st.unauthed.remove(&conn.id);
    st.rooms.insert(room_id.to_string(), room);
    drop(st);

    *role = Some(Role::Pc);
    *bound_room = Some(room_id.to_string());

    shared.log(
        "room.registered",
        &format!(
            "\"roomPrefix\":{},\"ttlMs\":{ttl_ms}",
            json_quote(&room_id[..8])
        ),
    );
    let resp = format!(
        "{{\"type\":\"REGISTERED\",\"room\":{},\"expiresAt\":{expires_at_ms},\"maxFrameBytes\":{},\"maxSessionBytes\":{},\"idleTimeoutMs\":{},\"maxSessionMs\":{}}}",
        json_quote(room_id),
        shared.cfg.max_frame_bytes,
        shared.cfg.max_session_bytes,
        shared.cfg.idle_timeout_ms,
        shared.cfg.max_session_ms
    );
    conn.send_json_text(&resp);
    true
}

fn handle_join(
    msg: &JsonValue,
    conn: &Arc<ConnHandle>,
    shared: &Arc<SharedRelay>,
    role: &mut Option<Role>,
    bound_room: &mut Option<String>,
) -> bool {
    let now = Instant::now();
    let now_ms = unix_epoch_ms();
    let room_id = msg.get_str("room").unwrap_or("").trim();

    let mut expired_peers: Option<(Arc<ConnHandle>, Option<Arc<ConnHandle>>)> = None;
    let pc_to_notify: Arc<ConnHandle>;

    {
        let mut st = shared.state.lock().unwrap();
        if st.join_ip_limiter.is_limited(&conn.ip, now) {
            drop(st);
            shared.log(
                "join.rate_limited_ip",
                &format!("\"ip\":{}", json_quote(&conn.ip)),
            );
            conn.send_error(
                "RATE_LIMITED",
                "Quá nhiều lần thử kết nối phòng từ IP này, vui lòng chờ",
            );
            conn.close(4429, "Rate limited IP");
            return false;
        }
        if !is_valid_room_id(room_id) {
            st.join_ip_limiter.hit(&conn.ip, now);
            drop(st);
            conn.send_error("BAD_ROOM", "Mã phòng không hợp lệ");
            conn.close(4400, "Bad room");
            return false;
        }
        if !st.join_room_limiter.hit(room_id, now) {
            st.join_ip_limiter.hit(&conn.ip, now);
            drop(st);
            shared.log(
                "join.rate_limited_room",
                &format!("\"roomPrefix\":{}", json_quote(&room_id[..8])),
            );
            conn.send_error("RATE_LIMITED", "Phòng nhận quá nhiều lượt kết nối thử");
            conn.close(4429, "Rate limited room");
            return false;
        }

        let room_status = match st.rooms.get(room_id) {
            None => Err(("ROOM_NOT_FOUND", "Phòng không tồn tại hoặc đã hết hạn", 4404, "Room not found")),
            Some(r) if r.pc.is_closed() => {
                Err(("ROOM_NOT_FOUND", "Phòng không tồn tại hoặc đã hết hạn", 4404, "Room not found"))
            }
            Some(r) if r.locked => {
                Err(("ROOM_USED", "Mã QR này đã được sử dụng cho một phiên khác", 4409, "Room already locked"))
            }
            Some(r) if now >= r.qr_expiry || now_ms > r.expires_at_ms => {
                Err(("ROOM_EXPIRED", "Mã QR đã hết hạn", 4410, "Room expired"))
            }
            Some(r) if r.phone.as_ref().is_some_and(|p| !p.is_closed()) => {
                Err(("ROOM_BUSY", "Phòng hiện đã có một thiết bị đang kết nối", 4409, "Room busy"))
            }
            Some(_) => Ok(()),
        };

        if let Err((code, message, ws_code, ws_reason)) = room_status {
            st.join_ip_limiter.hit(&conn.ip, now);
            if code == "ROOM_EXPIRED" {
                expired_peers =
                    shared.take_room_for_destroy(&mut st, room_id, 4410, "qr_expired");
            }
            drop(st);
            if let Some((pc, phone)) = expired_peers {
                pc.close(4410, "qr_expired");
                if let Some(p) = phone {
                    p.close(4410, "qr_expired");
                }
            }
            conn.send_error(code, message);
            conn.close(ws_code, ws_reason);
            return false;
        }

        let room = st.rooms.get_mut(room_id).unwrap();
        room.phone = Some(Arc::clone(conn));
        room.idle_deadline = Some(now + Duration::from_millis(shared.cfg.idle_timeout_ms));
        pc_to_notify = Arc::clone(&room.pc);
        st.unauthed.remove(&conn.id);
    }

    *role = Some(Role::Phone);
    *bound_room = Some(room_id.to_string());

    shared.log(
        "room.peer_joined",
        &format!("\"roomPrefix\":{}", json_quote(&room_id[..8])),
    );
    let joined_msg = format!(
        "{{\"type\":\"JOINED\",\"room\":{},\"maxFrameBytes\":{},\"idleTimeoutMs\":{}}}",
        json_quote(room_id),
        shared.cfg.max_frame_bytes,
        shared.cfg.idle_timeout_ms
    );
    conn.send_json_text(&joined_msg);

    let peer_joined_msg = format!(
        "{{\"type\":\"PEER_JOINED\",\"room\":{}}}",
        json_quote(room_id)
    );
    pc_to_notify.send_json_text(&peer_joined_msg);
    true
}

fn handle_binary_message(
    payload: Vec<u8>,
    conn: &Arc<ConnHandle>,
    shared: &Arc<SharedRelay>,
    role: Option<Role>,
    bound_room: Option<&str>,
) -> bool {
    let (Some(r), Some(room_id)) = (role, bound_room) else {
        conn.close(4400, "Not joined");
        return false;
    };

    let payload_len = payload.len() as u64;
    let target: Arc<ConnHandle>;

    {
        let mut st = shared.state.lock().unwrap();
        let Some(room) = st.rooms.get_mut(room_id) else {
            drop(st);
            conn.close(4404, "Room gone");
            return false;
        };

        let maybe_target = match r {
            Role::Pc => room.phone.clone(),
            Role::Phone => Some(Arc::clone(&room.pc)),
        };
        let Some(t) = maybe_target.filter(|p| !p.is_closed()) else {
            drop(st);
            conn.send_error("NO_PEER", "Đầu kia chưa kết nối");
            return true;
        };

        if room.bytes_relayed.saturating_add(payload_len) > shared.cfg.max_session_bytes {
            let prefix = &room.id[..8];
            shared.log(
                "room.byte_limit",
                &format!("\"roomPrefix\":{}", json_quote(prefix)),
            );
            let peers =
                shared.take_room_for_destroy(&mut st, room_id, 4413, "session_byte_limit");
            drop(st);
            if let Some((pc, phone)) = peers {
                pc.send_error(
                    "SESSION_BYTE_LIMIT",
                    "Vượt giới hạn tổng dung lượng phiên của relay",
                );
                if let Some(ref p) = phone {
                    if !p.is_closed() {
                        p.send_error(
                            "SESSION_BYTE_LIMIT",
                            "Vượt giới hạn tổng dung lượng phiên của relay",
                        );
                    }
                }
                pc.close(4413, "session_byte_limit");
                if let Some(p) = phone {
                    p.close(4413, "session_byte_limit");
                }
            }
            return false;
        }

        room.bytes_relayed += payload_len;
        room.frames_relayed += 1;
        room.idle_deadline = Some(Instant::now() + Duration::from_millis(shared.cfg.idle_timeout_ms));
        target = t;
    }

    shared
        .total_bytes_relayed
        .fetch_add(payload_len, Ordering::Relaxed);
    shared.total_frames_relayed.fetch_add(1, Ordering::Relaxed);

    let ws_frame = build_server_frame(OP_BINARY, &payload);
    match target.send_binary_with_backpressure(ws_frame, &conn.closed) {
        SendBinaryResult::Sent => true,
        SendBinaryResult::Closed => true,
        SendBinaryResult::Overflow => {
            shared.log(
                "room.queue_overflow",
                &format!("\"roomPrefix\":{}", json_quote(&room_id[..8.min(room_id.len())])),
            );
            shared.destroy_room(room_id, 4429, "queue_overflow", true);
            false
        }
    }
}

fn cleanup_connection(
    conn: &Arc<ConnHandle>,
    shared: &Arc<SharedRelay>,
    role: Option<Role>,
    bound_room: Option<&str>,
) {
    let mut destroy_peers: Option<(Arc<ConnHandle>, Option<Arc<ConnHandle>>, u16, &'static str)> =
        None;
    let mut notify_pc_left: Option<Arc<ConnHandle>> = None;

    {
        let mut st = shared.state.lock().unwrap();
        st.ws_conns.remove(&conn.id);
        st.unauthed.remove(&conn.id);

        if let (Some(r), Some(room_id)) = (role, bound_room) {
            match r {
                Role::Pc => {
                    let is_owner = st
                        .rooms
                        .get(room_id)
                        .is_some_and(|room| room.pc.id == conn.id);
                    if is_owner {
                        if let Some((pc, phone)) = shared.take_room_for_destroy(
                            &mut st,
                            room_id,
                            4400,
                            "pc_disconnected",
                        ) {
                            destroy_peers = Some((pc, phone, 4400, "pc_disconnected"));
                        }
                    }
                }
                Role::Phone => {
                    let mut should_destroy_locked = false;
                    if let Some(room) = st.rooms.get_mut(room_id) {
                        if room.phone.as_ref().is_some_and(|p| p.id == conn.id) {
                            room.phone = None;
                            room.idle_deadline = None;
                            if !room.pc.is_closed() {
                                notify_pc_left = Some(Arc::clone(&room.pc));
                            }
                            if room.locked {
                                should_destroy_locked = true;
                            }
                        }
                    }
                    if should_destroy_locked {
                        if let Some((pc, phone)) = shared.take_room_for_destroy(
                            &mut st,
                            room_id,
                            1000,
                            "session_finished",
                        ) {
                            destroy_peers = Some((pc, phone, 1000, "session_finished"));
                        }
                    }
                }
            }
        }
    }

    if let Some(pc) = notify_pc_left {
        pc.send_json_text("{\"type\":\"PEER_LEFT\",\"reason\":\"peer_disconnected\"}");
    }
    if let Some((pc, phone, code, reason)) = destroy_peers {
        pc.close(code, reason);
        if let Some(p) = phone {
            p.close(code, reason);
        }
    }
}

pub fn is_valid_room_id(room: &str) -> bool {
    room.len() == 32
        && room
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn extract_client_ip(
    headers: &HashMap<String, String>,
    peer_addr: SocketAddr,
    trust_proxy: bool,
) -> String {
    if trust_proxy {
        if let Some(xff) = headers.get("x-forwarded-for") {
            if let Some(first) = xff.split(',').next().map(str::trim) {
                if !first.is_empty() {
                    return first.strip_prefix("::ffff:").unwrap_or(first).to_string();
                }
            }
        }
    }
    match peer_addr.ip() {
        IpAddr::V4(v4) => v4.to_string(),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                v4.to_string()
            } else {
                v6.to_string()
            }
        }
    }
}

fn unix_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn iso8601_utc_now() -> String {
    let dur = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    format_unix_utc_iso8601(dur.as_secs(), dur.subsec_millis())
}

/// Pure-std Gregorian UTC timestamp formatter (Howard Hinnant's civil-from-days algorithm).
fn format_unix_utc_iso8601(secs: u64, millis: u32) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let hour = rem / 3_600;
    let minute = (rem % 3_600) / 60;
    let second = rem % 60;

    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { y + 1 } else { y };

    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn room_id_validation_matches_regex() {
        assert!(is_valid_room_id("0123456789abcdef0123456789abcdef"));
        assert!(!is_valid_room_id("0123456789ABCDEF0123456789ABCDEF")); // uppercase rejected
        assert!(!is_valid_room_id("0123456789abcdef")); // too short
        assert!(!is_valid_room_id("0123456789abcdef0123456789abcdeg")); // non-hex
    }

    #[test]
    fn utc_iso8601_formatting() {
        assert_eq!(format_unix_utc_iso8601(0, 0), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            format_unix_utc_iso8601(1_700_000_000, 123),
            "2023-11-14T22:13:20.123Z"
        );
        assert_eq!(
            format_unix_utc_iso8601(1_709_164_800, 42),
            "2024-02-29T00:00:00.042Z"
        );
    }
}
