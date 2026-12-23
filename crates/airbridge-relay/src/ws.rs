//! Pure-std RFC 6455 WebSocket HTTP Upgrade & framing implementation.
//!
//! Server -> client frames are NEVER masked (RFC 6455 §5.1).
//! Client -> server frames MUST be masked (RFC 6455 §5.1).
//! Supports fragmentation, interleaved control frames (Ping/Pong/Close),
//! strict payload limits, and UTF-8 validation on text frames.

use std::collections::HashMap;
use std::io::{self, Read};

use crate::crypto::compute_ws_accept;

pub const OP_CONTINUATION: u8 = 0x0;
pub const OP_TEXT: u8 = 0x1;
pub const OP_BINARY: u8 = 0x2;
pub const OP_CLOSE: u8 = 0x8;
pub const OP_PING: u8 = 0x9;
pub const OP_PONG: u8 = 0xA;

pub const MAX_HTTP_HEADER_BYTES: usize = 8 * 1024;

#[derive(Debug)]
pub struct HttpRequest {
    pub method: String,
    pub path: String,
    pub headers: HashMap<String, String>,
    /// Any bytes read past `\r\n\r\n` (e.g., pipelined WebSocket frames).
    pub head: Vec<u8>,
}

#[derive(Debug)]
pub enum HttpReadError {
    Io(io::Error),
    TooLarge,
    Malformed,
    Eof,
}

impl From<io::Error> for HttpReadError {
    fn from(err: io::Error) -> Self {
        HttpReadError::Io(err)
    }
}

/// Read an HTTP/1.x request head (bounded to `MAX_HTTP_HEADER_BYTES`).
pub fn read_http_request<R: Read>(reader: &mut R) -> Result<HttpRequest, HttpReadError> {
    let mut buf = Vec::with_capacity(1024);
    let mut tmp = [0u8; 1024];
    let header_end = loop {
        if let Some(idx) = find_header_end(&buf) {
            break idx;
        }
        if buf.len() >= MAX_HTTP_HEADER_BYTES {
            return Err(HttpReadError::TooLarge);
        }
        let max_read = (MAX_HTTP_HEADER_BYTES - buf.len()).min(tmp.len());
        let n = reader.read(&mut tmp[..max_read])?;
        if n == 0 {
            return Err(HttpReadError::Eof);
        }
        buf.extend_from_slice(&tmp[..n]);
    };

    let head = buf[header_end + 4..].to_vec();
    let header_str = std::str::from_utf8(&buf[..header_end]).map_err(|_| HttpReadError::Malformed)?;
    let mut lines = header_str.split("\r\n");
    let request_line = lines.next().ok_or(HttpReadError::Malformed)?;
    let mut parts = request_line.split(' ');
    let method = parts.next().ok_or(HttpReadError::Malformed)?;
    let target = parts.next().ok_or(HttpReadError::Malformed)?;
    let version = parts.next().ok_or(HttpReadError::Malformed)?;
    if parts.next().is_some()
        || method.is_empty()
        || target.is_empty()
        || !version.starts_with("HTTP/1.")
    {
        return Err(HttpReadError::Malformed);
    }

    let path = target.split('?').next().unwrap_or("/").to_string();
    let mut headers: HashMap<String, String> = HashMap::new();
    for line in lines {
        if line.is_empty() {
            continue;
        }
        let (name, value) = line.split_once(':').ok_or(HttpReadError::Malformed)?;
        let key = name.trim().to_ascii_lowercase();
        if key.is_empty() {
            return Err(HttpReadError::Malformed);
        }
        let val = value.trim();
        headers
            .entry(key)
            .and_modify(|existing| {
                existing.push_str(", ");
                existing.push_str(val);
            })
            .or_insert_with(|| val.to_string());
    }

    Ok(HttpRequest {
        method: method.to_string(),
        path,
        headers,
        head,
    })
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

/// Validates RFC 6455 Sec-WebSocket-Key (16 random bytes base64-encoded: 22 chars + `==`).
pub fn is_valid_ws_key(key: &str) -> bool {
    let b = key.as_bytes();
    if b.len() != 24 || &b[22..24] != b"==" {
        return false;
    }
    b[..22]
        .iter()
        .all(|c| c.is_ascii_alphanumeric() || *c == b'+' || *c == b'/')
}

/// Check if an HTTP request is a WebSocket upgrade attempt (has an `Upgrade` header).
pub fn is_upgrade_attempt(req: &HttpRequest) -> bool {
    req.headers.contains_key("upgrade")
}

/// Validate a WebSocket upgrade request and return the `101 Switching Protocols` response bytes.
pub fn validate_ws_upgrade(req: &HttpRequest) -> Result<String, &'static str> {
    if req.method != "GET" {
        return Err("WebSocket upgrade must use GET");
    }
    if req.path != "/" && req.path != "/ws" {
        return Err("Unsupported WebSocket path");
    }
    let upgrade = req
        .headers
        .get("upgrade")
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();
    let connection = req
        .headers
        .get("connection")
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let has_upgrade_token = connection
        .split(',')
        .any(|tok| tok.trim() == "upgrade");
    let version = req
        .headers
        .get("sec-websocket-version")
        .map(|s| s.trim())
        .unwrap_or("");
    let ws_key = req
        .headers
        .get("sec-websocket-key")
        .map(|s| s.trim())
        .unwrap_or("");

    if upgrade != "websocket"
        || !has_upgrade_token
        || version != "13"
        || !is_valid_ws_key(ws_key)
    {
        return Err("Invalid WebSocket upgrade headers");
    }

    let accept = compute_ws_accept(ws_key);
    Ok(format!(
        "HTTP/1.1 101 Switching Protocols\r\n\
         Upgrade: websocket\r\n\
         Connection: Upgrade\r\n\
         Sec-WebSocket-Accept: {accept}\r\n\
         \r\n"
    ))
}

/// XOR-mask/unmask `data` in-place using a 4-byte RFC 6455 masking key.
pub fn apply_mask(data: &mut [u8], mask: [u8; 4]) {
    let mask_u32 = u32::from_ne_bytes(mask);
    let mut chunks = data.chunks_exact_mut(4);
    for chunk in &mut chunks {
        let v = u32::from_ne_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
        let x = (v ^ mask_u32).to_ne_bytes();
        chunk.copy_from_slice(&x);
    }
    for (i, b) in chunks.into_remainder().iter_mut().enumerate() {
        *b ^= mask[i];
    }
}

/// Build an unmasked RFC 6455 server -> client frame (`FIN = 1`, `MASK = 0`).
pub fn build_server_frame(opcode: u8, payload: &[u8]) -> Vec<u8> {
    let len = payload.len();
    let header_len = if len < 126 {
        2
    } else if len < 65_536 {
        4
    } else {
        10
    };
    let mut out = Vec::with_capacity(header_len + len);
    out.push(0x80 | (opcode & 0x0f));
    if len < 126 {
        out.push(len as u8);
    } else if len < 65_536 {
        out.push(126);
        out.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        out.push(127);
        out.extend_from_slice(&(len as u64).to_be_bytes());
    }
    out.extend_from_slice(payload);
    out
}

/// Build a server -> client Close frame with status code and UTF-8 reason (capped <= 100 bytes).
pub fn build_close_frame(code: u16, reason: &str) -> Vec<u8> {
    let reason_bytes = truncate_utf8(reason, 100).as_bytes();
    let mut payload = Vec::with_capacity(2 + reason_bytes.len());
    payload.extend_from_slice(&code.to_be_bytes());
    payload.extend_from_slice(reason_bytes);
    build_server_frame(OP_CLOSE, &payload)
}

fn truncate_utf8(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

/// Build a masked client -> server frame (used in tests and frame roundtrip verification).
pub fn build_client_frame(fin: bool, opcode: u8, payload: &[u8], mask: [u8; 4]) -> Vec<u8> {
    let len = payload.len();
    let header_len = if len < 126 {
        2
    } else if len < 65_536 {
        4
    } else {
        10
    };
    let mut out = Vec::with_capacity(header_len + 4 + len);
    out.push((if fin { 0x80 } else { 0x00 }) | (opcode & 0x0f));
    if len < 126 {
        out.push(0x80 | (len as u8));
    } else if len < 65_536 {
        out.push(0x80 | 126);
        out.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        out.push(0x80 | 127);
        out.extend_from_slice(&(len as u64).to_be_bytes());
    }
    out.extend_from_slice(&mask);
    let payload_start = out.len();
    out.extend_from_slice(payload);
    apply_mask(&mut out[payload_start..], mask);
    out
}

#[derive(Debug, PartialEq, Eq)]
pub enum WsEvent {
    Text(String),
    Binary(Vec<u8>),
    Ping(Vec<u8>),
    Pong(Vec<u8>),
    Close { code: u16, reason: String },
}

#[derive(Debug, PartialEq, Eq)]
pub struct WsDecodeError {
    pub close_code: u16,
    pub reason: &'static str,
}

/// Streaming RFC 6455 server-side frame decoder with fragmentation & strict bounds.
pub struct FrameDecoder {
    max_frame_bytes: usize,
    max_control_bytes: usize,
    buf: Vec<u8>,
    pos: usize,
    frag_opcode: Option<u8>,
    frag_buf: Vec<u8>,
}

impl FrameDecoder {
    pub fn new(max_frame_bytes: usize, max_control_bytes: usize) -> Self {
        Self {
            max_frame_bytes,
            max_control_bytes,
            buf: Vec::with_capacity(4096),
            pos: 0,
            frag_opcode: None,
            frag_buf: Vec::new(),
        }
    }

    pub fn push(&mut self, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        if self.pos > 0 {
            if self.pos >= self.buf.len() {
                self.buf.clear();
                self.pos = 0;
            } else if self.pos >= 64 * 1024 || self.pos * 2 >= self.buf.len() {
                self.buf.drain(..self.pos);
                self.pos = 0;
            }
        }
        self.buf.extend_from_slice(bytes);
    }

    /// Decode the next complete WebSocket message or control frame, if available.
    pub fn next_event(&mut self) -> Result<Option<WsEvent>, WsDecodeError> {
        loop {
            let avail = self.buf.len() - self.pos;
            if avail < 2 {
                self.maybe_reset_empty();
                return Ok(None);
            }

            let b0 = self.buf[self.pos];
            let b1 = self.buf[self.pos + 1];
            let fin = (b0 & 0x80) != 0;
            let rsv = b0 & 0x70;
            let opcode = b0 & 0x0f;
            let masked = (b1 & 0x80) != 0;
            let len_indicator = b1 & 0x7f;

            if rsv != 0 {
                return Err(WsDecodeError {
                    close_code: 1002,
                    reason: "Reserved bits not supported",
                });
            }
            if !masked {
                return Err(WsDecodeError {
                    close_code: 1002,
                    reason: "Client frames must be masked",
                });
            }

            let (payload_len, header_len): (usize, usize) = match len_indicator {
                0..=125 => (len_indicator as usize, 2),
                126 => {
                    if avail < 4 {
                        return Ok(None);
                    }
                    let n = u16::from_be_bytes([self.buf[self.pos + 2], self.buf[self.pos + 3]]);
                    (n as usize, 4)
                }
                _ => {
                    if avail < 10 {
                        return Ok(None);
                    }
                    let big = u64::from_be_bytes([
                        self.buf[self.pos + 2],
                        self.buf[self.pos + 3],
                        self.buf[self.pos + 4],
                        self.buf[self.pos + 5],
                        self.buf[self.pos + 6],
                        self.buf[self.pos + 7],
                        self.buf[self.pos + 8],
                        self.buf[self.pos + 9],
                    ]);
                    if (big >> 63) != 0 {
                        return Err(WsDecodeError {
                            close_code: 1002,
                            reason: "Invalid 64-bit payload length",
                        });
                    }
                    if big > self.max_frame_bytes as u64 {
                        return Err(WsDecodeError {
                            close_code: 1009,
                            reason: "Frame exceeds maximum allowed size",
                        });
                    }
                    (big as usize, 10)
                }
            };

            let is_control = (opcode & 0x08) != 0;
            if is_control {
                if !fin || payload_len > 125 {
                    return Err(WsDecodeError {
                        close_code: 1002,
                        reason: "Invalid control frame",
                    });
                }
            } else {
                let cap = if opcode == OP_TEXT
                    || (opcode == OP_CONTINUATION && self.frag_opcode == Some(OP_TEXT))
                {
                    self.max_control_bytes
                } else {
                    self.max_frame_bytes
                };
                if payload_len > cap || self.frag_buf.len().saturating_add(payload_len) > cap {
                    return Err(WsDecodeError {
                        close_code: 1009,
                        reason: "Message exceeds maximum allowed size",
                    });
                }
            }

            let total_len = match header_len
                .checked_add(4)
                .and_then(|v| v.checked_add(payload_len))
            {
                Some(v) => v,
                None => {
                    return Err(WsDecodeError {
                        close_code: 1009,
                        reason: "Frame length overflow",
                    });
                }
            };
            if avail < total_len {
                return Ok(None);
            }

            let mask_off = self.pos + header_len;
            let mask = [
                self.buf[mask_off],
                self.buf[mask_off + 1],
                self.buf[mask_off + 2],
                self.buf[mask_off + 3],
            ];
            let data_start = mask_off + 4;
            let data_end = data_start + payload_len;
            let mut payload = self.buf[data_start..data_end].to_vec();
            apply_mask(&mut payload, mask);
            self.pos += total_len;
            self.maybe_reset_empty();

            if is_control {
                match opcode {
                    OP_CLOSE => {
                        if payload.len() == 1 {
                            return Err(WsDecodeError {
                                close_code: 1002,
                                reason: "Invalid close frame payload",
                            });
                        }
                        let (code, reason) = if payload.len() >= 2 {
                            let c = u16::from_be_bytes([payload[0], payload[1]]);
                            let r = String::from_utf8_lossy(&payload[2..]).into_owned();
                            (c, r)
                        } else {
                            (1000, String::new())
                        };
                        return Ok(Some(WsEvent::Close { code, reason }));
                    }
                    OP_PING => return Ok(Some(WsEvent::Ping(payload))),
                    OP_PONG => return Ok(Some(WsEvent::Pong(payload))),
                    _ => {
                        return Err(WsDecodeError {
                            close_code: 1002,
                            reason: "Unknown control opcode",
                        });
                    }
                }
            }

            match opcode {
                OP_TEXT | OP_BINARY => {
                    if self.frag_opcode.is_some() {
                        return Err(WsDecodeError {
                            close_code: 1002,
                            reason: "Unexpected new data frame during fragmentation",
                        });
                    }
                    if fin {
                        return self.finish_data_message(opcode, payload).map(Some);
                    } else {
                        self.frag_opcode = Some(opcode);
                        self.frag_buf = payload;
                    }
                }
                OP_CONTINUATION => {
                    let Some(orig_op) = self.frag_opcode else {
                        return Err(WsDecodeError {
                            close_code: 1002,
                            reason: "Unexpected continuation frame",
                        });
                    };
                    self.frag_buf.extend_from_slice(&payload);
                    if fin {
                        self.frag_opcode = None;
                        let full = std::mem::take(&mut self.frag_buf);
                        return self.finish_data_message(orig_op, full).map(Some);
                    }
                }
                _ => {
                    return Err(WsDecodeError {
                        close_code: 1002,
                        reason: "Unsupported opcode",
                    });
                }
            }
        }
    }

    fn finish_data_message(
        &self,
        opcode: u8,
        payload: Vec<u8>,
    ) -> Result<WsEvent, WsDecodeError> {
        if opcode == OP_TEXT {
            match String::from_utf8(payload) {
                Ok(s) => Ok(WsEvent::Text(s)),
                Err(_) => Err(WsDecodeError {
                    close_code: 1007,
                    reason: "Invalid UTF-8 in text frame",
                }),
            }
        } else {
            Ok(WsEvent::Binary(payload))
        }
    }

    fn maybe_reset_empty(&mut self) {
        if self.pos >= self.buf.len() {
            self.buf.clear();
            self.pos = 0;
            // Shrink excessively grown idle buffer to keep steady-state RSS low.
            if self.buf.capacity() > 1024 * 1024 {
                self.buf = Vec::with_capacity(64 * 1024);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn handshake_rfc6455_valid_and_pipelined_head() {
        let raw = b"GET /ws?v=1 HTTP/1.1\r\n\
Host: relay.example.com\r\n\
Upgrade: WebSocket\r\n\
Connection: keep-alive, Upgrade\r\n\
Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
Sec-WebSocket-Version: 13\r\n\
\r\nEXTRA";
        let mut cursor = Cursor::new(&raw[..]);
        let req = read_http_request(&mut cursor).unwrap();
        assert_eq!(req.method, "GET");
        assert_eq!(req.path, "/ws");
        assert_eq!(req.head, b"EXTRA");
        assert!(is_upgrade_attempt(&req));
        let resp = validate_ws_upgrade(&req).unwrap();
        assert!(resp.starts_with("HTTP/1.1 101 Switching Protocols\r\n"));
        assert!(resp.contains("Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n"));
    }

    #[test]
    fn handshake_rejects_bad_path_version_key() {
        let bad_cases = [
            // Wrong path
            "GET /remote.html HTTP/1.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
            // Wrong version
            "GET /ws HTTP/1.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 8\r\n\r\n",
            // Bad key
            "GET /ws HTTP/1.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: shortkey\r\nSec-WebSocket-Version: 13\r\n\r\n",
            // Missing upgrade token in Connection
            "GET /ws HTTP/1.1\r\nUpgrade: websocket\r\nConnection: keep-alive\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
        ];
        for raw in bad_cases {
            let mut cursor = Cursor::new(raw.as_bytes());
            let req = read_http_request(&mut cursor).unwrap();
            assert!(validate_ws_upgrade(&req).is_err(), "should fail: {raw}");
        }
    }

    #[test]
    fn frame_roundtrip_all_length_tiers_and_unmask() {
        let mask = [0x37, 0xfa, 0x21, 0x3d];
        for len in [0usize, 1, 3, 4, 5, 125, 126, 127, 1024, 65_535, 65_536, 262_144] {
            let payload: Vec<u8> = (0..len).map(|i| (i.wrapping_mul(31) & 0xff) as u8).collect();
            let encoded = build_client_frame(true, OP_BINARY, &payload, mask);
            let mut dec = FrameDecoder::new(512 * 1024, 8 * 1024);
            // Feed in uneven chunks to verify streaming reassembly.
            let split = encoded.len().min(7);
            dec.push(&encoded[..split]);
            if split < encoded.len() {
                assert_eq!(dec.next_event().unwrap(), None);
                dec.push(&encoded[split..]);
            }
            assert_eq!(dec.next_event().unwrap(), Some(WsEvent::Binary(payload.clone())));
            assert_eq!(dec.next_event().unwrap(), None);

            // Also verify server frame header format (unmasked).
            let srv = build_server_frame(OP_BINARY, &payload);
            assert_eq!(srv[0], 0x82);
            assert_eq!(srv[1] & 0x80, 0);
            if len < 126 {
                assert_eq!(srv.len(), 2 + len);
            } else if len < 65_536 {
                assert_eq!(srv.len(), 4 + len);
            } else {
                assert_eq!(srv.len(), 10 + len);
            }
        }
    }

    #[test]
    fn fragmented_message_with_interleaved_ping() {
        let mask = [1, 2, 3, 4];
        let mut dec = FrameDecoder::new(512 * 1024, 8 * 1024);
        let f1 = build_client_frame(false, OP_TEXT, b"hello ", mask);
        let ping = build_client_frame(true, OP_PING, b"hb", mask);
        let f2 = build_client_frame(true, OP_CONTINUATION, b"world", mask);

        dec.push(&f1);
        dec.push(&ping);
        dec.push(&f2);

        assert_eq!(dec.next_event().unwrap(), Some(WsEvent::Ping(b"hb".to_vec())));
        assert_eq!(
            dec.next_event().unwrap(),
            Some(WsEvent::Text("hello world".to_string()))
        );
    }

    #[test]
    fn malformed_frames_rejected_with_rfc6455_codes() {
        let mask = [0xaa, 0xbb, 0xcc, 0xdd];

        // 1) Unmasked client frame -> 1002
        let mut dec = FrameDecoder::new(1024, 256);
        dec.push(&build_server_frame(OP_TEXT, b"unmasked"));
        assert_eq!(dec.next_event().unwrap_err().close_code, 1002);

        // 2) RSV bits set -> 1002
        let mut dec = FrameDecoder::new(1024, 256);
        let mut bad_rsv = build_client_frame(true, OP_TEXT, b"hi", mask);
        bad_rsv[0] |= 0x40;
        dec.push(&bad_rsv);
        assert_eq!(dec.next_event().unwrap_err().close_code, 1002);

        // 3) Fragmented control frame -> 1002
        let mut dec = FrameDecoder::new(1024, 256);
        dec.push(&build_client_frame(false, OP_PING, b"p", mask));
        assert_eq!(dec.next_event().unwrap_err().close_code, 1002);

        // 4) Oversized control frame (> 125 bytes) -> 1002
        let mut dec = FrameDecoder::new(1024, 256);
        dec.push(&build_client_frame(true, OP_PING, &[0u8; 126], mask));
        assert_eq!(dec.next_event().unwrap_err().close_code, 1002);

        // 5) Unexpected continuation -> 1002
        let mut dec = FrameDecoder::new(1024, 256);
        dec.push(&build_client_frame(true, OP_CONTINUATION, b"x", mask));
        assert_eq!(dec.next_event().unwrap_err().close_code, 1002);

        // 6) Oversized binary frame -> 1009
        let mut dec = FrameDecoder::new(512, 128);
        dec.push(&build_client_frame(true, OP_BINARY, &[0u8; 513], mask));
        assert_eq!(dec.next_event().unwrap_err().close_code, 1009);

        // 7) Oversized fragmented text -> 1009
        let mut dec = FrameDecoder::new(1024, 10);
        dec.push(&build_client_frame(false, OP_TEXT, b"123456", mask));
        dec.push(&build_client_frame(true, OP_CONTINUATION, b"78901", mask));
        assert_eq!(dec.next_event().unwrap_err().close_code, 1009);

        // 8) Invalid UTF-8 in text frame -> 1007
        let mut dec = FrameDecoder::new(1024, 256);
        dec.push(&build_client_frame(true, OP_TEXT, &[0xff, 0xfe], mask));
        assert_eq!(dec.next_event().unwrap_err().close_code, 1007);

        // 9) Close frame with 1-byte payload -> 1002
        let mut dec = FrameDecoder::new(1024, 256);
        dec.push(&build_client_frame(true, OP_CLOSE, &[0x03], mask));
        assert_eq!(dec.next_event().unwrap_err().close_code, 1002);
    }
}
