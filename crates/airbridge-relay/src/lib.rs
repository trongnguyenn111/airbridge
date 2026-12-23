//! AirBridge zero-knowledge WebSocket relay server (pure Rust `std`, 0 external crates).

pub mod crypto;
pub mod json;
pub mod limiter;
pub mod relay;
pub mod ws;

pub use relay::{is_valid_room_id, RelayConfig, RelayServer, RelayStats, RELAY_VERSION};
