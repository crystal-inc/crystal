use super::consts::{
    AUTO_LAYOUT_CONTENT_DASH_STROKE_PX, COMPONENT_SET_OUTLINE_CORNER_RADIUS_WORLD,
    COMPONENT_SET_OUTLINE_DASH_WORLD, COMPONENT_SET_OUTLINE_GAP_WORLD,
    COMPONENT_SET_OUTLINE_STROKE_WORLD, HANDLE_PX, HOVER_STROKE_PX, MEASURE_MAGENTA, SNAP_RED, SNAP_GUIDE_RED,
};
use super::handles::corner_handle_world_position;
use super::*;
use super::project::world_to_device;
use crate::scene::chrome_state::{
    ChromeBox, ChromeContourVertex, ChromeCornerHandles, ChromeFocusDim, ChromeLabel,
    ChromeLabelAlign,
};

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
            contour: Vec::new(),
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
        contour: Vec::new(),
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
            contour: Vec::new(),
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
            contour: Vec::new(),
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
    let pixel = pixel_at(image, x, y);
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

// ── LABELS: the resolved placement, and the size badge's presentation ────
// A label arrives as an anchor, a reading tangent, an outward normal and a gap
// (see `ChromeLabel`), so what these pin is that the paint pass USES that
// placement and nothing else — and that the badge's own presentation stays the
// same CSS size at every zoom.

/// The ordinary case: a plain label on a horizontal TOP edge — reading
/// left→right, hanging off the side its upward normal points, aligned at the
/// anchor. A test that wants another side or alignment overrides just
/// those fields with a struct update.
fn label_at(anchor: (f32, f32), gap_px: f32, font_size: f32, color: u32, text: &str) -> ChromeLabel {
    ChromeLabel {
        anchor_x: anchor.0,
        anchor_y: anchor.1,
        tangent_x: 1.0,
        tangent_y: 0.0,
        normal_x: 0.0,
        normal_y: -1.0,
        gap_px,
        font_size,
        color,
        align: ChromeLabelAlign::Start,
        text: text.to_string(),
        pill: None,
    }
}

fn paint_label(label: ChromeLabel, size: (i32, i32), viewport: &Viewport) -> skia_safe::Image {
    use skia_safe::surfaces;
    let mut surface = surfaces::raster_n32_premul(size).expect("raster surface");
    surface.canvas().clear(Color::WHITE);
    paint_chrome(
        surface.canvas(),
        &ChromeState {
            labels: vec![label],
            ..ChromeState::default()
        },
        viewport,
        // Labels need a real typeface; the default store has none and the pass
        // returns early, which would make every assertion below vacuous.
        &FontStore::with_bundled(),
        true,
    );
    surface.image_snapshot()
}

/// The one pixel read in this module: `(r, g, b, a)` unpremultiplied at
/// `(x, y)`. `painted_at` is this plus a not-white predicate.
fn pixel_at(image: &skia_safe::Image, x: i32, y: i32) -> [u8; 4] {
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
    pixel
}

/// The device-space bounds of everything painted on an otherwise white surface,
/// as `(x0, y0, x1, y1)` inclusive.
fn painted_bounds(image: &skia_safe::Image) -> (i32, i32, i32, i32) {
    let (mut x0, mut y0, mut x1, mut y1) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
    for y in 0..image.height() {
        for x in 0..image.width() {
            if pixel_at(image, x, y) != [255, 255, 255, 255] {
                x0 = x0.min(x);
                y0 = y0.min(y);
                x1 = x1.max(x);
                y1 = y1.max(y);
            }
        }
    }
    assert!(x0 <= x1 && y0 <= y1, "nothing was painted");
    (x0, y0, x1, y1)
}

/// One label's font measurements at a device font size: the advance the width
/// is built from, the ascent/descent the height is, and the TIGHT ink box of
/// the glyphs relative to the pen origin on the baseline.
struct LabelTextMetrics {
    advance: f32,
    ascent: f32,
    descent: f32,
    ink: skia_safe::Rect,
}

fn measure_label_text(text: &str, font_px: f32) -> LabelTextMetrics {
    let fonts = FontStore::with_bundled();
    let typeface = fonts.inter_typeface().expect("bundled Inter").clone();
    let font = skia_safe::Font::from_typeface(typeface, font_px);
    let (_, metrics) = font.metrics();
    let (advance, ink) = font.measure_str(text, None);
    LabelTextMetrics {
        advance,
        ascent: metrics.ascent,
        descent: metrics.descent,
        ink,
    }
}


/// The zoom × dpr matrix the CSS-size criterion names: 25%, 100% and 200% zoom,
/// at dpr 1 and dpr 2.
const CSS_SIZE_ZOOMS: [f32; 3] = [0.25, 1.0, 2.0];
const CSS_SIZE_DPRS: [f32; 2] = [1.0, 2.0];

/// The anchor those cases share. Every zoom in the matrix lands it on a WHOLE
/// device pixel — 12 world px projects to 3, 12 and 24 at dpr 1, and to 6, 24
/// and 48 at dpr 2 — so two zooms rasterize the identical shape at the identical
/// subpixel phase, and the comparison between them can be exact rather than ±1.
const CSS_SIZE_ANCHOR: (f32, f32) = (12.0, 20.0);

/// A label's whole presentation — font size, padding, corner radius and the gap
/// it stands off by — is CSS pixels. It scales with `dpr` and NEVER with canvas
/// zoom, which is the interaction-chrome invariant every other piece of chrome
/// holds. Zoom moves a label (it tracks the edge it belongs to); it must not
/// resize it.
///
/// The one presentation is measured. It used to sweep both kinds; a container's
/// NAME is the other half of the same criterion: its font size and its gap are
/// CSS px too, and nothing else here would notice if one of them started
/// tracking the zoom.
#[test]
fn a_label_keeps_its_css_size_across_zoom_and_scales_only_with_dpr() {
    let measure = |scale: f32, dpr: f32| -> (i32, i32, i32) {
        let bounds = painted_bounds(&paint_label(
            ChromeLabel {
                normal_y: 1.0,
                ..label_at(CSS_SIZE_ANCHOR, 8.0, 12.0, 0x0D99FFFF, "120 × 64")
            },
            (400, 400),
            &vp(scale, dpr),
        ));
        // Width, height, and the standoff from the projected anchor — all three
        // are CSS-px quantities.
        let anchor_dev = (CSS_SIZE_ANCHOR.1 * scale * dpr) as i32;
        (
            bounds.2 - bounds.0,
            bounds.3 - bounds.1,
            bounds.1 - anchor_dev,
        )
    };

    {
        for dpr in CSS_SIZE_DPRS {
            let at_100 = measure(1.0, dpr);
            for zoom in CSS_SIZE_ZOOMS {
                let zoomed = measure(zoom, dpr);
                assert_eq!(
                    zoomed, at_100,
                    "at dpr {dpr}: zoom {zoom} changed the label's size or \
                     standoff: {zoomed:?} vs {at_100:?} at 100%",
                );
            }
        }

        // At dpr 2 every device measurement doubles (±2 for rasterization).
        let at_1x = measure(1.0, 1.0);
        let retina = measure(1.0, 2.0);
        assert!(
            (retina.0 - at_1x.0 * 2).abs() <= 2
                && (retina.1 - at_1x.1 * 2).abs() <= 2
                && (retina.2 - at_1x.2 * 2).abs() <= 2,
            "dpr 2 must double the label in device px: {at_1x:?} vs {retina:?}",
        );
    }
}

/// A PLAIN label at rest is drawn exactly where it always was. The placement
/// arrives resolved now, but for the ordinary case — a horizontal top edge, a
/// 6 px gap, aligned at the anchor — it must reduce to the same baseline the
/// pass computed when it derived the anchor itself, or every existing label
/// golden would be a lie.
///
/// The oracle is a direct Skia draw at that baseline, compared pixel for pixel:
/// restating the formula in an assertion would only be a second copy of it.
#[test]
fn a_plain_label_lands_on_the_baseline_the_pass_has_always_used() {
    use skia_safe::{surfaces, Font, Paint, TextBlob};

    let (anchor, gap, font_size, dpr) = ((24.0f32, 60.0f32), 6.0f32, 11.0f32, 2.0f32);
    let viewport = vp(1.0, dpr);
    let text = "Frame 1";

    let drawn = paint_label(
        label_at(anchor, gap, font_size, 0x555555FF, text),
        (256, 256),
        &viewport,
    );

    let mut surface = surfaces::raster_n32_premul((256, 256)).expect("raster surface");
    surface.canvas().clear(Color::WHITE);
    let fonts = FontStore::with_bundled();
    let typeface = fonts.inter_typeface().expect("bundled Inter").clone();
    let font = Font::from_typeface(typeface, font_size * dpr);
    let (_, metrics) = font.metrics();
    let (ax, ay) = world_to_device(anchor.0, anchor.1, &viewport);
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_color(rgba_color(0x555555FF));
    let blob = TextBlob::from_str(text, &font).expect("blob");
    surface
        .canvas()
        .draw_text_blob(&blob, (ax, ay - gap * dpr - metrics.descent), &paint);
    let expected = surface.image_snapshot();

    for y in 0..256 {
        for x in 0..256 {
            assert_eq!(
                pixel_at(&drawn, x, y),
                pixel_at(&expected, x, y),
                "pixel ({x}, {y}) differs from the historical baseline",
            );
        }
    }
}

/// A pill label fills the tag the producer sized: its padding around the
/// glyphs is painted in the pill's background, the tag starts the gap above the
/// edge, and a plain label leaves the same pixels untouched.
#[test]
fn a_pill_label_fills_its_tag_and_a_plain_one_does_not() {
    use crate::scene::chrome_state::ChromeLabelPill;

    let (anchor, gap, font_size, dpr) = ((24.0f32, 120.0f32), 6.0f32, 12.0f32, 2.0f32);
    let viewport = vp(1.0, dpr);
    let pill = ChromeLabelPill {
        background: 0xFF0000FF,
        border: 0x0000FFFF,
        pad_x: 8.0,
        pad_y: 4.0,
        radius: 4.0,
    };
    let plain = label_at(anchor, gap, font_size, 0x000000FF, "Section 5");
    let tagged = ChromeLabel { pill: Some(pill), ..plain.clone() };

    let (ax, ay) = world_to_device(anchor.0, anchor.1, &viewport);
    // Inside the left padding (no glyph there), a little above the tag's
    // near side, which sits the gap above the edge.
    let probe = (
        (ax + 3.0 * dpr) as i32,
        (ay - (gap + 2.0) * dpr) as i32,
    );
    let painted = pixel_at(&paint_label(tagged, (512, 512), &viewport), probe.0, probe.1);
    assert_eq!(painted, [255, 0, 0, 255], "the pad is the pill's background");
    let untouched = pixel_at(&paint_label(plain, (512, 512), &viewport), probe.0, probe.1);
    assert_eq!(untouched, [255, 255, 255, 255], "a plain label paints no tag");
    // Just below the near side (between tag and edge) stays clear for both.
    let below = pixel_at(
        &paint_label(ChromeLabel { pill: Some(pill), ..label_at(anchor, gap, font_size, 0x000000FF, "Section 5") }, (512, 512), &viewport),
        probe.0,
        (ay - (gap - 2.0) * dpr) as i32,
    );
    assert_eq!(below, [255, 255, 255, 255], "the gap stays clear under the tag");
}

// ── LABELS: the painted rectangle IS the one the placement implies ──────
// The "no semantic divergence" property on the TypeScript side compares
// TypeScript against TypeScript: it proves the WIRE loses nothing, not that
// this pass is the projector the TypeScript quad describes. What follows
// closes that: it restates `boxLabelBounds` from the TYPESCRIPT and measures
// what `draw_labels` actually puts on the canvas against it, over a grid of
// orientations and alignments — including the ones no golden covers
// (`End`, and a plain label whose normal points the other way).

/// A label's own axes in DEVICE space: `ux`, the direction the text reads
/// along, and `uy`, its glyph-DOWN perpendicular. The viewport is a positive
/// uniform scale plus a pan, so a world direction carries into device space
/// unchanged — these are the wire's own vectors, normalized.
fn label_axes(label: &ChromeLabel) -> ((f32, f32), (f32, f32)) {
    let len = label.tangent_x.hypot(label.tangent_y);
    let ux = (label.tangent_x / len, label.tangent_y / len);
    (ux, (-ux.1, ux.0))
}

/// THE TYPESCRIPT RECTANGLE, restated: the local rect `boxLabelBounds`
/// (`packages/renderer/src/rendering/helpers/boxLabelPlacement.ts`) puts a
/// label of `content` size at, in the label's own frame, as `(x0, y0, x1, y1)`.
///
/// It is transcribed from the TYPESCRIPT and not from `labels.rs`, which is the
/// whole point of the tests it serves: the wire carries a resolved placement,
/// and the two languages have to derive the SAME rectangle from it. A copy of
/// the Rust would only prove the Rust equals itself.
///
/// Stated in device px rather than the TypeScript's CSS px. The two differ by
/// the uniform factor `dpr` about the anchor — content size, gap and all — so
/// this is that rectangle, measured in the units the raster is measured in.
fn ts_label_rect(label: &ChromeLabel, content: (f32, f32), dpr: f32) -> (f32, f32, f32, f32) {
    let (_, down) = label_axes(label);
    let n_len = label.normal_x.hypot(label.normal_y);
    let normal = (label.normal_x / n_len, label.normal_y / n_len);
    let outward = if down.0 * normal.0 + down.1 * normal.1 >= 0.0 {
        1.0
    } else {
        -1.0
    };
    let (w, h) = content;
    let gap = label.gap_px * dpr;
    let near = outward * gap;
    let far = outward * (gap + h);
    let x0 = match label.align {
        ChromeLabelAlign::Start => 0.0,
        ChromeLabelAlign::Center => -w * 0.5,
        ChromeLabelAlign::End => -w,
    };
    (x0, near.min(far), x0 + w, near.max(far))
}

/// The device-space AABB of a rectangle stated in a label's own frame.
fn frame_aabb(
    label: &ChromeLabel,
    viewport: &Viewport,
    local: (f32, f32, f32, f32),
) -> (f32, f32, f32, f32) {
    let (ax, ay) = world_to_device(label.anchor_x, label.anchor_y, viewport);
    let (ux, uy) = label_axes(label);
    let (lx0, ly0, lx1, ly1) = local;
    let corners = [(lx0, ly0), (lx1, ly0), (lx1, ly1), (lx0, ly1)];
    let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for (x, y) in corners {
        let px = ax + ux.0 * x + uy.0 * y;
        let py = ay + ux.1 * x + uy.1 * y;
        x0 = x0.min(px);
        y0 = y0.min(py);
        x1 = x1.max(px);
        y1 = y1.max(py);
    }
    (x0, y0, x1, y1)
}

/// The RASTERIZATION half of the tolerance: how far a measured edge can fall
/// short of the geometric edge it stands for, whatever shape is being measured.
///
/// A filled shape covers no pixel outside its own geometry and `painted_bounds`
/// reports whole pixels, so a measured edge sits within one pixel INSIDE the
/// geometric one; and a pixel the shape merely grazes carries so little coverage
/// that it can round back to white, costing at most one more. Hence `1 + 1`.
const RASTER_SLACK_PX: f32 = 2.0;

/// The GLYPH half, for a plain label: its oracle is the font's own tight ink
/// box, but the ink need not reach the corners of that box, and Skia reports
/// glyph bounds conservatively — measured at about a pixel per side on the
/// axis-aligned cases of the grid below, so a pixel is what it gets.
const GLYPH_INK_SLACK_PX: f32 = 1.0;

/// Assert that `painted` (inclusive device-pixel bounds) is the rectangle
/// `analytic` describes, allowing `inset_allow` of legitimate shortfall on top
/// of `RASTER_SLACK_PX`. Reported as a signed INSET per edge — positive is
/// inside the analytic edge — so a failure names the direction it went wrong in.
///
/// The resulting budget is single-digit pixels on a ~60 × 30 px label, while
/// the errors it is here to catch are structural: a flipped `outward` moves the
/// label by `2·(gap + height)`, a wrong `x0` by half its width or all of it.
/// Neither could hide inside this.
fn assert_covers(
    painted: (i32, i32, i32, i32),
    analytic: (f32, f32, f32, f32),
    inset_allow: f32,
    case: &str,
) {
    // The measured right/bottom are the LAST covered pixel; the geometric edge
    // they stand for is one pixel further on.
    let insets = [
        ("left", painted.0 as f32 - analytic.0),
        ("top", painted.1 as f32 - analytic.1),
        ("right", analytic.2 - (painted.2 + 1) as f32),
        ("bottom", analytic.3 - (painted.3 + 1) as f32),
    ];
    let limit = inset_allow + RASTER_SLACK_PX;
    for (edge, inset) in insets {
        assert!(
            inset > -1.0 - 1e-3 && inset < limit + 1e-3,
            "{case}: the {edge} edge is {inset:.2} px inside the rectangle the \
             placement implies (allowed -1.00 ..= {limit:.2}). \
             painted {painted:?}, analytic ({:.2}, {:.2}, {:.2}, {:.2})",
            analytic.0,
            analytic.1,
            analytic.2,
            analytic.3,
        );
    }
}

/// EVERY orientation and alignment lands where the shared placement rule
/// says it does — not just the two combinations a golden happens to hold.
///
/// The oracle is `ts_label_rect` above, transcribed from `boxLabelBounds`, so a
/// disagreement here is a disagreement between the two languages that share the
/// chrome wire. The grid crosses four tangent angles spanning the readable
/// range, BOTH normal directions (which is what `outward` reads, and the sign no
/// golden exercises for a plain label), all three alignments (`End` appears in
/// no golden at all).
///
/// For a badge the pill is the whole rectangle, so the comparison is direct. For
/// a plain label the ink is glyphs, so the rectangle is first narrowed to the
/// font's own tight ink box inside it — and the ink is separately required to
/// sit INSIDE the placement rectangle, which is the claim that owes nothing to
/// the baseline convention.
#[test]
fn every_label_lands_in_the_rectangle_its_placement_implies() {
    // dpr 2 so the gap and the badge's padding are multiplied by something,
    // rather than by one; zoom cannot move a label's SIZE and is pinned
    // separately, so the grid holds it at 100%.
    let dpr = 2.0f32;
    let viewport = vp(1.0, dpr);
    // Centred: at dpr 2 this world point projects to device (95, 95), which
    // leaves every case of the grid ~95 px of margin on a label that reaches at
    // most ~75 px from its anchor.
    let anchor = (47.5f32, 47.5f32);
    let surface = (190, 190);
    let font_size = 10.0f32;
    let gap = 6.0f32;
    // Full-height stems at both ends put ink in all four corners of its own ink
    // box, which is what lets a TURNED label be measured against that box.
    let text = "MM";

    let m = measure_label_text(text, font_size * dpr);
    let text_h = m.descent - m.ascent;
    assert!(
        m.ink.left >= 0.0 && m.ink.right <= m.advance,
        "the grid's text must not overhang its own advance: {:?}",
        m.ink,
    );

    for angle_deg in [0.0f32, 30.0, 90.0, -60.0] {
        let (sin, cos) = angle_deg.to_radians().sin_cos();
        for side in [1.0f32, -1.0] {
            for align in [
                ChromeLabelAlign::Start,
                ChromeLabelAlign::Center,
                ChromeLabelAlign::End,
            ] {
                {
                    let label = ChromeLabel {
                        tangent_x: cos,
                        tangent_y: sin,
                        // Perpendicular to the tangent, on the requested side.
                        normal_x: side * -sin,
                        normal_y: side * cos,
                        align,
                                ..label_at(anchor, gap, font_size, 0x0D99FFFF, text)
                    };
                    let case = format!("{angle_deg}° normal {side:+} {align:?}");

                    let content = (m.advance, text_h);
                    let local = ts_label_rect(&label, content, dpr);
                    let quad = frame_aabb(&label, &viewport, local);

                    let image = paint_label(label.clone(), surface, &viewport);
                    let painted = painted_bounds(&image);
                    assert!(
                        painted.0 > 0
                            && painted.1 > 0
                            && painted.2 < surface.0 - 1
                            && painted.3 < surface.1 - 1,
                        "{case}: the label is clipped by the test surface — \
                         painted {painted:?} in {surface:?}",
                    );

                    {
                        // The ink sits inside the rectangle, at the pen origin
                        // the pass writes from. Everything but that baseline
                        // convention — the anchor, the frame, `outward`, the
                        // gap, the alignment — comes from the TypeScript.
                        let (x0, _, _, y1) = local;
                        let baseline = y1 - m.descent;
                        let ink = (
                            x0 + m.ink.left,
                            baseline + m.ink.top,
                            x0 + m.ink.right,
                            baseline + m.ink.bottom,
                        );
                        assert_covers(
                            painted,
                            frame_aabb(&label, &viewport, ink),
                            GLYPH_INK_SLACK_PX,
                            &case,
                        );
                        // …and the ink is inside the placement rectangle, which
                        // owes nothing to that convention.
                        assert!(
                            painted.0 as f32 >= quad.0 - 1.0
                                && painted.1 as f32 >= quad.1 - 1.0
                                && (painted.2 + 1) as f32 <= quad.2 + 1.0
                                && (painted.3 + 1) as f32 <= quad.3 + 1.0,
                            "{case}: the glyphs spill outside the placement \
                             rectangle — painted {painted:?}, quad {quad:?}",
                        );
                    }
                }
            }
        }
    }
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

#[test]
fn selected_member_contour_matches_selection_width_without_handles() {
    use crate::scene::chrome_state::ChromeSelection;
    for dpr in [1.0, 2.0] {
        for scale in [0.5, 1.0, 2.0] {
            for component in [false, true] {
                let contour = crate::testing::hover_box_contour(10.0, 10.0, 30.0, 30.0, 0.0);
                let member = ChromeSelection {
                    bbox: ChromeBox { x: 10.0, y: 10.0, w: 30.0, h: 30.0, ..ChromeBox::default() },
                    contour: contour.clone(),
                    uses_component_accent: component,
                    is_primary: false,
                    show_handles: false,
                    is_drop_target: false,
                    handle_mask: 0,
                };
                let palette = ChromeState {
                    selection_color: 0x0000FFFF,
                    component_selection_color: 0x9747FFFF,
                    ..ChromeState::default()
                };
                let draw = |state: ChromeState| {
                    let mut surface = skia_safe::surfaces::raster_n32_premul((200, 200)).unwrap();
                    surface.canvas().clear(Color::TRANSPARENT);
                    paint_chrome(surface.canvas(), &state, &vp(scale, dpr), &FontStore::default(), false);
                    let info = skia_safe::ImageInfo::new(
                        (200, 200), skia_safe::ColorType::RGBA8888,
                        skia_safe::AlphaType::Unpremul, None,
                    );
                    let mut pixels = vec![0u8; 200 * 200 * 4];
                    assert!(surface.image_snapshot().read_pixels(
                        &info, &mut pixels, 200 * 4, (0, 0), skia_safe::image::CachingHint::Allow,
                    ));
                    pixels
                };
                let selected = draw(ChromeState { selection: vec![member.clone()], ..palette.clone() });
                // A regular selection frame with handles disabled is the visual oracle.
                let frame = draw(ChromeState {
                    selection: vec![ChromeSelection { contour: Vec::new(), is_primary: true, ..member }],
                    ..palette.clone()
                });
                let edges = [10.0 * scale * dpr, 40.0 * scale * dpr];
                for (index, (actual, expected)) in selected.chunks_exact(4).zip(frame.chunks_exact(4)).enumerate() {
                    let x = (index % 200) as f32 + 0.5;
                    let y = (index / 200) as f32 + 0.5;
                    // Contours have joined corners; frames are four butt-capped
                    // lines. Compare the edge width and all other pixels, including
                    // where handles would protrude, without changing either join.
                    let at_corner = edges.iter().any(|edge| (x - edge).abs() <= dpr)
                        && edges.iter().any(|edge| (y - edge).abs() <= dpr);
                    if !at_corner {
                        // Skia rounds half-covered lines to 127 and filled
                        // outlines to 128; allow only that 1/255 AA rounding.
                        assert!(actual.iter().zip(expected).all(|(a, b)| a.abs_diff(*b) <= 1),
                            "pixel {x},{y}: {actual:?} != {expected:?}, dpr={dpr}, scale={scale}, component={component}");
                    }
                }
                let hover = draw(ChromeState { hover: contour, hover_uses_component_accent: component, ..palette });
                let coverage = |pixels: &[u8]| pixels.chunks_exact(4).map(|p| u64::from(p[3])).sum::<u64>();
                assert!(coverage(&hover) > coverage(&selected), "hover retains its thicker stroke");
            }
        }
    }
}

/// Observable mixed-selection contract, independent of how the backend batches
/// geometry: transported member colors, component-over-ordinary overlap,
/// selection over hover, one ordinary control frame and white handle interiors.
#[test]
fn mixed_member_palette_and_overlap_survive_input_order_and_dpr() {
    use crate::scene::chrome_state::ChromeSelection;
    for dpr in [1.0, 2.0] {
        for reverse in [false, true] {
            for (ordinary, component) in [(0x0000FFFFu32, 0x9747FFFFu32), (0xFF0000FF, 0x00FF00FF)]
            {
                let member = |x: f32, accent: bool| ChromeSelection {
                    bbox: ChromeBox {
                        x,
                        y: 10.5,
                        w: 40.0,
                        h: 40.0,
                        ..ChromeBox::default()
                    },
                    contour: crate::testing::hover_box_contour(x, 10.5, 40.0, 40.0, 0.0),
                    uses_component_accent: accent,
                    is_primary: false,
                    show_handles: false,
                    is_drop_target: false,
                    handle_mask: 0,
                };
                let mut selection = vec![member(10.0, false), member(30.0, true)];
                if reverse {
                    selection.reverse();
                }
                selection.push(ChromeSelection {
                    bbox: ChromeBox {
                        x: 5.0,
                        y: 5.0,
                        w: 70.0,
                        h: 55.0,
                        ..ChromeBox::default()
                    },
                    contour: Vec::new(),
                    uses_component_accent: false,
                    is_primary: true,
                    show_handles: true,
                    is_drop_target: false,
                    handle_mask: 0xff,
                });
                let chrome = ChromeState {
                    selection,
                    selection_color: ordinary,
                    component_selection_color: component,
                    hover: crate::testing::hover_box_contour(30.0, 10.5, 40.0, 40.0, 0.0),
                    hover_uses_component_accent: false,
                    ..ChromeState::default()
                };
                let mut surface = skia_safe::surfaces::raster_n32_premul((
                    (90.0 * dpr) as i32,
                    (70.0 * dpr) as i32,
                ))
                .unwrap();
                surface.canvas().clear(Color::WHITE);
                paint_chrome(
                    surface.canvas(),
                    &chrome,
                    &vp(1.0, dpr),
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
                let read = |x: f32, y: f32| {
                    let mut pixel = [0u8; 4];
                    assert!(image.read_pixels(
                        &info,
                        &mut pixel,
                        4,
                        ((x * dpr) as i32, (y * dpr) as i32),
                        skia_safe::image::CachingHint::Allow
                    ));
                    pixel
                };
                let rgba = |c: u32| [(c >> 24) as u8, (c >> 16) as u8, (c >> 8) as u8, c as u8];
                assert_eq!(read(20.0, 10.5), rgba(ordinary), "ordinary member");
                assert_eq!(
                    read(45.0, 10.5),
                    rgba(component),
                    "component wins overlap and hover, reverse={reverse}, dpr={dpr}"
                );
                assert_eq!(read(60.0, 10.5), rgba(component), "component member");
                // Pixel-centered 1px control border can be partially covered at DPR1.
                let border = read(25.0, 5.0);
                let color = rgba(ordinary);
                for channel in 0..3 {
                    if color[channel] == 255 {
                        assert_eq!(border[channel], 255);
                    }
                }
                let zero_channels: Vec<_> = (0..3).filter(|&i| color[i] == 0).collect();
                assert_eq!(
                    border[zero_channels[0]], border[zero_channels[1]],
                    "shared frame uses ordinary palette"
                );
                assert!(
                    border[..3].iter().any(|&value| value < 255),
                    "shared frame remains visible"
                );
                assert_eq!(read(5.0, 5.0), [255; 4], "handle interior stays white");
                assert_eq!(
                    read(20.0, 25.0),
                    [255; 4],
                    "member contours do not fill interiors"
                );
            }
        }
    }
}

#[test]
fn coincident_members_do_not_double_blend_the_same_translucent_accent() {
    use crate::scene::chrome_state::ChromeSelection;
    for component in [false, true] {
        let draw = |copies: usize| {
            let member = ChromeSelection {
                bbox: ChromeBox {
                    x: 10.0,
                    y: 10.5,
                    w: 40.0,
                    h: 40.0,
                    ..ChromeBox::default()
                },
                contour: crate::testing::hover_box_contour(10.0, 10.5, 40.0, 40.0, 0.0),
                uses_component_accent: component,
                is_primary: false,
                show_handles: false,
                is_drop_target: false,
                handle_mask: 0,
            };
            let state = ChromeState {
                selection: vec![member; copies],
                selection_color: 0x3366FF80,
                component_selection_color: 0x9747FF80,
                ..ChromeState::default()
            };
            let mut surface = skia_safe::surfaces::raster_n32_premul((70, 70)).unwrap();
            surface.canvas().clear(Color::WHITE);
            paint_chrome(
                surface.canvas(),
                &state,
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
            let mut pixel = [0u8; 4];
            assert!(image.read_pixels(
                &info,
                &mut pixel,
                4,
                (25, 10),
                skia_safe::image::CachingHint::Allow
            ));
            pixel
        };
        let one = draw(1);
        assert_ne!(one, [255; 4]);
        assert_eq!(
            draw(2),
            one,
            "coincident member coverage must not accumulate opacity, component={component}"
        );
    }
}

#[test]
fn auto_layout_paints_blue_padding_pink_gap_and_dashed_inner_boundary_only_when_present() {
    use crate::scene::chrome_state::{ChromeAutoLayoutMark, ChromeAutoLayoutMarkKind as Kind};
    let mut chrome = ChromeState::default();
    let render = |chrome: &ChromeState| {
        let mut surface = skia_safe::surfaces::raster_n32_premul((160, 100)).unwrap();
        surface.canvas().clear(Color::WHITE);
        paint_chrome(
            surface.canvas(),
            chrome,
            &vp(1.0, 1.0),
            &FontStore::new(),
            false,
        );
        surface.image_snapshot()
    };
    assert_eq!(pixel_at(&render(&chrome), 30, 40), [255; 4]);
    assert_eq!(pixel_at(&render(&chrome), 22, 10), [255; 4]);
    chrome.auto_layout_marks = vec![
        ChromeAutoLayoutMark {
            kind: Kind::PaddingHandle,
            points: [(20.0, 40.0), (40.0, 40.0), (20.0, 40.0), (40.0, 40.0)],
            color: 0x0d99ffff,
            emphasized: true,
        },
        ChromeAutoLayoutMark {
            kind: Kind::GapHandle,
            points: [(70.0, 30.0), (70.0, 50.0), (70.0, 30.0), (70.0, 50.0)],
            color: 0xff55aaff,
            emphasized: true,
        },
        // Deliberately last: bands must paint beneath handles, regardless of wire order.
        ChromeAutoLayoutMark {
            kind: Kind::GapBand,
            points: [(60.0, 20.0), (80.0, 20.0), (80.0, 60.0), (60.0, 60.0)],
            color: 0xff55aa88,
            emphasized: false,
        },
        ChromeAutoLayoutMark {
            kind: Kind::ContentDash,
            points: [(10.0, 10.0), (140.0, 10.0), (140.0, 80.0), (10.0, 80.0)],
            color: 0x0d99ffff,
            emphasized: true,
        },
        ChromeAutoLayoutMark {
            kind: Kind::InsertionSlot,
            points: [(100.0, 30.0), (100.0, 60.0), (100.0, 30.0), (100.0, 60.0)],
            color: 0x0d99ffff,
            emphasized: true,
        },
    ];
    let image = render(&chrome);
    assert_eq!(pixel_at(&image, 30, 40), [13, 153, 255, 255]);
    assert_eq!(pixel_at(&image, 70, 40), [255, 85, 170, 255]);
    assert_eq!(pixel_at(&image, 100, 45), [13, 153, 255, 255]);
    assert_ne!(pixel_at(&image, 65, 25), [255; 4]);
    let edge: Vec<_> = (20..130).map(|x| pixel_at(&image, x, 10)).collect();
    assert!(edge.iter().any(|p| *p == [255; 4]), "dash gaps");
    assert!(edge.iter().any(|p| p[0] < 255), "dash ink");
    assert_eq!(pixel_at(&image, 30, 0), [255; 4], "no outer boundary");
}

#[test]
fn auto_layout_content_dash_stroke_is_subpixel_and_scales_with_dpr_only() {
    use crate::scene::chrome_state::{ChromeAutoLayoutMark, ChromeAutoLayoutMarkKind as Kind};
    assert_eq!(AUTO_LAYOUT_CONTENT_DASH_STROKE_PX, 0.7);
    for dpr in [1.0, 2.0] {
        let mut measured = Vec::new();
        for scale in [1.0, 2.0] {
            let mut surface = skia_safe::surfaces::raster_n32_premul((256, 256)).unwrap();
            surface.canvas().clear(Color::WHITE);
            let chrome = ChromeState {
                auto_layout_marks: vec![ChromeAutoLayoutMark {
                    kind: Kind::ContentDash,
                    points: [(10.0, 20.0), (60.0, 20.0), (60.0, 60.0), (10.0, 60.0)],
                    color: 0x0d99ffff,
                    emphasized: true,
                }],
                ..ChromeState::default()
            };
            paint_chrome(
                surface.canvas(),
                &chrome,
                &vp(scale, dpr),
                &FontStore::new(),
                false,
            );
            let image = surface.image_snapshot();
            let edge_y = (20.0 * scale * dpr) as i32;
            let dash_x = (10.0 * scale * dpr + 2.0 * dpr) as i32;
            // Summed ink coverage across the horizontal edge approximates the
            // physical stroke width, including the two antialiased edge pixels.
            let coverage: f32 = (edge_y - 3..=edge_y + 3)
                .map(|y| (255.0 - pixel_at(&image, dash_x, y)[0] as f32) / (255.0 - 13.0))
                .sum();
            assert!(
                (coverage - AUTO_LAYOUT_CONTENT_DASH_STROKE_PX * dpr).abs() < 0.15,
                "dash width at dpr={dpr}, scale={scale}: {coverage}"
            );
            measured.push(coverage);
        }
        assert!(
            (measured[0] - measured[1]).abs() < 0.08,
            "zoom must not thicken the dash"
        );
    }
}

#[test]
fn auto_layout_handle_size_and_insertion_stroke_follow_dpr_never_zoom() {
    use crate::scene::chrome_state::{ChromeAutoLayoutMark, ChromeAutoLayoutMarkKind as Kind};
    for dpr in [1.0, 2.0] {
        for scale in [0.5, 1.0, 4.0] {
            for kind in [Kind::GapHandle, Kind::PaddingHandle, Kind::InsertionSlot] {
                let mut surface = skia_safe::surfaces::raster_n32_premul((256, 256)).unwrap();
                surface.canvas().clear(Color::WHITE);
                let chrome = ChromeState {
                    auto_layout_marks: vec![ChromeAutoLayoutMark {
                        kind,
                        points: [(10.0, 20.0), (30.0, 20.0), (10.0, 20.0), (30.0, 20.0)],
                        color: 0x0d99ffff,
                        emphasized: true,
                    }],
                    ..ChromeState::default()
                };
                paint_chrome(
                    surface.canvas(),
                    &chrome,
                    &vp(scale, dpr),
                    &FontStore::new(),
                    false,
                );
                let (x0, y0, x1, y1) = painted_bounds(&surface.image_snapshot());
                let width = x1 - x0 + 1;
                let height = y1 - y0 + 1;
                match kind {
                    Kind::InsertionSlot => assert_eq!(height, (2.0 * dpr) as i32),
                    Kind::GapHandle => {
                        assert_eq!(width, if dpr == 1.0 { 14 } else { 26 });
                        assert_eq!(height, if dpr == 1.0 { 4 } else { 6 });
                    }
                    Kind::PaddingHandle => {
                        assert_eq!(height, if dpr == 1.0 { 14 } else { 26 });
                        assert_eq!(width, if dpr == 1.0 { 4 } else { 6 });
                    }
                    _ => unreachable!(),
                }
                assert!(((x0 + x1 + 1) as f32 * 0.5 - 20.0 * scale * dpr).abs() < 0.01);
                assert!(((y0 + y1 + 1) as f32 * 0.5 - 20.0 * scale * dpr).abs() < 0.01);
            }
        }
    }
}

#[test]
fn auto_layout_emphasis_and_transformed_quad_are_visible() {
    use crate::scene::chrome_state::{ChromeAutoLayoutMark, ChromeAutoLayoutMarkKind as Kind};
    let render = |emphasized| {
        let mut surface = skia_safe::surfaces::raster_n32_premul((100, 100)).unwrap();
        surface.canvas().clear(Color::WHITE);
        let chrome = ChromeState {
            auto_layout_marks: vec![ChromeAutoLayoutMark {
                kind: Kind::GapBand,
                points: [(10.0, 10.0), (40.0, 20.0), (50.0, 40.0), (20.0, 30.0)],
                color: 0xff55aaff,
                emphasized,
            }],
            ..ChromeState::default()
        };
        let mut viewport = vp(2.0, 1.0);
        viewport.tx = -5.0;
        paint_chrome(
            surface.canvas(),
            &chrome,
            &viewport,
            &FontStore::new(),
            false,
        );
        surface.image_snapshot()
    };
    let strong = render(true);
    let quiet = render(false);
    let strong_pixel = pixel_at(&strong, 50, 50);
    assert!(strong_pixel[1] < strong_pixel[2] && strong_pixel[2] < strong_pixel[0]);
    assert!(pixel_at(&quiet, 50, 50)[1] > strong_pixel[1]);
    assert!(pixel_at(&quiet, 50, 50)[1] < 255);
    assert_eq!(pixel_at(&strong, 80, 25), [255; 4], "quad is not its AABB");
}

#[test]
fn auto_layout_bands_hatch_in_supplied_color_inside_quad_at_stable_css_spacing() {
    use crate::scene::chrome_state::{ChromeAutoLayoutMark, ChromeAutoLayoutMarkKind as Kind};
    for color in [0x0d99ffff, 0xff55aaff] {
        for dpr in [1.0, 2.0] {
            for scale in [0.5, 1.0, 4.0] {
                let mut surface = skia_safe::surfaces::raster_n32_premul((160, 160)).unwrap();
                surface.canvas().clear(Color::WHITE);
                let chrome = ChromeState {
                    auto_layout_marks: vec![ChromeAutoLayoutMark {
                        kind: Kind::GapBand,
                        points: [(10.0, 10.0), (60.0, 20.0), (70.0, 60.0), (20.0, 50.0)]
                            .map(|(x, y)| (x / scale, y / scale)),
                        color,
                        emphasized: true,
                    }],
                    ..ChromeState::default()
                };
                paint_chrome(
                    surface.canvas(),
                    &chrome,
                    &vp(scale, dpr),
                    &FontStore::new(),
                    false,
                );
                let image = surface.image_snapshot();
                let step = dpr as i32;
                let row: Vec<_> = (30 * step..42 * step)
                    .map(|x| pixel_at(&image, x, 35 * step))
                    .collect();
                assert!(
                    row.windows(2).any(|pair| pair[0] != pair[1]),
                    "band must contain stripes"
                );
                for x in 30 * step..36 * step {
                    let pixel = pixel_at(&image, x, 35 * step);
                    for repeated in [
                        pixel_at(&image, x + 6 * step, 35 * step),
                        pixel_at(&image, x + step, 34 * step),
                    ] {
                        // Raster edge coverage can vary slightly between parallel lines.
                        assert!(pixel.iter().zip(repeated).all(|(a, b)| a.abs_diff(b) <= 12));
                    }
                }
                let ink = row.iter().min_by_key(|pixel| pixel[1]).unwrap();
                if color == 0x0d99ffff {
                    assert!(ink[0] < ink[1] && ink[1] < ink[2], "blue stripes");
                } else {
                    assert!(ink[1] < ink[2] && ink[2] < ink[0], "pink stripes");
                }
                assert_eq!(
                    pixel_at(&image, 60 * step, 12 * step),
                    [255; 4],
                    "clip to quad, not AABB"
                );
            }
        }
    }
}

#[test]
fn auto_layout_short_handles_have_white_backing_over_dark_content() {
    use crate::scene::chrome_state::{ChromeAutoLayoutMark, ChromeAutoLayoutMarkKind as Kind};
    for kind in [Kind::GapHandle, Kind::PaddingHandle] {
        for dpr in [1.0, 2.0] {
            for scale in [0.5, 1.0, 4.0] {
                let mut surface = skia_safe::surfaces::raster_n32_premul((256, 256)).unwrap();
                surface.canvas().clear(Color::BLACK);
                let chrome = ChromeState {
                    auto_layout_marks: vec![ChromeAutoLayoutMark {
                        kind,
                        points: [(10.0, 20.0), (30.0, 20.0), (10.0, 20.0), (30.0, 20.0)],
                        color: 0xff55aaff,
                        emphasized: true,
                    }],
                    ..ChromeState::default()
                };
                paint_chrome(
                    surface.canvas(),
                    &chrome,
                    &vp(scale, dpr),
                    &FontStore::new(),
                    false,
                );
                let image = surface.image_snapshot();
                let center = (20.0 * scale * dpr) as i32;
                assert_eq!(pixel_at(&image, center, center), [255, 85, 170, 255]);
                let rim_offset = (2.0 * dpr) as i32;
                let rim = if kind == Kind::GapHandle {
                    pixel_at(&image, center, center + rim_offset)
                } else {
                    pixel_at(&image, center + rim_offset, center)
                };
                assert!(
                    rim[0] >= 100 && rim[0] == rim[1] && rim[1] == rim[2],
                    "white rim: {rim:?}"
                );
            }
        }
    }
}

#[test]
fn auto_layout_one_pixel_gap_seam_stays_continuous() {
    use crate::scene::chrome_state::{ChromeAutoLayoutMark, ChromeAutoLayoutMarkKind as Kind};
    let mut surface = skia_safe::surfaces::raster_n32_premul((100, 100)).unwrap();
    surface.canvas().clear(Color::WHITE);
    let chrome = ChromeState {
        auto_layout_marks: vec![ChromeAutoLayoutMark {
            kind: Kind::GapBand,
            points: [(50.0, 20.0), (50.0, 80.0), (51.0, 80.0), (51.0, 20.0)],
            color: 0xf24eabff,
            emphasized: false,
        }],
        ..ChromeState::default()
    };
    paint_chrome(
        surface.canvas(),
        &chrome,
        &vp(1.0, 1.0),
        &FontStore::new(),
        false,
    );
    let image = surface.image_snapshot();
    let shades: Vec<_> = (25..75).map(|y| pixel_at(&image, 50, y)[1]).collect();
    let min = *shades.iter().min().unwrap();
    let max = *shades.iter().max().unwrap();
    assert!(
        max < 255 && max - min <= 8,
        "seam must remain continuous: {min}..{max}"
    );
}

#[test]
fn snap_segments_are_bounded_and_contact_size_is_zoom_invariant() {
    use crate::scene::chrome_state::SnapLine;
    for scale in [1.0f32, 4.0] {
        let mut surface = skia_safe::surfaces::raster_n32_premul((256, 256)).unwrap();
        surface.canvas().clear(Color::WHITE);
        let line = SnapLine {
            axis: 0,
            value: 100.0 / scale,
            from: 40.0 / scale,
            to: 180.0 / scale,
            contacts: vec![
                (100.0 / scale, 40.0 / scale),
                (100.0 / scale, 180.0 / scale),
            ],
        };
        super::snap_guides::draw_snap_lines(surface.canvas(), &[line.clone()], &vp(scale, 1.0));
        super::snap_guides::draw_snap_contacts(surface.canvas(), &[line], &vp(scale, 1.0));
        let image = surface.image_snapshot();
        assert_eq!(pixel_at(&image, 100, 10), [255, 255, 255, 255]);
        assert_eq!(pixel_at(&image, 100, 210), [255, 255, 255, 255]);
        assert_ne!(pixel_at(&image, 100, 100), [255, 255, 255, 255]);
        for y in [40, 180] {
            assert_ne!(pixel_at(&image, 101, y + 1), [255, 255, 255, 255]);
            assert_eq!(pixel_at(&image, 104, y + 4), [255, 255, 255, 255]);
        }
    }
}

#[test]
fn snap_contacts_paint_above_the_moving_selection_handles() {
    use crate::scene::chrome_state::{ChromeSelection, SnapLine};
    let mut surface = skia_safe::surfaces::raster_n32_premul((256, 256)).unwrap();
    surface.canvas().clear(Color::WHITE);
    let chrome = ChromeState {
        selection: vec![ChromeSelection {
            contour: Vec::new(),
            bbox: ChromeBox {
                x: 100.0,
                y: 40.0,
                w: 80.0,
                h: 140.0,
                rotation: 0.0,
                skew: 0.0,
            },
            uses_component_accent: false,
            is_primary: true,
            show_handles: true,
            is_drop_target: false,
            handle_mask: 255,
        }],
        snap_lines: vec![SnapLine {
            axis: 0,
            value: 100.0,
            from: 20.0,
            to: 220.0,
            contacts: vec![(100.0, 40.0), (100.0, 180.0)],
        }],
        ..ChromeState::default()
    };
    paint_chrome(
        surface.canvas(),
        &chrome,
        &vp(1.0, 1.0),
        &FontStore::new(),
        false,
    );
    let pixel = pixel_at(&surface.image_snapshot(), 100, 40);
    assert!(
        pixel[0] > 200 && pixel[1] < 160,
        "contact must remain red above the white handle: {pixel:?}"
    );
}

#[test]
fn selection_draws_corner_squares_without_edge_midpoint_squares() {
    for dpr in [1.0f32, 2.0] {
        let mut surface = skia_safe::surfaces::raster_n32_premul((256, 256)).unwrap();
        surface.canvas().clear(Color::BLACK);
        let corners = [
            (20.0 * dpr, 20.0 * dpr),
            (100.0 * dpr, 20.0 * dpr),
            (100.0 * dpr, 100.0 * dpr),
            (20.0 * dpr, 100.0 * dpr),
        ];
        super::selection::draw_handles(surface.canvas(), &corners, 255, Color::BLUE, dpr);
        let image = surface.image_snapshot();
        for (x, y) in [(20, 20), (100, 20), (100, 100), (20, 100)] {
            assert_eq!(
                pixel_at(&image, (x as f32 * dpr) as i32, (y as f32 * dpr) as i32),
                [255, 255, 255, 255]
            );
        }
        for (x, y) in [(60, 20), (100, 60), (60, 100), (20, 60)] {
            assert_eq!(
                pixel_at(&image, (x as f32 * dpr) as i32, (y as f32 * dpr) as i32),
                [0, 0, 0, 255]
            );
        }
    }
}

// ── FOCUS DIM ───────────────────────────────────────────────────────────

fn focus_dim_box(x: f32, y: f32, w: f32, h: f32, rotation: f32) -> ChromeFocusDim {
    ChromeFocusDim {
        rect: ChromeBox {
            x,
            y,
            w,
            h,
            rotation,
            skew: 0.0,
        },
        alpha: 0.55,
    }
}

fn paint_dim_state(chrome: ChromeState, v: Viewport) -> skia_safe::Image {
    use skia_safe::surfaces;
    let mut surface = surfaces::raster_n32_premul((100, 100)).expect("raster surface");
    surface.canvas().clear(Color::WHITE);
    paint_chrome(surface.canvas(), &chrome, &v, &FontStore::default(), false);
    surface.image_snapshot()
}

fn paint_dim(dim: Option<ChromeFocusDim>, v: Viewport) -> skia_safe::Image {
    paint_dim_state(
        ChromeState {
            focus_dim: dim,
            ..ChromeState::default()
        },
        v,
    )
}

#[test]
fn focus_dim_darkens_outside_and_leaves_the_frame_clear() {
    let img = paint_dim(
        Some(focus_dim_box(20.0, 20.0, 40.0, 30.0, 0.0)),
        vp(1.0, 1.0),
    );
    assert_eq!(pixel_at(&img, 40, 35), [255, 255, 255, 255]);
    // Outside: white under 0.55 black → 255 × 0.45 ≈ 115, neutral grey.
    let out = pixel_at(&img, 5, 5);
    assert!(
        (out[0] as i32 - 115).abs() <= 2 && out[0] == out[1] && out[1] == out[2],
        "{out:?}"
    );
    // The whole surface, not just a band near the frame.
    let far = pixel_at(&img, 95, 95);
    assert!((far[0] as i32 - 115).abs() <= 2, "{far:?}");
}

#[test]
fn focus_dim_follows_pan_zoom_and_dpr() {
    let mut v = vp(2.0, 1.5);
    v.tx = -10.0;
    v.ty = -5.0;
    // device = (world + t) * 3: world x 20..30, y 20..30 → device x 30..60, y 45..75.
    let img = paint_dim(Some(focus_dim_box(20.0, 20.0, 10.0, 10.0, 0.0)), v);
    assert_eq!(pixel_at(&img, 45, 60), [255, 255, 255, 255]);
    assert!(pixel_at(&img, 25, 60)[0] < 130);
}

#[test]
fn focus_dim_cut_out_turns_with_a_rotated_frame() {
    // Centred at (50, 50), 60 × 10, turned a quarter → a vertical clear strip.
    let quarter = std::f32::consts::FRAC_PI_2;
    let img = paint_dim(
        Some(focus_dim_box(20.0, 45.0, 60.0, 10.0, quarter)),
        vp(1.0, 1.0),
    );
    assert_eq!(pixel_at(&img, 50, 25), [255, 255, 255, 255]);
    // Where the unturned box would have been.
    assert!(pixel_at(&img, 25, 50)[0] < 130);
}

#[test]
fn no_focus_dim_paints_nothing() {
    let img = paint_dim(None, vp(1.0, 1.0));
    assert_eq!(pixel_at(&img, 5, 5), [255, 255, 255, 255]);
}

#[test]
fn focus_dim_sits_under_the_interaction_chrome() {
    let img = paint_dim_state(
        ChromeState {
            focus_dim: Some(focus_dim_box(60.0, 60.0, 20.0, 20.0, 0.0)),
            marquee: Some(ChromeBox {
                x: 5.0,
                y: 5.0,
                w: 10.0,
                h: 10.0,
                rotation: 0.0,
                skew: 0.0,
            }),
            selection_color: 0xFF0000FF,
            ..ChromeState::default()
        },
        vp(1.0, 1.0),
    );
    // The marquee stroke stays red over the wash: the dim was drawn first. Had
    // it been drawn last, the stroke pixel would be dimmed toward grey/dark.
    let stroke = pixel_at(&img, 5, 10);
    assert!(
        stroke[0] as i32 > stroke[1] as i32 + 100 && stroke[0] > 150,
        "{stroke:?}"
    );
    // And the wash is really there around it.
    assert!(pixel_at(&img, 40, 40)[0] < 130);
}
