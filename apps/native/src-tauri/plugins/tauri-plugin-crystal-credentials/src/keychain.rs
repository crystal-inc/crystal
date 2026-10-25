use keyring::{Entry, Error as KeyringError};

use crate::store::{CredentialError, RefreshToken, RefreshTokenStore};

/// The Keychain account the refresh token is filed under, within its service.
pub const REFRESH_TOKEN_ACCOUNT: &str = "refresh-token";

/// The refresh token in the macOS Keychain, as a generic password.
///
/// `service` is the application's bundle identifier. That is what keeps two
/// builds apart: release is `com.crystal.design`, each dev-stack slot is
/// `com.crystal.design.dev.s<slot>` and each E2E worktree is
/// `com.crystal.design.dev.w<digest>`, so no build reads — or signs out —
/// another build's session, nor the installed release's.
#[derive(Debug)]
pub struct KeychainStore {
    service: String,
}

impl KeychainStore {
    #[must_use]
    pub fn new(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }

    fn entry(&self) -> Result<Entry, CredentialError> {
        Entry::new(&self.service, REFRESH_TOKEN_ACCOUNT).map_err(|error| credential_error(&error))
    }
}

impl RefreshTokenStore for KeychainStore {
    fn load(&self) -> Result<Option<RefreshToken>, CredentialError> {
        match self.entry()?.get_password() {
            Ok(token) => Ok(Some(RefreshToken::new(token))),
            Err(KeyringError::NoEntry) => Ok(None),
            Err(error) => Err(credential_error(&error)),
        }
    }

    fn save(&self, token: &RefreshToken) -> Result<(), CredentialError> {
        self.entry()?
            .set_password(token.expose())
            .map_err(|error| credential_error(&error))
    }

    fn clear(&self) -> Result<(), CredentialError> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(error) => Err(credential_error(&error)),
        }
    }
}

/// Reduce a keyring error to a code. Only the variant is read: `BadEncoding`
/// carries the stored bytes (the token itself), so no part of the original
/// error may travel further.
fn credential_error(error: &KeyringError) -> CredentialError {
    match error {
        KeyringError::NoStorageAccess(_) => CredentialError::StoreUnavailable,
        KeyringError::BadEncoding(_) => CredentialError::StoredValueUnreadable,
        _ => CredentialError::StoreFailure,
    }
}

#[cfg(test)]
mod tests {
    use keyring::Error as KeyringError;

    use super::{credential_error, KeychainStore};
    use crate::store::{testing::assert_store_contract, CredentialError, RefreshTokenStore};

    const SECRET: &str = "rt_secret_value_123";

    #[test]
    fn a_stored_value_that_is_not_utf8_maps_to_a_code_without_its_bytes() {
        let error = credential_error(&KeyringError::BadEncoding(SECRET.as_bytes().to_vec()));
        assert_eq!(error, CredentialError::StoredValueUnreadable);
        let printed = format!(
            "{error} {error:?} {}",
            serde_json::to_string(&error).expect("serialize")
        );
        assert!(!printed.contains(SECRET), "leaked: {printed}");
    }

    #[test]
    fn denied_access_maps_to_store_unavailable() {
        let error = credential_error(&KeyringError::NoStorageAccess(Box::new(
            std::io::Error::other("locked"),
        )));
        assert_eq!(error, CredentialError::StoreUnavailable);
    }

    #[test]
    fn debug_output_names_the_service_only() {
        let store = KeychainStore::new("com.crystal.design");
        assert_eq!(
            format!("{store:?}"),
            "KeychainStore { service: \"com.crystal.design\" }"
        );
    }

    /// Writes, reads and deletes a REAL Keychain item. Run by hand on macOS:
    /// `cargo test -p tauri-plugin-crystal-credentials -- --ignored`.
    ///
    /// The service is a test-only name, never an application identifier, so
    /// the test cannot touch a real session. It clears before and after so an
    /// interrupted earlier run cannot fail it or be left behind by it.
    #[test]
    #[ignore = "touches the real macOS Keychain"]
    fn keychain_store_satisfies_the_store_contract() {
        let store = KeychainStore::new(KEYCHAIN_TEST_SERVICE);
        store.clear().expect("clear leftovers from an earlier run");
        assert_store_contract(&store);
        store.clear().expect("clean up");
        assert_eq!(store.load(), Ok(None));
    }

    const KEYCHAIN_TEST_SERVICE: &str = "crystal-credentials-plugin-test";
}

/// Uses a different Keychain account from the refresh token. No generic renderer write command.
pub struct KeychainIdentityStore {
    service: String,
}
impl KeychainIdentityStore {
    pub fn new(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }
    fn entry(&self) -> Result<Entry, CredentialError> {
        Entry::new(&self.service, "local-library-identity-v1").map_err(|e| credential_error(&e))
    }
}
impl crate::store::LocalLibraryIdentityStore for KeychainIdentityStore {
    fn load(&self) -> Result<Option<crate::store::LocalLibraryIdentity>, CredentialError> {
        match self.entry()?.get_password() {
            Ok(raw) => {
                let identity: crate::store::LocalLibraryIdentity = serde_json::from_str(&raw)
                    .map_err(|_| CredentialError::StoredValueUnreadable)?;
                identity.validate()?;
                Ok(Some(identity))
            }
            Err(KeyringError::NoEntry) => Ok(None),
            Err(e) => Err(credential_error(&e)),
        }
    }
    fn save(&self, identity: &crate::store::LocalLibraryIdentity) -> Result<(), CredentialError> {
        identity.validate()?;
        let raw = serde_json::to_string(identity).map_err(|_| CredentialError::StoreFailure)?;
        self.entry()?
            .set_password(&raw)
            .map_err(|e| credential_error(&e))
    }
    fn clear(&self) -> Result<(), CredentialError> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(e) => Err(credential_error(&e)),
        }
    }
}
