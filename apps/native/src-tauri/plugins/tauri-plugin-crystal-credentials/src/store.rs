use std::fmt;

use serde::{ser::SerializeStruct, Deserialize, Serialize, Serializer};

/// Stable entry names within the runtime app identifier on every platform.
pub const REFRESH_TOKEN_ACCOUNT: &str = "refresh-token";
pub(crate) const LOCAL_LIBRARY_IDENTITY_ACCOUNT: &str = "local-library-identity-v1";

/// A session refresh token.
///
/// Wrapped rather than passed as a bare `String` so the secret cannot leak
/// through the ways a string leaks by accident: it has no `Display`, and its
/// `Debug` is redacted, so a `{:?}` in a log line, a panic message or a derived
/// `Debug` on a surrounding struct prints the placeholder, never the token.
/// Serde stays transparent because the webview sends and receives it as a
/// plain JSON string.
#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(transparent)]
pub struct RefreshToken(String);

impl RefreshToken {
    #[must_use]
    pub fn new(token: String) -> Self {
        Self(token)
    }

    /// The raw secret. Named so every read of it is visible at the call site.
    #[must_use]
    pub fn expose(&self) -> &str {
        &self.0
    }

    /// Windows has a fixed byte budget for both the original token and the
    /// subsequent retry record. Match keepRefreshAttempt in refreshRecovery.ts:
    /// JSON escaping and UTF-8 count, and a pending operation is already wrapped.
    #[cfg(any(target_os = "windows", test))]
    pub(crate) fn ensure_rotation_fits(&self, limit: usize) -> Result<(), CredentialError> {
        #[derive(Serialize, Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        struct Recovery<'a> {
            #[serde(borrow)]
            token: std::borrow::Cow<'a, str>,
            attempt_id: &'a str,
        }
        let value = self.expose();
        if value.len() > limit {
            return Err(CredentialError::StoreFailure);
        }
        if value.trim_start().starts_with('{') {
            // Validate the shape before exempting a pre-encoded record from
            // wrapping. The product owns attempt validation and retry policy.
            serde_json::from_str::<Recovery<'_>>(value)
                .map_err(|_| CredentialError::StoredValueUnreadable)?;
            return Ok(());
        }
        // newRefreshAttempt emits 32 bytes as unpadded base64url.
        let record = Recovery {
            token: value.into(),
            attempt_id: &"A".repeat(43),
        };
        let encoded = serde_json::to_vec(&record).map_err(|_| CredentialError::StoreFailure)?;
        if encoded.len() > limit {
            return Err(CredentialError::StoreFailure);
        }
        Ok(())
    }
}

impl fmt::Debug for RefreshToken {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("RefreshToken(<redacted>)")
    }
}

/// Why a credential operation failed.
///
/// Deliberately a closed set of codes with FIXED messages: the underlying store
/// error is never carried along, because some of its variants hold the stored
/// bytes themselves (keyring's `BadEncoding`), and anything carried here ends up
/// serialized to the webview and printed by whoever handles it there.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CredentialError {
    /// The store refused access or is not reachable (locked, denied, absent).
    StoreUnavailable,
    /// An entry exists but its contents are not a readable token.
    StoredValueUnreadable,
    /// Any other failure of the underlying store.
    StoreFailure,
}

impl CredentialError {
    #[must_use]
    pub fn code(self) -> &'static str {
        match self {
            Self::StoreUnavailable => "credential-store-unavailable",
            Self::StoredValueUnreadable => "credential-unreadable",
            Self::StoreFailure => "credential-store-failure",
        }
    }

    #[must_use]
    pub fn message(self) -> &'static str {
        match self {
            Self::StoreUnavailable => "the credential store is not accessible",
            Self::StoredValueUnreadable => "the stored credential could not be read",
            Self::StoreFailure => "the credential store failed",
        }
    }
}

impl fmt::Display for CredentialError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.message())
    }
}

impl std::error::Error for CredentialError {}

impl Serialize for CredentialError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut error = serializer.serialize_struct("CredentialError", 2)?;
        error.serialize_field("code", self.code())?;
        error.serialize_field("message", self.message())?;
        error.end()
    }
}

/// Where the one refresh token of this application lives.
///
/// A trait so the command layer is testable without the real Keychain, and so
/// the contract ("absent is `None`, clearing is idempotent") is stated once and
/// checked against every implementation by the same assertions.
pub trait RefreshTokenStore: Send + Sync {
    /// The stored token, or `None` when there is none: absence is the normal
    /// signed-out state, not an error.
    fn load(&self) -> Result<Option<RefreshToken>, CredentialError>;

    /// Store `token`, replacing any previous one.
    fn save(&self, token: &RefreshToken) -> Result<(), CredentialError>;

    /// Remove the stored token. Clearing when nothing is stored succeeds, so
    /// sign-out never fails on an already signed-out store.
    fn clear(&self) -> Result<(), CredentialError>;
}

#[cfg(any(test, feature = "e2e-memory-store"))]
pub(crate) mod testing {
    use std::sync::Mutex;

    use super::{
        CredentialError, LocalLibraryIdentity, LocalLibraryIdentityStore, RefreshToken,
        RefreshTokenStore,
    };

    #[derive(Default)]
    pub struct MemoryIdentityStore(Mutex<Option<LocalLibraryIdentity>>);

    impl LocalLibraryIdentityStore for MemoryIdentityStore {
        fn load(&self) -> Result<Option<LocalLibraryIdentity>, CredentialError> {
            Ok(self
                .0
                .lock()
                .map_err(|_| CredentialError::StoreFailure)?
                .clone())
        }
        fn save(&self, identity: &LocalLibraryIdentity) -> Result<(), CredentialError> {
            identity.validate()?;
            *self.0.lock().map_err(|_| CredentialError::StoreFailure)? = Some(identity.clone());
            Ok(())
        }
        fn clear(&self) -> Result<(), CredentialError> {
            *self.0.lock().map_err(|_| CredentialError::StoreFailure)? = None;
            Ok(())
        }
    }

    #[test]
    fn volatile_identity_is_validated_and_scoped_to_one_store() {
        let store = MemoryIdentityStore::default();
        let mut identity = LocalLibraryIdentity {
            version: 1,
            account_id: "test".into(),
            library_id: "library".into(),
            verified_at: 0,
        };
        store.save(&identity).unwrap();
        assert_eq!(store.load().unwrap(), Some(identity.clone()));
        assert_eq!(MemoryIdentityStore::default().load().unwrap(), None);
        identity.version = 0;
        assert_eq!(
            store.save(&identity),
            Err(CredentialError::StoredValueUnreadable)
        );
        store.clear().unwrap();
        assert_eq!(store.load().unwrap(), None);
    }

    /// In-memory store for tests.
    #[derive(Default)]
    pub struct MemoryStore(Mutex<Option<RefreshToken>>);

    impl RefreshTokenStore for MemoryStore {
        fn load(&self) -> Result<Option<RefreshToken>, CredentialError> {
            Ok(self.0.lock().expect("memory store lock").clone())
        }

        fn save(&self, token: &RefreshToken) -> Result<(), CredentialError> {
            *self.0.lock().expect("memory store lock") = Some(token.clone());
            Ok(())
        }

        fn clear(&self) -> Result<(), CredentialError> {
            *self.0.lock().expect("memory store lock") = None;
            Ok(())
        }
    }

    /// The whole store contract, asserted against an EMPTY store. Shared by
    /// the in-memory test and the manual Keychain test so both answer the
    /// same questions.
    #[cfg(test)]
    pub fn assert_store_contract(store: &dyn RefreshTokenStore) {
        assert_eq!(store.load(), Ok(None), "an empty store loads as None");
        assert_eq!(store.clear(), Ok(()), "clearing an empty store succeeds");

        let first = RefreshToken::new("first-refresh-token".to_owned());
        store.save(&first).expect("save first token");
        assert_eq!(store.load(), Ok(Some(first)));

        let second = RefreshToken::new("second-refresh-token".to_owned());
        store.save(&second).expect("replace the stored token");
        assert_eq!(store.load(), Ok(Some(second)), "save replaces");

        store.clear().expect("clear the stored token");
        assert_eq!(store.load(), Ok(None), "a cleared store loads as None");
        assert_eq!(store.clear(), Ok(()), "clearing twice succeeds");
    }
}

#[cfg(test)]
mod tests {
    use super::{
        testing::{assert_store_contract, MemoryStore},
        CredentialError, RefreshToken,
    };

    const SECRET: &str = "rt_secret_value_123";

    #[test]
    fn memory_store_satisfies_the_store_contract() {
        assert_store_contract(&MemoryStore::default());
    }

    #[test]
    fn bounded_store_reserves_the_encoded_retry_without_wrapping_it_twice() {
        let fits = |value: String| RefreshToken::new(value).ensure_rotation_fits(2560);
        let token = "a".repeat(2490);
        assert!(fits(token.clone()).is_ok());
        assert_eq!(
            fits(format!("{token}a")),
            Err(CredentialError::StoreFailure)
        );
        for suffix in ["é", "\\", "\n", "\u{001f}"] {
            assert_eq!(
                fits(format!("{}{suffix}", &token[..2489])),
                Err(CredentialError::StoreFailure)
            );
        }
        let retry = serde_json::json!({"token":token, "attemptId":"A".repeat(43)}).to_string();
        assert_eq!(retry.len(), 2560);
        assert!(fits(retry.clone()).is_ok());
        assert_eq!(
            fits(format!(" {retry}")),
            Err(CredentialError::StoreFailure)
        );
        assert!(fits("{invalid".into()).is_err());
    }

    #[test]
    fn debug_output_never_contains_the_token() {
        let token = RefreshToken::new(SECRET.to_owned());
        let printed = format!("{token:?} {:?} {:#?}", Some(&token), vec![&token]);
        assert!(!printed.contains(SECRET), "leaked: {printed}");
        assert!(printed.contains("<redacted>"));
    }

    #[test]
    fn the_token_crosses_the_webview_as_a_plain_json_string() {
        let token: RefreshToken =
            serde_json::from_str(&format!("\"{SECRET}\"")).expect("deserialize");
        assert_eq!(token.expose(), SECRET);
        assert_eq!(
            serde_json::to_string(&Some(token)).expect("serialize"),
            format!("\"{SECRET}\"")
        );
        assert_eq!(
            serde_json::to_string(&None::<RefreshToken>).expect("serialize"),
            "null"
        );
    }

    #[test]
    fn errors_serialize_as_a_code_and_a_fixed_message() {
        let value = serde_json::to_value(CredentialError::StoreUnavailable).expect("serialize");
        assert_eq!(
            value,
            serde_json::json!({
                "code": "credential-store-unavailable",
                "message": "the credential store is not accessible",
            })
        );
    }
}

/// Separate from credentials: permits only opening one previously verified local library.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalLibraryIdentity {
    pub version: u8,
    pub account_id: String,
    pub library_id: String,
    pub verified_at: u64,
}
impl LocalLibraryIdentity {
    pub(crate) fn decode(bytes: &[u8]) -> Result<Self, CredentialError> {
        let identity: Self =
            serde_json::from_slice(bytes).map_err(|_| CredentialError::StoredValueUnreadable)?;
        identity.validate()?;
        Ok(identity)
    }

    pub(crate) fn encode(&self) -> Result<String, CredentialError> {
        self.validate()?;
        serde_json::to_string(self).map_err(|_| CredentialError::StoreFailure)
    }

    pub fn validate(&self) -> Result<(), CredentialError> {
        let valid = |id: &str| {
            !id.is_empty()
                && id.len() <= 128
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        };
        if self.version != 1
            || !valid(&self.account_id)
            || !valid(&self.library_id)
            || self.verified_at > 9_007_199_254_740_991
        {
            return Err(CredentialError::StoredValueUnreadable);
        }
        Ok(())
    }
}
pub trait LocalLibraryIdentityStore: Send + Sync {
    fn load(&self) -> Result<Option<LocalLibraryIdentity>, CredentialError>;
    fn save(&self, identity: &LocalLibraryIdentity) -> Result<(), CredentialError>;
    fn clear(&self) -> Result<(), CredentialError>;

    /// Keep the read and conditional deletion inside a single profile lock.
    fn clear_other_account(&self, account: &str) -> Result<(), CredentialError> {
        if self.load()?.is_some_and(|old| old.account_id != account) {
            self.clear()?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod local_identity_tests {
    use super::LocalLibraryIdentity;
    #[test]
    fn local_identity_is_minimal_and_rejects_credentials_and_grants() {
        let good = serde_json::json!({"version":1,"accountId":"account-a","libraryId":"library-a","verifiedAt":123});
        let identity: LocalLibraryIdentity = serde_json::from_value(good.clone()).unwrap();
        identity.validate().unwrap();
        for field in [
            "authorization",
            "refreshToken",
            "edition",
            "sessionId",
            "roles",
        ] {
            let mut value = good.clone();
            value[field] = serde_json::json!("not-a-grant");
            assert!(serde_json::from_value::<LocalLibraryIdentity>(value).is_err());
        }
        for invalid in [
            serde_json::json!({"version":2,"accountId":"account-a","libraryId":"library-a","verifiedAt":123}),
            serde_json::json!({"version":1,"accountId":"account-a","libraryId":"../other","verifiedAt":123}),
        ] {
            let decoded: LocalLibraryIdentity = serde_json::from_value(invalid).unwrap();
            assert!(decoded.validate().is_err());
        }
    }
}
