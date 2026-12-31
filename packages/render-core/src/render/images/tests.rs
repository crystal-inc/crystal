use super::*;
use skia_safe::{surfaces, Color, EncodedImageFormat, Surface};

/// Encode a tiny PNG: a 2×2 checkerboard of RED (top-left, bottom-right) and
/// BLUE (top-right, bottom-left); a known asset whose halves let fit math
/// be probed (which color lands where after scale+center). Built with Skia
/// so the bytes are a real, decodable PNG (the "tiny 4×4 PNG literal" the
/// task asks for, produced deterministically rather than hardcoded).
fn checker_png() -> Vec<u8> {
    let mut surface = surfaces::raster_n32_premul((2, 2)).expect("raster 2x2");
    let canvas = surface.canvas();
    let mut p = Paint::default();
    p.set_color(Color::from_rgb(255, 0, 0));
    canvas.draw_rect(Rect::from_xywh(0.0, 0.0, 1.0, 1.0), &p);
    canvas.draw_rect(Rect::from_xywh(1.0, 1.0, 1.0, 1.0), &p);
    p.set_color(Color::from_rgb(0, 0, 255));
    canvas.draw_rect(Rect::from_xywh(1.0, 0.0, 1.0, 1.0), &p);
    canvas.draw_rect(Rect::from_xywh(0.0, 1.0, 1.0, 1.0), &p);
    let image = surface.image_snapshot();
    image
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("png")
        .as_bytes()
        .to_vec()
}

/// A solid `w`×`h` PNG of one RGB color, for fit positioning probes where a
/// uniform color reads cleanly inside vs outside the painted dst rect.
fn solid_png(w: i32, h: i32, color: Color) -> Vec<u8> {
    let mut surface = surfaces::raster_n32_premul((w, h)).expect("raster solid");
    surface.canvas().clear(color);
    let image = surface.image_snapshot();
    image
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("png")
        .as_bytes()
        .to_vec()
}

fn decode(png: &[u8]) -> Image {
    Image::from_encoded(skia_safe::Data::new_copy(png)).expect("decode png")
}

fn box_eff(w: f32, h: f32, corner_radius: [f32; 4]) -> EffectiveLocal {
    EffectiveLocal {
        x: 0.0,
        y: 0.0,
        w,
        h,
        rotation: 0.0,
        skew: 0.0,
        flip_horizontal: false,
        corner_radius,
    }
}

/// Paint `draw_image` into a fresh `surf_w`×`surf_h` surface (cleared white
/// so transparent letterbox bands read as white). A NEUTRAL `ImageRef`
/// (no tone/crop/tile) is built for the given `fit` so the fit-positioning
/// tests stay unchanged; the P2/P3 tests below drive `draw_image` with a
/// fully-populated `ImageRef` via `paint_ref_to_surface`.
fn paint_to_surface(
    surf_w: i32,
    surf_h: i32,
    eff: &EffectiveLocal,
    image: Option<(&Image, bool)>,
    fit: ImageFit,
    smoothing: f32,
    world_opacity: f32,
) -> Surface {
    let image_ref = ImageRef {
        asset_id: 0,
        fit,
        ..Default::default()
    };
    paint_ref_to_surface(
        surf_w,
        surf_h,
        eff,
        image,
        &image_ref,
        smoothing,
        world_opacity,
    )
}

/// Same as `paint_to_surface` but takes a full `ImageRef` so the tone /
/// crop / tile paths can be exercised directly.
fn paint_ref_to_surface(
    surf_w: i32,
    surf_h: i32,
    eff: &EffectiveLocal,
    image: Option<(&Image, bool)>,
    image_ref: &ImageRef,
    smoothing: f32,
    world_opacity: f32,
) -> Surface {
    let mut surface = surfaces::raster_n32_premul((surf_w, surf_h)).expect("raster surface");
    surface.canvas().clear(Color::WHITE);
    let image = image.map(|(img, mip)| (img, mip, (img.width() as u32, img.height() as u32)));
    draw_image(
        surface.canvas(),
        ImageDraw {
            detail: None,
            eff,
            image,
            image_ref,
            smoothing,
            opacity: world_opacity,
        },
    );
    surface
}

fn read_px(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
    let image = surface.image_snapshot();
    let info = skia_safe::ImageInfo::new(
        (1, 1),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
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

fn assert_close(got: [u8; 4], want: [u8; 4], tol: i16, ctx: &str) {
    for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
        let d = (g as i16 - w as i16).abs();
        assert!(d <= tol, "{ctx}: channel {i} got {got:?} want {want:?}");
    }
}

// ── (a) fit fill / contain / cover positioning ───────────────────────────

#[test]
fn fill_stretches_to_the_whole_box() {
    // Non-square box (200×100), square image → fill stretches edge-to-edge.
    // Every box corner is covered (no letterbox).
    let img = decode(&checker_png());
    let eff = box_eff(200.0, 100.0, [0.0; 4]);
    let mut surface =
        paint_to_surface(200, 100, &eff, Some((&img, true)), ImageFit::Fill, 0.0, 1.0);
    // TL quadrant = red, TR = blue, BL = blue, BR = red (the checker
    // stretched). Sample well inside each quadrant.
    assert_close(
        read_px(&mut surface, 40, 20),
        [255, 0, 0, 255],
        6,
        "fill TL red",
    );
    assert_close(
        read_px(&mut surface, 160, 20),
        [0, 0, 255, 255],
        6,
        "fill TR blue",
    );
    assert_close(
        read_px(&mut surface, 40, 80),
        [0, 0, 255, 255],
        6,
        "fill BL blue",
    );
    assert_close(
        read_px(&mut surface, 160, 80),
        [255, 0, 0, 255],
        6,
        "fill BR red",
    );
}

#[test]
fn contain_letterboxes_where_cover_fills_and_clips() {
    // 200×100 box, 100×100 solid green image, contain → min-scale = 100/100
    // = 1 vs 200/100 = 2 → scale 1, dst 100×100 centered at x = 50. Side
    // bands [0,50) and [150,200) stay WHITE (transparent over white clear).
    let img = solid_png(100, 100, Color::from_rgb(0, 200, 0));
    let img = decode(&img);
    let eff = box_eff(200.0, 100.0, [0.0; 4]);
    let mut surface = paint_to_surface(
        200,
        100,
        &eff,
        Some((&img, true)),
        ImageFit::Contain,
        0.0,
        1.0,
    );
    // Left letterbox band: empty (white).
    assert_close(
        read_px(&mut surface, 10, 50),
        [255, 255, 255, 255],
        4,
        "contain left band",
    );
    // Center: the green image.
    assert_close(
        read_px(&mut surface, 100, 50),
        [0, 200, 0, 255],
        6,
        "contain center",
    );
    // Right letterbox band: empty.
    assert_close(
        read_px(&mut surface, 190, 50),
        [255, 255, 255, 255],
        4,
        "contain right band",
    );

    // Cover on the same source and box fills the former letterbox bands and
    // clips the excess below the box.
    let mut surface = paint_to_surface(
        200,
        120,
        &eff,
        Some((&img, true)),
        ImageFit::Cover,
        0.0,
        1.0,
    );
    // Corners + center inside the box: all green (full cover).
    assert_close(read_px(&mut surface, 5, 5), [0, 200, 0, 255], 6, "cover TL");
    assert_close(
        read_px(&mut surface, 195, 95),
        [0, 200, 0, 255],
        6,
        "cover BR",
    );
    assert_close(
        read_px(&mut surface, 100, 50),
        [0, 200, 0, 255],
        6,
        "cover center",
    );
    // Below the box (y = 110): clipped → still white.
    assert_close(
        read_px(&mut surface, 100, 110),
        [255, 255, 255, 255],
        4,
        "cover clip below box",
    );
}

// ── (b) mask at corner radius ────────────────────────────────────────────

#[test]
fn rounded_corner_clips_the_image_at_the_corner() {
    // 100×100 box, fill green image, corner radius 30 → the TL corner pixel
    // (1,1) is OUTSIDE the rounded silhouette → clipped (white); the center
    // is green.
    let img = solid_png(50, 50, Color::from_rgb(0, 200, 0));
    let img = decode(&img);
    let eff = box_eff(100.0, 100.0, [30.0; 4]);
    let mut surface =
        paint_to_surface(100, 100, &eff, Some((&img, true)), ImageFit::Fill, 0.0, 1.0);
    assert_close(
        read_px(&mut surface, 1, 1),
        [255, 255, 255, 255],
        4,
        "rounded TL corner clipped",
    );
    assert_close(
        read_px(&mut surface, 50, 50),
        [0, 200, 0, 255],
        6,
        "rounded center painted",
    );
}

// ── (c) placeholder when the asset is unregistered ───────────────────────

#[test]
fn missing_asset_paints_the_gray_placeholder_and_its_icon() {
    let provider = EmptyImageProvider;
    assert!(provider.image(0).is_none());
    let missing = provider.image(42);
    assert!(missing.is_none());
    let missing = missing.map(|(image, mipmapped, _)| (image, mipmapped));
    let eff = box_eff(200.0, 200.0, [0.0; 4]);
    let mut surface = paint_to_surface(200, 200, &eff, missing, ImageFit::Fill, 0.0, 1.0);
    // Keep an interior sample clear of the icon, whose sun is centred around (87.5, 92.5).
    assert_close(
        read_px(&mut surface, 10, 10),
        [0xE8, 0xE8, 0xE8, 255],
        2,
        "placeholder gray",
    );

    // Sun dot center → icon fill `#CCCCCC`.
    assert_close(
        read_px(&mut surface, 88, 92),
        [0xCC, 0xCC, 0xCC, 255],
        6,
        "icon sun dot fill",
    );
    // The icon frame stroke runs the rect at x = cx - icon_size = 50 (width
    // 1.5, anti-aliased over the #E8E8E8 placeholder). The stroke DARKENS
    // the gray toward #AAAAAA: assert it's meaningfully darker than the
    // placeholder fill (an exact #AAAAAA pin would land on the AA edge band).
    let stroke_px = read_px(&mut surface, 50, 100);
    assert!(
        stroke_px[0] < 0xE8 && stroke_px[0] >= 0xAA,
        "icon frame stroke darkens the placeholder, got {stroke_px:?}"
    );
}

#[test]
fn placeholder_icon_suppressed_on_a_tiny_box() {
    // 12×12 → icon_size = 3 (<= 4) → no icon, just the gray fill everywhere.
    let eff = box_eff(12.0, 12.0, [0.0; 4]);
    let mut surface = paint_to_surface(12, 12, &eff, None, ImageFit::Fill, 0.0, 1.0);
    assert_close(
        read_px(&mut surface, 6, 6),
        [0xE8, 0xE8, 0xE8, 255],
        2,
        "tiny box: gray, no icon",
    );
}

// ── (d) mipmaps: zoom-out has no hard aliasing (sanity, not pixel-exact) ──

#[test]
fn mipmaps_downscale_without_hard_aliasing() {
    // A 64×64 checkerboard of 1px red/blue cells drawn into a tiny 8×8 box
    // (8:1 downscale → each dest pixel's footprint spans an 8×8 block of
    // alternating cells). With mipmaps + linear sampling the footprint is
    // AVERAGED to a red+blue mid-purple, both R and B carry meaningful
    // values everywhere, instead of the hard per-pixel red/blue speckle a
    // nearest-neighbor sample would produce. Sanity (not pixel-exact): the
    // whole box reads averaged, no pure-channel cell survives.
    let n = 64;
    let mut big = surfaces::raster_n32_premul((n, n)).expect("raster 64");
    {
        let canvas = big.canvas();
        for ty in 0..n {
            for tx in 0..n {
                let red = (tx + ty) % 2 == 0;
                let mut p = Paint::default();
                p.set_color(if red {
                    Color::from_rgb(255, 0, 0)
                } else {
                    Color::from_rgb(0, 0, 255)
                });
                canvas.draw_rect(Rect::from_xywh(tx as f32, ty as f32, 1.0, 1.0), &p);
            }
        }
    }
    let img = big
        .image_snapshot()
        .with_default_mipmaps()
        .expect("mipmaps");

    let eff = box_eff(8.0, 8.0, [0.0; 4]);
    let mut surface = paint_to_surface(8, 8, &eff, Some((&img, true)), ImageFit::Fill, 0.0, 1.0);
    // Every box pixel must be an averaged red+blue: neither pure red
    // ([255,0,*]) nor pure blue ([0,0,255]) survives the downscale.
    for y in 0..8 {
        for x in 0..8 {
            let px = read_px(&mut surface, x, y);
            assert!(
                px[0] > 30 && px[2] > 30,
                "expected an averaged red+blue (smooth downscale) at ({x},{y}), got {px:?}"
            );
        }
    }
}

// ── (8e.1) gated mipmaps: sampling mode + at-native correctness ──────────

#[test]
fn image_sampling_follows_the_draw_scale() {
    // Near 1:1 a cubic keeps detail bilinear would average away at a
    // fractional pixel offset; magnified stays bilinear; minified, a mipmapped
    // texture samples trilinear and a plain one bilinear.
    for (mipmapped, texels_per_px, cubic, mip) in [
        (true, 0.25, false, MipmapMode::None),
        (true, 0.95, true, MipmapMode::None),
        (true, 1.0, true, MipmapMode::None),
        (false, 1.05, true, MipmapMode::None),
        (true, 1.5, false, MipmapMode::Linear),
        (false, 1.5, false, MipmapMode::None),
        (true, f32::INFINITY, false, MipmapMode::Linear),
    ] {
        let sampling = image_sampling(mipmapped, texels_per_px, false);
        assert_eq!(sampling.use_cubic, cubic, "{mipmapped} at {texels_per_px}");
        assert_eq!(sampling.mipmap, mip, "{mipmapped} at {texels_per_px}");
    }
}

#[test]
fn hard_edges_sample_the_nearest_texel_until_the_image_is_minified() {
    for texels_per_px in [0.02, 0.5, 0.95, 1.0] {
        let sampling = image_sampling(true, texels_per_px, true);
        assert!(!sampling.use_cubic, "at {texels_per_px}");
        assert_eq!(sampling.filter, FilterMode::Nearest, "at {texels_per_px}");
        assert_eq!(sampling.mipmap, MipmapMode::None, "at {texels_per_px}");
    }
    for texels_per_px in [1.05, 2.0, f32::INFINITY] {
        assert_eq!(
            image_sampling(true, texels_per_px, true),
            image_sampling(true, texels_per_px, false),
            "minified at {texels_per_px}"
        );
    }
}

/// How many pixels of `surface` are neither pure red nor pure blue: where an
/// enlarged `checker_png` was blended.
fn blended_px(surface: &mut Surface) -> usize {
    let (w, h) = (surface.width(), surface.height());
    (0..h)
        .flat_map(|y| (0..w).map(move |x| (x, y)))
        .filter(|&(x, y)| !matches!(read_px(surface, x, y), [255, 0, 0, 255] | [0, 0, 255, 255]))
        .count()
}

#[test]
fn a_pixelated_image_is_enlarged_in_solid_blocks_in_every_fit() {
    let img = decode(&checker_png());
    let eff = box_eff(14.0, 14.0, [0.0; 4]);
    for fit in [
        ImageFit::Fill,
        ImageFit::Contain,
        ImageFit::Cover,
        ImageFit::Crop,
        ImageFit::Tile,
    ] {
        let smooth = ImageRef {
            fit,
            tile_scale: Some(7.0),
            ..Default::default()
        };
        let pixelated = ImageRef {
            pixelated: true,
            ..smooth
        };
        let paint = |image_ref| {
            paint_ref_to_surface(14, 14, &eff, Some((&img, false)), image_ref, 0.0, 1.0)
        };
        assert!(blended_px(&mut paint(&smooth)) > 0, "{fit:?} smooth");
        let mut blocks = paint(&pixelated);
        assert_eq!(blended_px(&mut blocks), 0, "{fit:?} pixelated");
        // Each source pixel is one 7 px block: red | blue over blue | red.
        assert_eq!(read_px(&mut blocks, 6, 6), [255, 0, 0, 255], "{fit:?}");
        assert_eq!(read_px(&mut blocks, 7, 6), [0, 0, 255, 255], "{fit:?}");
        assert_eq!(read_px(&mut blocks, 7, 7), [255, 0, 0, 255], "{fit:?}");
    }
}

#[test]
fn a_texture_smaller_than_the_source_is_never_shown_as_blocks() {
    // The 2 × 2 texture stands in for an 8 × 8 source while a zoom settles.
    let img = decode(&checker_png());
    let eff = box_eff(16.0, 16.0, [0.0; 4]);
    let mut surface = surfaces::raster_n32_premul((16, 16)).expect("raster surface");
    draw_image(
        surface.canvas(),
        ImageDraw {
            detail: None,
            eff: &eff,
            image: Some((&img, false, (8, 8))),
            image_ref: &ImageRef {
                pixelated: true,
                ..Default::default()
            },
            smoothing: 0.0,
            opacity: 1.0,
        },
    );
    assert!(blended_px(&mut surface) > 0);
}

/// A photo past the texture cap: its whole-image texture is a stand-in, and the
/// enlarged part comes from `detail` at the source's own resolution.
struct DetailProvider(Image);

impl ImageProvider for DetailProvider {
    fn image(&self, _asset_id: u32) -> Option<(&Image, bool, (u32, u32))> {
        None
    }

    fn detail(&self, _asset_id: u32) -> Option<ImageDetail<'_>> {
        Some(ImageDetail {
            image: &self.0,
            region: Rect::from_wh(2.0, 2.0),
            texels_per_source_px: 1.0,
        })
    }
}

#[test]
fn a_pixelated_image_drawn_from_a_detail_is_enlarged_in_solid_blocks() {
    let stand_in = decode(&solid_png(1, 1, Color::from_rgb(128, 0, 128)));
    let provider = DetailProvider(decode(&checker_png()));
    let eff = box_eff(14.0, 14.0, [0.0; 4]);
    for (pixelated, blended) in [(false, true), (true, false)] {
        let mut surface = surfaces::raster_n32_premul((14, 14)).expect("raster surface");
        draw_image(
            surface.canvas(),
            ImageDraw {
                detail: Some(&provider),
                eff: &eff,
                image: Some((&stand_in, false, (2, 2))),
                image_ref: &ImageRef {
                    pixelated,
                    ..Default::default()
                },
                smoothing: 0.0,
                opacity: 1.0,
            },
        );
        assert_eq!(
            blended_px(&mut surface) > 0,
            blended,
            "pixelated {pixelated}"
        );
    }
}

#[test]
fn at_native_non_mipmapped_image_paints_its_color() {
    // The at/above-native path: a 50×50 asset uploaded WITHOUT mipmaps
    // (`mipmapped = false`, the gate's plain-upload branch) drawn 1:1 into a
    // 50×50 box. With no mip chain + `MipmapMode::None` the base level is
    // sampled directly: the solid color must paint cleanly, proving the
    // non-mipmapped path renders correctly (no reliance on a mip chain it
    // doesn't carry).
    let img = decode(&solid_png(50, 50, Color::from_rgb(0, 200, 0)));
    let eff = box_eff(50.0, 50.0, [0.0; 4]);
    let mut surface = paint_to_surface(50, 50, &eff, Some((&img, false)), ImageFit::Fill, 0.0, 1.0);
    assert_close(
        read_px(&mut surface, 25, 25),
        [0, 200, 0, 255],
        6,
        "at-native green",
    );
}

#[test]
fn downscale_decision_mips_when_any_node_shrinks_below_native() {
    // The pure downscale rule (8e.1): an asset is mipmapped iff ANY referencing
    // VISIBLE node draws it below its native pixel size. A 100px-native asset
    // drawn into a 200px device box does NOT downscale (it upscales → no mip
    // needed); into an 80px device box it DOES.
    let native = 100.0;
    assert!(
        !node_downscales_asset(200.0, 200.0, native, native),
        "upscale: no mip"
    );
    assert!(
        node_downscales_asset(80.0, 80.0, native, native),
        "downscale: mip"
    );

    // Mixed footprints across nodes, run through the PRODUCTION aggregation
    // (`AssetFootprint`): NOT a hand-rolled `.any()` composed independently
    // of the real code path. A test that composes its own aggregation can
    // pass while the production aggregation (which used MAX, not MIN: FIX
    // #6) computes something else entirely; routing through `AssetFootprint`
    // is what actually exercises the bug/fix.
    let mut mixed = AssetFootprint::new();
    mixed.accumulate(200.0, 200.0); // one node upscales
    mixed.accumulate(80.0, 80.0); // another downscales
    assert!(
        mixed.wants_mipmaps(native, native),
        "any-node-downscales → mipmapped"
    );

    // All upscale → no mip.
    let mut all_up = AssetFootprint::new();
    all_up.accumulate(200.0, 200.0);
    all_up.accumulate(150.0, 150.0);
    assert!(
        !all_up.wants_mipmaps(native, native),
        "all-upscale → not mipmapped"
    );
}

// ── FIX #6: mipmap gate must use MIN (ANY node downscales), not MAX ───────

#[test]
fn mip_gate_uses_min_footprint_so_any_downscaling_node_wins() {
    // Shared asset: hero draws it upscaled (300 vs native 200 → no
    // downscale), thumbnail draws it downscaled (40 vs native 200 →
    // downscale). The mip gate must fire because ANY node downscales, even
    // though the hero's SIZING footprint (MAX) stays at/above native.
    let native = (200.0_f32, 200.0_f32);
    let mut agg = AssetFootprint::new();
    agg.accumulate(300.0, 300.0); // hero: upscale
    agg.accumulate(40.0, 40.0); // thumbnail: downscale

    assert_eq!(
        (agg.max_w, agg.max_h),
        (300.0, 300.0),
        "the SIZING footprint stays the hero's larger (MAX) footprint"
    );
    assert!(
        agg.wants_mipmaps(native.0, native.1),
        "ANY node downscales (the thumbnail) → mipmapped"
    );
    // Pin the PRE-FIX bug: a MAX-based mip decision on this same aggregate
    // would wrongly say "no mip" (the hero's footprint is at/above native).
    assert!(
        !node_downscales_asset(agg.max_w, agg.max_h, native.0, native.1),
        "the old MAX-based decision is the wrong answer here: pins the bug this fix removes"
    );
}

// ── FIX #7: fit-aware footprint must follow fit_dst, not the raw box ─────

#[test]
fn fit_device_footprint_uses_the_cover_dst_rect_not_the_raw_box() {
    // An 800×100 banner box covered by a 1000×1000 native asset scales by
    // the WIDTH (800/1000 = 0.8: the axis that dictates cover's max-scale)
    // to an 800×800 dst, NOT the box's own 800×100. The footprint used to
    // size the upload must reflect the 800×800 dst (what's actually
    // painted, even though only the center 100px-tall strip survives the
    // clip): sizing from the raw box would starve the height axis to a
    // small fraction of what's sampled.
    let (dw, dh) = fit_device_footprint(ImageFit::Cover, 800.0, 100.0, 1000.0, 1000.0, 1.0);
    assert_eq!(
        (dw, dh),
        (800.0, 800.0),
        "cover footprint follows the dictating edge"
    );
    assert_ne!(
        (dw, dh),
        (800.0, 100.0),
        "must NOT equal the raw AABB box: the pre-fix bug"
    );
}

#[test]
fn fit_device_footprint_applies_the_device_factor() {
    // Same cover geometry, but at a 2× device factor (scale × dpr): the
    // dst rect scales linearly with it, same as the pre-fix AABB path did.
    let (dw, dh) = fit_device_footprint(ImageFit::Cover, 800.0, 100.0, 1000.0, 1000.0, 2.0);
    assert_eq!((dw, dh), (1600.0, 1600.0));
}

#[test]
fn fit_device_footprint_fill_matches_the_box_exactly() {
    // `fill` maps exactly to the box regardless of native size: the
    // AABB-based footprint was never wrong for this fit mode.
    let (dw, dh) = fit_device_footprint(ImageFit::Fill, 200.0, 80.0, 500.0, 500.0, 1.0);
    assert_eq!((dw, dh), (200.0, 80.0));
}

// ── Export sizing: the device size an export paints a whole source at ─────

fn export_image(fit: ImageFit) -> crate::scene::paint_data::ImageRef {
    crate::scene::paint_data::ImageRef {
        asset_id: 1,
        fit,
        ..Default::default()
    }
}

#[test]
fn export_footprint_follows_every_fit() {
    // A 400 × 100 box drawn at half size (200 × 50 device px) over a 1000 × 1000 source.
    let footprint =
        |image| image_source_device_footprint(&image, (400.0, 100.0), (200.0, 50.0), (1000, 1000));
    assert_eq!(footprint(export_image(ImageFit::Fill)), (200.0, 50.0));
    assert_eq!(footprint(export_image(ImageFit::Contain)), (50.0, 50.0));
    // Cover scales by the dominating edge; the overflow is clipped, not absent.
    assert_eq!(footprint(export_image(ImageFit::Cover)), (200.0, 200.0));
    // A crop showing the middle quarter of the source stretches that quarter
    // across the box: the whole source sits at four times the box.
    let mut crop = export_image(ImageFit::Crop);
    crop.crop = Some([0.25, 0.0, 0.375, 0.0, 0.25, 0.375]);
    assert_eq!(footprint(crop), (800.0, 200.0));
    // A tile period is the native size × tile_scale in local units, here at
    // half a device pixel per local unit.
    let mut tile = export_image(ImageFit::Tile);
    tile.tile_scale = Some(0.1);
    assert_eq!(footprint(tile), (50.0, 50.0));
}

#[test]
fn export_footprint_answers_native_when_it_cannot_measure() {
    let image = export_image(ImageFit::Fill);
    assert_eq!(
        image_source_device_footprint(&image, (0.0, 10.0), (0.0, 5.0), (640, 480)),
        (640.0, 480.0)
    );
    let mut crop = export_image(ImageFit::Crop);
    crop.crop = Some([f32::NAN, 0.0, 0.0, 0.0, 1.0, 0.0]);
    assert_eq!(
        image_source_device_footprint(&crop, (10.0, 10.0), (5.0, 5.0), (640, 480)),
        (640.0, 480.0)
    );
}

#[test]
fn export_raster_target_rounds_up_per_axis_and_never_exceeds_native() {
    assert_eq!(
        export_raster_target((159.2, 119.9), (2000, 1500)),
        Some((160, 120))
    );
    // Each axis on its own: a fill that squeezes one axis keeps the other sharp.
    assert_eq!(
        export_raster_target((100.0, 1400.0), (1000, 1000)),
        Some((100, 1000))
    );
    assert_eq!(
        export_raster_target((f32::INFINITY, 0.2), (300, 200)),
        Some((300, 1))
    );
    assert_eq!(export_raster_target((10.0, 10.0), (0, 10)), None);
}

// ── (8e.2) upload-target downscale: texture sized to displayed footprint ──

#[test]
fn upload_target_is_the_footprint_in_whole_texels() {
    // A 4000×3000 photo shown at 200×150 device px uploads exactly that, not
    // native: the VRAM lever, and the size that samples 1:1 beside vectors.
    // A fractional footprint rounds up so the texture covers every pixel.
    assert_eq!(
        upload_target_dim(200.0, 150.0, 4000, 3000),
        Some((200, 150))
    );
    assert_eq!(
        upload_target_dim(819.2, 614.4, 4000, 3000),
        Some((820, 615))
    );
}

#[test]
fn upload_target_never_upscales_above_native() {
    // A 100×100 asset drawn at 800px device → the upload is capped at native
    // (100×100): uploading bigger than the source can't add detail. The 1:1
    // (at-native) case returns exactly native so the caller skips the resize.
    assert_eq!(upload_target_dim(800.0, 800.0, 100, 100), Some((100, 100)));
    assert_eq!(upload_target_dim(100.0, 100.0, 100, 100), Some((100, 100)));
}

#[test]
fn upload_target_caps_a_giant_at_max_upload_px() {
    // A 8000×8000 native asset drawn larger than the cap → the upload edge is
    // clamped to MAX_IMAGE_UPLOAD_PX (2048), so one heavy image can't blow the
    // VRAM budget on a single texture.
    let (w, h) = upload_target_dim(9000.0, 9000.0, 8000, 8000).expect("dims");
    assert!(
        w <= MAX_IMAGE_UPLOAD_PX && h <= MAX_IMAGE_UPLOAD_PX,
        "capped at {MAX_IMAGE_UPLOAD_PX}, got {w}×{h}"
    );
}

#[test]
fn upload_target_degenerate_source_is_none() {
    assert_eq!(upload_target_dim(100.0, 100.0, 0, 100), None);
    assert_eq!(upload_target_dim(100.0, 100.0, 100, 0), None);
}

// ── world opacity ────────────────────────────────────────────────────────

#[test]
fn world_opacity_fades_both_image_and_placeholder() {
    // Image at opacity 0.5 over white → green premul halves: unpremul stays
    // [0,200,0] with alpha 128.
    let img = solid_png(50, 50, Color::from_rgb(0, 200, 0));
    let img = decode(&img);
    let eff = box_eff(50.0, 50.0, [0.0; 4]);
    let mut surface = paint_to_surface(50, 50, &eff, Some((&img, true)), ImageFit::Fill, 0.0, 0.5);
    // On the white clear, half-alpha green composites to [128, 228, 128].
    let px = read_px(&mut surface, 25, 25);
    assert!(px[0] > 100 && px[0] < 160, "opacity-blended R, got {px:?}");
    assert!(px[1] > 200, "green channel still high, got {px:?}");

    // Placeholder at opacity 0.5 over white: #E8E8E8 (232) blends to ~244.
    let mut surface2 = paint_to_surface(50, 50, &eff, None, ImageFit::Fill, 0.0, 0.5);
    let pp = read_px(&mut surface2, 5, 5);
    assert!(
        pp[0] > 238 && pp[0] < 250,
        "faded placeholder gray, got {pp:?}"
    );
}

// ── (P2/P3) tone adjustments / crop / tile ───────────────────────────────

/// A 2×2 PNG with four distinct quadrant colours (TL red, TR green,
/// BL blue, BR yellow) so a crop to a corner reads a single known colour.
fn quad_png() -> Vec<u8> {
    let mut surface = surfaces::raster_n32_premul((2, 2)).expect("raster 2x2");
    let canvas = surface.canvas();
    let mut p = Paint::default();
    p.set_color(Color::from_rgb(255, 0, 0)); // TL
    canvas.draw_rect(Rect::from_xywh(0.0, 0.0, 1.0, 1.0), &p);
    p.set_color(Color::from_rgb(0, 255, 0)); // TR
    canvas.draw_rect(Rect::from_xywh(1.0, 0.0, 1.0, 1.0), &p);
    p.set_color(Color::from_rgb(0, 0, 255)); // BL
    canvas.draw_rect(Rect::from_xywh(0.0, 1.0, 1.0, 1.0), &p);
    p.set_color(Color::from_rgb(255, 255, 0)); // BR
    canvas.draw_rect(Rect::from_xywh(1.0, 1.0, 1.0, 1.0), &p);
    surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("png")
        .as_bytes()
        .to_vec()
}

/// A `w`×`h` PNG split into a top `top` band and bottom `bottom` band, for
/// the tile test, whose repetition shows as a repeating horizontal band.
fn top_bottom_png(w: i32, h: i32, top: Color, bottom: Color) -> Vec<u8> {
    let mut surface = surfaces::raster_n32_premul((w, h)).expect("raster split");
    let canvas = surface.canvas();
    let mut p = Paint::default();
    p.set_color(top);
    canvas.draw_rect(Rect::from_xywh(0.0, 0.0, w as f32, (h / 2) as f32), &p);
    p.set_color(bottom);
    canvas.draw_rect(
        Rect::from_xywh(0.0, (h / 2) as f32, w as f32, (h - h / 2) as f32),
        &p,
    );
    surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("png")
        .as_bytes()
        .to_vec()
}

/// Read the whole surface as unpremultiplied RGBA: used for exact
/// byte-for-byte pixel comparison.
fn read_all(surface: &mut Surface, w: i32, h: i32) -> Vec<u8> {
    let image = surface.image_snapshot();
    let info = skia_safe::ImageInfo::new(
        (w, h),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut buf = vec![0u8; (w * h * 4) as usize];
    assert!(image.read_pixels(
        &info,
        &mut buf,
        (w * 4) as usize,
        (0, 0),
        skia_safe::image::CachingHint::Allow,
    ));
    buf
}

#[test]
fn neutral_adjust_is_byte_identical_to_no_adjust() {
    // The identity contract: adjust=Some([0.0; 7]) SKIPS the colour filter
    // entirely, so the output is byte-for-byte identical to adjust=None (no
    // reliance on the SkSL happening to be a mathematical identity).
    let img = decode(&solid_png(64, 64, Color::from_rgb(0, 180, 90)));
    let eff = box_eff(64.0, 64.0, [0.0; 4]);
    let neutral = ImageRef {
        asset_id: 0,
        fit: ImageFit::Fill,
        adjust: Some([0.0; 7]),
        ..Default::default()
    };
    let none = ImageRef {
        asset_id: 0,
        fit: ImageFit::Fill,
        ..Default::default()
    };
    let mut a = paint_ref_to_surface(64, 64, &eff, Some((&img, false)), &neutral, 0.0, 1.0);
    let mut b = paint_ref_to_surface(64, 64, &eff, Some((&img, false)), &none, 0.0, 1.0);
    assert_eq!(
        read_all(&mut a, 64, 64),
        read_all(&mut b, 64, 64),
        "a neutral adjust must be byte-identical to no adjust"
    );
}

#[test]
fn saturation_minus_one_fully_desaturates_to_grey() {
    // saturation = -1 mixes fully toward luminance → R == G == B (grey).
    let img = decode(&solid_png(64, 64, Color::from_rgb(220, 40, 40)));
    let eff = box_eff(64.0, 64.0, [0.0; 4]);
    let mut adjust = [0.0f32; 7];
    adjust[2] = -1.0; // saturation is index 2 (exposure, contrast, saturation…)
    let image_ref = ImageRef {
        asset_id: 0,
        fit: ImageFit::Fill,
        adjust: Some(adjust),
        ..Default::default()
    };
    let mut surface = paint_ref_to_surface(64, 64, &eff, Some((&img, false)), &image_ref, 0.0, 1.0);
    let px = read_px(&mut surface, 32, 32);
    assert!(
        (px[0] as i16 - px[1] as i16).abs() <= 3 && (px[1] as i16 - px[2] as i16).abs() <= 3,
        "desaturated pixel should be grey (R≈G≈B), got {px:?}"
    );
}

#[test]
fn exposure_plus_brightens_the_image() {
    // exposure = +0.5 (index 0) multiplies by 2^0.5 ≈ 1.41 → a mid-grey
    // rises. Compare the same pixel with vs without the boost.
    let img = decode(&solid_png(64, 64, Color::from_rgb(100, 100, 100)));
    let eff = box_eff(64.0, 64.0, [0.0; 4]);
    let plain = ImageRef {
        asset_id: 0,
        fit: ImageFit::Fill,
        ..Default::default()
    };
    let mut boost_adjust = [0.0f32; 7];
    boost_adjust[0] = 0.5; // exposure
    let boosted = ImageRef {
        asset_id: 0,
        fit: ImageFit::Fill,
        adjust: Some(boost_adjust),
        ..Default::default()
    };
    let mut a = paint_ref_to_surface(64, 64, &eff, Some((&img, false)), &plain, 0.0, 1.0);
    let mut b = paint_ref_to_surface(64, 64, &eff, Some((&img, false)), &boosted, 0.0, 1.0);
    let pa = read_px(&mut a, 32, 32);
    let pb = read_px(&mut b, 32, 32);
    assert!(
        pb[0] > pa[0] + 20,
        "exposure +0.5 should brighten (got {} → {})",
        pa[0],
        pb[0]
    );
}

#[test]
fn crop_maps_the_requested_corners_and_preserves_the_full_source_without_a_transform() {
    // The quad asset (TL red, TR green, BL blue, BR yellow). A crop transform
    // to the TOP-RIGHT quadrant maps the box's unit square onto source
    // [0.5,0]→[1,0.5] (normalized) → the green pixel → the whole box is green.
    let img = decode(&quad_png());
    let eff = box_eff(100.0, 100.0, [0.0; 4]);
    // 2×3 affine [a,b,tx,c,d,ty] = scale 0.5 + translate (0.5, 0) → TR.
    let tr = ImageRef {
        asset_id: 0,
        fit: ImageFit::Crop,
        crop: Some([0.5, 0.0, 0.5, 0.0, 0.5, 0.0]),
        ..Default::default()
    };
    let mut surface = paint_ref_to_surface(100, 100, &eff, Some((&img, false)), &tr, 0.0, 1.0);
    assert_close(
        read_px(&mut surface, 50, 50),
        [0, 255, 0, 255],
        8,
        "crop TR = green",
    );

    // BOTTOM-LEFT quadrant → blue.
    let bl = ImageRef {
        asset_id: 0,
        fit: ImageFit::Crop,
        crop: Some([0.5, 0.0, 0.0, 0.0, 0.5, 0.5]),
        ..Default::default()
    };
    let mut surface2 = paint_ref_to_surface(100, 100, &eff, Some((&img, false)), &bl, 0.0, 1.0);
    assert_close(
        read_px(&mut surface2, 50, 50),
        [0, 0, 255, 255],
        8,
        "crop BL = blue",
    );

    // An absent crop maps the same source onto the whole box.
    let full = ImageRef {
        asset_id: 0,
        fit: ImageFit::Crop,
        crop: None,
        ..Default::default()
    };
    let mut surface = paint_ref_to_surface(100, 100, &eff, Some((&img, false)), &full, 0.0, 1.0);
    assert_close(
        read_px(&mut surface, 10, 10),
        [255, 0, 0, 255],
        8,
        "full crop TL = red",
    );
    assert_close(
        read_px(&mut surface, 90, 90),
        [255, 255, 0, 255],
        8,
        "full crop BR = yellow",
    );
}

#[test]
fn tile_repeats_the_source_at_both_native_and_doubled_periods() {
    // A 10×10 top-red / bottom-blue tile, drawn at tile_scale=1 (1 image px →
    // 1 local unit → a 10-unit tile) into a 40-tall box → the red/blue band
    // repeats every 10 units, i.e. FOUR times. Sample the centre of each
    // band and assert the alternation red / blue / red / blue …
    let img = decode(&top_bottom_png(
        10,
        10,
        Color::from_rgb(220, 0, 0),
        Color::from_rgb(0, 0, 220),
    ));
    let eff = box_eff(40.0, 40.0, [0.0; 4]);
    let tiled = ImageRef {
        asset_id: 0,
        fit: ImageFit::Tile,
        tile_scale: Some(1.0),
        ..Default::default()
    };
    let mut surface = paint_ref_to_surface(40, 40, &eff, Some((&img, false)), &tiled, 0.0, 1.0);
    // Band centres: red at y≈2,12,22,32 ; blue at y≈7,17,27,37.
    for y in [2, 12, 22, 32] {
        let px = read_px(&mut surface, 20, y);
        assert!(
            px[0] > 150 && px[2] < 80,
            "tile red band at y={y}, got {px:?}"
        );
    }
    for y in [7, 17, 27, 37] {
        let px = read_px(&mut surface, 20, y);
        assert!(
            px[2] > 150 && px[0] < 80,
            "tile blue band at y={y}, got {px:?}"
        );
    }

    // Doubling the scale doubles the period to 20 local units.
    let doubled = ImageRef {
        tile_scale: Some(2.0),
        ..tiled
    };
    let mut surface = paint_ref_to_surface(40, 40, &eff, Some((&img, false)), &doubled, 0.0, 1.0);
    // Red band [0,10) → y=5 ; blue [10,20) → y=15 ; red [20,30) → y=25.
    assert!(
        read_px(&mut surface, 20, 5)[0] > 150,
        "scale2 red band 0..10"
    );
    assert!(
        read_px(&mut surface, 20, 15)[2] > 150,
        "scale2 blue band 10..20"
    );
    assert!(
        read_px(&mut surface, 20, 25)[0] > 150,
        "scale2 red band 20..30"
    );
}

// ── full-walk golden: Kind::Image through paint_tile + an ImageProvider ──

use crate::render::paint::paint_tile;
use crate::render::Viewport;
use crate::scene::modifiers::Modifiers;
// `ImageRef` comes from the module's top-level `use` via `super::*`.
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ShapesPool;
use crate::testing::{assert_image_close, golden_update_requested};
use std::collections::HashMap;
use std::path::PathBuf;

/// A `HashMap`-backed `ImageProvider` for tests (the asset channel's role,
/// minus the FFI + decode-on-first-paint: the goldens decode up front).
/// Each entry carries the decoded `Image` + its mipmapped flag (8e.1). The
/// golden scene registers its asset mipmapped (`true`) (a referencing node
/// downscales it (contain min-scale 0.8)) so the trilinear sampling matches
/// the pre-8e.1 blanket-mipmap baseline byte-for-byte.
struct MapProvider(HashMap<u32, (Image, bool)>);
impl ImageProvider for MapProvider {
    fn image(&self, asset_id: u32) -> Option<(&Image, bool, (u32, u32))> {
        self.0
            .get(&asset_id)
            .map(|(img, mip)| (img, *mip, (img.width() as u32, img.height() as u32)))
    }
}

fn image_node(id: u32, x: f32, y: f32, w: f32, h: f32, asset_id: u32, fit: ImageFit) -> Shape {
    Shape {
        id,
        parent: 0,
        kind: Kind::Image,
        x,
        y,
        w,
        h,
        image: Some(ImageRef {
            asset_id,
            fit,
            ..Default::default()
        }),
        ..Shape::default()
    }
}

fn image_fit_golden_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("golden")
        .join("image_fit.png")
}

/// Render an image scene through the FULL paint walk (the `Kind::Image`
/// dispatch in `paint_subtree`): four 100×100 image boxes laid across tile
/// (0,0); one per fit (fill / contain / cover) of a 100×100 solid-green
/// asset, plus one referencing an UNREGISTERED asset (→ placeholder + icon).
/// The contain box uses a wide 200×80 box so its letterbox bands show; the
/// cover + rounded box pins the mask. This is the integration twin of the
/// unit tests above. It proves the wire `ImageRef` → provider → draw_image
/// path, not just `draw_image` in isolation.
fn render_image_scene_png() -> Vec<u8> {
    let mut pool = ShapesPool::new();

    // fill (square asset stretched into a wide box)
    pool.upsert(image_node(1, 10.0, 10.0, 180.0, 80.0, 7, ImageFit::Fill));
    // contain (letterboxed in a wide box)
    pool.upsert(image_node(
        2,
        10.0,
        110.0,
        180.0,
        80.0,
        7,
        ImageFit::Contain,
    ));
    // cover + rounded corners (clipped overflow + rounded mask)
    let mut covered = image_node(3, 10.0, 210.0, 180.0, 80.0, 7, ImageFit::Cover);
    covered.corner_radius = [16.0; 4];
    pool.upsert(covered);
    // placeholder (asset 99 is never registered) + photo icon
    pool.upsert(image_node(4, 220.0, 10.0, 160.0, 160.0, 99, ImageFit::Fill));

    let asset = decode(&solid_png(100, 100, Color::from_rgb(0, 200, 0)))
        .with_default_mipmaps()
        .expect("mipmaps");
    let mut map = HashMap::new();
    // mipmapped: a referencing node downscales it (contain min-scale 0.8) →
    // the golden samples trilinear, matching the blanket-mipmap baseline.
    map.insert(7u32, (asset, true));
    let provider = MapProvider(map);

    let vp = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 1.0,
        surface_w: 512.0,
        surface_h: 512.0,
    };
    let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
    paint_tile(
        surface.canvas(),
        (0, 0),
        0,
        &pool,
        &Modifiers::new(),
        &vp,
        &provider,
        &crate::render::instances::EmptyInstanceProvider,
        &crate::render::text::EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        // Full detail at scale 1.0 (no hysteresis on the test seed).
        crate::render::lod::lod_flags_for(vp.scale),
        false, // fast_mode off: full fidelity
        None,
    );

    let image = surface.image_snapshot();
    image
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("png")
        .as_bytes()
        .to_vec()
}

#[test]
fn image_scene_matches_golden() {
    let png = render_image_scene_png();
    let path = image_fit_golden_path();
    if golden_update_requested() {
        std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
        std::fs::write(&path, &png).expect("write golden");
        eprintln!(
            "image_scene_matches_golden: wrote baseline to {}",
            path.display()
        );
        return;
    }
    assert!(
        path.exists(),
        "missing golden {}: run with UPDATE_GOLDEN=1 to (re)generate",
        path.display()
    );
    let expected = std::fs::read(&path).expect("read golden");
    assert_image_close(&png, &expected, 2, 0.01);
}

fn adjust_crop_tile_golden_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("golden")
        .join("image_adjust_crop_tile.png")
}

/// Render three image boxes through the FULL paint walk, one per P2/P3
/// feature, so the golden proves the wire `ImageRef` (tone/crop/tile) →
/// provider → `draw_image` path end-to-end:
///   * box 1 (TONE): the quad asset with a warm, high-contrast, punchy
///     adjust (exposure/contrast/saturation/temperature all positive).
///   * box 2 (CROP): the quad asset cropped to its bottom-right (yellow)
///     quadrant → a solid yellow box.
///   * box 3 (TILE): a 10×10 red/blue split asset tiled across a wide box.
fn render_adjust_crop_tile_scene_png() -> Vec<u8> {
    let mut pool = ShapesPool::new();

    // TONE: asset 7 (quad) with a non-neutral adjust.
    let mut toned = image_node(1, 10.0, 10.0, 180.0, 120.0, 7, ImageFit::Fill);
    toned.image = Some(ImageRef {
        asset_id: 7,
        fit: ImageFit::Fill,
        // exposure +0.3, contrast +0.4, saturation +0.5, temperature +0.4.
        adjust: Some([0.3, 0.4, 0.5, 0.4, 0.0, 0.0, 0.0]),
        ..Default::default()
    });
    pool.upsert(toned);

    // CROP: asset 7 cropped to the bottom-right (yellow) quadrant.
    let mut cropped = image_node(2, 10.0, 150.0, 180.0, 120.0, 7, ImageFit::Crop);
    cropped.image = Some(ImageRef {
        asset_id: 7,
        fit: ImageFit::Crop,
        crop: Some([0.5, 0.0, 0.5, 0.0, 0.5, 0.5]),
        ..Default::default()
    });
    pool.upsert(cropped);

    // TILE: asset 8 (10×10 red/blue split) tiled at scale 2.
    let mut tiled = image_node(3, 220.0, 10.0, 200.0, 200.0, 8, ImageFit::Tile);
    tiled.image = Some(ImageRef {
        asset_id: 8,
        fit: ImageFit::Tile,
        tile_scale: Some(2.0),
        ..Default::default()
    });
    pool.upsert(tiled);

    let quad = decode(&quad_png());
    let split = decode(&top_bottom_png(
        10,
        10,
        Color::from_rgb(220, 40, 40),
        Color::from_rgb(40, 40, 220),
    ));
    let mut map = HashMap::new();
    map.insert(7u32, (quad, false));
    map.insert(8u32, (split, false));
    let provider = MapProvider(map);

    let vp = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 1.0,
        surface_w: 512.0,
        surface_h: 512.0,
    };
    let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
    paint_tile(
        surface.canvas(),
        (0, 0),
        0,
        &pool,
        &Modifiers::new(),
        &vp,
        &provider,
        &crate::render::instances::EmptyInstanceProvider,
        &crate::render::text::EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        crate::render::lod::lod_flags_for(vp.scale),
        false,
        None,
    );

    surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("png")
        .as_bytes()
        .to_vec()
}

#[test]
fn adjust_crop_tile_scene_matches_golden() {
    let png = render_adjust_crop_tile_scene_png();
    let path = adjust_crop_tile_golden_path();
    if golden_update_requested() {
        std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
        std::fs::write(&path, &png).expect("write golden");
        eprintln!(
            "adjust_crop_tile_scene_matches_golden: wrote baseline to {}",
            path.display()
        );
        return;
    }
    assert!(
        path.exists(),
        "missing golden {}: run with UPDATE_GOLDEN=1 to (re)generate",
        path.display()
    );
    let expected = std::fs::read(&path).expect("read golden");
    assert_image_close(&png, &expected, 2, 0.01);
}
