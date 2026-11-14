use render_core::metrics::frame_metrics;
use render_core::render::engine::{pack_frame_metrics, FRAME_METRICS_BYTES};
use render_core::render::paint::save_layer_count;
use render_core::render::{Clock, FrameType};

use super::state::{with_state, with_state_mut};

extern "C" {
    fn emscripten_get_now() -> f64;
}

pub(super) struct MonotonicClock;

impl Clock for MonotonicClock {
    fn now_ms(&self) -> f64 {
        unsafe { emscripten_get_now() }
    }
}

#[no_mangle]
pub extern "C" fn apply_deltas(ptr: *const u8, len: usize) -> i32 {
    if ptr.is_null() || len == 0 {
        return 0;
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    with_state_mut(|state| state.map_or(-9, |state| state.apply_deltas(bytes)))
}

#[no_mangle]
pub extern "C" fn set_viewport(x: f32, y: f32, scale: f32, w: f32, h: f32, dpr: f32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.set_viewport(x, y, scale, w, h, dpr);
        }
    });
}

#[no_mangle]
pub extern "C" fn set_fast_mode(on: u32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.set_fast_mode(on != 0);
        }
    });
}

#[no_mangle]
pub extern "C" fn clear_fast_mode() {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.clear_fast_mode();
        }
    });
}

#[no_mangle]
pub extern "C" fn set_debug_tiles(on: u32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.set_debug_tiles(on != 0);
        }
    });
}

/// Pause (1) or resume (0) program animation on the canvas.
#[no_mangle]
pub extern "C" fn set_programs_paused(paused: u32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.set_programs_paused(paused != 0);
        }
    });
}

#[no_mangle]
pub extern "C" fn set_phantom_check(on: u32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.set_phantom_check(on != 0);
        }
    });
}

#[no_mangle]
pub extern "C" fn set_background(bg_color: u32, dot_color: u32, pattern: u32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.set_background(bg_color, dot_color, pattern as u8);
        }
    });
}

#[no_mangle]
pub extern "C" fn set_chrome(ptr: *const u8, len: usize) {
    with_state_mut(|state| {
        if let Some(state) = state {
            if ptr.is_null() || len == 0 {
                state.set_chrome(&[]);
            } else {
                state.set_chrome(unsafe { std::slice::from_raw_parts(ptr, len) });
            }
        }
    });
}

#[no_mangle]
pub extern "C" fn set_modifier(id: u32, tx: f32, ty: f32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.set_modifier(id, tx, ty);
        }
    });
}

#[no_mangle]
pub extern "C" fn set_modifier_group(ids: *const u32, len: usize, tx: f32, ty: f32) {
    if ids.is_null() || len == 0 {
        return;
    }
    with_state_mut(|state| {
        if let Some(state) = state {
            state.set_modifier_group(unsafe { std::slice::from_raw_parts(ids, len) }, tx, ty);
        }
    });
}

#[no_mangle]
pub extern "C" fn update_modifier_group(tx: f32, ty: f32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.update_modifier_group(tx, ty);
        }
    });
}

/// `flip_horizontal` rides as `u32` because the C ABI has no bool: any non-zero
/// value is a mirror, matching the `on ? 1 : 0` shape every other boolean export
/// takes from JS.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn set_modifier_box(
    id: u32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rotation: f32,
    skew: f32,
    flip_horizontal: u32,
) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.set_modifier_box(id, x, y, w, h, rotation, skew, flip_horizontal != 0);
        }
    });
}

#[no_mangle]
pub extern "C" fn set_modifier_corner(id: u32, r0: f32, r1: f32, r2: f32, r3: f32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.set_modifier_corner(id, [r0, r1, r2, r3]);
        }
    });
}

#[no_mangle]
pub extern "C" fn clean_modifiers() {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.clean_modifiers();
        }
    });
}

#[no_mangle]
pub extern "C" fn render(_now_ms: f64, budget_ms: f64) -> i32 {
    with_state_mut(|state| {
        let Some(state) = state else {
            return -1;
        };
        if !state.has_background() {
            return -2;
        }
        match state.render(budget_ms, &MonotonicClock) {
            FrameType::Full => 0,
            FrameType::Partial => 1,
        }
    })
}

#[no_mangle]
pub extern "C" fn needs_animation_frame() -> u32 {
    with_state(|state| {
        state.map_or(0, |state| {
            state.needs_animation_frame(MonotonicClock.now_ms()) as u32
        })
    })
}

/// The pointer programs read, in WORLD space; `flags` bit 0 present, bit 1
/// primary button held. Sampled when the next logical frame opens.
#[no_mangle]
pub extern "C" fn set_program_pointer(world_x: f32, world_y: f32, flags: u32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.set_program_pointer(world_x, world_y, flags);
        }
    });
}

/// 1 when a pointer-reading program MAY be on screen — counted at the last
/// logical frame, or something that can change what is visible was applied
/// since — else 0, when the host need not wake its loop for a pointer move.
/// The same predicate the native frame reply carries.
#[no_mangle]
pub extern "C" fn program_pointer_maybe_live() -> u32 {
    with_state(|state| state.is_some_and(|state| state.program_pointer_maybe_live()) as u32)
}

#[no_mangle]
pub extern "C" fn saved_layer_count() -> u32 {
    save_layer_count()
}

static mut FRAME_METRICS_BUF: [u8; FRAME_METRICS_BYTES] = [0; FRAME_METRICS_BYTES];

#[no_mangle]
pub extern "C" fn read_frame_metrics() -> *const u8 {
    let metrics = frame_metrics();
    let vram = with_state(|state| state.map(|state| state.vram_report()).unwrap_or_default());
    let buffer = unsafe { &mut *(&raw mut FRAME_METRICS_BUF) };
    pack_frame_metrics(&metrics, &vram, buffer);
    (&raw const FRAME_METRICS_BUF) as *const u8
}
