#![cfg(target_os = "macos")]
use crystal_native_lib::local_library::commands::{
    decode_frame, encode_frame, LibraryCommandState, LibraryProfile,
};
use serde_json::json;
use std::sync::{Arc, Mutex};
use tauri_plugin_crystal_credentials::{
    CredentialError, LocalLibraryIdentity, LocalLibraryIdentityStore,
};
use tempfile::TempDir;
#[derive(Default)]
struct Protected(Mutex<Option<LocalLibraryIdentity>>);
impl LocalLibraryIdentityStore for Protected {
    fn load(&self) -> Result<Option<LocalLibraryIdentity>, CredentialError> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn save(&self, value: &LocalLibraryIdentity) -> Result<(), CredentialError> {
        *self.0.lock().unwrap() = Some(value.clone());
        Ok(())
    }
    fn clear(&self) -> Result<(), CredentialError> {
        *self.0.lock().unwrap() = None;
        Ok(())
    }
}
fn state(root: &TempDir, store: Arc<Protected>) -> LibraryCommandState {
    let profile = LibraryProfile::new(
        root.path().join("app"),
        root.path().join("production"),
        Some("identity-run".into()),
    )
    .unwrap();
    LibraryCommandState::new(profile, "https://api.example.test".into())
        .unwrap()
        .with_identity_store(store)
}
#[test]
fn offline_reopens_only_the_protected_library_and_logout_preserves_bytes() {
    let root = TempDir::new().unwrap();
    let store = Arc::new(Protected::default());
    let online = state(&root, store.clone());
    online.test_verify("account-a", "online").unwrap();
    let handle = online.open("main", "account-a", None).unwrap();
    online
        .test_reserve(&handle.handle_id, "document-one")
        .unwrap();
    let request = json!({"handleId":handle.handle_id,"operation":"append","streamId":"document-one","operationId":"operation-one"});
    let frame = encode_frame(&request, &[0, 255]).unwrap();
    let (header, body) = decode_frame(&frame).unwrap();
    online.execute("main", header, body).unwrap();
    assert!(online
        .remember_identity("other-view", &handle.handle_id)
        .is_err());
    let remembered = online.remember_identity("main", &handle.handle_id).unwrap();
    online.close("main", &handle.handle_id).unwrap();
    drop(online);
    let offline = state(&root, store.clone());
    assert_eq!(
        offline.read_identity("cold").unwrap(),
        Some(remembered.clone())
    );
    assert!(offline.open("main", "account-b", None).is_err());
    assert!(offline
        .open("main", "account-a", Some("different-library"))
        .is_err());
    let handle = offline.open("main", "account-a", None).unwrap();
    assert_eq!(handle.library_id, remembered.library_id);
    assert!(offline
        .remember_identity("main", &handle.handle_id)
        .is_err());
    offline.close("main", &handle.handle_id).unwrap();
    offline.forget_identity().unwrap();
    assert!(offline.read_identity("forgotten").unwrap().is_none());
    assert!(offline.open("main", "account-a", None).is_err());
    offline.test_verify("account-a", "reauth").unwrap();
    let reopened = offline
        .open("main", "account-a", Some(&remembered.library_id))
        .unwrap();
    let reply=offline.execute("main",json!({"handleId":reopened.handle_id,"operation":"resolve_receipt","operationId":"operation-one"}),vec![]).unwrap();
    assert_eq!(decode_frame(&reply).unwrap().0["receipt"]["sequence"], "1");
    offline.close("main", &reopened.handle_id).unwrap();
}
#[test]
fn protected_old_account_cannot_resume_over_new_online_authority() {
    let root = TempDir::new().unwrap();
    let store = Arc::new(Protected::default());
    let app = state(&root, store.clone());
    app.test_verify("account-a", "a").unwrap();
    let a = app.open("main", "account-a", None).unwrap();
    app.remember_identity("main", &a.handle_id).unwrap();
    app.close("main", &a.handle_id).unwrap();
    app.test_verify("account-b", "b").unwrap();
    assert!(app.read_identity("late-a").is_err());
    assert!(app.open("main", "account-a", None).is_err());
}
#[test]
fn offline_recovery_rebinds_only_a_verified_copy_and_preserves_the_corrupt_original() {
    use crystal_native_lib::local_library::{LibraryIdentity, LibraryStore};
    let root = TempDir::new().unwrap();
    let protected = Arc::new(Protected::default());
    let online = state(&root, protected.clone());
    online.test_verify("account-a", "online").unwrap();
    let handle = online.open("main", "account-a", None).unwrap();
    let remembered = online.remember_identity("main", &handle.handle_id).unwrap();
    online.close("main", &handle.handle_id).unwrap();
    drop(online);
    let storage = root.path().join("app/test-local-libraries/identity-run");
    let identity = LibraryIdentity::new(&handle.library_id, "account-a").unwrap();
    let mut data = LibraryStore::open(&storage, identity.clone()).unwrap();
    data.reserve_document(&identity, "document-one").unwrap();
    data.append(&identity, "document-one", "kept-operation", &[0, 255])
        .unwrap();
    let copy = data.backup(&identity, 86_400_000).unwrap();
    let original = data.path().to_owned();
    drop(data);
    let corrupt = b"damaged original";
    std::fs::write(&original, corrupt).unwrap();
    let offline = state(&root, protected.clone());
    offline.read_identity("offline").unwrap();
    assert_eq!(
        offline
            .recovery_copies("account-a", &handle.library_id)
            .unwrap()
            .len(),
        1
    );
    assert!(offline
        .recovery_copies("account-b", &handle.library_id)
        .is_err());
    let restored = offline
        .restore_recovery(
            "main",
            "account-a",
            &handle.library_id,
            &copy.copy_id,
            "restore-attempt",
        )
        .unwrap();
    assert_ne!(restored.library_id, handle.library_id);
    assert_eq!(
        protected.load().unwrap().unwrap().verified_at,
        remembered.verified_at
    );
    assert_eq!(std::fs::read(original).unwrap(), corrupt);
    let again = offline
        .restore_recovery(
            "main",
            "account-a",
            &handle.library_id,
            &copy.copy_id,
            "restore-attempt",
        )
        .unwrap();
    assert_eq!(restored.library_id, again.library_id);
    offline.close("main", &restored.handle_id).unwrap();
    offline.close("main", &again.handle_id).unwrap();
    assert!(offline
        .open("main", "account-a", Some(&handle.library_id))
        .is_err());
}
#[test]
fn reading_a_preference_cannot_cancel_an_inflight_online_account_verification() {
    let root = TempDir::new().unwrap();
    let store = Arc::new(Protected::default());
    let app = state(&root, store);
    app.test_verify("account-a", "a").unwrap();
    let handle = app.open("main", "account-a", None).unwrap();
    app.remember_identity("main", &handle.handle_id).unwrap();
    app.close("main", &handle.handle_id).unwrap();
    let next = app.test_begin_verification("b").unwrap();
    app.read_identity("preference").unwrap();
    app.test_finish_verification(next, "account-b").unwrap();
    assert!(app.read_identity("old-preference").is_err());
}
