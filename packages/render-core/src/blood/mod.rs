//! Shared boundary for the statically linked Blood renderer on Apple Silicon.
//! A trapped export returns a zero sentinel. Never interpret it as a valid
//! measurement, rendering decision or resource handle.
pub(crate) mod frame;

use std::any::Any;
use std::panic::{catch_unwind, resume_unwind, AssertUnwindSafe};

use std::ffi::{c_char, CStr};

unsafe extern "C" {
    fn blood_last_trap_code() -> i32;
    fn blood_last_trap_msg() -> *const c_char;
}

/// Run a single export and check its result on the same thread, including void calls.
#[inline]
pub(crate) fn checked<T>(call: impl FnOnce() -> T) -> T {
    let value = call();
    // SAFETY: the Blood runtime owns this thread's diagnostic until the next call.
    let code = unsafe { blood_last_trap_code() };
    if code != 0 {
        let message = unsafe { blood_last_trap_msg() };
        if message.is_null() {
            panic!("Blood renderer trap {code}");
        }
        // SAFETY: a non-null message is a runtime-owned NUL-terminated string.
        let reason = unsafe { CStr::from_ptr(message) }.to_string_lossy();
        panic!("Blood renderer trap {code}: {reason}");
    }
    value
}

/// A synchronous borrow lent to a Blood service. Never unwind through the
/// foreign stack. After the first panic, callbacks return their abort/default
/// value until the caller can resume unwinding on the original Rust stack.
pub(crate) struct CallbackHost<T> {
    state: T,
    panic: Option<Box<dyn Any + Send>>,
}

impl<T> CallbackHost<T> {
    pub(crate) fn new(state: T) -> Self {
        Self { state, panic: None }
    }

    pub(crate) fn invoke<R: Default>(&mut self, callback: impl FnOnce(&mut T) -> R) -> R {
        if self.panic.is_some() {
            return R::default();
        }
        match catch_unwind(AssertUnwindSafe(|| callback(&mut self.state))) {
            Ok(result) => result,
            Err(payload) => {
                self.panic = Some(payload);
                R::default()
            }
        }
    }

    pub(crate) fn finish(self) -> T {
        if let Some(payload) = self.panic {
            resume_unwind(payload);
        }
        self.state
    }
}
