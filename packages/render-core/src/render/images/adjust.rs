// ── Tone adjustments (P2) ────────────────────────────────────────────────────
//
// Seven controls (exposure, contrast, saturation, temperature, tint,
// highlights, shadows), each in [-1, 1], applied per-pixel as a Skia runtime
// COLOUR FILTER on the image paint. Uniform declaration order MUST match
// `IMAGE_ADJUSTMENT_ORDER` (@repo/paint) and the wire `[f32; 7]` order, so the
// packed `adjust` bytes map 1:1 onto the uniforms. `highlights` / `shadows` are
// luminance-range lifts (not expressible as a linear matrix), which is why the
// whole set rides an SkSL filter rather than an `SkColorMatrix`.

use skia_safe::{ColorFilter, Data, Image, RuntimeEffect};

const TONE_SKSL: &str = r#"
uniform float exposure;
uniform float contrast;
uniform float saturation;
uniform float temperature;
uniform float tint;
uniform float highlights;
uniform float shadows;

half4 main(half4 color) {
    // Skia hands a runtime colour filter a PREMULTIPLIED colour: unpremultiply,
    // adjust in straight-alpha space, then re-premultiply.
    half a = color.a;
    half3 c = a > 0.0 ? color.rgb / a : color.rgb;

    // Exposure: symmetric gain around 1.0 (×2 at +1, ×0.5 at -1).
    c *= exp2(exposure);

    // Temperature (warm ↔ cool) and tint (green ↔ magenta).
    c.r += temperature * 0.10;
    c.b -= temperature * 0.10;
    c.g += tint * 0.10;

    // Contrast around mid-grey.
    c = (c - 0.5) * (1.0 + contrast) + 0.5;

    // Highlights / shadows: lift the bright / dark tonal ranges by luminance.
    half luma = dot(c, half3(0.2126, 0.7152, 0.0722));
    half hi = smoothstep(0.5, 1.0, luma);
    half sh = 1.0 - smoothstep(0.0, 0.5, luma);
    c += highlights * 0.5 * hi;
    c += shadows * 0.5 * sh;

    // Saturation: mix toward / away from luminance.
    half l2 = dot(c, half3(0.2126, 0.7152, 0.0722));
    c = mix(half3(l2), c, 1.0 + saturation);

    c = clamp(c, 0.0, 1.0);
    return half4(c * a, a);
}
"#;

thread_local! {
    // Compiled once per thread; a compile error is a programmer error: panic
    // with the SkSL error string (matches the diamond-gradient effect pattern).
    static TONE_EFFECT: RuntimeEffect = RuntimeEffect::make_for_color_filter(TONE_SKSL, None)
        .unwrap_or_else(|e| panic!("image tone SkSL failed to compile: {e}"));
}

/// Build the tone colour filter from the 7 adjustments, or `None` when they are
/// ALL exactly zero. Returning `None` for the neutral case is load-bearing: the
/// caller then attaches no filter, so a neutral adjust is byte-identical to no
/// adjust (the "identity = byte-identical" contract), independent of any
/// half-precision rounding inside the SkSL.
pub(super) fn build_tone_color_filter(adjust: [f32; 7]) -> Option<ColorFilter> {
    if adjust.iter().all(|&v| v == 0.0) {
        return None;
    }
    let uniforms: Vec<u8> = adjust.iter().flat_map(|f| f.to_ne_bytes()).collect();
    TONE_EFFECT.with(|effect| effect.make_color_filter(Data::new_copy(&uniforms), None))
}

/// `image` with `adjust` applied to its pixels, for a host that cannot draw
/// through a colour filter (the PDF export).
pub(crate) fn toned(image: &Image, adjust: [f32; 7]) -> Option<Image> {
    let Some(filter) = build_tone_color_filter(adjust) else {
        return Some(image.clone());
    };
    let info = skia_safe::ImageInfo::new(
        image.dimensions(),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Premul,
        image.color_space(),
    );
    let mut surface = skia_safe::surfaces::raster(&info, None, None)?;
    let mut paint = skia_safe::Paint::default();
    paint.set_color_filter(filter);
    surface.canvas().draw_image(image, (0, 0), Some(&paint));
    Some(surface.image_snapshot())
}
