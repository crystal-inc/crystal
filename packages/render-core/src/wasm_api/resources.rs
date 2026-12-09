use super::state::with_state_mut;

static mut PROGRAM_DIAGNOSTICS_BUF: Vec<u8> = Vec::new();

#[no_mangle]
pub extern "C" fn register_asset(id: u32, ptr: *const u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec();
    with_state_mut(|state| {
        if let Some(state) = state {
            state.register_asset(id, bytes);
        }
    });
}

#[no_mangle]
pub extern "C" fn register_asset_rgba(id: u32, ptr: *const u8, len: usize, w: u32, h: u32) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let rgba = unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec();
    with_state_mut(|state| {
        if let Some(state) = state {
            state.register_asset_rgba(id, rgba, w, h);
        }
    });
}

#[no_mangle]
pub extern "C" fn unregister_asset(id: u32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.unregister_asset(id);
        }
    });
}

#[no_mangle]
pub extern "C" fn register_font(
    family_id: u32,
    face_id: u32,
    ptr: *const u8,
    len: usize,
    weight: u32,
    style: u8,
    flags: u8,
) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    with_state_mut(|state| {
        if let Some(state) = state {
            state.register_font(family_id, face_id, bytes, weight, style, flags);
        }
    });
}

#[no_mangle]
pub extern "C" fn unregister_font(_id: u32, _weight: u32, _style: u8) {}

#[no_mangle]
pub extern "C" fn supports_frame_growth() -> u32 {
    1
}

#[no_mangle]
pub extern "C" fn supports_animation_instance_transitions() -> u32 {
    1
}

#[no_mangle]
pub extern "C" fn supports_animation_follow() -> u32 {
    1
}

#[no_mangle]
pub extern "C" fn register_animation_clip(id: u32, ptr: *const u8, len: usize) {
    if ptr.is_null()
        || len == 0
        || len > render_core::delta::generated_layout_v2::ANIMATION_MAX_BYTES
    {
        return;
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    with_state_mut(|state| {
        if let Some(state) = state {
            let _ = state.register_animation_clip(id, bytes);
        }
    });
}

/// Register one program definition (the shared contract's registration
/// payload). Returns a `REGISTER_PROGRAM_*` status; `-1` when no renderer is
/// initialized or no payload was passed.
#[no_mangle]
pub extern "C" fn register_program(ptr: *const u8, len: usize) -> i32 {
    if ptr.is_null() || len == 0 {
        return -1;
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    with_state_mut(|state| match state {
        Some(state) => state.register_program(bytes),
        None => -1,
    })
}

/// Drain the program compile diagnostics as UTF-8 JSON
/// (`[{"wireId":n,"message":"…"}]`, at most 64 KiB). Returns a pointer to the
/// bytes; read their length with `program_diagnostics_len` straight after.
/// The buffer is valid until the next call. Null when no renderer exists.
#[no_mangle]
pub extern "C" fn take_program_diagnostics() -> *const u8 {
    let bytes = with_state_mut(|state| state.map(|state| state.take_program_diagnostics()));
    let Some(bytes) = bytes else {
        return std::ptr::null();
    };
    unsafe { PROGRAM_DIAGNOSTICS_BUF = bytes };
    unsafe { (*(&raw const PROGRAM_DIAGNOSTICS_BUF)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn program_diagnostics_len() -> usize {
    unsafe { (*&raw const PROGRAM_DIAGNOSTICS_BUF).len() }
}

#[no_mangle]
pub extern "C" fn unregister_program(id: u32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.unregister_program(id);
        }
    });
}
