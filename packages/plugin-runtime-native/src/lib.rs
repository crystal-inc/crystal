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

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn glaze_guest_alloc(len: u32) -> u32 {
    let bytes = vec![0_u8; len as usize].into_boxed_slice();
    Box::into_raw(bytes) as *mut u8 as u32
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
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
