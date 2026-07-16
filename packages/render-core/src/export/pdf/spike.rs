//! SPIKE (Task 5.3 de-risk) — throwaway krilla build-proof.
//!
//! Emits ONE filled rectangle as a real PDF via the krilla 0.8.2 high-level API,
//! exactly as documented in the crate's own `examples/basic.rs`:
//!   Document::new()
//!     → start_page_with(PageSettings::from_wh(w, h))
//!     → page.surface()
//!     → surface.set_fill(Some(Fill { paint, rule, opacity }))
//!     → surface.draw_path(&PathBuilder…finish())
//!     → surface.finish() → page.finish()
//!     → document.finish() -> Vec<u8>
//!
//! Purpose is the BUILD, not the feature: this module is a plain (non-cfg-test)
//! `pub` module so it compiles for `wasm32-unknown-emscripten` too, making the
//! emscripten `cargo check` a proof that krilla's API usage — not just the crate
//! — builds on that target. The real 5.3 emitter deletes this file.

use krilla::color::rgb;
use krilla::geom::PathBuilder;
use krilla::num::NormalizedF32;
use krilla::page::PageSettings;
use krilla::paint::{Fill, FillRule};
use krilla::Document;

/// Build a one-page PDF containing a single solid-filled rectangle.
pub fn emit_one_rect_pdf() -> Vec<u8> {
    let mut document = Document::new();

    // A4-ish page; exact size is irrelevant to the proof.
    let mut page = document.start_page_with(
        PageSettings::from_wh(200.0, 200.0).expect("valid page dimensions"),
    );

    let mut surface = page.surface();

    // Solid red fill, fully opaque.
    surface.set_fill(Some(Fill {
        paint: rgb::Color::new(220, 40, 40).into(),
        rule: FillRule::NonZero,
        opacity: NormalizedF32::ONE,
    }));

    // A rectangle as an explicit closed path (40,40)-(160,160).
    let rect = {
        let mut pb = PathBuilder::new();
        pb.move_to(40.0, 40.0);
        pb.line_to(160.0, 40.0);
        pb.line_to(160.0, 160.0);
        pb.line_to(40.0, 160.0);
        pb.close();
        pb.finish().expect("non-empty rectangle path")
    };

    surface.draw_path(&rect);

    surface.finish();
    page.finish();

    document.finish().expect("krilla document serialization")
}

#[cfg(test)]
mod tests {
    use super::emit_one_rect_pdf;

    #[test]
    fn emit_one_rect_pdf_is_a_real_pdf() {
        let bytes = emit_one_rect_pdf();
        // Every PDF starts with the "%PDF-" magic.
        assert!(
            bytes.starts_with(b"%PDF-"),
            "expected %PDF- magic, got: {:?}",
            &bytes[..bytes.len().min(8)]
        );
        // A one-rect page is comfortably larger than 200 bytes.
        assert!(
            bytes.len() > 200,
            "expected > 200 bytes, got {}",
            bytes.len()
        );
    }
}
