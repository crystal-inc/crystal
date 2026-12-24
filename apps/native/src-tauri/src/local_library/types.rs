use super::LocalLibraryError;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LibraryIdentity {
    pub library_id: String,
    pub account_id: String,
}
impl LibraryIdentity {
    pub fn new(library_id: &str, account_id: &str) -> Result<Self, LocalLibraryError> {
        validate_id(library_id)?;
        if account_id.is_empty()
            || account_id.len() > 256
            || account_id.chars().any(char::is_control)
        {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        Ok(Self {
            library_id: library_id.into(),
            account_id: account_id.into(),
        })
    }
    pub(crate) fn validate(&self) -> Result<(), LocalLibraryError> {
        Self::new(&self.library_id, &self.account_id).map(|_| ())
    }
}
pub(crate) fn validate_id(id: &str) -> Result<(), LocalLibraryError> {
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err(LocalLibraryError::InvalidIdentity);
    }
    Ok(())
}
pub(crate) fn validate_operation_id(id: &str) -> Result<(), LocalLibraryError> {
    if id.is_empty()
        || id.len() > 256
        || !id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b':' | b'.'))
    {
        return Err(LocalLibraryError::InvalidIdentity);
    }
    Ok(())
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceWriteReceipt {
    pub library_id: String,
    pub workspace_id: Option<String>,
    pub operation_id: String,
    pub sequence: String,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedStream {
    pub checkpoint: Option<Vec<u8>>,
    pub updates: Vec<Vec<u8>>,
    pub sequence: String,
}
/// How much of a stream is on disk, for planning a checkpoint without loading it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JournalSize {
    pub checkpoint_bytes: i64,
    pub update_count: i64,
    pub update_bytes: i64,
    pub largest_update_bytes: i64,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryDiagnostics {
    pub sqlite_version_number: i32,
    pub journal_mode: String,
    pub synchronous: i64,
    pub fullfsync: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecoveryCopy {
    pub copy_id: String,
    pub created_at_ms: i64,
    pub sequence: String,
    pub schema_version: u32,
}
/// Called with a step name and the path it touches.
#[cfg(debug_assertions)]
type TestHookCallback = std::sync::Arc<dyn Fn(&str, &std::path::Path) + Send + Sync>;

#[derive(Clone, Default)]
pub(super) struct TestHooks {
    #[cfg(debug_assertions)]
    pub callback: Option<TestHookCallback>,
}
impl TestHooks {
    #[allow(unused_variables)]
    pub fn hit(&self, point: &str, path: &std::path::Path) {
        #[cfg(debug_assertions)]
        if let Some(callback) = &self.callback {
            callback(point, path);
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceReservation {
    pub library_id: String,
    pub workspace_id: String,
    pub attempt_id: String,
    pub token: String,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredValue {
    pub version: Option<String>,
    pub value: Option<Vec<u8>>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareExchangeResult {
    pub applied: bool,
    pub version: Option<String>,
}

#[cfg(feature = "e2e-runtime")]
#[derive(Clone)]
pub(super) struct TestAppendFault {
    pub stream: String,
    pub disk_full: bool,
    pub crash_point: Option<String>,
}
