    use super::*;
    use skia_safe::{image::CachingHint, AlphaType, ColorType, Data, Image, ImageInfo};

    use crate::render::{FrameType, InstantClock, RenderState, Viewport};
    use crate::scene::paint_data::{
        BlendMode, Effect, EffectKind, Fill, ImageFit, ImageRef, LetterSpacingUnit, LineHeightUnit,
        ListStyle, Paint as PaintData, TextAlign, TextCase, TextDecoration,
    };
    use crate::scene::shape::{Kind, Shape};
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
            color: 0x000000FF, // opaque black, 0xRRGGBBAA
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
        let png = state.export_node(TEXT_ID, 2.0, EXPORT_FORMAT_PNG, 100, true);
        assert!(!png.is_empty(), "export produced bytes");
        let (opaque, w, h) = opaque_pixel_count(&png);
        assert_eq!((w, h), (600, 80), "export device size is bounds×scale");
        assert!(
            opaque > 100,
            "exported PNG must contain painted glyphs (>100 opaque px); got {opaque} \
             (0 == the blank-text regression this fixes)"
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

        let png = state.export_node(7, 2.0, EXPORT_FORMAT_PNG, 100, true);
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

        let png = state.export_node(TEXT_ID, 2.0, EXPORT_FORMAT_PNG, 100, true);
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

        let png = state.export_node(20, 4.0, EXPORT_FORMAT_PNG, 100, true);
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

        let png = state.export_node(20, 4.0, EXPORT_FORMAT_PNG, 100, true);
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
    /// (`wasm_api.rs`, `#[cfg(emscripten)]` so host-uncompilable) AND the native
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

        let png = state.export_node(30, 4.0, EXPORT_FORMAT_PNG, 100, true);
        let image = Image::from_encoded(Data::new_copy(&png)).unwrap();
        assert_eq!((image.width(), image.height()), (400, 320));
        let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut pixel = [0u8; 4];
        assert!(image.read_pixels(&info, &mut pixel, 4, (200, 160), CachingHint::Allow));
        assert_eq!(pixel, [255, 0, 0, 255]);
    }

    #[test]
    fn export_node_preserves_background_blur_body_and_frosted_pixels() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "export_node_preserves_background_blur_body_and_frosted_pixels: no \
                 system-default Metal device available; skipping (needs a GUI/GPU session)"
            );
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        crate::testing::configure_test_background(&mut state);
        state.pool.upsert(Shape {
            id: 100,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            x: 400.0,
            y: 250.0,
            w: 120.0,
            h: 80.0,
            ..Shape::default()
        });
        let mut left = solid_rect_shape(101, 0.0, 0.0, 60.0, 80.0, 0x0000FFFF);
        left.parent = 100;
        state.pool.upsert(left);
        let mut right = solid_rect_shape(102, 60.0, 0.0, 60.0, 80.0, 0xFF0000FF);
        right.parent = 100;
        state.pool.upsert(right);
        let mut panel = solid_rect_shape(103, 30.0, 15.0, 60.0, 50.0, 0xFFFFFF66);
        panel.parent = 100;
        panel.effects = vec![Effect {
            kind: EffectKind::BackgroundBlur,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0,
            offset: (0.0, 0.0),
            radius: 32.0,
            spread: 0.0,
        }];
        state.pool.upsert(panel);

        let png = state.export_node(100, 2.0, EXPORT_FORMAT_PNG, 100, true);
        assert!(!png.is_empty(), "export produced bytes");
        let image = Image::from_encoded(Data::new_copy(&png)).expect("decode export png");
        assert_eq!((image.width(), image.height()), (240, 160));
        let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);

        let mut frosted = [0u8; 4];
        assert!(image.read_pixels(&info, &mut frosted, 4, (90, 80), CachingHint::Allow));
        assert!(
            frosted[0] > 80 && frosted[1] > 70 && frosted[2] > 180,
            "inside the panel must contain its white body plus red/blue frost; got {frosted:?}"
        );

        let mut sharp = [0u8; 4];
        assert!(image.read_pixels(&info, &mut sharp, 4, (20, 80), CachingHint::Allow));
        assert_eq!(sharp, [0, 0, 255, 255], "outside the panel stays sharp blue");

        assert!(
            state.export_node(999, 1.0, EXPORT_FORMAT_PNG, 100, true).is_empty(),
            "unknown selected id fails closed with no partial encoding"
        );
        state.pool.upsert(Shape {
            id: 201,
            parent: 202,
            kind: Kind::Frame,
            w: 20.0,
            h: 20.0,
            ..Shape::default()
        });
        state.pool.upsert(Shape {
            id: 202,
            parent: 201,
            kind: Kind::Frame,
            w: 20.0,
            h: 20.0,
            ..Shape::default()
        });
        assert!(
            state.export_node(201, 1.0, EXPORT_FORMAT_PNG, 100, true).is_empty(),
            "reachable cycle fails preflight before any partial encoding"
        );
    }
