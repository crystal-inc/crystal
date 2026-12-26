#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "windows")]
mod windows;

use crate::store::{
    CredentialError, LocalLibraryIdentity, LocalLibraryIdentityStore, RefreshToken,
    RefreshTokenStore, LOCAL_LIBRARY_IDENTITY_ACCOUNT, REFRESH_TOKEN_ACCOUNT,
};

/// Only the runtime app identifier and these fixed account names select entries.
/// The webview never supplies a storage key.
pub(super) struct DesktopStore(pub(super) String);

struct Entry<'a> {
    service: &'a str,
    account: &'static str,
}

impl DesktopStore {
    fn token(&self) -> Entry<'_> {
        Entry {
            service: &self.0,
            account: REFRESH_TOKEN_ACCOUNT,
        }
    }

    fn identity(&self) -> Entry<'_> {
        Entry {
            service: &self.0,
            account: LOCAL_LIBRARY_IDENTITY_ACCOUNT,
        }
    }
}

impl RefreshTokenStore for DesktopStore {
    fn load(&self) -> Result<Option<RefreshToken>, CredentialError> {
        self.token()
            .read()?
            .map(|bytes| {
                String::from_utf8(bytes)
                    .map(RefreshToken::new)
                    .map_err(|_| CredentialError::StoredValueUnreadable)
            })
            .transpose()
    }

    fn save(&self, token: &RefreshToken) -> Result<(), CredentialError> {
        #[cfg(target_os = "windows")]
        token.ensure_rotation_fits(windows::BLOB_LIMIT)?;
        self.token().write(token.expose().as_bytes())
    }

    fn clear(&self) -> Result<(), CredentialError> {
        self.token().delete()
    }
}

impl LocalLibraryIdentityStore for DesktopStore {
    fn load(&self) -> Result<Option<LocalLibraryIdentity>, CredentialError> {
        self.identity()
            .read()?
            .as_deref()
            .map(LocalLibraryIdentity::decode)
            .transpose()
    }

    fn save(&self, identity: &LocalLibraryIdentity) -> Result<(), CredentialError> {
        self.identity().write(identity.encode()?.as_bytes())
    }

    fn clear(&self) -> Result<(), CredentialError> {
        self.identity().delete()
    }
}

// Unsupported targets never fall back to files or process memory.
#[cfg(not(any(target_os = "windows", target_os = "linux")))]
impl Entry<'_> {
    fn read(&self) -> Result<Option<Vec<u8>>, CredentialError> {
        Err(CredentialError::StoreUnavailable)
    }

    fn write(&self, _: &[u8]) -> Result<(), CredentialError> {
        Err(CredentialError::StoreUnavailable)
    }

    fn delete(&self) -> Result<(), CredentialError> {
        Err(CredentialError::StoreUnavailable)
    }
}
