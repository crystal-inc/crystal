// ── Tile (P3) ────────────────────────────────────────────────────────────────

use skia_safe::{Image, Matrix, SamplingOptions, Shader, TileMode};

/// Build the repeat shader for an `ImageFit::Tile` image: the source is repeated
/// across the box, one tile = the source's native pixel size × `tile_scale` in
/// LOCAL units. `tile_scale` is sanitized (non-finite / non-positive → 1.0).
/// Returns `None` when Skia can't build the shader (e.g. a degenerate image), in
/// which case the caller paints nothing for this node.
pub(super) fn tile_shader(
    image: &Image,
    tile_scale: Option<f32>,
    sampling: SamplingOptions,
) -> Option<Shader> {
    let scale = match tile_scale {
        Some(s) if s.is_finite() && s > 0.0 => s,
        _ => 1.0,
    };
    let matrix = Matrix::scale((scale, scale));
    image.to_shader((TileMode::Repeat, TileMode::Repeat), sampling, Some(&matrix))
}
