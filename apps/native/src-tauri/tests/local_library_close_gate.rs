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
