//! Bound each synchronous native service to its originating Rust stack.

use std::panic::{catch_unwind, resume_unwind, AssertUnwindSafe};

use crate::blood::CallbackHost;

/// The export borrows the handle synchronously. Resume a callback's panic on
/// this Rust stack, before interpreting the export's result or trap.
pub(crate) fn run<T, R>(state: T, export: impl FnOnce(u64) -> R) -> (T, R) {
    let mut host = CallbackHost::new(state);
    let handle = std::ptr::from_mut(&mut host) as u64;
    let result = catch_unwind(AssertUnwindSafe(|| export(handle)));
    let state = host.finish();
    match result {
        Ok(value) => (state, value),
        Err(payload) => resume_unwind(payload),
    }
}

/// # Safety
/// The handle must be the live synchronous borrow from `run` for exactly
/// this state type. Only one callback may access it at a time.
pub(crate) unsafe fn invoke<T, R: Default>(handle: u64, callback: impl FnOnce(&mut T) -> R) -> R {
    // SAFETY: the matching native service only receives its own handle.
    let host = unsafe { &mut *(handle as *mut CallbackHost<T>) };
    host.invoke(callback)
}
