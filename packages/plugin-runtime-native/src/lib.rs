mod guest;
mod limits;
pub mod rpc;
mod wire;

pub use guest::{
    GuestError, GuestErrorKind, GuestOutput, GuestProgram, execute_guest, execute_guest_with_limits,
};
pub use limits::{CancellationToken, ExecutionLimits};
pub use wire::{GuestExecutionRequest, WireExecutionLimits, execute_wire};

pub const ENGINE_VERSION: &str = "QuickJS-NG 0.15.1";

/// Owned response returned across the native helper's C ABI.
///
/// The caller must release non-empty buffers with [`glaze_guest_buffer_free`].
/// Panics are contained here because unwinding across Swift/Objective-C is undefined.
#[cfg(not(target_arch = "wasm32"))]
#[repr(C)]
pub struct GlazeGuestBuffer {
    pub ptr: *mut u8,
    pub len: usize,
}

#[cfg(not(target_arch = "wasm32"))]
#[unsafe(no_mangle)]
/// Execute one wire request and transfer ownership of the response allocation.
///
/// # Safety
///
/// When `request_len` is non-zero, `request_ptr` must point to a readable buffer
/// of at least that length for the duration of the call. The returned non-empty
/// buffer must be released exactly once with [`glaze_guest_buffer_free`].
pub unsafe extern "C" fn glaze_guest_execute_copy(
    request_ptr: *const u8,
    request_len: usize,
) -> GlazeGuestBuffer {
    let response = std::panic::catch_unwind(|| {
        if request_ptr.is_null() && request_len != 0 {
            return br#"{"status":"error","kind":"InvalidProgram","message":"null request buffer"}"#
                .to_vec();
        }
        let request = if request_len == 0 {
            &[]
        } else {
            // SAFETY: The C ABI requires a readable request buffer for the duration of this call.
            unsafe { std::slice::from_raw_parts(request_ptr, request_len) }
        };
        execute_wire(request)
    })
    .unwrap_or_else(|_| {
        br#"{"status":"error","kind":"Internal","message":"guest runtime panicked"}"#.to_vec()
    });
    let mut response = response.into_boxed_slice();
    let buffer = GlazeGuestBuffer {
        ptr: response.as_mut_ptr(),
        len: response.len(),
    };
    std::mem::forget(response);
    buffer
}

#[cfg(not(target_arch = "wasm32"))]
#[unsafe(no_mangle)]
/// Release a response allocated by [`glaze_guest_execute_copy`].
///
/// # Safety
///
/// A non-empty buffer must be the exact allocation returned by
/// [`glaze_guest_execute_copy`] and must not have been freed previously.
pub unsafe extern "C" fn glaze_guest_buffer_free(buffer: GlazeGuestBuffer) {
    if buffer.ptr.is_null() || buffer.len == 0 {
        return;
    }
    let slice = std::ptr::slice_from_raw_parts_mut(buffer.ptr, buffer.len);
    // SAFETY: The buffer originated from `glaze_guest_execute_copy` and is freed once.
    drop(unsafe { Box::from_raw(slice) });
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod native_ffi_tests {
    use super::*;

    #[test]
    fn native_ffi_owns_a_copy_and_returns_canonical_wire_errors() {
        let request = b"not json";
        // SAFETY: The request is readable for the call and the returned allocation is freed once.
        let buffer = unsafe { glaze_guest_execute_copy(request.as_ptr(), request.len()) };
        assert!(!buffer.ptr.is_null());
        let response = unsafe { std::slice::from_raw_parts(buffer.ptr, buffer.len) };
        assert!(
            std::str::from_utf8(response)
                .unwrap()
                .contains("InvalidProgram")
        );
        unsafe { glaze_guest_buffer_free(buffer) };
    }
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn glaze_guest_alloc(len: u32) -> u32 {
    let bytes = vec![0_u8; len as usize].into_boxed_slice();
    Box::into_raw(bytes) as *mut u8 as u32
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
/// Release guest linear-memory allocated by [`glaze_guest_alloc`].
///
/// # Safety
///
/// `ptr` and `len` must describe one live allocation returned by
/// [`glaze_guest_alloc`], and the allocation must be released exactly once.
pub unsafe extern "C" fn glaze_guest_dealloc(ptr: u32, len: u32) {
    if len == 0 {
        return;
    }
    let slice = std::ptr::slice_from_raw_parts_mut(ptr as *mut u8, len as usize);
    drop(unsafe { Box::from_raw(slice) });
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn glaze_guest_execute(ptr: u32, len: u32) -> u64 {
    let request = unsafe { std::slice::from_raw_parts(ptr as *const u8, len as usize) };
    let response = execute_wire(request).into_boxed_slice();
    let response_len = response.len() as u32;
    let response_ptr = Box::into_raw(response) as *mut u8 as u32;
    ((response_len as u64) << 32) | response_ptr as u64
}
