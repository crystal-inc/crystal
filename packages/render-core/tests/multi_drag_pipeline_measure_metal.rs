//! Manual, headless measurement of the native half of a multi-selection drag.
//! Run explicitly with:
//! `cargo test --manifest-path packages/render-core/Cargo.toml --features metal \
//!   --test multi_drag_pipeline_measure_metal -- --ignored --nocapture`

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::Instant;

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    IMAGE_FIT_FILL, KIND_FRAME, KIND_IMAGE, KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H,
    OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X,
    OFFSET_Y, OFFSET__RESERVED, OP_UPSERT, PAINT_SOLID, SECTION_BIT_FILLS, SECTION_BIT_IMAGE,
    UPSERT_CORE_SIZE,
};
use render_core::metrics::{frame_metrics, FrameMetrics};
use render_core::render::{InstantClock, RenderState, Viewport};
use serde_json::json;
use skia_safe::{
    gpu::{self, Budgeted, SurfaceOrigin},
    AlphaType, BlendMode, Color, ColorType, ImageInfo, Paint, PictureRecorder, Rect, Surface,
};

const SURFACE_W: i32 = 1_200;
const SURFACE_H: i32 = 800;
const WARMUP_FRAMES: u32 = 10;
const MEASURED_FRAMES: u32 = 60;

fn core_bytes(id: u32, x: f32, y: f32) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&0u32.to_le_bytes());
    core[OFFSET_KIND] = KIND_RECT;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&24.0f32.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&24.0f32.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
        .copy_from_slice(&SECTION_BIT_FILLS.to_le_bytes());
    core[OFFSET__RESERVED..OFFSET__RESERVED + 4].copy_from_slice(&0u32.to_le_bytes());
    core
}

fn fills_section() -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.push(1);
    bytes.push(BLEND_NORMAL);
    bytes.extend_from_slice(&[0u8; 2]);
    bytes.extend_from_slice(&1.0f32.to_le_bytes());
    bytes.push(PAINT_SOLID);
    bytes.extend_from_slice(&0x3C5F81FFu32.to_le_bytes());
    bytes
}

fn flat_scene(count: u32) -> Vec<u8> {
    let columns = (count as f64).sqrt().ceil() as u32;
    let fills = fills_section();
    let mut bytes = Vec::with_capacity(12 + count as usize * 96);
    bytes.extend_from_slice(&DELTA_MAGIC_BYTES);
    bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&count.to_le_bytes());
    bytes.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    for index in 0..count {
        let id = index + 1;
        let x = (index % columns) as f32 * 32.0;
        let y = (index / columns) as f32 * 32.0;
        let core = core_bytes(id, x, y);
        bytes.push(OP_UPSERT);
        bytes.extend_from_slice(&[0u8; 3]);
        bytes.extend_from_slice(&((core.len() + fills.len()) as u32).to_le_bytes());
        bytes.extend_from_slice(&core);
        bytes.extend_from_slice(&fills);
    }
    bytes
}

fn image_scene(count: u32, asset_id: u32) -> Vec<u8> {
    let columns = (count as f64).sqrt().ceil() as u32;
    let mut image = Vec::with_capacity(8);
    image.extend_from_slice(&asset_id.to_le_bytes());
    image.push(IMAGE_FIT_FILL);
    image.extend_from_slice(&[0u8; 3]);
    let mut bytes = Vec::with_capacity(12 + count as usize * 80);
    bytes.extend_from_slice(&DELTA_MAGIC_BYTES);
    bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&count.to_le_bytes());
    bytes.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    for index in 0..count {
        let id = index + 1;
        let x = (index % columns) as f32 * 32.0;
        let y = (index / columns) as f32 * 32.0;
        let mut core = core_bytes(id, x, y);
        core[OFFSET_KIND] = KIND_IMAGE;
        core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
            .copy_from_slice(&SECTION_BIT_IMAGE.to_le_bytes());
        bytes.push(OP_UPSERT);
        bytes.extend_from_slice(&[0u8; 3]);
        bytes.extend_from_slice(&((core.len() + image.len()) as u32).to_le_bytes());
        bytes.extend_from_slice(&core);
        bytes.extend_from_slice(&image);
    }
    bytes
}

fn load_fixture(name: &str) -> Vec<u8> {
    std::fs::read(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/scenes")
            .join(format!("{name}.delta.bin")),
    )
    .unwrap_or_else(|error| panic!("missing {name} fixture: {error}"))
}

fn root_ids_from_bulk_delta(bytes: &[u8]) -> Vec<u32> {
    let record_count = u32::from_le_bytes(bytes[6..10].try_into().unwrap());
    let mut cursor = 12usize;
    let mut roots = Vec::new();
    for _ in 0..record_count {
        let op = bytes[cursor];
        let payload_len =
            u32::from_le_bytes(bytes[cursor + 4..cursor + 8].try_into().unwrap()) as usize;
        let payload = cursor + 8;
        if op == OP_UPSERT && payload_len >= UPSERT_CORE_SIZE {
            let id = u32::from_le_bytes(
                bytes[payload + OFFSET_ID..payload + OFFSET_ID + 4]
                    .try_into()
                    .unwrap(),
            );
            let parent = u32::from_le_bytes(
                bytes[payload + OFFSET_PARENT..payload + OFFSET_PARENT + 4]
                    .try_into()
                    .unwrap(),
            );
            if parent == 0 {
                roots.push(id);
            }
        }
        cursor = payload + payload_len;
    }
    assert_eq!(cursor, bytes.len(), "fixture delta must parse exactly");
    roots
}

fn single_parent_scene(child_count: u32) -> Vec<u8> {
    let columns = (child_count as f64).sqrt().ceil() as u32;
    let rows = child_count.div_ceil(columns);
    let fills = fills_section();
    let record_count = child_count + 1;
    let mut bytes = Vec::with_capacity(12 + record_count as usize * 96);
    bytes.extend_from_slice(&DELTA_MAGIC_BYTES);
    bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&record_count.to_le_bytes());
    bytes.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());

    let mut parent = core_bytes(1, 0.0, 0.0);
    parent[OFFSET_KIND] = KIND_FRAME;
    parent[OFFSET_W..OFFSET_W + 4].copy_from_slice(&(columns as f32 * 32.0).to_le_bytes());
    parent[OFFSET_H..OFFSET_H + 4].copy_from_slice(&(rows as f32 * 32.0).to_le_bytes());
    parent[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&0u16.to_le_bytes());
    bytes.push(OP_UPSERT);
    bytes.extend_from_slice(&[0u8; 3]);
    bytes.extend_from_slice(&(parent.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&parent);

    for index in 0..child_count {
        let id = index + 2;
        let x = (index % columns) as f32 * 32.0;
        let y = (index / columns) as f32 * 32.0;
        let mut core = core_bytes(id, x, y);
        core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&1u32.to_le_bytes());
        bytes.push(OP_UPSERT);
        bytes.extend_from_slice(&[0u8; 3]);
        bytes.extend_from_slice(&((core.len() + fills.len()) as u32).to_le_bytes());
        bytes.extend_from_slice(&core);
        bytes.extend_from_slice(&fills);
    }
    bytes
}

fn single_parent_with_siblings_scene(child_count: u32, sibling_roots: u32) -> Vec<u8> {
    let columns = (child_count as f64).sqrt().ceil() as u32;
    let rows = child_count.div_ceil(columns);
    let fills = fills_section();
    let record_count = child_count + sibling_roots + 1;
    let mut bytes = Vec::with_capacity(12 + record_count as usize * 96);
    bytes.extend_from_slice(&DELTA_MAGIC_BYTES);
    bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&record_count.to_le_bytes());
    bytes.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());

    let mut parent = core_bytes(1, 0.0, 0.0);
    parent[OFFSET_KIND] = KIND_FRAME;
    parent[OFFSET_W..OFFSET_W + 4].copy_from_slice(&(columns as f32 * 32.0).to_le_bytes());
    parent[OFFSET_H..OFFSET_H + 4].copy_from_slice(&(rows as f32 * 32.0).to_le_bytes());
    parent[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&0u16.to_le_bytes());
    bytes.push(OP_UPSERT);
    bytes.extend_from_slice(&[0u8; 3]);
    bytes.extend_from_slice(&(parent.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&parent);

    for index in 0..child_count {
        let id = index + 2;
        let x = (index % columns) as f32 * 32.0;
        let y = (index / columns) as f32 * 32.0;
        let mut core = core_bytes(id, x, y);
        core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&1u32.to_le_bytes());
        bytes.push(OP_UPSERT);
        bytes.extend_from_slice(&[0u8; 3]);
        bytes.extend_from_slice(&((core.len() + fills.len()) as u32).to_le_bytes());
        bytes.extend_from_slice(&core);
        bytes.extend_from_slice(&fills);
    }

    for index in 0..sibling_roots {
        let id = child_count + index + 2;
        let x = (index % columns) as f32 * 32.0;
        let y = (rows + 2 + index / columns) as f32 * 32.0;
        let core = core_bytes(id, x, y);
        bytes.push(OP_UPSERT);
        bytes.extend_from_slice(&[0u8; 3]);
        bytes.extend_from_slice(&((core.len() + fills.len()) as u32).to_le_bytes());
        bytes.extend_from_slice(&core);
        bytes.extend_from_slice(&fills);
    }
    bytes
}

fn distribution(mut values: Vec<f64>) -> serde_json::Value {
    values.sort_by(f64::total_cmp);
    let pick = |quantile: f64| {
        let index = ((values.len() as f64 * quantile).floor() as usize).min(values.len() - 1);
        values[index]
    };
    let mean = values.iter().sum::<f64>() / values.len() as f64;
    json!({
        "p50": pick(0.50),
        "p90": pick(0.90),
        "p95": pick(0.95),
        "p99": pick(0.99),
        "max": values[values.len() - 1],
        "mean": mean,
    })
}

fn metric_ms(frames: &[FrameMetrics], read: impl Fn(&FrameMetrics) -> u32) -> serde_json::Value {
    distribution(
        frames
            .iter()
            .map(|frame| read(frame) as f64 / 1_000.0)
            .collect(),
    )
}

fn counter_distribution(
    frames: &[FrameMetrics],
    read: impl Fn(&FrameMetrics) -> u32,
) -> serde_json::Value {
    distribution(frames.iter().map(|frame| read(frame) as f64).collect())
}

fn measure(count: u32) -> serde_json::Value {
    let (ctx, surface) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
        .expect("multi-drag measurement requires a Metal device");
    let viewport = Viewport {
        scale: 0.25,
        dpr: 2.0,
        surface_w: SURFACE_W as f32,
        surface_h: SURFACE_H as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, surface, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(state.apply_deltas(&flat_scene(count)), 0);
    state.set_viewport(0.0, 0.0, 0.25, SURFACE_W as f32, SURFACE_H as f32, 2.0);
    let clock = InstantClock::new();
    for _ in 0..3 {
        state.render(100_000.0, &clock);
    }

    let mut idle_ms = Vec::new();
    for _ in 0..MEASURED_FRAMES {
        let started = Instant::now();
        state.render(100_000.0, &clock);
        idle_ms.push(started.elapsed().as_secs_f64() * 1_000.0);
    }

    let mut modifier_ms = Vec::new();
    let mut render_ms = Vec::new();
    let mut total_ms = Vec::new();
    let mut metrics = Vec::new();
    let mut first_gesture_frame_ms = 0.0;
    let ids: Vec<u32> = (1..=count).collect();
    for frame in 1..=WARMUP_FRAMES + MEASURED_FRAMES {
        let delta = frame as f32 * 0.5;
        let modifier_started = Instant::now();
        let changed = if frame == 1 {
            state.set_modifier_group(&ids, delta, delta)
        } else {
            state.update_modifier_group(delta, delta)
        };
        let modifier_elapsed = modifier_started.elapsed().as_secs_f64() * 1_000.0;
        assert!(changed, "the shared offset must advance every frame");

        let render_started = Instant::now();
        state.render(100_000.0, &clock);
        let render_elapsed = render_started.elapsed().as_secs_f64() * 1_000.0;
        if frame == 1 {
            first_gesture_frame_ms = modifier_elapsed + render_elapsed;
        }
        if frame > WARMUP_FRAMES {
            modifier_ms.push(modifier_elapsed);
            render_ms.push(render_elapsed);
            total_ms.push(modifier_elapsed + render_elapsed);
            metrics.push(frame_metrics());
        }
    }

    let clean_started = Instant::now();
    assert!(state.clean_modifiers());
    let clean_ms = clean_started.elapsed().as_secs_f64() * 1_000.0;
    let release_render_started = Instant::now();
    state.render(100_000.0, &clock);
    let release_render_ms = release_render_started.elapsed().as_secs_f64() * 1_000.0;
    assert!(
        !state.clean_modifiers(),
        "a completed gesture must leave no overlay behind"
    );

    json!({
        "selectedElements": count,
        "measuredFrames": MEASURED_FRAMES,
        "cachedIdleFrameMs": distribution(idle_ms),
        "firstGestureFrameMs": first_gesture_frame_ms,
        "modifierApplyMs": distribution(modifier_ms),
        "renderMs": distribution(render_ms),
        "totalFrameMs": distribution(total_ms),
        "renderBreakdownMs": {
            "total": metric_ms(&metrics, |frame| frame.total_frame_us),
            "decode": metric_ms(&metrics, |frame| frame.decode_us),
            "instanceSnapshot": metric_ms(&metrics, |frame| frame.instance_snapshot_us),
            "textLayout": metric_ms(&metrics, |frame| frame.text_layout_us),
            "overrideText": metric_ms(&metrics, |frame| frame.override_text_us),
            "tilePaint": metric_ms(&metrics, |frame| frame.tile_paint_us),
            "phantom": metric_ms(&metrics, |frame| frame.phantom_us),
            "blitVisible": metric_ms(&metrics, |frame| frame.blit_visible_us),
            "blitChrome": metric_ms(&metrics, |frame| frame.blit_chrome_us),
            "flushSubmit": metric_ms(&metrics, |frame| frame.flush_submit_us),
            "assetUpgrade": metric_ms(&metrics, |frame| frame.asset_upgrade_us),
            "housekeeping": metric_ms(&metrics, |frame| frame.housekeeping_us),
            "eviction": metric_ms(&metrics, |frame| frame.eviction_us),
            "staleness": metric_ms(&metrics, |frame| frame.staleness_us),
            "reindex": metric_ms(&metrics, |frame| frame.reindex_us),
            "unattributed": metric_ms(&metrics, |frame| frame.unattributed_frame_us),
        },
        "renderWork": {
            "tilesPainted": counter_distribution(&metrics, |frame| frame.tiles_painted),
            "tilesRerastered": counter_distribution(&metrics, |frame| frame.tiles_rerastered),
            "paintWalkNodes": counter_distribution(&metrics, |frame| frame.paint_walk_nodes),
            "tilesBlitted": counter_distribution(&metrics, |frame| frame.tiles_blitted),
        },
        "release": {
            "cleanModifiersMs": clean_ms,
            "renderMs": release_render_ms,
        },
    })
}

fn measure_partial_selection(total: u32, selected: u32) -> serde_json::Value {
    let (ctx, surface) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
        .expect("partial-selection measurement requires a Metal device");
    let viewport = Viewport {
        scale: 0.25,
        dpr: 2.0,
        surface_w: SURFACE_W as f32,
        surface_h: SURFACE_H as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, surface, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(state.apply_deltas(&flat_scene(total)), 0);
    state.set_viewport(0.0, 0.0, 0.25, SURFACE_W as f32, SURFACE_H as f32, 2.0);
    let clock = InstantClock::new();
    for _ in 0..3 {
        state.render(100_000.0, &clock);
    }

    let ids: Vec<u32> = (1..=selected).collect();
    let mut total_ms = Vec::new();
    let mut metrics = Vec::new();
    for frame in 1..=WARMUP_FRAMES + MEASURED_FRAMES {
        let delta = frame as f32 * 0.5;
        let started = Instant::now();
        let changed = if frame == 1 {
            state.set_modifier_group(&ids, delta, delta)
        } else {
            state.update_modifier_group(delta, delta)
        };
        assert!(changed);
        state.render(100_000.0, &clock);
        if frame > WARMUP_FRAMES {
            total_ms.push(started.elapsed().as_secs_f64() * 1_000.0);
            metrics.push(frame_metrics());
        }
    }

    json!({
        "totalElements": total,
        "selectedElements": selected,
        "totalFrameMs": distribution(total_ms),
        "tilePaintMs": metric_ms(&metrics, |frame| frame.tile_paint_us),
        "tilesRerastered": counter_distribution(&metrics, |frame| frame.tiles_rerastered),
        "paintWalkNodes": counter_distribution(&metrics, |frame| frame.paint_walk_nodes),
        "breakdownMs": {
            "decodeAndResourcePrepare": metric_ms(&metrics, |frame| frame.decode_us),
            "blitVisibleTotal": metric_ms(&metrics, |frame| frame.blit_visible_us),
            "directCandidates": metric_ms(&metrics, |frame| frame.direct_candidates_us),
            "directTree": metric_ms(&metrics, |frame| frame.direct_tree_us),
            "directDraw": metric_ms(&metrics, |frame| frame.direct_draw_us),
            "flushSubmit": metric_ms(&metrics, |frame| frame.flush_submit_us),
            "unattributed": metric_ms(&metrics, |frame| frame.unattributed_frame_us),
        },
    })
}

fn measure_warm_image_selection(total: u32, selected: u32) -> serde_json::Value {
    const ASSET_ID: u32 = 73;
    const IMAGE_BYTES: &[u8] = include_bytes!("../golden/image_fit.png");
    let (ctx, surface) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
        .expect("image drag measurement requires a Metal device");
    let viewport = Viewport {
        scale: 0.25,
        dpr: 2.0,
        surface_w: SURFACE_W as f32,
        surface_h: SURFACE_H as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, surface, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.register_asset(ASSET_ID, IMAGE_BYTES.to_vec());
    assert_eq!(state.apply_deltas(&image_scene(total, ASSET_ID)), 0);
    state.set_viewport(0.0, 0.0, 0.25, SURFACE_W as f32, SURFACE_H as f32, 2.0);
    let clock = InstantClock::new();
    for _ in 0..10 {
        state.render(100_000.0, &clock);
    }

    let ids: Vec<u32> = (1..=selected).collect();
    let mut total_ms = Vec::new();
    let mut metrics = Vec::new();
    let mut first_frame_ms = 0.0;
    for frame in 1..=WARMUP_FRAMES + MEASURED_FRAMES {
        let delta = frame as f32 * 0.5;
        let started = Instant::now();
        let changed = if frame == 1 {
            state.set_modifier_group(&ids, delta, delta)
        } else {
            state.update_modifier_group(delta, delta)
        };
        assert!(changed);
        state.render(100_000.0, &clock);
        if frame == 1 {
            first_frame_ms = started.elapsed().as_secs_f64() * 1_000.0;
        }
        if frame > WARMUP_FRAMES {
            total_ms.push(started.elapsed().as_secs_f64() * 1_000.0);
            metrics.push(frame_metrics());
        }
    }

    json!({
        "scene": "warm-image-10k",
        "nodes": total,
        "selectedRoots": selected,
        "firstGestureFrameMs": first_frame_ms,
        "totalFrameMs": distribution(total_ms),
        "paintWalkNodes": counter_distribution(&metrics, |frame| frame.paint_walk_nodes),
        "tilePaintMs": metric_ms(&metrics, |frame| frame.tile_paint_us),
        "tilesRerastered": counter_distribution(&metrics, |frame| frame.tiles_rerastered),
        "breakdownMs": {
            "directDraw": metric_ms(&metrics, |frame| frame.direct_draw_us),
            "flushSubmit": metric_ms(&metrics, |frame| frame.flush_submit_us),
            "assetUpgrade": metric_ms(&metrics, |frame| frame.asset_upgrade_us),
        },
    })
}

fn measure_single_parent_transport(child_count: u32) -> serde_json::Value {
    let (ctx, surface) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
        .expect("single-parent measurement requires a Metal device");
    let viewport = Viewport {
        scale: 0.25,
        dpr: 2.0,
        surface_w: SURFACE_W as f32,
        surface_h: SURFACE_H as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, surface, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(state.apply_deltas(&single_parent_scene(child_count)), 0);
    state.set_viewport(0.0, 0.0, 0.25, SURFACE_W as f32, SURFACE_H as f32, 2.0);
    let clock = InstantClock::new();
    for _ in 0..3 {
        state.render(100_000.0, &clock);
    }

    let mut modifier_ms = Vec::new();
    let mut render_ms = Vec::new();
    let mut metrics = Vec::new();
    for frame in 1..=WARMUP_FRAMES + MEASURED_FRAMES {
        let delta = frame as f32 * 0.5;
        let modifier_started = Instant::now();
        assert!(state.set_modifier(1, delta, delta));
        let modifier_elapsed = modifier_started.elapsed().as_secs_f64() * 1_000.0;
        let render_started = Instant::now();
        state.render(100_000.0, &clock);
        let render_elapsed = render_started.elapsed().as_secs_f64() * 1_000.0;
        if frame > WARMUP_FRAMES {
            modifier_ms.push(modifier_elapsed);
            render_ms.push(render_elapsed);
            metrics.push(frame_metrics());
        }
    }

    json!({
        "descendants": child_count,
        "modifierRecordsPerFrame": 1,
        "modifierApplyMs": distribution(modifier_ms),
        "renderMs": distribution(render_ms),
        "tilePaintMs": metric_ms(&metrics, |frame| frame.tile_paint_us),
        "tilesRerastered": counter_distribution(&metrics, |frame| frame.tiles_rerastered),
        "paintWalkNodes": counter_distribution(&metrics, |frame| frame.paint_walk_nodes),
    })
}

fn measure_hierarchy_drag(
    child_count: u32,
    sibling_roots: u32,
    selected_children: u32,
) -> serde_json::Value {
    let (ctx, surface) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
        .expect("hierarchy drag measurement requires a Metal device");
    let viewport = Viewport {
        scale: 0.25,
        dpr: 2.0,
        surface_w: SURFACE_W as f32,
        surface_h: SURFACE_H as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, surface, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(
        state.apply_deltas(&single_parent_with_siblings_scene(
            child_count,
            sibling_roots
        )),
        0
    );
    state.set_viewport(0.0, 0.0, 0.25, SURFACE_W as f32, SURFACE_H as f32, 2.0);
    let clock = InstantClock::new();
    for _ in 0..3 {
        state.render(100_000.0, &clock);
    }

    let selected_ids = if selected_children == 0 {
        vec![1]
    } else {
        (2..2 + selected_children.min(child_count)).collect()
    };
    let mut total_ms = Vec::new();
    let mut metrics = Vec::new();
    let mut first_frame_ms = 0.0;
    let mut first_frame_metrics = FrameMetrics::default();
    for frame in 1..=WARMUP_FRAMES + MEASURED_FRAMES {
        let delta = frame as f32 * 0.5;
        let started = Instant::now();
        let changed = if frame == 1 {
            state.set_modifier_group(&selected_ids, delta, delta)
        } else {
            state.update_modifier_group(delta, delta)
        };
        assert!(changed);
        state.render(100_000.0, &clock);
        if frame == 1 {
            first_frame_ms = started.elapsed().as_secs_f64() * 1_000.0;
            first_frame_metrics = frame_metrics();
        }
        if frame > WARMUP_FRAMES {
            total_ms.push(started.elapsed().as_secs_f64() * 1_000.0);
            metrics.push(frame_metrics());
        }
    }

    json!({
        "children": child_count,
        "siblingRoots": sibling_roots,
        "selection": if selected_children == 0 { "frame" } else { "children" },
        "selectedElements": selected_ids.len(),
        "firstGestureFrameMs": first_frame_ms,
        "firstGestureBreakdownMs": {
            "directCandidates": first_frame_metrics.direct_candidates_us as f64 / 1_000.0,
            "directTree": first_frame_metrics.direct_tree_us as f64 / 1_000.0,
            "directDraw": first_frame_metrics.direct_draw_us as f64 / 1_000.0,
        },
        "totalFrameMs": distribution(total_ms),
        "paintWalkNodes": counter_distribution(&metrics, |frame| frame.paint_walk_nodes),
        "breakdownMs": {
            "directDraw": metric_ms(&metrics, |frame| frame.direct_draw_us),
            "flushSubmit": metric_ms(&metrics, |frame| frame.flush_submit_us),
            "unattributed": metric_ms(&metrics, |frame| frame.unattributed_frame_us),
        },
    })
}

fn measure_mixed_fixture_drag() -> serde_json::Value {
    let bytes = load_fixture("mixed-10k");
    let roots = root_ids_from_bulk_delta(&bytes);
    let (ctx, surface) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
        .expect("mixed fixture measurement requires a Metal device");
    let viewport = Viewport {
        scale: 0.25,
        dpr: 2.0,
        surface_w: SURFACE_W as f32,
        surface_h: SURFACE_H as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, surface, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(state.apply_deltas(&bytes), 0);
    state.set_viewport(0.0, 0.0, 0.25, SURFACE_W as f32, SURFACE_H as f32, 2.0);
    let clock = InstantClock::new();
    for _ in 0..3 {
        state.render(100_000.0, &clock);
    }

    let mut modifier_ms = Vec::new();
    let mut render_ms = Vec::new();
    let mut total_ms = Vec::new();
    let mut metrics = Vec::new();
    for frame in 1..=WARMUP_FRAMES + MEASURED_FRAMES {
        let delta = frame as f32 * 0.5;
        let modifier_started = Instant::now();
        let changed = if frame == 1 {
            state.set_modifier_group(&roots, delta, delta)
        } else {
            state.update_modifier_group(delta, delta)
        };
        let modifier_elapsed = modifier_started.elapsed().as_secs_f64() * 1_000.0;
        assert!(changed);
        let render_started = Instant::now();
        state.render(100_000.0, &clock);
        let render_elapsed = render_started.elapsed().as_secs_f64() * 1_000.0;
        if frame > WARMUP_FRAMES {
            modifier_ms.push(modifier_elapsed);
            render_ms.push(render_elapsed);
            total_ms.push(modifier_elapsed + render_elapsed);
            metrics.push(frame_metrics());
        }
    }

    json!({
        "scene": "mixed-10k.delta.bin",
        "nodes": 15_006,
        "selectedTopLevelRoots": roots.len(),
        "modifierApplyMs": distribution(modifier_ms),
        "renderMs": distribution(render_ms),
        "totalFrameMs": distribution(total_ms),
        "tilePaintMs": metric_ms(&metrics, |frame| frame.tile_paint_us),
        "tilesRerastered": counter_distribution(&metrics, |frame| frame.tiles_rerastered),
        "paintWalkNodes": counter_distribution(&metrics, |frame| frame.paint_walk_nodes),
    })
}

fn measure_partial_fixture_drag(name: &str, selected: usize) -> serde_json::Value {
    let bytes = load_fixture(name);
    let nodes = u32::from_le_bytes(bytes[6..10].try_into().unwrap());
    let roots = root_ids_from_bulk_delta(&bytes);
    let selected_ids = &roots[..selected.min(roots.len())];
    let (ctx, surface) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
        .expect("partial mixed fixture measurement requires a Metal device");
    let viewport = Viewport {
        scale: 0.25,
        dpr: 2.0,
        surface_w: SURFACE_W as f32,
        surface_h: SURFACE_H as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, surface, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(state.apply_deltas(&bytes), 0);
    state.set_viewport(0.0, 0.0, 0.25, SURFACE_W as f32, SURFACE_H as f32, 2.0);
    let clock = InstantClock::new();
    for _ in 0..3 {
        state.render(100_000.0, &clock);
    }

    let mut total_ms = Vec::new();
    let mut metrics = Vec::new();
    let mut first_frame_ms = 0.0;
    let mut first_modifier_apply_ms = 0.0;
    let mut first_render_ms = 0.0;
    let mut first_frame_metrics = FrameMetrics::default();
    for frame in 1..=WARMUP_FRAMES + MEASURED_FRAMES {
        let delta = frame as f32 * 0.5;
        let started = Instant::now();
        let modifier_started = Instant::now();
        let changed = if frame == 1 {
            state.set_modifier_group(selected_ids, delta, delta)
        } else {
            state.update_modifier_group(delta, delta)
        };
        let modifier_elapsed = modifier_started.elapsed().as_secs_f64() * 1_000.0;
        assert!(changed);
        let render_started = Instant::now();
        state.render(100_000.0, &clock);
        if frame == 1 {
            first_frame_ms = started.elapsed().as_secs_f64() * 1_000.0;
            first_modifier_apply_ms = modifier_elapsed;
            first_render_ms = render_started.elapsed().as_secs_f64() * 1_000.0;
            first_frame_metrics = frame_metrics();
        }
        if frame > WARMUP_FRAMES {
            total_ms.push(started.elapsed().as_secs_f64() * 1_000.0);
            metrics.push(frame_metrics());
        }
    }

    json!({
        "scene": name,
        "nodes": nodes,
        "totalRoots": roots.len(),
        "selectedRoots": selected_ids.len(),
        "firstGestureFrameMs": first_frame_ms,
        "firstModifierApplyMs": first_modifier_apply_ms,
        "firstRenderMs": first_render_ms,
        "firstGestureBreakdownMs": {
            "decodeAndResourcePrepare": first_frame_metrics.decode_us as f64 / 1_000.0,
            "blitVisibleTotal": first_frame_metrics.blit_visible_us as f64 / 1_000.0,
            "directCandidates": first_frame_metrics.direct_candidates_us as f64 / 1_000.0,
            "directTree": first_frame_metrics.direct_tree_us as f64 / 1_000.0,
            "directDraw": first_frame_metrics.direct_draw_us as f64 / 1_000.0,
            "flushSubmit": first_frame_metrics.flush_submit_us as f64 / 1_000.0,
        },
        "totalFrameMs": distribution(total_ms),
        "tilePaintMs": metric_ms(&metrics, |frame| frame.tile_paint_us),
        "tilesRerastered": counter_distribution(&metrics, |frame| frame.tiles_rerastered),
        "paintWalkNodes": counter_distribution(&metrics, |frame| frame.paint_walk_nodes),
        "breakdownMs": {
            "decodeAndResourcePrepare": metric_ms(&metrics, |frame| frame.decode_us),
            "blitVisibleTotal": metric_ms(&metrics, |frame| frame.blit_visible_us),
            "directCandidates": metric_ms(&metrics, |frame| frame.direct_candidates_us),
            "directTree": metric_ms(&metrics, |frame| frame.direct_tree_us),
            "directDraw": metric_ms(&metrics, |frame| frame.direct_draw_us),
            "flushSubmit": metric_ms(&metrics, |frame| frame.flush_submit_us),
            "unattributed": metric_ms(&metrics, |frame| frame.unattributed_frame_us),
        },
    })
}

fn measure_partial_mixed_fixture_drag(selected: usize) -> serde_json::Value {
    measure_partial_fixture_drag("mixed-10k", selected)
}

fn measure_snapshot_transport(count: u32) -> serde_json::Value {
    let (mut ctx, mut screen) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
        .expect("snapshot transport measurement requires a Metal device");
    let prepare_started = Instant::now();
    let info = ImageInfo::new(
        (SURFACE_W, SURFACE_H),
        ColorType::RGBA8888,
        AlphaType::Premul,
        None,
    );
    let mut overlay = gpu::surfaces::render_target(
        &mut ctx,
        Budgeted::Yes,
        &info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )
    .expect("gesture overlay surface");
    let columns = (count as f64).sqrt().ceil() as u32;
    let mut paint = Paint::default();
    paint.set_color(Color::from_rgb(60, 95, 129));

    let bake_started = Instant::now();
    overlay.canvas().clear(Color::TRANSPARENT);
    overlay.canvas().save();
    overlay.canvas().scale((0.25, 0.25));
    for index in 0..count {
        let x = (index % columns) as f32 * 32.0;
        let y = (index / columns) as f32 * 32.0;
        overlay
            .canvas()
            .draw_rect(Rect::from_xywh(x, y, 24.0, 24.0), &paint);
    }
    overlay.canvas().restore();
    ctx.flush_and_submit().expect("Skia flush");
    let image = overlay.image_snapshot();
    let bake_ms = bake_started.elapsed().as_secs_f64() * 1_000.0;
    let prepare_ms = prepare_started.elapsed().as_secs_f64() * 1_000.0;

    let mut move_ms = Vec::new();
    for frame in 1..=WARMUP_FRAMES + MEASURED_FRAMES {
        let started = Instant::now();
        screen.canvas().clear(Color::WHITE);
        screen.canvas().save();
        screen
            .canvas()
            .translate((frame as f32 * 0.5, frame as f32 * 0.5));
        screen.canvas().draw_image(&image, (0, 0), None);
        screen.canvas().restore();
        ctx.flush_and_submit().expect("Skia flush");
        let elapsed = started.elapsed().as_secs_f64() * 1_000.0;
        if frame > WARMUP_FRAMES {
            move_ms.push(elapsed);
        }
    }

    json!({
        "selectedElements": count,
        "oneTimePrepareMs": prepare_ms,
        "oneTimeBakeMs": bake_ms,
        "perMoveMs": distribution(move_ms),
        "textureBytes": SURFACE_W as usize * SURFACE_H as usize * 4,
    })
}

fn measure_tight_snapshot_transport(count: u32) -> serde_json::Value {
    let (mut ctx, mut screen) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
        .expect("tight snapshot transport measurement requires a Metal device");
    let columns = (count as f64).sqrt().ceil() as u32;
    let rows = count.div_ceil(columns);
    let world_w = (columns.saturating_sub(1) as f32 * 32.0 + 24.0).max(1.0);
    let world_h = (rows.saturating_sub(1) as f32 * 32.0 + 24.0).max(1.0);
    let texture_w = (world_w * 0.25).ceil() as i32;
    let texture_h = (world_h * 0.25).ceil() as i32;

    let prepare_started = Instant::now();
    let info = ImageInfo::new(
        (texture_w, texture_h),
        ColorType::RGBA8888,
        AlphaType::Premul,
        None,
    );
    let mut overlay = gpu::surfaces::render_target(
        &mut ctx,
        Budgeted::Yes,
        &info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )
    .expect("tight gesture overlay surface");
    let mut paint = Paint::default();
    paint.set_color(Color::from_rgb(60, 95, 129));
    overlay.canvas().clear(Color::TRANSPARENT);
    overlay.canvas().save();
    overlay.canvas().scale((0.25, 0.25));
    for index in 0..count {
        let x = (index % columns) as f32 * 32.0;
        let y = (index / columns) as f32 * 32.0;
        overlay
            .canvas()
            .draw_rect(Rect::from_xywh(x, y, 24.0, 24.0), &paint);
    }
    overlay.canvas().restore();
    ctx.flush_and_submit().expect("Skia flush");
    let image = overlay.image_snapshot();
    let prepare_ms = prepare_started.elapsed().as_secs_f64() * 1_000.0;

    let mut move_ms = Vec::new();
    for frame in 1..=WARMUP_FRAMES + MEASURED_FRAMES {
        let started = Instant::now();
        screen.canvas().clear(Color::WHITE);
        screen
            .canvas()
            .draw_image(&image, (frame as f32 * 0.5, frame as f32 * 0.5), None);
        ctx.flush_and_submit().expect("Skia flush");
        let elapsed = started.elapsed().as_secs_f64() * 1_000.0;
        if frame > WARMUP_FRAMES {
            move_ms.push(elapsed);
        }
    }

    json!({
        "selectedElements": count,
        "oneTimePrepareMs": prepare_ms,
        "perMoveMs": distribution(move_ms),
        "textureWidth": texture_w,
        "textureHeight": texture_h,
        "textureBytes": texture_w as usize * texture_h as usize * 4,
    })
}

fn measure_picture_replay(count: u32) -> serde_json::Value {
    let (mut ctx, mut screen) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
        .expect("picture replay measurement requires a Metal device");
    let columns = (count as f64).sqrt().ceil() as u32;
    let mut paint = Paint::default();
    paint.set_color(Color::from_rgb(60, 95, 129));

    let record_started = Instant::now();
    let mut recorder = PictureRecorder::new();
    let canvas = recorder.begin_recording(
        Rect::from_wh(SURFACE_W as f32 / 0.25, SURFACE_H as f32 / 0.25),
        true,
    );
    for index in 0..count {
        let x = (index % columns) as f32 * 32.0;
        let y = (index / columns) as f32 * 32.0;
        canvas.draw_rect(Rect::from_xywh(x, y, 24.0, 24.0), &paint);
    }
    let picture = recorder
        .finish_recording_as_picture(None)
        .expect("recorded picture");
    let record_ms = record_started.elapsed().as_secs_f64() * 1_000.0;

    let mut move_ms = Vec::new();
    for frame in 1..=WARMUP_FRAMES + MEASURED_FRAMES {
        let started = Instant::now();
        screen.canvas().clear(Color::WHITE);
        screen.canvas().save();
        screen.canvas().scale((0.25, 0.25));
        screen
            .canvas()
            .translate((frame as f32 * 2.0, frame as f32 * 2.0));
        screen.canvas().draw_picture(&picture, None, None);
        screen.canvas().restore();
        ctx.flush_and_submit().expect("Skia flush");
        let elapsed = started.elapsed().as_secs_f64() * 1_000.0;
        if frame > WARMUP_FRAMES {
            move_ms.push(elapsed);
        }
    }

    json!({
        "selectedElements": count,
        "oneTimeRecordMs": record_ms,
        "perMoveMs": distribution(move_ms),
        "approximateBytes": picture.approximate_bytes_used(),
    })
}

fn measure_per_node_image_replay(count: u32) -> serde_json::Value {
    let (mut ctx, mut screen) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
        .expect("per-node image replay measurement requires a Metal device");
    let prepare_started = Instant::now();
    let info = ImageInfo::new((24, 24), ColorType::RGBA8888, AlphaType::Premul, None);
    let mut node_surface = gpu::surfaces::render_target(
        &mut ctx,
        Budgeted::Yes,
        &info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )
    .expect("per-node image surface");
    node_surface.canvas().clear(Color::TRANSPARENT);
    let mut paint = Paint::default();
    paint.set_color(Color::from_rgb(60, 95, 129));
    node_surface
        .canvas()
        .draw_rect(Rect::from_wh(24.0, 24.0), &paint);
    ctx.flush_and_submit().expect("Skia flush");
    let node_image = node_surface.image_snapshot();
    let prepare_ms = prepare_started.elapsed().as_secs_f64() * 1_000.0;
    let columns = (count as f64).sqrt().ceil() as u32;

    let mut move_ms = Vec::new();
    for frame in 1..=WARMUP_FRAMES + MEASURED_FRAMES {
        let started = Instant::now();
        screen.canvas().clear(Color::WHITE);
        screen.canvas().save();
        screen.canvas().scale((0.25, 0.25));
        screen
            .canvas()
            .translate((frame as f32 * 2.0, frame as f32 * 2.0));
        for index in 0..count {
            let x = (index % columns) as f32 * 32.0;
            let y = (index / columns) as f32 * 32.0;
            screen.canvas().draw_image(&node_image, (x, y), None);
        }
        screen.canvas().restore();
        ctx.flush_and_submit().expect("Skia flush");
        let elapsed = started.elapsed().as_secs_f64() * 1_000.0;
        if frame > WARMUP_FRAMES {
            move_ms.push(elapsed);
        }
    }

    json!({
        "selectedElements": count,
        "oneTimePrepareMs": prepare_ms,
        "sharedTextureBytes": 24 * 24 * 4,
        "drawCallsPerFrame": count,
        "perMoveMs": distribution(move_ms),
    })
}

fn test_surface(ctx: &mut gpu::DirectContext, width: i32, height: i32) -> Surface {
    let info = ImageInfo::new(
        (width, height),
        ColorType::RGBA8888,
        AlphaType::Premul,
        None,
    );
    gpu::surfaces::render_target(
        ctx,
        Budgeted::Yes,
        &info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )
    .expect("compositor correctness surface")
}

fn read_surface(surface: &mut Surface, width: i32, height: i32) -> Vec<u8> {
    let info = ImageInfo::new(
        (width, height),
        ColorType::RGBA8888,
        AlphaType::Premul,
        None,
    );
    let mut pixels = vec![0; width as usize * height as usize * 4];
    assert!(surface.read_pixels(&info, &mut pixels, width as usize * 4, (0, 0)));
    pixels
}

fn pixel_difference(actual: &[u8], expected: &[u8]) -> serde_json::Value {
    assert_eq!(actual.len(), expected.len());
    let different_channels = actual
        .iter()
        .zip(expected)
        .filter(|(actual, expected)| actual != expected)
        .count();
    let different_pixels = actual
        .chunks_exact(4)
        .zip(expected.chunks_exact(4))
        .filter(|(actual, expected)| actual != expected)
        .count();
    json!({
        "differentPixels": different_pixels,
        "differentChannels": different_channels,
    })
}

/// A deliberately interleaved paint order: selected A, unselected B, selected C.
/// A is clipped and uses multiply blending; C has partial opacity. It is small but
/// catches the semantic failures a single always-on-top selection texture hides.
fn draw_direct_interleaved_scene(canvas: &skia_safe::Canvas, offset: f32) {
    canvas.clear(Color::WHITE);

    let mut selected_a = Paint::default();
    selected_a.set_color(Color::from_rgb(45, 105, 220));
    selected_a.set_blend_mode(BlendMode::Multiply);
    canvas.save();
    canvas.clip_rect(Rect::from_xywh(20.0, 20.0, 120.0, 130.0), None, false);
    canvas.draw_rect(
        Rect::from_xywh(10.0 + offset, 35.0, 145.0, 105.0),
        &selected_a,
    );
    canvas.restore();

    let mut unselected_b = Paint::default();
    unselected_b.set_color(Color::from_rgb(225, 70, 70));
    canvas.draw_rect(Rect::from_xywh(75.0, 55.0, 125.0, 125.0), &unselected_b);

    let mut selected_c = Paint::default();
    selected_c.set_color(Color::from_argb(160, 40, 190, 95));
    canvas.draw_rect(
        Rect::from_xywh(115.0 + offset, 95.0, 110.0, 105.0),
        &selected_c,
    );
}

fn measure_compositor_correctness() -> serde_json::Value {
    const W: i32 = 256;
    const H: i32 = 224;
    const OFFSET: f32 = 18.0;
    let (mut ctx, _) = render_core::platform::metal::offscreen_pair(W, H)
        .expect("compositor correctness measurement requires a Metal device");

    let mut direct = test_surface(&mut ctx, W, H);
    draw_direct_interleaved_scene(direct.canvas(), OFFSET);

    let mut selected_a_layer = test_surface(&mut ctx, W, H);
    selected_a_layer.canvas().clear(Color::TRANSPARENT);
    let mut selected_a = Paint::default();
    selected_a.set_color(Color::from_rgb(45, 105, 220));
    selected_a_layer
        .canvas()
        .draw_rect(Rect::from_xywh(10.0, 35.0, 145.0, 105.0), &selected_a);
    let selected_a_image = selected_a_layer.image_snapshot();

    let mut selected_c_layer = test_surface(&mut ctx, W, H);
    selected_c_layer.canvas().clear(Color::TRANSPARENT);
    let mut selected_c = Paint::default();
    selected_c.set_color(Color::from_argb(160, 40, 190, 95));
    selected_c_layer
        .canvas()
        .draw_rect(Rect::from_xywh(115.0, 95.0, 110.0, 105.0), &selected_c);
    let selected_c_image = selected_c_layer.image_snapshot();

    let mut unselected_b = Paint::default();
    unselected_b.set_color(Color::from_rgb(225, 70, 70));
    let mut multiply = Paint::default();
    multiply.set_blend_mode(BlendMode::Multiply);

    // Incorrect candidate: all selected content is composited above B.
    let mut naive = test_surface(&mut ctx, W, H);
    naive.canvas().clear(Color::WHITE);
    naive
        .canvas()
        .draw_rect(Rect::from_xywh(75.0, 55.0, 125.0, 125.0), &unselected_b);
    naive.canvas().save();
    naive
        .canvas()
        .clip_rect(Rect::from_xywh(20.0, 20.0, 120.0, 130.0), None, false);
    naive
        .canvas()
        .draw_image(&selected_a_image, (OFFSET, 0.0), Some(&multiply));
    naive.canvas().restore();
    naive
        .canvas()
        .draw_image(&selected_c_image, (OFFSET, 0.0), None);

    // Correct candidate: preserve the original paint-order islands around B.
    let mut islands = test_surface(&mut ctx, W, H);
    islands.canvas().clear(Color::WHITE);
    islands.canvas().save();
    islands
        .canvas()
        .clip_rect(Rect::from_xywh(20.0, 20.0, 120.0, 130.0), None, false);
    islands
        .canvas()
        .draw_image(&selected_a_image, (OFFSET, 0.0), Some(&multiply));
    islands.canvas().restore();
    islands
        .canvas()
        .draw_rect(Rect::from_xywh(75.0, 55.0, 125.0, 125.0), &unselected_b);
    islands
        .canvas()
        .draw_image(&selected_c_image, (OFFSET, 0.0), None);

    ctx.flush_and_submit().expect("Skia flush");
    let direct_pixels = read_surface(&mut direct, W, H);
    let naive_pixels = read_surface(&mut naive, W, H);
    let island_pixels = read_surface(&mut islands, W, H);

    let naive_diff = pixel_difference(&naive_pixels, &direct_pixels);
    let island_diff = pixel_difference(&island_pixels, &direct_pixels);
    assert!(
        naive_diff["differentPixels"].as_u64().unwrap() > 0,
        "the counterexample must detect the incorrect always-on-top overlay"
    );
    assert_eq!(
        island_diff["differentPixels"], 0,
        "paint-order islands must reproduce direct rendering exactly"
    );

    json!({
        "scene": "selected-A / unselected-B / selected-C; clip + multiply + opacity",
        "naiveSingleOverlayVsDirect": naive_diff,
        "paintOrderIslandsVsDirect": island_diff,
    })
}

#[test]
#[ignore = "manual performance measurement"]
fn measures_native_multi_selection_drag_scaling() {
    let counts = [1, 2, 10, 100, 1_000, 10_000];
    let observations: Vec<_> = counts.into_iter().map(measure).collect();
    let snapshot_transport: Vec<_> = counts.into_iter().map(measure_snapshot_transport).collect();
    let tight_snapshot_transport: Vec<_> = counts
        .into_iter()
        .map(measure_tight_snapshot_transport)
        .collect();
    let picture_replay: Vec<_> = counts.into_iter().map(measure_picture_replay).collect();
    let per_node_image_replay: Vec<_> = counts
        .into_iter()
        .map(measure_per_node_image_replay)
        .collect();
    let single_parent_transport = measure_single_parent_transport(10_000);
    let mixed_fixture_drag = measure_mixed_fixture_drag();
    let partial_selections = [1, 2, 10, 100, 1_000, 5_000, 10_000]
        .into_iter()
        .map(|selected| measure_partial_selection(10_000, selected))
        .collect::<Vec<_>>();
    let partial_mixed_selections = [1, 2, 10, 100, 1_000, 5_000, 10_000]
        .into_iter()
        .map(measure_partial_mixed_fixture_drag)
        .collect::<Vec<_>>();
    let compositor_correctness = measure_compositor_correctness();
    println!("PARTIAL_SELECTION_RESULT {}", json!(partial_selections));
    println!(
        "PARTIAL_MIXED_SELECTION_RESULT {}",
        json!(partial_mixed_selections)
    );
    println!(
        "NATIVE_MULTI_DRAG_RESULT {}",
        json!({
            "schema": "crystal.native-multi-drag.v1",
            "scene": "generated-flat-independent-roots",
            "viewport": { "scale": 0.25, "dpr": 2.0, "width": SURFACE_W, "height": SURFACE_H },
            "observations": observations,
            "singleParentTransport": single_parent_transport,
            "mixedFixtureDrag": mixed_fixture_drag,
            "partialSelectionsIn10k": partial_selections,
            "partialSelectionsInMixed10k": partial_mixed_selections,
            "snapshotTransportPrototype": snapshot_transport,
            "tightSnapshotTransportPrototype": tight_snapshot_transport,
            "pictureReplayPrototype": picture_replay,
            "perNodeImageReplayPrototype": per_node_image_replay,
            "compositorCorrectness": compositor_correctness,
        })
    );
}

#[test]
#[ignore = "manual repeated partial-selection measurement"]
fn measures_partial_mixed_selection_repeatability() {
    let runs = (0..3)
        .map(|_| measure_partial_mixed_fixture_drag(5_000))
        .collect::<Vec<_>>();
    println!("PARTIAL_MIXED_REPEAT_RESULT {}", json!(runs));
}

#[test]
#[ignore = "manual repeated 10k partial-selection measurement"]
fn measures_partial_mixed_10k_selection_repeatability() {
    let runs = (0..3)
        .map(|_| measure_partial_mixed_fixture_drag(10_000))
        .collect::<Vec<_>>();
    println!("PARTIAL_MIXED_10K_REPEAT_RESULT {}", json!(runs));
}

#[test]
#[ignore = "manual repeated flat partial-selection measurement"]
fn measures_partial_flat_selection_repeatability() {
    let runs = (0..3)
        .map(|_| measure_partial_selection(10_000, 5_000))
        .collect::<Vec<_>>();
    println!("PARTIAL_FLAT_REPEAT_RESULT {}", json!(runs));
}

#[test]
#[ignore = "manual partial-selection scaling measurement"]
fn measures_partial_selection_sweep() {
    let counts = [1, 2, 10, 100, 1_000, 5_000, 10_000];
    let flat = counts
        .into_iter()
        .map(|selected| measure_partial_selection(10_000, selected))
        .collect::<Vec<_>>();
    let mixed = counts
        .into_iter()
        .map(|selected| measure_partial_mixed_fixture_drag(selected as usize))
        .collect::<Vec<_>>();
    println!(
        "PARTIAL_SWEEP_RESULT {}",
        json!({ "flat": flat, "mixed": mixed })
    );
}

#[test]
#[ignore = "manual 100k spatial-pruning measurement"]
fn measures_partial_selection_in_100k() {
    let result = [1, 1_000, 50_000]
        .into_iter()
        .map(|selected| measure_partial_selection(100_000, selected))
        .collect::<Vec<_>>();
    println!("PARTIAL_100K_RESULT {}", json!(result));
}

#[test]
#[ignore = "manual hierarchy drag comparison"]
fn measures_hierarchy_drag_variants() {
    let runs = [
        measure_hierarchy_drag(10_000, 0, 0),
        measure_hierarchy_drag(10_000, 1, 0),
        measure_hierarchy_drag(10_000, 1, 5_000),
        measure_hierarchy_drag(10_000, 1, 10_000),
    ];
    println!("HIERARCHY_DRAG_RESULT {}", json!(runs));
}

#[test]
#[ignore = "manual cross-content drag comparison"]
fn measures_content_kind_drag_matrix() {
    let scenes = [
        "gradients-2k",
        "effects-2k",
        "text-5k",
        "instances-1k",
        "mixed-10k",
        "heavy-mixed",
    ];
    let runs = scenes.map(|name| {
        let bytes = load_fixture(name);
        let selected = root_ids_from_bulk_delta(&bytes).len().div_ceil(2);
        measure_partial_fixture_drag(name, selected)
    });
    println!("CONTENT_KIND_DRAG_RESULT {}", json!(runs));
}

#[test]
#[ignore = "manual warm image drag comparison"]
fn measures_warm_image_drag() {
    println!(
        "WARM_IMAGE_DRAG_RESULT {}",
        measure_warm_image_selection(10_000, 5_000)
    );
}
