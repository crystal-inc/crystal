//! MEASUREMENT-ONLY text sizing — the exports a host uses when it needs to know
//! how big text is but does not paint through this module.
//!
//! The native (Tauri/Metal) shell is the reason these exist. It paints on a
//! render thread the webview can only reach asynchronously, while Scene Geometry
//! must be told a text node's size INSIDE the frame that changed it. So the
//! webview loads this wasm module a second time, purely to answer that question
//! synchronously, and never asks it to paint.
//!
//! These are therefore deliberately NOT the `init_gl` + `register_font` +
//! `text_layout_metrics` trio a painting host uses. Those reach state through
//! `with_state`, and that state cannot exist without a WebGL context, a Skia
//! `DirectContext` and a wrapped surface — every one of which a measurement
//! needs none of, and the first of which can be LOST, which would take text
//! sizing down with it for a reason having nothing to do with measuring text.
//!
//! What backs these instead is `TextMeasurementStore`: a font store and the
//! shared `measure_text_layout_payload`, which is the same entrypoint the
//! browser's `text_layout_metrics` and the native `RenderHost`'s
//! `Msg::TextLayoutMetrics` both already call. Same Rust, same font bytes, same
//! record — pinned by `tests/text_layout_metrics.rs`.

use std::cell::RefCell;

use render_core::render::text::{TextMeasurementStore, TEXT_LAYOUT_METRICS_BYTES};

thread_local! {
    /// Built eagerly on first touch: unlike `RenderState` there is nothing here
    /// that can fail to construct, so there is no init call and no `Option`.
    ///
    /// Fed ONLY by `measure_register_font` — see the trap note below.
    static MEASURE: RefCell<TextMeasurementStore> =
        RefCell::new(TextMeasurementStore::new());
}

// ── A TRAP, for whoever reads this next ─────────────────────────────────────
//
// These exports exist in EVERY build of this module, including the one the WEB
// host loads: one wasm artifact serves both hosts. But this store is fed only
// by `measure_register_font`, and on web nothing calls it — the browser's font
// push channel targets `register_font`, which feeds the `RenderState` store
// that also paints.
//
// So on web this store holds the BUNDLED faces and nothing else. It would
// answer finitely and plausibly, using Inter for every family — precisely the
// silent-wrong-answer shape this work exists to remove. **Web must keep using
// `text_layout_metrics`, which reads the store its own fonts land in.** Wiring
// web to `measure_text_layout_metrics` would look like it worked and be wrong
// for every non-bundled family.
//
// This cannot be made unrepresentable from inside Rust: the exports must be
// present for native, and they cannot see which host called them. So it is
// stated at the thing itself.

static mut MEASURE_METRICS_BUF: [u8; TEXT_LAYOUT_METRICS_BYTES] = [0; TEXT_LAYOUT_METRICS_BYTES];
static mut MEASURE_METRICS_LEN: usize = 0;
static mut MEASURE_SNAPSHOT_BUF: Vec<u8> = Vec::new();

/// Register one physical font face into the MEASUREMENT store.
///
/// Takes the identical argument list to `register_font`, because both are fed
/// by the same push from the same call site in the shell — a host that pushes a
/// face to the painting core and not to this one would measure against a
/// fallback face while painting the real one.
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

/// The measurement-only twin of `text_layout_metrics`: same payload in, same
/// encoded record out, no `RenderState` and no surface anywhere on the path.
/// Returns null when the payload could not be decoded, in which case
/// `measure_text_layout_metrics_len()` is 0 and the caller must report "no
/// measurement" rather than substitute an estimate.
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

/// Byte length of the LAST `measure_text_layout_metrics` result — 0 when that
/// call could not measure. Read it AFTER the call, never before.
#[no_mangle]
pub extern "C" fn measure_text_layout_metrics_len() -> usize {
    unsafe { MEASURE_METRICS_LEN }
}

/// Measurement-store twin returning glyph-complete positions for the supplied
/// current payload. Native uses this surfaceless path so positions and sizing
/// see exactly the same registered faces.
#[no_mangle]
pub extern "C" fn measure_text_layout_snapshot(
    ptr: *const u8,
    len: usize,
    box_w: f32,
    box_h: f32,
    revision: u32,
) -> *const u8 {
    unsafe { MEASURE_SNAPSHOT_BUF.clear() };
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

/// Byte length of the LAST measurement-store layout snapshot.
#[no_mangle]
pub extern "C" fn measure_text_layout_snapshot_len() -> usize {
    unsafe { (*&raw const MEASURE_SNAPSHOT_BUF).len() }
}
