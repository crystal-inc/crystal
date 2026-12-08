mod guest;
#[cfg(feature = "native-host")]
pub mod host;
mod limits;
#[cfg(all(target_os = "macos", feature = "macos-host"))]
pub mod platform;
pub mod rpc;
mod wire;

pub use guest::{GuestError, GuestErrorKind, GuestProgram, GuestSession, GuestSessionState};
pub use limits::{CancellationToken, ExecutionLimits};
pub use wire::{GuestSessionRequest, WireExecutionLimits, execute_session_wire};

pub const ENGINE_VERSION: &str = "QuickJS-NG 0.18.0";

// Native host embeddings call [`execute_session_wire`] directly (see
// `platform::macos::service`) — there is no native C ABI. The wasm embedding
// exports the linear-memory shims below.

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn crystal_guest_alloc(len: u32) -> u32 {
    let bytes = vec![0_u8; len as usize].into_boxed_slice();
    Box::into_raw(bytes) as *mut u8 as u32
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
/// Release guest linear-memory allocated by [`crystal_guest_alloc`].
///
/// # Safety
///
/// `ptr` and `len` must describe one live allocation returned by
/// [`crystal_guest_alloc`], and the allocation must be released exactly once.
pub unsafe extern "C" fn crystal_guest_dealloc(ptr: u32, len: u32) {
    if len == 0 {
        return;
    }
    let slice = std::ptr::slice_from_raw_parts_mut(ptr as *mut u8, len as usize);
    drop(unsafe { Box::from_raw(slice) });
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn crystal_guest_session(ptr: u32, len: u32) -> u64 {
    let request = unsafe { std::slice::from_raw_parts(ptr as *const u8, len as usize) };
    let response = execute_session_wire(request).into_boxed_slice();
    let response_len = response.len() as u32;
    let response_ptr = Box::into_raw(response) as *mut u8 as u32;
    ((response_len as u64) << 32) | response_ptr as u64
}
