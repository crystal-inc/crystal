#![cfg(target_os = "macos")]
use crystal_native_lib::local_library::commands::{
    decode_frame, LibraryCommandState, LibraryProfile,
};
use crystal_native_lib::local_library::{LibraryIdentity, LibraryStore, LocalLibraryError};
use serde_json::{json, Value};
use tempfile::TempDir;

fn fixture() -> (TempDir, LibraryCommandState, String) {
    let root = TempDir::new().unwrap();
    let profile = LibraryProfile::new(
        root.path().join("test"),
        root.path().join("production"),
        Some("boundaries".into()),
    )
    .unwrap();
    let state = LibraryCommandState::new(profile, "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "epoch").unwrap();
    let handle = state.open("main", "account-a", None).unwrap().handle_id;
    (root, state, handle)
}
fn request(
    state: &LibraryCommandState,
    handle: &str,
    mut header: Value,
    body: Vec<u8>,
) -> (Value, Vec<u8>) {
    header["handleId"] = json!(handle);
    decode_frame(&state.execute("main", header, body).unwrap()).unwrap()
}
fn start(state: &LibraryCommandState, handle: &str, size: usize, expected: Value) -> Value {
    request(state, handle, json!({"operation":"values_cas_start","key":"large","expectedVersion":expected,"totalLength":size.to_string()}), vec![]).0["transferId"].clone()
}
fn parts(state: &LibraryCommandState, handle: &str, id: &Value, bytes: &[u8]) {
    for (index, part) in bytes.chunks(8 * 1024 * 1024).enumerate() {
        request(
            state,
            handle,
            json!({"operation":"append_part","transferId":id,"offset":(index*8*1024*1024).to_string()}),
            part.to_vec(),
        );
    }
}
fn read(
    state: &LibraryCommandState,
    handle: &str,
    keys: &[String],
) -> (Vec<Option<String>>, Vec<Vec<u8>>) {
    let header = request(
        state,
        handle,
        json!({"operation":"values_get_start"}),
        serde_json::to_vec(keys).unwrap(),
    )
    .0;
    let inline: Option<Vec<Option<String>>> = header
        .get("versions")
        .map(|value| serde_json::from_value(value.clone()).unwrap());
    let count = inline
        .as_ref()
        .map(|values| values.iter().filter(|v| v.is_some()).count())
        .unwrap_or_else(|| {
            header["recordCount"]
                .as_str()
                .unwrap()
                .parse::<usize>()
                .unwrap()
        });
    let mut records = Vec::new();
    for index in 0..count {
        let mut bytes = Vec::new();
        loop {
            let (part, body) = request(
                state,
                handle,
                json!({"operation":"load_part","loadId":header["loadId"],"recordIndex":index.to_string(),"offset":bytes.len().to_string()}),
                vec![],
            );
            bytes.extend(body);
            if bytes.len()
                == part["totalLength"]
                    .as_str()
                    .unwrap()
                    .parse::<usize>()
                    .unwrap()
            {
                break;
            }
        }
        records.push(bytes);
    }
    request(
        state,
        handle,
        json!({"operation":"load_end","loadId":header["loadId"]}),
        vec![],
    );
    let versions = inline.unwrap_or_else(|| serde_json::from_slice(&records.remove(0)).unwrap());
    (versions, records)
}
#[test]
fn keyed_cas_streams_frame_boundaries_and_the_full_image_budget_then_reopens() {
    let (_root, state, handle) = fixture();
    let mut expected = Value::Null;
    for size in [8 * 1024 * 1024, 8 * 1024 * 1024 + 1, 64 * 1024 * 1024 + 1] {
        let bytes = vec![19; size];
        let id = start(&state, &handle, size, expected.clone());
        parts(&state, &handle, &id, &bytes);
        let reply = request(
            &state,
            &handle,
            json!({"operation":"append_commit","transferId":id}),
            vec![],
        )
        .0;
        assert_eq!(reply["result"]["applied"], true);
        expected = reply["result"]["version"].clone();
        // Simulate a lost response: retry CAS against its old version cannot overwrite the committed body.
        let (versions, records) = read(&state, &handle, &["large".into()]);
        assert_eq!(versions[0].as_deref(), expected.as_str());
        assert_eq!(records, vec![bytes]);
    }
    let library = state.open("main", "account-a", None).unwrap();
    state.close("main", &handle).unwrap();
    state.close("main", &library.handle_id).unwrap();
    let reopened = state
        .open("main", "account-a", Some(&library.library_id))
        .unwrap();
    assert_eq!(
        read(&state, &reopened.handle_id, &["large".into()]).1[0].len(),
        64 * 1024 * 1024 + 1
    );
    state.close("main", &reopened.handle_id).unwrap();
}
#[test]
fn staged_cas_is_invisible_and_checks_version_only_at_commit() {
    let (_root, state, handle) = fixture();
    let other = state.open("main", "account-a", None).unwrap();
    let bytes = vec![31; 9 * 1024 * 1024];
    let id = start(&state, &handle, bytes.len(), Value::Null);
    parts(&state, &handle, &id, &bytes);
    assert_eq!(read(&state, &handle, &["large".into()]).0, vec![None]);
    assert!(state
        .execute(
            "main",
            json!({"handleId":other.handle_id,"operation":"append_commit","transferId":id}),
            vec![]
        )
        .is_err());
    request(
        &state,
        &other.handle_id,
        json!({"operation":"values_cas","key":"large","expectedVersion":null,"delete":false}),
        vec![3],
    );
    let reply = request(
        &state,
        &handle,
        json!({"operation":"append_commit","transferId":id}),
        vec![],
    )
    .0;
    assert_eq!(reply["result"]["applied"], false);
    assert_eq!(read(&state, &handle, &["large".into()]).1, vec![vec![3]]);
    let incomplete = start(
        &state,
        &handle,
        bytes.len(),
        reply["result"]["version"].clone(),
    );
    assert!(state
        .execute(
            "main",
            json!({"handleId":handle,"operation":"append_commit","transferId":incomplete}),
            vec![]
        )
        .is_err());
    assert_eq!(read(&state, &handle, &["large".into()]).1, vec![vec![3]]);
    state.close("main", &other.handle_id).unwrap();
    state.close("main", &handle).unwrap();
}
#[test]
fn many_key_snapshot_streams_metadata_and_survives_a_writer_during_drain() {
    let (_root, state, handle) = fixture();
    let keys: Vec<_> = (0..6000).map(|i| format!("key-{i}")).collect();
    for (i, key) in keys.iter().enumerate() {
        request(
            &state,
            &handle,
            json!({"operation":"values_cas","key":key,"expectedVersion":null,"delete":false}),
            (i as u32).to_le_bytes().to_vec(),
        );
    }
    let mut requested = keys.clone();
    requested.extend(["missing".into(), keys[0].clone()]);
    let snapshot = request(
        &state,
        &handle,
        json!({"operation":"values_get_start"}),
        serde_json::to_vec(&requested).unwrap(),
    )
    .0;
    request(
        &state,
        &handle,
        json!({"operation":"values_cas","key":keys[0],"expectedVersion":"1","delete":false}),
        vec![2],
    );
    let metadata = request(
        &state,
        &handle,
        json!({"operation":"load_part","loadId":snapshot["loadId"],"recordIndex":"0","offset":"0"}),
        vec![],
    )
    .1;
    assert!(metadata.len() > 16 * 1024);
    let versions: Vec<Option<String>> = serde_json::from_slice(&metadata).unwrap();
    assert_eq!(versions.len(), requested.len());
    for (i, version) in versions[..6000].iter().enumerate() {
        assert_eq!(version.as_deref(), Some((i + 1).to_string().as_str()));
    }
    assert_eq!(versions[6000], None);
    assert_eq!(versions[6001], versions[0]);
    for index in 1..=6001 {
        let body = request(&state, &handle, json!({"operation":"load_part","loadId":snapshot["loadId"],"recordIndex":index.to_string(),"offset":"0"}), vec![]).1;
        assert_eq!(body, (((index - 1) % 6000) as u32).to_le_bytes().to_vec());
    }
    request(
        &state,
        &handle,
        json!({"operation":"load_end","loadId":snapshot["loadId"]}),
        vec![],
    );
    assert_eq!(read(&state, &handle, &[keys[0].clone()]).1, vec![vec![2]]);
    state.close("main", &handle).unwrap();
}
#[test]
fn oversized_value_disk_full_cannot_publish_partial_bytes() {
    let root = TempDir::new().unwrap();
    let identity = LibraryIdentity::new("library-a", "account-a").unwrap();
    let mut store = LibraryStore::create(root.path(), identity.clone()).unwrap();
    let initial = store
        .compare_exchange_value(&identity, "large", None, Some(&[3]))
        .unwrap();
    store.test_limit_pages(20).unwrap();
    assert!(matches!(
        store.compare_exchange_value(
            &identity,
            "large",
            initial.version.as_deref(),
            Some(&vec![1; 9 * 1024 * 1024])
        ),
        Err(LocalLibraryError::DiskFull)
    ));
    let held = store.get_values(&identity, &["large".into()]).unwrap();
    assert_eq!(held[0].value, Some(vec![3]));
    assert_eq!(held[0].version, initial.version);
}
