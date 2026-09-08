//! TEXT MEASUREMENT WITHOUT A RENDERER (CRY-165, Task 4).
//!
//! `RenderState::text_layout_metrics` already answers "how big is this text",
//! and its own doc comment states the reason this module can exist: *the only
//! thing it borrows from `RenderState` is the font store*. It reads no shape, no
//! layout cache and no painted surface. Everything else a `RenderState` owns —
//! a GPU context, a Skia surface, a tile grid, a shape pool — is, for a
//! measurement, weight that has to be constructed and can fail.
//!
//! That matters on the native host. There, render-core paints through Metal on
//! its own thread, and Tauri v2 offers no synchronous JS→Rust call, so the
//! webview cannot ASK the painting core how big a text node is inside the frame
//! that needs the answer. What it can do is hold a second copy of the same Rust,
//! compiled to wasm, in-process and synchronous — for measurement only. Building
//! that second copy on `RenderState` would mean acquiring a WebGL context inside
//! the webview purely to satisfy a constructor, and would make text SIZING fail
//! whenever that context was lost — a failure mode with no relationship
//! whatever to what it does.
//!
//! So the measurement instance is a font store and nothing else.
//!
//! **The semantics are shared, not reimplemented.** Registration derives its
//! aliases from `font_family_alias` / `font_face_alias` — the same functions
//! `FontRegistration` derives them from — and measurement calls
//! `measure_text_layout_payload`, the same entrypoint both hosts already route
//! through. There is no second layout, no second alias scheme and no second
//! flag decoding here; the parity test in `tests/text_layout_metrics.rs` holds
//! this store byte-for-byte against the native `RenderHost`.

use super::metrics::{
    measure_text_layout_payload, snapshot_text_layout_payload, TextLayoutMeasurementError,
    TEXT_LAYOUT_METRICS_BYTES,
};
use crate::text::fonts::{font_face_alias, font_family_alias, FontFlags, FontStore};

/// A font store that can be asked how big text is, and nothing else.
///
/// Constructed with the same bundled faces `RenderState` starts from, so an
/// unregistered family falls back to the same Inter on both sides rather than
/// to whatever a bare store would find.
pub struct TextMeasurementStore {
    fonts: FontStore,
}

impl TextMeasurementStore {
    pub fn new() -> Self {
        Self {
            fonts: FontStore::with_bundled(),
        }
    }

    /// Register one physical face, taking exactly the arguments the font
    /// registration channel carries — the same `(family_id, face_id, bytes,
    /// weight, style, flags)` tuple `RenderState::register_font` takes, because
    /// both are fed by the same push from the same call site.
    ///
    /// What `RenderState` additionally does on this path is invalidate painted
    /// tiles and cached paragraphs for the affected family. There is nothing
    /// painted here to invalidate, and re-registering replaces the face in the
    /// provider, so the measurement answer changes from the next call onward.
    /// Returns whether the bytes decoded.
    pub fn register_font(
        &mut self,
        family_id: u32,
        face_id: u32,
        bytes: &[u8],
        weight: u32,
        style: u8,
        flags: u8,
    ) -> bool {
        self.fonts.register_family_face_with_style(
            bytes,
            &font_family_alias(family_id, weight, style),
            &font_face_alias(family_id, face_id, weight, style),
            face_id == family_id,
            weight,
            style == 1,
            FontFlags::from_bits(flags),
        )
    }

    /// Measure a TEXT delta section against a box, returning the encoded metrics
    /// record — or a typed failure when admission or decoding rejected it. The
    /// caller must report that as "no measurement", never as a zero-sized box.
    pub fn measure(
        &self,
        document: &[u8],
        box_w: f32,
        box_h: f32,
        revision: u32,
    ) -> Result<[u8; TEXT_LAYOUT_METRICS_BYTES], TextLayoutMeasurementError> {
        measure_text_layout_payload(&self.fonts, document, box_w, box_h, revision)
    }

    /// Lay out the current payload and return its glyph-complete canonical
    /// positions snapshot. Shares this store's fonts and the measurement path's
    /// parser/admission gate; it never consults a retained node cache.
    pub fn snapshot(
        &self,
        document: &[u8],
        box_w: f32,
        box_h: f32,
        revision: u32,
    ) -> Result<Vec<u8>, TextLayoutMeasurementError> {
        snapshot_text_layout_payload(&self.fonts, document, box_w, box_h, revision)
    }
}

impl Default for TextMeasurementStore {
    fn default() -> Self {
        Self::new()
    }
}
