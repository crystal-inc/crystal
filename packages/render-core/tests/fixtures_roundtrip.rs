// Cross-language proof: TS wrote each fixture's `.bin` (the `DeltaSerializerV2`
// writer), the Rust reader (`apply_delta_v2`) reconstructs the pool, and
// `dump_json_v2` must EQUAL the committed `.expected.json` that TS authored
// from the SAME bytes (which also pins the REORDERed child order
// cross-language).
//
// This is NOT a tautology: the bytes come from the TS writer, the dump comes
// from the Rust reader + dump. Equality means the two independent halves agree
// on the binary delta boundary down to the f32 bits.
//
// Regenerate / bless the fixtures with:
//   UPDATE_FIXTURES=1 pnpm --filter=@repo/renderer exec vitest run \
//     __tests__/render-core/delta/genFixturesV2.test.ts

use std::fs;
use std::path::PathBuf;

use render_core::scene::paint_data::{
    AutoResize, BlendMode, EffectKind, FillRule, ImageFit, LetterSpacingUnit, LineHeightUnit,
    Paint, StrokeCap, TextAlign, TextDecoration, VerticalAlign,
};
use render_core::scene::{
    apply_delta_v2, decode_chrome, dump_json_v2, ChromeContourVertex, ChromeCornerHandles,
    ChromeLabelAlign, ChromeLayoutGrid, ChromeMeasureLine, ChromePathVertex, ChromePenGuide,
    ChromeRemoteSelection, ChromeStateBox, Kind, PropValue, ShapesPool, SnapLine,
};

fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
}

/// Apply the named `.bin` files (in order) into a fresh pool, dump it, and
/// assert byte-equality against `<expected_stem>.expected.json`.
fn assert_fixture_v2(bins: &[&str], expected_stem: &str) {
    let dir = fixtures_dir();
    let mut pool = ShapesPool::new();
    for bin in bins {
        let bytes = fs::read(dir.join(bin)).unwrap_or_else(|e| panic!("read fixture {bin}: {e}"));
        apply_delta_v2(&mut pool, &bytes).unwrap_or_else(|e| panic!("apply_delta_v2 {bin}: {e:?}"));
    }
    let got = dump_json_v2(&pool);
    let expected_path = dir.join(format!("{expected_stem}.expected.json"));
    let expected = fs::read_to_string(&expected_path)
        .unwrap_or_else(|e| panic!("read {expected_stem}.expected.json: {e}"));
    assert_eq!(
        got,
        expected.trim(),
        "Rust pool dump diverged from the TS-authored expected.json for `{expected_stem}`: \
         the writer and reader disagree on the delta boundary"
    );
}

#[test]
fn v2_mixed_kinds() {
    // One node of every serializable kind, all five paint types, all four
    // effect types, an outside stroke, the corner tuple + smoothing,
    // flipHorizontal and blend bytes, in one bulk buffer.
    assert_fixture_v2(&["v2-mixed-kinds.bin"], "v2-mixed-kinds");
}

#[test]
fn v2_reorder_after_bulk() {
    // Bulk, then an incremental with a frame-level AND a root-level REORDER:
    // the expected dump's ordered `children` / `roots` lists pin the
    // post-reorder order.
    assert_fixture_v2(
        &[
            "v2-reorder-after-bulk.bulk.bin",
            "v2-reorder-after-bulk.delta.bin",
        ],
        "v2-reorder-after-bulk",
    );
}

#[test]
fn v2_remove_cascade_with_sections() {
    // Bulk with a frame holding sectioned children, then a REMOVE of the
    // frame: the cascade must drop the children; only the sibling survives.
    assert_fixture_v2(
        &[
            "v2-remove-cascade-with-sections.bulk.bin",
            "v2-remove-cascade-with-sections.delta.bin",
        ],
        "v2-remove-cascade-with-sections",
    );
}

#[test]
fn v2_radial_shapes() {
    // Cross-language dump parity: TS transported polygon/star parameters through
    // RADIAL; Rust validates the model with no PATH fallback and matches the
    // TS-authored expected.json byte-for-byte.
    assert_fixture_v2(&["v2-radial-shapes.bin"], "v2-radial-shapes");

    // Direct structural assertions: the kinds decode distinctly, carry the
    // compact radial model, and carry no authored PATH payload.
    let buf = std::fs::read(fixtures_dir().join("v2-radial-shapes.bin")).expect("read bin");
    let mut pool = ShapesPool::new();
    let applied = apply_delta_v2(&mut pool, &buf).expect("radial delta applies");

    let polygon = pool.get(applied.upserted[0]).expect("polygon shape");
    assert!(matches!(polygon.kind, Kind::Polygon));
    assert!(polygon.path.is_none());
    let polygon_radial = polygon.radial.expect("polygon radial parameters");
    assert_eq!(polygon_radial.point_count, 5);
    assert_eq!(polygon_radial.inner_ratio, None);

    let star = pool.get(applied.upserted[1]).expect("star shape");
    assert!(matches!(star.kind, Kind::Star));
    assert!(star.path.is_none());
    let star_radial = star.radial.expect("star radial parameters");
    assert_eq!(star_radial.point_count, 6);
    assert_eq!(star_radial.inner_ratio, Some(0.45));
}

#[test]
fn v2_programs() {
    // Cross-language dump parity for program usages (schema v16): a program
    // fill (paint type 7) whose knobs TS flattened in spec order, a program
    // stroke at its defaults, a program effect (type 5) with its trailing
    // payload between two built-in effects, and a program the document does
    // not define, sent as invisible stand-ins that keep their slots.
    assert_fixture_v2(&["v2-programs.bin"], "v2-programs");

    let buf = std::fs::read(fixtures_dir().join("v2-programs.bin")).expect("read bin");
    let mut pool = ShapesPool::new();
    let applied = apply_delta_v2(&mut pool, &buf).expect("programs delta applies");

    let rect = pool.get(applied.upserted[0]).expect("program rect");
    match &rect.fills[0].paint {
        Paint::Program { wire_id, knobs } => {
            assert_eq!(*wire_id, 1);
            assert_eq!(knobs, &vec![10.0, 0.0, 0.5, 1.0, 1.0, 0.5, 0.25, 0.0]);
        }
        other => panic!("expected a program fill, got {other:?}"),
    }
    let kinds: Vec<EffectKind> = rect.effects.iter().map(|e| e.kind).collect();
    assert_eq!(
        kinds,
        vec![
            EffectKind::Blur,
            EffectKind::Program,
            EffectKind::DropShadow
        ]
    );
    let program = rect.effects[1].program.as_ref().expect("program payload");
    assert_eq!(program.wire_id, 2);
    assert_eq!(&*program.knobs, &[0.25]);

    let stand_in = pool
        .get(applied.upserted[1])
        .expect("undefined-program rect");
    assert_eq!(
        stand_in.fills.len(),
        2,
        "the stand-in keeps the program's slot"
    );
    assert!(!stand_in.fills[0].visible);
    assert!(stand_in.fills[1].visible);
    assert!(stand_in
        .effects
        .iter()
        .all(|e| !e.visible && e.program.is_none()));
}

#[test]
fn v2_perside_stroke() {
    // Cross-language dump parity: TS derived a per-side rectangle stroke's
    // `[outer, inner]` even-odd border contour via the engine `borderRegion` and
    // transported it through the PATH section AFTER the paint (per-side flag @18);
    // the Rust reader decodes the flag + trailing contour, and the dump (which
    // OMITS the border on both sides, like the uniform path) must still match the
    // TS-authored expected.json, proving the two agree on the per-side wire.
    assert_fixture_v2(&["v2-perside-stroke.bin"], "v2-perside-stroke");

    // Direct structural assertion: the decoded stroke carries its transported
    // border contour as two CLOSED sub-paths (outer + inner) with the even-odd
    // fill rule; the ring render-core FILLS instead of Skia-stroking.
    let buf = std::fs::read(fixtures_dir().join("v2-perside-stroke.bin")).expect("read bin");
    let mut pool = ShapesPool::new();
    let applied = apply_delta_v2(&mut pool, &buf).expect("per-side delta applies");

    let rect = pool.get(applied.upserted[0]).expect("rect shape");
    assert!(matches!(rect.kind, Kind::Rect));
    assert_eq!(rect.strokes.len(), 1);
    let stroke = &rect.strokes[0];
    let border = stroke
        .border_contour
        .as_ref()
        .expect("per-side stroke carries its transported border contour");
    assert_eq!(border.fill_rule, FillRule::EvenOdd);
    assert_eq!(border.sub_paths.len(), 2, "border is [outer, inner]");
    assert!(
        border.sub_paths.iter().all(|sp| sp.closed),
        "both border contours are closed"
    );
    assert!(
        border.sub_paths.iter().all(|sp| sp.vertices.len() >= 4),
        "each rounded-rect contour has at least its four corners"
    );
}

#[test]
fn v2_autolayout_resolved() {
    // TypeScript owns layout policy. Rust consumes only the resolved geometry
    // and established child order; wrap/alignSelf never enter the scene wire.
    assert_fixture_v2(&["v2-autolayout-resolved.bin"], "v2-autolayout-resolved");

    let buf = fs::read(fixtures_dir().join("v2-autolayout-resolved.bin"))
        .expect("read v2-autolayout-resolved.bin");
    let mut pool = ShapesPool::new();
    let applied = apply_delta_v2(&mut pool, &buf).expect("resolved layout delta applies");
    assert_eq!(applied.upserted.len(), 5);

    let frame_id = applied.upserted[0];
    let frame = pool.get(frame_id).expect("resolved parent frame");
    assert_eq!(
        (frame.x, frame.y, frame.w, frame.h),
        (0.0, 0.0, 140.0, 100.0)
    );
    assert_eq!(pool.children_of(frame_id), &applied.upserted[1..]);

    let resolved = applied.upserted[1..]
        .iter()
        .map(|id| {
            let shape = pool.get(*id).expect("resolved child");
            (shape.x, shape.y, shape.w, shape.h)
        })
        .collect::<Vec<_>>();
    assert_eq!(
        resolved,
        vec![
            (10.0, 10.0, 60.0, 40.0),
            (80.0, 10.0, 50.0, 20.0),
            (10.0, 60.0, 70.0, 30.0),
            (90.0, 60.0, 40.0, 10.0),
        ]
    );
}

#[test]
fn v2_autolayout_transformed() {
    // Current-Flex resolves the transformed reservation in TypeScript; Rust
    // receives the exact fractional parent/child geometry without policy data.
    assert_fixture_v2(
        &["v2-autolayout-transformed.bin"],
        "v2-autolayout-transformed",
    );
}

#[test]
fn v2_nested_instances() {
    // Scoped records of three nested instances, one of them on another page.
    assert_fixture_v2(&["v2-nested-instances.bin"], "v2-nested-instances");
}

#[test]
fn v2_text() {
    // The cross-language dump parity (Rust reader vs TS-authored expected.json).
    assert_fixture_v2(&["v2-text.bin"], "v2-text");

    // Direct structural assertions against the decoded TextData.
    let buf = std::fs::read(fixtures_dir().join("v2-text.bin")).expect("read v2-text.bin");
    let mut pool = ShapesPool::new();
    let applied = apply_delta_v2(&mut pool, &buf).expect("text delta applies");
    let id = applied.upserted[0];
    let shape = pool.get(id).unwrap();
    assert!(matches!(shape.kind, Kind::Text));

    let td = shape.text.as_ref().expect("text data present");
    assert_eq!(td.auto_resize, AutoResize::AutoHeight);
    assert_eq!(td.vertical_align, VerticalAlign::Top);
    assert_eq!(td.max_lines, None); // wire -1 sentinel → no cap
    assert_eq!(td.paragraphs.len(), 2);

    // Paragraph 0: left-aligned, two spans (bold + italic).
    let p0 = &td.paragraphs[0];
    assert_eq!(p0.align, TextAlign::Left);
    assert_eq!(p0.spans.len(), 2);

    let bold = &p0.spans[0];
    assert_eq!(bold.text, "Bold ");
    assert_eq!(bold.font_id, 1);
    assert_eq!(bold.font_weight, 700);
    assert_eq!(
        bold.fills[0].paint,
        render_core::scene::paint_data::Paint::Solid { rgba: 0xFF0000FF }
    );
    assert!(!bold.italic);
    assert_eq!(bold.font_alias, "1-700-normal");

    let italic = &p0.spans[1];
    assert_eq!(italic.text, "italic");
    assert_eq!(italic.font_id, 2);
    assert!(italic.italic);
    assert_eq!(italic.font_alias, "2-400-italic");
    assert_eq!(italic.decoration, TextDecoration::Underline);
    assert_eq!(italic.line_height_unit, LineHeightUnit::Percent);
    assert_eq!(italic.letter_spacing_unit, LetterSpacingUnit::Px);

    // Paragraph 1: center-aligned, one span ("green").
    let p1 = &td.paragraphs[1];
    assert_eq!(p1.align, TextAlign::Center);
    assert_eq!(p1.spans.len(), 1);
    assert_eq!(p1.spans[0].text, "green");
    assert_eq!(
        p1.spans[0].fills[0].paint,
        render_core::scene::paint_data::Paint::Solid { rgba: 0x00FF00FF }
    );
    assert_eq!(p1.spans[0].font_alias, "3-400-normal");
}

#[test]
fn chrome_roundtrip() {
    // The chrome CHANNEL boundary: TS `serializeChrome` wrote `chrome.bin` from a
    // known `FlatChromeState`; the Rust `decode_chrome` reconstructs it. Equality
    // means the TS encoder and the Rust decoder agree on the chrome wire layout
    // down to the f32 bits + the trailing UTF-8 blob. (Generated by the same
    // genFixturesV2 test that emits the scene deltas.)
    let bytes = fs::read(fixtures_dir().join("chrome.bin")).expect("read chrome.bin");
    let chrome = decode_chrome(&bytes).expect("chrome.bin decodes");
    assert_eq!(chrome.animations.len(), 1);
    let animation = &chrome.animations[0];
    assert_eq!(
        (animation.id, animation.generation, animation.clip_id),
        (7, 3, 2)
    );
    assert_eq!(animation.elapsed_ms, 25.5);
    assert!(animation.labels && !animation.reduced_motion);
    assert_eq!(animation.tints, vec![0x2563ebff, 0xffffff80]);
    assert_eq!(
        animation.placement,
        render_core::render::animations::player::Placement::Screen {
            anchor: [3., 4.],
            offset: [5., 6.],
            size: [8., 8.],
            rotation: 0.25
        }
    );

    // Header.
    assert_eq!(chrome.theme, 1); // dark
    assert_eq!(chrome.selection_color, 0x0D99FFFF);
    assert_eq!(chrome.component_selection_color, 0x7B61FFFF);

    // Selection.
    assert_eq!(chrome.selection.len(), 1);
    let sel = &chrome.selection[0];
    // The selection box is SHEARED on the wire: a multi-selection resize turns a
    // member sitting at an angle into a parallelogram, so the outline carries
    // both angles. `skew` differs from `rotation` in magnitude AND sign, so a
    // swapped pair of offsets cannot pass this.
    assert_eq!(
        sel.bbox,
        ChromeStateBox {
            x: 10.0,
            y: 20.0,
            w: 100.0,
            h: 50.0,
            rotation: 0.5,
            skew: -0.25,
        }
    );
    assert!(sel.uses_component_accent);
    assert!(sel.is_primary);
    assert!(sel.show_handles);
    assert!(!sel.is_drop_target);
    assert_eq!(sel.handle_mask, 0xFF);

    // Snap lines (axis 0 = vertical, axis 1 = horizontal).
    assert_eq!(
        chrome.snap_lines,
        vec![
            SnapLine {
                axis: 0,
                value: 12.5,
                from: 20.0,
                to: 80.0,
                contacts: vec![(12.5, 20.0), (12.5, 80.0)]
            },
            SnapLine {
                axis: 1,
                value: 42.0,
                from: 0.0,
                to: 500.0,
                contacts: vec![]
            },
        ]
    );

    // Marquee present (rotation forced to 0).
    assert_eq!(
        chrome.marquee,
        Some(ChromeStateBox {
            x: 5.0,
            y: 6.0,
            w: 7.0,
            h: 8.0,
            rotation: 0.0,
            // A marquee is axis-aligned by construction: its record carries
            // neither angle, so both decode to the exact identity.
            skew: 0.0,
        })
    );

    // The hover outline is a variable-length CONTOUR, and this pins the whole
    // of it cross-language: the ring boundary (two sub-paths), the per-vertex
    // handle flags, and the handle ENDPOINTS as absolute world points rather
    // than offsets from their anchor.
    assert_eq!(
        chrome.hover,
        vec![
            ChromeContourVertex {
                ax: 11.0,
                ay: 22.0,
                in_x: 5.0,
                in_y: 20.0,
                out_x: 17.0,
                out_y: 24.0,
                has_in: true,
                has_out: true,
                starts_sub_path: true,
            },
            ChromeContourVertex {
                ax: 44.0,
                ay: 66.0,
                in_x: 38.0,
                in_y: 64.0,
                out_x: 0.0,
                out_y: 0.0,
                has_in: true,
                has_out: false,
                starts_sub_path: false,
            },
            ChromeContourVertex {
                ax: 20.0,
                ay: 30.0,
                starts_sub_path: true,
                ..ChromeContourVertex::default()
            },
            ChromeContourVertex {
                ax: 30.0,
                ay: 40.0,
                ..ChromeContourVertex::default()
            },
        ]
    );

    // Labels are RESOLVED PLACEMENTS, and this pins the whole of one
    // cross-language: the world anchor on the edge, the readable tangent, the
    // outward normal, the CSS-px gap and font size, and the alignment and kind
    // bytes. The two records are deliberately unlike each other (a plain name
    // on a slanted edge, and a size badge centred on a horizontal one) so a
    // decoder reading a field at the wrong offset cannot pass both.
    assert_eq!(chrome.labels.len(), 2);

    let name = &chrome.labels[0];
    assert_eq!(name.text, "Frame 1");
    assert_eq!((name.anchor_x, name.anchor_y), (1.0, 2.0));
    assert_eq!((name.tangent_x, name.tangent_y), (0.6, 0.8));
    assert_eq!((name.normal_x, name.normal_y), (0.8, -0.6));
    assert_eq!(name.gap_px, 6.0);
    assert_eq!(name.font_size, 11.0);
    assert_eq!(name.color, 0xFFFFFFFF);
    assert_eq!(name.align, ChromeLabelAlign::Start);

    let badge = &chrome.labels[1];
    assert_eq!(badge.text, "120 × 64");
    assert_eq!((badge.anchor_x, badge.anchor_y), (-3.5, 7.25));
    assert_eq!((badge.tangent_x, badge.tangent_y), (1.0, 0.0));
    assert_eq!((badge.normal_x, badge.normal_y), (0.0, 1.0));
    assert_eq!(badge.gap_px, 8.0);
    assert_eq!(badge.font_size, 10.0);
    assert_eq!(badge.color, 0x0D99FFFF);
    assert_eq!(badge.align, ChromeLabelAlign::Center);

    // Cursor name from the trailing blob.
    assert_eq!(chrome.cursors.len(), 1);
    let cursor = &chrome.cursors[0];
    assert_eq!(cursor.name, "Ann");
    assert_eq!((cursor.x, cursor.y), (30.0, 40.0));
    assert_eq!(cursor.color, 0xFF00FFFF);

    // Corner-radius handles: the eligible node's world box + the four effective
    // radii (TL/TR/BR/BL). The TS encoder wrote raw radii (no inset math); the
    // Rust pass applies the screen-px offsets at draw time.
    assert_eq!(chrome.corner_handles.len(), 1);
    assert_eq!(
        chrome.corner_handles[0],
        ChromeCornerHandles {
            bbox: ChromeStateBox {
                x: 10.0,
                y: 20.0,
                w: 100.0,
                h: 50.0,
                rotation: 0.5,
                skew: -0.25,
            },
            radii: [4.0, 8.0, 12.0, 16.0],
        }
    );

    // Path-edit overlay vertex: ABSOLUTE world anchor + the two handle ENDPOINTS
    // (the TS collector applied the node's effective world affine; the wire
    // carries world points, not offsets). Both handles present here.
    assert_eq!(chrome.path_vertices.len(), 1);
    assert_eq!(
        chrome.path_vertices[0],
        ChromePathVertex {
            ax: 200.0,
            ay: 210.0,
            in_x: 190.0,
            in_y: 205.0,
            out_x: 215.0,
            out_y: 218.0,
            has_in: true,
            has_out: true,
        }
    );

    // Live-measurement dimension lines: PURE WORLD segments (the TS collector
    // emits the segment; the distance NUMBER rides the label path). Line 0 = a
    // plain drag gap (both end-ticks, no equal mark); line 1 = a 7c.3
    // equal-spacing segment carrying the new equalMark flag bit.
    assert_eq!(chrome.measure_lines.len(), 2);
    assert_eq!(
        chrome.measure_lines[0],
        ChromeMeasureLine {
            x1: 50.0,
            y1: 60.0,
            x2: 150.0,
            y2: 60.0,
            start_tick: true,
            end_tick: true,
            equal_mark: false,
        }
    );
    assert_eq!(
        chrome.measure_lines[1],
        ChromeMeasureLine {
            x1: 50.0,
            y1: 80.0,
            x2: 150.0,
            y2: 80.0,
            start_tick: true,
            end_tick: false,
            equal_mark: true,
        }
    );

    // Remote-collaborator selection box (7f.3): a rotated world box in the peer's
    // color. The TS encoder wrote the dedicated remoteSelectionRecord; the Rust
    // decoder reads it back, proving the new wire path round-trips cross-language.
    assert_eq!(chrome.remote_selections.len(), 1);
    assert_eq!(
        chrome.remote_selections[0],
        ChromeRemoteSelection {
            bbox: ChromeStateBox {
                x: 70.0,
                y: 80.0,
                w: 60.0,
                h: 40.0,
                rotation: 0.3,
                // No shear field on the remote-selection record (see
                // `ChromeBox`). It decodes to the identity.
                skew: 0.0,
            },
            color: 0x33CC88FF,
        }
    );

    // Pen-creation guides (9b.12): a rubber-band segment + a hint+connect
    // affordance. The TS encoder wrote the dedicated penGuideRecord; the Rust
    // decoder reads it back, proving the new wire path round-trips cross-language.
    assert_eq!(chrome.pen_guides.len(), 2);
    assert_eq!(
        chrome.pen_guides[0],
        ChromePenGuide {
            x1: 300.0,
            y1: 310.0,
            x2: 330.0,
            y2: 340.0,
            is_rubber_band: true,
            is_hint: false,
            is_connect: false,
        }
    );
    assert_eq!(
        chrome.pen_guides[1],
        ChromePenGuide {
            x1: 300.0,
            y1: 310.0,
            x2: 0.0,
            y2: 0.0,
            is_rubber_band: false,
            is_hint: true,
            is_connect: true,
        }
    );

    // Layout-grid overlay bands (L2b): a 2-column grid's two vertical world bands.
    // The TS encoder wrote the dedicated layoutGridRecord group (APPENDED after the
    // pen guides); the Rust decoder reads it back at that position, proving the
    // appended wire path round-trips cross-language + sits where the reader walks.
    assert_eq!(chrome.layout_grids.len(), 2);
    assert_eq!(
        chrome.layout_grids[0],
        ChromeLayoutGrid {
            x: 400.0,
            y: 410.0,
            w: 20.0,
            h: 200.0,
            color: 0xFF000033
        }
    );
    assert_eq!(
        chrome.layout_grids[1],
        ChromeLayoutGrid {
            x: 440.0,
            y: 410.0,
            w: 20.0,
            h: 200.0,
            color: 0xFF000033
        }
    );

    assert_eq!(
        chrome.component_set_outlines,
        vec![ChromeStateBox {
            x: 11.0,
            y: 12.0,
            w: 130.0,
            h: 90.0,
            rotation: 0.0,
            skew: 0.0,
        }]
    );
}

#[test]
fn chrome_auto_layout_marks_roundtrip() {
    use render_core::scene::chrome_state::{decode_chrome, ChromeAutoLayoutMarkKind as Kind};
    let chrome = decode_chrome(include_bytes!("fixtures/chrome.bin")).unwrap();
    assert_eq!(chrome.auto_layout_marks.len(), 5);
    for (index, mark) in chrome.auto_layout_marks.iter().enumerate() {
        assert_eq!(
            mark.kind,
            [
                Kind::ContentDash,
                Kind::GapBand,
                Kind::GapHandle,
                Kind::PaddingHandle,
                Kind::InsertionSlot
            ][index]
        );
        assert_eq!(
            mark.points,
            [(-10.5, 20.0), (5.0, -7.25), (9.0, 11.0), (-3.0, 8.0)]
        );
        assert_eq!(
            mark.color,
            if index % 2 == 0 {
                0x0d99ffff
            } else {
                0xff55aa88
            }
        );
        assert_eq!(mark.emphasized, index % 2 == 0);
    }
}

#[test]
fn v2_instance_snapshot() {
    // An instance node (kind=instance) carries its variant's interned id in the
    // CORE `_reserved` slot. This pins the Rust reader's `_reserved` →
    // `instance_variant` decode against the TS writer cross-language.
    assert_fixture_v2(&["v2-instance-snapshot.bin"], "v2-instance-snapshot");
}

#[test]
fn v2_advanced_sections() {
    // Closes the cross-language coverage gap for four wire fields that were
    // previously verified on only ONE side (and passed the dump by mutual
    // omission): a dashed stroke's `cap` / `dash` intervals / `dash_phase`, an
    // effect's `blend_mode`, an image's `TILE`-flag `tile_scale`, and the
    // componentProps section (bit 128) in BOTH roles (a variant-child's refs +
    // an instance's bool/text/ref values). The Rust reader decodes each field
    // and `dump_json_v2` now emits it, so this equality is a real TS-encode →
    // Rust-decode proof for all four, not a mutual absence.
    assert_fixture_v2(&["v2-advanced-sections.bin"], "v2-advanced-sections");

    // Direct structural assertions on the decoded pool (independent of the dump).
    let buf = std::fs::read(fixtures_dir().join("v2-advanced-sections.bin"))
        .expect("read v2-advanced-sections.bin");
    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buf).expect("advanced-sections delta applies");

    // The dashed rect: round cap, [6,3] dash, phase 2, on its single stroke.
    let dashed = pool
        .ids()
        .filter_map(|id| pool.get(id))
        .find(|s| !s.strokes.is_empty() && !s.strokes[0].dash.is_empty())
        .expect("dashed stroke present");
    let stroke = &dashed.strokes[0];
    assert_eq!(stroke.cap, StrokeCap::Round);
    assert_eq!(stroke.dash, vec![6.0, 3.0]);
    assert_eq!(stroke.dash_phase, 2.0);
    // Its dropShadow carries the linear-dodge blend.
    assert_eq!(dashed.effects[0].blend_mode, BlendMode::LinearDodge);

    // The tiled image: fit Tile + a non-default tile_scale reached the reader.
    let tiled = pool
        .ids()
        .filter_map(|id| pool.get(id))
        .find(|s| s.image.as_ref().is_some_and(|i| i.fit == ImageFit::Tile))
        .expect("tiled image present");
    assert_eq!(tiled.image.as_ref().unwrap().tile_scale, Some(2.5));
    assert!(tiled.image.as_ref().unwrap().pixelated);

    // The instance carries all three PropValue kinds (bool, text, ref).
    let instance = pool
        .ids()
        .filter_map(|id| pool.get(id))
        .find(|s| s.component_props.is_some())
        .expect("instance with componentProps present");
    let values = instance.component_props.as_ref().unwrap();
    assert!(values
        .iter()
        .any(|(_, v)| matches!(v, PropValue::Bool(false))));
    assert!(values
        .iter()
        .any(|(_, v)| matches!(v, PropValue::Text(t) if t == "Hi")));
    assert!(values.iter().any(|(_, v)| matches!(v, PropValue::Ref(_))));

    // A variant-child carries the componentProps REFS role (visible bound, others not).
    let child = pool
        .ids()
        .filter_map(|id| pool.get(id))
        .find(|s| s.component_prop_refs.is_some())
        .expect("variant-child with component_prop_refs present");
    let refs = child.component_prop_refs.unwrap();
    assert!(refs[0].is_some(), "visible ref bound");
    assert_eq!(refs[1], None, "characters ref unbound");
    assert_eq!(refs[2], None, "mainComponent ref unbound");
}

#[test]
fn v2_position_retains_untouched_sections() {
    assert_fixture_v2(
        &[
            "v2-position-retained.bulk.bin",
            "v2-position-retained.delta.bin",
        ],
        "v2-position-retained",
    );
}

#[test]
fn v2_fills_retain_everything_else() {
    assert_fixture_v2(
        &["v2-fills-retained.bulk.bin", "v2-fills-retained.delta.bin"],
        "v2-fills-retained",
    );
}

#[test]
fn retired_overlay_fixture_matches_current_chrome_without_a_presentation_effect() {
    let current = fs::read(fixtures_dir().join("chrome.bin")).unwrap();
    let legacy = fs::read(fixtures_dir().join("chrome-retired-overlay.bin")).unwrap();
    let current = decode_chrome(&current).unwrap();
    let legacy = decode_chrome(&legacy).unwrap();
    assert_eq!(legacy, current);
}
