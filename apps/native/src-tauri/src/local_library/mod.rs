//! Native-owned durable libraries. The synchronous store is independent of Tauri;
//! IPC submits work through the bounded, single-owner writer.
mod auxiliary;
mod checkpoint;
mod error;
mod recovery;
mod schema;
mod schema_migrations;
mod store;
mod types;
mod writer;
pub use error::LocalLibraryError;
pub use store::LibraryStore;
pub use types::{CompareExchangeResult, RecoveryCopy, StoredValue, WorkspaceReservation};
pub use types::{LibraryDiagnostics, LibraryIdentity, LoadedStream, WorkspaceWriteReceipt};
pub use writer::LibraryWriter;

#[cfg(target_os = "macos")]
pub mod commands;
#[cfg(all(target_os = "macos", feature = "dev-account"))]
mod dev_account;
#[cfg(target_os = "macos")]
mod registry;
#[cfg(target_os = "macos")]
mod wire;

#[cfg(target_os = "macos")]
mod migration;
