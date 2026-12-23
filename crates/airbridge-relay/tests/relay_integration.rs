//! End-to-end TCP/WebSocket integration tests for pure-std `airbridge-relay`.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use airbridge_relay::crypto::compute_ws_accept;
use airbridge_relay::json::parse_json;
use airbridge_relay::ws::{
    build_client_frame, build_server_frame, OP_BINARY, OP_CLOSE, OP_CONTINUATION, OP_PING, OP_PONG,
    OP_TEXT,
};
use airbridge_relay::{RelayConfig, RelayServer};

const TEST_TOKEN: &str = "airbridge-relay-secret-register-token-2026-xyz";
const ROOM_A: &str = "0123456789abcdef0123456789abcdef";
const ROOM_B: &str = "fedcba9876543210fedcba9876543210";

#[derive(Debug, PartialEq, Eq)]
enum ClientFrame {
    Text(String),
    Binary(Vec<u8>),
    Pong(Vec<u8>),
    Close(u16, String),
}

struct TestWsClient {
    stream: TcpStream,
    buf: Vec<u8>,
}

impl TestWsClient {
    fn connect(addr: SocketAddr, path: &str, extra_headers: &[(&str, &str)]) -> Self {
        let mut stream = TcpStream::connect(addr).expect("tcp connect");
        stream.set_nodelay(true).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        stream
            .set_write_timeout(Some(Duration::from_secs(5)))
            .unwrap();

        let key = "dGhlIHNhbXBsZSBub25jZQ==";
        let mut req = format!(
            "GET {path} HTTP/1.1\r\n\
             Host: 127.0.0.1\r\n\
             Upgrade: websocket\r\n\
             Connection: Upgrade\r\n\
             Sec-WebSocket-Key: {key}\r\n\
             Sec-WebSocket-Version: 13\r\n"
        );
        for (k, v) in extra_headers {
            req.push_str(&format!("{k}: {v}\r\n"));
        }
        req.push_str("\r\n");
        stream.write_all(req.as_bytes()).unwrap();
        stream.flush().unwrap();

        let mut buf = Vec::new();
        let mut tmp = [0u8; 1024];
        let end = loop {
            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                break pos;
            }
            let n = stream.read(&mut tmp).expect("read upgrade response");
            assert!(n > 0, "EOF before HTTP 101");
            buf.extend_from_slice(&tmp[..n]);
        };

        let header = std::str::from_utf8(&buf[..end]).unwrap();
        assert!(
            header.starts_with("HTTP/1.1 101 Switching Protocols\r\n"),
            "unexpected handshake: {header}"
        );
        let expected = format!("Sec-WebSocket-Accept: {}", compute_ws_accept(key));
        assert!(
            header.split("\r\n").any(|line| line == expected),
            "missing accept header: {header}"
        );

        let remaining = buf[end + 4..].to_vec();
        Self {
            stream,
            buf: remaining,
        }
    }

    fn send_text(&mut self, text: &str) {
        let frame = build_client_frame(true, OP_TEXT, text.as_bytes(), [0x11, 0x22, 0x33, 0x44]);
        self.stream.write_all(&frame).unwrap();
        self.stream.flush().unwrap();
    }

    fn send_binary(&mut self, data: &[u8]) {
        let frame = build_client_frame(true, OP_BINARY, data, [0x55, 0x66, 0x77, 0x88]);
        self.stream.write_all(&frame).unwrap();
        self.stream.flush().unwrap();
    }

    fn send_raw(&mut self, raw: &[u8]) {
        self.stream.write_all(raw).unwrap();
        self.stream.flush().unwrap();
    }

    fn send_close(&mut self, code: u16) {
        let frame = build_client_frame(true, OP_CLOSE, &code.to_be_bytes(), [0x99, 0xaa, 0xbb, 0xcc]);
        let _ = self.stream.write_all(&frame);
        let _ = self.stream.flush();
    }

    fn read_exact_buffered(&mut self, n: usize) -> Option<Vec<u8>> {
        let mut tmp = [0u8; 16 * 1024];
        while self.buf.len() < n {
            match self.stream.read(&mut tmp) {
                Ok(0) => return None,
                Ok(r) => self.buf.extend_from_slice(&tmp[..r]),
                Err(e) => panic!("read error waiting for {n} bytes: {e}"),
            }
        }
        let out = self.buf.drain(..n).collect();
        Some(out)
    }

    fn recv_frame(&mut self) -> Option<ClientFrame> {
        let hdr = self.read_exact_buffered(2)?;
        let opcode = hdr[0] & 0x0f;
        let masked = (hdr[1] & 0x80) != 0;
        assert!(!masked, "RFC 6455 violation: server frame must not be masked");
        let len_ind = hdr[1] & 0x7f;
        let len: usize = match len_ind {
            0..=125 => len_ind as usize,
            126 => {
                let ext = self.read_exact_buffered(2)?;
                u16::from_be_bytes([ext[0], ext[1]]) as usize
            }
            _ => {
                let ext = self.read_exact_buffered(8)?;
                u64::from_be_bytes([
                    ext[0], ext[1], ext[2], ext[3], ext[4], ext[5], ext[6], ext[7],
                ]) as usize
            }
        };
        let payload = self.read_exact_buffered(len)?;
        match opcode {
            OP_TEXT => Some(ClientFrame::Text(String::from_utf8(payload).unwrap())),
            OP_BINARY => Some(ClientFrame::Binary(payload)),
            OP_PONG => Some(ClientFrame::Pong(payload)),
            OP_CLOSE => {
                let code = if payload.len() >= 2 {
                    u16::from_be_bytes([payload[0], payload[1]])
                } else {
                    1000
                };
                let reason = if payload.len() > 2 {
                    String::from_utf8_lossy(&payload[2..]).into_owned()
                } else {
                    String::new()
                };
                Some(ClientFrame::Close(code, reason))
            }
            other => panic!("unexpected opcode from server: {other}"),
        }
    }
}

fn raw_http_request(addr: SocketAddr, req: &str) -> String {
    let mut s = TcpStream::connect(addr).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
    s.write_all(req.as_bytes()).unwrap();
    s.flush().unwrap();
    let mut resp = Vec::new();
    let _ = s.read_to_end(&mut resp);
    String::from_utf8_lossy(&resp).into_owned()
}

fn start_server(mut cfg: RelayConfig) -> (RelayServer, Arc<Mutex<Vec<String>>>) {
    cfg.host = "127.0.0.1".to_string();
    cfg.port = 0;
    cfg.register_token = TEST_TOKEN.to_string();
    let logs = Arc::new(Mutex::new(Vec::new()));
    let logs_cb = Arc::clone(&logs);
    cfg.logger = Some(Arc::new(move |line: &str| {
        logs_cb.lock().unwrap().push(line.to_string());
    }));
    let server = RelayServer::bind(cfg).expect("bind relay");
    (server, logs)
}

#[test]
fn http_health_and_no_html_or_js_and_bad_upgrade() {
    let (server, _logs) = start_server(RelayConfig::default());
    let addr = server.local_addr();

    let health = raw_http_request(addr, "GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
    assert!(health.starts_with("HTTP/1.1 200 OK\r\n"));
    assert!(health.contains("Content-Type: application/json; charset=utf-8"));
    assert!(health.contains("Content-Security-Policy: default-src 'none'"));
    assert!(health.contains("X-Content-Type-Options: nosniff"));
    assert!(health.contains("\"service\":\"airbridge-relay\""));
    assert!(health.contains("\"ok\":true"));

    for bad_path in ["/", "/remote.html", "/remote.js", "/index.html"] {
        let resp = raw_http_request(
            addr,
            &format!("GET {bad_path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"),
        );
        assert!(resp.starts_with("HTTP/1.1 404 Not Found\r\n"), "{bad_path}: {resp}");
        assert!(resp.contains("Content-Type: text/plain; charset=utf-8"));
        assert!(resp.contains("X-Content-Type-Options: nosniff"));
        assert!(!resp.contains("<script"));
    }

    // Invalid WebSocket Upgrade returns 400
    let bad_upg = raw_http_request(
        addr,
        "GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: invalid\r\nSec-WebSocket-Version: 13\r\n\r\n",
    );
    assert!(bad_upg.starts_with("HTTP/1.1 400 Bad Request\r\n"));
}

#[test]
fn handshake_ws_ping_pong_and_json_ping() {
    let (server, _logs) = start_server(RelayConfig::default());
    let mut c = TestWsClient::connect(server.local_addr(), "/ws", &[]);

    let ping = build_client_frame(true, OP_PING, b"keepalive", [1, 2, 3, 4]);
    c.send_raw(&ping);
    assert_eq!(c.recv_frame(), Some(ClientFrame::Pong(b"keepalive".to_vec())));

    c.send_text(r#"{"type":"PING"}"#);
    assert_eq!(
        c.recv_frame(),
        Some(ClientFrame::Text(r#"{"type":"PONG"}"#.to_string()))
    );
    c.send_close(1000);
}

#[test]
fn wrong_token_bad_room_and_rate_limits_blocked() {
    let mut cfg = RelayConfig::default();
    cfg.join_ip_fail_max = 3;
    cfg.join_room_max = 2;
    cfg.register_ip_fail_max = 2;
    cfg.trust_proxy = true;
    let (server, logs) = start_server(cfg);
    let addr = server.local_addr();

    // 1) REGISTER wrong token -> 4401 UNAUTHORIZED (twice -> 3rd gets 4429 RATE_LIMITED)
    for i in 0..3 {
        let mut ws = TestWsClient::connect(addr, "/ws", &[("X-Forwarded-For", "10.0.0.1")]);
        ws.send_text(&format!(
            r#"{{"type":"REGISTER","room":"{ROOM_A}","auth":"wrong-secret-attempt-{i}"}}"#
        ));
        let Some(ClientFrame::Text(err_txt)) = ws.recv_frame() else {
            panic!("expected error text");
        };
        let parsed = parse_json(&err_txt).unwrap();
        let Some(ClientFrame::Close(code, _)) = ws.recv_frame() else {
            panic!("expected close frame");
        };
        if i < 2 {
            assert_eq!(parsed.get_str("code"), Some("UNAUTHORIZED"));
            assert_eq!(code, 4401);
        } else {
            assert_eq!(parsed.get_str("code"), Some("RATE_LIMITED"));
            assert_eq!(code, 4429);
        }
    }

    // 2) JOIN nonexistent room -> 4404 ROOM_NOT_FOUND, 4th attempt from same IP -> 4429 RATE_LIMITED
    for i in 0..4 {
        let mut ws = TestWsClient::connect(addr, "/ws", &[("X-Forwarded-For", "10.0.0.2")]);
        ws.send_text(&format!(r#"{{"type":"JOIN","room":"{ROOM_B}"}}"#));
        let Some(ClientFrame::Text(err_txt)) = ws.recv_frame() else {
            panic!("expected error text");
        };
        let parsed = parse_json(&err_txt).unwrap();
        let Some(ClientFrame::Close(code, _)) = ws.recv_frame() else {
            panic!("expected close frame");
        };
        if i < 2 {
            // First 2 hits on ROOM_B hit ROOM_NOT_FOUND
            assert_eq!(parsed.get_str("code"), Some("ROOM_NOT_FOUND"));
            assert_eq!(code, 4404);
        } else {
            // 3rd hits join_room_max (2) -> RATE_LIMITED, 4th hits join_ip_fail_max (3) -> RATE_LIMITED
            assert_eq!(parsed.get_str("code"), Some("RATE_LIMITED"));
            assert_eq!(code, 4429);
        }
    }

    // 3) Per-room rate limit across distinct client IPs
    for (idx, ip) in ["10.0.1.1", "10.0.1.2", "10.0.1.3"].iter().enumerate() {
        let mut ws = TestWsClient::connect(addr, "/ws", &[("X-Forwarded-For", ip)]);
        ws.send_text(&format!(r#"{{"type":"JOIN","room":"{ROOM_A}"}}"#));
        let Some(ClientFrame::Text(err_txt)) = ws.recv_frame() else {
            panic!("expected error text");
        };
        let parsed = parse_json(&err_txt).unwrap();
        let Some(ClientFrame::Close(code, _)) = ws.recv_frame() else {
            panic!("expected close frame");
        };
        if idx < 2 {
            assert_eq!(parsed.get_str("code"), Some("ROOM_NOT_FOUND"));
            assert_eq!(code, 4404);
        } else {
            assert_eq!(parsed.get_str("code"), Some("RATE_LIMITED"));
            assert_eq!(code, 4429);
        }
    }

    // Verify no secret/auth tokens leaked into logs
    let all_logs = logs.lock().unwrap().join("\n");
    assert!(!all_logs.contains(TEST_TOKEN));
    assert!(!all_logs.contains("wrong-secret-attempt"));
}

#[test]
fn relay_two_clients_binary_intact_fragmented_and_lock_room() {
    let (server, logs) = start_server(RelayConfig::default());
    let addr = server.local_addr();

    let mut pc = TestWsClient::connect(addr, "/ws", &[]);
    pc.send_text(&format!(
        r#"{{"type":"REGISTER","room":"{ROOM_A}","auth":"{TEST_TOKEN}"}}"#
    ));
    let Some(ClientFrame::Text(reg_txt)) = pc.recv_frame() else {
        panic!("expected REGISTERED");
    };
    let reg = parse_json(&reg_txt).unwrap();
    assert_eq!(reg.get_str("type"), Some("REGISTERED"));
    assert_eq!(reg.get_str("room"), Some(ROOM_A));

    let mut phone = TestWsClient::connect(addr, "/ws", &[]);
    phone.send_text(&format!(r#"{{"type":"JOIN","room":"{ROOM_A}"}}"#));
    let Some(ClientFrame::Text(joined_txt)) = phone.recv_frame() else {
        panic!("expected JOINED");
    };
    assert_eq!(parse_json(&joined_txt).unwrap().get_str("type"), Some("JOINED"));

    let Some(ClientFrame::Text(peer_txt)) = pc.recv_frame() else {
        panic!("expected PEER_JOINED");
    };
    assert_eq!(
        parse_json(&peer_txt).unwrap().get_str("type"),
        Some("PEER_JOINED")
    );

    // Phone -> PC: 256 KiB binary ciphertext payload (includes canary that must never appear in logs)
    let mut big_payload = vec![0u8; 256 * 1024];
    let canary = b"SUPER-SECRET-BINARY-CANARY-998877";
    big_payload[..canary.len()].copy_from_slice(canary);
    for (i, byte) in big_payload.iter_mut().enumerate().skip(canary.len()) {
        *byte = ((i * 73 + 19) & 0xff) as u8;
    }
    phone.send_binary(&big_payload);
    assert_eq!(pc.recv_frame(), Some(ClientFrame::Binary(big_payload.clone())));

    // Phone -> PC: Fragmented binary frame with interleaved Ping
    let mask = [0xde, 0xad, 0xbe, 0xef];
    let part1 = b"fragment-one-";
    let part2 = b"fragment-two-";
    let part3 = b"fragment-three";
    phone.send_raw(&build_client_frame(false, OP_BINARY, part1, mask));
    phone.send_raw(&build_client_frame(true, OP_PING, b"mid", mask));
    phone.send_raw(&build_client_frame(false, OP_CONTINUATION, part2, mask));
    phone.send_raw(&build_client_frame(true, OP_CONTINUATION, part3, mask));

    assert_eq!(phone.recv_frame(), Some(ClientFrame::Pong(b"mid".to_vec())));
    let mut expected_frag = Vec::new();
    expected_frag.extend_from_slice(part1);
    expected_frag.extend_from_slice(part2);
    expected_frag.extend_from_slice(part3);
    assert_eq!(pc.recv_frame(), Some(ClientFrame::Binary(expected_frag)));

    // PC -> Phone binary ACK
    let ack = vec![0x02, 0x00, 0x00, 0x00, 0x01, 0xfe, 0xdc, 0xba];
    pc.send_binary(&ack);
    assert_eq!(phone.recv_frame(), Some(ClientFrame::Binary(ack)));

    // PC sends LOCK_ROOM -> 2nd phone cannot join (4409 ROOM_USED)
    pc.send_text(r#"{"type":"LOCK_ROOM"}"#);
    // Give PC's reader a brief moment to process LOCK_ROOM
    pc.send_text(r#"{"type":"PING"}"#);
    assert_eq!(
        pc.recv_frame(),
        Some(ClientFrame::Text(r#"{"type":"PONG"}"#.to_string()))
    );

    let mut intruder = TestWsClient::connect(addr, "/ws", &[]);
    intruder.send_text(&format!(r#"{{"type":"JOIN","room":"{ROOM_A}"}}"#));
    let Some(ClientFrame::Text(err_txt)) = intruder.recv_frame() else {
        panic!("expected ROOM_USED");
    };
    assert_eq!(
        parse_json(&err_txt).unwrap().get_str("code"),
        Some("ROOM_USED")
    );
    assert_eq!(
        intruder.recv_frame(),
        Some(ClientFrame::Close(4409, "Room already locked".to_string()))
    );

    // Locked phone disconnects -> PC receives PEER_LEFT and Close(1000)
    phone.send_close(1000);
    let Some(ClientFrame::Text(left_txt)) = pc.recv_frame() else {
        panic!("expected PEER_LEFT");
    };
    assert_eq!(
        parse_json(&left_txt).unwrap().get_str("type"),
        Some("PEER_LEFT")
    );
    let Some(ClientFrame::Close(close_code, _)) = pc.recv_frame() else {
        panic!("expected close after locked peer left");
    };
    assert_eq!(close_code, 1000);

    // Logs must never contain token, full room ID, or payload canary
    let joined_logs = logs.lock().unwrap().join("\n");
    assert!(!joined_logs.contains(TEST_TOKEN));
    assert!(!joined_logs.contains(ROOM_A));
    assert!(!joined_logs.contains("SUPER-SECRET-BINARY-CANARY"));
    assert!(joined_logs.contains("room.registered"));
    assert!(joined_logs.contains("room.locked"));
}

#[test]
fn reject_peer_does_not_burn_room() {
    let (server, _logs) = start_server(RelayConfig::default());
    let addr = server.local_addr();

    let mut pc = TestWsClient::connect(addr, "/ws", &[]);
    pc.send_text(&format!(
        r#"{{"type":"REGISTER","room":"{ROOM_A}","auth":"{TEST_TOKEN}"}}"#
    ));
    let _ = pc.recv_frame();

    let mut bad_phone = TestWsClient::connect(addr, "/ws", &[]);
    bad_phone.send_text(&format!(r#"{{"type":"JOIN","room":"{ROOM_A}"}}"#));
    let _ = bad_phone.recv_frame(); // JOINED
    let _ = pc.recv_frame(); // PEER_JOINED

    pc.send_text(r#"{"type":"REJECT_PEER"}"#);
    let Some(ClientFrame::Text(err)) = bad_phone.recv_frame() else {
        panic!("expected HANDSHAKE_REJECTED");
    };
    assert_eq!(
        parse_json(&err).unwrap().get_str("code"),
        Some("HANDSHAKE_REJECTED")
    );
    assert_eq!(
        bad_phone.recv_frame(),
        Some(ClientFrame::Close(4403, "Handshake rejected".to_string()))
    );

    // Real phone can still join the same room and exchange binary data
    let mut real_phone = TestWsClient::connect(addr, "/ws", &[]);
    real_phone.send_text(&format!(r#"{{"type":"JOIN","room":"{ROOM_A}"}}"#));
    let Some(ClientFrame::Text(joined)) = real_phone.recv_frame() else {
        panic!("expected JOINED");
    };
    assert_eq!(parse_json(&joined).unwrap().get_str("type"), Some("JOINED"));
    let _ = pc.recv_frame(); // PEER_JOINED

    real_phone.send_binary(b"ok-after-reject");
    assert_eq!(
        pc.recv_frame(),
        Some(ClientFrame::Binary(b"ok-after-reject".to_vec()))
    );
}

#[test]
fn frame_limit_unmasked_and_session_byte_limit_enforced() {
    let mut cfg = RelayConfig::default();
    cfg.max_frame_bytes = 2048;
    cfg.max_control_bytes = 256;
    cfg.max_session_bytes = 1024;
    let (server, _logs) = start_server(cfg);
    let addr = server.local_addr();

    // 1) Oversized binary frame (> 2048) -> Close 1009
    let mut ws1 = TestWsClient::connect(addr, "/ws", &[]);
    ws1.send_binary(&vec![0xaa; 2049]);
    let Some(ClientFrame::Close(code, _)) = ws1.recv_frame() else {
        panic!("expected 1009 close");
    };
    assert_eq!(code, 1009);

    // 2) Unmasked frame from client -> Close 1002
    let mut ws2 = TestWsClient::connect(addr, "/ws", &[]);
    ws2.send_raw(&build_server_frame(OP_TEXT, b"{\"type\":\"PING\"}"));
    let Some(ClientFrame::Close(code2, _)) = ws2.recv_frame() else {
        panic!("expected 1002 close");
    };
    assert_eq!(code2, 1002);

    // 3) Session byte limit (> 1024) -> ERROR SESSION_BYTE_LIMIT + Close 4413
    let mut pc = TestWsClient::connect(addr, "/ws", &[]);
    pc.send_text(&format!(
        r#"{{"type":"REGISTER","room":"{ROOM_A}","auth":"{TEST_TOKEN}"}}"#
    ));
    let _ = pc.recv_frame();
    let mut phone = TestWsClient::connect(addr, "/ws", &[]);
    phone.send_text(&format!(r#"{{"type":"JOIN","room":"{ROOM_A}"}}"#));
    let _ = phone.recv_frame();
    let _ = pc.recv_frame();

    phone.send_binary(&vec![0xbb; 1500]);
    let Some(ClientFrame::Text(err_txt)) = phone.recv_frame() else {
        panic!("expected SESSION_BYTE_LIMIT");
    };
    assert_eq!(
        parse_json(&err_txt).unwrap().get_str("code"),
        Some("SESSION_BYTE_LIMIT")
    );
    let Some(ClientFrame::Close(close_code, _)) = phone.recv_frame() else {
        panic!("expected 4413 close");
    };
    assert_eq!(close_code, 4413);
}

#[test]
fn idle_timeout_and_qr_expiry_and_socket_limit() {
    let mut cfg = RelayConfig::default();
    cfg.idle_timeout_ms = 250;
    cfg.min_qr_ttl_ms = 120;
    cfg.max_sockets = 2;
    let (server, _logs) = start_server(cfg);
    let addr = server.local_addr();

    // 1) Idle timeout closes both PC and phone with 4408
    let mut pc = TestWsClient::connect(addr, "/ws", &[]);
    pc.send_text(&format!(
        r#"{{"type":"REGISTER","room":"{ROOM_A}","auth":"{TEST_TOKEN}"}}"#
    ));
    let _ = pc.recv_frame();

    let mut phone = TestWsClient::connect(addr, "/ws", &[]);
    phone.send_text(&format!(r#"{{"type":"JOIN","room":"{ROOM_A}"}}"#));
    let _ = phone.recv_frame();
    let _ = pc.recv_frame();

    // 3rd socket exceeds max_sockets = 2 -> immediate 503
    let overflow_resp = raw_http_request(addr, "GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
    assert!(
        overflow_resp.starts_with("HTTP/1.1 503 Service Unavailable\r\n"),
        "expected 503, got: {overflow_resp}"
    );

    // Wait for idle timeout (250ms)
    let Some(ClientFrame::Close(pc_code, _)) = pc.recv_frame() else {
        panic!("expected pc idle close");
    };
    let Some(ClientFrame::Close(phone_code, _)) = phone.recv_frame() else {
        panic!("expected phone idle close");
    };
    assert_eq!(pc_code, 4408);
    assert_eq!(phone_code, 4408);
    drop(pc);
    drop(phone);

    // Wait briefly for socket slots to be released, then test QR expiry (4410)
    thread::sleep(Duration::from_millis(80));
    let mut pc2 = TestWsClient::connect(addr, "/ws", &[]);
    pc2.send_text(&format!(
        r#"{{"type":"REGISTER","room":"{ROOM_B}","auth":"{TEST_TOKEN}","expiresAt":1}}"#
    ));
    let _ = pc2.recv_frame(); // REGISTERED with clamped min_qr_ttl_ms = 120ms
    let Some(ClientFrame::Close(exp_code, _)) = pc2.recv_frame() else {
        panic!("expected qr expiry close");
    };
    assert_eq!(exp_code, 4410);
}

#[test]
fn room_limits_busy_exists_no_peer_and_hello_timeout() {
    let mut cfg = RelayConfig::default();
    cfg.max_rooms = 1;
    cfg.idle_timeout_ms = 250; // hello_timeout = min(10_000, 250) = 250ms
    let (server, _logs) = start_server(cfg);
    let addr = server.local_addr();

    // 1) Unauthenticated client that never sends REGISTER/JOIN -> 4408 Registration timeout
    let mut silent = TestWsClient::connect(addr, "/ws", &[]);
    let Some(ClientFrame::Close(silent_code, _)) = silent.recv_frame() else {
        panic!("expected hello timeout close");
    };
    assert_eq!(silent_code, 4408);

    // 2) Register ROOM_A
    let mut pc = TestWsClient::connect(addr, "/ws", &[]);
    pc.send_text(&format!(
        r#"{{"type":"REGISTER","room":"{ROOM_A}","auth":"{TEST_TOKEN}"}}"#
    ));
    let _ = pc.recv_frame();

    // Binary before phone joins -> NO_PEER error (connection stays alive)
    pc.send_binary(b"nobody-here");
    let Some(ClientFrame::Text(no_peer)) = pc.recv_frame() else {
        panic!("expected NO_PEER");
    };
    assert_eq!(
        parse_json(&no_peer).unwrap().get_str("code"),
        Some("NO_PEER")
    );

    // Duplicate ROOM_A -> 4409 ROOM_EXISTS
    let mut dup_pc = TestWsClient::connect(addr, "/ws", &[]);
    dup_pc.send_text(&format!(
        r#"{{"type":"REGISTER","room":"{ROOM_A}","auth":"{TEST_TOKEN}"}}"#
    ));
    let Some(ClientFrame::Text(dup_err)) = dup_pc.recv_frame() else {
        panic!("expected ROOM_EXISTS");
    };
    assert_eq!(
        parse_json(&dup_err).unwrap().get_str("code"),
        Some("ROOM_EXISTS")
    );
    assert_eq!(
        dup_pc.recv_frame(),
        Some(ClientFrame::Close(4409, "Room exists".to_string()))
    );

    // Second room exceeds max_rooms = 1 -> 4429 RELAY_FULL
    let mut pc_full = TestWsClient::connect(addr, "/ws", &[]);
    pc_full.send_text(&format!(
        r#"{{"type":"REGISTER","room":"{ROOM_B}","auth":"{TEST_TOKEN}"}}"#
    ));
    let Some(ClientFrame::Text(full_err)) = pc_full.recv_frame() else {
        panic!("expected RELAY_FULL");
    };
    assert_eq!(
        parse_json(&full_err).unwrap().get_str("code"),
        Some("RELAY_FULL")
    );
    assert_eq!(
        pc_full.recv_frame(),
        Some(ClientFrame::Close(4429, "Relay full".to_string()))
    );

    // Phone 1 joins, Phone 2 gets 4409 ROOM_BUSY
    let mut phone1 = TestWsClient::connect(addr, "/ws", &[]);
    phone1.send_text(&format!(r#"{{"type":"JOIN","room":"{ROOM_A}"}}"#));
    let _ = phone1.recv_frame();
    let _ = pc.recv_frame();

    let mut phone2 = TestWsClient::connect(addr, "/ws", &[]);
    phone2.send_text(&format!(r#"{{"type":"JOIN","room":"{ROOM_A}"}}"#));
    let Some(ClientFrame::Text(busy_err)) = phone2.recv_frame() else {
        panic!("expected ROOM_BUSY");
    };
    assert_eq!(
        parse_json(&busy_err).unwrap().get_str("code"),
        Some("ROOM_BUSY")
    );
    assert_eq!(
        phone2.recv_frame(),
        Some(ClientFrame::Close(4409, "Room busy".to_string()))
    );
}

#[test]
fn cli_binary_rejects_missing_token_and_tls_env_and_serves_health() {
    use std::process::{Command, Stdio};

    let bin = env!("CARGO_BIN_EXE_airbridge-relay");

    // 1) Missing token exits non-zero
    let out_missing = Command::new(bin)
        .env_remove("RELAY_REGISTER_TOKEN")
        .env_remove("RELAY_TLS_CERT")
        .env_remove("RELAY_TLS_KEY")
        .output()
        .expect("run bin without token");
    assert!(!out_missing.status.success());

    // 2) Setting RELAY_TLS_CERT fails closed with clear reverse-proxy message
    let out_tls = Command::new(bin)
        .env("RELAY_REGISTER_TOKEN", TEST_TOKEN)
        .env("RELAY_TLS_CERT", "/tmp/fake.crt")
        .output()
        .expect("run bin with tls env");
    assert!(!out_tls.status.success());
    let stderr_tls = String::from_utf8_lossy(&out_tls.stderr);
    assert!(stderr_tls.contains("reverse proxy"));
    assert!(!stderr_tls.contains(TEST_TOKEN));

    // 3) Valid start serves /health and never prints secret token to stdout/stderr
    let port = 19810 + (std::process::id() as u16 % 500);
    let mut child = Command::new(bin)
        .env("RELAY_HOST", "127.0.0.1")
        .env("RELAY_PORT", port.to_string())
        .env("RELAY_REGISTER_TOKEN", TEST_TOKEN)
        .env_remove("RELAY_TLS_CERT")
        .env_remove("RELAY_TLS_KEY")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn relay binary");

    let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    let mut healthy = false;
    for _ in 0..40 {
        if TcpStream::connect_timeout(&addr, Duration::from_millis(100)).is_ok() {
            let resp = raw_http_request(addr, "GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
            if resp.contains("\"ok\":true") && resp.contains("\"service\":\"airbridge-relay\"") {
                healthy = true;
                break;
            }
        }
        thread::sleep(Duration::from_millis(50));
    }
    let _ = child.kill();
    let output = child.wait_with_output().unwrap();
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(healthy, "CLI binary failed health check; stderr={stderr}");
    assert!(!stdout.contains(TEST_TOKEN), "stdout leaked token");
    assert!(!stderr.contains(TEST_TOKEN), "stderr leaked token");
}

#[test]
fn queue_overflow_pc_disconnect_and_graceful_shutdown() {
    // 1) Queue overflow (single frame > max_queue_bytes) -> 4429 queue_overflow
    let mut cfg = RelayConfig::default();
    cfg.max_frame_bytes = 64 * 1024;
    cfg.max_queue_bytes = 512;
    cfg.max_queue_frames = 2;
    cfg.backpressure_wait_ms = 100;
    let (server, _logs) = start_server(cfg);
    let addr = server.local_addr();

    let mut pc = TestWsClient::connect(addr, "/ws", &[]);
    pc.send_text(&format!(
        r#"{{"type":"REGISTER","room":"{ROOM_A}","auth":"{TEST_TOKEN}"}}"#
    ));
    let _ = pc.recv_frame();
    let mut phone = TestWsClient::connect(addr, "/ws", &[]);
    phone.send_text(&format!(r#"{{"type":"JOIN","room":"{ROOM_A}"}}"#));
    let _ = phone.recv_frame();
    let _ = pc.recv_frame();

    phone.send_binary(&vec![0x42; 1024]);
    let Some(ClientFrame::Close(overflow_code, _)) = phone.recv_frame() else {
        panic!("expected 4429 close on queue overflow");
    };
    assert_eq!(overflow_code, 4429);
    server.shutdown();

    // 2) PC disconnect closes phone with 4400, and server.shutdown() closes open clients with 1001
    let (server2, _logs2) = start_server(RelayConfig::default());
    let addr2 = server2.local_addr();

    let mut pc2 = TestWsClient::connect(addr2, "/ws", &[]);
    pc2.send_text(&format!(
        r#"{{"type":"REGISTER","room":"{ROOM_A}","auth":"{TEST_TOKEN}"}}"#
    ));
    let _ = pc2.recv_frame();
    let mut phone2 = TestWsClient::connect(addr2, "/ws", &[]);
    phone2.send_text(&format!(r#"{{"type":"JOIN","room":"{ROOM_A}"}}"#));
    let _ = phone2.recv_frame();
    let _ = pc2.recv_frame();

    pc2.send_close(1000);
    let Some(ClientFrame::Close(phone_close_code, _)) = phone2.recv_frame() else {
        panic!("expected 4400 when PC disconnects");
    };
    assert_eq!(phone_close_code, 4400);

    // Server shutdown sends 1001 to connected clients
    let mut pc3 = TestWsClient::connect(addr2, "/ws", &[]);
    pc3.send_text(&format!(
        r#"{{"type":"REGISTER","room":"{ROOM_B}","auth":"{TEST_TOKEN}"}}"#
    ));
    let _ = pc3.recv_frame();
    server2.shutdown();
    let Some(ClientFrame::Close(shutdown_code, _)) = pc3.recv_frame() else {
        panic!("expected 1001 on shutdown");
    };
    assert_eq!(shutdown_code, 1001);
}
