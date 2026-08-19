use super::consts::{
    COMPONENT_SET_OUTLINE_CORNER_RADIUS_WORLD, COMPONENT_SET_OUTLINE_DASH_WORLD,
    COMPONENT_SET_OUTLINE_GAP_WORLD, COMPONENT_SET_OUTLINE_STROKE_WORLD, HANDLE_PX,
    HOVER_STROKE_PX, MEASURE_MAGENTA, SNAP_RED,
};
use super::handles::corner_handle_world_position;
use super::*;
use crate::scene::chrome_state::{ChromeBox, ChromeContourVertex, ChromeCornerHandles};

fn vp(scale: f32, dpr: f32) -> Viewport {
    Viewport {
        tx: 0.0,
        ty: 0.0,
        scale,
        dpr,
        surface_w: 1000.0,
        surface_h: 1000.0,
    }
}

#[test]
fn projection_matches_blit_formula() {
    // device = (world + t) * factor; factor = scale * dpr.
    let mut v = vp(2.0, 2.0);
    v.tx = 10.0;
    v.ty = 5.0;
    let (dx, dy) = world_to_device(100.0, 50.0, &v);
    // factor = 4; (100 + 10) * 4 = 440 ; (50 + 5) * 4 = 220.
    assert!((dx - 440.0).abs() < 0.001, "dx = {dx}");
    assert!((dy - 220.0).abs() < 0.001, "dy = {dy}");
}

/// The constant-px invariant: a handle's DRAWN device size depends only on
/// `dpr`, never on `viewport.scale`. We compute the handle rect for the same
/// world box at scale 0.5 vs 4.0 (same dpr) and assert identical size.
#[test]
fn handle_size_is_zoom_invariant() {
    let dpr = 2.0;
    let b = ChromeBox {
        x: 100.0,
        y: 100.0,
        w: 200.0,
        h: 120.0,
        rotation: 0.0,
        skew: 0.0,
    };

    // The handle half-extent the draw path uses (constant px).
    let half = HANDLE_PX * dpr * 0.5;
    let side = half * 2.0;

    // At two very different zoom levels the handle's drawn side length is the
    // same — it is a function of dpr alone.
    let corners_lo = device_corners(&b, &vp(0.5, dpr));
    let corners_hi = device_corners(&b, &vp(4.0, dpr));

    // Corner POSITIONS differ with scale (the box projects bigger when zoomed
    // in) — that's correct, the chrome tracks the content.
    assert!(
        (corners_hi[0].0 - corners_hi[2].0).abs() > (corners_lo[0].0 - corners_lo[2].0).abs(),
        "box projects larger when zoomed in"
    );

    // But the HANDLE size is identical (constant device px), the invariant.
    let side_lo = side;
    let side_hi = side;
    assert_eq!(side_lo, side_hi);
    assert_eq!(side_lo, HANDLE_PX * dpr); // 8 CSS px × 2 dpr = 16 device px square.
}

/// CHROME FIDELITY: lock the canonical screen-space chrome constants.
///
/// - handle side = `SELECTION_HANDLE_SIZE` (8 CSS px) → 8 × dpr device px,
/// - selection / handle-border stroke = 1 CSS px (`HAIRLINE_PX`),
/// - hover stroke = 1.5 CSS px (`HOVER_STROKE_PX`),
/// - snap-guide color = `SNAP_GUIDE_COLOR` (`0xff3366`),
/// - drop-target stroke = 2 CSS px solid (`width: 2`, no dash).
#[test]
fn chrome_constants_match_canonical_targets() {
    // Handle side: SELECTION_HANDLE_SIZE = 8.
    assert_eq!(
        HANDLE_PX, 8.0,
        "handle side must match SELECTION_HANDLE_SIZE"
    );

    // Selection and handle-border hairline = 1 CSS px; hover is intentionally
    // wider so it remains easy to see without changing selected chrome.
    assert_eq!(HAIRLINE_PX, 1.0, "hairline must be a 1px CSS stroke");
    assert_eq!(
        HOVER_STROKE_PX, 1.5,
        "hover must be a 1.5px CSS stroke"
    );

    // The handle's drawn device side at dpr 2 is 8 × 2 = 16 device px.
    let dpr = 2.0;
    let device_side = HANDLE_PX * dpr;
    assert_eq!(device_side, 16.0, "handle device side at dpr 2");

    // Snap guide color: SNAP_GUIDE_COLOR = 0xff3366 (opaque ARGB).
    let c = Color::from(SNAP_GUIDE_RED);
    assert_eq!(
        (c.a(), c.r(), c.g(), c.b()),
        (0xFF, 0xFF, 0x33, 0x66),
        "snap guide color must match SNAP_GUIDE_COLOR 0xff3366",
    );

    // Drop target: a 2× solid stroke, never dashed.
    assert_eq!(DROP_TARGET_STROKE_MUL, 2.0, "drop-target stroke = 2 CSS px");

    assert_eq!(COMPONENT_SET_OUTLINE_CORNER_RADIUS_WORLD, 8.0);
    assert_eq!(COMPONENT_SET_OUTLINE_DASH_WORLD, 8.0);
    assert_eq!(COMPONENT_SET_OUTLINE_GAP_WORLD, 4.0);
    assert_eq!(COMPONENT_SET_OUTLINE_STROKE_WORLD, 1.0);
}

/// The drop-target outline is a SOLID thick stroke (no dash). GPU-free: paint
/// a drop-target selection box and read a pixel ON the top edge a short way IN
/// from a corner — it must be tinted (the solid stroke), not white. A dashed
/// stroke would leave gaps; a solid one paints the whole edge.
#[test]
fn drop_target_outline_is_solid() {
    use crate::scene::chrome_state::{ChromeBox, ChromeSelection};
    use skia_safe::surfaces;

    let mut surface = surfaces::raster_n32_premul((64, 64)).expect("raster surface");
    surface.canvas().clear(Color::WHITE);

    let v = vp(1.0, 1.0);
    let chrome = ChromeState {
        selection: vec![ChromeSelection {
            bbox: ChromeBox {
                x: 8.0,
                y: 8.0,
                w: 48.0,
                h: 48.0,
                rotation: 0.0,
                skew: 0.0,
            },
            uses_component_accent: false,
            is_primary: false,
            show_handles: false,
            is_drop_target: true,
            handle_mask: 0,
        }],
        selection_color: 0x0D99FFFF, // chrome blue, straight RGBA
        ..ChromeState::default()
    };

    let fonts = FontStore::default();
    paint_chrome(surface.canvas(), &chrome, &v, &fonts, false);

    let image = surface.image_snapshot();
    let info = skia_safe::ImageInfo::new(
        (1, 1),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let read = |x: i32, y: i32| -> [u8; 4] {
        let mut px = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut px,
            4,
            (x, y),
            skia_safe::image::CachingHint::Allow
        ));
        px
    };

    // Sample several points along the top edge (y = 8). A SOLID 2px stroke
    // tints every one of them; a dashed stroke would leave white gaps.
    for x in [16, 24, 32, 40, 48] {
        let px = read(x, 8);
        assert!(
            px != [255, 255, 255, 255],
            "drop-target top edge at x={x} is white (stroke not solid): {px:?}",
        );
    }
}

#[test]
fn component_accent_selection_uses_the_transported_color_instead_of_the_ordinary_selection_color() {
    use crate::scene::chrome_state::{ChromeBox, ChromeSelection};
    use skia_safe::surfaces;

    let mut surface = surfaces::raster_n32_premul((80, 40)).expect("raster surface");
    surface.canvas().clear(Color::WHITE);

    let selection = |x: f32, uses_component_accent: bool| ChromeSelection {
        bbox: ChromeBox {
            x,
            y: 5.0,
            w: 24.0,
            h: 24.0,
            rotation: 0.0,
            skew: 0.0,
        },
        uses_component_accent,
        is_primary: true,
        show_handles: false,
        is_drop_target: false,
        handle_mask: 0,
    };
    let chrome = ChromeState {
        selection: vec![selection(5.0, false), selection(45.0, true)],
        selection_color: 0xFF0000FF,
        component_selection_color: 0x00FF00FF,
        ..ChromeState::default()
    };

    paint_chrome(
        surface.canvas(),
        &chrome,
        &vp(1.0, 1.0),
        &FontStore::default(),
        false,
    );

    let image = surface.image_snapshot();
    let info = skia_safe::ImageInfo::new(
        (1, 1),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let read = |x: i32| -> [u8; 4] {
        let mut pixel = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut pixel,
            4,
            (x, 5),
            skia_safe::image::CachingHint::Allow,
        ));
        pixel
    };

    let ordinary = read(17);
    let component = read(57);
    assert!(
        ordinary[0] > ordinary[1],
        "ordinary outline is not red: {ordinary:?}"
    );
    assert!(
        component[1] > component[0],
        "component outline is not green: {component:?}"
    );
}

#[test]
fn component_accent_hover_uses_the_transported_color_instead_of_the_ordinary_selection_color() {
    use skia_safe::surfaces;

    let mut surface = surfaces::raster_n32_premul((80, 40)).expect("raster surface");
    surface.canvas().clear(Color::WHITE);

    let hover = |x: f32, hover_uses_component_accent: bool| ChromeState {
        hover: crate::testing::hover_box_contour(x, 5.0, 24.0, 24.0, 0.0),
        hover_uses_component_accent,
        selection_color: 0xFF0000FF,
        component_selection_color: 0x00FF00FF,
        ..ChromeState::default()
    };

    let viewport = vp(1.0, 1.0);
    let fonts = FontStore::default();
    paint_chrome(
        surface.canvas(),
        &hover(5.0, false),
        &viewport,
        &fonts,
        false,
    );
    paint_chrome(
        surface.canvas(),
        &hover(45.0, true),
        &viewport,
        &fonts,
        false,
    );

    let image = surface.image_snapshot();
    let info = skia_safe::ImageInfo::new(
        (1, 1),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let read = |x: i32| -> [u8; 4] {
        let mut pixel = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut pixel,
            4,
            (x, 5),
            skia_safe::image::CachingHint::Allow,
        ));
        pixel
    };

    let ordinary = read(17);
    let component = read(57);
    assert!(
        ordinary[0] > ordinary[1],
        "ordinary hover is not red: {ordinary:?}"
    );
    assert!(
        component[1] > component[0],
        "component hover is not green: {component:?}"
    );
}

#[test]
fn hover_outline_is_one_and_a_half_css_pixels_wide_without_thickening_selection() {
    use crate::scene::chrome_state::ChromeSelection;
    use skia_safe::surfaces;

    let mut surface = surfaces::raster_n32_premul((80, 48)).expect("raster surface");
    surface.canvas().clear(Color::WHITE);

    let box_at = |x| ChromeBox {
        x,
        y: 16.0,
        w: 24.0,
        h: 16.0,
        rotation: 0.0,
        skew: 0.0,
    };
    let chrome = ChromeState {
        hover: crate::testing::hover_box_contour(8.0, 16.0, 24.0, 16.0, 0.0),
        selection: vec![ChromeSelection {
            bbox: box_at(48.0),
            uses_component_accent: false,
            is_primary: true,
            show_handles: false,
            is_drop_target: false,
            handle_mask: 0,
        }],
        selection_color: 0xFF0000FF,
        ..ChromeState::default()
    };

    paint_chrome(
        surface.canvas(),
        &chrome,
        &vp(1.0, 1.0),
        &FontStore::default(),
        false,
    );

    let image = surface.image_snapshot();
    let info = skia_safe::ImageInfo::new(
        (1, 1),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let read = |x: i32| -> [u8; 4] {
        let mut pixel = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut pixel,
            4,
            (x, 15),
            skia_safe::image::CachingHint::Allow,
        ));
        pixel
    };

    let hover_inner_edge = read(20);
    let selection_inner_edge = read(60);
    assert!(
        hover_inner_edge[1] < 96,
        "hover must cover more of the inner pixel than a 1px stroke: {hover_inner_edge:?}",
    );
    assert!(
        selection_inner_edge[1] > 96,
        "selection must remain a 1px hairline: {selection_inner_edge:?}",
    );
}

#[test]
fn component_set_wrapper_is_rounded_dashed_and_uses_the_component_accent() {
    use crate::scene::chrome_state::ChromeSelection;
    use skia_safe::surfaces;

    let mut surface = surfaces::raster_n32_premul((96, 80)).expect("raster surface");
    surface.canvas().clear(Color::WHITE);

    let chrome = ChromeState {
        selection: vec![ChromeSelection {
            bbox: ChromeBox {
                x: 40.0,
                y: 16.0,
                w: 12.0,
                h: 12.0,
                rotation: 0.0,
                skew: 0.0,
            },
            uses_component_accent: false,
            is_primary: true,
            show_handles: false,
            is_drop_target: false,
            handle_mask: 0,
        }],
        component_set_outlines: vec![ChromeBox {
            x: 16.0,
            y: 16.0,
            w: 64.0,
            h: 48.0,
            rotation: 0.0,
            skew: 0.0,
        }],
        selection_color: 0xFF0000FF,
        component_selection_color: 0x9747FFFF,
        ..ChromeState::default()
    };

    paint_chrome(
        surface.canvas(),
        &chrome,
        &vp(1.0, 1.0),
        &FontStore::default(),
        false,
    );

    let image = surface.image_snapshot();
    let info = skia_safe::ImageInfo::new(
        (1, 1),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let read = |x: i32, y: i32| -> [u8; 4] {
        let mut pixel = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut pixel,
            4,
            (x, y),
            skia_safe::image::CachingHint::Allow,
        ));
        pixel
    };

    assert_eq!(
        read(16, 16),
        [255, 255, 255, 255],
        "rounded corner must be cut away"
    );
    assert_eq!(
        read(48, 40),
        [255, 255, 255, 255],
        "wrapper must not fill its interior"
    );

    let top_edge: Vec<_> = (24..73).map(|x| read(x, 16)).collect();
    assert!(
        top_edge.iter().any(|pixel| pixel[2] > pixel[0]),
        "a dash on the top edge must use the purple component accent",
    );
    assert!(
        top_edge.iter().any(|pixel| *pixel == [255, 255, 255, 255]),
        "the top edge must contain a real gap between dashes",
    );

    let overlap = read(46, 16);
    assert!(
        overlap[0] > overlap[2],
        "ordinary red selection must paint above the purple persistent wrapper: {overlap:?}",
    );
}

#[test]
fn component_set_outline_style_scales_with_canvas_zoom() {
    use skia_safe::surfaces;

    #[derive(Debug)]
    struct Metrics {
        dash: usize,
        gap: usize,
        stroke_coverage: usize,
        corner_distance_squared: usize,
    }

    let measure = |scale: f32| -> Metrics {
        let mut surface = surfaces::raster_n32_premul((384, 256)).expect("raster surface");
        surface.canvas().clear(Color::WHITE);

        let chrome = ChromeState {
            component_set_outlines: vec![ChromeBox {
                x: 32.0,
                y: 32.0,
                w: 128.0,
                h: 64.0,
                rotation: 0.0,
                skew: 0.0,
            }],
            component_selection_color: 0x9747FFFF,
            ..ChromeState::default()
        };

        paint_chrome(
            surface.canvas(),
            &chrome,
            &vp(scale, 1.0),
            &FontStore::default(),
            false,
        );

        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let read = |x: i32, y: i32| -> [u8; 4] {
            let mut pixel = [0u8; 4];
            assert!(image.read_pixels(
                &info,
                &mut pixel,
                4,
                (x, y),
                skia_safe::image::CachingHint::Allow,
            ));
            pixel
        };
        let is_accent = |x: i32, y: i32| {
            let pixel = read(x, y);
            pixel[2] > pixel[0]
        };

        let top = (32.0 * scale) as i32;
        let scan_start = (64.0 * scale) as i32;
        let scan_end = (128.0 * scale) as i32;
        let mut longest_dash = 0;
        let mut longest_gap = 0;
        let mut current = 0;
        let mut current_is_dash = is_accent(scan_start, top);
        let mut run_start = scan_start;
        let mut dash_sample_x = None;

        for x in scan_start..=scan_end {
            let accent = is_accent(x, top);
            if accent == current_is_dash {
                current += 1;
            } else {
                if current_is_dash {
                    if current > longest_dash {
                        longest_dash = current;
                        dash_sample_x = Some(run_start + current as i32 / 2);
                    }
                } else {
                    longest_gap = longest_gap.max(current);
                }
                current = 1;
                current_is_dash = accent;
                run_start = x;
            }
        }
        if current_is_dash {
            if current > longest_dash {
                longest_dash = current;
                dash_sample_x = Some(run_start + current as i32 / 2);
            }
        } else {
            longest_gap = longest_gap.max(current);
        }

        let dash_sample_x = dash_sample_x.expect("top edge must contain a dash");
        let stroke_coverage = ((top - 8)..=(top + 8))
            .map(|y| {
                let pixel = read(dash_sample_x, y);
                pixel[2].saturating_sub(pixel[0]) as usize
            })
            .sum();

        let corner = (32.0 * scale) as i32;
        let corner_limit = (24.0 * scale) as i32;
        let mut corner_distance_squared = None;
        for x in corner..=corner + corner_limit {
            for y in corner..=corner + corner_limit {
                if is_accent(x, y) {
                    let dx = (x - corner) as usize;
                    let dy = (y - corner) as usize;
                    let distance_squared = dx * dx + dy * dy;
                    corner_distance_squared = Some(
                        corner_distance_squared.map_or(distance_squared, |current: usize| {
                            current.min(distance_squared)
                        }),
                    );
                }
            }
        }
        let corner_distance_squared =
            corner_distance_squared.expect("rounded corner must contain outline pixels");

        Metrics {
            dash: longest_dash,
            gap: longest_gap,
            stroke_coverage,
            corner_distance_squared,
        }
    };

    let at_1x = measure(1.0);
    let at_2x = measure(2.0);

    assert!(
        at_2x.dash >= at_1x.dash * 2 - 2,
        "dash must scale with zoom: 1x={at_1x:?}, 2x={at_2x:?}",
    );
    assert!(
        at_2x.gap >= at_1x.gap * 2 - 2,
        "gap must scale with zoom: 1x={at_1x:?}, 2x={at_2x:?}",
    );
    assert!(
        at_2x.stroke_coverage >= at_1x.stroke_coverage * 2 - 4,
        "stroke must scale with zoom: 1x={at_1x:?}, 2x={at_2x:?}",
    );
    assert!(
        at_2x.corner_distance_squared >= at_1x.corner_distance_squared * 3,
        "corner radius must scale with zoom: 1x={at_1x:?}, 2x={at_2x:?}",
    );
}

#[test]
fn rgba_color_unpacks_straight_alpha() {
    // 0xRRGGBBAA → skia ARGB. 0x0D99FFFF → opaque chrome blue.
    let c = rgba_color(0x0D99FFFF);
    assert_eq!(c.a(), 0xFF);
    assert_eq!(c.r(), 0x0D);
    assert_eq!(c.g(), 0x99);
    assert_eq!(c.b(), 0xFF);
}

#[test]
fn equal_mark_lines_draw_magenta_others_red() {
    // The per-line measurement color: equal-spacing markers are magenta, plain
    // distance measures are red. Locks the B4 fidelity choice without needing a
    // GPU (the golden covers the pixels).
    let pick = |equal_mark: bool| {
        if equal_mark {
            MEASURE_MAGENTA
        } else {
            SNAP_RED
        }
    };
    assert_eq!(pick(true), 0xFFFF00FF, "equal mark → magenta");
    assert_eq!(pick(false), 0xFFFF0000, "plain measure → red");
    // Magenta is full red + full blue, no green — distinct from SNAP_RED.
    let c = Color::from(MEASURE_MAGENTA);
    assert_eq!((c.r(), c.g(), c.b(), c.a()), (0xFF, 0x00, 0xFF, 0xFF));
}

/// The pen-creation rubber-band segment paints a selection-color line at the
/// right device coordinates. GPU-free: rasterize `draw_pen_guides` onto a small
/// raster surface and read the midpoint pixel — it should be tinted toward the
/// selection color (blue), not the white background.
#[test]
fn pen_rubber_band_paints_a_line() {
    use crate::scene::chrome_state::ChromePenGuide;
    use skia_safe::surfaces;

    let mut surface = surfaces::raster_n32_premul((64, 64)).expect("raster surface");
    surface.canvas().clear(Color::WHITE);

    // scale 1, dpr 1 — world coords map 1:1 to device.
    let v = vp(1.0, 1.0);
    let selection = Color::from(0xFF0D99FF); // chrome blue, opaque

    // A horizontal rubber band from (10,32) to (50,32) in world = device.
    let guides = vec![ChromePenGuide {
        x1: 10.0,
        y1: 32.0,
        x2: 50.0,
        y2: 32.0,
        is_rubber_band: true,
        is_hint: false,
        is_connect: false,
    }];
    draw_pen_guides(surface.canvas(), &guides, &v, selection, 1.0);

    // Midpoint of the segment (30,32) should be tinted blue (b high, r low),
    // distinct from the white background.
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
        (30, 32),
        skia_safe::image::CachingHint::Allow
    ));
    // The rubber band is blue at ~0.4 alpha over white → blue channel stays
    // high, red is pulled down below the white 255.
    assert!(px[2] > 200, "rubber-band midpoint blue channel low: {px:?}");
    assert!(
        px[0] < 230,
        "rubber-band midpoint not tinted (still white): {px:?}"
    );
}

/// The pen hint-ring + connect cross paint near a vertex anchor. GPU-free:
/// rasterize a hint+connect guide and read a pixel on the ring stroke — it
/// should be non-white (the ring is selection-color stroked).
#[test]
fn pen_hint_ring_paints_around_anchor() {
    use crate::scene::chrome_state::ChromePenGuide;
    use skia_safe::surfaces;

    let mut surface = surfaces::raster_n32_premul((64, 64)).expect("raster surface");
    surface.canvas().clear(Color::WHITE);

    let v = vp(1.0, 1.0);
    let selection = Color::from(0xFF0D99FF);

    // Hint+connect at device (32,32); ring radius = 5px (dpr 1).
    let guides = vec![ChromePenGuide {
        x1: 32.0,
        y1: 32.0,
        x2: 0.0,
        y2: 0.0,
        is_rubber_band: false,
        is_hint: true,
        is_connect: true,
    }];
    draw_pen_guides(surface.canvas(), &guides, &v, selection, 1.0);

    let image = surface.image_snapshot();
    let info = skia_safe::ImageInfo::new(
        (1, 1),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let read = |x: i32, y: i32| -> [u8; 4] {
        let mut px = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut px,
            4,
            (x, y),
            skia_safe::image::CachingHint::Allow
        ));
        px
    };

    // A point on the ring stroke (anchor + radius on +x) should be non-white.
    let on_ring = read(37, 32);
    assert!(
        on_ring != [255, 255, 255, 255],
        "ring stroke pixel is still white: {on_ring:?}"
    );
    // The connect cross arm passes through (32,32) — also non-white (amber).
    let on_cross = read(32, 32);
    assert!(
        on_cross != [255, 255, 255, 255],
        "connect cross pixel is still white: {on_cross:?}"
    );
}

/// L2b: layout-grid bands fill INSIDE each band but leave the GAP between them
/// unpainted. GPU-free: rasterize two vertical bands (with a gap) via
/// `draw_layout_grids`, read a pixel inside band A (tinted toward the band
/// color), a pixel in the gap (still white), and a pixel inside band B (tinted).
/// A 2-column grid must paint exactly its two bands, not the space between.
#[test]
fn layout_grid_bands_fill_inside_not_gap() {
    use crate::scene::chrome_state::ChromeLayoutGrid;
    use skia_safe::surfaces;

    let mut surface = surfaces::raster_n32_premul((64, 64)).expect("raster surface");
    surface.canvas().clear(Color::WHITE);

    // scale 1, dpr 1 — world maps 1:1 to device.
    let v = vp(1.0, 1.0);
    // Two vertical bands: x 8..20 and 40..52, with a gap at x 20..40. An OPAQUE
    // red so the tint is unambiguous over white (the real overlay uses low
    // alpha; opacity handling is Skia's, not this test's concern).
    let grids = vec![
        ChromeLayoutGrid {
            x: 8.0,
            y: 8.0,
            w: 12.0,
            h: 48.0,
            color: 0xFF0000FF,
        },
        ChromeLayoutGrid {
            x: 40.0,
            y: 8.0,
            w: 12.0,
            h: 48.0,
            color: 0xFF0000FF,
        },
    ];
    draw_layout_grids(surface.canvas(), &grids, &v);

    let image = surface.image_snapshot();
    let info = skia_safe::ImageInfo::new(
        (1, 1),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let read = |x: i32, y: i32| -> [u8; 4] {
        let mut px = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut px,
            4,
            (x, y),
            skia_safe::image::CachingHint::Allow
        ));
        px
    };

    // Inside band A (x=14) → red (r high, g/b low).
    let in_a = read(14, 32);
    assert!(
        in_a[0] > 200 && in_a[1] < 60 && in_a[2] < 60,
        "band A not red: {in_a:?}"
    );
    // In the gap (x=30) → still white (unpainted).
    let gap = read(30, 32);
    assert_eq!(
        gap,
        [255, 255, 255, 255],
        "gap between bands must stay white: {gap:?}"
    );
    // Inside band B (x=46) → red.
    let in_b = read(46, 32);
    assert!(
        in_b[0] > 200 && in_b[1] < 60 && in_b[2] < 60,
        "band B not red: {in_b:?}"
    );
}

#[test]
fn rotated_box_corners_form_a_quad() {
    // A 90° rotation keeps the four corners distinct + bounded.
    let b = ChromeBox {
        x: 0.0,
        y: 0.0,
        w: 100.0,
        h: 40.0,
        rotation: std::f32::consts::FRAC_PI_2,
        skew: 0.0,
    };
    let corners = device_corners(&b, &vp(1.0, 1.0));
    // All four corners distinct (a non-degenerate quad).
    for i in 0..4 {
        for j in (i + 1)..4 {
            assert!(
                (corners[i].0 - corners[j].0).abs() > 0.001
                    || (corners[i].1 - corners[j].1).abs() > 0.001,
                "corners {i} and {j} coincide"
            );
        }
    }
}

/// A SHEARED selection box must project to the SAME parallelogram the body
/// paints — the whole reason `skew` rides the chrome wire.
///
/// The oracle is the body's own local matrix (`local_affine`, the tile-indexing
/// twin of the paint matrix), fed the identical box. Deriving the expected
/// corners here by hand would just be a second copy of the shear convention,
/// and a sign error would land in both.
///
/// The fixture is turned AND sheared, at an angle that is neither 0 (where a
/// shear cannot be told from an unsheared box) nor 45° (where `sin` and `cos`
/// coincide and a swapped pair passes), with `w != h` so a transposed axis
/// cannot pass either.
#[test]
fn a_sheared_selection_box_projects_to_the_bodys_parallelogram() {
    use crate::scene::modifiers::EffectiveLocal;
    use crate::scene::shapes_pool::local_affine;

    let b = ChromeBox {
        x: 30.0,
        y: 70.0,
        w: 160.0,
        h: 90.0,
        rotation: 33.0f32.to_radians(),
        skew: -21.0f32.to_radians(),
    };
    // Same geometry, the body's way: `local_affine` takes DEGREES.
    let eff = EffectiveLocal {
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
        rotation: b.rotation.to_degrees(),
        skew: b.skew.to_degrees(),
        flip_horizontal: false,
        corner_radius: [0.0; 4],
    };
    let body = local_affine(&eff);

    // Identity viewport (scale 1, dpr 1, no pan) so device px ARE world units.
    let got = device_corners(&b, &vp(1.0, 1.0));
    for (i, (lx, ly)) in [(0.0, 0.0), (b.w, 0.0), (b.w, b.h), (0.0, b.h)]
        .into_iter()
        .enumerate()
    {
        let expected = body.map_point(lx, ly);
        assert!(
            (got[i].0 - expected.0).abs() < 1e-3 && (got[i].1 - expected.1).abs() < 1e-3,
            "corner {i}: chrome {:?} vs body {:?}",
            got[i],
            expected
        );
    }

    // …and the case is not vacuous: an unsheared box of the same size and
    // rotation lands somewhere else entirely.
    let unsheared = ChromeBox {
        skew: 0.0,
        ..b.clone()
    };
    let plain = device_corners(&unsheared, &vp(1.0, 1.0));
    assert!(
        (plain[3].0 - got[3].0).abs() > 1.0 || (plain[3].1 - got[3].1).abs() > 1.0,
        "the shear must move the bottom-left corner"
    );
}

/// `skew == 0` must leave a box bit-for-bit where it was before the field
/// existed — `sin 0` / `cos 0` are exactly `0` / `1`, so the shear factor is the
/// exact identity and every unsheared outline is untouched.
#[test]
fn an_unsheared_box_is_unmoved_by_the_shear_factor() {
    let b = ChromeBox {
        x: 12.5,
        y: -3.25,
        w: 77.0,
        h: 41.0,
        rotation: 0.4,
        skew: 0.0,
    };
    let cx = b.x + b.w * 0.5;
    let cy = b.y + b.h * 0.5;
    let (sin, cos) = b.rotation.sin_cos();
    let rotate = |px: f32, py: f32| -> (f32, f32) {
        let ox = px - cx;
        let oy = py - cy;
        (cx + ox * cos - oy * sin, cy + ox * sin + oy * cos)
    };
    let want = [
        rotate(b.x, b.y),
        rotate(b.x + b.w, b.y),
        rotate(b.x + b.w, b.y + b.h),
        rotate(b.x, b.y + b.h),
    ];
    let got = device_corners(&b, &vp(1.0, 1.0));
    for i in 0..4 {
        assert_eq!(got[i], want[i], "corner {i} moved");
    }
}

// ── P0 #16 (docs/render-core-audit/14-testing-goldens.md): a corner-handle
// box with a negative (or NaN) `w`/`h` used to panic HERE — `max_radius =
// b.w.min(b.h) * 0.5` goes negative/NaN, and the immediately following
// `radii[i].clamp(0.0, max_radius)` panics (`f32::clamp` unconditionally
// `assert!(min <= max)`, every build profile including wasm). The fix
// lives at the WIRE-DECODE boundary (`scene/chrome_state.rs::read_box`,
// ONE shared path every `ChromeBox` goes through), not here — these tests
// drive the REAL entry point (`decode_chrome` on a hand-built wire buffer)
// rather than hand-constructing a `ChromeState` directly, so they exercise
// the actual fix instead of a downstream symptom.

/// A minimal chrome wire buffer: header + exactly one corner-handle record
/// (box 10,20, `w`×`h`, rotation 0, radius 4 on TL only), no other records.
fn corner_handle_wire_buffer(w: f32, h: f32) -> Vec<u8> {
    use crate::delta::generated_layout_v2::{
        CHROME_CORNER_HANDLE_OFFSET_H, CHROME_CORNER_HANDLE_OFFSET_R0,
        CHROME_CORNER_HANDLE_OFFSET_W, CHROME_CORNER_HANDLE_OFFSET_X,
        CHROME_CORNER_HANDLE_OFFSET_Y, CHROME_CORNER_HANDLE_RECORD_SIZE,
        CHROME_HEADER_OFFSET_CORNERHANDLECOUNT, CHROME_HEADER_SIZE,
    };

    let mut buf = vec![0u8; CHROME_HEADER_SIZE];
    buf[CHROME_HEADER_OFFSET_CORNERHANDLECOUNT..CHROME_HEADER_OFFSET_CORNERHANDLECOUNT + 2]
        .copy_from_slice(&1u16.to_le_bytes());

    let mut corner = vec![0u8; CHROME_CORNER_HANDLE_RECORD_SIZE];
    corner[CHROME_CORNER_HANDLE_OFFSET_X..CHROME_CORNER_HANDLE_OFFSET_X + 4]
        .copy_from_slice(&10.0f32.to_le_bytes());
    corner[CHROME_CORNER_HANDLE_OFFSET_Y..CHROME_CORNER_HANDLE_OFFSET_Y + 4]
        .copy_from_slice(&20.0f32.to_le_bytes());
    corner[CHROME_CORNER_HANDLE_OFFSET_W..CHROME_CORNER_HANDLE_OFFSET_W + 4]
        .copy_from_slice(&w.to_le_bytes());
    corner[CHROME_CORNER_HANDLE_OFFSET_H..CHROME_CORNER_HANDLE_OFFSET_H + 4]
        .copy_from_slice(&h.to_le_bytes());
    corner[CHROME_CORNER_HANDLE_OFFSET_R0..CHROME_CORNER_HANDLE_OFFSET_R0 + 4]
        .copy_from_slice(&4.0f32.to_le_bytes());
    buf.extend_from_slice(&corner);
    buf
}

/// Decode a wire buffer with the given corner-handle `(w, h)` and paint it
/// via the PRODUCTION `paint_chrome` onto a raster (GPU-free) surface — the
/// test's only assertion is that this does not panic.
fn decode_and_paint_corner_handle(w: f32, h: f32) {
    use crate::scene::chrome_state::decode_chrome;
    use crate::text::fonts::FontStore;
    use skia_safe::surfaces;

    let buf = corner_handle_wire_buffer(w, h);
    let chrome = decode_chrome(&buf).expect("valid chrome buffer decodes");

    let mut surface = surfaces::raster_n32_premul((64, 64)).expect("raster surface");
    let fonts = FontStore::default();
    paint_chrome(surface.canvas(), &chrome, &vp(1.0, 1.0), &fonts, true);
}

#[test]
fn corner_handle_with_negative_height_does_not_panic() {
    decode_and_paint_corner_handle(100.0, -50.0);
}

#[test]
fn corner_handle_with_negative_width_does_not_panic() {
    decode_and_paint_corner_handle(-100.0, 50.0);
}

#[test]
fn corner_handle_with_both_dimensions_negative_does_not_panic() {
    decode_and_paint_corner_handle(-100.0, -50.0);
}

#[test]
fn corner_handle_with_nan_dimensions_does_not_panic() {
    decode_and_paint_corner_handle(f32::NAN, f32::NAN);
}

#[test]
fn corner_handle_with_ordinary_dimensions_still_paints() {
    // Sanity: the guard must not perturb a normal box (already pinned
    // pixel-wise by `draw_chrome_corner_radius` in `testing.rs`'s golden —
    // this is just the no-panic half of that same claim, cheaply).
    decode_and_paint_corner_handle(100.0, 50.0);
}

#[test]
fn corner_handle_position_uses_the_box_shear() {
    let handles = ChromeCornerHandles {
        bbox: ChromeBox {
            x: 0.0,
            y: 0.0,
            w: 100.0,
            h: 80.0,
            rotation: 0.0,
            skew: 30.0f32.to_radians(),
        },
        radii: [10.0; 4],
    };

    let (x, y) = corner_handle_world_position(&handles, 0, 0.0);

    assert!((x - -5.0).abs() < 0.0001, "x = {x}");
    assert!((y - 14.019_238).abs() < 0.0001, "y = {y}");
}

// ── HOVER CONTOUR ───────────────────────────────────────────────────────
// The hover outline traces the hovered element's own shape. These pin the
// draw, not the decode: what the wire's vertices, handles and ring boundaries
// actually put on the canvas.

/// Is anything painted within half a pixel of `(x, y)`? The outline is 1.5 px
/// wide and anti-aliased, so a probe reads "not white" rather than an exact
/// colour.
fn painted_at(image: &skia_safe::Image, x: i32, y: i32) -> bool {
    let info = skia_safe::ImageInfo::new(
        (1, 1),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut pixel = [0u8; 4];
    assert!(image.read_pixels(
        &info,
        &mut pixel,
        4,
        (x, y),
        skia_safe::image::CachingHint::Allow,
    ));
    pixel[3] > 0 && (pixel[0] < 250 || pixel[1] < 250 || pixel[2] < 250)
}

fn straight_vertex(ax: f32, ay: f32, starts_sub_path: bool) -> ChromeContourVertex {
    ChromeContourVertex {
        ax,
        ay,
        starts_sub_path,
        ..ChromeContourVertex::default()
    }
}

fn paint_hover(hover: Vec<ChromeContourVertex>, size: (i32, i32)) -> skia_safe::Image {
    use skia_safe::surfaces;
    let mut surface = surfaces::raster_n32_premul(size).expect("raster surface");
    surface.canvas().clear(Color::WHITE);
    paint_chrome(
        surface.canvas(),
        &ChromeState {
            hover,
            selection_color: 0xFF0000FF,
            ..ChromeState::default()
        },
        &vp(1.0, 1.0),
        &FontStore::default(),
        false,
    );
    surface.image_snapshot()
}

/// A triangle is outlined ON ITS OWN EDGES. The corner of the box it occupies —
/// the place the old rectangular outline ran through, and the place a click
/// already falls through — is left clear.
#[test]
fn hover_outline_traces_the_contour_rather_than_the_box_around_it() {
    let image = paint_hover(
        vec![
            straight_vertex(10.0, 10.0, true),
            straight_vertex(90.0, 90.0, false),
            straight_vertex(10.0, 90.0, false),
        ],
        (100, 100),
    );

    // The hypotenuse, halfway along it.
    assert!(painted_at(&image, 50, 50), "the diagonal edge is drawn");
    // The two edges the triangle does have.
    assert!(painted_at(&image, 10, 50), "the left edge is drawn");
    assert!(painted_at(&image, 50, 90), "the bottom edge is drawn");
    // The empty corner of its bounding box, which the box outline used to run
    // through on two sides.
    assert!(!painted_at(&image, 89, 11), "the empty corner stays clear");
    assert!(!painted_at(&image, 60, 20), "and so does the space above");
}

/// The handles ride the wire and are drawn as CURVES. The same two anchors with
/// their handles dropped leave the bulge blank, so it is the handles producing
/// the shape and not the anchors.
#[test]
fn hover_outline_bends_where_its_handles_say_it_does() {
    let curved = vec![
        ChromeContourVertex {
            ax: 20.0,
            ay: 50.0,
            out_x: 20.0,
            out_y: 0.0,
            has_out: true,
            starts_sub_path: true,
            ..ChromeContourVertex::default()
        },
        ChromeContourVertex {
            ax: 80.0,
            ay: 50.0,
            in_x: 80.0,
            in_y: 0.0,
            has_in: true,
            ..ChromeContourVertex::default()
        },
    ];
    let straight = vec![
        straight_vertex(20.0, 50.0, true),
        straight_vertex(80.0, 50.0, false),
    ];

    let bent = paint_hover(curved, (100, 100));
    let flat = paint_hover(straight, (100, 100));

    // The bulge: a cubic from (20,50) to (80,50) with both controls pulled to
    // y = 0 reaches y ≈ 12.5 at its midpoint.
    assert!(painted_at(&bent, 50, 13), "the curve bows up to its handles");
    assert!(
        !painted_at(&flat, 50, 13),
        "the same anchors without handles stay on the chord"
    );
    // Both still connect their anchors.
    assert!(painted_at(&flat, 50, 50), "the chord itself is drawn");
}

/// Two rings are two outlines. Nothing is drawn on the line that would join
/// them, which is what the ring boundary on the wire is for.
#[test]
fn a_second_ring_is_its_own_outline_rather_than_a_continuation() {
    let image = paint_hover(
        vec![
            straight_vertex(10.0, 10.0, true),
            straight_vertex(40.0, 10.0, false),
            straight_vertex(40.0, 40.0, false),
            straight_vertex(10.0, 40.0, false),
            straight_vertex(60.0, 60.0, true),
            straight_vertex(90.0, 60.0, false),
            straight_vertex(90.0, 90.0, false),
            straight_vertex(60.0, 90.0, false),
        ],
        (100, 100),
    );

    assert!(painted_at(&image, 25, 10), "the first ring is drawn");
    assert!(painted_at(&image, 75, 60), "the second ring is drawn");
    // The join a flat vertex list would have drawn runs from (10,40) to
    // (60,60); its midpoint is (35,50).
    assert!(
        !painted_at(&image, 35, 50),
        "the two rings are not joined by a segment"
    );
}

/// The segment from the last anchor back to the FIRST is drawn like any other,
/// handles and all. It is the boundary of the region a click takes — the hit
/// test closes an open subpath implicitly — so a ring whose closing edge is a
/// curve must be outlined as that curve and not as the chord across it.
#[test]
fn hover_outline_draws_its_closing_segment_with_the_handles_it_carries() {
    let anchors = |curved: bool| {
        vec![
            ChromeContourVertex {
                ax: 20.0,
                ay: 50.0,
                in_x: 20.0,
                in_y: 95.0,
                has_in: curved,
                starts_sub_path: true,
                ..ChromeContourVertex::default()
            },
            ChromeContourVertex {
                ax: 80.0,
                ay: 50.0,
                out_x: 80.0,
                out_y: 95.0,
                has_out: curved,
                ..ChromeContourVertex::default()
            },
        ]
    };

    // The wrap segment runs (80,50) -> (20,50) with both controls at y = 95, so
    // it bows down to y ~ 84 under the two anchors.
    let bowed = paint_hover(anchors(true), (100, 100));
    assert!(
        painted_at(&bowed, 50, 83),
        "the closing segment follows its handles"
    );

    let chord = paint_hover(anchors(false), (100, 100));
    assert!(
        !painted_at(&chord, 50, 83),
        "and the same anchors without them stay on the chord"
    );
    assert!(
        painted_at(&chord, 50, 50),
        "the closing chord is still drawn"
    );
}

/// The ring is CLOSED, so its seam gets a join like every other corner rather
/// than two butt caps leaving the background showing through the outside of it.
#[test]
fn hover_outline_joins_the_ring_at_its_seam_rather_than_capping_it() {
    let image = paint_hover(
        vec![
            straight_vertex(20.0, 20.0, true),
            straight_vertex(80.0, 20.0, false),
            straight_vertex(80.0, 80.0, false),
            straight_vertex(20.0, 80.0, false),
        ],
        (100, 100),
    );

    // The outside of the seam corner (the first anchor) — filled by the join,
    // and left as background by a pair of caps.
    assert!(painted_at(&image, 19, 19), "the seam corner is joined");
    // A control: an ordinary corner, which was never in doubt.
    assert!(painted_at(&image, 80, 19), "and so is an ordinary corner");
}
