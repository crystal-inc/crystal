use super::state::{with_state, with_state_mut};
use render_core::renderer_build_id as compiled_renderer_build_id;
use render_core::render::engine::RenderState;

/// Native and WASM use the same CPU dependency preparation, independent of tiles.
fn with_text_state<R>(id: u32, read: impl FnOnce(Option<&RenderState>) -> R) -> R {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.prepare_text_read(id);
            read(Some(state))
        } else {
            read(None)
        }
    })
}


static mut TEXT_CARET_BUF: [f32; 3] = [0.0; 3];
static mut TEXT_SELECTION_BUF: Vec<u8> = Vec::new();
static mut TEXT_SNAPSHOT_BUF: Vec<u8> = Vec::new();
static mut TEXT_EXTENTS_BUF: [f32; 2] = [0.0; 2];
static mut SAMPLE_PIXELS_BUF: Vec<u8> = Vec::new();
static mut NODE_EXPORT_GEOMETRY_BUF: [i32; 4] = [0; 4];

#[no_mangle]
pub extern "C" fn renderer_build_id() -> *const u8 {
    compiled_renderer_build_id().as_ptr()
}

#[no_mangle]
pub extern "C" fn renderer_build_id_len() -> usize {
    compiled_renderer_build_id().len()
}

#[no_mangle]
pub extern "C" fn node_export_geometry(
    id: u32,
    scale: f32,
    contents_only: u32,
) -> *const i32 {
    let geometry = with_state(|state| {
        state.and_then(|state| state.node_export_geometry(id, scale, contents_only != 0))
    });
    let Some((left, top, width, height)) = geometry else {
        return std::ptr::null();
    };
    unsafe {
        NODE_EXPORT_GEOMETRY_BUF = [left, top, width, height];
        (&raw const NODE_EXPORT_GEOMETRY_BUF).cast::<i32>()
    }
}

#[no_mangle]
pub extern "C" fn caret_rect_for(id: u32, pm_pos: u32) -> *const u8 {
    let value = with_text_state(id, |state| {
        state
            .map(|state| state.caret_rect_for(id, pm_pos))
            .unwrap_or([0.0; 3])
    });
    unsafe { TEXT_CARET_BUF = value };
    (&raw const TEXT_CARET_BUF) as *const u8
}

#[no_mangle]
pub extern "C" fn selection_rects_for(id: u32, from: u32, to: u32) -> *const u8 {
    let value = with_text_state(id, |state| {
        state
            .map(|state| state.selection_rects_for(id, from, to))
            .unwrap_or_else(|| 0u32.to_le_bytes().to_vec())
    });
    unsafe { TEXT_SELECTION_BUF = value };
    unsafe { (*(&raw const TEXT_SELECTION_BUF)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn selection_rects_len(_id: u32) -> usize {
    unsafe { (*&raw const TEXT_SELECTION_BUF).len() }
}

#[no_mangle]
pub extern "C" fn pm_pos_at_point(id: u32, x: f32, y: f32) -> u32 {
    with_text_state(id, |state| {
        state
            .map(|state| state.pm_pos_at_point(id, x, y))
            .unwrap_or(0)
    })
}

#[no_mangle]
pub extern "C" fn text_layout_snapshot(id: u32) -> *const u8 {
    let value = with_text_state(id, |state| {
        state
            .map(|state| state.text_layout_snapshot(id))
            .unwrap_or_default()
    });
    unsafe { TEXT_SNAPSHOT_BUF = value };
    unsafe { (*(&raw const TEXT_SNAPSHOT_BUF)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn text_layout_snapshot_len(_id: u32) -> usize {
    unsafe { (*&raw const TEXT_SNAPSHOT_BUF).len() }
}

#[no_mangle]
pub extern "C" fn text_extents(id: u32) -> *const u8 {
    let value = with_text_state(id, |state| {
        state
            .map(|state| state.text_extents(id))
            .unwrap_or([0.0; 2])
    });
    unsafe { TEXT_EXTENTS_BUF = value };
    (&raw const TEXT_EXTENTS_BUF) as *const u8
}

#[no_mangle]
pub extern "C" fn sample_pixels(x: i32, y: i32, w: i32, h: i32) -> *const u8 {
    let value = with_state_mut(|state| {
        state
            .map(|state| state.sample_pixels(x, y, w, h))
            .unwrap_or_default()
    });
    unsafe { SAMPLE_PIXELS_BUF = value };
    unsafe { (*(&raw const SAMPLE_PIXELS_BUF)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn sample_pixels_len() -> usize {
    unsafe { (*&raw const SAMPLE_PIXELS_BUF).len() }
}

#[no_mangle]
pub extern "C" fn measure_label(ptr: *const u8, len: usize, font_size: f32) -> f32 {
    if ptr.is_null() || len == 0 {
        return 0.0;
    }
    let text = String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(ptr, len) });
    with_state(|state| {
        state
            .map(|state| state.measure_label(&text, font_size))
            .unwrap_or(0.0)
    })
}
