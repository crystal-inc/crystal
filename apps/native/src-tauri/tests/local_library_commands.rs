#![cfg(target_os = "macos")]
use crystal_native_lib::local_library::commands::{
    decode_frame, encode_frame, LibraryCommandState, LibraryProfile,
};
use crystal_native_lib::local_library::LocalLibraryError;
use serde_json::json;
use tempfile::TempDir;
#[test]
fn raw_frames_preserve_binary_and_reject_json_transport_shapes() {
    let body: Vec<u8> = (0..4096).map(|value| (value % 256) as u8).collect();
    let bytes = encode_frame(&json!({"operation":"append","handleId":"native-one","streamId":"document-one","operationId":"operation-one"}), &body).unwrap();
    let (header, decoded) = decode_frame(&bytes).unwrap();
    assert_eq!(header["operation"], "append");
    assert_eq!(decoded, body);
    assert!(decode_frame(&bytes[..bytes.len() - 1]).is_err());
    assert!(decode_frame(br#"[67,76,74,49]"#).is_err());
}
#[test]
fn test_profiles_cannot_use_the_canonical_production_root() {
    let root = TempDir::new().unwrap();
    let production = root.path().join("production");
    assert!(LibraryProfile::new(
        production.clone(),
        production.clone(),
        Some("run-one".into())
    )
    .is_err());
    let isolated = root.path().join("test-profile");
    let profile =
        LibraryProfile::new(isolated.clone(), production, Some("run-one".into())).unwrap();
    assert!(profile.storage_root().starts_with(&isolated));
    assert!(profile.storage_root().ends_with("run-one"));
}
#[test]
fn command_handles_share_the_writer_and_retire_on_account_change() {
    let root = TempDir::new().unwrap();
    let profile = LibraryProfile::new(
        root.path().join("app"),
        root.path().join("production"),
        Some("run-one".into()),
    )
    .unwrap();
    let state = LibraryCommandState::new(profile, "https://api.example.test".into()).unwrap();
    assert!(state.open("main", "account-a", None).is_err());
    state.test_verify("account-a", "epoch-a").unwrap();
    let first = state.open("main", "account-a", None).unwrap();
    let second = state.open("main", "account-a", None).unwrap();
    assert_eq!(first.library_id, second.library_id);
    state
        .test_reserve(&first.handle_id, "document-one")
        .unwrap();
    let reply = state.execute("main", json!({"handleId": first.handle_id, "operation":"append", "streamId":"document-one", "operationId":"operation-one"}), vec![0,255]).unwrap();
    assert_eq!(decode_frame(&reply).unwrap().0["receipt"]["sequence"], "1");
    state.close("main", &first.handle_id).unwrap();
    state
        .execute(
            "main",
            json!({"handleId": second.handle_id, "operation":"flush"}),
            vec![],
        )
        .unwrap();
    assert!(state
        .execute(
            "other-webview",
            json!({"handleId":second.handle_id,"operation":"flush"}),
            vec![]
        )
        .is_err());
    state.test_verify("account-b", "epoch-b").unwrap();
    assert!(matches!(
        state.execute(
            "main",
            json!({"handleId":second.handle_id,"operation":"flush"}),
            vec![]
        ),
        Err(LocalLibraryError::HandleRetired)
    ));
    state.close("main", &second.handle_id).unwrap();
    let current = state.open("main", "account-b", None).unwrap();
    assert_ne!(first.library_id, current.library_id);
    state.close("main", &current.handle_id).unwrap();
}
#[test]
fn a_late_verification_ticket_cannot_replace_a_newer_account() {
    let root = TempDir::new().unwrap();
    let profile = LibraryProfile::new(
        root.path().join("app"),
        root.path().join("production"),
        Some("run-one".into()),
    )
    .unwrap();
    let state = LibraryCommandState::new(profile, "https://api.example.test".into()).unwrap();
    let old = state.test_begin_verification("epoch-a").unwrap();
    let new = state.test_begin_verification("epoch-b").unwrap();
    state.test_finish_verification(new, "account-b").unwrap();
    assert!(state.test_finish_verification(old, "account-a").is_err());
    assert!(state.open("main", "account-a", None).is_err());
    let active = state.open("main", "account-b", None).unwrap();
    state.close("main", &active.handle_id).unwrap();
}
#[test]
fn native_verification_uses_only_the_configured_auth_endpoint_and_its_account() {
    use std::{
        collections::BTreeMap,
        io::{Read, Write},
        net::TcpListener,
    };
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        for stream in listener.incoming().take(2) {
            let mut stream = stream.unwrap();
            let mut bytes = Vec::new();
            let mut part = [0; 2048];
            loop {
                let size = stream.read(&mut part).unwrap();
                assert!(size > 0);
                bytes.extend_from_slice(&part[..size]);
                if bytes.windows(4).any(|part| part == b"\r\n\r\n") {
                    break;
                }
            }
            let request = String::from_utf8(bytes).unwrap().to_ascii_lowercase();
            assert!(request.starts_with("get /auth/session "));
            assert!(request.contains("origin: tauri://localhost"));
            assert!(request.contains("authorization: bearer test-access-token-native"));
            assert!(!request.contains("cookie:"));
            let body = r#"{"principal":{"userId":"account-a","sessionId":"session-one"},"expiresAt":4000000000000}"#;
            stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",body.len()).as_bytes()).unwrap();
        }
    });
    let root = TempDir::new().unwrap();
    let profile = LibraryProfile::new(
        root.path().join("app"),
        root.path().join("production"),
        Some("run-one".into()),
    )
    .unwrap();
    let state = LibraryCommandState::new(profile, format!("http://{address}")).unwrap();
    let mut headers = BTreeMap::new();
    headers.insert(
        "authorization".into(),
        "Bearer test-access-token-native".into(),
    );
    tokio::runtime::Runtime::new().unwrap().block_on(async {
        assert!(state
            .verify_account("account-b".into(), headers.clone(), "wrong-account".into())
            .await
            .is_err());
        assert!(state.open("main", "account-b", None).is_err());
        state
            .verify_account("account-a".into(), headers, "correct-account".into())
            .await
            .unwrap();
    });
    server.join().unwrap();
    let handle = state.open("main", "account-a", None).unwrap();
    state.close("main", &handle.handle_id).unwrap();
}
#[test]
fn large_binary_transfer_and_hydration_use_bounded_owned_frames() {
    let root = TempDir::new().unwrap();
    let profile = LibraryProfile::new(
        root.path().join("app"),
        root.path().join("production"),
        Some("run-one".into()),
    )
    .unwrap();
    let state = LibraryCommandState::new(profile, "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "epoch-a").unwrap();
    let handle = state.open("main", "account-a", None).unwrap();
    state
        .test_reserve(&handle.handle_id, "document-one")
        .unwrap();
    let bytes = vec![199; 9 * 1024 * 1024];
    let started=state.execute("main",json!({"handleId":handle.handle_id,"operation":"append_start","streamId":"document-one","operationId":"operation-one","totalLength":bytes.len().to_string()}),vec![]).unwrap();
    let transfer = decode_frame(&started).unwrap().0["transferId"]
        .as_str()
        .unwrap()
        .to_owned();
    for (index, chunk) in bytes.chunks(8 * 1024 * 1024).enumerate() {
        state.execute("main",json!({"handleId":handle.handle_id,"operation":"append_part","transferId":transfer,"offset":(index*8*1024*1024).to_string()}),chunk.to_vec()).unwrap();
    }
    let receipt = state
        .execute(
            "main",
            json!({"handleId":handle.handle_id,"operation":"append_commit","transferId":transfer}),
            vec![],
        )
        .unwrap();
    assert_eq!(
        decode_frame(&receipt).unwrap().0["receipt"]["sequence"],
        "1"
    );
    let loaded = state
        .execute(
            "main",
            json!({"handleId":handle.handle_id,"operation":"load_start","streamId":"document-one"}),
            vec![],
        )
        .unwrap();
    let load = decode_frame(&loaded).unwrap().0;
    let id = load["loadId"].as_str().unwrap();
    let mut reopened = Vec::new();
    while reopened.len() < bytes.len() {
        let part=state.execute("main",json!({"handleId":handle.handle_id,"operation":"load_part","loadId":id,"recordIndex":"0","offset":reopened.len().to_string()}),vec![]).unwrap();
        let (_, body) = decode_frame(&part).unwrap();
        assert!(body.len() <= 8 * 1024 * 1024);
        reopened.extend_from_slice(&body);
    }
    assert_eq!(reopened, bytes);
    state
        .execute(
            "main",
            json!({"handleId":handle.handle_id,"operation":"load_end","loadId":id}),
            vec![],
        )
        .unwrap();
    state.close("main", &handle.handle_id).unwrap();
}
#[cfg(feature = "e2e-runtime")]
#[test]
fn cleanup_accepts_only_handles_created_by_the_current_isolated_run() {
    let root = TempDir::new().unwrap();
    let production = root.path().join("production");
    std::fs::create_dir(&production).unwrap();
    std::fs::write(production.join("keep"), b"production").unwrap();
    let profile = LibraryProfile::new(
        root.path().join("app"),
        production.clone(),
        Some("run-one".into()),
    )
    .unwrap();
    let state = LibraryCommandState::new(profile, "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "epoch-a").unwrap();
    let handle = state.open("main", "account-a", None).unwrap();
    assert!(state.cleanup_test_handle("main", "unowned-handle").is_err());
    assert!(state
        .cleanup_test_handle("other-webview", &handle.handle_id)
        .is_err());
    state.close("main", &handle.handle_id).unwrap();
    state
        .cleanup_test_handle("main", &handle.handle_id)
        .unwrap();
    assert_eq!(
        std::fs::read(production.join("keep")).unwrap(),
        b"production"
    );
    let normal = LibraryProfile::new(root.path().join("normal"), production, None).unwrap();
    let normal = LibraryCommandState::new(normal, "https://api.example.test".into()).unwrap();
    assert!(normal
        .cleanup_test_handle("main", &handle.handle_id)
        .is_err());
}

#[test]
fn keyed_reads_are_one_snapshot_and_stream_large_batches_through_owned_frames() {
    let root = TempDir::new().unwrap();
    let profile = LibraryProfile::new(
        root.path().join("test"),
        root.path().join("production"),
        Some("keyed-run".into()),
    )
    .unwrap();
    let state = LibraryCommandState::new(profile, "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "epoch-a").unwrap();
    let lease = state.open("main", "account-a", None).unwrap();
    let bytes = vec![7u8; 5 * 1024 * 1024];
    for key in ["first", "second"] {
        let reply=state.execute("main",json!({"handleId":lease.handle_id,"operation":"values_cas","key":key,"expectedVersion":null,"delete":false}),bytes.clone()).unwrap();
        assert_eq!(decode_frame(&reply).unwrap().0["result"]["applied"], true);
    }
    let reply = state
        .execute(
            "main",
            json!({"handleId":lease.handle_id,"operation":"values_get_start"}),
            serde_json::to_vec(&vec!["first", "missing", "second"]).unwrap(),
        )
        .unwrap();
    let header = decode_frame(&reply).unwrap().0;
    assert!(header["versions"][0].is_string());
    assert!(header["versions"][1].is_null());
    for index in 0..2 {
        let reply=state.execute("main",json!({"handleId":lease.handle_id,"operation":"load_part","loadId":header["loadId"],"recordIndex":index.to_string(),"offset":"0"}),vec![]).unwrap();
        assert_eq!(decode_frame(&reply).unwrap().1, bytes);
    }
    state
        .execute(
            "main",
            json!({"handleId":lease.handle_id,"operation":"load_end","loadId":header["loadId"]}),
            vec![],
        )
        .unwrap();
    state.close("main", &lease.handle_id).unwrap();
}
#[test]
fn journal_size_answers_for_an_unpublished_stream_without_its_content() {
    let root = TempDir::new().unwrap();
    let profile = LibraryProfile::new(
        root.path().join("app"),
        root.path().join("production"),
        Some("journal-size".into()),
    )
    .unwrap();
    let state = LibraryCommandState::new(profile, "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "epoch").unwrap();
    let library = state.open("main", "account-a", None).unwrap();
    state
        .test_reserve(&library.handle_id, "document-one")
        .unwrap();
    state.execute("main",json!({"handleId":library.handle_id,"operation":"append","streamId":"document-one","operationId":"populate"}),vec![0,0]).unwrap();
    let response = state.execute("main",json!({"handleId":library.handle_id,"operation":"journal_size","streamId":"document-one"}),vec![]).unwrap();
    let (header, bytes) = decode_frame(&response).unwrap();
    assert_eq!(
        header,
        json!({"kind":"ok","checkpointBytes":"0","updateCount":"1","updateBytes":"2","largestUpdateBytes":"2"})
    );
    assert!(bytes.is_empty());
    state.close("main", &library.handle_id).unwrap();
}
#[test]
fn document_admission_never_seeds_unknown_or_private_import_streams() {
    let root = TempDir::new().unwrap();
    let profile = LibraryProfile::new(
        root.path().join("app"),
        root.path().join("production"),
        Some("document-admission".into()),
    )
    .unwrap();
    let state = LibraryCommandState::new(profile, "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "epoch").unwrap();
    let library = state.open("main", "account-a", None).unwrap();
    let check = || json!({"handleId":library.handle_id,"operation":"document_admission","streamId":"missing-document"});
    assert!(state.execute("main", check(), vec![]).is_err());
    let reply=state.execute("main",json!({"handleId":library.handle_id,"operation":"reserve_workspace","streamId":"missing-document","attemptId":"attempt-one"}),vec![]).unwrap();
    let reservation = decode_frame(&reply).unwrap().0["reservation"].clone();
    assert!(state.execute("main", check(), vec![]).is_err());
    state.execute("main",json!({"handleId":library.handle_id,"operation":"append","streamId":"missing-document","operationId":"populate"}),vec![0,0]).unwrap();
    for stage in ["populated", "published"] {
        state.execute("main",json!({"handleId":library.handle_id,"operation":"reservation_mark","reservation":reservation,"state":stage}),vec![]).unwrap();
    }
    let response = state.execute("main", check(), vec![]).unwrap();
    let (header, bytes) = decode_frame(&response).unwrap();
    assert_eq!(header["kind"], "ok");
    assert_eq!(header["documentBytes"], "2");
    assert!(bytes.is_empty());
    state.close("main", &library.handle_id).unwrap();
}

#[test]
fn migration_publication_rejects_a_stale_head_and_replays_only_matching_operations() {
    let root = TempDir::new().unwrap();
    let profile = LibraryProfile::new(
        root.path().join("app"),
        root.path().join("production"),
        Some("migration-cas".into()),
    )
    .unwrap();
    let state = LibraryCommandState::new(profile, "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "epoch").unwrap();
    let handle = state.open("main", "account-a", None).unwrap();
    state
        .test_reserve(&handle.handle_id, "document-one")
        .unwrap();
    let header = json!({"handleId": handle.handle_id, "operation":"publish_migration", "streamId":"document-one", "operationId":"migration-one", "expectedSequence":"0"});
    let first = state.execute("main", header.clone(), vec![0, 255]).unwrap();
    assert_eq!(decode_frame(&first).unwrap().0["receipt"]["sequence"], "1");
    state.execute("main", json!({"handleId":handle.handle_id, "operation":"append", "streamId":"document-one", "operationId":"later-edit"}), vec![3]).unwrap();
    let replayed = state.execute("main", header.clone(), vec![0, 255]).unwrap();
    assert_eq!(
        decode_frame(&replayed).unwrap().0["receipt"],
        decode_frame(&first).unwrap().0["receipt"]
    );
    assert!(matches!(
        state.execute("main", header, vec![9]),
        Err(LocalLibraryError::OperationConflict)
    ));
    assert_eq!(state.execute("main", json!({"handleId":handle.handle_id, "operation":"publish_migration", "streamId":"document-one", "operationId":"migration-two", "expectedSequence":"0"}), vec![4]).unwrap_err().code(), "MIGRATION_CONFLICT");
    state.close("main", &handle.handle_id).unwrap();
}

#[test]
fn large_migration_publication_checks_the_head_at_final_commit() {
    let root = TempDir::new().unwrap();
    let profile = LibraryProfile::new(
        root.path().join("app"),
        root.path().join("production"),
        Some("migration-large".into()),
    )
    .unwrap();
    let state = LibraryCommandState::new(profile, "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "epoch").unwrap();
    let handle = state.open("main", "account-a", None).unwrap();
    state
        .test_reserve(&handle.handle_id, "document-one")
        .unwrap();
    let bytes = vec![137; 8 * 1024 * 1024 + 17];
    for (operation, expected, conflict) in
        [("migration-one", "0", false), ("migration-two", "1", true)]
    {
        let started = state.execute("main", json!({"handleId":handle.handle_id, "operation":"publish_migration_start", "streamId":"document-one", "operationId":operation, "expectedSequence":expected, "totalLength":bytes.len().to_string()}), vec![]).unwrap();
        let transfer = decode_frame(&started).unwrap().0["transferId"]
            .as_str()
            .unwrap()
            .to_owned();
        for (index, chunk) in bytes.chunks(8 * 1024 * 1024).enumerate() {
            state.execute("main", json!({"handleId":handle.handle_id, "operation":"append_part", "transferId":transfer, "offset":(index * 8 * 1024 * 1024).to_string()}), chunk.to_vec()).unwrap();
        }
        if conflict {
            state.execute("main", json!({"handleId":handle.handle_id, "operation":"append", "streamId":"document-one", "operationId":"intervening-edit"}), vec![3]).unwrap();
        }
        let result = state.execute("main", json!({"handleId":handle.handle_id, "operation":"append_commit", "transferId":transfer}), vec![]);
        if conflict {
            assert_eq!(result.unwrap_err().code(), "MIGRATION_CONFLICT");
            let resolved = state.execute("main", json!({"handleId":handle.handle_id, "operation":"resolve_receipt", "operationId":operation}), vec![]).unwrap();
            assert!(decode_frame(&resolved).unwrap().0["receipt"].is_null());
        } else {
            assert_eq!(
                decode_frame(&result.unwrap()).unwrap().0["receipt"]["sequence"],
                "1"
            );
        }
    }
    state.close("main", &handle.handle_id).unwrap();
}

#[test]
fn replacing_a_dead_page_reclaims_loads_without_closing_the_replacement() {
    let root = TempDir::new().unwrap();
    let profile = LibraryProfile::new(
        root.path().join("app"),
        root.path().join("prod"),
        Some("recovery".into()),
    )
    .unwrap();
    let state = std::sync::Arc::new(
        LibraryCommandState::new(profile, "https://api.example.test".into()).unwrap(),
    );
    state.test_verify("account-a", "epoch-a").unwrap();
    let other = state.open("other", "account-a", None).unwrap();
    let setup = state.open("main", "account-a", None).unwrap();
    state
        .test_reserve(&setup.handle_id, "document-one")
        .unwrap();
    state.execute("main",json!({"handleId":setup.handle_id, "operation":"append","streamId":"document-one","operationId":"entry"}), vec![3;256]).unwrap();
    state.close("main", &setup.handle_id).unwrap();
    for _ in 0..6 {
        let old = state.open("main", "account-a", None).unwrap();
        state.execute("main",json!({"handleId":old.handle_id, "operation":"load_start", "streamId":"document-one"}),vec![]).unwrap();
        let cleanup = state.retire_main_page();
        let new = state.open("main", "account-a", None).unwrap();
        cleanup();
        assert!(state.path_for_reveal("main", &old.handle_id).is_err());
        assert!(state.path_for_reveal("main", &new.handle_id).is_ok());
        assert!(state.path_for_reveal("other", &other.handle_id).is_ok());
        state.close("main", &new.handle_id).unwrap();
    }
    state.close("other", &other.handle_id).unwrap();
    state.assert_closed().unwrap();
}

#[test]
fn a_reader_can_release_after_the_last_writes_are_durable() {
    let root = TempDir::new().unwrap();
    let profile = LibraryProfile::new(
        root.path().join("app"),
        root.path().join("prod"),
        Some("closing".into()),
    )
    .unwrap();
    let state = LibraryCommandState::new(profile, "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "epoch-a").unwrap();
    let editor = state.open("main", "account-a", None).unwrap();
    let picture = state.open("main", "account-a", None).unwrap();
    state
        .test_reserve(&editor.handle_id, "document-one")
        .unwrap();
    state
        .execute(
            "main",
            json!({
                "handleId":editor.handle_id, "operation":"append", "streamId":"document-one",
                "operationId":"entry"
            }),
            vec![3; 256],
        )
        .unwrap();
    state
        .execute(
            "main",
            json!({
                "handleId":picture.handle_id, "operation":"load_start", "streamId":"document-one"
            }),
            vec![],
        )
        .unwrap();
    state.close("main", &editor.handle_id).unwrap();
    assert!(state.assert_closed().is_err());
    state.flush_open_writers().unwrap();
    state.close("main", &picture.handle_id).unwrap();
    state.assert_closed().unwrap();
}
