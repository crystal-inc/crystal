use serde::ser::{Serialize, SerializeStruct, Serializer};
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LocalLibraryError {
    InvalidIdentity,
    RestoreIncomplete,
    MigrationConflict,
    IdentityUnavailable,
    VerificationUnavailable,
    UnverifiedAccount,
    VerificationRetired,
    HandleRetired,
    FrameInvalid,
    ResourceLimit,
    ForeignLibrary,
    OperationConflict,
    CheckpointConflict,
    AlreadyExists,
    NotFound,
    MissingStream,
    UnsupportedSchema(u32),
    UnsupportedSqlite,
    Corrupt,
    DiskFull,
    PermissionDenied,
    Busy,
    SequenceExhausted,
    InvalidUpdate,
    Io,
    WriterClosed,
    CommitUnknown(Box<LocalLibraryError>),
}
impl LocalLibraryError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::IdentityUnavailable => "LOCAL_IDENTITY_UNAVAILABLE",
            Self::VerificationUnavailable => "LOCAL_VERIFICATION_UNAVAILABLE",
            Self::UnverifiedAccount => "LOCAL_ACCOUNT_UNVERIFIED",
            Self::VerificationRetired => "LOCAL_VERIFICATION_RETIRED",
            Self::HandleRetired => "LOCAL_LIBRARY_HANDLE_RETIRED",
            Self::FrameInvalid => "INVALID_LIBRARY_FRAME",
            Self::ResourceLimit => "LOCAL_LIBRARY_LIMIT_EXCEEDED",
            // Wire code kept from before the variant was renamed.
            Self::RestoreIncomplete => "LOCAL_MIGRATION_INCOMPLETE",
            Self::MigrationConflict => "MIGRATION_CONFLICT",
            Self::InvalidIdentity => "INVALID_LIBRARY_IDENTITY",
            Self::ForeignLibrary => "FOREIGN_LIBRARY",
            Self::OperationConflict => "OPERATION_CONFLICT",
            Self::CheckpointConflict => "CHECKPOINT_CONFLICT",
            Self::AlreadyExists => "ALREADY_EXISTS",
            Self::NotFound => "LIBRARY_NOT_FOUND",
            Self::MissingStream => "STREAM_NOT_FOUND",
            Self::UnsupportedSchema(_) => "UNSUPPORTED_LIBRARY_SCHEMA",
            Self::UnsupportedSqlite => "UNSUPPORTED_SQLITE",
            Self::Corrupt => "LIBRARY_CORRUPT",
            Self::DiskFull => "DISK_FULL",
            Self::PermissionDenied => "PERMISSION_DENIED",
            Self::Busy => "LIBRARY_BUSY",
            Self::SequenceExhausted => "SEQUENCE_EXHAUSTED",
            Self::InvalidUpdate => "INVALID_UPDATE",
            Self::Io => "LIBRARY_IO_FAILED",
            Self::WriterClosed => "LIBRARY_WRITER_CLOSED",
            Self::CommitUnknown(cause) => cause.code(),
        }
    }
    pub fn outcome(&self) -> &'static str {
        if matches!(
            self,
            Self::CommitUnknown(_) | Self::WriterClosed | Self::HandleRetired
        ) {
            "unknown"
        } else {
            "not-committed"
        }
    }
}
impl Serialize for LocalLibraryError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut record = serializer.serialize_struct("LocalLibraryError", 2)?;
        record.serialize_field("code", self.code())?;
        record.serialize_field("outcome", self.outcome())?;
        record.end()
    }
}
impl fmt::Display for LocalLibraryError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.code())
    }
}
impl std::error::Error for LocalLibraryError {}
impl From<std::io::Error> for LocalLibraryError {
    fn from(error: std::io::Error) -> Self {
        use std::io::ErrorKind;
        match error.kind() {
            ErrorKind::NotFound => Self::NotFound,
            ErrorKind::AlreadyExists => Self::AlreadyExists,
            ErrorKind::PermissionDenied => Self::PermissionDenied,
            ErrorKind::StorageFull => Self::DiskFull,
            _ => Self::Io,
        }
    }
}
impl From<rusqlite::Error> for LocalLibraryError {
    fn from(error: rusqlite::Error) -> Self {
        use rusqlite::{Error, ErrorCode};
        match error {
            Error::SqliteFailure(code, _) => match code.code {
                ErrorCode::DiskFull => Self::DiskFull,
                ErrorCode::PermissionDenied | ErrorCode::ReadOnly => Self::PermissionDenied,
                ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked => Self::Busy,
                ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase => Self::Corrupt,
                ErrorCode::CannotOpen | ErrorCode::SystemIoFailure => Self::Io,
                _ => Self::Corrupt,
            },
            Error::QueryReturnedNoRows => Self::NotFound,
            _ => Self::Corrupt,
        }
    }
}
