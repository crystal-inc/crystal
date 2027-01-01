//! Synchronous lending of resource storage to Blood traversal.
//!
//! The handle is valid for one export on this thread. Callbacks catch a Rust
//! panic and report a terminal result so it cannot cross the foreign stack.

use crate::blood::CallbackHost;

pub(in crate::render::engine) fn lend<S, R>(state: S, run: impl FnOnce(usize) -> R) -> (S, R) {
    let mut host = CallbackHost::new(state);
    let result = run(std::ptr::from_mut(&mut host) as usize);
    (host.finish(), result)
}

/// The handle must name the active lend of this exact state type, and no
/// other callback may be borrowing the same host.
pub(in crate::render::engine) unsafe fn invoke<S, R>(
    handle: usize,
    callback: impl FnOnce(&mut S) -> R,
) -> Option<R> {
    // SAFETY: the matching synchronous protocol passes the same handle back.
    let host = unsafe { &mut *(handle as *mut CallbackHost<S>) };
    host.invoke(|state| Some(callback(state)))
}

struct IndexHost<'a>(&'a mut dyn FnMut(usize));

/// Invoke a Blood queue that calls back once per selected item.
pub(in crate::render::engine) fn index_queue(mut step: impl FnMut(usize), run: impl FnOnce(usize)) {
    lend(IndexHost(&mut step), run);
}

#[no_mangle]
extern "C" fn crystal_discovery_index_step(handle: usize, index: usize) -> bool {
    // SAFETY: the queue returns the handle from index_queue on this thread.
    unsafe { invoke(handle, |host: &mut IndexHost<'_>| (host.0)(index)) }.is_some()
}
