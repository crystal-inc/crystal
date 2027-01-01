// Color primitives shared across the paint module: the D11 straight-sRGB
// gradient interpolation spec + the two straight-alpha `0xRRGGBBAA` unpackers
// (8-bit `Color` and normalized `Color4f`). `rgba_color` / `unpack_color4f`
// are also the shared unpacks used by the text / chrome / effects paint paths.

use skia_safe::gradient::{interpolation, Interpolation};
use skia_safe::{Color, Color4f};

/// D11: straight (unpremultiplied) sRGB interpolation, pinned explicitly on
/// every gradient, never rely on a default that an skia-safe upgrade could
/// silently change. `Destination` color space performs a raw sRGB byte lerp.
pub(super) fn straight_srgb() -> Interpolation {
    Interpolation {
        in_premul: interpolation::InPremul::No,
        color_space: interpolation::ColorSpace::Destination,
        hue_method: interpolation::HueMethod::Shorter,
    }
}

/// Unpack a wire straight-alpha `0xRRGGBBAA` into a skia 8-bit `Color`.
/// `pub(crate)`: the one ARGB-byte unpack shared by the text + chrome paths.
/// (Sibling unpacks, deliberately distinct: `unpack_color4f` → normalized `Color4f`;
/// `background.rs::rgb_color` → a 24-bit `0xRRGGBB` no-alpha `from_rgb`.)
/// `#[inline]`: a trivial bit-unpack called per text run; inlined so the shared
/// helper is identical to the former inline expressions.
#[inline]
pub(crate) fn rgba_color(rgba: u32) -> Color {
    Color::from_argb(
        (rgba & 0xff) as u8,
        ((rgba >> 24) & 0xff) as u8,
        ((rgba >> 16) & 0xff) as u8,
        ((rgba >> 8) & 0xff) as u8,
    )
}

/// Unpack a straight-alpha `0xRRGGBBAA` into a straight-alpha `Color4f`.
/// `pub(crate)`: also the drop-shadow color unpack (`render/effects.rs`).
#[cfg(not(feature = "blood"))]
pub(crate) fn unpack_color4f(rgba: u32) -> Color4f {
    Color4f::new(
        ((rgba >> 24) & 0xff) as f32 / 255.0,
        ((rgba >> 16) & 0xff) as f32 / 255.0,
        ((rgba >> 8) & 0xff) as f32 / 255.0,
        (rgba & 0xff) as f32 / 255.0,
    )
}

#[cfg(feature = "blood")]
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub(super) struct BloodColor {
    r: f32,
    g: f32,
    b: f32,
    a: f32,
}

#[cfg(feature = "blood")]
impl From<BloodColor> for Color4f {
    fn from(color: BloodColor) -> Self {
        Self::new(color.r, color.g, color.b, color.a)
    }
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_unpack_color(rgba: u32) -> BloodColor;
}

#[cfg(feature = "blood")]
pub(crate) fn unpack_color4f(rgba: u32) -> Color4f {
    // SAFETY: this export accepts only a scalar.
    crate::blood::checked(|| unsafe { crystal_paint_unpack_color(rgba) }).into()
}
