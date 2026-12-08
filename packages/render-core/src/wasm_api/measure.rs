//! Synchronous text measurement exports that do not require a paint surface.
//!
//! Native loads these exports in a second, surfaceless WASM instance. The paint
//! and measurement instances use the same render-core implementation and are
//! kept consistent by registering the same font bytes in both stores.

use std::cell::RefCell;

use render_core::render::text::{TextMeasurementStore, TEXT_LAYOUT_METRICS_BYTES};

thread_local! {
    /// Surfaceless font store populated by `measure_register_font`.
    static MEASURE: RefCell<TextMeasurementStore> =
        RefCell::new(TextMeasurementStore::new());
}

// Web fonts are registered in RenderState, not MEASURE. Web must therefore use
// `text_layout_metrics`; this path would fall back for non-bundled families.

static mut MEASURE_METRICS_BUF: [u8; TEXT_LAYOUT_METRICS_BYTES] = [0; TEXT_LAYOUT_METRICS_BYTES];
static mut MEASURE_METRICS_LEN: usize = 0;
static mut MEASURE_SNAPSHOT_BUF: Vec<u8> = Vec::new();
static mut MEASURE_OUTLINES_BUF: Vec<u8> = Vec::new();

/// Register one physical font face in the measurement store.
#[no_mangle]
pub extern "C" fn measure_register_font(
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
    MEASURE.with(|store| {
        store
            .borrow_mut()
            .register_font(family_id, face_id, bytes, weight, style, flags);
    });
}

/// Measure without `RenderState` or a paint surface.
///
/// On failure this returns null and resets `measure_text_layout_metrics_len()`
/// to zero.
#[no_mangle]
pub extern "C" fn measure_text_layout_metrics(
    ptr: *const u8,
    len: usize,
    box_w: f32,
    box_h: f32,
    revision: u32,
) -> *const u8 {
    unsafe { MEASURE_METRICS_LEN = 0 };
    if ptr.is_null() || len == 0 {
        return std::ptr::null();
    }
    let document = unsafe { std::slice::from_raw_parts(ptr, len) };
    let encoded = MEASURE.with(|store| store.borrow().measure(document, box_w, box_h, revision));
    let Ok(encoded) = encoded else {
        return std::ptr::null();
    };
    unsafe {
        MEASURE_METRICS_BUF = encoded;
        MEASURE_METRICS_LEN = TEXT_LAYOUT_METRICS_BYTES;
        (&raw const MEASURE_METRICS_BUF) as *const u8
    }
}

/// Byte length of the last measurement result; read after measuring.
#[no_mangle]
pub extern "C" fn measure_text_layout_metrics_len() -> usize {
    unsafe { MEASURE_METRICS_LEN }
}

/// Return glyph positions from the surfaceless measurement store.
#[no_mangle]
pub extern "C" fn measure_text_layout_snapshot(
    ptr: *const u8,
    len: usize,
    box_w: f32,
    box_h: f32,
    revision: u32,
) -> *const u8 {
    unsafe { (*(&raw mut MEASURE_SNAPSHOT_BUF)).clear() };
    if ptr.is_null() || len == 0 {
        return std::ptr::null();
    }
    let document = unsafe { std::slice::from_raw_parts(ptr, len) };
    let encoded = MEASURE.with(|store| {
        store
            .borrow()
            .snapshot(document, box_w, box_h, revision)
    });
    let Ok(encoded) = encoded else {
        return std::ptr::null();
    };
    unsafe { MEASURE_SNAPSHOT_BUF = encoded };
    unsafe { (*(&raw const MEASURE_SNAPSHOT_BUF)).as_ptr() }
}

/// Byte length of the last measurement-store layout snapshot.
#[no_mangle]
pub extern "C" fn measure_text_layout_snapshot_len() -> usize {
    unsafe { (*&raw const MEASURE_SNAPSHOT_BUF).len() }
}

/// Return every mark of a TEXT payload as outlines from the surfaceless
/// measurement store (an export's vector text).
#[no_mangle]
pub extern "C" fn measure_text_layout_outlines(
    ptr: *const u8,
    len: usize,
    box_w: f32,
    box_h: f32,
    revision: u32,
) -> *const u8 {
    unsafe { (*(&raw mut MEASURE_OUTLINES_BUF)).clear() };
    if ptr.is_null() || len == 0 {
        return std::ptr::null();
    }
    let document = unsafe { std::slice::from_raw_parts(ptr, len) };
    let encoded = MEASURE.with(|store| store.borrow().outlines(document, box_w, box_h, revision));
    let Ok(encoded) = encoded else {
        return std::ptr::null();
    };
    unsafe { MEASURE_OUTLINES_BUF = encoded };
    unsafe { (*(&raw const MEASURE_OUTLINES_BUF)).as_ptr() }
}

/// Byte length of the last measurement-store outlines.
#[no_mangle]
pub extern "C" fn measure_text_layout_outlines_len() -> usize {
    unsafe { (*&raw const MEASURE_OUTLINES_BUF).len() }
}
