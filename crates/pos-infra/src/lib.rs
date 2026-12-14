//! Infrastructure layer for the native POS desktop application.
//!
//! Implements the data-access side of `pos-core`: the Supabase HTTP
//! client (`supabase`, `orders_client`, `purchasing_client`), local
//! persistence (`local_store`) and the async backend worker that the
//! UI talks to through typed commands/events (`protocol`).
//!
//! The UI thread never touches this crate's I/O directly: it sends
//! `Cmd` values and drains `Msg` values each frame.

pub mod local_store;
pub mod orders_client;
pub mod printer;
pub mod protocol;
pub mod purchasing_client;
pub mod supabase;

pub use protocol::{spawn_backend, Cmd, CmdSender, Msg, MsgReceiver};
