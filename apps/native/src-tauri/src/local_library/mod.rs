//! Native-owned durable libraries. The synchronous store is independent of Tauri;
//! IPC submits work through the bounded, single-owner writer.
mod auxiliary;
mod checkpoint;
mod error;
mod filesystem;
mod recovery;
mod schema;
mod schema_migrations;
mod store;
mod stored_bytes;
mod types;
mod writer;
pub use error::LocalLibraryError;
pub use store::LibraryStore;
pub use types::{
    CompareExchangeResult, JournalSize, RecoveryCopy, StoredValue, WorkspaceReservation,
};
pub use types::{LibraryDiagnostics, LibraryIdentity, LoadedStream, WorkspaceWriteReceipt};
pub use writer::LibraryWriter;

#[cfg(desktop)]
pub mod commands;
#[cfg(all(desktop, feature = "dev-account"))]
mod dev_account;
#[cfg(desktop)]
mod registry;
#[cfg(desktop)]
mod wire;
