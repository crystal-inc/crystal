    use super::*;
    use skia_safe::{image::CachingHint, AlphaType, Color, ColorType, Data, Image, ImageInfo};

    use super::encoded::encode_export;

    use super::job::{
        EXPORT_PAINT_ROOTS_PER_SLICE, EXPORT_TEXT_LAYOUTS_PER_STEP, EXPORT_WALK_POPS_PER_CHUNK,
    };
    use crate::render::engine::MAX_TEXT_LAYOUTS_PER_FRAME;
    use crate::render::{FrameType, InstantClock, RenderState, Viewport};
    use crate::scene::paint_data::{
        AutoResize, BlendMode, Fill, ImageFit, ImageRef, LetterSpacingUnit, LineHeightUnit,
        ListStyle, Paint as PaintData, TextAlign, TextCase, TextDecoration,
    };
    use crate::scene::shape::{Kind, PropValue, Shape};
    use crate::text::doc::{TextData, TextParagraph, TextSpan};

    const SIZE: i32 = 256;
    const TEXT_ID: u32 = 1;

    /// A root solid-fill rect at `(x, y)` sized `w × h` — the simplest node with
    /// visible pixels, used to isolate the world→surface CTM (base-matrix) fix.
    fn solid_rect_shape(id: u32, x: f32, y: f32, w: f32, h: f32, rgba: u32) -> Shape {
        Shape {
            id,
            parent: ROOT_PARENT,
            kind: Kind::Rect,
            x,
            y,
            w,
            h,
            opacity: 1.0,
            visible: true,
            fills: vec![Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: PaintData::Solid { rgba },
            }],
            ..Shape::default()
        }
    }

    /// A root text node ("Export me", bundled Inter 24px opaque black) at `(x, y)`
    /// with box `w × h` — the same span shape `draw_text_single` proves rasterizes.
    fn text_shape(x: f32, y: f32, w: f32, h: f32) -> Shape {
        let span = TextSpan {
            font_id: 0,
            font_alias: "inter-400-normal".to_string(),
            pm_start: 0,
            text: "Export me".to_string(),
            font_size: 24.0,
            font_weight: 400,
            fills: vec![crate::scene::paint_data::Fill { visible: true, opacity: 1.0, blend_mode: crate::scene::paint_data::BlendMode::Normal, paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000FF } }],
            letter_spacing: 0.0,
            letter_spacing_unit: LetterSpacingUnit::default(),
            line_height: 0.0,
            line_height_unit: LineHeightUnit::default(),
            italic: false,
            text_case: TextCase::default(),
            decoration: TextDecoration::default(),
            decoration_style: 0,
            decoration_color: 0,
            decoration_thickness: 0.0,
            decoration_offset: 0.0,
        };
        let text = TextData {
            paragraphs: vec![TextParagraph {
                align: TextAlign::default(),
                list_style: ListStyle::default(),
                paragraph_spacing: 0.0,
                paragraph_indent: 0.0,
                list_level: 0,
                wrap_strategy: Default::default(),
                spans: vec![span],
            }],
            ..Default::default()
        };
        Shape {
            id: TEXT_ID,
            parent: ROOT_PARENT,
            kind: Kind::Text,
            x,
            y,
            w,
            h,
            opacity: 1.0,
            visible: true,
            text: Some(text),
            ..Shape::default()
        }
    }

    fn lobster_overhang_text_shape(x: f32, y: f32) -> Shape {
        let mut text = text_shape(x, y, 50.0, 24.0);
        let data = text.text.as_mut().expect("text data");
        data.auto_resize = AutoResize::AutoBoth;
        let span = &mut data.paragraphs[0].spans[0];
        span.font_id = 7;
        span.font_alias = "7-400-normal".into();
        span.text = "AV To fj Żółć".into();
        span.font_size = 100.0;
        text
    }

    fn register_lobster(state: &mut RenderState) {
        state.register_font(
            7,
            7,
            include_bytes!("../../../../../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf"),
            400,
            0,
            0,
        );
    }

    /// Start a node export and drive it to completion, returning its bytes.
    ///
    /// TESTS ONLY. An export is a job the caller drives, exactly as a caller
    /// wanting a frame drives `render`, so no such helper ships in production —
    /// but seven call sites here care about the BYTES, not about the stepping,
    /// and seven copies of the drive block would bury what each test is actually
    /// asserting. An unbounded budget completes in one step.
    fn export_node_bytes(
        state: &mut RenderState,
        id: u32,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
    ) -> Vec<u8> {
        let request_id = state.begin_node_export(NodeExportRequest {
            node_id: id,
            scale,
            format,
            quality,
            contents_only,
            time_s: 0.0,
        });
        completed(drive_request(state, request_id, f64::INFINITY))
    }

    /// The region twin of [`export_node_bytes`].
    fn export_region_bytes(state: &mut RenderState, request: RegionExportRequest) -> Vec<u8> {
        let request_id = state.begin_region_export(request);
        completed(drive_request(state, request_id, f64::INFINITY))
    }

    fn drive_request(state: &mut RenderState, id: ExportRequestId, budget_ms: f64) -> ExportOutcome {
        let clock = InstantClock::default();
        let mut steps = 0usize;
        loop {
            match state.export_status(id) {
                ExportStatus::Queued | ExportStatus::Active => {
                    state.export_step(budget_ms, &clock);
                    steps += 1;
                    assert!(steps < 100_000, "request {id} did not terminalize");
                }
                ExportStatus::Completed
                | ExportStatus::Rejected
                | ExportStatus::Cancelled
                | ExportStatus::Failed
                | ExportStatus::ResourceLimit
                | ExportStatus::ResourceBytes
                | ExportStatus::SceneCycle => {
                    return state.take_export_outcome(id).expect("ready outcome");
                }
                ExportStatus::Unknown => panic!("request {id} became unknown before take"),
            }
        }
    }

    fn completed(outcome: ExportOutcome) -> Vec<u8> {
        match outcome {
            ExportOutcome::Completed(artifact) => artifact.bytes,
            other => panic!("expected completed export, got {other:?}"),
        }
    }

    fn assert_blank_export(bytes: &[u8], format: u32, label: &str) {
        let image = Image::from_encoded(Data::new_copy(bytes))
            .unwrap_or_else(|| panic!("decode {label}"));
        let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut pixel = [0u8; 4];
        assert!(image.read_pixels(&info, &mut pixel, 4, (10, 10), CachingHint::Allow));
        if format == EXPORT_FORMAT_PNG {
            assert_eq!(pixel[3], 0, "{label} stays transparent: {pixel:?}");
        } else {
            assert!(
                pixel[..3].iter().all(|channel| *channel > 245),
                "{label} stays white: {pixel:?}",
            );
        }
    }

    #[test]
    fn public_raster_export_prunes_hidden_physical_subtree_before_its_virtual_cycle() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!("public_raster_export_prunes_hidden_physical_subtree_before_its_virtual_cycle: no Metal device; skipping");
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        state.pool.upsert(Shape {
            id: 30,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            visible: false,
            w: 20.0,
            h: 20.0,
            ..Shape::default()
        });
        state.pool.upsert(Shape {
            id: 31,
            parent: 30,
            kind: Kind::Instance,
            visible: true,
            w: 20.0,
            h: 20.0,
            instance_variant: Some(30),
            ..Shape::default()
        });

        for (format, label) in [(EXPORT_FORMAT_PNG, "PNG"), (EXPORT_FORMAT_JPEG, "JPG")] {
            let bytes = export_node_bytes(&mut state, 30, 1.0, format, 100, true);
            assert_blank_export(&bytes, format, label);
        }
    }

    #[test]
    fn public_raster_export_prunes_effectively_hidden_variant_before_its_cycle() {
        const VISIBLE_DEF: u32 = 7;
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!("public_raster_export_prunes_effectively_hidden_variant_before_its_cycle: no Metal device; skipping");
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        state.pool.upsert(Shape {
            id: 10,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            visible: true,
            w: 20.0,
            h: 20.0,
            component_prop_refs: Some([Some(VISIBLE_DEF), None, None]),
            ..Shape::default()
        });
        state.pool.upsert(Shape {
            id: 11,
            parent: 10,
            kind: Kind::Instance,
            visible: true,
            w: 20.0,
            h: 20.0,
            instance_variant: Some(10),
            ..Shape::default()
        });
        state.pool.upsert(Shape {
            id: 20,
            parent: ROOT_PARENT,
            kind: Kind::Instance,
            visible: true,
            w: 20.0,
            h: 20.0,
            instance_variant: Some(10),
            component_props: Some(vec![(VISIBLE_DEF, PropValue::Bool(false))]),
            ..Shape::default()
        });

        for (format, label) in [(EXPORT_FORMAT_PNG, "PNG"), (EXPORT_FORMAT_JPEG, "JPG")] {
            let bytes = export_node_bytes(&mut state, 20, 1.0, format, 100, true);
            assert_blank_export(&bytes, format, label);
        }
    }

    #[test]
    fn terminal_encode_waits_for_the_next_host_step() {
        let Some(mut state) = two_rect_state() else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        let clock = InstantClock::default();
        let request_id = state.begin_node_export(NodeExportRequest {
            node_id: 1,
            scale: 1.0,
            format: EXPORT_FORMAT_PNG,
            quality: 100,
            contents_only: true,
            time_s: 0.0,
        });

        assert_eq!(
            state.export_step(f64::INFINITY, &clock),
            FrameType::Partial,
            "paint completion must yield before atomic flush/readback/encode",
        );
        assert_eq!(state.export_status(request_id), ExportStatus::Active);
        assert_eq!(state.export_step(f64::INFINITY, &clock), FrameType::Full);
        assert!(!completed(state.take_export_outcome(request_id).expect("completed outcome")).is_empty());
    }

    /// Count pixels in the encoded PNG whose alpha clears a small threshold — i.e.
    /// painted glyphs over the transparent export clear. Returns `(count, w, h)`.
    fn opaque_pixel_count(png: &[u8]) -> (u32, i32, i32) {
        let image = Image::from_encoded(Data::new_copy(png)).expect("decode export png");
        let (w, h) = (image.width(), image.height());
        let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut buf = vec![0u8; (w * h * 4) as usize];
        assert!(
            image.read_pixels(
                &info,
                &mut buf,
                (w * 4) as usize,
                (0, 0),
                CachingHint::Allow
            ),
            "read decoded export pixels"
        );
        let count = buf.chunks_exact(4).filter(|px| px[3] > 16).count() as u32;
        (count, w, h)
    }

    #[test]
    fn export_paints_glyphs_for_a_viewport_culled_text_node() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "export_paints_glyphs_for_a_viewport_culled_text_node: no system-default Metal \
                 device available; skipping (needs a GUI/GPU session)"
            );
            return;
        };

        let viewport = Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::new(ctx, screen, viewport);
        crate::testing::configure_test_background(&mut state);

        // A text node at the WORLD ORIGIN, with the viewport panned FAR away so the
        // pre-pass's visible set never includes it — it is never laid out / cached
        // (the "scrolled off-screen" eviction the export must survive). Origin (0,0)
        // is deliberate: the export re-origins each node to its own bounds, so the
        // node lands on the export surface here regardless.
        state.pool.upsert(text_shape(0.0, 0.0, 300.0, 40.0));
        state.set_viewport(4000.0, 4000.0, 1.0, SIZE as f32, SIZE as f32, 1.0);

        // Render until Full so the text pre-pass runs its visible-only/evict pass
        // (and never caches the off-screen node). The scene is tiny → Full frame 1.
        let clock = InstantClock::new();
        for _ in 0..8 {
            if matches!(state.render(16.0, &clock), FrameType::Full) {
                break;
            }
        }

        // BUG PRECONDITION: the culled node is absent from the frame text cache, so
        // the pre-fix export path (which reads ONLY that cache) has no layout for it.
        assert!(
            !state.text_layout.contains_key(&TEXT_ID),
            "the off-screen text node must be absent from the frame layout cache \
             (else the test isn't exercising the export-of-culled-text bug)"
        );

        // Export the culled text node at 2× and assert the PNG carries glyphs.
        // Pre-fix: `export_node` reads only the (empty-for-this-node) frame cache →
        // no glyphs → 0 opaque px → this assert FAILS. Post-fix: the local per-
        // subtree layout paints the glyphs → opaque px > 0 → PASSES.
        let png = export_node_bytes(&mut state, TEXT_ID, 2.0, EXPORT_FORMAT_PNG, 100, true);
        assert!(!png.is_empty(), "export produced bytes");
        let (opaque, w, h) = opaque_pixel_count(&png);
        assert_eq!((w, h), (600, 80), "export device size is bounds×scale");
        assert!(
            opaque > 100,
            "exported PNG must contain painted glyphs (>100 opaque px); got {opaque} \
             (0 == the blank-text regression this fixes)"
        );
    }

    #[test]
    fn completed_node_export_geometry_matches_encoded_text_bounds() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!("node_export_geometry_before_render_matches_encoded_text_bounds: no Metal device");
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        state.pool.upsert(lobster_overhang_text_shape(0.0, 0.0));
        register_lobster(&mut state);
        // Detached capture asks for geometry immediately after applying the snapshot,
        // before the frame pre-pass has populated any text layouts.
        assert!(!state.text_layout.contains_key(&TEXT_ID));
        let geometry = state.node_export_geometry(TEXT_ID, 1.0, true).expect("geometry");
        let id = state.begin_node_export(NodeExportRequest { node_id: TEXT_ID, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true, time_s: 0.0 });
        let ExportOutcome::Completed(artifact) = drive_request(&mut state, id, f64::INFINITY) else { panic!("export must complete"); };
        let (_, width, height) = opaque_pixel_count(&artifact.bytes);
        assert_eq!((geometry.2, geometry.3), (50, 24), "frame cache is only an estimate before rendering");
        let actual = artifact.node_geometry.expect("completed node framing");
        assert_eq!((actual[2], actual[3]), (width, height), "framing and pixels belong to the same export job");
        assert_eq!((width, height), (587, 127));
    }

    #[test]
    fn completed_export_framing_preserves_fractional_negative_and_culled_text() {
        for (x, y, scale) in [(-0.3, -0.7, 1.25), (4000.25, -4000.5, 0.75)] {
            let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else { return; };
            let mut state = RenderState::new(ctx, screen, Viewport::default());
            crate::testing::configure_test_background(&mut state);
            state.pool.upsert(lobster_overhang_text_shape(x, y));
            register_lobster(&mut state);
            state.set_viewport(8000.0, 8000.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
            let clock = InstantClock::new();
            for _ in 0..8 {
                if matches!(state.render(16.0, &clock), FrameType::Full) { break; }
            }
            assert!(!state.text_layout.contains_key(&TEXT_ID));
            let id = state.begin_node_export(NodeExportRequest { node_id: TEXT_ID, scale, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true, time_s: 0.0 });
            let ExportOutcome::Completed(artifact) = drive_request(&mut state, id, f64::INFINITY) else { panic!("export must complete"); };
            let (_, width, height) = opaque_pixel_count(&artifact.bytes);
            let geometry = artifact.node_geometry.expect("node export owns final geometry");
            assert_eq!((geometry[2], geometry[3]), (width, height));
            assert!(geometry[0] <= (f64::from(x) * f64::from(scale)).floor() as i32, "ink may extend left of the authored origin");
            assert!(geometry[1] <= (f64::from(y) * f64::from(scale)).floor() as i32, "ink may extend above the authored origin");
        }
    }

    #[test]
    fn node_raster_export_frames_culled_lobster_text_from_its_export_layout() {
        let build = |x: f32, y: f32| {
            let (ctx, screen) = crate::platform::metal::offscreen_pair(SIZE, SIZE)?;
            let mut state = RenderState::new(ctx, screen, Viewport::default());
            crate::testing::configure_test_background(&mut state);
            state.pool.upsert(lobster_overhang_text_shape(x, y));
            register_lobster(&mut state);
            Some(state)
        };

        let Some(mut visible) = build(0.0, 0.0) else {
            eprintln!(
                "node_raster_export_frames_culled_lobster_text_from_its_export_layout: no \
                 system-default Metal device available; skipping"
            );
            return;
        };
        let clock = InstantClock::new();
        for _ in 0..8 {
            if matches!(visible.render(16.0, &clock), FrameType::Full) {
                break;
            }
        }
        assert!(
            visible.text_layout.contains_key(&TEXT_ID),
            "the visible reference must populate the frame cache"
        );
        let expected = visible
            .node_export_geometry(TEXT_ID, 1.0, true)
            .expect("visible reference geometry");
        assert_eq!(
            (expected.2, expected.3),
            (587, 127),
            "the checked Lobster ink fixture must expand past the authored 50×24 box"
        );

        let mut culled = build(4000.0, 4000.0).expect("second Metal state");
        culled.set_viewport(8000.0, 8000.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
        for _ in 0..8 {
            if matches!(culled.render(16.0, &clock), FrameType::Full) {
                break;
            }
        }
        assert!(
            !culled.text_layout.contains_key(&TEXT_ID),
            "the culled export must begin without a frame-owned text layout"
        );

        let png = export_node_bytes(&mut culled, TEXT_ID, 1.0, EXPORT_FORMAT_PNG, 100, true);
        let (opaque, width, height) = opaque_pixel_count(&png);
        assert_eq!(
            (width, height),
            (expected.2, expected.3),
            "encoded dimensions must come from the export-owned Lobster layout"
        );
        assert!(opaque > 100, "the overhang-aware frame must retain painted glyphs");
    }

    #[test]
    fn node_raster_export_ignores_a_stale_frame_text_layout() {
        let make_state = || {
            let (ctx, screen) = crate::platform::metal::offscreen_pair(SIZE, SIZE)?;
            let mut state = RenderState::new(ctx, screen, Viewport::default());
            crate::testing::configure_test_background(&mut state);
            Some(state)
        };

        let Some(mut clean) = make_state() else {
            eprintln!(
                "node_raster_export_ignores_a_stale_frame_text_layout: no system-default \
                 Metal device available; skipping"
            );
            return;
        };
        clean.pool.upsert(lobster_overhang_text_shape(0.0, 0.0));
        register_lobster(&mut clean);
        assert!(clean.text_layout.is_empty(), "clean oracle starts without frame layout history");
        let expected = export_node_bytes(&mut clean, TEXT_ID, 1.0, EXPORT_FORMAT_PNG, 100, true);
        let (_, expected_width, expected_height) = opaque_pixel_count(&expected);
        assert_eq!((expected_width, expected_height), (587, 127));

        let mut stale = make_state().expect("second Metal state");
        let mut old_text = lobster_overhang_text_shape(0.0, 0.0);
        old_text.w = 300.0;
        old_text.h = 40.0;
        let old_span = &mut old_text
            .text
            .as_mut()
            .expect("old text data")
            .paragraphs[0]
            .spans[0];
        old_span.text = "Old".into();
        old_span.font_size = 24.0;
        stale.pool.upsert(old_text);
        register_lobster(&mut stale);
        let clock = InstantClock::new();
        for _ in 0..8 {
            if matches!(stale.render(16.0, &clock), FrameType::Full) {
                break;
            }
        }
        assert!(
            stale.text_layout.contains_key(&TEXT_ID),
            "the old Inter node must leave a frame-owned layout behind"
        );
        stale.pool.upsert(lobster_overhang_text_shape(0.0, 0.0));
        assert!(
            stale.text_layout.contains_key(&TEXT_ID),
            "the export must begin with deliberately stale frame history"
        );

        let actual = export_node_bytes(&mut stale, TEXT_ID, 1.0, EXPORT_FORMAT_PNG, 100, true);
        assert_eq!(
            actual, expected,
            "identical accepted scenes must encode identically regardless of stale frame history"
        );
    }

    /// A node NOT at world origin must export ON the surface. `paint_export_subtree`
    /// left the canvas at identity and only passed the world→surface `base` matrix
    /// as the cull `parent_matrix`, so a node at a non-origin world position painted
    /// at its raw world coords — OFF the `dw × dh` surface → a blank export.
    /// Pre-fix this rect (world (400, 250)) exports ~0 opaque px; post-fix it fills
    /// the surface. Isolates the base-matrix fix (a rect, no text-cache involvement).
    #[test]
    fn export_paints_a_node_at_a_non_origin_world_position() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "export_paints_a_node_at_a_non_origin_world_position: no system-default Metal \
                 device available; skipping (needs a GUI/GPU session)"
            );
            return;
        };

        let viewport = Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::new(ctx, screen, viewport);
        crate::testing::configure_test_background(&mut state);

        // Opaque red rect at a NON-origin world position. The export re-origins it to
        // its own bounds, so it should fill the whole 600×80 surface at 2×.
        state
            .pool
            .upsert(solid_rect_shape(7, 400.0, 250.0, 300.0, 40.0, 0xFF0000FF));

        let png = export_node_bytes(&mut state, 7, 2.0, EXPORT_FORMAT_PNG, 100, true);
        assert!(!png.is_empty(), "export produced bytes");
        let (opaque, w, h) = opaque_pixel_count(&png);
        assert_eq!((w, h), (600, 80), "export device size is bounds×scale");
        assert!(
            opaque > 40_000,
            "the off-origin rect must fill the export surface (>40k opaque px of ~48k); \
             got {opaque} (≈0 == the base-matrix regression this fixes)"
        );
    }

    /// The two fixes TOGETHER — the real production case: a text node scrolled
    /// off-screen at a FAR world position. It is both viewport-culled (no cached
    /// layout → needs the local export layout) AND off world-origin (needs the
    /// base-matrix CTM). Missing EITHER fix yields a blank (~0 opaque px) export;
    /// with both, the glyphs paint on the surface.
    #[test]
    fn export_paints_glyphs_for_a_culled_off_origin_text_node() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "export_paints_glyphs_for_a_culled_off_origin_text_node: no system-default Metal \
                 device available; skipping (needs a GUI/GPU session)"
            );
            return;
        };

        let viewport = Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::new(ctx, screen, viewport);
        crate::testing::configure_test_background(&mut state);

        // Text at a FAR world position, viewport elsewhere → culled AND off-origin.
        state.pool.upsert(text_shape(400.0, 250.0, 300.0, 40.0));
        state.set_viewport(6000.0, 6000.0, 1.0, SIZE as f32, SIZE as f32, 1.0);

        let clock = InstantClock::new();
        for _ in 0..8 {
            if matches!(state.render(16.0, &clock), FrameType::Full) {
                break;
            }
        }
        assert!(
            !state.text_layout.contains_key(&TEXT_ID),
            "the off-screen text node must be absent from the frame layout cache"
        );

        let png = export_node_bytes(&mut state, TEXT_ID, 2.0, EXPORT_FORMAT_PNG, 100, true);
        assert!(!png.is_empty(), "export produced bytes");
        let (opaque, w, h) = opaque_pixel_count(&png);
        assert_eq!((w, h), (600, 80), "export device size is bounds×scale");
        assert!(
            opaque > 100,
            "exported PNG must carry glyphs with BOTH fixes (>100 opaque px); got {opaque} \
             (0 == either the base-matrix or the culled-text regression)"
        );
    }

    #[test]
    fn high_scale_instance_export_paints_variant_text_inline_independent_of_snapshots() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            return;
        };
        let viewport = Viewport {
            scale: 0.25,
            dpr: 1.0,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::new(ctx, screen, viewport);
        crate::testing::configure_test_background(&mut state);

        let variant_id = 10;
        state.pool.upsert(Shape {
            id: variant_id,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            x: 1000.0,
            y: 1000.0,
            w: 300.0,
            h: 40.0,
            ..Shape::default()
        });
        let mut text = text_shape(1000.0, 1000.0, 300.0, 40.0);
        text.parent = variant_id;
        text.x = 0.0;
        text.y = 0.0;
        state.pool.upsert(text);
        state.pool.upsert(Shape {
            id: 20,
            parent: ROOT_PARENT,
            kind: Kind::Instance,
            x: 400.0,
            y: 250.0,
            w: 300.0,
            h: 40.0,
            instance_variant: Some(variant_id),
            ..Shape::default()
        });

        let png = export_node_bytes(&mut state, 20, 4.0, EXPORT_FORMAT_PNG, 100, true);
        let (opaque, w, h) = opaque_pixel_count(&png);
        assert_eq!((w, h), (1200, 160));
        assert!(opaque > 300, "inline high-scale instance must paint variant text");
    }

    /// GAP 1 — nested-instance variant text without a viewport cache. Exporting an
    /// OUTER instance whose variant contains an INNER instance whose variant holds
    /// a TEXT node: the export text-layout pass must recurse through BOTH instance
    /// variants (it lays out subtree text locally, ignoring viewport culling), and
    /// the inline-instance paint recursion must carry the live text provider all
    /// the way down. Extends the single-level
    /// `high_scale_instance_export_paints_variant_text_inline_independent_of_snapshots`
    /// to two nesting levels. No `render()` runs, so the frame text cache is empty
    /// by construction — a blank export here (~0 opaque px) would mean the export
    /// walk didn't reach the nested variant's text.
    #[test]
    fn export_paints_glyphs_for_nested_instance_variant_text() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "export_paints_glyphs_for_nested_instance_variant_text: no system-default \
                 Metal device available; skipping (needs a GUI/GPU session)"
            );
            return;
        };
        let viewport = Viewport {
            scale: 0.25,
            dpr: 1.0,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::new(ctx, screen, viewport);
        crate::testing::configure_test_background(&mut state);

        // Inner variant frame + its text child (id TEXT_ID). The text is laid out
        // ONLY via the export subtree walk — nothing primes the frame cache.
        let inner_variant = 10;
        state.pool.upsert(Shape {
            id: inner_variant,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            x: 2000.0,
            y: 2000.0,
            w: 300.0,
            h: 40.0,
            ..Shape::default()
        });
        let mut text = text_shape(2000.0, 2000.0, 300.0, 40.0);
        text.parent = inner_variant;
        text.x = 0.0;
        text.y = 0.0;
        text.component_prop_refs = Some([None, Some(77), None]);
        state.pool.upsert(text);

        // Outer variant frame holding an INNER INSTANCE of the inner variant.
        let inner_instance = 11;
        let outer_variant = 12;
        state.pool.upsert(Shape {
            id: outer_variant,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            x: 1000.0,
            y: 1000.0,
            w: 300.0,
            h: 40.0,
            ..Shape::default()
        });
        state.pool.upsert(Shape {
            id: inner_instance,
            parent: outer_variant,
            kind: Kind::Instance,
            x: 0.0,
            y: 0.0,
            w: 300.0,
            h: 40.0,
            instance_variant: Some(inner_variant),
            component_props: Some(vec![(77, PropValue::Text("Accepted override".into()))]),
            ..Shape::default()
        });

        // Outer instance of the outer variant — the exported node.
        state.pool.upsert(Shape {
            id: 20,
            parent: ROOT_PARENT,
            kind: Kind::Instance,
            x: 400.0,
            y: 250.0,
            w: 300.0,
            h: 40.0,
            instance_variant: Some(outer_variant),
            ..Shape::default()
        });

        // The nested variant's text is NOT in the frame cache (no render ran), so a
        // painted export can only come from the export-local layout pass reaching it.
        assert!(
            !state.text_layout.contains_key(&TEXT_ID),
            "the nested-instance text must be absent from the frame layout cache"
        );

        let expected = export_node_bytes(&mut state, 20, 4.0, EXPORT_FORMAT_PNG, 100, true);
        let request_id = state.begin_node_export(NodeExportRequest {
            node_id: 20,
            scale: 4.0,
            format: EXPORT_FORMAT_PNG,
            quality: 100,
            contents_only: true,
            time_s: 0.0,
        });
        let mut changed = state.pool.get(inner_instance).expect("inner instance").clone();
        changed.component_props = Some(vec![(77, PropValue::Text("Live mutation".into()))]);
        state.pool.upsert(changed);
        let png = completed(drive_request(&mut state, request_id, 0.0));
        assert_eq!(png, expected, "character overrides use the accepted revision");
        assert!(!png.is_empty(), "export produced bytes");
        let (opaque, w, h) = opaque_pixel_count(&png);
        assert_eq!((w, h), (1200, 160), "export device size is bounds×scale");
        assert!(
            opaque > 100,
            "nested-instance variant text must lay out + paint in export (>100 \
             opaque px); got {opaque} (0 == the nested-instance-text-blank regression)"
        );
    }

    /// Task 5.6 — the FULL wasm/native-facing PDF export path
    /// (`RenderState::export_node_pdf`), which BOTH the wasm `export_node_pdf` FFI
    /// (`wasm_api::export`, `#[cfg(emscripten)]` so host-uncompilable) AND the native
    /// `Msg::ExportNodePdf` command route through. Metal-gated because the method
    /// builds a `RenderState` (GPU context) for the effect-island bake — the same
    /// reason the raster `export_metal_tests` need Metal. A solid rect is lossless →
    /// a real `%PDF-` document (magic + `%%EOF`) with no degradations. The pool-level
    /// emitter test (`filled_rect_emits_valid_single_page_pdf_of_the_right_size` in
    /// `export::pdf::emitter`) is the host-runnable %PDF proof; this pins the full
    /// RenderState wrapper the hosts actually call.
    #[test]
    fn export_node_pdf_emits_a_real_pdf_for_a_scene() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "export_node_pdf_emits_a_real_pdf_for_a_scene: no system-default Metal device \
                 available; skipping (needs a GUI/GPU session)"
            );
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        state
            .pool
            .upsert(solid_rect_shape(1, 10.0, 20.0, 40.0, 30.0, 0xFF0000FF));

        let (bytes, report) = state.export_node_pdf(1, true).expect("pdf export succeeds");
        assert!(bytes.starts_with(b"%PDF-"), "a real PDF with the %PDF- magic");
        assert!(
            bytes.windows(5).any(|w| w == b"%%EOF"),
            "terminated with the %%EOF trailer"
        );
        assert!(
            report.degradations.is_empty(),
            "a solid rect is a fully-vector, lossless export"
        );
    }

    #[test]
    fn pdf_export_is_a_persistent_job_with_a_scheduling_boundary() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        state
            .pool
            .upsert(solid_rect_shape(1, 10.0, 20.0, 40.0, 30.0, 0xFF0000FF));

        let request = state.begin_node_pdf_export(1, true);
        assert!(matches!(
            state.pdf_export_status(request),
            ExportStatus::Queued | ExportStatus::Active
        ));
        assert_eq!(state.export_step(0.0, &InstantClock::default()), FrameType::Partial);
        assert!(state.take_pdf_export_outcome(request).is_none());

        for _ in 0..32 {
            if state.export_step(f64::INFINITY, &InstantClock::default()) == FrameType::Full
                && !matches!(
                    state.pdf_export_status(request),
                    ExportStatus::Queued | ExportStatus::Active
                )
            {
                break;
            }
        }
        let (bytes, report) = state
            .take_pdf_export_outcome(request)
            .expect("terminal PDF outcome")
            .expect("PDF export succeeds");
        assert!(bytes.starts_with(b"%PDF-"));
        assert!(report.degradations.is_empty());
    }

    #[test]
    fn queued_pdf_finishes_from_the_accepted_scene_revision() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        state
            .pool
            .upsert(solid_rect_shape(1, 10.0, 20.0, 40.0, 30.0, 0xFF0000FF));
        let expected = state
            .export_node_pdf(1, true)
            .expect("accepted revision exports")
            .0;

        let request = state.begin_node_pdf_export(1, true);
        let mut hidden = solid_rect_shape(1, 10.0, 20.0, 40.0, 30.0, 0x0000FFFF);
        hidden.visible = false;
        state.pool.upsert(hidden);
        assert!(!state.pool.get(1).expect("live node").visible);
        for _ in 0..32 {
            state.export_step(f64::INFINITY, &InstantClock::default());
            if !matches!(
                state.pdf_export_status(request),
                ExportStatus::Queued | ExportStatus::Active
            ) {
                break;
            }
        }
        let actual = state
            .take_pdf_export_outcome(request)
            .expect("terminal PDF outcome")
            .expect("PDF export succeeds")
            .0;
        assert_eq!(actual, expected, "queued PDF uses its accepted scene pin");
    }

    #[test]
    fn public_slice_pdf_uses_the_slice_page_and_composes_independent_roots() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!("public_slice_pdf_uses_the_slice_page_and_composes_independent_roots: no Metal device; skipping");
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        state.pool.upsert(solid_rect_shape(1, 15.0, 5.0, 10.0, 20.0, 0xFF0000FF));
        state.pool.upsert(Shape {
            id: 2,
            parent: ROOT_PARENT,
            kind: Kind::Slice,
            x: 10.0,
            y: 10.0,
            w: 20.0,
            h: 10.0,
            rotation: 90.0,
            ..Shape::default()
        });
        state.pool.upsert(solid_rect_shape(3, 15.0, 15.0, 10.0, 10.0, 0x0000FFFF));

        // Unrelated editor state must not alter committed document export.
        state.set_viewport(900.0, -700.0, 3.0, 128.0, 128.0, 2.0);
        state.set_modifier(2, 400.0, 300.0);
        let (bytes, report) = state.export_node_pdf(2, true).expect("Slice PDF export");
        assert!(bytes.starts_with(b"%PDF-") && bytes.windows(5).any(|w| w == b"%%EOF"));
        assert!(report.degradations.is_empty());

        let source = String::from_utf8_lossy(&bytes);
        let media = source.find("MediaBox").expect("MediaBox");
        let open = source[media..].find('[').expect("[") + media + 1;
        let close = source[open..].find(']').expect("]") + open;
        let numbers: Vec<f32> = source[open..close]
            .split_whitespace()
            .filter_map(|token| token.parse().ok())
            .collect();
        assert_eq!(numbers.len(), 4);
        assert!((numbers[2] - numbers[0] - 20.0).abs() < 0.01, "{numbers:?}");
        assert!((numbers[3] - numbers[1] - 10.0).abs() < 0.01, "{numbers:?}");
    }

    #[test]
    fn offscreen_image_exports_native_pixels_without_a_viewport_gpu_texture() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        // CPU source only: no render/pre-pass has uploaded a viewport texture.
        state.register_asset_rgba(7, [255, 0, 0, 255].repeat(4), 2, 2);
        state.pool.upsert(Shape {
            id: 30,
            parent: ROOT_PARENT,
            kind: Kind::Image,
            x: 5000.0,
            y: 4000.0,
            w: 100.0,
            h: 80.0,
            image: Some(ImageRef { asset_id: 7, fit: ImageFit::Fill, ..Default::default() }),
            ..Shape::default()
        });

        let png = export_node_bytes(&mut state, 30, 4.0, EXPORT_FORMAT_PNG, 100, true);
        let image = Image::from_encoded(Data::new_copy(&png)).unwrap();
        assert_eq!((image.width(), image.height()), (400, 320));
        let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut pixel = [0u8; 4];
        assert!(image.read_pixels(&info, &mut pixel, 4, (200, 160), CachingHint::Allow));
        assert_eq!(pixel, [255, 0, 0, 255]);
    }

    #[test]
    fn public_slice_png_and_jpg_export_compose_the_scene_into_the_transformed_crop_region() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!("public_slice_png_and_jpg_export_compose_the_scene_into_the_transformed_crop_region: no Metal device; skipping");
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        state.pool.upsert(solid_rect_shape(
            1,
            15.0,
            5.0,
            10.0,
            20.0,
            0xFF0000FF,
        ));
        state.pool.upsert(Shape {
            id: 2,
            parent: ROOT_PARENT,
            kind: Kind::Slice,
            x: 10.0,
            y: 10.0,
            w: 20.0,
            h: 10.0,
            rotation: 90.0,
            ..Shape::default()
        });
        state.pool.upsert(solid_rect_shape(
            3,
            15.0,
            15.0,
            10.0,
            10.0,
            0x0000FFFF,
        ));

        // Deliberately unrelated pan/zoom and live gesture state. A Slice export
        // reads committed document geometry, not the editor's camera or chrome.
        state.set_viewport(900.0, -700.0, 3.0, 128.0, 128.0, 2.0);
        state.set_modifier(2, 400.0, 300.0);
        for (format, label) in [
            (EXPORT_FORMAT_PNG, "PNG"),
            (EXPORT_FORMAT_JPEG, "JPG"),
        ] {
            let ticket = state.begin_node_export(NodeExportRequest { node_id: 2, scale: 1.0, format, quality: 100, contents_only: true, time_s: 0.0 });
            let artifact = match drive_request(&mut state, ticket, f64::INFINITY) { ExportOutcome::Completed(artifact) => artifact, other => panic!("{other:?}") };
            assert_eq!(artifact.node_geometry, Some([0, 0, 20, 10]), "Slice framing is in its local crop axes");
            assert_eq!(state.node_export_geometry(2, 1.0, true), Some((0, 0, 20, 10)));
            let bytes = artifact.bytes;
            let image = Image::from_encoded(Data::new_copy(&bytes))
                .unwrap_or_else(|| panic!("decode Slice {label}"));
            assert_eq!((image.width(), image.height()), (20, 10), "{label} bounds");

            let info = ImageInfo::new(
                (1, 1),
                ColorType::RGBA8888,
                AlphaType::Unpremul,
                None,
            );
            let mut left = [0u8; 4];
            let mut right = [0u8; 4];
            assert!(image.read_pixels(&info, &mut left, 4, (5, 5), CachingHint::Allow));
            assert!(image.read_pixels(&info, &mut right, 4, (15, 5), CachingHint::Allow));
            assert!(
                left[0] > left[2].saturating_add(100),
                "{label} left half must remain red, got {left:?}",
            );
            assert!(
                right[2] > right[0].saturating_add(100),
                "{label} right half must remain blue, got {right:?}",
            );
        }
    }

    #[test]
    fn fixed_slice_and_region_crops_allocate_exactly_one_export_surface_each() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "fixed_slice_and_region_crops_allocate_exactly_one_export_surface_each: no \
                 system-default \
                 Metal device available; skipping"
            );
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        state.pool.upsert(Shape {
            id: 8,
            parent: ROOT_PARENT,
            kind: Kind::Slice,
            w: 31.0,
            h: 17.0,
            ..Shape::default()
        });

        crate::render::engine::reset_render_target_allocation_count();
        let request_id = state.begin_node_export(NodeExportRequest {
            node_id: 8,
            scale: 2.0,
            format: EXPORT_FORMAT_PNG,
            quality: 100,
            contents_only: true,
            time_s: 0.0,
        });
        assert_eq!(
            crate::render::engine::render_target_allocation_count(),
            1,
            "a fixed crop allocates when its turn starts"
        );
        assert!(matches!(
            drive_request(&mut state, request_id, f64::INFINITY),
            ExportOutcome::Completed(_)
        ));
        assert_eq!(
            crate::render::engine::render_target_allocation_count(),
            1,
            "Prepare must retain the fixed crop surface rather than replacing it"
        );

        crate::render::engine::reset_render_target_allocation_count();
        let request_id = state.begin_region_export(RegionExportRequest {
            viewport_x: 0.0,
            viewport_y: 0.0,
            scale: 1.0,
            width: 31.0,
            height: 17.0,
            dpr: 1.0,
            background_rgb: 0x00ff_ffff,
        });
        assert!(matches!(
            drive_request(&mut state, request_id, f64::INFINITY),
            ExportOutcome::Completed(_)
        ));
        assert_eq!(
            crate::render::engine::render_target_allocation_count(),
            1,
            "Region Prepare must retain its fixed surface rather than replacing it"
        );
    }

    #[test]
    fn public_empty_slice_png_has_requested_dimensions_and_no_guide_pixels() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!("public_empty_slice_png_has_requested_dimensions_and_no_guide_pixels: no Metal device; skipping");
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        state.pool.upsert(Shape {
            id: 8,
            parent: ROOT_PARENT,
            kind: Kind::Slice,
            x: 400.0,
            y: -200.0,
            w: 31.0,
            h: 17.0,
            ..Shape::default()
        });

        let png = export_node_bytes(&mut state, 8, 2.0, EXPORT_FORMAT_PNG, 100, true);
        let image = Image::from_encoded(Data::new_copy(&png)).expect("decode empty Slice PNG");
        assert_eq!((image.width(), image.height()), (62, 34));
        let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut pixel = [1u8; 4];
        assert!(image.read_pixels(&info, &mut pixel, 4, (31, 17), CachingHint::Allow));
        assert_eq!(pixel, [0, 0, 0, 0], "the Slice guide must contribute no pixels");
    }

    /// THE MODIFIER SNAPSHOT, stepped. `ExportJob` documents its overlay map as a
    /// snapshot rather than a live borrow, because a node export's `base` matrix
    /// was computed THROUGH the overlays at start — so a job that re-read the live
    /// map would paint a gesture's later position against an earlier matrix, and
    /// half the image would disagree with the other half.
    ///
    /// Every other resumable test drives `export_region`, which hands the job an
    /// EMPTY `Modifiers` by construction, so nothing was stepping the snapshot at
    /// all. This drives the node starter, which takes the live map.
    ///
    /// The moved node is a CHILD of the exported frame, deliberately: translating
    /// the exported root itself moves its own export bounds with it, so the image
    /// is identical either way and the test would prove nothing. The `assert_ne!`
    /// is what makes the equality a claim — the two overlay positions must be
    /// tellable apart in the bytes before "it painted the snapshot" means anything.
    #[test]
    fn a_modifier_moved_between_two_steps_does_not_reach_the_job() {
        /// The overlay the export starts with, and the one a live read would find.
        const AT_START: (f32, f32) = (100.0, 100.0);
        const MOVED: (f32, f32) = (200.0, 200.0);

        let build = || -> Option<RenderState> {
            let (ctx, screen) = crate::platform::metal::offscreen_pair(SIZE, SIZE)?;
            let mut state = RenderState::new(ctx, screen, Viewport::default());
            crate::testing::configure_test_background(&mut state);
            let mut frame = solid_rect_shape(1, 0.0, 0.0, 300.0, 300.0, 0xFFFFFFFF);
            frame.kind = Kind::Frame;
            state.pool.upsert(frame);
            let mut child = solid_rect_shape(2, 10.0, 10.0, 50.0, 50.0, 0xFF0000FF);
            child.parent = 1;
            state.pool.upsert(child);
            Some(state)
        };
        let Some(mut reference) = build() else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };

        reference.set_modifier(2, AT_START.0, AT_START.1);
        let expected = export_node_bytes(&mut reference, 1, 1.0, EXPORT_FORMAT_PNG, 100, true);
        assert!(!expected.is_empty(), "the reference export produced no bytes");

        let mut control = build().expect("a state for the moved overlay");
        control.set_modifier(2, MOVED.0, MOVED.1);
        let moved = export_node_bytes(&mut control, 1, 1.0, EXPORT_FORMAT_PNG, 100, true);
        assert_ne!(
            moved, expected,
            "the two overlay positions must produce different bytes, or comparing \
             them proves nothing",
        );

        let mut stepped = build().expect("a state to step across the move");
        let clock = InstantClock::default();
        stepped.set_modifier(2, AT_START.0, AT_START.1);
        let request_id = stepped.begin_node_export(NodeExportRequest {
            node_id: 1,
            scale: 1.0,
            format: EXPORT_FORMAT_PNG,
            quality: 100,
            contents_only: true,
            time_s: 0.0,
        });
        assert_eq!(
            stepped.export_step(0.0, &clock),
            FrameType::Partial,
            "the job must still be in flight when the overlay moves",
        );

        // The gesture continues while the export runs — the live case the native
        // host and the engine's rAF loop both create.
        stepped.set_modifier(2, MOVED.0, MOVED.1);

        let mut steps = 1usize;
        while stepped.export_step(f64::INFINITY, &clock) != FrameType::Full {
            steps += 1;
            assert!(steps < 100_000, "export never completed");
        }
        assert_eq!(
            completed(stepped.take_export_outcome(request_id).expect("completed outcome")),
            expected,
            "the job must paint the overlays it snapshotted, not the live map",
        );
    }

    /// A small PNG of one solid colour — real ENCODED bytes, so registering it
    /// takes the `Image::from_encoded` path the export's asset pass runs.
    fn tiny_png(rgba: u32) -> Vec<u8> {
        let mut surface = skia_safe::surfaces::raster_n32_premul((8, 8)).expect("raster surface");
        surface.canvas().clear(Color::from_argb(
            (rgba & 0xff) as u8,
            ((rgba >> 24) & 0xff) as u8,
            ((rgba >> 16) & 0xff) as u8,
            ((rgba >> 8) & 0xff) as u8,
        ));
        encode_export(&surface.image_snapshot(), None, EXPORT_FORMAT_PNG, 100).expect("png bytes")
    }

    /// THE ASSET PASS IS ONE UNIT PER STEP PAST A SPENT DEADLINE — the same shape
    /// as the walk / text / paint units next door, and for a bigger reason than
    /// any of them: its unit is `ensure_cpu_source`, i.e. `Image::from_encoded`,
    /// the crate's only decode site at 60–326 ms per image. Unbudgeted, one step
    /// decodes the WHOLE referenced set, which on the web preview baker (encoded
    /// bytes registered, region export started with no `render()` in between) is
    /// every image in the workspace in a single macrotask on the main thread.
    ///
    /// The oracle is RESIDENCY, not a timer: `asset_cpu_source_retained` is
    /// exactly "this id has paid its decode", so the per-step delta IS the number
    /// of decodes that step performed. The instrument is the same one the sibling
    /// unit test uses — a budget with nothing to spend, so every deadline check is
    /// already past and everything a step does is by definition work past the
    /// deadline.
    ///
    /// TWO-SIDED, like the walk and paint units: a call always performs its first
    /// decode (the progress guarantee that makes the sweep converge) and stops
    /// after it, so the widest step must be exactly one — never more, and never
    /// zero while decodes remain.
    #[test]
    fn no_step_decodes_more_than_one_asset_past_a_spent_deadline() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);

        // Enough distinct images that the bound is crossed many times over, each
        // registered ENCODED (the decode-on-demand path the web host uses) and
        // each referenced by its own node so the export's walk collects them all.
        const ASSETS: u32 = 12;
        for i in 0..ASSETS {
            state.register_asset(i, tiny_png(0xFF000000 | (i << 8) | 0xFF));
            state.pool.upsert(Shape {
                id: 100 + i,
                parent: ROOT_PARENT,
                kind: Kind::Image,
                x: (i as f32) * 10.0,
                y: 0.0,
                w: 8.0,
                h: 8.0,
                image: Some(ImageRef { asset_id: i, fit: ImageFit::Fill, ..Default::default() }),
                ..Shape::default()
            });
        }
        let resident = |state: &RenderState| {
            state.export_queue.active().map_or(0, |(_, job)| {
                (0..ASSETS)
                    .filter(|i| job.assets.get(i).is_some_and(|entry| entry.cpu_source.is_some()))
                    .count()
            })
        };
        // NOTHING is decoded yet: no `render()` has run, which is precisely the
        // preview baker's sequence. Without this the test would measure a sweep
        // with nothing left to do.
        assert_eq!(resident(&state), 0, "no asset may be decoded before the export starts");

        let clock = InstantClock::default();
        let request_id = state.begin_region_export(RegionExportRequest {
            viewport_x: 0.0,
            viewport_y: 0.0,
            scale: 1.0,
            width: 256.0,
            height: 64.0,
            dpr: 1.0,
            background_rgb: 0x00fa_fafa,
        });

        let mut steps = 0usize;
        let mut widest_step_decodes = 0usize;
        let final_resident;
        loop {
            let before = resident(&state);
            let frame = state.export_step(0.0, &clock);
            steps += 1;
            assert!(steps < 100_000, "export never completed");
            if frame == FrameType::Full {
                final_resident = before;
                break;
            }
            let decoded = resident(&state) - before;
            assert!(
                decoded <= 1,
                "step {steps} decoded {decoded} assets past a spent deadline — the \
                 asset pass must yield after one, like every other export unit",
            );
            widest_step_decodes = widest_step_decodes.max(decoded);
        }

        assert!(!completed(state.take_export_outcome(request_id).expect("completed outcome")).is_empty(), "the export produced no bytes");
        // FIXTURE ADEQUACY + the other side of the bound: every asset got its
        // decode, one step at a time, so the sweep both converged and yielded.
        assert_eq!(final_resident, ASSETS as usize, "every referenced asset must decode");
        assert_eq!(
            widest_step_decodes, 1,
            "a step must complete its one decode before yielding, not stop inside it",
        );
        assert!(
            steps > ASSETS as usize,
            "with {ASSETS} assets and one decode per step the drain must take more \
             than {ASSETS} steps; took {steps}",
        );
    }

    #[test]
    fn no_spent_deadline_step_rescans_the_complete_export_asset_set() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);

        const ASSETS: u32 = EXPORT_WALK_POPS_PER_CHUNK as u32 + 32;
        const TEXTS: u32 = 32;
        let encoded = tiny_png(0x3366ccff);
        for index in 0..ASSETS {
            let asset_id = 10_000 + index;
            state.register_asset(asset_id, encoded.clone());
            state.pool.upsert(Shape {
                id: 20_000 + index,
                parent: ROOT_PARENT,
                kind: Kind::Image,
                w: 1.0,
                h: 1.0,
                image: Some(ImageRef {
                    asset_id,
                    fit: ImageFit::Fill,
                    ..Default::default()
                }),
                ..Shape::default()
            });
        }
        for index in 0..TEXTS {
            let mut text = text_shape(0.0, 0.0, 8.0, 8.0);
            text.id = 30_000 + index;
            state.pool.upsert(text);
        }

        let request_id = state.begin_region_export(RegionExportRequest {
            viewport_x: 0.0,
            viewport_y: 0.0,
            scale: 1.0,
            width: SIZE as f32,
            height: SIZE as f32,
            dpr: 1.0,
            background_rgb: 0x00fa_fafa,
        });
        let clock = InstantClock::default();
        let mut steps = 0usize;
        let mut widest_probe_step = 0usize;
        loop {
            state.assets.reset_export_snapshot_touches_for_test();
            let frame = state.export_step(0.0, &clock);
            steps += 1;
            assert!(steps < 100_000, "export never completed");
            if state.export_queue.active().is_some() {
                let probes = state.assets.export_snapshot_touches_for_test();
                assert!(
                    probes <= EXPORT_WALK_POPS_PER_CHUNK,
                    "one spent-deadline step probed {probes} export-local assets; \
                     the residency pass must not restart over the complete asset set",
                );
                widest_probe_step = widest_probe_step.max(probes);
            }
            if frame == FrameType::Full {
                break;
            }
        }

        assert!(widest_probe_step > 0, "fixture never exercised asset materialization");
        assert!(
            !completed(state.take_export_outcome(request_id).expect("completed outcome")).is_empty(),
            "the bounded export produced no bytes",
        );
    }

    /// A MALFORMED ASSET MUST NOT STALL THE DRAIN. The selected-snapshot cursor's
    /// progress guarantee is one decode per call, and a decode that FAILS is not
    /// progress: the entry can never become resident, so a cursor that let it
    /// consume the guaranteed slot would spend that slot on it again on every
    /// call, gate every asset sorted after it forever, and leave `export_step`
    /// reporting `Partial`
    /// for as long as anyone kept calling — falsifying the convergence its own doc
    /// promises "under ANY budget".
    ///
    /// The ORDER is the fixture: the malformed id sorts BEFORE the valid one, so
    /// the valid one is only ever reached by a cursor that declined to count the
    /// failure. Its sibling `an_export_converges_on_a_budget_with_nothing_to_spend`
    /// cannot see any of this — `mixed-1k` registers no assets at all.
    #[test]
    fn an_export_converges_past_an_asset_that_cannot_decode() {
        const MALFORMED: u32 = 0;
        const VALID: u32 = 1;

        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);

        // Valid header metadata (so admission reserves its decoded footprint),
        // but no IDAT/IEND payload, so only the actual decoder rejects it.
        let mut malformed = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR".to_vec();
        malformed.extend_from_slice(&8u32.to_be_bytes());
        malformed.extend_from_slice(&8u32.to_be_bytes());
        malformed.extend_from_slice(&[8, 6, 0, 0, 0]);
        state.register_asset(MALFORMED, malformed);
        state.register_asset(VALID, tiny_png(0x00FF00FF));
        for (node, asset) in [(100, MALFORMED), (101, VALID)] {
            state.pool.upsert(Shape {
                id: node,
                parent: ROOT_PARENT,
                kind: Kind::Image,
                x: (asset as f32) * 10.0,
                y: 0.0,
                w: 8.0,
                h: 8.0,
                image: Some(ImageRef { asset_id: asset, fit: ImageFit::Fill, ..Default::default() }),
                ..Shape::default()
            });
        }

        let clock = InstantClock::default();
        let request_id = state.begin_region_export(RegionExportRequest {
            viewport_x: 0.0,
            viewport_y: 0.0,
            scale: 1.0,
            width: 64.0,
            height: 32.0,
            dpr: 1.0,
            background_rgb: 0x00fa_fafa,
        });
        // Enough for resource-id metadata plus one 8×8 asset's preparation peak,
        // not two. The valid second asset can proceed only if the failed first
        // decode charged nothing before the cursor advanced.
        let peak = |encoded: usize| {
            encoded + 3 * 256 + 256 / 3 + 256 + std::mem::size_of::<crate::render::engine::assets::AssetEntry>()
        };
        let valid_len = tiny_png(0x00FF00FF).len();
        state
            .export_queue
            .active_mut()
            .expect("accepted export")
            .1
            .resource_snapshot_remaining_bytes = 2 * 128 + peak(valid_len) + 16;

        // A budget with nothing to spend, so every deadline check inside every
        // phase is already past — the instrument the sibling unit tests use, and
        // the one under which a stalled sweep never finishes.
        let mut steps = 0usize;
        let final_sources;
        loop {
            let sources = state.export_queue.active().map_or((false, false), |(_, job)| {
                (
                    job.assets.get(&MALFORMED).is_some_and(|entry| entry.cpu_source.is_some()),
                    job.assets.get(&VALID).is_some_and(|entry| entry.cpu_source.is_some()),
                )
            });
            if state.export_step(0.0, &clock) == FrameType::Full {
                final_sources = sources;
                break;
            }
            steps += 1;
            assert!(steps < 100_000, "the export never completed — the sweep stalled");
        }

        assert!(!completed(state.take_export_outcome(request_id).expect("completed outcome")).is_empty(), "the export produced no bytes");
        // FIXTURE ADEQUACY: the failure is still a failure (nothing quietly
        // "fixed" the malformed entry), and the asset behind it did get decoded —
        // which is the whole claim.
        assert!(
            !final_sources.0,
            "the malformed asset must still be undecodable, or the fixture proves nothing",
        );
        assert!(
            final_sources.1,
            "the valid asset behind the malformed one never decoded",
        );
    }

    /// Region previews default to JPEG and can opt into alpha. Node export
    /// retains its own format and quality.
    #[test]
    fn the_region_export_encodes_jpeg_and_the_node_export_still_honours_its_format() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        state.set_background(0x00ff_ffff, 0x00e0_e0e0, 0);
        state
            .pool
            .upsert(solid_rect_shape(7, 0.0, 0.0, 64.0, 64.0, 0xFF0000FF));

        let region = export_region_bytes(&mut state, RegionExportRequest {
            viewport_x: 0.0,
            viewport_y: 0.0,
            scale: 1.0,
            width: 64.0,
            height: 64.0,
            dpr: 1.0,
            background_rgb: 0x00ff_ffff,
        });
        // JPEG's SOI marker. PNG would start with the 0x89 'P' 'N' 'G' signature.
        assert_eq!(&region[..2], &[0xff, 0xd8], "region export must be JPEG");

        let request = state.begin_region_export_with_format(
            RegionExportRequest {
                viewport_x: 0.0,
                viewport_y: 0.0,
                scale: 1.0,
                width: 128.0,
                height: 64.0,
                dpr: 1.0,
                background_rgb: 0x00ff_ffff,
            },
            RegionExportFormat::TransparentPng,
        );
        let png_region = completed(drive_request(&mut state, request, f64::INFINITY));
        assert_eq!(&png_region[..4], b"\x89PNG");
        assert_eq!(opaque_pixel_count(&png_region), (64 * 64, 128, 64));

        let png = export_node_bytes(&mut state, 7, 1.0, EXPORT_FORMAT_PNG, 100, true);
        assert_eq!(&png[..4], b"\x89PNG", "node export must still honour PNG");
    }

    /// A self-contained export fixture, warmed like an editor session.
    fn bounded_scene_state() -> Option<RenderState> {
        use crate::testing::export_fixture::{scene, Flavor, FONT_BYTES, FONT_ID};
        let (ctx, screen) = crate::platform::metal::offscreen_pair(1600, 1000)?;
        let mut state = RenderState::new(
            ctx,
            screen,
            Viewport { surface_w: 1600.0, surface_h: 1000.0, ..Viewport::default() },
        );
        state.register_font(FONT_ID, FONT_ID, FONT_BYTES, 400, 0, 0);
        state.set_background(0x00fa_fafa, 0x00e0_e0e0, 0);
        assert_eq!(state.apply_deltas(&scene(Flavor::Offset)), 0, "bounded fixture applies");
        let clock = InstantClock::default();
        for _ in 0..8 {
            state.render(16.0, &clock);
        }
        Some(state)
    }

    /// THE BUDGET INVARIANT, stated in UNITS OF WORK rather than in milliseconds:
    /// no step overruns its budget by more than ONE indivisible unit.
    ///
    /// A unit is whatever a phase body refuses to split — one walk chunk
    /// ([`EXPORT_WALK_POPS_PER_CHUNK`] pops), one text layout
    /// ([`EXPORT_TEXT_LAYOUTS_PER_STEP`], the batch's progress guarantee, which past
    /// a spent deadline is also its ceiling), one paint slice
    /// ([`EXPORT_PAINT_ROOTS_PER_SLICE`] roots). The bound is therefore those
    /// constants and nothing else: retuning one retunes this test with it, and no
    /// number below was read off a run.
    ///
    /// The text phase is bounded TWICE because two different mechanisms hold it,
    /// and each fails on its own: the deadline gate bounds LAYOUTS, and the slice
    /// bounds CANDIDATES at [`MAX_TEXT_LAYOUTS_PER_FRAME`]. Assert only the second
    /// and a batch that stopped honouring its deadline entirely — running to the
    /// cap every step — is invisible.
    ///
    /// WHY THERE IS NO MILLISECOND CEILING HERE. "A step never exceeds its budget
    /// by more than N ms" needs a per-UNIT COST, and a unit's cost is a property of
    /// the document and the box, not of this code: a paint slice is microseconds of
    /// flat rects on one page, while a page authored as a single frame spends its
    /// whole ~35 ms paint in one unit (see `job.rs`'s divisibility note, where that
    /// figure comes from). A wall-clock ceiling would pin the fixture and
    /// the machine its number came from, which is a threshold that gets falsified
    /// rather than an invariant that holds.
    ///
    /// THE INSTRUMENT IS A BUDGET WITH NOTHING TO SPEND. Every deadline check
    /// inside every phase is then already past, so a step is exactly one
    /// `advance_export_phase` and EVERYTHING that advance does is by definition
    /// work done past the deadline. Each work counter's per-step delta IS the
    /// overrun, and each must fit inside its own unit. Under a positive budget the
    /// very same checks run; the extra work a step does there is what the budget
    /// paid for, which is not a bound this test can state without the per-unit cost
    /// it deliberately refuses to assume.
    ///
    /// The walk, paint and text-LAYOUT bounds are asserted TWO-SIDED — a step
    /// yields only after a FULL unit, so the largest delta must be exactly the
    /// constant, never less and never more. Only the text-CANDIDATE arm is
    /// one-sided, and for a reason no constant governs: how many hot or non-text
    /// candidates a batch sweeps past before it reaches one that owes a layout is a
    /// property of the document's walk order.
    #[test]
    fn no_step_advances_more_than_one_unit_of_work_past_a_spent_deadline() {
        // The bounded fixture has 896 roots and 128 distinct text IDs. The
        // adequacy assertions below require crossing every work unit.
        let Some(mut state) = bounded_scene_state() else {
            eprintln!("[skip] no Metal device");
            return;
        };
        let clock = InstantClock::default();
        let request_id = state.begin_region_export(RegionExportRequest {
            viewport_x: 480.0,
            viewport_y: 300.0,
            scale: 0.25,
            width: 960.0,
            height: 600.0,
            dpr: 1.0,
            background_rgb: 0x00fa_fafa,
        });

        let mut steps = 0usize;
        let (mut widest_chunk, mut widest_batch, mut widest_slice) = (0usize, 0usize, 0usize);
        let mut widest_layouts = 0usize;
        let mut final_counts = (0usize, 0usize, 0usize);
        loop {
            let before = state.export_queue.active().map(|(_, job)| {
                final_counts = (
                    job.resource_walk.visits(),
                    job.pending_text.len(),
                    job.roots.len(),
                );
                (
                    job.prepare_work_units,
                    job.laid_out_text,
                    job.subtree_text.len(),
                    job.painted_roots,
                )
            });
            let frame = state.export_step(0.0, &clock);
            steps += 1;
            assert!(steps < 100_000, "export never completed");
            if let (Some((work, text, laid_out, roots)), Some(job)) =
                (before, state.export_queue.active().map(|(_, job)| job))
            {
                let (chunk, batch, layouts, slice) = (
                    job.prepare_work_units - work,
                    job.laid_out_text - text,
                    job.subtree_text.len() - laid_out,
                    job.painted_roots - roots,
                );
                assert!(
                    chunk <= EXPORT_WALK_POPS_PER_CHUNK,
                    "step {steps} inspected {chunk} work items past a spent deadline, \
                     over the EXPORT_WALK_POPS_PER_CHUNK of {EXPORT_WALK_POPS_PER_CHUNK}",
                );
                // THE TEXT UNIT is `layouts`: the batch's gate fires the moment it
                // reaches EXPORT_TEXT_LAYOUTS_PER_STEP, so that is the arm carrying
                // the DEADLINE, and it is the mutation-verified one — removing only
                // the gate makes it report 64 layouts in one step.
                //
                // `batch` states the queue-consumption unit (a step consumes at
                // most one slice) and is NOT an independent guard on the slice cap:
                // unbinding the slice alone leaves it passing, because past a spent
                // deadline `consumed` freezes at the first deferred candidate and
                // an unbounded slice consumes as little as a bounded one. It is
                // falsified only by the COMBINED defect — slice cap and deadline
                // both gone — where the layout arm catches it as well.
                //
                // `layouts` counts DISTINCT ids (`subtree_text` is a map), not
                // layout calls. `pending_text` can hold the same id twice, since the
                // walk pushes an `instance_variant` once per referencing instance,
                // so a defect laying one id out repeatedly inside a single batch
                // would under-report here. Immaterial at a guarantee of one — the
                // first layout already trips the assertion.
                assert!(
                    layouts <= EXPORT_TEXT_LAYOUTS_PER_STEP as usize,
                    "step {steps} laid out {layouts} text nodes past a spent deadline, \
                     over the EXPORT_TEXT_LAYOUTS_PER_STEP of {EXPORT_TEXT_LAYOUTS_PER_STEP}",
                );
                assert!(
                    batch <= MAX_TEXT_LAYOUTS_PER_FRAME as usize,
                    "step {steps} consumed {batch} text candidates past a spent deadline, \
                     over the MAX_TEXT_LAYOUTS_PER_FRAME of {MAX_TEXT_LAYOUTS_PER_FRAME}",
                );
                assert!(
                    slice <= EXPORT_PAINT_ROOTS_PER_SLICE,
                    "step {steps} painted {slice} roots past a spent deadline, \
                     over the EXPORT_PAINT_ROOTS_PER_SLICE of {EXPORT_PAINT_ROOTS_PER_SLICE}",
                );
                widest_chunk = widest_chunk.max(chunk);
                widest_batch = widest_batch.max(batch);
                widest_layouts = widest_layouts.max(layouts);
                widest_slice = widest_slice.max(slice);
            }
            if frame == FrameType::Full {
                break;
            }
        }

        let (pops, candidates, roots) = final_counts;
        assert!(!completed(state.take_export_outcome(request_id).expect("completed outcome")).is_empty(), "the export produced no bytes");

        // FIXTURE ADEQUACY: each unit must have been crossed more than once, or the
        // bound it carries was never tested.
        assert!(
            pops > EXPORT_WALK_POPS_PER_CHUNK
                && candidates > MAX_TEXT_LAYOUTS_PER_FRAME as usize
                && roots > EXPORT_PAINT_ROOTS_PER_SLICE,
            "the fixture must exercise every unit: {pops} pops, {candidates} text \
             candidates, {roots} roots against chunk sizes \
             {EXPORT_WALK_POPS_PER_CHUNK} / {MAX_TEXT_LAYOUTS_PER_FRAME} / \
             {EXPORT_PAINT_ROOTS_PER_SLICE}",
        );
        // The preparation deadline charges resolver and occurrence cursor work,
        // not just entered nodes. Node-count adequacy above remains independent.
        // A step yields only AFTER a full unit, so the widest one is the unit
        // itself — a smaller figure would mean a phase gave up mid-unit and paid
        // for a resume it did not need.
        assert_eq!(
            widest_chunk, EXPORT_WALK_POPS_PER_CHUNK,
            "the walk must yield on a full chunk, not inside one",
        );
        assert_eq!(
            widest_slice, EXPORT_PAINT_ROOTS_PER_SLICE,
            "the paint must yield on a full slice, not inside one",
        );
        assert_eq!(
            widest_layouts, EXPORT_TEXT_LAYOUTS_PER_STEP as usize,
            "a text batch must lay out its progress guarantee and then stop",
        );
        // The candidate arm gets no two-sided twin: how many HOT or non-text
        // candidates a batch sweeps past before it reaches one that owes a layout
        // is a property of the document's walk order, not of any constant here.
        // These are maxima taken over DIFFERENT steps, so this is not "a batch
        // consumes what it lays out" — with `widest_layouts` pinned just above it
        // says only that the text drain ran at all, which is what keeps the
        // candidate assertion inside the loop from having been vacuous.
        assert!(widest_batch >= widest_layouts, "the text drain consumed no candidates");
    }

    /// Two root rects of different sizes, so exporting each one produces
    /// unmistakably different bytes — the oracle every queue test below compares
    /// against.
    fn two_rect_state() -> Option<RenderState> {
        let (ctx, screen) = crate::platform::metal::offscreen_pair(SIZE, SIZE)?;
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        state
            .pool
            .upsert(solid_rect_shape(1, 0.0, 0.0, 32.0, 32.0, 0xFF0000FF));
        state
            .pool
            .upsert(solid_rect_shape(2, 0.0, 0.0, 64.0, 64.0, 0x00FF00FF));
        Some(state)
    }

    /// TWO REQUESTS, TWO EXPORTS. Both callers get the bytes of the node THEY
    /// asked for — the second waits for the first rather than displacing it.
    ///
    /// The oracle is each request's output WITH THE SLOT TO ITSELF, so one
    /// assertion covers both halves of the claim: that the request ran at all,
    /// and that it ran as if nothing else had (a queued job inheriting any part
    /// of its predecessor's continuation — surface, `painted_roots`, `cleared`,
    /// `roots` — changes the image). The `assert_ne!` is what makes that
    /// comparison mean anything: the two requests must be tellable apart first.
    ///
    /// Before the queue moved into render-core this was a HOST concern, written
    /// twice: the wasm channel chained its requests in TypeScript and the native
    /// host superseded, so one interface had two behaviours.
    #[test]
    fn a_second_export_waits_for_the_first_rather_than_displacing_it() {
        let Some(mut state) = two_rect_state() else {
            eprintln!(
                "a_second_export_waits_for_the_first_rather_than_displacing_it: no \
                 system-default Metal device available; skipping"
            );
            return;
        };
        let alone_1 = export_node_bytes(&mut state, 1, 1.0, EXPORT_FORMAT_PNG, 100, true);
        let alone_2 = export_node_bytes(&mut state, 2, 1.0, EXPORT_FORMAT_PNG, 100, true);
        assert!(
            !alone_1.is_empty() && !alone_2.is_empty(),
            "both nodes must export on their own, or the oracle is empty",
        );
        assert_ne!(
            alone_1, alone_2,
            "the two requests must produce different bytes, or comparing them proves nothing",
        );

        let first_id = state.begin_node_export(NodeExportRequest { node_id: 1, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true, time_s: 0.0 });
        let second_id = state.begin_node_export(NodeExportRequest { node_id: 2, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true, time_s: 0.0 });

        let first = completed(drive_request(&mut state, first_id, f64::INFINITY));
        let second = completed(drive_request(&mut state, second_id, f64::INFINITY));

        assert_eq!(
            first, alone_1,
            "the first caller was displaced by the request behind it",
        );
        assert_eq!(
            second, alone_2,
            "the second request must run after the first, and inherit nothing from it",
        );
    }

    /// A REJECTED REQUEST STILL OWNS A TURN. Its explicit outcome is observable
    /// after the export ahead of it completes, never instead of that outcome.
    ///
    /// Both halves matter. Answering it out of turn would hand this caller the
    /// other export's bytes, and it would write them to a file; never answering
    /// it at all would park a caller on a turn that can no longer come.
    #[test]
    fn a_rejected_request_takes_its_turn_without_displacing_the_running_export() {
        let Some(mut state) = two_rect_state() else {
            eprintln!(
                "a_rejected_request_takes_its_turn_without_displacing_the_running_export: \
                 no system-default Metal device available; skipping"
            );
            return;
        };
        let clock = InstantClock::default();
        let alone_1 = export_node_bytes(&mut state, 1, 1.0, EXPORT_FORMAT_PNG, 100, true);
        assert!(!alone_1.is_empty(), "the oracle export produced no bytes");

        let first_id = state.begin_node_export(NodeExportRequest { node_id: 1, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true, time_s: 0.0 });
        // Leave it IN FLIGHT: a zero budget still advances once — every step makes
        // progress before it checks the clock — and then yields.
        assert_eq!(state.export_step(0.0, &clock), FrameType::Partial);
        // A non-positive scale is rejected before anything is allocated.
        let rejected_id = state.begin_node_export(NodeExportRequest { node_id: 2, scale: 0.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true, time_s: 0.0 });

        assert_eq!(
            completed(drive_request(&mut state, first_id, f64::INFINITY)),
            alone_1,
            "a rejected request must not disturb the export it queued behind",
        );
        assert!(
            drive_request(&mut state, rejected_id, f64::INFINITY) == ExportOutcome::Rejected,
            "a rejected request must have an explicit outcome",
        );
    }

    /// A resource mutation cannot change or cancel either accepted request.
    #[test]
    fn a_resource_mutation_does_not_cancel_an_active_or_queued_export() {
        let Some(mut state) = two_rect_state() else {
            eprintln!(
                "a_resource_mutation_does_not_cancel_an_active_or_queued_export: \
                 no system-default Metal device available; skipping"
            );
            return;
        };
        let clock = InstantClock::default();
        let alone_2 = export_node_bytes(&mut state, 2, 1.0, EXPORT_FORMAT_PNG, 100, true);
        assert!(!alone_2.is_empty(), "the oracle export produced no bytes");

        let first_id = state.begin_node_export(NodeExportRequest { node_id: 1, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true, time_s: 0.0 });
        let second_id = state.begin_node_export(NodeExportRequest { node_id: 2, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true, time_s: 0.0 });
        assert_eq!(
            state.export_step(0.0, &clock),
            FrameType::Partial,
            "the first job must still be in flight when the store moves",
        );

        state.register_asset(9, tiny_png(0xFF0000FF));

        assert!(
            matches!(drive_request(&mut state, first_id, f64::INFINITY), ExportOutcome::Completed(_)),
            "the active export keeps its acceptance-time resources",
        );
        assert_eq!(
            completed(drive_request(&mut state, second_id, f64::INFINITY)),
            alone_2,
            "the queued request kept its turn and acceptance-time resources",
        );
    }

    #[test]
    fn each_node_request_renders_the_shape_revision_visible_when_it_was_accepted() {
        let Some(mut reference) = two_rect_state() else {
            eprintln!(
                "each_node_request_renders_the_shape_revision_visible_when_it_was_accepted: \
                 no system-default Metal device available; skipping"
            );
            return;
        };
        let expected = export_node_bytes(&mut reference, 1, 1.0, EXPORT_FORMAT_PNG, 100, true);

        let mut state = two_rect_state().expect("second Metal state");
        let old_id = state.begin_node_export(NodeExportRequest {
            node_id: 1,
            scale: 1.0,
            format: EXPORT_FORMAT_PNG,
            quality: 100,
            contents_only: true,
            time_s: 0.0,
        });
        state
            .pool
            .upsert(solid_rect_shape(1, 0.0, 0.0, 96.0, 48.0, 0x0000FFFF));
        let new_id = state.begin_node_export(NodeExportRequest {
            node_id: 1,
            scale: 1.0,
            format: EXPORT_FORMAT_PNG,
            quality: 100,
            contents_only: true,
            time_s: 0.0,
        });

        assert_eq!(completed(drive_request(&mut state, old_id, 0.0)), expected);
        let newer = completed(drive_request(&mut state, new_id, f64::INFINITY));
        assert_ne!(newer, expected, "the later request must select the later revision");
        assert_eq!(state.take_export_outcome(old_id), None);
    }

    #[test]
    fn removing_a_node_after_acceptance_does_not_remove_it_from_the_export() {
        let Some(mut reference) = two_rect_state() else {
            eprintln!(
                "removing_a_node_after_acceptance_does_not_remove_it_from_the_export: \
                 no system-default Metal device available; skipping"
            );
            return;
        };
        let expected = export_node_bytes(&mut reference, 1, 1.0, EXPORT_FORMAT_PNG, 100, true);
        let mut state = two_rect_state().expect("second Metal state");
        let id = state.begin_node_export(NodeExportRequest {
            node_id: 1, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true,
            time_s: 0.0,
        });
        state.pool.remove(1);
        assert_eq!(completed(drive_request(&mut state, id, 0.0)), expected);
    }

    #[test]
    fn a_queued_node_removed_before_start_still_exports_its_accepted_revision() {
        let Some(mut reference) = two_rect_state() else {
            eprintln!(
                "a_queued_node_removed_before_start_still_exports_its_accepted_revision: \
                 no system-default Metal device available; skipping"
            );
            return;
        };
        let expected = export_node_bytes(&mut reference, 2, 1.0, EXPORT_FORMAT_PNG, 100, true);
        let mut state = two_rect_state().expect("second Metal state");
        let first = state.begin_node_export(NodeExportRequest {
            node_id: 1, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true,
            time_s: 0.0,
        });
        let queued = state.begin_node_export(NodeExportRequest {
            node_id: 2, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true,
            time_s: 0.0,
        });
        state.pool.remove(2);
        assert!(state.pool.get(2).is_none(), "fixture removal must change the live pool");
        assert!(matches!(drive_request(&mut state, first, f64::INFINITY), ExportOutcome::Completed(_)));
        assert_eq!(completed(drive_request(&mut state, queued, 0.0)), expected);
    }

    #[test]
    fn request_ids_cancel_only_the_addressed_queued_or_active_export() {
        let Some(mut state) = two_rect_state() else {
            eprintln!(
                "request_ids_cancel_only_the_addressed_queued_or_active_export: \
                 no system-default Metal device available; skipping"
            );
            return;
        };
        let request = |node_id| NodeExportRequest {
            node_id,
            scale: 1.0,
            format: EXPORT_FORMAT_PNG,
            quality: 100,
            contents_only: true,
            time_s: 0.0,
        };
        let active = state.begin_node_export(request(1));
        let cancelled_queued = state.begin_node_export(request(2));
        let kept = state.begin_node_export(request(2));
        assert!(state.cancel_export(cancelled_queued));
        assert_eq!(state.export_status(active), ExportStatus::Active);
        assert_eq!(state.export_status(kept), ExportStatus::Queued);
        assert_eq!(state.take_export_outcome(cancelled_queued), Some(ExportOutcome::Cancelled));

        assert!(state.cancel_export(active));
        assert_eq!(state.take_export_outcome(active), Some(ExportOutcome::Cancelled));
        assert!(!completed(drive_request(&mut state, kept, f64::INFINITY)).is_empty());
        assert!(!state.cancel_export(active));
        assert!(!state.cancel_export(u32::MAX - 11));
    }

    #[test]
    fn rejected_requests_have_explicit_outcomes() {
        let Some(mut state) = two_rect_state() else {
            eprintln!(
                "rejected_requests_have_explicit_outcomes: no system-default Metal device \
                 available; skipping"
            );
            return;
        };
        let id = state.begin_node_export(NodeExportRequest {
            node_id: 1,
            scale: 0.0,
            format: EXPORT_FORMAT_PNG,
            quality: 100,
            contents_only: true,
            time_s: 0.0,
        });
        assert_eq!(state.export_status(id), ExportStatus::Rejected);
        assert_eq!(state.take_export_outcome(id), Some(ExportOutcome::Rejected));
        assert_eq!(state.export_status(id), ExportStatus::Unknown);
    }

    #[test]
    fn definitely_over_cap_node_framing_rejects_its_turn_and_preserves_the_queue() {
        let Some(mut state) = two_rect_state() else {
            eprintln!(
                "definitely_over_cap_node_framing_rejects_its_turn_and_preserves_the_queue: no \
                 system-default Metal device available; skipping"
            );
            return;
        };
        state
            .pool
            .upsert(solid_rect_shape(3, 0.0, 0.0, 5000.0, 20.0, 0x00FF00FF));
        let request = |node_id| NodeExportRequest {
            node_id,
            scale: 1.0,
            format: EXPORT_FORMAT_PNG,
            quality: 100,
            contents_only: true,
            time_s: 0.0,
        };
        let first = state.begin_node_export(request(1));
        let over_cap = state.begin_node_export(request(3));
        let last = state.begin_node_export(request(2));

        assert_eq!(state.export_status(first), ExportStatus::Active);
        assert_eq!(state.export_status(over_cap), ExportStatus::Queued);
        assert_eq!(state.export_status(last), ExportStatus::Queued);
        assert!(matches!(
            drive_request(&mut state, first, f64::INFINITY),
            ExportOutcome::Completed(_)
        ));
        assert_eq!(
            drive_request(&mut state, over_cap, f64::INFINITY),
            ExportOutcome::Rejected,
            "authored bounds already beyond the cap must reject before Prepare"
        );
        assert!(matches!(
            drive_request(&mut state, last, f64::INFINITY),
            ExportOutcome::Completed(_)
        ));
    }

    #[test]
    fn certainly_invalid_node_geometry_rejects_before_any_export_surface_allocation() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "certainly_invalid_node_geometry_rejects_before_any_export_surface_allocation: \
                 no system-default Metal device available; skipping"
            );
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);

        for (id, w, h, scale) in [
            (10, 0.0, 20.0, 1.0),
            (11, f32::NAN, 20.0, 1.0),
            (12, 5000.0, 20.0, 1.0),
            (13, 20.0, 20.0, f32::NAN),
        ] {
            state
                .pool
                .upsert(solid_rect_shape(id, 0.0, 0.0, w, h, 0xFF0000FF));
            crate::render::engine::reset_render_target_allocation_count();
            let request = state.begin_node_export(NodeExportRequest {
                node_id: id,
                scale,
                format: EXPORT_FORMAT_PNG,
                quality: 100,
                contents_only: true,
                time_s: 0.0,
            });
            assert_eq!(
                state.export_status(request),
                ExportStatus::Rejected,
                "case id={id} must reject synchronously when its turn starts"
            );
            assert_eq!(
                state.take_export_outcome(request),
                Some(ExportOutcome::Rejected)
            );
            assert_eq!(
                crate::render::engine::render_target_allocation_count(),
                0,
                "case id={id} must reject before allocating or preparing"
            );
        }
    }

    #[test]
    fn an_asset_replacement_after_acceptance_does_not_change_exported_bytes() {
        let build = || {
            let (ctx, screen) = crate::platform::metal::offscreen_pair(SIZE, SIZE)?;
            let mut state = RenderState::new(ctx, screen, Viewport::default());
            crate::testing::configure_test_background(&mut state);
            state.pool.upsert(Shape {
                id: 1,
                parent: ROOT_PARENT,
                kind: Kind::Image,
                w: 32.0,
                h: 32.0,
                image: Some(ImageRef { asset_id: 7, fit: ImageFit::Fill, ..Default::default() }),
                ..Shape::default()
            });
            Some(state)
        };
        let Some(mut reference) = build() else {
            eprintln!(
                "an_asset_replacement_after_acceptance_does_not_change_exported_bytes: \
                 no system-default Metal device available; skipping"
            );
            return;
        };
        reference.register_asset_rgba(7, [255, 0, 0, 255].repeat(4), 2, 2);
        let expected = export_node_bytes(&mut reference, 1, 1.0, EXPORT_FORMAT_PNG, 100, true);

        let mut state = build().expect("second Metal state");
        state.register_asset_rgba(7, [255, 0, 0, 255].repeat(4), 2, 2);
        let id = state.begin_node_export(NodeExportRequest {
            node_id: 1,
            scale: 1.0,
            format: EXPORT_FORMAT_PNG,
            quality: 100,
            contents_only: true,
            time_s: 0.0,
        });
        state.register_asset_rgba(7, [0, 255, 0, 255].repeat(4), 2, 2);

        assert_eq!(completed(drive_request(&mut state, id, 0.0)), expected);
    }

    #[test]
    fn a_queued_text_export_uses_accepted_font_registration() {
        let build = || {
            let (ctx, screen) = crate::platform::metal::offscreen_pair(SIZE, SIZE)?;
            let mut state = RenderState::new(ctx, screen, Viewport::default());
            crate::testing::configure_test_background(&mut state);
            state.pool.upsert(solid_rect_shape(1, 0.0, 0.0, 32.0, 32.0, 0xFF0000FF));
            let mut text = text_shape(0.0, 0.0, 300.0, 40.0);
            text.id = 2;
            text.text.as_mut().expect("text data").paragraphs[0].spans[0].font_id = 7;
            text.text.as_mut().expect("text data").paragraphs[0].spans[0].font_alias =
                "7-400-normal".into();
            text.text.as_mut().expect("text data").paragraphs[0].spans[0].text =
                "Accepted text".into();
            state.pool.upsert(text);
            state.register_font(
                7,
                7,
                include_bytes!("../../../text/text_fonts/Inter-Regular.ttf"),
                400,
                0,
                0,
            );
            Some(state)
        };
        let Some(mut reference) = build() else {
            eprintln!(
                "a_queued_text_export_uses_accepted_font_registration: no \
                 system-default Metal device available; skipping"
            );
            return;
        };
        let expected = export_node_bytes(&mut reference, 2, 1.0, EXPORT_FORMAT_PNG, 100, true);
        let replacement_bytes =
            include_bytes!("../../../../../client/product/src/assets/fonts/InterVariable-Bold.ttf");
        let mut live_reference = build().expect("second Metal state");
        live_reference.register_font(7, 7, replacement_bytes, 400, 0, 0);
        let live = export_node_bytes(&mut live_reference, 2, 1.0, EXPORT_FORMAT_PNG, 100, true);
        assert_ne!(expected, live, "the replacement font must change encoded output");

        let mut state = build().expect("third Metal state");
        let first = state.begin_node_export(NodeExportRequest {
            node_id: 1, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true,
            time_s: 0.0,
        });
        let queued = state.begin_node_export(NodeExportRequest {
            node_id: 2, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true,
            time_s: 0.0,
        });
        state.register_font(7, 7, replacement_bytes, 400, 0, 0);

        assert!(matches!(drive_request(&mut state, first, f64::INFINITY), ExportOutcome::Completed(_)));
        assert_eq!(completed(drive_request(&mut state, queued, 0.0)), expected);
    }

    #[test]
    fn terminal_export_paths_release_retained_resource_payloads() {
        use std::sync::Arc;
        use crate::render::engine::resources::FontKey;

        fn retained_payloads(state: &mut RenderState) -> (
            std::sync::Weak<crate::render::engine::resources::AssetRegistration>,
            std::sync::Weak<crate::render::engine::resources::FontRegistration>,
        ) {
            state.register_asset(71, tiny_png(0xFF0000FF));
            let font_bytes = include_bytes!("../../../text/text_fonts/Inter-Regular.ttf");
            state.register_font(72, 72, font_bytes, 400, 0, 0);
            let asset = state.assets.live_registration(71).expect("asset registration").clone();
            let font = state
                .fonts
                .live_registration(FontKey::new(72, 400, 0))
                .expect("font registration")
                .clone();
            let weak = (Arc::downgrade(&asset), Arc::downgrade(&font));
            drop(asset);
            drop(font);
            weak
        }

        fn mutate_payloads(state: &mut RenderState) {
            state.register_asset(71, tiny_png(0x00FF00FF));
            state.register_font(
                72,
                72,
                include_bytes!("../../../text/text_fonts/Inter-Regular.ttf"),
                400,
                0,
                1,
            );
        }

        let Some(mut completed_state) = two_rect_state() else {
            eprintln!("terminal_export_paths_release_retained_resource_payloads: no Metal device; skipping");
            return;
        };
        let completed_weak = retained_payloads(&mut completed_state);
        let completed_id = completed_state.begin_node_export(NodeExportRequest {
            node_id: 1, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true,
            time_s: 0.0,
        });
        mutate_payloads(&mut completed_state);
        assert!(completed_weak.0.upgrade().is_some() && completed_weak.1.upgrade().is_some());
        assert!(matches!(drive_request(&mut completed_state, completed_id, f64::INFINITY), ExportOutcome::Completed(_)));
        assert!(completed_weak.0.upgrade().is_none() && completed_weak.1.upgrade().is_none());

        let mut cancel_state = two_rect_state().expect("second Metal state");
        let cancel_weak = retained_payloads(&mut cancel_state);
        let first = cancel_state.begin_node_export(NodeExportRequest {
            node_id: 1, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true,
            time_s: 0.0,
        });
        let second = cancel_state.begin_node_export(NodeExportRequest {
            node_id: 2, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true,
            time_s: 0.0,
        });
        mutate_payloads(&mut cancel_state);
        assert!(cancel_state.cancel_export(second));
        assert!(cancel_weak.0.upgrade().is_some() && cancel_weak.1.upgrade().is_some());
        assert!(cancel_state.cancel_export(first));
        assert!(cancel_weak.0.upgrade().is_none() && cancel_weak.1.upgrade().is_none());

        let mut rejected_state = two_rect_state().expect("third Metal state");
        let rejected_weak = retained_payloads(&mut rejected_state);
        let active = rejected_state.begin_node_export(NodeExportRequest {
            node_id: 1, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true,
            time_s: 0.0,
        });
        let rejected = rejected_state.begin_node_export(NodeExportRequest {
            node_id: 2, scale: 0.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true,
            time_s: 0.0,
        });
        mutate_payloads(&mut rejected_state);
        assert!(matches!(drive_request(&mut rejected_state, active, f64::INFINITY), ExportOutcome::Completed(_)));
        assert_eq!(rejected_state.take_export_outcome(rejected), Some(ExportOutcome::Rejected));
        assert!(rejected_weak.0.upgrade().is_none() && rejected_weak.1.upgrade().is_none());

        let mut failed_state = two_rect_state().expect("fourth Metal state");
        let failed_weak = retained_payloads(&mut failed_state);
        let failed = failed_state.begin_node_export(NodeExportRequest {
            node_id: 1, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true,
            time_s: 0.0,
        });
        mutate_payloads(&mut failed_state);
        let (id, mut job) = failed_state.export_queue.take_active().expect("active job");
        job.phase = super::job::ExportPhase::Done;
        job.bytes = None;
        failed_state.export_queue.restore_active(id, job);
        assert_eq!(failed_state.export_step(f64::INFINITY, &InstantClock::default()), FrameType::Full);
        assert_eq!(failed_state.take_export_outcome(failed), Some(ExportOutcome::Failed));
        assert!(failed_weak.0.upgrade().is_none() && failed_weak.1.upgrade().is_none());
    }

    #[test]
    fn a_region_export_keeps_root_paint_order_from_acceptance() {
        let build = || {
            let (ctx, screen) = crate::platform::metal::offscreen_pair(SIZE, SIZE)?;
            let mut state = RenderState::new(ctx, screen, Viewport::default());
            crate::testing::configure_test_background(&mut state);
            state.pool.upsert(solid_rect_shape(1, 0.0, 0.0, 64.0, 64.0, 0xFF0000FF));
            state.pool.upsert(solid_rect_shape(2, 0.0, 0.0, 64.0, 64.0, 0x0000FFFF));
            Some(state)
        };
        let Some(mut reference) = build() else {
            eprintln!("a_region_export_keeps_root_paint_order_from_acceptance: no Metal device; skipping");
            return;
        };
        let request = RegionExportRequest {
            viewport_x: 0.0, viewport_y: 0.0, scale: 1.0, width: 64.0, height: 64.0,
            dpr: 1.0, background_rgb: 0x00FF_FFFF,
        };
        let expected = export_region_bytes(&mut reference, request);
        let mut live_reference = build().expect("second Metal state");
        assert!(live_reference.pool.reorder_children(ROOT_PARENT, &[2, 1]).is_some());
        let live = export_region_bytes(&mut live_reference, request);
        assert_ne!(expected, live, "the root order must change encoded output");

        let mut state = build().expect("third Metal state");
        let first = state.begin_node_export(NodeExportRequest {
            node_id: 1, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true,
            time_s: 0.0,
        });
        let id = state.begin_region_export(request);
        assert!(state.pool.reorder_children(ROOT_PARENT, &[2, 1]).is_some());
        assert!(matches!(drive_request(&mut state, first, f64::INFINITY), ExportOutcome::Completed(_)));
        assert_eq!(completed(drive_request(&mut state, id, 0.0)), expected);
    }

    #[test]
    fn a_region_export_keeps_nested_sibling_paint_order_from_acceptance() {
        let build = || {
            let (ctx, screen) = crate::platform::metal::offscreen_pair(SIZE, SIZE)?;
            let mut state = RenderState::new(ctx, screen, Viewport::default());
            crate::testing::configure_test_background(&mut state);
            state.pool.upsert(Shape { id: 1, parent: ROOT_PARENT, kind: Kind::Frame, w: 64.0, h: 64.0, ..Shape::default() });
            let mut red = solid_rect_shape(2, 0.0, 0.0, 64.0, 64.0, 0xFF0000FF);
            red.parent = 1;
            state.pool.upsert(red);
            let mut blue = solid_rect_shape(3, 0.0, 0.0, 64.0, 64.0, 0x0000FFFF);
            blue.parent = 1;
            state.pool.upsert(blue);
            Some(state)
        };
        let Some(mut reference) = build() else {
            eprintln!("a_region_export_keeps_nested_sibling_paint_order_from_acceptance: no Metal device; skipping");
            return;
        };
        let request = RegionExportRequest {
            viewport_x: 0.0, viewport_y: 0.0, scale: 1.0, width: 64.0, height: 64.0,
            dpr: 1.0, background_rgb: 0x00FF_FFFF,
        };
        let expected = export_region_bytes(&mut reference, request);
        let mut live_reference = build().expect("second Metal state");
        assert!(live_reference.pool.reorder_children(1, &[3, 2]).is_some());
        let live = export_region_bytes(&mut live_reference, request);
        assert_ne!(expected, live, "the sibling order must change encoded output");

        let mut state = build().expect("third Metal state");
        let id = state.begin_region_export(request);
        assert!(state.pool.reorder_children(1, &[3, 2]).is_some());
        assert_eq!(completed(drive_request(&mut state, id, 0.0)), expected);
    }

    #[test]
    fn bounded_interleaved_shape_edits_match_the_acceptance_time_reference() {
        for seed in 0u32..8 {
            let Some(mut reference) = two_rect_state() else {
                eprintln!(
                    "bounded_interleaved_shape_edits_match_the_acceptance_time_reference: \
                     no system-default Metal device available; skipping"
                );
                return;
            };
            for id in 3..80 {
                reference.pool.upsert(solid_rect_shape(
                    id,
                    ((id % 16) * 8) as f32,
                    ((id / 16) * 8) as f32,
                    6.0,
                    6.0,
                    0x202020FF,
                ));
            }
            let mut stepped = two_rect_state().expect("stepped Metal state");
            for id in 3..80 {
                stepped.pool.upsert(solid_rect_shape(
                    id,
                    ((id % 16) * 8) as f32,
                    ((id / 16) * 8) as f32,
                    6.0,
                    6.0,
                    0x202020FF,
                ));
            }
            let request = RegionExportRequest {
                viewport_x: 0.0,
                viewport_y: 0.0,
                scale: 1.0,
                width: 160.0,
                height: 80.0,
                dpr: 1.0,
                background_rgb: 0x00fa_fafa,
            };
            let reference_id = reference.begin_region_export(request);
            let expected = completed(drive_request(&mut reference, reference_id, f64::INFINITY));
            let stepped_id = stepped.begin_region_export(request);
            let clock = InstantClock::default();
            let mut value = seed.wrapping_add(1);
            let mut steps = 0usize;
            loop {
                let frame = stepped.export_step(0.0, &clock);
                steps += 1;
                if frame == FrameType::Full {
                    break;
                }
                value = value.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let id = 3 + value % 77;
                match value % 3 {
                    0 => {
                        let mut shape = solid_rect_shape(id, (value % 90) as f32, 4.0, 6.0, 6.0, 0xFF00FFFF);
                        shape.parent = if value & 8 == 0 { ROOT_PARENT } else { 1 };
                        stepped.pool.upsert(shape);
                    }
                    1 => { stepped.pool.remove(id); }
                    _ => {
                        let mut shape = stepped.pool.get(id).cloned().unwrap_or_else(|| solid_rect_shape(id, 2.0, 2.0, 6.0, 6.0, 0x00FFFFFF));
                        shape.parent = if shape.parent == ROOT_PARENT { 1 } else { ROOT_PARENT };
                        stepped.pool.upsert(shape);
                    }
                }
                assert!(steps < 20_000, "seed {seed} did not converge");
            }
            let actual = completed(stepped.take_export_outcome(stepped_id).expect("stepped outcome"));
            assert_eq!(actual, expected, "seed {seed} changed acceptance-time bytes");
        }
    }

    #[test]
    fn fractional_slice_crop_does_not_leak_the_ceil_pixel_outside_its_boundary() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        state.pool.upsert(solid_rect_shape(1, 0.0, 0.0, 10.1, 4.1, 0xFF0000FF));
        state.pool.upsert(solid_rect_shape(2, 10.2, 0.0, 2.0, 4.1, 0x0000FFFF));
        state.pool.upsert(Shape {
            id: 9, parent: ROOT_PARENT, kind: Kind::Slice, w: 10.1, h: 4.1,
            ..Shape::default()
        });

        for format in [EXPORT_FORMAT_PNG, EXPORT_FORMAT_JPEG] {
            let bytes = export_node_bytes(&mut state, 9, 2.0, format, 100, true);
            let image = Image::from_encoded(Data::new_copy(&bytes)).expect("decode Slice export");
            assert_eq!((image.width(), image.height()), (21, 9));
            let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
            let mut pixel = [0u8; 4];
            assert!(image.read_pixels(&info, &mut pixel, 4, (20, 4), CachingHint::Allow));
            assert!(pixel[0] >= pixel[2], "outside blue leaked into the ceil pixel: {pixel:?}");
        }
    }


    #[test]
    fn selection_export_fractional_adjacent_roots_share_one_surface_and_keep_parent_context() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            panic!("selection export regression requires a Metal device");
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        let mut parent = solid_rect_shape(10, 100.0, 200.0, 100.0, 1896.6, 0x00ff00ff);
        parent.kind = Kind::Frame;
        state.pool.upsert(parent);
        let mut a = solid_rect_shape(11, 0.0, 0.0, 100.0, 923.44, 0xff0000ff);
        a.parent = 10;
        state.pool.upsert(a);
        let mut b = solid_rect_shape(12, 0.0, 923.44, 100.0, 973.16, 0x0000ffff);
        b.parent = 10;
        state.pool.upsert(b);
        // A later unselected sibling covers both selected roots if selection leaks.
        let mut excluded = solid_rect_shape(13, 0.0, 0.0, 100.0, 1896.6, 0x00ff00ff);
        excluded.parent = 10;
        state.pool.upsert(excluded);
        let request = state.begin_selection_export(SelectionExportRequest {
            node_ids: vec![11, 12], scale: 1568.0 / 1896.6,
            format: EXPORT_FORMAT_PNG, quality: 100, contents_only: false,
        });
        let artifact = match drive_request(&mut state, request, f64::INFINITY) {
            ExportOutcome::Completed(artifact) => artifact,
            other => panic!("selection export failed: {other:?}"),
        };
        let [left, top, width, height] = artifact.node_geometry.expect("final union geometry");
        assert!(left > 0 && top > 0, "parent translation must survive in framing");
        let image = Image::from_encoded(Data::new_copy(&artifact.bytes)).unwrap();
        assert_eq!((image.width(), image.height()), (width, height));
        let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut pixel = [0u8; 4];
        assert!(image.read_pixels(&info, &mut pixel, 4, (width / 2, 10), CachingHint::Allow));
        assert_eq!(pixel, [255, 0, 0, 255]);
        assert!(image.read_pixels(&info, &mut pixel, 4, (width / 2, height - 10), CachingHint::Allow));
        assert_eq!(pixel, [0, 0, 255, 255]);
        // Compare the full native raster, including the shared fractional pixel,
        // with the same roots painted together by the established Node path.
        state.pool.remove(13);
        let mut reference_parent = state.pool.get(10).unwrap().clone();
        reference_parent.fills.clear();
        state.pool.upsert(reference_parent);
        let reference = export_node_bytes(&mut state, 10, 1568.0 / 1896.6, EXPORT_FORMAT_PNG, 100, false);
        assert_eq!(artifact.bytes, reference, "fractional boundary pixels must match a single native scene bake");
        let blocker = state.begin_node_export(NodeExportRequest { node_id: 11, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: false, time_s: 0.0 });
        let retained = state.begin_selection_export(SelectionExportRequest { node_ids: vec![11, 12], scale: 1568.0 / 1896.6, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: false });
        let mut changed = state.pool.get(11).unwrap().clone();
        changed.x = 300.0;
        state.pool.upsert(changed);
        assert_eq!(completed(drive_request(&mut state, retained, f64::INFINITY)), artifact.bytes, "queued selection keeps its accepted scene revision");
        state.take_export_outcome(blocker);
        let cancel = state.begin_selection_export(SelectionExportRequest {
            node_ids: vec![11, 12], scale: 1.0, format: EXPORT_FORMAT_PNG,
            quality: 100, contents_only: false,
        });
        assert!(state.cancel_export(cancel));
        assert_eq!(state.take_export_outcome(cancel), Some(ExportOutcome::Cancelled));
    }


    #[test]
    fn selection_export_keeps_independent_rotated_parents_and_node_contents_only_crops() {
        let (ctx, screen) = crate::platform::metal::offscreen_pair(SIZE, SIZE).expect("Metal regression requires device");
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        let mut parent = solid_rect_shape(10, 100.0, 200.0, 200.0, 200.0, 0);
        parent.kind = Kind::Frame;
        parent.rotation = 90.0;
        state.pool.upsert(parent);
        let mut a = solid_rect_shape(11, 20.0, 30.0, 100.0, 40.0, 0xff0000ff);
        a.parent = 10;
        state.pool.upsert(a);
        state.pool.upsert(solid_rect_shape(20, 400.0, 200.0, 100.0, 100.0, 0));
        let mut b = solid_rect_shape(21, 0.0, 0.0, 40.0, 100.0, 0x0000ffff);
        b.parent = 20;
        state.pool.upsert(b);
        // Overflow would appear in the gap without a per-root Node-equivalent crop.
        let mut overflow = solid_rect_shape(12, 0.0, -200.0, 100.0, 100.0, 0x00ff00ff);
        overflow.parent = 11;
        state.pool.upsert(overflow);
        let id = state.begin_selection_export(SelectionExportRequest { node_ids: vec![11, 21], scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: true });
        let artifact = match drive_request(&mut state, id, f64::INFINITY) { ExportOutcome::Completed(artifact) => artifact, other => panic!("{other:?}") };
        assert_eq!(artifact.node_geometry, Some([230, 200, 210, 120]));
        let image = Image::from_encoded(Data::new_copy(&artifact.bytes)).unwrap();
        let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut pixel = [0u8; 4];
        for (x, y, expected) in [(10, 30, [255, 0, 0, 255]), (180, 30, [0, 0, 255, 255]), (160, 30, [0, 0, 0, 0])] {
            assert!(image.read_pixels(&info, &mut pixel, 4, (x, y), CachingHint::Allow));
            assert_eq!(pixel, expected, "pixel ({x},{y})");
        }
    }

    #[test]
    fn selection_export_final_union_uses_its_prepared_text_ink() {
        let (ctx, screen) = crate::platform::metal::offscreen_pair(SIZE, SIZE).expect("Metal regression requires device");
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        register_lobster(&mut state);
        state.pool.upsert(lobster_overhang_text_shape(30.0, 0.0));
        state.pool.upsert(solid_rect_shape(2, 30.0, 150.0, 50.0, 20.0, 0xff0000ff));
        let node = state.begin_node_export(NodeExportRequest { node_id: TEXT_ID, scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: false, time_s: 0.0 });
        let text_geometry = match drive_request(&mut state, node, f64::INFINITY) { ExportOutcome::Completed(artifact) => artifact.node_geometry.unwrap(), other => panic!("{other:?}") };
        assert!(text_geometry[2] > 50, "prepared ink must exceed the authored text box");
        let selection = state.begin_selection_export(SelectionExportRequest { node_ids: vec![TEXT_ID, 2], scale: 1.0, format: EXPORT_FORMAT_PNG, quality: 100, contents_only: false });
        let geometry = match drive_request(&mut state, selection, f64::INFINITY) { ExportOutcome::Completed(artifact) => artifact.node_geometry.unwrap(), other => panic!("{other:?}") };
        assert!(geometry[0] <= text_geometry[0]);
        assert!(geometry[0] + geometry[2] >= text_geometry[0] + text_geometry[2]);
        assert!(geometry[1] + geometry[3] >= 170);
    }
