use apple_native_keyring_store::protected::{AccessPolicy, Cred};
use keyring::{Entry, Error as KeyringError};
use security_framework::base::Error as SecurityError;

use crate::store::{CredentialError, RefreshToken, RefreshTokenStore};

/// The Keychain account the refresh token is filed under, within its service.
pub const REFRESH_TOKEN_ACCOUNT: &str = "refresh-token";

// Security.framework returns errSecInteractionNotAllowed for locked protected items.
const ERR_SEC_INTERACTION_NOT_ALLOWED: i32 = -25308;

/// One policy for both native credentials. No cloud sync, shared group or
/// user-presence requirement. Never query the legacy login keychain: doing so
/// could reopen its access-confirmation dialog after a rebuild.
fn protected_entry(service: &str, account: &str) -> Result<Entry, CredentialError> {
    Cred::build(
        service,
        account,
        AccessPolicy::WhenUnlockedThisDeviceOnly,
        None,
        false,
    )
    .map_err(|error| credential_error(&error))
}

/// The refresh token in the macOS Data Protection Keychain.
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
        protected_entry(&self.service, REFRESH_TOKEN_ACCOUNT)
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
        KeyringError::PlatformFailure(error)
            if error
                .downcast_ref::<SecurityError>()
                .is_some_and(|error| error.code() == ERR_SEC_INTERACTION_NOT_ALLOWED) =>
        {
            CredentialError::StoreUnavailable
        }
        KeyringError::BadEncoding(_) => CredentialError::StoredValueUnreadable,
        _ => CredentialError::StoreFailure,
    }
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
        protected_entry(&self.service, "local-library-identity-v1")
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

#[cfg(test)]
mod tests {
    use keyring::Error as KeyringError;
    use security_framework::base::Error as SecurityError;

    use super::{credential_error, KeychainIdentityStore, KeychainStore};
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
    fn a_locked_protected_item_is_unavailable_and_missing_entitlements_are_failures() {
        let platform_error =
            |code| KeyringError::PlatformFailure(Box::new(SecurityError::from_code(code)));
        assert_eq!(
            credential_error(&platform_error(-25308)),
            CredentialError::StoreUnavailable
        );
        assert_eq!(
            credential_error(&platform_error(-34018)),
            CredentialError::StoreFailure
        );
    }

    #[test]
    fn entries_are_device_bound_and_do_not_require_user_presence() {
        let token_entry = KeychainStore::new("com.crystal.design.dev.s1").entry();
        let identity_entry = KeychainIdentityStore::new("com.crystal.design.dev.s1").entry();
        for (entry, account) in [
            (token_entry, "refresh-token"),
            (identity_entry, "local-library-identity-v1"),
        ] {
            let entry = entry.expect("build entry without accessing Keychain");
            let credential = entry
                .as_any()
                .downcast_ref::<apple_native_keyring_store::protected::Cred>()
                .expect("Data Protection Keychain only");
            assert_eq!(
                credential.access_policy,
                apple_native_keyring_store::protected::AccessPolicy::WhenUnlockedThisDeviceOnly
            );
            assert!(!credential.cloud_synchronize);
            assert_eq!(credential.service, "com.crystal.design.dev.s1");
            assert_eq!(credential.account, account);
            assert_eq!(credential.access_group, None);
        }
    }

    #[test]
    fn debug_output_names_the_service_only() {
        let store = KeychainStore::new("com.crystal.design");
        assert_eq!(
            format!("{store:?}"),
            "KeychainStore { service: \"com.crystal.design\" }"
        );
    }

    /// Writes, reads and deletes a REAL Keychain item. The test harness must
    /// run inside a provisioned macOS app with its private credential entitlement;
    /// an unsigned `cargo test -- --ignored` process cannot access this store.
    ///
    /// The service is a test-only name, never an application identifier, so
    /// the test cannot touch a real session. It clears before and after so an
    /// interrupted earlier run cannot fail it or be left behind by it.
    #[test]
    #[ignore = "requires a provisioned macOS test host and touches real Keychain"]
    fn keychain_store_satisfies_the_store_contract() {
        let store = KeychainStore::new(KEYCHAIN_TEST_SERVICE);
        store.clear().expect("clear leftovers from an earlier run");
        assert_store_contract(&store);
        store.clear().expect("clean up");
        assert_eq!(store.load(), Ok(None));
    }

    const KEYCHAIN_TEST_SERVICE: &str = "crystal-credentials-plugin-test";
}
