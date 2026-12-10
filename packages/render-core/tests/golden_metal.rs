#![cfg(feature = "metal")]
//! Offscreen Metal golden-image harness.
//!
//! Renders a deterministic frame (vertical gradient + 3 rects) to an OFFSCREEN
//! Metal-backed surface (no window), encodes it to PNG, and compares against a
//! committed golden image. This is the automatable gate for native Metal.
//!
//! With UPDATE_GOLDEN=1 the PNG is (re)written to golden/metal_smoke.png so the
//! baseline can be generated then committed. Otherwise the test compares against
//! the committed golden and FAILS if it is missing (a deleted baseline must not
//! silently pass).

#[cfg(all(target_os = "macos", feature = "metal"))]
mod metal_golden {
    use std::path::PathBuf;

    use skia_safe::EncodedImageFormat;

    const SIZE: i32 = 256;

    fn golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("metal_smoke.png")
    }

    fn text_single_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("text_single.png")
    }

    fn text_marks_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("text_marks.png")
    }

    fn text_lineheight_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("text_lineheight.png")
    }

    fn text_decoration_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("text_decoration.png")
    }

    fn text_case_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("text_case.png")
    }

    fn text_lists_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("text_lists.png")
    }

    fn text_valign_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("text_valign.png")
    }

    fn text_truncate_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("text_truncate.png")
    }

    fn text_stroke_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("text_stroke.png")
    }

    fn text_stroke_positions_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("text_stroke_positions.png")
    }

    fn text_fallback_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("text_fallback.png")
    }

    fn chrome_selection_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_selection.png")
    }

    fn chrome_hover_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_hover.png")
    }

    fn chrome_snap_guides_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_snap_guides.png")
    }

    fn chrome_selection_full_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_selection_full.png")
    }

    fn chrome_corner_radius_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_corner_radius.png")
    }

    fn chrome_pathedit_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_pathedit.png")
    }

    fn chrome_layout_grids_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_layout_grids.png")
    }

    fn chrome_labels_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_labels.png")
    }

    fn chrome_labels_gated_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_labels_gated.png")
    }

    fn chrome_size_badge_rotated_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_size_badge_rotated.png")
    }

    fn chrome_size_badge_diagonal_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_size_badge_diagonal.png")
    }

    fn chrome_measure_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_measure.png")
    }

    fn chrome_equal_spacing_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_equal_spacing.png")
    }

    fn chrome_alt_measure_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_alt_measure.png")
    }

    fn chrome_cursors_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("chrome_cursors.png")
    }

    fn background_color_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("background_color.png")
    }

    fn background_dot_grid_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("background_dot_grid.png")
    }

    fn background_dot_grid_far_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("background_dot_grid_far.png")
    }

    fn background_pixel_grid_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("background_pixel_grid.png")
    }

    fn background_blur_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("background_blur.png")
    }

    fn gradient_rotated_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("gradient_rotated.png")
    }

    fn gradient_radial_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("gradient_radial.png")
    }

    fn gradient_sheared_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("gradient_sheared.png")
    }

    fn program_fill_solid_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("program_fill_solid.png")
    }

    fn stroke_dash_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("stroke_dash.png")
    }

    /// Build an offscreen Metal surface, draw `f` into it, encode to PNG. `None`
    /// when no system-default Metal device is available (headless CI box).
    fn render_offscreen(f: impl FnOnce(&skia_safe::Canvas, f32, f32)) -> Option<Vec<u8>> {
        let (mut ctx, mut surface) = render_core::platform::metal::offscreen_pair(SIZE, SIZE)?;

        f(surface.canvas(), SIZE as f32, SIZE as f32);
        ctx.flush_and_submit().expect("Skia flush");

        let image = surface.image_snapshot();
        let png = image
            .encode(Some(&mut ctx), EncodedImageFormat::PNG, None)
            .expect("encode png");
        // Optional inspection copy; this never changes an approved baseline.
        if let Some(directory) = std::env::var_os("GOLDEN_ACTUAL_DIR") {
            let directory = PathBuf::from(directory);
            std::fs::create_dir_all(&directory).expect("create actual golden directory");
            let thread = std::thread::current();
            let name = thread.name().unwrap_or("render").replace("::", "_");
            std::fs::write(directory.join(format!("{name}.png")), png.as_bytes())
                .expect("write actual golden");
        }
        Some(png.as_bytes().to_vec())
    }

    /// B.1: the production cached-text layout + SkParagraph paint, rendered
    /// offscreen and compared against the committed golden. Proves the
    /// layout-then-paint split actually rasterizes Inter glyphs.
    #[test]
    fn golden_text_single() {
        let Some(png) = render_offscreen(render_core::testing::draw_text_single) else {
            eprintln!(
                "golden_text_single: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = text_single_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("golden_text_single: wrote baseline to {}", path.display());
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// B.2: per-run marks (weight / synthetic italic / letter-spacing / color +
    /// the variable `wght` axis). Bold must render heavier than regular off the
    /// single variable Inter file, which only happens if the axis applies.
    #[test]
    fn golden_text_marks() {
        let Some(png) = render_offscreen(render_core::testing::draw_text_marks) else {
            eprintln!(
                "golden_text_marks: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = text_marks_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("golden_text_marks: wrote baseline to {}", path.display());
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// B.3: per-run line height (px / percent / auto) + per-paragraph alignment
    /// including justify. The px / percent paragraphs must show visibly larger
    /// line spacing than the auto one, and the justified paragraph's lines
    /// (except the last) must stretch to both edges with inter-word slack.
    #[test]
    fn golden_text_lineheight() {
        let Some(png) = render_offscreen(render_core::testing::draw_text_lineheight) else {
            eprintln!(
                "golden_text_lineheight: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = text_lineheight_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_text_lineheight: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// B.4: text decoration (underline / strike / combined) + sub-marks (style,
    /// color, thickness) + the D5 offset overlay. Each variant must read
    /// distinctly; the offset run's underline sits below the default baseline.
    #[test]
    fn golden_text_decoration() {
        let Some(png) = render_offscreen(render_core::testing::draw_text_decoration) else {
            eprintln!(
                "golden_text_decoration: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = text_decoration_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_text_decoration: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// B.5: textCase — UPPER / lower / Title (string transforms before layout)
    /// and small-caps (the OpenType `smcp` feature). The four rows render the
    /// SAME source string so the transform per row is unmistakable.
    #[test]
    fn golden_text_case() {
        let Some(png) = render_offscreen(render_core::testing::draw_text_case) else {
            eprintln!(
                "golden_text_case: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = text_case_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("golden_text_case: wrote baseline to {}", path.display());
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// B.6: paragraph spacing + first-line indent + list markers (bullet, and
    /// ordered decimal / alpha / roman). The inter-paragraph gaps must be
    /// visible, markers render in the gutter, and body text is indented past
    /// them.
    #[test]
    fn golden_text_lists() {
        let Some(png) = render_offscreen(render_core::testing::draw_text_lists) else {
            eprintln!(
                "golden_text_lists: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = text_lists_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("golden_text_lists: wrote baseline to {}", path.display());
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// B.7: vertical-align (top / middle / bottom) in three fixed boxes. Proves
    /// the cheap per-frame `v_offset` math positions the text at the top, center,
    /// and floor of its box.
    #[test]
    fn golden_text_valign() {
        let Some(png) = render_offscreen(render_core::testing::draw_text_valign) else {
            eprintln!(
                "golden_text_valign: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = text_valign_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("golden_text_valign: wrote baseline to {}", path.display());
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// B.8: text truncation. Box (a) caps at maxLines=2 → ellipsis after 2 lines;
    /// box (b) has no maxLines but a short box → ellipsis at the height cut. Both
    /// run the two-pass fit inside `layout_text`; `paint_text` only blits the
    /// already-truncated paragraph.
    #[test]
    fn golden_text_truncate() {
        let Some(png) = render_offscreen(render_core::testing::draw_text_truncate) else {
            eprintln!(
                "golden_text_truncate: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = text_truncate_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("golden_text_truncate: wrote baseline to {}", path.display());
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// B.9: text STROKE via a stroked foreground paint (a stroked-foreground technique, the
    /// single v1 stroke per D15) AND a node-level drop shadow CAST BY THE GLYPHS.
    /// Proves both: glyphs carry a visible black outline around an amber fill, and
    /// a soft shadow sits behind the text node (the `paint_text_shadows` glyph-
    /// shadow path, since a text node's box silhouette is None).
    #[test]
    fn golden_text_stroke() {
        let Some(png) = render_offscreen(render_core::testing::draw_text_stroke) else {
            eprintln!(
                "golden_text_stroke: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = text_stroke_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("golden_text_stroke: wrote baseline to {}", path.display());
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// Text STROKE ALIGNMENT: the same word with center / inside / outside strokes
    /// (red over black). EXPECT center red straddling the outline, inside red only
    /// within the glyphs, outside red only around them — the double-width +
    /// mask-by-fill recipe per `StrokePosition`.
    #[test]
    fn golden_text_stroke_positions() {
        let Some(png) = render_offscreen(render_core::testing::draw_text_stroke_positions) else {
            eprintln!(
                "golden_text_stroke_positions: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = text_stroke_positions_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_text_stroke_positions: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// B.10: per-grapheme font fallback chain wiring. The golden shows
    /// "Hello Świat Привет" (Latin + Polish + Cyrillic — all real Inter glyphs)
    /// rendered WITH a non-empty fallback chain registered, proving the chain
    /// append doesn't break normal multi-script text. HONEST SCOPE: it does NOT
    /// show CJK or emoji — those need real fallback fonts (no network here to
    /// source a Noto CJK / color-emoji font); their glyph rendering is proven by
    /// the `render::text` unit tests (chain IS appended + emoji alias present)
    /// and is wired in production via the A.4 register_font channel. See
    /// `testing::draw_text_fallback` for the full rationale.
    #[test]
    fn golden_text_fallback() {
        let Some(png) = render_offscreen(render_core::testing::draw_text_fallback) else {
            eprintln!(
                "golden_text_fallback: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = text_fallback_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("golden_text_fallback: wrote baseline to {}", path.display());
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 7a.3: the production screen-space chrome pass. Renders a full `ChromeState`
    /// (selection box + all 8 handles, a snap line, a marquee, a hover outline, a
    /// container label, a remote cursor) via `paint_chrome` at dpr 2 and compares
    /// against the committed golden. EXPECT: a crisp blue selection box with
    /// constant-px white handles, a red vertical snap line, the marquee + hover
    /// outlines, the "Frame 1" label at the shared 6 CSS-px bottom gap, and the
    /// "Ann" cursor arrow + name. Hover is 1.5 CSS px; selection remains 1 CSS px.
    #[test]
    fn golden_chrome_selection() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_selection) else {
            eprintln!(
                "golden_chrome_selection: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_selection_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_chrome_selection: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 7b.2: the HOVER chrome pass — a 1.5 CSS-px selection-color outline around a
    /// hovered (unselected) node, both axis-aligned and rotated. Renders via the
    /// production `paint_chrome` at dpr 2 and compares against the committed
    /// golden. Proves: the hover outline is a thin blue rect with no handles, and
    /// it follows the box rotation.
    #[test]
    fn golden_chrome_hover() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_hover) else {
            eprintln!(
                "golden_chrome_hover: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_hover_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("golden_chrome_hover: wrote baseline to {}", path.display());
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 7c.1: the OBJECT-SNAPPING guide chrome — three red full-bleed snap lines
    /// (two vertical: an edge + a center, one horizontal edge) painted via the
    /// production `paint_chrome` at dpr 2 and compared against the committed
    /// golden. Proves the snap-guide draw is the snap red, 1px-per-dpr, and spans the
    /// whole viewport at each guide's projected screen x/y.
    #[test]
    fn golden_chrome_snap_guides() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_snap_guides) else {
            eprintln!(
                "golden_chrome_snap_guides: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_snap_guides_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_chrome_snap_guides: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 7b.1: the full SELECTION chrome pass — a multi-selection (per-node light
    /// outlines + a primary combined bbox with handles + a size badge), a rotated
    /// COMPONENT node (purple), and a DROP-TARGET frame (dashed). Renders via the
    /// production `paint_chrome` at dpr 2 and compares against the committed
    /// golden. Proves: secondary boxes draw lighter, the combined bbox is primary
    /// with constant-px white handles, component selections tint purple, the drop
    /// target reads as a thick dashed outline, and the badge label paints.
    #[test]
    fn golden_chrome_selection_full() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_selection_full) else {
            eprintln!(
                "golden_chrome_selection_full: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_selection_full_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_chrome_selection_full: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 7b.3: the CORNER-RADIUS chrome pass — the four inset white circles dragged
    /// to round a rect's corners. Renders an axis-aligned rounded rect (uniform
    /// radius) + a rotated one (per-corner radii, one falling back to the 16px
    /// floor) via the production `paint_chrome` at dpr 2 and compares against the
    /// committed golden. Proves: the per-corner inset math is render-side, the
    /// circles are constant device-px, and they follow the box rotation.
    #[test]
    fn golden_chrome_corner_radius() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_corner_radius) else {
            eprintln!(
                "golden_chrome_corner_radius: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_corner_radius_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_chrome_corner_radius: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 7b.4: the PATH-EDIT overlay chrome pass — per-vertex anchor squares + bezier
    /// control-handle stub lines + circles for a path being edited. Renders an
    /// axis-aligned 3-vertex path (middle vertex with both handles) + a rotated
    /// 2-vertex path via the production `paint_chrome` at dpr 2 and compares
    /// against the committed golden. Proves: the per-vertex squares + handle
    /// circles are constant device-px, the wire carries pure world points, and the
    /// overlay follows arbitrary (rotated) geometry.
    #[test]
    fn golden_chrome_pathedit() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_pathedit) else {
            eprintln!(
                "golden_chrome_pathedit: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_pathedit_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_chrome_pathedit: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// L2b: the LAYOUT-GRID overlay chrome pass — a frame's column/row grid drawn
    /// as low-alpha world-space bands. Renders a 2-column grid (two vertical red
    /// bands with a white gap) + a full-width row band via the production
    /// `paint_chrome` at dpr 2 and compares against the committed golden. Proves:
    /// the bands fill at world→device (scaling with content, not constant-px), a
    /// 2-column grid draws exactly 2 vertical bands, and the gap between them stays
    /// unpainted. The COMPUTE lives in the engine (`computeGridLines`) + the TS
    /// producer (`collectLayoutGridsChrome`); this proves the render.
    #[test]
    fn golden_chrome_layout_grids() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_layout_grids) else {
            eprintln!(
                "golden_chrome_layout_grids: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_layout_grids_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_chrome_layout_grids: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 7b.5: the CONTAINER-LABELS chrome pass — name labels above frames /
    /// sections / component-sets. Renders five labels (gray idle, blue selected,
    /// purple component, an ellipsized one, a rotated one) via the production
    /// `paint_chrome` at dpr 2 and compares against the committed golden. Proves
    /// the engine draws multiple labels with the right colors + anchors; the TS
    /// side owns eligibility / ellipsis / collision / LOD (covered by TS unit
    /// tests) and emits the final surviving labels.
    #[test]
    fn golden_chrome_labels() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_labels) else {
            eprintln!(
                "golden_chrome_labels: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_labels_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("golden_chrome_labels: wrote baseline to {}", path.display());
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 8c.1: container labels GATED OFF below LOD_MIN_LABEL. The same label set as
    /// `golden_chrome_labels`, painted with the held `show_labels` flag false →
    /// a blank white frame (the LOD gate suppresses the whole label pass).
    #[test]
    fn golden_chrome_labels_gated() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_labels_gated) else {
            eprintln!(
                "golden_chrome_labels_gated: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_labels_gated_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_chrome_labels_gated: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// The size badge on a 30°-turned selection — its name on the top
    /// edge, its "70 × 44" pill centred under the bottom one. Renders via the
    /// production `paint_chrome` at dpr 2 and compares against the committed
    /// golden. Proves a label follows the edge it was GIVEN: both are tilted by
    /// the box's own angle, and both read the same way up, at an angle that is
    /// neither axis-aligned nor the 45° where the two axes are symmetric.
    #[test]
    fn golden_chrome_size_badge_rotated() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_size_badge_rotated)
        else {
            eprintln!(
                "golden_chrome_size_badge_rotated: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_size_badge_rotated_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_chrome_size_badge_rotated: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// The same pair at the QUADRANT BOUNDARY — a 45°-turned selection,
    /// name and badge on opposite DIAGONAL edges. Renders via the production
    /// `paint_chrome` at dpr 2 and compares against the committed golden. The
    /// angle is the one where a producer that resolved "which edge" by quadrant
    /// would be a degree from changing its mind, so it is the one worth pinning.
    #[test]
    fn golden_chrome_size_badge_diagonal() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_size_badge_diagonal)
        else {
            eprintln!(
                "golden_chrome_size_badge_diagonal: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_size_badge_diagonal_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_chrome_size_badge_diagonal: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 7c.2: the LIVE-MEASUREMENT chrome — red dimension lines from a
    /// dragged box to its nearest sibling/parent edges, each with a red distance
    /// number at the midpoint + short perpendicular end-ticks. Renders three
    /// measurement segments (left sibling, top sibling, right parent edge) + their
    /// numbers via the production `paint_chrome` at dpr 2 and compares against the
    /// committed golden. Proves the engine draws red 1px segments, constant-px end-
    /// ticks, and the red numbers; the COMPUTE lives in the engine
    /// (`computeMeasurements`, TS-unit-tested).
    #[test]
    fn golden_chrome_measure() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_measure) else {
            eprintln!(
                "golden_chrome_measure: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_measure_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_chrome_measure: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// Equal-spacing affordance (7c.3): a dragged box centered between two
    /// neighbors so its two X gaps equalize — the matched red segments + the small
    /// `=` markers at each midpoint. COMPUTE lives in the engine
    /// (`computeEqualSpacing`, TS-unit-tested); this proves the render.
    #[test]
    fn golden_chrome_equal_spacing() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_equal_spacing) else {
            eprintln!(
                "golden_chrome_equal_spacing: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_equal_spacing_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_chrome_equal_spacing: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// Alt/Option measure-on-hover (7c.3): a selected box + a hovered box offset
    /// diagonally, with the red H + V dimension lines spanning the two gaps + the
    /// distance numbers. COMPUTE lives in the engine (`computeAltMeasure`,
    /// TS-unit-tested); this proves the render.
    #[test]
    fn golden_chrome_alt_measure() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_alt_measure) else {
            eprintln!(
                "golden_chrome_alt_measure: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_alt_measure_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_chrome_alt_measure: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 7f.3: the MULTIPLAYER CURSORS chrome — two remote collaborators' eased
    /// cursors (distinct colors + names "Ann"/"Bob") + their colored selection
    /// boxes, painted via the production `paint_chrome` at dpr 2 and compared
    /// against the committed golden. Proves multi-cursor rendering, per-cursor
    /// color, the name labels, AND the dedicated colored remote-selection box
    /// (each in that peer's color). The cursor positions are a SETTLED frame of
    /// `RemoteCursorInterpolator` (its glide/settle is TS-unit-tested). This is
    /// the LAST task of phase 7.
    #[test]
    fn golden_chrome_cursors() {
        let Some(png) = render_offscreen(render_core::testing::draw_chrome_cursors) else {
            eprintln!(
                "golden_chrome_cursors: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = chrome_cursors_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_chrome_cursors: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 9b.5: the canvas-background COLOR pass. A non-default teal page color +
    /// `Plain` pattern (dots off) proves the document's `canvasBackground.color`
    /// is honored (not the old hardcoded grey) and `Plain` suppresses the grid.
    #[test]
    fn golden_background_color() {
        let Some(png) = render_offscreen(render_core::testing::draw_background_color) else {
            eprintln!(
                "golden_background_color: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = background_color_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_background_color: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 9b.5: the DOT-GRID at a normal working zoom — a regular lattice of small
    /// constant-px dots at the LOD-folded spacing over the page color.
    #[test]
    fn golden_background_dot_grid() {
        let Some(png) = render_offscreen(render_core::testing::draw_background_dot_grid) else {
            eprintln!(
                "golden_background_dot_grid: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = background_dot_grid_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_background_dot_grid: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 9b.5: the DOT-GRID at far zoom-out — the LOD fold thins it to a sparse,
    /// readable lattice instead of a dense fog (the far-zoom LOD).
    #[test]
    fn golden_background_dot_grid_far() {
        let Some(png) = render_offscreen(render_core::testing::draw_background_dot_grid_far) else {
            eprintln!(
                "golden_background_dot_grid_far: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = background_dot_grid_far_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_background_dot_grid_far: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// 9b.5: the fine PIXEL-GRID at high zoom — faint 1px world gridlines fully
    /// present (the dot grid crossfaded out).
    #[test]
    fn golden_background_pixel_grid() {
        let Some(png) = render_offscreen(render_core::testing::draw_background_pixel_grid) else {
            eprintln!(
                "golden_background_pixel_grid: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = background_pixel_grid_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_background_pixel_grid: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// C.6: the backgroundBlur (frosted glass) backdrop pass — a translucent
    /// rounded panel over a sharp blue|orange seam frosts (blurs) the backdrop
    /// beneath it, while the seam outside the panel stays sharp. Proves a
    /// backgroundBlur node now paints a blurred backdrop on the live renderer
    /// instead of nothing (the phase-9 flip regression fix).
    #[test]
    fn golden_background_blur() {
        let Some(png) = render_offscreen(render_core::testing::draw_background_blur) else {
            eprintln!(
                "golden_background_blur: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = background_blur_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_background_blur: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// P4: a red→blue linear gradient with a 45° ROTATION transform — the ramp
    /// runs along the main diagonal (red top-left, blue bottom-right), proving
    /// the 2×3 transform re-orients the gradient through the production
    /// `skia_paint` shader path.
    #[test]
    fn golden_gradient_rotated() {
        let Some(png) = render_offscreen(render_core::testing::draw_gradient_rotated) else {
            eprintln!(
                "golden_gradient_rotated: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = gradient_rotated_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_gradient_rotated: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// The `CandidateCapabilityProfileV1` declares radial gradients and §27 requires a
    /// committed parity fixture per declared capability. The other gradient goldens
    /// exercise `PaintData::Linear` only, so without this one the profile would declare
    /// a capability nothing pins — exactly the "engine coverage measured as
    /// representation quality" failure §27 warns about.
    #[test]
    fn golden_gradient_radial() {
        let Some(png) = render_offscreen(render_core::testing::draw_gradient_radial) else {
            eprintln!(
                "golden_gradient_radial: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = gradient_radial_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_gradient_radial: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// P4: the same gradient with a SHEAR transform — the iso-lines slant (a look
    /// the axis-aligned `angle` alone can't produce; this closes the documented
    /// linear shear gap).
    #[test]
    fn golden_gradient_sheared() {
        let Some(png) = render_offscreen(render_core::testing::draw_gradient_sheared) else {
            eprintln!(
                "golden_gradient_sheared: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = gradient_sheared_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_gradient_sheared: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    /// P1: per-stroke DASH (pattern + cap + phase). Three dashed strokes — a
    /// dashed-center rounded rect, a round-cap "dotted" ellipse, and a dashed
    /// OUTSIDE stroke on a sharp rect (the offscreen-layer route). Renders via
    /// the production per-stroke paint path (`draw_shape_strokes` reads the
    /// dash off the wire mirror) and compares against the committed golden.
    /// P3 Task 4: a program fill paints through the node's silhouette — a red
    /// program on a rounded rect leaves the corners white.
    #[test]
    fn golden_program_fill_solid() {
        let Some(png) = render_offscreen(render_core::testing::draw_program_fill_solid) else {
            eprintln!(
                "golden_program_fill_solid: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = program_fill_solid_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!(
                "golden_program_fill_solid: wrote baseline to {}",
                path.display()
            );
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    #[test]
    fn golden_stroke_dash() {
        let Some(png) = render_offscreen(render_core::testing::draw_stroke_dash) else {
            eprintln!(
                "golden_stroke_dash: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        let path = stroke_dash_golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("golden_stroke_dash: wrote baseline to {}", path.display());
            return;
        }

        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }

    #[test]
    fn golden_metal_smoke() {
        // Create the offscreen Metal context + surface via the shared path. If no
        // Metal device is available (a truly headless CI box with no GPU access),
        // skip rather than fail — the harness still proves it links/compiles.
        let Some((mut ctx, mut surface)) = render_core::platform::metal::offscreen_pair(SIZE, SIZE)
        else {
            eprintln!(
                "golden_metal_smoke: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };

        // The SAME shared routine the metal_window example draws — one frame
        // description for both (see render_core::testing).
        render_core::testing::draw_reference_frame(surface.canvas(), SIZE as f32, SIZE as f32);
        ctx.flush_and_submit().expect("Skia flush");

        let image = surface.image_snapshot();
        // A GPU-backed image needs the DirectContext to read its pixels back for
        // encoding — passing None returns None (the deprecated no-context path).
        let png = image
            .encode(Some(&mut ctx), EncodedImageFormat::PNG, None)
            .expect("encode png");
        let png = png.as_bytes().to_vec();

        let path = golden_path();
        if render_core::testing::golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("golden_metal_smoke: wrote baseline to {}", path.display());
            return;
        }

        // A missing golden FAILS (it is committed); regenerate explicitly with
        // UPDATE_GOLDEN=1 — never silently, so a deleted baseline can't pass.
        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }
}

/// Task 8a.0 proof: the cross-target `RenderState` (lifted out of the
/// emscripten-only `wasm_api` shim into `render::engine`) is NATIVE-drivable.
/// Builds an offscreen Metal `DirectContext` + `Surface`, constructs a
/// `RenderState` over them WITHOUT any emscripten symbol, applies a tiny scene
/// delta, and drives the render loop with a native `Instant`-backed `Clock` —
/// asserting `render` returns Full/Partial (the loop ran). This is what makes the
/// phase-8 native headless bench possible (it constructs + drives `RenderState`
/// the same way).
#[cfg(all(target_os = "macos", feature = "metal"))]
mod render_state_native {
    use skia_safe::{gpu, Surface};

    use render_core::delta::generated_layout_v2::{
        BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
        KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
        OFFSET_OPACITY, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, UPSERT_CORE_SIZE,
    };
    use render_core::render::{FrameType, InstantClock, RenderState, Viewport};

    const SIZE: i32 = 256;

    /// Build a BULK delta buffer carrying ONE visible rect at (10,10) 80×60 — a
    /// "tiny scene" assembled from the PUBLIC generated layout constants (the same
    /// fixed CORE block the TS writer emits), so the test stays in lockstep with
    /// the wire layout without duplicating the encoder.
    fn tiny_scene_delta() -> Vec<u8> {
        let mut buf = Vec::new();
        // 12-byte header: magic, version, record count = 1, BULK flag.
        buf.extend_from_slice(&DELTA_MAGIC_BYTES);
        buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
        buf.extend_from_slice(&1u32.to_le_bytes());
        buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());

        // One UPSERT record: 8-byte tag (op + 3 pad + bodyLen) then the
        // schema-generated CORE block with no trailing sections.
        buf.push(OP_UPSERT);
        buf.extend_from_slice(&[0u8; 3]);
        buf.extend_from_slice(&(UPSERT_CORE_SIZE as u32).to_le_bytes());

        let mut core = vec![0u8; UPSERT_CORE_SIZE];
        core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&1u32.to_le_bytes());
        core[OFFSET_KIND] = KIND_RECT;
        core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
        core[OFFSET_BLENDMODE] = BLEND_NORMAL;
        core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&10.0f32.to_le_bytes());
        core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&10.0f32.to_le_bytes());
        core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&80.0f32.to_le_bytes());
        core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&60.0f32.to_le_bytes());
        core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
        buf.extend_from_slice(&core);
        buf
    }

    #[test]
    fn render_state_drives_a_frame_natively() {
        let Some((ctx, screen)) = fresh_metal_context() else {
            eprintln!(
                "render_state_drives_a_frame_natively: no system-default Metal device available; \
                 skipping (needs a GUI/GPU session)"
            );
            return;
        };

        // Construct the lifted RenderState over the native context + surface — the
        // platform boundary is creation-only; no emscripten symbol is touched.
        let viewport = Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::new(ctx, screen, viewport);
        render_core::testing::configure_test_background(&mut state);

        // Apply a tiny scene, set the viewport, and drive a frame with a native clock.
        state.apply_deltas(&tiny_scene_delta());
        state.set_viewport(0.0, 0.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
        let clock = InstantClock::new();
        let frame = state.render(16.0, &clock);
        assert!(
            matches!(frame, FrameType::Full | FrameType::Partial),
            "the lifted render loop ran natively and returned a frame outcome"
        );
    }

    /// Build a fresh native Metal GPU context + offscreen target surface. The
    /// native analog of the WebGL re-acquire after a context-loss event: each call
    /// stands up an INDEPENDENT context with its own GPU resource pool. Returns
    /// `None` when no Metal device is available (headless CI).
    fn fresh_metal_context() -> Option<(gpu::DirectContext, Surface)> {
        render_core::platform::metal::offscreen_pair(SIZE, SIZE)
    }

    /// Task 9b.3 proof: the re-init path the WebGL `webglcontextrestored` handler
    /// drives is sound natively — construct → drive a frame → DROP (frees the dead
    /// GPU pool, the teardown the wasm `reinit_gl` performs) → reconstruct a FRESH
    /// `RenderState` over a NEW context+surface → bulk re-apply → render again.
    ///
    /// This is the platform-independent half of the fix: `reinit_gl` (wasm) does
    /// exactly this — replaces the thread-local `STATE` with a fresh `RenderState`,
    /// releasing the old one's `DirectContext` + tile/snapshot pools. The browser
    /// `restoreContext` event is synthetically BLOCKED (the 9a finding), so this
    /// native template is the executable proof that the re-init logic itself
    /// (fresh state over a fresh context renders a frame) is correct.
    #[test]
    fn render_state_reinitializes_after_context_drop() {
        let Some((ctx, screen)) = fresh_metal_context() else {
            eprintln!(
                "render_state_reinitializes_after_context_drop: no system-default Metal device \
                 available; skipping (needs a GUI/GPU session)"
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

        // First lifetime: build, apply a scene, render a frame.
        let mut state = RenderState::new(ctx, screen, viewport);
        render_core::testing::configure_test_background(&mut state);
        state.apply_deltas(&tiny_scene_delta());
        state.set_viewport(0.0, 0.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
        let clock = InstantClock::new();
        let first = state.render(16.0, &clock);
        assert!(matches!(first, FrameType::Full | FrameType::Partial));

        // CONTEXT LOSS: drop the RenderState — frees its DirectContext + every
        // pooled tile/snapshot surface (the dead-GPU-object teardown). After this
        // the old context's resources are released (no leak toward the 16-context
        // cap on web).
        drop(state);

        // RE-INIT: a brand-new context + surface (the re-acquired WebGL2 context),
        // a fresh RenderState with empty pools/caches, then the BULK re-apply
        // (the whole scene re-uploads — the page-switch path) + a render.
        let (ctx2, screen2) =
            fresh_metal_context().expect("re-acquire a fresh Metal context after drop");
        let mut state2 = RenderState::new(ctx2, screen2, viewport);
        render_core::testing::configure_test_background(&mut state2);
        state2.apply_deltas(&tiny_scene_delta());
        state2.set_viewport(0.0, 0.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
        let clock2 = InstantClock::new();
        let second = state2.render(16.0, &clock2);
        assert!(
            matches!(second, FrameType::Full | FrameType::Partial),
            "a fresh RenderState over a re-acquired context renders a frame (re-init works)"
        );
    }
}

/// Task 8a.1 proof: the per-frame `FrameMetrics` counters are populated by a real
/// native render. Constructs a `RenderState` over an offscreen Metal surface (the
/// 8a.0 template), applies a known small scene (2 rects), renders a COLD frame and
/// asserts the cold-cache shape (misses > 0, no hits, tiles painted, walk visited
/// every node, frame_type set), then renders a WARM no-change frame and asserts the
/// cache now HITS (the tiles are resident). Pure observability — these counters do
/// not change what is drawn (the goldens cover that).
#[cfg(all(target_os = "macos", feature = "metal"))]
mod render_state_metrics {
    use render_core::delta::generated_layout_v2::{
        BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
        KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
        OFFSET_OPACITY, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, UPSERT_CORE_SIZE,
    };
    use render_core::metrics::frame_metrics;
    use render_core::render::{InstantClock, RenderState, Viewport};

    const SIZE: i32 = 256;

    /// Append one UPSERT record carrying a visible rect at `(x, y, w, h)` with id
    /// `id`, no parent (root). Mirrors `tiny_scene_delta`'s single-record encoding.
    fn push_rect(buf: &mut Vec<u8>, id: u32, x: f32, y: f32, w: f32, h: f32) {
        buf.push(OP_UPSERT);
        buf.extend_from_slice(&[0u8; 3]);
        buf.extend_from_slice(&(UPSERT_CORE_SIZE as u32).to_le_bytes());

        let mut core = vec![0u8; UPSERT_CORE_SIZE];
        core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
        core[OFFSET_KIND] = KIND_RECT;
        core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
        core[OFFSET_BLENDMODE] = BLEND_NORMAL;
        core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
        core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
        core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
        core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
        core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
        buf.extend_from_slice(&core);
    }

    /// A BULK delta carrying TWO visible root rects — the known small scene the
    /// metrics assertions read against.
    fn two_rect_scene() -> Vec<u8> {
        let mut buf = Vec::new();
        // 12-byte header: magic, version, record count = 2, BULK flag.
        buf.extend_from_slice(&DELTA_MAGIC_BYTES);
        buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
        buf.extend_from_slice(&2u32.to_le_bytes());
        buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
        push_rect(&mut buf, 1, 10.0, 10.0, 80.0, 60.0);
        push_rect(&mut buf, 2, 120.0, 120.0, 80.0, 60.0);
        buf
    }

    #[test]
    fn frame_metrics_populated_natively() {
        let Some((ctx, screen)) = render_core::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "frame_metrics_populated_natively: no system-default Metal device available; \
                 skipping (needs a GUI/GPU session)"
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
        render_core::testing::configure_test_background(&mut state);

        state.apply_deltas(&two_rect_scene());
        state.set_viewport(0.0, 0.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
        let clock = InstantClock::new();

        // COLD frame: nothing is cached, so every scheduled tile is a MISS and is
        // rasterized; no hits. The paint walk visits both root rects (≥ node count).
        let _ = state.render(16.0, &clock);
        let cold = frame_metrics();
        assert!(
            cold.tiles_painted > 0,
            "cold frame painted at least one tile"
        );
        assert!(cold.cache_misses > 0, "cold frame is all cache misses");
        assert_eq!(cold.cache_hits, 0, "no cache hits on the cold first frame");
        assert_eq!(
            cold.tiles_rerastered, cold.cache_misses,
            "every uncached scheduled tile was rasterized"
        );
        assert!(
            cold.paint_walk_nodes >= 2,
            "paint walk visited at least the 2 scene rects, got {}",
            cold.paint_walk_nodes
        );
        // frame_type is 0 (Full) or 1 (Partial) — both are valid; the assertion is
        // that it's a defined outcome (not left at some uninitialized sentinel).
        assert!(
            cold.frame_type <= 1,
            "frame_type is the 0/1 wire byte, got {}",
            cold.frame_type
        );
        // The apply ran between frames and this is the first frame that can make
        // it visible, so its pending time is consumed here instead of being lost
        // by the frame-start reset.
        assert!(
            cold.delta_apply_us > 0,
            "the first consuming frame carries pre-render delta time"
        );

        // WARM frame: re-dirty rect 1's tiles WITHOUT evicting their textures. A
        // presence drag overlay (`set_modifier`) re-derives the subtree's grid
        // tiles (marking them dirty) but never touches the texture pool — so the
        // tiles painted on the cold frame stay RESIDENT and the warm frame
        // reschedules them as cache HITS. (A scene-delta upsert would drop the
        // stale textures via `invalidate_stale_textures`, which is exactly the miss
        // path we want to avoid here.)
        state.set_modifier(1, 5.0, 5.0);
        let clock2 = InstantClock::new();
        let _ = state.render(16.0, &clock2);
        let warm = frame_metrics();
        assert_eq!(
            warm.delta_apply_us, 0,
            "pending delta time is consumed by exactly one frame"
        );
        assert!(
            warm.tiles_painted > 0,
            "warm frame re-baked the re-dirtied tiles"
        );
        assert!(
            warm.cache_hits > 0,
            "warm frame hit the resident cache (got {} hits)",
            warm.cache_hits
        );
        assert_eq!(
            warm.cache_misses, 0,
            "the re-dirtied tiles were already resident — no fresh misses"
        );
        assert_eq!(
            warm.cache_hits, warm.tiles_painted,
            "every warm-frame painted tile was a cache hit ({} painted, {} hits)",
            warm.tiles_painted, warm.cache_hits
        );
    }
}

/// Task 9c.3 follow-up: DECISIVE native isolation of the SSIM-gate's lone
/// `mixed-1k | zoom-1x` top-tile-band parity failure. The web shadow-SSIM harness
/// reads pixels through `sample_pixels` → `gl.readPixels` off a BottomLeft WebGL
/// framebuffer, so a top-band divergence there COULD be (a) a real render-core
/// draw/cull bug at the device-y=0 tile boundary, or (b) a web GL-readback artifact
/// (Y-flip / partial-row edge read). The NATIVE Metal surface uses
/// `SurfaceOrigin::TopLeft` and reads back through `SkSurface::read_pixels` with NO
/// WebGL framebuffer in the loop — so this test ISOLATES render-core's drawing from
/// the web capture path. If the native top band is wrong → real render-core bug; if
/// it's correct → the divergence is the web harness capture, and render-core draws
/// the top band correctly.
///
/// It reproduces the failing geometry EXACTLY: a filled rect whose top edge lands at
/// device y = 0 under the `mixed-1k | zoom-1x` camera mapping (`set_viewport` pan in
/// WORLD units = `camera.x / scale`; see `RenderCoreCanvasEngine.pushCamera`). The
/// `mixed-1k` zoom-1x camera is `{ x: -40, y: -40, scale: 1 }`, so world (40, 40)
/// maps to device (0, 0): `device = (world·scale + camera) · dpr = (40·1 + (-40))·1`.
/// A `160×80` (= 12800 px², the failing `rect@12800px²`) rect at world (40, 40)
/// therefore covers the top band the harness flagged.
#[cfg(all(target_os = "macos", feature = "metal"))]
mod top_band_isolation {
    use skia_safe::{
        gpu::{self, Budgeted, SurfaceOrigin},
        AlphaType, ColorType, ImageInfo,
    };

    use render_core::delta::generated_layout_v2::{
        BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
        KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
        OFFSET_OPACITY, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, PAINT_SOLID,
        SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
    };
    use render_core::render::{FrameType, InstantClock, RenderState, Viewport};

    const SIZE: i32 = 256;

    fn make_surface_with_origin(
        origin: SurfaceOrigin,
    ) -> Option<(gpu::DirectContext, skia_safe::Surface)> {
        // The shared `offscreen_pair` hardcodes a TopLeft origin, so the
        // BottomLeft cross-origin proof below can't use it — but the context
        // creation (device/queue/skia) still routes through the single
        // `make_context` path; only the origin-parameterized render target stays
        // local, in the SAME RGBA8888/Premul format as `offscreen_surface`.
        let mut ctx = render_core::platform::metal::make_context()?.skia;
        let image_info = ImageInfo::new((SIZE, SIZE), ColorType::RGBA8888, AlphaType::Premul, None);
        let surface = gpu::surfaces::render_target(
            &mut ctx,
            Budgeted::Yes,
            &image_info,
            None,
            origin,
            None,
            false,
            None,
        )?;
        Some((ctx, surface))
    }

    fn make_surface() -> Option<(gpu::DirectContext, skia_safe::Surface)> {
        // TopLeft: native reads logical top-left pixels, no GL flip in the path.
        make_surface_with_origin(SurfaceOrigin::TopLeft)
    }

    /// A BULK delta with ONE visible solid-RED rect at world `(x, y, w, h)`.
    fn rect_scene(x: f32, y: f32, w: f32, h: f32) -> Vec<u8> {
        let mut fills = Vec::new();
        fills.extend_from_slice(&1u16.to_le_bytes());
        fills.push(1); // visible
        fills.push(BLEND_NORMAL);
        fills.extend_from_slice(&[0u8; 2]); // pad
        fills.extend_from_slice(&1.0f32.to_le_bytes()); // opacity
        fills.push(PAINT_SOLID);
        fills.extend_from_slice(&0xFF0000FFu32.to_le_bytes()); // opaque red

        let mut buf = Vec::new();
        buf.extend_from_slice(&DELTA_MAGIC_BYTES);
        buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
        buf.extend_from_slice(&1u32.to_le_bytes());
        buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
        buf.push(OP_UPSERT);
        buf.extend_from_slice(&[0u8; 3]);
        buf.extend_from_slice(&((UPSERT_CORE_SIZE + fills.len()) as u32).to_le_bytes());
        let mut core = vec![0u8; UPSERT_CORE_SIZE];
        core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&1u32.to_le_bytes());
        core[OFFSET_KIND] = KIND_RECT;
        core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
        core[OFFSET_BLENDMODE] = BLEND_NORMAL;
        core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
            .copy_from_slice(&SECTION_BIT_FILLS.to_le_bytes());
        core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
        core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
        core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
        core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
        core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
        buf.extend_from_slice(&core);
        buf.extend_from_slice(&fills);
        buf
    }

    /// Drive `render` back-to-back until a Full frame (drains the timesliced tile
    /// schedule), mirroring the harness's `settleToFull`. Capped so a bug can't hang.
    fn settle_to_full(state: &mut RenderState) {
        for _ in 0..64 {
            let clock = InstantClock::new();
            if matches!(state.render(16.0, &clock), FrameType::Full) {
                return;
            }
        }
        panic!("render never reached a Full frame within the settle cap");
    }

    /// The RGBA8 pixel at device `(x, y)` from a tightly-packed top-left buffer.
    fn px_at(rgba: &[u8], x: i32, y: i32) -> [u8; 4] {
        let o = ((y as usize) * (SIZE as usize) + (x as usize)) * 4;
        [rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3]]
    }

    fn is_red(px: [u8; 4]) -> bool {
        px[0] > 200 && px[1] < 60 && px[2] < 60
    }

    fn is_background(px: [u8; 4]) -> bool {
        // CLEAR_COLOR 0xFFF6F7F8 → rgb(246, 247, 248).
        px[0] > 230 && px[1] > 230 && px[2] > 230
    }

    /// DECISIVE TEST. A red rect at world (40, 40) 160×80 under the `mixed-1k |
    /// zoom-1x` camera (`set_viewport(-40, -40, 1, …, dpr=1)`) maps to device
    /// (0, 0) 160×80. Through the FULL native tile pipeline + a TopLeft-origin
    /// read-back, the TOPMOST device rows (y = 0, 1, 2) inside the rect's x-span
    /// MUST be red. If they are background instead, render-core drops/mis-draws the
    /// top tile band — a real bug. If red, render-core's top-band drawing is
    /// correct and the SSIM divergence is the web GL-readback capture.
    #[test]
    fn top_band_renders_through_native_tile_pipeline() {
        let Some((ctx, surface)) = make_surface() else {
            eprintln!(
                "top_band_renders_through_native_tile_pipeline: no system-default Metal device \
                 available; skipping (needs a GUI/GPU session)"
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
        let mut state = RenderState::new(ctx, surface, viewport);
        render_core::testing::configure_test_background(&mut state);
        // Plain page color (no dot grid) so the "is it the fill or the page?" check
        // is unambiguous — the SSIM harness also runs the `plain` pattern.
        state.set_background(0xF6F7F8, 0xE0E0E0, 1 /* plain */);
        state.apply_deltas(&rect_scene(40.0, 40.0, 160.0, 80.0));
        // EXACT mixed-1k zoom-1x camera mapping: worldTx = camera.x / scale = -40.
        state.set_viewport(-40.0, -40.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
        settle_to_full(&mut state);

        let rgba = state.read_screen_rgba_for_test();
        assert!(
            !rgba.is_empty(),
            "native screen read-back returned no pixels"
        );

        // The rect maps to device x ∈ [0, 160), y ∈ [0, 80). Sample inside the
        // x-span, at the TOP rows — the band the SSIM gate flagged.
        let mid_x = 80; // inside [0, 160)
        for y in [0, 1, 2, 5] {
            let px = px_at(&rgba, mid_x, y);
            assert!(
                is_red(px),
                "top band device ({mid_x}, {y}) must be the rect's red fill (got {px:?}) — \
                 render-core dropped/mis-drew the top tile row"
            );
        }
        // The top-LEFT corner pixel (device 0,0) is inside the rect — the most
        // boundary-sensitive sample. Must be red.
        assert!(
            is_red(px_at(&rgba, 0, 0)),
            "device (0,0) — the exact top-left tile-boundary pixel — must be the rect's fill"
        );

        // Sanity (non-vacuous): a device row BELOW the rect (y = 120, outside
        // [0, 80)) is the page background, proving the fill didn't flood the frame.
        assert!(
            is_background(px_at(&rgba, mid_x, 120)),
            "device ({mid_x}, 120) is below the rect and must be the page background"
        );
    }

    /// CROSS-ORIGIN SAME-SPACE PROOF. The web path reads back off a BottomLeft GL
    /// framebuffer and the `sample_pixels` doc claims `read_pixels` returns LOGICAL
    /// top-left pixels regardless of surface origin (Skia internally flips for a
    /// BottomLeft surface). This test pins that claim natively: render the SAME
    /// top-band scene into a BottomLeft surface and read it back via the SAME
    /// `read_screen_rgba_for_test` → if the top band is STILL red (top-left space),
    /// the read-back is origin-invariant — so a web BottomLeft framebuffer reads the
    /// SAME top-left space as native Metal, and a whole-frame Y-flip is ruled out as
    /// the SSIM-gate's top-band cause. If a BottomLeft surface instead returned the
    /// flipped (bottom) rows here, the read would NOT be red — which would localize
    /// the bug to the read-back flip. (It IS red — Skia flips internally.)
    #[test]
    fn read_back_is_top_left_space_on_a_bottom_left_surface() {
        let Some((ctx, surface)) = make_surface_with_origin(SurfaceOrigin::BottomLeft) else {
            eprintln!(
                "read_back_is_top_left_space_on_a_bottom_left_surface: no system-default Metal \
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
        let mut state = RenderState::new(ctx, surface, viewport);
        render_core::testing::configure_test_background(&mut state);
        state.set_background(0xF6F7F8, 0xE0E0E0, 1 /* plain */);
        // Same top-band geometry + camera mapping as the TopLeft test.
        state.apply_deltas(&rect_scene(40.0, 40.0, 160.0, 80.0));
        state.set_viewport(-40.0, -40.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
        settle_to_full(&mut state);

        let rgba = state.read_screen_rgba_for_test();
        assert!(
            !rgba.is_empty(),
            "BottomLeft surface read-back returned no pixels"
        );

        // Top band (device y near 0) is the rect → read-back is TOP-LEFT space even
        // on a BottomLeft surface (Skia flips internally). A non-flipping read would
        // put the BACKGROUND here (the bottom of the screen is below the 80px rect).
        let mid_x = 80;
        assert!(
            is_red(px_at(&rgba, mid_x, 0)),
            "BottomLeft surface: device (0-band) must read the rect's red fill in TOP-LEFT space \
             (got {:?}) — read-back is origin-invariant, so a Y-flip is NOT the top-band cause",
            px_at(&rgba, mid_x, 0)
        );
        // And the bottom of the frame (device y = 200, below the 80px rect) is the
        // page background — the inverse check that proves the read isn't flipped.
        assert!(
            is_background(px_at(&rgba, mid_x, 200)),
            "BottomLeft surface: device (mid, 200) must be the page background — \
             a flipped read would show the rect here instead"
        );
    }
}

/// Task 8f.1 proof: the Ganesh shader warm-up (drawn at `RenderState`
/// construction) is ISOLATED — it draws to a throwaway scratch surface, so the
/// FIRST real frame is byte-identical to what it would be without warm-up. Two
/// proofs over a native offscreen Metal surface:
///   (a) an EMPTY-scene frame is uniformly the page background `0xFFF6F7F8` — no
///       warm-draw residue (a solid rect / gradient / glyph) leaked into any
///       corner of the real surface;
///   (b) two independently-constructed `RenderState`s (each runs warm-up) render
///       the SAME scene + viewport to BYTE-IDENTICAL PNGs — warm-up is
///       deterministic and never bleeds into the on-screen pixels.
#[cfg(all(target_os = "macos", feature = "metal"))]
mod warmup_isolation {
    use skia_safe::gpu;

    use render_core::delta::generated_layout_v2::{
        BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
        KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
        OFFSET_OPACITY, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, PAINT_SOLID,
        SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
    };
    use render_core::render::{InstantClock, RenderState, Viewport};

    const SIZE: i32 = 256;

    /// Build a fresh offscreen Metal `DirectContext` + `Surface`, or `None` on a
    /// headless box. Each `RenderState` gets its OWN context/surface so the two
    /// (b)-proof instances are fully independent.
    fn make_surface() -> Option<(gpu::DirectContext, skia_safe::Surface)> {
        render_core::platform::metal::offscreen_pair(SIZE, SIZE)
    }

    /// One visible rect at (10,10) 80×60 with a SOLID RED fill, as a BULK delta
    /// (CORE block + a one-item fills section, mirroring `apply_delta_v2`'s wire
    /// order). The fill makes the rect paint visible pixels, so the (b) byte-
    /// identical proof compares a frame that actually drew content (not just the
    /// background) — a non-vacuous determinism + isolation check.
    fn one_rect_scene() -> Vec<u8> {
        // FILLS section: count u16 = 1, then one FILL (visible u8 + blend u8 +
        // pad u16 + opacity f32 + PAINT_SOLID + rgba u32).
        let mut fills = Vec::new();
        fills.extend_from_slice(&1u16.to_le_bytes());
        fills.push(1); // visible
        fills.push(BLEND_NORMAL);
        fills.extend_from_slice(&[0u8; 2]); // pad
        fills.extend_from_slice(&1.0f32.to_le_bytes()); // opacity
        fills.push(PAINT_SOLID);
        fills.extend_from_slice(&0xFF0000FFu32.to_le_bytes()); // opaque red

        let mut buf = Vec::new();
        buf.extend_from_slice(&DELTA_MAGIC_BYTES);
        buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
        buf.extend_from_slice(&1u32.to_le_bytes());
        buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
        buf.push(OP_UPSERT);
        buf.extend_from_slice(&[0u8; 3]);
        buf.extend_from_slice(&((UPSERT_CORE_SIZE + fills.len()) as u32).to_le_bytes());
        let mut core = vec![0u8; UPSERT_CORE_SIZE];
        core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&1u32.to_le_bytes());
        core[OFFSET_KIND] = KIND_RECT;
        core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
        core[OFFSET_BLENDMODE] = BLEND_NORMAL;
        core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
            .copy_from_slice(&SECTION_BIT_FILLS.to_le_bytes());
        core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&10.0f32.to_le_bytes());
        core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&10.0f32.to_le_bytes());
        core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&80.0f32.to_le_bytes());
        core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&60.0f32.to_le_bytes());
        core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
        buf.extend_from_slice(&core);
        buf.extend_from_slice(&fills);
        buf
    }

    /// Read back the screen surface's RGBA pixels (unpremultiplied) after a frame.
    fn read_rgba(state: &mut RenderState) -> Vec<u8> {
        state.read_screen_rgba_for_test()
    }

    /// (a) An EMPTY-scene frame is the uniform page background — no warm-draw
    /// residue leaked onto the real surface.
    #[test]
    fn empty_frame_is_uniform_background_after_warmup() {
        let Some((ctx, surface)) = make_surface() else {
            eprintln!("empty_frame_is_uniform_background_after_warmup: no Metal device — skipping");
            return;
        };
        let viewport = Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Viewport::default()
        };
        // Construction RUNS warm-up.
        let mut state = RenderState::new(ctx, surface, viewport);
        render_core::testing::configure_test_background(&mut state);
        // Push a PLAIN canvas background (9b.5) so the empty frame is a TRUE
        // uniform field — the dot grid (default `dots`) would otherwise lay dots
        // over the page color and the per-pixel uniformity assertion below would
        // (correctly) no longer hold. This test's intent is "no warm-up residue
        // leaked onto the real surface", which is exactly a uniform page color.
        state.set_background(0xF6F7F8, 0xE0E0E0, 1 /* plain */);
        state.set_viewport(0.0, 0.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
        let clock = InstantClock::new();
        let _ = state.render(16.0, &clock);

        // The whole surface must be the page background color 0xF6F7F8 → RGBA
        // (0xF6, 0xF7, 0xF8, 0xFF). If warm-up had leaked, a corner would carry a
        // warm draw (red rect / gradient / glyph) instead.
        let rgba = read_rgba(&mut state);
        for (i, px) in rgba.chunks_exact(4).enumerate() {
            assert_eq!(
                px,
                [0xF6, 0xF7, 0xF8, 0xFF],
                "pixel {i} is not the uniform background — warm-up leaked onto the real frame: {px:?}"
            );
        }
    }

    /// (b) Two independent warm-up'd states render the SAME scene to byte-identical
    /// PNGs — warm-up is deterministic and never bleeds into the on-screen frame.
    #[test]
    fn first_real_frame_is_byte_identical_across_two_warmed_states() {
        let render_one = || -> Option<Vec<u8>> {
            let (ctx, surface) = make_surface()?;
            let viewport = Viewport {
                scale: 1.0,
                dpr: 1.0,
                surface_w: SIZE as f32,
                surface_h: SIZE as f32,
                ..Viewport::default()
            };
            let mut state = RenderState::new(ctx, surface, viewport);
            render_core::testing::configure_test_background(&mut state);
            state.apply_deltas(&one_rect_scene());
            state.set_viewport(0.0, 0.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
            let clock = InstantClock::new();
            let _ = state.render(16.0, &clock);
            Some(read_rgba(&mut state))
        };

        let Some(a) = render_one() else {
            eprintln!("first_real_frame_is_byte_identical_across_two_warmed_states: no Metal device — skipping");
            return;
        };
        let b = render_one().expect("second render after the first succeeded");
        assert!(!a.is_empty(), "screen read-back returned no pixels");
        assert_eq!(
            a, b,
            "two independently-warmed states produced different first frames — warm-up is not isolated"
        );
        // Non-vacuous: the red-filled rect actually painted (some pixel differs
        // from the page background), so the byte-equality is over real content.
        assert!(
            a.chunks_exact(4).any(|px| px != [0xF6, 0xF7, 0xF8, 0xFF]),
            "the filled rect painted nothing — the byte-equality would be vacuous"
        );
    }
}
