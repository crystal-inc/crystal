// ── Tile (P3) ────────────────────────────────────────────────────────────────

use skia_safe::{Image, Matrix, SamplingOptions, Shader, TileMode};

/// Build the repeat shader for an `ImageFit::Tile` image: the source is repeated
/// across the box, one tile = the source's native pixel size × `tile_scale` in
/// LOCAL units. `tile_scale` is sanitized (non-finite / non-positive → 1.0).
/// Returns `None` when Skia can't build the shader (e.g. a degenerate image), in
/// which case the caller paints nothing for this node.
pub(super) fn tile_shader(
    image: &Image,
    native_size: (u32, u32),
    tile_scale: Option<f32>,
    sampling: SamplingOptions,
) -> Option<Shader> {
    #[cfg(not(feature = "blood"))]
    let matrix = {
        let scale = match tile_scale {
            Some(s) if s.is_finite() && s > 0.0 => s,
            _ => 1.0,
        };
        Matrix::scale((
            tile_axis_scale(native_size.0 as f32, image.width() as f32, Some(scale)),
            tile_axis_scale(native_size.1 as f32, image.height() as f32, Some(scale)),
        ))
    };
    #[cfg(feature = "blood")]
    let matrix = Matrix::scale(super::blood_image::tile_matrix(
        native_size,
        (image.width() as f32, image.height() as f32),
        tile_scale,
    ));
    image.to_shader(
        (TileMode::Repeat, TileMode::Repeat),
        sampling,
        Some(&matrix),
    )
}

/// The LOCAL size of one tile: the source's native pixel size × the
/// sanitized `tile_scale`.
#[cfg(not(feature = "blood"))]
pub(super) fn tile_period(native_size: (u32, u32), tile_scale: Option<f32>) -> (f32, f32) {
    let scale = match tile_scale {
        Some(s) if s.is_finite() && s > 0.0 => s,
        _ => 1.0,
    };
    (native_size.0 as f32 * scale, native_size.1 as f32 * scale)
}

#[cfg(feature = "blood")]
pub(super) fn tile_period(native_size: (u32, u32), tile_scale: Option<f32>) -> (f32, f32) {
    super::blood_image::period(native_size, tile_scale)
}

#[cfg(any(test, not(feature = "blood")))]
fn tile_axis_scale(native: f32, resident: f32, tile_scale: Option<f32>) -> f32 {
    let authored = match tile_scale {
        Some(s) if s.is_finite() && s > 0.0 => s,
        _ => 1.0,
    };
    if native.is_finite() && resident.is_finite() && native > 0.0 && resident > 0.0 {
        authored * native / resident
    } else {
        authored
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resized_resident_texture_preserves_native_authored_tile_period() {
        assert_eq!(tile_axis_scale(4000.0, 250.0, Some(0.1)), 1.6);
        assert_eq!(250.0 * tile_axis_scale(4000.0, 250.0, Some(0.1)), 400.0);
    }
}
