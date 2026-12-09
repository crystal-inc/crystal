// Custom SkSL blenders for the blend modes Skia has NO native `SkBlendMode`
// for. Today: LINEAR BURN — the darkening twin of LINEAR_DODGE (`Plus`).
//
// PARITY SPIKE (Task 4.9a): this module PROVES a custom SkSL blender
// reproduces the standard separable linear-burn composite pixel-exact, BEFORE
// any public `BlendMode` row / wire byte / paint-walk dispatch is added. The
// helper here is deliberately NOT wired into `skia_blend` yet — that is a
// follow-up task gated on this proof.
//
// FORMULA (W3C Compositing & Blending L1, separable blend, premultiplied):
// a Skia blender's `main(half4 src, half4 dst)` receives and returns
// PREMULTIPLIED colors. Linear burn's blend function is
// `B(Cb, Cs) = max(0, Cb + Cs − 1)` on UNPREMULTIPLIED channels; the full
// separable composite un-premultiplies both inputs, blends, then re-premuls:
//
//   Cs = src.rgb / src.a          (unpremultiply source)
//   Cb = dst.rgb / dst.a          (unpremultiply backdrop)
//   B  = max(0, Cs + Cb − 1)      (linear burn)
//   co = src.a·((1 − dst.a)·Cs + dst.a·B) + dst.a·Cb·(1 − src.a)
//   ao = src.a + dst.a·(1 − src.a)
//
// COLOR SPACE: the blend runs in STRAIGHT sRGB — the SAME space every other
// paint in the pipeline uses (see the "straight sRGB like every other
// gradient (D11)" note in `paints.rs`). We deliberately do NOT convert to
// linear light — that would diverge from the mainstream tool's sRGB blending.

use skia_safe::{runtime_effect::ChildPtr, Blender, Data, RuntimeEffect};

/// The linear-burn blender SkSL. `src` / `dst` are premultiplied; the guarded
/// divisions un-premultiply (α = 0 → 0, so a transparent input contributes no
/// color), and the final `co` / `ao` are premultiplied per the separable
/// composite above.
const LINEAR_BURN_SKSL: &str = r#"
half4 main(half4 src, half4 dst) {
    half sa = src.a;
    half da = dst.a;
    half3 Cs = sa > 0.0 ? src.rgb / sa : half3(0.0);
    half3 Cb = da > 0.0 ? dst.rgb / da : half3(0.0);
    half3 B  = max(half3(0.0), Cs + Cb - 1.0);
    half3 co = sa * ((1.0 - da) * Cs + da * B) + da * Cb * (1.0 - sa);
    half  ao = sa + da * (1.0 - sa);
    return half4(co, ao);
}
"#;

thread_local! {
    // Compiled + instantiated ONCE per thread. The blender carries no uniforms
    // and no child shaders, so the `Blender` handle is fully static — build it
    // once here and hand out cheap ref-count clones (never a per-frame
    // `make_blender`). Both unwraps run at thread-init only: a compile failure
    // or a null blender for a valid, uniform-less effect is a programmer error
    // (mirrors `paints.rs`'s `DIAMOND_EFFECT` compile-unwrap).
    static LINEAR_BURN_BLENDER: Blender = {
        let effect = RuntimeEffect::make_for_blender(LINEAR_BURN_SKSL, None)
            .unwrap_or_else(|e| panic!("linear-burn SkSL failed to compile: {e}"));
        effect
            .make_blender(Data::new_empty(), None::<&[ChildPtr]>)
            .unwrap_or_else(|| panic!("linear-burn blender construction failed"))
    };
}

/// The linear-burn `Blender`, ready for `Paint::set_blender(...)`. Returns a
/// cheap clone of the thread-cached handle — no per-call `unwrap`, no
/// per-frame SkSL work.
pub fn linear_burn_blender() -> Blender {
    LINEAR_BURN_BLENDER.with(|b| b.clone())
}

// ── shared test reference (4.9a proof + the 4.9b end-to-end pipeline tests) ──
// The separable-composite CPU reference + its premul helpers live at module
// level (behind `#[cfg(test)]`) so the paint-walk integration tests
// (`render/paint/fills.rs`, `render/strokes.rs`) reuse the SAME reference this
// module's blender proof is pinned against — one source of truth for the
// expected linear-burn pixel, never a re-derived twin.

/// Pure CPU reference for the separable linear-burn composite over
/// PREMULTIPLIED src/dst — byte-for-byte the same math as `LINEAR_BURN_SKSL`.
/// Inputs and output are premultiplied RGBA in [0, 1].
#[cfg(test)]
pub(crate) fn linear_burn_ref(src: [f32; 4], dst: [f32; 4]) -> [f32; 4] {
    let sa = src[3];
    let da = dst[3];
    // Guarded un-premultiply (α = 0 → 0), matching the SkSL ternaries.
    let unpre = |c: f32, a: f32| if a > 0.0 { c / a } else { 0.0 };
    let cs = [unpre(src[0], sa), unpre(src[1], sa), unpre(src[2], sa)];
    let cb = [unpre(dst[0], da), unpre(dst[1], da), unpre(dst[2], da)];
    let mut co = [0.0f32; 3];
    for i in 0..3 {
        let b = (cs[i] + cb[i] - 1.0).max(0.0);
        co[i] = sa * ((1.0 - da) * cs[i] + da * b) + da * cb[i] * (1.0 - sa);
    }
    let ao = sa + da * (1.0 - sa);
    [co[0], co[1], co[2], ao]
}

/// Premultiply a straight (unpremultiplied) RGBA.
#[cfg(test)]
pub(crate) fn premul(c: [f32; 4]) -> [f32; 4] {
    let a = c[3];
    [c[0] * a, c[1] * a, c[2] * a, a]
}

/// Round a premultiplied float RGBA to the 8-bit grid the N32 framebuffer
/// stores — used to model the dst the blender actually reads (the dst rect
/// is quantized to 8-bit premul BEFORE the src rect blends over it).
#[cfg(test)]
pub(crate) fn quantize8(c: [f32; 4]) -> [f32; 4] {
    c.map(|v| (v.clamp(0.0, 1.0) * 255.0).round() / 255.0)
}

/// Premultiplied float RGBA → the 8-bit premul bytes a Premul readback yields.
#[cfg(test)]
pub(crate) fn premul_bytes(c: [f32; 4]) -> [u8; 4] {
    c.map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8)
}

#[cfg(test)]
mod tests {
    use super::*;
    use skia_safe::{surfaces, AlphaType, Color4f, ColorType, ImageInfo, Paint, Rect, Surface};

    const W: i32 = 8;
    const H: i32 = 8;

    /// Paint a dst rect (if any) with default SrcOver, then a src rect with the
    /// linear-burn blender over it, on a fresh N32-premul raster surface.
    /// `dst` is `None` for the transparent-backdrop case (fresh surface only).
    fn blend_surface(src: [f32; 4], dst: Option<[f32; 4]>) -> Surface {
        let mut surface = surfaces::raster_n32_premul((W, H)).expect("raster surface");
        let rect = Rect::from_wh(W as f32, H as f32);
        if let Some(dst) = dst {
            let mut p = Paint::default();
            p.set_anti_alias(false);
            p.set_color4f(Color4f::new(dst[0], dst[1], dst[2], dst[3]), None);
            surface.canvas().draw_rect(rect, &p);
        }
        let mut p = Paint::default();
        p.set_anti_alias(false);
        p.set_color4f(Color4f::new(src[0], src[1], src[2], src[3]), None);
        p.set_blender(linear_burn_blender());
        surface.canvas().draw_rect(rect, &p);
        surface
    }

    /// Read one PREMULTIPLIED RGBA pixel — comparing in premul space avoids the
    /// un-premultiply division amplifying the 8-bit store error at low alpha,
    /// keeping the tolerance genuinely tight.
    fn read_premul(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
        let image = surface.image_snapshot();
        let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Premul, None);
        let mut px = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut px,
            4,
            (x, y),
            skia_safe::image::CachingHint::Allow
        ));
        px
    }

    /// TOLERANCE = 2/255. Comparison is premul→premul, so the ONLY error
    /// sources are (a) the shader's `half` (fp16) arithmetic, ≈2⁻¹⁰ relative
    /// ⇒ <1/255 absolute over channels in [0, 1], and (b) the single 8-bit
    /// store rounding, ≤0.5/255. Worst case <1/255; 2/255 is a snug margin
    /// covering any raster-vs-Metal fp jitter. (An UN-premul readback would
    /// amplify (b) by 1/α — e.g. ×4 at α = 0.25 — which is exactly why we
    /// compare in premul.)
    const TOL: i16 = 2;

    fn assert_close(got: [u8; 4], want: [u8; 4], ctx: &str) {
        for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
            let d = (g as i16 - w as i16).abs();
            assert!(
                d <= TOL,
                "{ctx}: channel {i} differs by {d} (got {got:?}, want {want:?})"
            );
        }
    }

    /// One parity case: build the surface, sample the center pixel, compare to
    /// the premultiplied reference. Prints actual-vs-reference for the report.
    fn check_case(name: &str, src_u: [f32; 4], dst_u: Option<[f32; 4]>) {
        let src_in = premul(src_u);
        // The blender reads dst from the 8-bit framebuffer → quantize it; a
        // transparent backdrop is a fully-zero premul input.
        let dst_in = dst_u.map(|d| quantize8(premul(d))).unwrap_or([0.0; 4]);
        let want = premul_bytes(linear_burn_ref(src_in, dst_in));
        let mut surface = blend_surface(src_u, dst_u);
        let got = read_premul(&mut surface, W / 2, H / 2);
        println!("[linear-burn parity] {name}: got(premul)={got:?} ref(premul)={want:?}");
        assert_close(got, want, name);
    }

    #[test]
    fn linear_burn_blender_matches_cpu_reference() {
        // (1) Opaque over opaque — the core `max(0, a + b − 1)` per-channel
        //     darkening, including a channel that clamps to 0 (G: 0.5+0.5−1).
        check_case(
            "opaque-over-opaque",
            [0.5, 0.5, 0.9, 1.0],
            Some([0.75, 0.5, 0.25, 1.0]),
        );

        // (2) Mid-grey over mid-grey → PURE BLACK (0.5 + 0.5 − 1 = 0). The
        //     signature linear-burn check.
        check_case(
            "mid-grey-over-mid-grey-black",
            [0.5, 0.5, 0.5, 1.0],
            Some([0.5, 0.5, 0.5, 1.0]),
        );

        // (3) Partial src alpha over opaque backdrop.
        check_case(
            "partial-src-over-opaque",
            [0.4, 0.4, 0.4, 0.5],
            Some([0.8, 0.8, 0.8, 1.0]),
        );

        // (4) Opaque src over partial-alpha backdrop.
        check_case(
            "opaque-over-partial-dst",
            [0.7, 0.7, 0.7, 1.0],
            Some([0.6, 0.6, 0.6, 0.5]),
        );

        // (5a) Transparent src over opaque backdrop → backdrop UNCHANGED.
        check_case(
            "transparent-src-over-opaque",
            [0.9, 0.1, 0.4, 0.0],
            Some([0.3, 0.6, 0.9, 1.0]),
        );

        // (5b) Opaque src over a TRANSPARENT backdrop → src over nothing
        //      (src paints normally; B collapses since Cb = 0, Cs ≤ 1).
        check_case("opaque-src-over-transparent", [0.7, 0.2, 0.4, 1.0], None);
    }
}
