#![cfg(target_os = "macos")]
use crystal_native_lib::local_close::{CloseGate, CloseKind};
#[test]
fn close_and_quit_wait_for_the_exact_current_frontend_owner() {
    let gate = CloseGate::default();
    assert!(!gate.request(CloseKind::Quit).unwrap().intercept);
    let first = gate.arm().unwrap();
    let window = gate.request(CloseKind::Window).unwrap().request.unwrap();
    assert_eq!(window.owner, first.owner);
    let quit = gate.request(CloseKind::Quit).unwrap().request.unwrap();
    assert_eq!(window.ticket, quit.ticket);
    let next = gate.arm().unwrap();
    assert!(gate.complete(&first.owner, &window.ticket).is_err());
    gate.disarm(&first.owner).unwrap();
    assert!(gate.request(CloseKind::Window).unwrap().intercept);
    assert_eq!(
        gate.complete(&next.owner, &window.ticket).unwrap(),
        CloseKind::Quit
    );
    assert!(!gate.request(CloseKind::Quit).unwrap().intercept);
}
#[test]
fn failed_drain_can_cancel_the_intent_without_disarming_data_protection() {
    let gate = CloseGate::default();
    let owner = gate.arm().unwrap();
    let request = gate.request(CloseKind::Quit).unwrap().request.unwrap();
    gate.cancel(&owner.owner, &request.ticket).unwrap();
    assert!(gate.complete(&owner.owner, &request.ticket).is_err());
    let next = gate.request(CloseKind::Window).unwrap().request.unwrap();
    assert_ne!(next.ticket, request.ticket);
    assert_eq!(
        gate.complete(&owner.owner, &next.ticket).unwrap(),
        CloseKind::Window
    );
}

#[test]
fn appkit_quit_owns_the_reply_even_when_window_and_tauri_exit_join() {
    let gate = CloseGate::default();
    assert!(!gate.request(CloseKind::AppKitQuit).unwrap().intercept);
    let owner = gate.arm().unwrap().owner;
    let close = gate.request(CloseKind::Window).unwrap().request.unwrap();
    for kind in [
        CloseKind::AppKitQuit,
        CloseKind::Quit,
        CloseKind::Window,
        CloseKind::Update,
        CloseKind::AppKitQuit,
    ] {
        let request = gate.request(kind).unwrap().request.unwrap();
        assert_eq!(request.ticket, close.ticket);
    }
    assert_eq!(
        gate.complete(&owner, &close.ticket).unwrap(),
        CloseKind::AppKitQuit
    );
    assert!(gate.complete(&owner, &close.ticket).is_err());
    assert!(!gate.request(CloseKind::Quit).unwrap().intercept);
}

#[test]
fn only_the_current_owner_can_refuse_a_pending_appkit_quit() {
    let gate = CloseGate::default();
    let old = gate.arm().unwrap().owner;
    let quit = gate
        .request(CloseKind::AppKitQuit)
        .unwrap()
        .request
        .unwrap();
    let next = gate.arm().unwrap();
    assert!(gate.cancel(&old, &quit.ticket).is_err());
    assert_eq!(gate.disarm(&old).unwrap(), None);
    assert_eq!(
        gate.cancel(&next.owner, &quit.ticket).unwrap(),
        CloseKind::AppKitQuit
    );
    assert!(gate.request(CloseKind::AppKitQuit).unwrap().intercept);
    assert_eq!(
        gate.disarm(&next.owner).unwrap(),
        Some(CloseKind::AppKitQuit)
    );
    assert_eq!(gate.disarm(&next.owner).unwrap(), None);
}

#[test]
fn an_update_waits_for_the_open_writer_before_requesting_a_restart() {
    let gate = CloseGate::default();
    let owner = gate.arm().unwrap().owner;
    let restart = gate.request(CloseKind::Update).unwrap().request.unwrap();
    let window = gate.request(CloseKind::Window).unwrap().request.unwrap();
    assert_eq!(restart.ticket, window.ticket);
    assert_eq!(
        gate.complete(&owner, &restart.ticket).unwrap(),
        CloseKind::Update
    );
    assert!(!gate.request(CloseKind::Quit).unwrap().intercept);
}

#[test]
fn review_the_delegate_contract_when_upgrading_tao() {
    // The delegate is installed at runtime. Check for an upstream
    // applicationShouldTerminate: before accepting a new Tao version.
    assert!(include_str!("../Cargo.lock").contains("name = \"tao\"\nversion = \"0.38.0\""));
}
