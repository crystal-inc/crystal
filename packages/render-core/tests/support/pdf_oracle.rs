//! The PDF parity oracle: `hayro`, an independent pure-Rust PDF rasterizer, renders
//! the PDFs `export::pdf` emits so tests can compare them with render-core's own
//! Skia raster. Shared by the integration tests and the in-crate PDF export tests.
use hayro::hayro_interpret::hayro_syntax::page::Page;
use hayro::hayro_interpret::InterpreterSettings;
use hayro::vello_cpu::color::{AlphaColor, Srgb};
use hayro::vello_cpu::Pixmap;
use hayro::{render, PixmapSettings, RenderCache, RenderSettings};

/// Rasterize `page` at `scale` device pixels per PDF point over `background`.
/// The pixmap is the page box times `scale`, rounded down.
///
/// Glyphs are filled from their exact outlines: hayro's hinting and its glyph
/// cache (which snaps glyph positions to a quarter-pixel grid) are off, so the
/// oracle measures the PDF's geometry rather than hayro's text rendering choices.
pub fn rasterize_page(page: &Page<'_>, scale: f32, background: AlphaColor<Srgb>) -> Pixmap {
    render(
        page,
        &RenderCache::new(),
        &InterpreterSettings::default(),
        &RenderSettings {
            hinting: false,
            glyph_caching: false,
            ..RenderSettings::default()
        },
        &PixmapSettings {
            x_scale: scale,
            y_scale: scale,
            bg_color: background,
        },
    )
}
