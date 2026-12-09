use super::job::EXPORT_WALK_POPS_PER_CHUNK;
use super::*;

use crate::delta::generated_layout_v2::SECTION_BIT_TEXT;
use crate::render::engine::text_overrides::{
    export_override_job_touches_for_test, reset_export_override_job_touches_for_test,
};
use crate::render::{FrameType, InstantClock, RenderState, Viewport};
use crate::scene::paint_data::{
    AutoResize, BlendMode, Fill, ImageFit, ImageRef, LetterSpacingUnit, LineHeightUnit, ListStyle,
    Paint, Stroke, StrokeCap, StrokePosition, TextAlign, TextCase, TextDecoration, TextTruncation,
    VerticalAlign,
};
use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides, Kind, Shape};
use crate::scene::shapes_pool::ROOT_PARENT;
use crate::text::doc::{TextData, TextParagraph, TextSpan};

const SLICE_ID: u32 = 90;

fn state() -> Option<RenderState> {
    let (ctx, screen) = crate::platform::metal::offscreen_pair(8, 8)?;
    let mut state = RenderState::new(ctx, screen, Viewport::default());
    crate::testing::configure_test_background(&mut state);
    state.pool.upsert(Shape {
        id: SLICE_ID,
        parent: ROOT_PARENT,
        kind: Kind::Slice,
        w: 1.0,
        h: 1.0,
        ..Shape::default()
    });
    Some(state)
}

fn begin_slice_export(state: &mut RenderState) -> ExportRequestId {
    state.begin_node_export(NodeExportRequest {
        node_id: SLICE_ID,
        scale: 1.0,
        format: EXPORT_FORMAT_PNG,
        quality: 100,
        contents_only: true,
        time_s: 0.0,
    })
}

fn text_data(paragraphs: usize) -> TextData {
    let paragraph = || TextParagraph {
        align: TextAlign::Left,
        list_style: ListStyle::None,
        paragraph_spacing: 0.0,
        paragraph_indent: 0.0,
        list_level: 0,
        wrap_strategy: Default::default(),
        spans: vec![TextSpan {
            font_id: 0,
            font_alias: "inter-400-normal".to_string(),
            pm_start: 0,
            text: "x".to_string(),
            font_size: 12.0,
            font_weight: 400,
            fills: vec![crate::scene::paint_data::Fill {
                visible: true,
                opacity: 1.0,
                blend_mode: crate::scene::paint_data::BlendMode::Normal,
                paint: crate::scene::paint_data::Paint::Solid { rgba: 0x101010ff },
            }],
            letter_spacing: 0.0,
            letter_spacing_unit: LetterSpacingUnit::Px,
            line_height: 0.0,
            line_height_unit: LineHeightUnit::Auto,
            italic: false,
            text_case: TextCase::None,
            decoration: TextDecoration::None,
            decoration_style: 0,
            decoration_color: 0,
            decoration_thickness: 0.0,
            decoration_offset: 0.0,
        }],
    };
    TextData {
        auto_resize: AutoResize::Fixed,
        vertical_align: VerticalAlign::Top,
        truncation: TextTruncation::None,
        max_lines: None,
        paragraphs: (0..paragraphs).map(|_| paragraph()).collect(),
    }
}

#[test]
fn slice_start_does_not_touch_unreferenced_pinned_assets_or_fonts() {
    let Some(mut state) = state() else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    const RESOURCES: u32 = 8;
    for id in 0..RESOURCES {
        state.register_asset(id, vec![id as u8; 1024 * 1024]);
        state.register_font(
            100 + id,
            100 + id,
            include_bytes!("../../../text/text_fonts/Inter-Regular.ttf"),
            400,
            0,
            0,
        );
    }
    state.assets.reset_export_snapshot_touches_for_test();
    state.fonts.reset_export_snapshot_touches_for_test();

    let request = begin_slice_export(&mut state);

    assert_eq!(state.export_status(request), ExportStatus::Active);
    assert_eq!(
        (
            state.assets.export_snapshot_touches_for_test(),
            state.fonts.export_snapshot_touches_for_test(),
        ),
        (0, 0),
        "resource discovery must select effective references before snapshots touch payloads",
    );
}

#[test]
fn oversized_single_occurrence_text_job_is_rejected_before_clone_or_layout() {
    let Some(mut state) = state() else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    const LIBRARY: u32 = 9;
    const VARIANT: u32 = 10;
    const TEXT: u32 = 11;
    const INSTANCE: u32 = 20;
    state.pool.upsert(Shape {
        id: LIBRARY,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        visible: false,
        ..Shape::default()
    });
    state.pool.upsert(Shape {
        id: VARIANT,
        parent: LIBRARY,
        kind: Kind::Frame,
        w: 1.0,
        h: 1.0,
        ..Shape::default()
    });
    state.pool.upsert(Shape {
        id: TEXT,
        parent: VARIANT,
        kind: Kind::Text,
        w: 1.0,
        h: 1.0,
        text: Some(text_data(1)),
        ..Shape::default()
    });
    state.pool.upsert(Shape {
        id: INSTANCE,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        instance_variant: Some(VARIANT),
        instance_overrides: Some(InstanceOverrides {
            hash: 1,
            records: vec![InstanceNodeOverride {
                source_id: TEXT,
                section_mask: SECTION_BIT_TEXT,
                text: Some(text_data(520)),
                ..InstanceNodeOverride::default()
            }],
        }),
        ..Shape::default()
    });
    reset_export_override_job_touches_for_test();
    let request = begin_slice_export(&mut state);

    let clock = InstantClock::default();
    let mut steps = 0;
    loop {
        let frame = state.export_step(0.0, &clock);
        steps += 1;
        assert_eq!(
            export_override_job_touches_for_test(),
            (0, 0),
            "step {steps} retained or shaped an oversized job before rejecting it",
        );
        if frame == FrameType::Full {
            break;
        }
        assert!(steps < 32, "oversized text admission did not converge");
    }
    assert_eq!(
        state.export_status(request),
        ExportStatus::ResourceBytes,
        "the working-set bound must reject before retaining or shaping one oversized job",
    );
}

#[test]
fn zero_budget_resumes_inside_one_occurrences_repeated_resource_payload() {
    let Some(mut state) = state() else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    const ASSET: u32 = 77;
    const ITEMS: usize = EXPORT_WALK_POPS_PER_CHUNK * 4;
    let image = ImageRef {
        asset_id: ASSET,
        fit: ImageFit::Fill,
        ..ImageRef::default()
    };
    let mut text = text_data(1);
    let span = text.paragraphs[0].spans[0].clone();
    text.paragraphs[0].spans = vec![span; ITEMS];
    state.pool.upsert(Shape {
        id: 10,
        parent: ROOT_PARENT,
        kind: Kind::Text,
        w: 1.0,
        h: 1.0,
        fills: vec![
            Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: Paint::Image { image },
            };
            ITEMS
        ],
        text: Some(text),
        ..Shape::default()
    });
    let request = begin_slice_export(&mut state);
    let clock = InstantClock::default();
    let mut previous = 0usize;
    let mut steps = 0usize;
    loop {
        let frame = state.export_step(0.0, &clock);
        steps += 1;
        if let Some((_, job)) = state.export_queue.active() {
            let inspected = job.resource_items_inspected;
            assert!(
                inspected - previous <= EXPORT_WALK_POPS_PER_CHUNK,
                "one spent-deadline step inspected {} payload items",
                inspected - previous,
            );
            previous = inspected;
        }
        if frame == FrameType::Full {
            break;
        }
        assert!(steps < 64, "resource scan did not resume to completion");
    }
    assert_eq!(state.export_status(request), ExportStatus::Completed);
    assert!(
        previous >= ITEMS * 2,
        "duplicate image and font references must still consume inspection work",
    );
}

#[test]
fn zero_budget_resumes_while_selecting_one_occurrences_text_stroke() {
    let Some(mut state) = state() else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    const ITEMS: usize = EXPORT_WALK_POPS_PER_CHUNK * 4;
    let stroke = Stroke {
        visible: false,
        blend_mode: BlendMode::Normal,
        position: StrokePosition::Center,
        cap: StrokeCap::Butt,
        opacity: 1.0,
        width: 1.0,
        dash: Vec::new(),
        dash_phase: 0.0,
        paint: Paint::Solid { rgba: 0xff0000ff },
        border_contour: None,
    };
    state.pool.upsert(Shape {
        id: 10,
        parent: ROOT_PARENT,
        kind: Kind::Text,
        w: 1.0,
        h: 1.0,
        strokes: vec![stroke; ITEMS],
        text: Some(text_data(1)),
        ..Shape::default()
    });
    let request = begin_slice_export(&mut state);
    let clock = InstantClock::default();
    let mut previous = 0usize;
    let mut steps = 0usize;
    loop {
        let frame = state.export_step(0.0, &clock);
        steps += 1;
        if let Some((_, job)) = state.export_queue.active() {
            let inspected = job.resource_items_inspected;
            assert!(
                inspected - previous <= EXPORT_WALK_POPS_PER_CHUNK,
                "one spent-deadline step inspected {} text strokes",
                inspected - previous,
            );
            previous = inspected;
        }
        if frame == FrameType::Full {
            break;
        }
        assert!(
            steps < 64,
            "text stroke selection did not resume to completion"
        );
    }
    assert_eq!(state.export_status(request), ExportStatus::Completed);
    assert!(
        previous >= ITEMS,
        "every candidate stroke must consume bounded resource work"
    );
}

#[test]
fn zero_budget_resumes_while_indexing_one_instances_override_records() {
    let Some(mut state) = state() else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    const VARIANT: u32 = 10;
    const INSTANCE: u32 = 20;
    const ITEMS: usize = EXPORT_WALK_POPS_PER_CHUNK * 4;
    state.pool.upsert(Shape {
        id: VARIANT,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        w: 1.0,
        h: 1.0,
        ..Shape::default()
    });
    state.pool.upsert(Shape {
        id: INSTANCE,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        instance_variant: Some(VARIANT),
        instance_overrides: Some(InstanceOverrides {
            hash: 1,
            records: (0..ITEMS)
                .map(|index| InstanceNodeOverride {
                    source_id: 10_000 + u32::try_from(index).expect("test id"),
                    scope: vec![u32::try_from(index).expect("test scope")],
                    ..InstanceNodeOverride::default()
                })
                .collect(),
        }),
        ..Shape::default()
    });
    let request = begin_slice_export(&mut state);
    let clock = InstantClock::default();
    let mut previous = 0usize;
    let mut steps = 0usize;
    loop {
        let frame = state.export_step(0.0, &clock);
        steps += 1;
        if let Some((_, job)) = state.export_queue.active() {
            let work = job.resource_walk.resolution_work_units();
            assert!(
                work - previous <= EXPORT_WALK_POPS_PER_CHUNK,
                "one spent-deadline step indexed {} override units",
                work - previous,
            );
            previous = work;
        }
        if frame == FrameType::Full {
            break;
        }
        assert!(steps < 64, "override indexing did not resume to completion");
    }
    assert_eq!(state.export_status(request), ExportStatus::Completed);
    assert!(
        previous >= ITEMS * 2,
        "records and scope entries must be charged"
    );
}

#[test]
fn zero_budget_resumes_across_hidden_document_occurrences() {
    let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(8, 8) else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    let mut state = RenderState::new(ctx, screen, Viewport::default());
    crate::testing::configure_test_background(&mut state);
    const HIDDEN_ROOTS: u32 = (EXPORT_WALK_POPS_PER_CHUNK as u32) * 4 + 1;
    for offset in 0..HIDDEN_ROOTS {
        state.pool.upsert(Shape {
            id: 1_000 + offset,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            visible: false,
            w: 1.0,
            h: 1.0,
            ..Shape::default()
        });
    }
    state.pool.upsert(Shape {
        id: SLICE_ID,
        parent: ROOT_PARENT,
        kind: Kind::Slice,
        w: 1.0,
        h: 1.0,
        ..Shape::default()
    });

    let request = begin_slice_export(&mut state);
    let clock = InstantClock::default();
    let mut previous = 0usize;
    let mut steps = 0usize;
    loop {
        let frame = state.export_step(0.0, &clock);
        steps += 1;
        if let Some((_, job)) = state.export_queue.active() {
            let work = job.resource_walk.resolution_work_units();
            assert!(
                work - previous <= EXPORT_WALK_POPS_PER_CHUNK,
                "one spent-deadline step resolved {} hidden occurrences",
                work - previous,
            );
            previous = work;
        }
        if frame == FrameType::Full {
            break;
        }
        assert!(steps < 128, "hidden occurrence discovery did not converge");
    }
    assert_eq!(state.export_status(request), ExportStatus::Completed);
    assert!(
        previous >= HIDDEN_ROOTS as usize,
        "the oracle must traverse every hidden root"
    );
}

#[test]
fn zero_budget_resumes_while_reducing_many_inherited_override_layers() {
    let Some(mut state) = state() else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    const DEPTH: u32 = 256;
    const LIBRARY: u32 = 9;
    const FIRST_VARIANT: u32 = 10_000;
    const FIRST_INSTANCE: u32 = 20_000;
    const LEAF: u32 = 30_000;
    state.pool.upsert(Shape {
        id: LIBRARY,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        visible: false,
        ..Shape::default()
    });
    for level in 0..DEPTH {
        let variant = FIRST_VARIANT + level;
        state.pool.upsert(Shape {
            id: variant,
            parent: LIBRARY,
            kind: Kind::Frame,
            w: 1.0,
            h: 1.0,
            ..Shape::default()
        });
        if level + 1 == DEPTH {
            state.pool.upsert(Shape {
                id: LEAF,
                parent: variant,
                kind: Kind::Frame,
                w: 1.0,
                h: 1.0,
                fills: vec![Fill {
                    visible: true,
                    opacity: 1.0,
                    blend_mode: BlendMode::Normal,
                    paint: Paint::Solid { rgba: 0xff0000ff },
                }],
                ..Shape::default()
            });
        }
    }
    for level in 0..DEPTH {
        let id = if level == 0 {
            1
        } else {
            FIRST_INSTANCE + level - 1
        };
        let parent = if level == 0 {
            ROOT_PARENT
        } else {
            FIRST_VARIANT + level - 1
        };
        state.pool.upsert(Shape {
            id,
            parent,
            kind: Kind::Instance,
            instance_variant: Some(FIRST_VARIANT + level),
            instance_overrides: Some(InstanceOverrides {
                hash: u64::from(level + 1),
                records: vec![InstanceNodeOverride {
                    source_id: LEAF,
                    scope: (level..DEPTH - 1)
                        .map(|nested| FIRST_INSTANCE + nested)
                        .collect(),
                    core_mask:
                        crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_OPACITY,
                    opacity: 0.5,
                    ..InstanceNodeOverride::default()
                }],
            }),
            ..Shape::default()
        });
    }

    let request = begin_slice_export(&mut state);
    let clock = InstantClock::default();
    let mut previous = 0usize;
    let mut steps = 0usize;
    loop {
        let frame = state.export_step(0.0, &clock);
        steps += 1;
        if let Some((_, job)) = state.export_queue.active() {
            let work = job.resource_walk.resolution_work_units();
            assert!(
                work - previous <= EXPORT_WALK_POPS_PER_CHUNK * 12,
                "one spent-deadline step reduced {} inherited override units",
                work - previous
            );
            previous = work;
        }
        if frame == FrameType::Full {
            break;
        }
        assert!(steps < 512, "inherited override reduction did not converge");
    }
    assert_eq!(exported_pixel(&mut state, request), [255, 0, 0, 128]);
}

fn exported_pixel(state: &mut RenderState, request: ExportRequestId) -> [u8; 4] {
    let artifact = match state.take_export_outcome(request) {
        Some(ExportOutcome::Completed(artifact)) => artifact,
        outcome => panic!("deeply nested export returned {outcome:?}"),
    };
    use skia_safe::{image::CachingHint, AlphaType, ColorType, Data, Image, ImageInfo};
    let image = Image::from_encoded(Data::new_copy(&artifact.bytes)).expect("decode export");
    let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
    let mut pixel = [0u8; 4];
    assert!(image.read_pixels(&info, &mut pixel, 4, (0, 0), CachingHint::Allow));
    pixel
}

#[test]
fn deep_hierarchy_exports_frames_and_nested_component_overrides() {
    const DEPTH: u32 = 12_000;
    const FRAME: u32 = 1_000;
    const INSTANCE: u32 = FRAME + DEPTH;
    const LEAF: u32 = INSTANCE + DEPTH;
    const LIBRARY: u32 = 9;
    for components in [false, true] {
        let Some(mut state) = state() else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        state.pool.upsert(Shape {
            id: LIBRARY,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            visible: false,
            ..Shape::default()
        });
        for level in 0..DEPTH {
            let parent = if components {
                LIBRARY
            } else if level == 0 {
                ROOT_PARENT
            } else {
                FRAME + level - 1
            };
            state.pool.upsert(Shape {
                id: FRAME + level,
                parent,
                kind: Kind::Frame,
                w: 1.,
                h: 1.,
                ..Shape::default()
            });
            if components {
                let overrides = (level == 0).then(|| InstanceOverrides {
                    hash: 42,
                    records: vec![InstanceNodeOverride {
                        source_id: LEAF,
                        scope: (1..DEPTH).map(|level| INSTANCE + level).collect(),
                        core_mask:
                            crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_OPACITY,
                        opacity: 0.5,
                        ..Default::default()
                    }],
                });
                state.pool.upsert(Shape {
                    id: INSTANCE + level,
                    kind: Kind::Instance,
                    parent: if level == 0 {
                        ROOT_PARENT
                    } else {
                        FRAME + level - 1
                    },
                    instance_variant: Some(FRAME + level),
                    instance_overrides: overrides,
                    ..Shape::default()
                });
            }
        }
        state.pool.upsert(Shape {
            id: LEAF,
            parent: FRAME + DEPTH - 1,
            kind: Kind::Rect,
            w: 1.,
            h: 1.,
            fills: vec![Fill {
                visible: true,
                opacity: 1.,
                blend_mode: BlendMode::Normal,
                paint: Paint::Solid { rgba: 0xff0000ff },
            }],
            ..Shape::default()
        });
        let request = begin_slice_export(&mut state);
        let clock = InstantClock::default();
        while state.export_step(100., &clock) != FrameType::Full {}
        assert_eq!(
            state.export_status(request),
            ExportStatus::Completed,
            "depth {DEPTH}, components {components}"
        );
        assert_eq!(
            exported_pixel(&mut state, request),
            [255, 0, 0, if components { 128 } else { 255 }]
        );
    }
}

#[test]
fn encoded_dimensions_are_rejected_before_decode_exceeds_the_raster_budget() {
    let Some(mut state) = state() else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    const ASSET: u32 = 77;
    let mut png_header = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR".to_vec();
    png_header.extend_from_slice(&10_000u32.to_be_bytes());
    png_header.extend_from_slice(&10_000u32.to_be_bytes());
    png_header.extend_from_slice(&[8, 6, 0, 0, 0]);
    state.register_asset(ASSET, png_header);
    state.pool.upsert(Shape {
        id: 10,
        parent: ROOT_PARENT,
        kind: Kind::Image,
        w: 1.0,
        h: 1.0,
        image: Some(ImageRef {
            asset_id: ASSET,
            fit: ImageFit::Fill,
            ..ImageRef::default()
        }),
        ..Shape::default()
    });
    crate::metrics::reset_frame_metrics();
    let request = begin_slice_export(&mut state);
    let clock = InstantClock::default();
    while state.export_step(f64::INFINITY, &clock) != FrameType::Full {}

    // The decode cannot fit even at the 1 × 1 the slice draws it at: the image
    // is a reported placeholder, and the rest of the export still completes.
    match state.take_export_outcome(request) {
        Some(ExportOutcome::Completed(artifact)) => assert_eq!(artifact.images_omitted, vec![10]),
        outcome => panic!("expected a completed export, got {outcome:?}"),
    }
    assert_eq!(
        crate::metrics::frame_metrics().image_decodes,
        0,
        "header dimensions must reject the asset before Image::from_encoded",
    );
}

#[test]
fn a_raised_text_budget_admits_a_page_the_default_refuses() {
    const TEXT: u32 = 30;
    let run = |budget: Option<usize>| -> Option<ExportStatus> {
        let mut state = state()?;
        state.pool.upsert(Shape {
            id: TEXT,
            parent: ROOT_PARENT,
            kind: Kind::Text,
            w: 200.0,
            h: 200.0,
            // ~600 paragraphs: past the default budget's ~500-paragraph admission.
            text: Some(text_data(600)),
            ..Shape::default()
        });
        let request = NodeExportRequest {
            node_id: TEXT,
            scale: 0.25,
            format: EXPORT_FORMAT_PNG,
            quality: 100,
            contents_only: false,
            time_s: 0.0,
        };
        let id = match budget {
            None => state.begin_node_export(request),
            Some(bytes) => state.begin_node_export_with_text_budget(request, bytes),
        };
        let clock = InstantClock::default();
        for _ in 0..10_000 {
            if !matches!(
                state.export_status(id),
                ExportStatus::Queued | ExportStatus::Active
            ) {
                break;
            }
            state.export_step(4.0, &clock);
        }
        Some(state.export_status(id))
    };
    let Some(default) = run(None) else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    assert_eq!(default, ExportStatus::ResourceBytes);
    assert_eq!(
        run(Some(0)),
        Some(ExportStatus::ResourceBytes),
        "0 asks for the default"
    );
    assert_eq!(run(Some(96 * 1024 * 1024)), Some(ExportStatus::Completed));
}

#[test]
fn a_region_export_takes_the_text_budget_its_page_needs() {
    const TEXT: u32 = 30;
    let run = |budget: Option<usize>| -> Option<ExportStatus> {
        let mut state = state()?;
        state.pool.upsert(Shape {
            id: TEXT,
            parent: ROOT_PARENT,
            kind: Kind::Text,
            w: 200.0,
            h: 200.0,
            // ~600 paragraphs: past the default budget's ~500-paragraph admission.
            text: Some(text_data(600)),
            ..Shape::default()
        });
        let request = RegionExportRequest {
            viewport_x: 0.0,
            viewport_y: 0.0,
            scale: 0.25,
            width: 64.0,
            height: 64.0,
            dpr: 1.0,
            background_rgb: 0xffffff,
        };
        let id = match budget {
            None => state.begin_region_export(request),
            Some(bytes) => {
                state.begin_region_export_with_text_budget(request, RegionExportFormat::Jpeg, bytes)
            }
        };
        let clock = InstantClock::default();
        for _ in 0..10_000 {
            if !matches!(
                state.export_status(id),
                ExportStatus::Queued | ExportStatus::Active
            ) {
                break;
            }
            state.export_step(4.0, &clock);
        }
        Some(state.export_status(id))
    };
    let Some(default) = run(None) else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    assert_eq!(default, ExportStatus::ResourceBytes);
    assert_eq!(
        run(Some(0)),
        Some(ExportStatus::ResourceBytes),
        "0 asks for the default"
    );
    assert_eq!(run(Some(96 * 1024 * 1024)), Some(ExportStatus::Completed));
}
