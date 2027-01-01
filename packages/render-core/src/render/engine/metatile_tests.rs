//! Pixel and work-volume parity for sharing one paint/effect pass across a 2×2
//! tile group. Wall time is diagnostic only; assertions cover rendered pixels
//! and the deterministic paint/effect counters.

use std::collections::HashSet;
use std::time::{Duration, Instant};

use objc2::runtime::ProtocolObject;
use objc2_metal::MTLCommandQueue;
use skia_safe::{
    canvas::SaveLayerRec, image_filters, AlphaType, ColorType, ImageInfo, Paint as SkPaint, Rect,
    Surface,
};

use super::RenderState;
use crate::metrics::{frame_metrics, reset_frame_metrics, FrameMetrics};
use crate::render::bleed::{
    bake_region_with_bleed, bake_tile_with_bleed, copy_bleed_cell, copy_region_with_bleed,
    prepare_region_with_bleed,
};
use crate::render::geometry::silhouette;
use crate::render::paint::{paint_region, paint_region_root_slice, RegionPaintPlan};
use crate::render::paints::skia_paint;
use crate::render::transform::local_matrix;
use crate::render::{
    paint_tile, EmptyImageProvider, EmptyInstanceProvider, EmptyTextLayoutProvider, LodFlags,
    Viewport,
};
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::{BlendMode, Effect, EffectKind, Fill, GradientStop, Paint};
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::ShapesPool;
use crate::scene::shapes_pool::ROOT_PARENT;
use crate::tiles::grid::{Tile, TILE_SIZE};

#[test]
#[ignore = "manual effect discovery/preflight CPU experiment, no GPU work"]
fn reports_effect_discovery_cost_across_scene_structures() {
    use super::resource_walk::{EffectiveOccurrenceResourceStep, EffectiveOccurrenceResourceWalk};
    use crate::export::pdf::EffectSubtreeBoundsPlan;
    use crate::scene::shape::Kind;
    for count in [1, 8, 256, 10_000] {
        for structure in ["flat", "frame", "instances"] {
            let mut pool = ShapesPool::new();
            let mut roots = Vec::new();
            if structure == "frame" {
                pool.upsert(Shape {
                    id: 1,
                    kind: Kind::Frame,
                    w: 2048.0,
                    h: 2048.0,
                    clip_content: false,
                    ..Shape::default()
                });
                roots.push(1);
            }
            if structure == "instances" {
                pool.upsert(Shape {
                    id: 100_000,
                    kind: Kind::Frame,
                    w: 64.0,
                    h: 64.0,
                    ..Shape::default()
                });
                pool.upsert(Shape {
                    id: 100_001,
                    parent: 100_000,
                    w: 64.0,
                    h: 64.0,
                    fills: vec![Fill {
                        visible: true,
                        opacity: 1.0,
                        blend_mode: BlendMode::Normal,
                        paint: Paint::Solid { rgba: 0xEF1F49C0 },
                    }],
                    effects: vec![Effect {
                        program: None,
                        kind: EffectKind::Blur,
                        visible: true,
                        radius: 8.0,
                        rgba: 0,
                        blend_mode: BlendMode::Normal,
                        offset: (0.0, 0.0),
                        spread: 0.0,
                    }],
                    ..Shape::default()
                });
            }
            for index in 0..count {
                let id = index as u32 + 2;
                let instance = structure == "instances" && index % 10 == 0;
                let kind = if instance {
                    Kind::Instance
                } else {
                    match index % 5 {
                        0 => Kind::Rect,
                        1 => Kind::Ellipse,
                        2 => Kind::Frame,
                        3 => Kind::Image,
                        _ => Kind::Text,
                    }
                };
                pool.upsert(Shape {
                    id,
                    parent: if structure == "frame" { 1 } else { ROOT_PARENT },
                    kind,
                    x: (index % 64) as f32 * 72.0,
                    y: (index / 64) as f32 * 72.0,
                    w: 64.0,
                    h: 64.0,
                    rotation: if index % 7 == 0 { 13.0 } else { 0.0 },
                    instance_variant: instance.then_some(100_000),
                    fills: vec![Fill {
                        visible: true,
                        opacity: 1.0,
                        blend_mode: BlendMode::Normal,
                        paint: Paint::Solid { rgba: 0xF1356F80 },
                    }],
                    effects: vec![Effect {
                        program: None,
                        kind: EffectKind::Blur,
                        visible: true,
                        radius: 8.0,
                        rgba: 0,
                        blend_mode: BlendMode::Normal,
                        offset: (0.0, 0.0),
                        spread: 0.0,
                    }],
                    ..Shape::default()
                });
                if structure != "frame" {
                    roots.push(id);
                }
            }
            let modifiers = Modifiers::new();
            let mut bounds_samples = Vec::new();
            let mut build_samples = Vec::new();
            let mut query_samples = Vec::new();
            let mut occurrence_samples = Vec::new();
            let mut bounds_visits = 0;
            let mut occurrence_visits = 0;
            for round in 0..17 {
                for bounds_first in [round % 2 == 0, round % 2 != 0] {
                    let start = Instant::now();
                    if bounds_first {
                        let plan = EffectSubtreeBoundsPlan::build(
                            &pool,
                            &modifiers,
                            &roots,
                            &EmptyTextLayoutProvider,
                        )
                        .unwrap();
                        let built = start.elapsed();
                        bounds_visits = plan.visits();
                        // Include all O(1) output geometry queries, not merely allocation.
                        for id in 2..count as u32 + 2 {
                            std::hint::black_box(plan.geometry(&pool, &modifiers, id, 1.0));
                        }
                        std::hint::black_box(&plan);
                        let total = start.elapsed();
                        build_samples.push(built);
                        query_samples.push(total - built);
                        bounds_samples.push(start.elapsed());
                    } else {
                        let mut walk = EffectiveOccurrenceResourceWalk::new();
                        occurrence_visits = 0;
                        loop {
                            match walk
                                .advance_with_modifiers(&pool, &roots, Some(&modifiers))
                                .unwrap()
                            {
                                EffectiveOccurrenceResourceStep::Node(node) => {
                                    occurrence_visits += 1;
                                    std::hint::black_box(node);
                                }
                                EffectiveOccurrenceResourceStep::Inspected => {}
                                EffectiveOccurrenceResourceStep::Complete => break,
                            }
                        }
                        occurrence_samples.push(start.elapsed());
                    }
                }
            }
            bounds_samples.sort_unstable();
            occurrence_samples.sort_unstable();
            build_samples.sort_unstable();
            query_samples.sort_unstable();
            eprintln!("DISCOVERY structure={structure} nodes={count} bounds_visits={bounds_visits} occurrence_visits={occurrence_visits} bounds_p50={:.3}ms p95={:.3}ms build_p50={:.3}ms query_p50={:.3}ms occurrence_p50={:.3}ms p95={:.3}ms",bounds_samples[8].as_secs_f64()*1000.0,bounds_samples[16].as_secs_f64()*1000.0,build_samples[8].as_secs_f64()*1000.0,query_samples[8].as_secs_f64()*1000.0,occurrence_samples[8].as_secs_f64()*1000.0,occurrence_samples[16].as_secs_f64()*1000.0);
        }
    }
}

const MARGIN: i32 = 128;
const GROUP_W: u32 = 2;
const GROUP_H: u32 = 2;
const RUNS: usize = 3;
const TILES: [Tile; 4] = [(0, 0), (1, 0), (0, 1), (1, 1)];

#[test]
fn overflowing_child_is_indexed_for_the_complete_ancestor_filter_chain() {
    let (ctx, screen) = crate::platform::metal::offscreen_pair(512, 512)
        .expect("Metal device required for the native renderer regression");
    let mut state = RenderState::new(ctx, screen, Viewport::default());
    let blur = Effect {
        program: None,
        kind: EffectKind::Blur,
        visible: true,
        blend_mode: BlendMode::Normal,
        radius: 10.0,
        rgba: 0,
        offset: (0.0, 0.0),
        spread: 0.0,
    };
    state.pool.upsert(Shape {
        id: 1,
        kind: crate::scene::shape::Kind::Frame,
        x: 1000.0,
        y: 100.0,
        w: 64.0,
        h: 64.0,
        clip_content: false,
        effects: vec![blur.clone(), blur],
        ..Shape::default()
    });
    state.pool.upsert(Shape {
        id: 2,
        parent: 1,
        x: -460.0,
        w: 64.0,
        h: 64.0,
        ..Shape::default()
    });
    super::tiles::reindex_grid(&mut state);
    let world = crate::tiles::grid::Bounds {
        x: 0.0,
        y: 0.0,
        w: 512.0,
        h: 512.0,
    };
    assert!(
        state.grid.ids_in_world(&world).contains(&2),
        "the child starts at 540, but sequential ancestor blur support reaches 510"
    );
    let region =
        super::compose::query_paint_region(&state.grid, &state.pool, world, 1.0, &state.modifiers);
    assert!(region.candidates().contains(&2));
    let relevant = region.into_relevant(&state.pool);
    assert!(
        super::tile_bleed_bucket(&state.pool, &relevant, 1.0, &state.modifiers) > 0,
        "region discovery must bootstrap the ancestor filters"
    );
}

#[derive(Clone, Copy, Debug)]
struct Sample {
    elapsed: Duration,
    metrics: FrameMetrics,
}

fn gradient_fill(seed: u32) -> Fill {
    let channel = ((seed * 37) % 160 + 64) as u8;
    Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 0.72,
        paint: Paint::Linear {
            stops: vec![
                GradientStop {
                    position: 0.0,
                    rgba: u32::from_be_bytes([channel, 40, 220, 255]),
                },
                GradientStop {
                    position: 1.0,
                    rgba: u32::from_be_bytes([20, 210, channel, 255]),
                },
            ],
            angle: (seed * 17 % 360) as f32,
            transform: None,
        },
    }
}

fn scene(shape_count: u32, with_blur: bool) -> (ShapesPool, HashSet<u32>) {
    let mut pool = ShapesPool::new();
    let mut relevant = HashSet::new();

    // Every leaf crosses the internal boundaries of the 2x2 group. A gradient
    // deliberately keeps layer blur on its general save-layer path, matching
    // the expensive mixed-scene case rather than the solid-leaf fusion fast path.
    for i in 0..shape_count {
        let inset = (i % 7) as f32 * 12.0;
        let shape = Shape {
            id: i + 1,
            x: 170.0 + inset,
            y: 150.0 + ((i * 3) % 7) as f32 * 13.0,
            w: 690.0 - inset * 1.2,
            h: 710.0 - inset,
            corner_radius: [18.0 + (i % 5) as f32 * 4.0; 4],
            fills: vec![gradient_fill(i)],
            effects: with_blur
                .then_some(Effect {
                    program: None,
                    kind: EffectKind::Blur,
                    visible: true,
                    blend_mode: BlendMode::Normal,
                    rgba: 0,
                    offset: (0.0, 0.0),
                    radius: 28.0,
                    spread: 0.0,
                })
                .into_iter()
                .collect(),
            ..Shape::default()
        };
        relevant.insert(shape.id);
        pool.upsert(shape);
    }
    (pool, relevant)
}

fn effect_cost_scene(shape_count: u32, size: f32, radius: f32) -> (ShapesPool, HashSet<u32>) {
    let (mut pool, relevant) = scene(shape_count, true);
    for id in 1..=shape_count {
        let mut shape = pool.get(id).expect("effect-cost shape").clone();
        shape.w = size;
        shape.h = size;
        shape.effects[0].radius = radius;
        pool.upsert(shape);
    }
    (pool, relevant)
}

fn disjoint_gradient_blur_scene() -> (ShapesPool, HashSet<u32>) {
    let mut pool = ShapesPool::new();
    let mut relevant = HashSet::new();
    for i in 0..256u32 {
        let shape = Shape {
            id: i + 1,
            x: 16.0 + (i % 16) as f32 * 62.0,
            y: 16.0 + (i / 16) as f32 * 62.0,
            w: 24.0,
            h: 24.0,
            fills: vec![gradient_fill(i)],
            effects: vec![Effect {
                program: None,
                kind: EffectKind::Blur,
                visible: true,
                blend_mode: BlendMode::Normal,
                rgba: 0,
                offset: (0.0, 0.0),
                radius: 4.0,
                spread: 0.0,
            }],
            ..Shape::default()
        };
        relevant.insert(shape.id);
        pool.upsert(shape);
    }
    (pool, relevant)
}

fn scene_in_passthrough_frame(shape_count: u32) -> (ShapesPool, HashSet<u32>) {
    let (flat, _) = scene(shape_count, true);
    let mut pool = ShapesPool::new();
    let mut relevant = HashSet::from([1]);
    pool.upsert(Shape {
        id: 1,
        kind: crate::scene::shape::Kind::Frame,
        w: 1024.0,
        h: 1024.0,
        clip_content: true,
        blend_mode: BlendMode::PassThrough,
        ..Shape::default()
    });
    for old_id in 1..=shape_count {
        let mut child = flat.get(old_id).expect("flat child").clone();
        child.id = old_id + 1;
        child.parent = 1;
        relevant.insert(child.id);
        pool.upsert(child);
    }
    (pool, relevant)
}

#[test]
fn region_plan_preserves_compositing_containers() {
    let (mut pool, relevant) = scene_in_passthrough_frame(128);
    assert_eq!(RegionPaintPlan::new(&relevant, &pool).unit_count(), 128);

    let mut compositing_frame = pool.get(1).expect("frame").clone();
    compositing_frame.opacity = 0.8;
    pool.upsert(compositing_frame);
    assert_eq!(RegionPaintPlan::new(&relevant, &pool).unit_count(), 1);
}

#[test]
fn a_solid_frame_does_not_make_its_effect_children_one_paint_unit() {
    let (mut pool, relevant) = scene_in_passthrough_frame(128);
    set_frame_background(&mut pool);

    assert_eq!(RegionPaintPlan::new(&relevant, &pool).unit_count(), 129);

    let mut compositing = pool.get(1).expect("frame").clone();
    compositing.opacity = 0.8;
    pool.upsert(compositing);
    assert_eq!(RegionPaintPlan::new(&relevant, &pool).unit_count(), 1);
}

fn set_frame_background(pool: &mut ShapesPool) {
    let mut frame = pool.get(1).expect("frame").clone();
    frame.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: Paint::Solid { rgba: 0x29496fff },
    }];
    pool.upsert(frame);
}

#[test]
fn a_solid_frame_clipped_outside_the_metatile_has_no_paint_units() {
    let (mut pool, relevant) = scene_in_passthrough_frame(128);
    set_frame_background(&mut pool);
    let mut frame = pool.get(1).expect("frame").clone();
    frame.x = -1_000.0;
    frame.w = 32.0;
    pool.upsert(frame);
    let mut child = pool.get(2).expect("child").clone();
    child.x = 1_064.0;
    pool.upsert(child);

    let plan =
        RegionPaintPlan::for_tile(&relevant, &pool, &Modifiers::new(), (0, 0), (2, 2), 32, 1.0);
    assert_eq!(plan.unit_count(), 0);
}

#[test]
fn a_solid_frame_does_not_schedule_children_behind_an_empty_clipping_frame() {
    let (mut pool, mut relevant) = scene_in_passthrough_frame(128);
    set_frame_background(&mut pool);
    let inner = 130;
    relevant.insert(inner);
    pool.upsert(Shape {
        id: inner,
        parent: 1,
        kind: crate::scene::shape::Kind::Frame,
        x: -1_000.0,
        w: 32.0,
        h: 32.0,
        clip_content: true,
        blend_mode: BlendMode::PassThrough,
        ..Shape::default()
    });
    for id in 2..inner {
        let mut child = pool.get(id).expect("child").clone();
        child.parent = inner;
        child.x += 1_064.0;
        pool.upsert(child);
    }

    let plan =
        RegionPaintPlan::for_tile(&relevant, &pool, &Modifiers::new(), (0, 0), (2, 2), 32, 1.0);
    assert_eq!(plan.unit_count(), 1);
}

#[test]
fn clipping_a_solid_frame_uses_the_render_walk_transform_order() {
    let (mut pool, mut relevant) = scene_in_passthrough_frame(1);
    set_frame_background(&mut pool);
    let mut frame = pool.get(1).expect("frame").clone();
    frame.parent = 5;
    frame.x = -128.0;
    frame.w = 32.0;
    pool.upsert(frame);
    let offset = (1_u64 << 34) as f32;
    for (id, parent, x) in [(3, 0, offset), (4, 3, -offset), (5, 4, 256.0)] {
        relevant.insert(id);
        pool.upsert(Shape {
            id,
            parent,
            kind: crate::scene::shape::Kind::Frame,
            x,
            w: 32.0,
            h: 32.0,
            blend_mode: BlendMode::PassThrough,
            ..Shape::default()
        });
    }
    let plan =
        RegionPaintPlan::for_tile(&relevant, &pool, &Modifiers::new(), (0, 0), (2, 2), 32, 1.0);
    assert_eq!(plan.unit_count(), 2);
}

#[test]
fn region_plan_handles_deep_passthrough_hierarchy_iteratively() {
    let mut pool = ShapesPool::new();
    let mut relevant = HashSet::new();
    for id in (1..=10_000).rev() {
        relevant.insert(id);
        pool.upsert(Shape {
            id,
            parent: if id == 1 { 0 } else { id - 1 },
            kind: crate::scene::shape::Kind::Frame,
            w: 1_024.0,
            h: 1_024.0,
            blend_mode: BlendMode::PassThrough,
            ..Shape::default()
        });
    }
    assert_eq!(RegionPaintPlan::new(&relevant, &pool).unit_count(), 1);
}

#[test]
fn region_plan_bounds_reopened_scopes_in_deep_solid_hierarchies() {
    let mut pool = ShapesPool::new();
    let relevant: HashSet<_> = (1..=10_000).collect();
    for id in (1..=10_000).rev() {
        pool.upsert(Shape {
            id,
            parent: id - 1,
            kind: crate::scene::shape::Kind::Frame,
            w: 1_024.0,
            h: 1_024.0,
            clip_content: true,
            blend_mode: BlendMode::PassThrough,
            fills: vec![Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: Paint::Solid { rgba: 0x29496fff },
            }],
            ..Shape::default()
        });
    }
    let plan =
        RegionPaintPlan::for_tile(&relevant, &pool, &Modifiers::new(), (0, 0), (2, 2), 32, 1.0);
    assert!((2..=32).contains(&plan.unit_count()));
}

#[test]
fn region_slice_advances_past_subpixel_units() {
    let mut pool = ShapesPool::new();
    let mut relevant = HashSet::new();
    for id in 1..=32 {
        relevant.insert(id);
        pool.upsert(Shape {
            id,
            w: 0.25,
            h: 0.25,
            fills: vec![gradient_fill(id)],
            ..Shape::default()
        });
    }
    let plan = RegionPaintPlan::new(&relevant, &pool);
    let mut surface = skia_safe::surfaces::raster_n32_premul((512, 512)).expect("surface");
    let next = paint_region_root_slice(
        surface.canvas(),
        (0, 0),
        1,
        1,
        0,
        &pool,
        &Modifiers::new(),
        &Viewport::default(),
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        LodFlags::default(),
        false,
        Some(&plan),
        0..plan.unit_count(),
        8,
        true,
    );
    assert_eq!(next, plan.unit_count());
}

fn make_surface(ctx: &mut skia_safe::gpu::DirectContext, w: i32, h: i32) -> Surface {
    crate::platform::metal::offscreen_surface(ctx, w, h).expect("Metal render target")
}

fn make_tile_surfaces(ctx: &mut skia_safe::gpu::DirectContext) -> Vec<Surface> {
    TILES
        .iter()
        .map(|_| make_surface(ctx, TILE_SIZE as i32, TILE_SIZE as i32))
        .collect()
}

#[allow(clippy::too_many_arguments)]
fn encode_baseline(
    scratch: &mut Surface,
    outputs: &mut [Surface],
    pool: &ShapesPool,
    relevant: &HashSet<u32>,
    viewport: &Viewport,
    modifiers: &Modifiers,
) {
    for (&tile, output) in TILES.iter().zip(outputs.iter_mut()) {
        bake_tile_with_bleed(scratch, output, MARGIN, |canvas| {
            paint_tile(
                canvas,
                tile,
                MARGIN,
                pool,
                modifiers,
                viewport,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                LodFlags::default(),
                false,
                Some(relevant),
            );
        });
    }
}

#[allow(clippy::too_many_arguments)]
fn encode_metatile(
    scratch: &mut Surface,
    outputs: &mut [Surface],
    pool: &ShapesPool,
    relevant: &HashSet<u32>,
    viewport: &Viewport,
    modifiers: &Modifiers,
) {
    bake_region_with_bleed(
        scratch,
        MARGIN,
        GROUP_W,
        GROUP_H,
        |canvas| {
            paint_region(
                canvas,
                (0, 0),
                GROUP_W,
                GROUP_H,
                MARGIN,
                pool,
                modifiers,
                viewport,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                LodFlags::default(),
                false,
                Some(relevant),
            );
        },
        |col, row, image, src| {
            let index = (row * GROUP_W + col) as usize;
            copy_bleed_cell(image, src, &mut outputs[index]);
        },
    );
}

#[derive(Clone, Copy, Debug)]
enum EffectCostMode {
    CopyOnly,
    Plain,
    Layer,
    Blur,
    BatchedBlur,
    ProductionBlur,
}

#[derive(Clone, Copy, Debug)]
struct EffectCostSample {
    encode: Duration,
    flush: Duration,
    gpu: Duration,
}

#[allow(clippy::too_many_arguments)]
fn encode_effect_cost_mode(
    mode: EffectCostMode,
    scratch: &mut Surface,
    outputs: &mut [Surface],
    pool: &ShapesPool,
    relevant: &HashSet<u32>,
    viewport: &Viewport,
    modifiers: &Modifiers,
) {
    if matches!(mode, EffectCostMode::ProductionBlur) {
        encode_metatile(scratch, outputs, pool, relevant, viewport, modifiers);
        return;
    }

    prepare_region_with_bleed(scratch, MARGIN, true);
    let canvas = scratch.canvas();
    if !matches!(mode, EffectCostMode::CopyOnly) {
        canvas.save();
        canvas.scale((viewport.factor(), viewport.factor()));
        if matches!(mode, EffectCostMode::BatchedBlur) {
            let radius = pool
                .children_of(ROOT_PARENT)
                .first()
                .and_then(|id| pool.get(*id))
                .and_then(|shape| shape.effects.first())
                .map_or(0.0, |effect| effect.radius);
            let reach = radius * 1.5;
            let mut layer_paint = SkPaint::default();
            let sigma = radius * 0.5;
            layer_paint.set_image_filter(image_filters::blur((sigma, sigma), None, None, None));
            let bounds = Rect::new(
                -reach,
                -reach,
                GROUP_W as f32 * TILE_SIZE + reach,
                GROUP_H as f32 * TILE_SIZE + reach,
            );
            canvas.save_layer(&SaveLayerRec::default().paint(&layer_paint).bounds(&bounds));
        }
        for &id in pool.children_of(ROOT_PARENT) {
            if !relevant.contains(&id) {
                continue;
            }
            let shape = pool.get(id).expect("root shape");
            let eff = modifiers.effective_local(shape);
            let path = silhouette(shape, &eff).expect("gradient rect path");
            let fill = shape
                .fills
                .iter()
                .find(|fill| fill.visible)
                .expect("visible gradient");
            canvas.save();
            canvas.concat(&local_matrix(&eff));
            if matches!(mode, EffectCostMode::Layer | EffectCostMode::Blur) {
                let blur = shape
                    .effects
                    .iter()
                    .find(|effect| effect.visible && effect.kind == EffectKind::Blur)
                    .expect("visible layer blur");
                let reach = blur.radius * 1.5;
                let bounds = Rect::new(-reach, -reach, eff.w + reach, eff.h + reach);
                let mut layer_paint = SkPaint::default();
                if matches!(mode, EffectCostMode::Blur) {
                    let sigma = blur.radius * 0.5;
                    layer_paint.set_image_filter(image_filters::blur(
                        (sigma, sigma),
                        None,
                        None,
                        None,
                    ));
                } else {
                    // Force a real isolation/composite pass rather than allowing
                    // Skia to elide an identity layer.
                    layer_paint.set_alpha_f(0.999);
                }
                canvas.save_layer(&SaveLayerRec::default().paint(&layer_paint).bounds(&bounds));
            }
            let mut paint = skia_paint(&fill.paint, fill.opacity, eff.w, eff.h, false, true);
            paint.set_alpha_f(paint.alpha_f() * shape.opacity);
            canvas.draw_path(&path, &paint);
            if matches!(mode, EffectCostMode::Layer | EffectCostMode::Blur) {
                canvas.restore();
            }
            canvas.restore();
        }
        if matches!(mode, EffectCostMode::BatchedBlur) {
            canvas.restore();
        }
        canvas.restore();
    }
    copy_region_with_bleed(scratch, MARGIN, GROUP_W, GROUP_H, |col, row, image, src| {
        copy_bleed_cell(image, src, &mut outputs[(row * GROUP_W + col) as usize]);
    });
}

#[allow(clippy::too_many_arguments)]
fn encode_chunked_metatile(
    ctx: &mut skia_safe::gpu::DirectContext,
    queue: &ProtocolObject<dyn MTLCommandQueue>,
    timer: &mut crate::platform::metal::MetalGpuTimer,
    scratch: &mut Surface,
    outputs: &mut [Surface],
    pool: &ShapesPool,
    relevant: &HashSet<u32>,
    viewport: &Viewport,
    modifiers: &Modifiers,
    units_per_chunk: usize,
) -> Vec<Duration> {
    assert!(units_per_chunk > 0);
    let plan = RegionPaintPlan::new(relevant, pool);
    let unit_count = plan.unit_count();
    {
        let canvas = scratch.canvas();
        canvas.reset_matrix();
        canvas.translate((MARGIN as f32, MARGIN as f32));
    }

    let mut gpu_chunks = Vec::with_capacity(unit_count.div_ceil(units_per_chunk));
    for start in (0..unit_count).step_by(units_per_chunk) {
        timer.open_frame(queue);
        paint_region_root_slice(
            scratch.canvas(),
            (0, 0),
            GROUP_W,
            GROUP_H,
            MARGIN,
            pool,
            modifiers,
            viewport,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            LodFlags::default(),
            false,
            Some(&plan),
            start..start.saturating_add(units_per_chunk),
            u32::MAX,
            start == 0,
        );
        ctx.flush_and_submit().expect("Skia flush");
        timer.close_frame(queue);
        gpu_chunks.push(await_gpu_sample(timer));
    }

    let image = scratch.image_snapshot();
    for col in 0..GROUP_W {
        for row in 0..GROUP_H {
            let src = skia_safe::Rect::from_xywh(
                MARGIN as f32 + col as f32 * TILE_SIZE,
                MARGIN as f32 + row as f32 * TILE_SIZE,
                TILE_SIZE,
                TILE_SIZE,
            );
            copy_bleed_cell(&image, src, &mut outputs[(row * GROUP_W + col) as usize]);
        }
    }
    ctx.flush_and_submit().expect("Skia flush");
    force_completion(outputs.last_mut().expect("tile output"));
    gpu_chunks
}

#[allow(clippy::too_many_arguments)]
fn paint_baseline(
    ctx: &mut skia_safe::gpu::DirectContext,
    scratch: &mut Surface,
    outputs: &mut [Surface],
    pool: &ShapesPool,
    relevant: &HashSet<u32>,
    viewport: &Viewport,
    modifiers: &Modifiers,
) -> Sample {
    reset_frame_metrics();
    let start = Instant::now();
    encode_baseline(scratch, outputs, pool, relevant, viewport, modifiers);
    ctx.flush_and_submit().expect("Skia flush");
    force_completion(outputs.last_mut().expect("tile output"));
    Sample {
        elapsed: start.elapsed(),
        metrics: frame_metrics(),
    }
}

#[allow(clippy::too_many_arguments)]
fn paint_metatile(
    ctx: &mut skia_safe::gpu::DirectContext,
    scratch: &mut Surface,
    outputs: &mut [Surface],
    pool: &ShapesPool,
    relevant: &HashSet<u32>,
    viewport: &Viewport,
    modifiers: &Modifiers,
) -> Sample {
    reset_frame_metrics();
    let start = Instant::now();
    encode_metatile(scratch, outputs, pool, relevant, viewport, modifiers);
    ctx.flush_and_submit().expect("Skia flush");
    force_completion(outputs.last_mut().expect("tile output"));
    Sample {
        elapsed: start.elapsed(),
        metrics: frame_metrics(),
    }
}

fn force_completion(surface: &mut Surface) {
    let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Premul, None);
    let mut pixel = [0u8; 4];
    assert!(surface.read_pixels(&info, &mut pixel, 4, (0, 0)));
}

fn read_tile(surface: &mut Surface) -> Vec<u8> {
    let side = TILE_SIZE as i32;
    let info = ImageInfo::new((side, side), ColorType::RGBA8888, AlphaType::Premul, None);
    let mut pixels = vec![0; side as usize * side as usize * 4];
    assert!(surface.read_pixels(&info, &mut pixels, side as usize * 4, (0, 0)));
    pixels
}

fn percentile(samples: &[Duration], percentile: usize) -> Duration {
    let mut sorted = samples.to_vec();
    sorted.sort_unstable();
    let index = ((sorted.len() - 1) * percentile) / 100;
    sorted[index]
}

fn milliseconds(duration: Duration) -> f64 {
    duration.as_secs_f64() * 1_000.0
}

fn await_gpu_sample(timer: &mut crate::platform::metal::MetalGpuTimer) -> Duration {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let drain = timer.drain();
        assert_eq!(drain.dropped, 0, "Metal dropped a timing bracket");
        if let Some(sample) = drain.newest {
            return Duration::from_secs_f64(sample.gpu_seconds);
        }
        assert!(Instant::now() < deadline, "Metal GPU timing timed out");
        std::thread::sleep(Duration::from_millis(1));
    }
}

#[allow(clippy::too_many_arguments)]
fn gpu_baseline_sample(
    ctx: &mut skia_safe::gpu::DirectContext,
    queue: &ProtocolObject<dyn MTLCommandQueue>,
    timer: &mut crate::platform::metal::MetalGpuTimer,
    scratch: &mut Surface,
    outputs: &mut [Surface],
    pool: &ShapesPool,
    relevant: &HashSet<u32>,
    viewport: &Viewport,
    modifiers: &Modifiers,
) -> Duration {
    timer.open_frame(queue);
    encode_baseline(scratch, outputs, pool, relevant, viewport, modifiers);
    ctx.flush_and_submit().expect("Skia flush");
    timer.close_frame(queue);
    await_gpu_sample(timer)
}

#[allow(clippy::too_many_arguments)]
fn gpu_metatile_sample(
    ctx: &mut skia_safe::gpu::DirectContext,
    queue: &ProtocolObject<dyn MTLCommandQueue>,
    timer: &mut crate::platform::metal::MetalGpuTimer,
    scratch: &mut Surface,
    outputs: &mut [Surface],
    pool: &ShapesPool,
    relevant: &HashSet<u32>,
    viewport: &Viewport,
    modifiers: &Modifiers,
) -> Duration {
    timer.open_frame(queue);
    encode_metatile(scratch, outputs, pool, relevant, viewport, modifiers);
    ctx.flush_and_submit().expect("Skia flush");
    timer.close_frame(queue);
    await_gpu_sample(timer)
}

#[allow(clippy::too_many_arguments)]
fn effect_cost_sample(
    mode: EffectCostMode,
    ctx: &mut skia_safe::gpu::DirectContext,
    queue: &ProtocolObject<dyn MTLCommandQueue>,
    timer: &mut crate::platform::metal::MetalGpuTimer,
    scratch: &mut Surface,
    outputs: &mut [Surface],
    pool: &ShapesPool,
    relevant: &HashSet<u32>,
    viewport: &Viewport,
    modifiers: &Modifiers,
) -> EffectCostSample {
    timer.open_frame(queue);
    let encode_start = Instant::now();
    encode_effect_cost_mode(mode, scratch, outputs, pool, relevant, viewport, modifiers);
    let encode = encode_start.elapsed();
    let flush_start = Instant::now();
    ctx.flush_and_submit().expect("Skia flush");
    let flush = flush_start.elapsed();
    timer.close_frame(queue);
    EffectCostSample {
        encode,
        flush,
        gpu: await_gpu_sample(timer),
    }
}

#[test]
#[ignore = "manual Metal performance experiment"]
fn reports_effect_pipeline_cost_components() {
    let Some(metal) = crate::platform::metal::make_context() else {
        eprintln!("SKIP: no Metal device");
        return;
    };
    let crate::platform::metal::MetalContext {
        device: _device,
        queue,
        skia: mut ctx,
    } = metal;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: (GROUP_W as f32) * TILE_SIZE,
        surface_h: (GROUP_H as f32) * TILE_SIZE,
        ..Viewport::default()
    };
    let modifiers = Modifiers::new();
    let (pool, relevant) = scene(256, true);
    let side = GROUP_W as i32 * TILE_SIZE as i32 + 2 * MARGIN;
    let mut scratch = make_surface(&mut ctx, side, side);
    let mut outputs = make_tile_surfaces(&mut ctx);
    let mut timer = crate::platform::metal::MetalGpuTimer::new();
    timer.set_enabled(true);
    const MODES: [EffectCostMode; 6] = [
        EffectCostMode::CopyOnly,
        EffectCostMode::Plain,
        EffectCostMode::Layer,
        EffectCostMode::Blur,
        EffectCostMode::BatchedBlur,
        EffectCostMode::ProductionBlur,
    ];
    let mut samples: [Vec<EffectCostSample>; 6] = std::array::from_fn(|_| Vec::new());

    for &mode in &MODES {
        let _ = effect_cost_sample(
            mode,
            &mut ctx,
            &queue,
            &mut timer,
            &mut scratch,
            &mut outputs,
            &pool,
            &relevant,
            &viewport,
            &modifiers,
        );
    }
    for round in 0..9 {
        for offset in 0..MODES.len() {
            let index = (round + offset) % MODES.len();
            samples[index].push(effect_cost_sample(
                MODES[index],
                &mut ctx,
                &queue,
                &mut timer,
                &mut scratch,
                &mut outputs,
                &pool,
                &relevant,
                &viewport,
                &modifiers,
            ));
        }
    }

    for (mode, samples) in MODES.into_iter().zip(samples) {
        let encode: Vec<_> = samples.iter().map(|sample| sample.encode).collect();
        let flush: Vec<_> = samples.iter().map(|sample| sample.flush).collect();
        let gpu: Vec<_> = samples.iter().map(|sample| sample.gpu).collect();
        eprintln!(
            "EFFECT-COST {mode:?}: encode p50={:.3}ms p95={:.3}ms; flush p50={:.3}ms p95={:.3}ms; gpu p50={:.3}ms p95={:.3}ms",
            milliseconds(percentile(&encode, 50)),
            milliseconds(percentile(&encode, 95)),
            milliseconds(percentile(&flush, 50)),
            milliseconds(percentile(&flush, 95)),
            milliseconds(percentile(&gpu, 50)),
            milliseconds(percentile(&gpu, 95)),
        );
    }
}

#[test]
#[ignore = "manual Metal performance experiment"]
fn reports_disjoint_blur_batching_pixels_and_cost() {
    let Some(metal) = crate::platform::metal::make_context() else {
        eprintln!("SKIP: no Metal device");
        return;
    };
    let crate::platform::metal::MetalContext {
        device: _device,
        queue,
        skia: mut ctx,
    } = metal;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: (GROUP_W as f32) * TILE_SIZE,
        surface_h: (GROUP_H as f32) * TILE_SIZE,
        ..Viewport::default()
    };
    let modifiers = Modifiers::new();
    let (pool, relevant) = disjoint_gradient_blur_scene();
    let side = GROUP_W as i32 * TILE_SIZE as i32 + 2 * MARGIN;
    let mut production_scratch = make_surface(&mut ctx, side, side);
    let mut batched_scratch = make_surface(&mut ctx, side, side);
    let mut production_outputs = make_tile_surfaces(&mut ctx);
    let mut batched_outputs = make_tile_surfaces(&mut ctx);
    let mut timer = crate::platform::metal::MetalGpuTimer::new();
    timer.set_enabled(true);
    let mut production = Vec::new();
    let mut batched = Vec::new();

    for round in 0..9 {
        let modes = if round % 2 == 0 {
            [EffectCostMode::ProductionBlur, EffectCostMode::BatchedBlur]
        } else {
            [EffectCostMode::BatchedBlur, EffectCostMode::ProductionBlur]
        };
        for mode in modes {
            let (scratch, outputs) = if matches!(mode, EffectCostMode::ProductionBlur) {
                (&mut production_scratch, &mut production_outputs)
            } else {
                (&mut batched_scratch, &mut batched_outputs)
            };
            let sample = effect_cost_sample(
                mode, &mut ctx, &queue, &mut timer, scratch, outputs, &pool, &relevant, &viewport,
                &modifiers,
            );
            if matches!(mode, EffectCostMode::ProductionBlur) {
                production.push(sample.gpu);
            } else {
                batched.push(sample.gpu);
            }
        }
    }
    force_completion(production_outputs.last_mut().expect("production output"));
    force_completion(batched_outputs.last_mut().expect("batched output"));
    let mut max_error = 0u8;
    let mut channels_over_2 = 0usize;
    for (expected, actual) in production_outputs
        .iter_mut()
        .map(read_tile)
        .zip(batched_outputs.iter_mut().map(read_tile))
    {
        for (a, b) in expected.into_iter().zip(actual) {
            let error = a.abs_diff(b);
            max_error = max_error.max(error);
            channels_over_2 += usize::from(error > 2);
        }
    }
    eprintln!(
        "DISJOINT-BLUR-256 production p50={:.3}ms p95={:.3}ms; batched p50={:.3}ms p95={:.3}ms; pixels max_error={max_error} channels_over_2={channels_over_2}",
        milliseconds(percentile(&production, 50)),
        milliseconds(percentile(&production, 95)),
        milliseconds(percentile(&batched, 50)),
        milliseconds(percentile(&batched, 95)),
    );
}

#[test]
#[ignore = "manual Metal performance experiment"]
fn reports_layer_and_blur_cost_by_area_and_radius() {
    let Some(metal) = crate::platform::metal::make_context() else {
        eprintln!("SKIP: no Metal device");
        return;
    };
    let crate::platform::metal::MetalContext {
        device: _device,
        queue,
        skia: mut ctx,
    } = metal;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: (GROUP_W as f32) * TILE_SIZE,
        surface_h: (GROUP_H as f32) * TILE_SIZE,
        ..Viewport::default()
    };
    let modifiers = Modifiers::new();
    let side = GROUP_W as i32 * TILE_SIZE as i32 + 2 * MARGIN;
    let mut scratch = make_surface(&mut ctx, side, side);
    let mut outputs = make_tile_surfaces(&mut ctx);
    let mut timer = crate::platform::metal::MetalGpuTimer::new();
    timer.set_enabled(true);

    for (label, size, radius) in [
        ("area-64", 64.0, 28.0),
        ("area-256", 256.0, 28.0),
        ("area-700", 700.0, 28.0),
        ("radius-4", 256.0, 4.0),
        ("radius-16", 256.0, 16.0),
        ("radius-64", 256.0, 64.0),
    ] {
        let (pool, relevant) = effect_cost_scene(256, size, radius);
        for mode in [EffectCostMode::Layer, EffectCostMode::Blur] {
            let _ = effect_cost_sample(
                mode,
                &mut ctx,
                &queue,
                &mut timer,
                &mut scratch,
                &mut outputs,
                &pool,
                &relevant,
                &viewport,
                &modifiers,
            );
        }
        let mut layer = Vec::new();
        let mut blur = Vec::new();
        for round in 0..7 {
            let modes = if round % 2 == 0 {
                [EffectCostMode::Layer, EffectCostMode::Blur]
            } else {
                [EffectCostMode::Blur, EffectCostMode::Layer]
            };
            for mode in modes {
                let sample = effect_cost_sample(
                    mode,
                    &mut ctx,
                    &queue,
                    &mut timer,
                    &mut scratch,
                    &mut outputs,
                    &pool,
                    &relevant,
                    &viewport,
                    &modifiers,
                );
                match mode {
                    EffectCostMode::Layer => layer.push(sample.gpu),
                    EffectCostMode::Blur => blur.push(sample.gpu),
                    _ => unreachable!(),
                }
            }
        }
        let layer_p50 = percentile(&layer, 50);
        let blur_p50 = percentile(&blur, 50);
        eprintln!(
            "EFFECT-SCALE {label} size={size:.0} radius={radius:.0}: layer p50={:.3}ms; blur p50={:.3}ms; kernel delta={:.3}ms",
            milliseconds(layer_p50),
            milliseconds(blur_p50),
            milliseconds(blur_p50.saturating_sub(layer_p50)),
        );
    }
}

#[test]
#[ignore = "manual Metal performance experiment"]
fn reports_production_blur_cost_by_count() {
    let Some(metal) = crate::platform::metal::make_context() else {
        eprintln!("SKIP: no Metal device");
        return;
    };
    let crate::platform::metal::MetalContext {
        device: _device,
        queue,
        skia: mut ctx,
    } = metal;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: (GROUP_W as f32) * TILE_SIZE,
        surface_h: (GROUP_H as f32) * TILE_SIZE,
        ..Viewport::default()
    };
    let modifiers = Modifiers::new();
    let side = GROUP_W as i32 * TILE_SIZE as i32 + 2 * MARGIN;
    let mut scratch = make_surface(&mut ctx, side, side);
    let mut outputs = make_tile_surfaces(&mut ctx);
    let mut timer = crate::platform::metal::MetalGpuTimer::new();
    timer.set_enabled(true);

    for count in [1, 2, 4, 8, 16, 32, 64, 128] {
        let (pool, relevant) = scene(count, true);
        let _ = effect_cost_sample(
            EffectCostMode::ProductionBlur,
            &mut ctx,
            &queue,
            &mut timer,
            &mut scratch,
            &mut outputs,
            &pool,
            &relevant,
            &viewport,
            &modifiers,
        );
        let samples: Vec<_> = (0..9)
            .map(|_| {
                effect_cost_sample(
                    EffectCostMode::ProductionBlur,
                    &mut ctx,
                    &queue,
                    &mut timer,
                    &mut scratch,
                    &mut outputs,
                    &pool,
                    &relevant,
                    &viewport,
                    &modifiers,
                )
            })
            .collect();
        let gpu: Vec<_> = samples.iter().map(|sample| sample.gpu).collect();
        let encode: Vec<_> = samples.iter().map(|sample| sample.encode).collect();
        let flush: Vec<_> = samples.iter().map(|sample| sample.flush).collect();
        eprintln!(
            "PRODUCTION-BLUR-COUNT count={count} encode p50={:.3}ms p95={:.3}ms; flush p50={:.3}ms p95={:.3}ms; gpu p50={:.3}ms p95={:.3}ms",
            milliseconds(percentile(&encode, 50)),
            milliseconds(percentile(&encode, 95)),
            milliseconds(percentile(&flush, 50)),
            milliseconds(percentile(&flush, 95)),
            milliseconds(percentile(&gpu, 50)),
            milliseconds(percentile(&gpu, 95)),
        );
    }
}

/// Manual experiment: real Metal execution time, excluding CPU encoding and
/// readback. Kept ignored because performance is reported rather than asserted.
#[test]
#[ignore = "manual Metal performance experiment"]
fn reports_real_gpu_time_for_one_by_one_and_two_by_two_tiles() {
    let Some(metal) = crate::platform::metal::make_context() else {
        eprintln!("SKIP: no Metal device");
        return;
    };
    let crate::platform::metal::MetalContext {
        device: _device,
        queue,
        skia: mut ctx,
    } = metal;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: (GROUP_W as f32) * TILE_SIZE,
        surface_h: (GROUP_H as f32) * TILE_SIZE,
        ..Viewport::default()
    };
    let modifiers = Modifiers::new();
    let side = TILE_SIZE as i32;
    let mut baseline_scratch = make_surface(&mut ctx, side + 2 * MARGIN, side + 2 * MARGIN);
    let mut metatile_scratch = make_surface(
        &mut ctx,
        GROUP_W as i32 * side + 2 * MARGIN,
        GROUP_H as i32 * side + 2 * MARGIN,
    );
    let mut baseline_outputs = make_tile_surfaces(&mut ctx);
    let mut metatile_outputs = make_tile_surfaces(&mut ctx);
    let mut timer = crate::platform::metal::MetalGpuTimer::new();
    timer.set_enabled(true);

    for (label, shape_count, with_blur) in [
        ("plain-28", 28, false),
        ("blur-1", 1, true),
        ("blur-28", 28, true),
    ] {
        let (pool, relevant) = scene(shape_count, with_blur);
        for _ in 0..3 {
            let _ = gpu_baseline_sample(
                &mut ctx,
                &queue,
                &mut timer,
                &mut baseline_scratch,
                &mut baseline_outputs,
                &pool,
                &relevant,
                &viewport,
                &modifiers,
            );
            let _ = gpu_metatile_sample(
                &mut ctx,
                &queue,
                &mut timer,
                &mut metatile_scratch,
                &mut metatile_outputs,
                &pool,
                &relevant,
                &viewport,
                &modifiers,
            );
        }
        let mut baseline = Vec::with_capacity(9);
        let mut metatile = Vec::with_capacity(9);
        for run in 0..9 {
            if run % 2 == 0 {
                baseline.push(gpu_baseline_sample(
                    &mut ctx,
                    &queue,
                    &mut timer,
                    &mut baseline_scratch,
                    &mut baseline_outputs,
                    &pool,
                    &relevant,
                    &viewport,
                    &modifiers,
                ));
                metatile.push(gpu_metatile_sample(
                    &mut ctx,
                    &queue,
                    &mut timer,
                    &mut metatile_scratch,
                    &mut metatile_outputs,
                    &pool,
                    &relevant,
                    &viewport,
                    &modifiers,
                ));
            } else {
                metatile.push(gpu_metatile_sample(
                    &mut ctx,
                    &queue,
                    &mut timer,
                    &mut metatile_scratch,
                    &mut metatile_outputs,
                    &pool,
                    &relevant,
                    &viewport,
                    &modifiers,
                ));
                baseline.push(gpu_baseline_sample(
                    &mut ctx,
                    &queue,
                    &mut timer,
                    &mut baseline_scratch,
                    &mut baseline_outputs,
                    &pool,
                    &relevant,
                    &viewport,
                    &modifiers,
                ));
            }
        }
        eprintln!(
            "{label}: 1x1 gpu p50={:.3}ms p95={:.3}ms; 2x2 gpu p50={:.3}ms p95={:.3}ms",
            milliseconds(percentile(&baseline, 50)),
            milliseconds(percentile(&baseline, 95)),
            milliseconds(percentile(&metatile, 50)),
            milliseconds(percentile(&metatile, 95)),
        );
    }
}

/// Manual experiment for the remaining pathological case: many independent,
/// visible filters inside one metatile. Each chunk is submitted separately but
/// paints onto the same scratch surface; the finished tiles are published only
/// after the final chunk. This measures whether bounded work-unit slices remove the
/// multi-second command buffer without changing pixels.
#[test]
#[ignore = "manual Metal performance experiment"]
fn reports_chunked_gpu_time_for_dense_effect_roots() {
    let Some(metal) = crate::platform::metal::make_context() else {
        eprintln!("SKIP: no Metal device");
        return;
    };
    let crate::platform::metal::MetalContext {
        device: _device,
        queue,
        skia: mut ctx,
    } = metal;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: (GROUP_W as f32) * TILE_SIZE,
        surface_h: (GROUP_H as f32) * TILE_SIZE,
        ..Viewport::default()
    };
    let modifiers = Modifiers::new();
    let side = TILE_SIZE as i32;
    let scratch_side = GROUP_W as i32 * side + 2 * MARGIN;
    let mut timer = crate::platform::metal::MetalGpuTimer::new();
    timer.set_enabled(true);

    let (probe_pool, probe_relevant) = scene(256, true);
    let mut monolithic_scratch = make_surface(&mut ctx, scratch_side, scratch_side);
    let mut monolithic_outputs = make_tile_surfaces(&mut ctx);
    encode_metatile(
        &mut monolithic_scratch,
        &mut monolithic_outputs,
        &probe_pool,
        &probe_relevant,
        &viewport,
        &modifiers,
    );
    ctx.flush_and_submit().expect("Skia flush");
    force_completion(monolithic_outputs.last_mut().expect("tile output"));
    let monolithic_pixels: Vec<_> = monolithic_outputs.iter_mut().map(read_tile).collect();

    for units_per_chunk in [4usize, 8, 16, 24, 32] {
        let mut scratch = make_surface(&mut ctx, scratch_side, scratch_side);
        let mut outputs = make_tile_surfaces(&mut ctx);
        let chunks = encode_chunked_metatile(
            &mut ctx,
            &queue,
            &mut timer,
            &mut scratch,
            &mut outputs,
            &probe_pool,
            &probe_relevant,
            &viewport,
            &modifiers,
            units_per_chunk,
        );
        let max = chunks.iter().copied().max().unwrap_or_default();
        let total: Duration = chunks.iter().copied().sum();
        let p95 = percentile(&chunks, 95);
        let mut differing_channels = 0usize;
        let mut max_error = 0u8;
        for (expected, actual) in monolithic_pixels
            .iter()
            .zip(outputs.iter_mut().map(read_tile))
        {
            for (&a, b) in expected.iter().zip(actual) {
                let error = a.abs_diff(b);
                max_error = max_error.max(error);
                differing_channels += usize::from(error > 2);
            }
        }
        eprintln!(
            "chunk units={units_per_chunk}: chunks={} total={:.3}ms p95={:.3}ms max={:.3}ms pixels max_error={max_error} channels_over_2={differing_channels}",
            chunks.len(),
            milliseconds(total),
            milliseconds(p95),
            milliseconds(max),
        );
        assert_eq!(
            differing_channels, 0,
            "root slicing changed rendered pixels"
        );
    }

    for (label, (dense_pool, dense_relevant)) in [
        ("flat", scene(10_000, true)),
        ("frame", scene_in_passthrough_frame(10_000)),
    ] {
        for units_per_chunk in [8usize, 16, 32] {
            let mut scratch = make_surface(&mut ctx, scratch_side, scratch_side);
            let mut outputs = make_tile_surfaces(&mut ctx);
            let chunks = encode_chunked_metatile(
                &mut ctx,
                &queue,
                &mut timer,
                &mut scratch,
                &mut outputs,
                &dense_pool,
                &dense_relevant,
                &viewport,
                &modifiers,
                units_per_chunk,
            );
            let total: Duration = chunks.iter().copied().sum();
            let over_8 = chunks
                .iter()
                .filter(|&&sample| sample > Duration::from_millis(8))
                .count();
            let over_16 = chunks
                .iter()
                .filter(|&&sample| sample > Duration::from_micros(16_700))
                .count();
            eprintln!(
                "dense-10k-{label} units={units_per_chunk}: chunks={} total={:.3}ms p50={:.3}ms p95={:.3}ms max={:.3}ms over8={over_8} over16.7={over_16}",
                chunks.len(),
                milliseconds(total),
                milliseconds(percentile(&chunks, 50)),
                milliseconds(percentile(&chunks, 95)),
                milliseconds(chunks.iter().copied().max().unwrap_or_default()),
            );
        }
    }
}

#[test]
fn slicing_passthrough_frame_children_preserves_recursive_walk_pixels() {
    assert_passthrough_frame_slices_match_recursive_paint(false);
}

#[test]
fn slicing_solid_passthrough_frame_preserves_recursive_walk_pixels() {
    assert_passthrough_frame_slices_match_recursive_paint(true);
}

fn assert_passthrough_frame_slices_match_recursive_paint(filled: bool) {
    let Some(metal) = crate::platform::metal::make_context() else {
        eprintln!("SKIP: no Metal device");
        return;
    };
    let crate::platform::metal::MetalContext {
        device: _device,
        queue,
        skia: mut ctx,
    } = metal;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: 1024.0,
        surface_h: 1024.0,
        ..Viewport::default()
    };
    let modifiers = Modifiers::new();
    let (mut pool, relevant) = scene_in_passthrough_frame(28);
    if filled {
        set_frame_background(&mut pool);
        // A child crosses both edges of the rounded clipping frame.
        let mut frame = pool.get(1).expect("frame").clone();
        frame.x = 0.375;
        frame.y = -0.625;
        frame.corner_radius = [32.0; 4];
        pool.upsert(frame);
        let mut child = pool.get(2).expect("child").clone();
        child.x = -5.0;
        child.y = -7.0;
        child.effects[0].radius = 150.0;
        pool.upsert(child);
    }
    let side = 2 * TILE_SIZE as i32 + 2 * MARGIN;
    let mut baseline_scratch = make_surface(&mut ctx, side, side);
    let mut baseline_outputs = make_tile_surfaces(&mut ctx);
    bake_region_with_bleed(
        &mut baseline_scratch,
        MARGIN,
        GROUP_W,
        GROUP_H,
        |canvas| {
            paint_region(
                canvas,
                (0, 0),
                GROUP_W,
                GROUP_H,
                MARGIN,
                &pool,
                &modifiers,
                &viewport,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                LodFlags::default(),
                false,
                None,
            );
        },
        |col, row, image, src| {
            copy_bleed_cell(
                image,
                src,
                &mut baseline_outputs[(row * GROUP_W + col) as usize],
            );
        },
    );
    ctx.flush_and_submit().expect("Skia flush");
    force_completion(baseline_outputs.last_mut().expect("baseline tile"));

    let mut chunked_scratch = make_surface(&mut ctx, side, side);
    let mut chunked_outputs = make_tile_surfaces(&mut ctx);
    if filled {
        use crate::render::effects::executor::EffectExecutor;
        use crate::render::paint::paint_region_root_slice_with_effects;

        let plan = RegionPaintPlan::for_tile(
            &relevant,
            &pool,
            &modifiers,
            (0, 0),
            (GROUP_W, GROUP_H),
            MARGIN,
            viewport.factor(),
        );
        let mut executor = crate::platform::metal::gaussian::GaussianExecutor::new(
            queue.clone(),
            crate::budget::VramBudget::desktop(),
        )
        .expect("Metal filter executor");
        prepare_region_with_bleed(&mut chunked_scratch, MARGIN, true);
        let mut next = 0;
        while next < plan.unit_count() {
            executor.begin_frame();
            let consumed = paint_region_root_slice_with_effects(
                chunked_scratch.canvas(),
                (0, 0),
                GROUP_W,
                GROUP_H,
                MARGIN,
                &pool,
                &modifiers,
                &viewport,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                LodFlags::default(),
                false,
                Some(&plan),
                next..next + 5,
                8,
                false,
                &mut ctx,
                &mut executor,
            );
            assert!(consumed > next);
            next = consumed;
            ctx.flush_and_submit().expect("Skia flush");
        }
        copy_region_with_bleed(
            &mut chunked_scratch,
            MARGIN,
            GROUP_W,
            GROUP_H,
            |col, row, image, src| {
                copy_bleed_cell(
                    image,
                    src,
                    &mut chunked_outputs[(row * GROUP_W + col) as usize],
                );
            },
        );
        force_completion(chunked_outputs.last_mut().expect("chunked tile"));
    } else {
        let mut timer = crate::platform::metal::MetalGpuTimer::new();
        timer.set_enabled(true);
        encode_chunked_metatile(
            &mut ctx,
            &queue,
            &mut timer,
            &mut chunked_scratch,
            &mut chunked_outputs,
            &pool,
            &relevant,
            &viewport,
            &modifiers,
            5,
        );
    }

    let mut max_error = 0u8;
    let mut channels_over_2 = 0usize;
    for (baseline, chunked) in baseline_outputs
        .iter_mut()
        .map(read_tile)
        .zip(chunked_outputs.iter_mut().map(read_tile))
    {
        for (a, b) in baseline.into_iter().zip(chunked) {
            let error = a.abs_diff(b);
            max_error = max_error.max(error);
            channels_over_2 += usize::from(error > 2);
        }
    }
    assert_eq!(
        channels_over_2, 0,
        "re-entering the frame transform/clip changed pixels; max error {max_error}"
    );
}

pub(super) fn seeded_production_state() -> Option<(RenderState, Vec<Vec<u8>>)> {
    seeded_production_state_with_effects(false)
}

fn seeded_production_state_with_effects(effects: bool) -> Option<(RenderState, Vec<Vec<u8>>)> {
    let mut metal = crate::platform::metal::make_context()?;
    let screen = crate::platform::metal::offscreen_surface(&mut metal.skia, 1024, 1024)?;
    let queue = metal.queue.clone();
    let ctx = metal.skia;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: 1024.0,
        surface_h: 1024.0,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    if effects {
        assert!(crate::platform::metal::configure_renderer(
            &mut state, queue
        ));
    }
    crate::testing::configure_test_background(&mut state);
    state.set_fast_mode(false);
    let (pool, relevant) = scene_in_passthrough_frame(28);
    // These fixture IDs follow authored order. A HashSet traversal would seed
    // a different overlapping gradient order in each supposedly paired state.
    let mut ordered: Vec<_> = relevant.into_iter().collect();
    ordered.sort_unstable();
    for id in ordered {
        state.pool.upsert(pool.get(id).expect("shape").clone());
    }
    super::tiles::reindex_grid(&mut state);

    let sentinel = skia_safe::Color::from_argb(255, 17, 31, 47);
    for tile in TILES {
        let mut surface = make_surface(&mut state.ctx, TILE_SIZE as i32, TILE_SIZE as i32);
        surface.canvas().clear(sentinel);
        state.textures.insert_directly(tile, surface);
        state.bake_factors.insert(tile, 1.0);
    }
    let before: Vec<_> = TILES
        .iter()
        .map(|&tile| read_tile(state.textures.get_mut(tile).expect("seeded tile")))
        .collect();
    Some((state, before))
}

#[test]
fn a_blank_column_does_not_wait_for_edits_elsewhere() {
    let Some((mut state, _)) = seeded_production_state() else {
        return;
    };
    // A pan exposes the right column beside two cached tiles due for a refresh.
    state.grid.take_dirty();
    for row in 0..2 {
        super::tiles::drop_tile(&mut state, (1, row));
        state.rebake_tiles.insert((0, row), 1.0);
    }
    let clock = crate::render::test_fixtures::FakeClock::new(0.);
    // The first edit stops the block. Its blank tiles then take a frame each.
    for frame in 0..3 {
        state.apply_edit_for_test(
            vec![Shape {
                id: 500,
                x: 100_000. + frame as f32,
                w: 10.,
                h: 10.,
                ..Shape::default()
            }],
            &[],
        );
        state.render(0., &clock);
    }
    assert_eq!(state.visible_cached_tile_count(), 4);
}

#[test]
fn private_metatile_is_not_scheduled_again_while_its_pixels_are_missing() {
    let Some((mut state, _)) = seeded_production_state() else {
        eprintln!("SKIP: no Metal device");
        return;
    };
    for tile in TILES {
        super::tiles::drop_tile(&mut state, tile);
    }
    let clock = crate::render::InstantClock::default();
    state.render(1_000.0, &clock);
    let batch = state
        .inflight_metatile
        .as_ref()
        .expect("first slice")
        .batch();
    assert_eq!(batch.len(), 4);
    // Explicit invalidations still count, even while the previous job owns
    // these pixels. Only the automatic discovery of cache misses is redundant.
    let edited = batch.origin();
    state.rebake_tiles.insert(edited, 1.0);
    state.render(1_000.0, &clock);
    assert!(state.inflight_metatile.is_some());
    let scheduled: Vec<_> = state
        .pending
        .take()
        .into_iter()
        .flatten()
        .filter(|tile| batch.tiles().any(|member| member == *tile))
        .collect();
    assert_eq!(scheduled, vec![edited]);
}

/// A group that is half painted when the scale or the budget changes is painted anew.
/// It holds what an edit changed, and goes on coming first for that.
#[test]
fn a_cancelled_metatile_keeps_the_place_of_its_edit() {
    for scale in [1.0, 2.2] {
        let Some((mut state, _)) = seeded_production_state() else {
            eprintln!("SKIP: no Metal device");
            return;
        };
        let clock = crate::render::InstantClock::default();
        state.render(1_000.0, &clock);
        let batch = state.inflight_metatile.as_ref().expect("first slice");
        let batch = batch.batch();
        assert_eq!(batch.len(), 4);
        state.claim_resource_budget(11).unwrap();
        let smaller_cap = state.budget.cap_bytes() / 2;
        if scale == 1.0 {
            state.apply_resource_budget(11, 1, smaller_cap).unwrap();
        }
        state.set_viewport(0.0, 0.0, scale, 1024.0, 1024.0, 1.0);
        state.render(0.0, &clock);
        let next = state.inflight_metatile.as_ref().map(|job| job.batch());
        for tile in TILES {
            let painted = scale != 1.0 && state.bake_factors.get(&tile) == Some(&scale);
            let started =
                next.is_some_and(|next| next.is_edited() && next.tiles().any(|t| t == tile));
            let mut waiting = state.pending.iter().flat_map(|pending| pending.edited());
            assert!(
                painted || started || waiting.any(|t| t == tile),
                "{tile:?} at {scale}"
            );
        }
    }
}

#[test]
fn production_metatile_keeps_old_tiles_until_all_effect_slices_finish() {
    let Some((mut state, before)) = seeded_production_state() else {
        eprintln!("SKIP: no Metal device");
        return;
    };

    let clock = crate::render::InstantClock::default();
    assert_eq!(
        state.render(1_000.0, &clock),
        crate::render::FrameType::Partial
    );
    assert!(
        state.inflight_metatile.is_some(),
        "28 visible blur roots must be split by the eight-layer budget"
    );
    for (&tile, expected) in TILES.iter().zip(&before) {
        assert_eq!(
            read_tile(state.textures.get_mut(tile).expect("old tile retained")),
            *expected,
            "an unfinished metatile must not publish tile {tile:?}"
        );
    }

    let mut continuation_frames = 0;
    while state.inflight_metatile.is_some() {
        continuation_frames += 1;
        assert!(continuation_frames <= 8, "continuation failed to converge");
        state.render(1_000.0, &clock);
        if state.inflight_metatile.is_some() {
            for (&tile, expected) in TILES.iter().zip(&before) {
                assert_eq!(
                    read_tile(state.textures.get_mut(tile).expect("old tile retained")),
                    *expected,
                    "partial continuation exposed tile {tile:?}"
                );
            }
        }
    }
    assert_eq!(continuation_frames, 3, "28 roots drain as 8+8+8+4");
    assert!(TILES.iter().any(|&tile| {
        read_tile(state.textures.get_mut(tile).expect("published tile"))
            != before[TILES
                .iter()
                .position(|&candidate| candidate == tile)
                .unwrap()]
    }));
}

#[test]
fn runtime_quota_retargets_installed_effect_admission_and_late_installation() {
    use crate::budget::VramBudget;
    use crate::render::effects::{executor::Admission, gaussian::GaussianPlan};
    let mut metal = crate::platform::metal::make_context()
        .expect("actual Metal device required; unavailable is not pass");
    let queue = metal.queue.clone();
    let screen = crate::platform::metal::offscreen_surface(&mut metal.skia, 128, 128)
        .expect("actual Metal surface required");
    let mut state = RenderState::new(
        metal.skia,
        screen,
        Viewport {
            surface_w: 128.0,
            surface_h: 128.0,
            ..Viewport::default()
        },
    );
    assert!(crate::platform::metal::configure_renderer(
        &mut state,
        queue.clone()
    ));
    let plan = GaussianPlan::new([512, 512], [4.0; 2]).unwrap();
    state.claim_resource_budget(13).unwrap();
    let reference = state.budget.cap_bytes();
    let identity = std::ptr::from_ref(state.effect_executor.as_deref().unwrap());
    assert!(matches!(
        state
            .effect_executor
            .as_mut()
            .unwrap()
            .admit(&state.ctx, &plan, 1),
        Admission::Ready(_)
    ));
    let transient = state.effect_transient_bytes();
    state.apply_resource_budget(13, 1, 1024 * 1024).unwrap();
    assert!(std::ptr::eq(
        identity,
        std::ptr::from_ref(state.effect_executor.as_deref().unwrap())
    ));
    assert_eq!(
        state.effect_transient_bytes(),
        transient,
        "retarget alone cannot credit release"
    );
    assert!(matches!(
        state
            .effect_executor
            .as_mut()
            .unwrap()
            .admit(&state.ctx, &plan, 1),
        Admission::Unsupported
    ));
    state.apply_resource_budget(13, 2, reference).unwrap();
    assert!(matches!(
        state
            .effect_executor
            .as_mut()
            .unwrap()
            .admit(&state.ctx, &plan, 1),
        Admission::Ready(_)
    ));
    // A constructor's earlier budget must not overwrite the current owner quota.
    state.apply_resource_budget(13, 3, 1024 * 1024).unwrap();
    let stale =
        crate::platform::metal::gaussian::GaussianExecutor::new(queue, VramBudget::desktop())
            .expect("actual Gaussian executor required");
    state.set_effect_executor(Box::new(stale));
    assert!(matches!(
        state
            .effect_executor
            .as_mut()
            .unwrap()
            .admit(&state.ctx, &plan, 1),
        Admission::Unsupported
    ));
    state.apply_resource_budget(13, 4, reference).unwrap();
    assert!(matches!(
        state
            .effect_executor
            .as_mut()
            .unwrap()
            .admit(&state.ctx, &plan, 1),
        Admission::Ready(_)
    ));
}

#[test]
fn quota_shrink_restarts_a_partial_metatile_without_losing_cached_repaint() {
    let (mut state, before) =
        seeded_production_state().expect("actual Metal device required; unavailable is not pass");
    let (mut reference, _) = seeded_production_state()
        .expect("actual Metal reference device required; unavailable is not pass");
    let clock = crate::render::InstantClock::default();
    state.claim_resource_budget(11).unwrap();
    assert_eq!(
        state.render(1_000.0, &clock),
        crate::render::FrameType::Partial
    );
    let job = state
        .inflight_metatile
        .as_ref()
        .expect("cached group is partially repainted");
    assert!(job
        .batch()
        .tiles()
        .all(|tile| state.textures.contains(tile)));
    assert!(job
        .batch()
        .tiles()
        .all(|tile| state.bake_factors[&tile] == job.bake_factor()));
    let canonical_ids: Vec<_> = state.pool.ids().collect();
    let viewport = (
        state.viewport.tx,
        state.viewport.ty,
        state.viewport.scale,
        state.viewport.dpr,
    );
    let epoch = state.content_epoch;
    let smaller_cap = state.budget.cap_bytes() / 2;
    state.apply_resource_budget(11, 1, smaller_cap).unwrap();
    assert!(
        state.inflight_metatile.is_none(),
        "old private scratch is cancelled"
    );
    assert_eq!(state.pool.ids().collect::<Vec<_>>(), canonical_ids);
    assert_eq!(
        (
            state.viewport.tx,
            state.viewport.ty,
            state.viewport.scale,
            state.viewport.dpr
        ),
        viewport
    );
    assert_eq!(state.content_epoch, epoch);
    for (&tile, expected) in TILES.iter().zip(&before) {
        assert_eq!(
            read_tile(
                state
                    .textures
                    .get_mut(tile)
                    .expect("old tile remains cached")
            ),
            *expected
        );
    }
    reference.claim_resource_budget(12).unwrap();
    reference.apply_resource_budget(12, 1, smaller_cap).unwrap();
    for renderer in [&mut state, &mut reference] {
        let mut full = false;
        for _ in 0..16 {
            if renderer.render(1_000.0, &clock) == crate::render::FrameType::Full {
                full = true;
                break;
            }
        }
        assert!(full, "continued production frames must finish the repaint");
        assert!(renderer.inflight_metatile.is_none());
    }
    let actual: Vec<_> = TILES
        .iter()
        .map(|&tile| read_tile(state.textures.get_mut(tile).expect("repainted cached tile")))
        .collect();
    let expected: Vec<_> = TILES
        .iter()
        .map(|&tile| {
            read_tile(
                reference
                    .textures
                    .get_mut(tile)
                    .expect("fresh reference tile"),
            )
        })
        .collect();
    assert!(
        actual.iter().zip(&before).any(|(after, old)| after != old),
        "Full must not retain only old cached pixels after shrink"
    );
    assert_eq!(
        actual, expected,
        "cancelled partial repaint must equal the fresh same-quota scene"
    );
}

#[test]
fn continuous_zoom_across_the_label_threshold_finishes_the_current_tile() {
    let (mut state, _) = seeded_production_state().expect("real Metal required");
    // Keep the fixture's device-space bake at 1.0 while changing only whether
    // screen-space labels are shown. Both sides have identical tile detail.
    let middle = crate::delta::generated_layout_v2::LOD_MIN_LABEL;
    let dpr = middle.recip();
    state.bake_scale = middle;
    let clock = crate::render::InstantClock::default();
    let mut initial = None;
    let mut published = false;
    for frame in 0..8 {
        let high = frame % 2 == 1;
        let scale = middle * if high { 1.1 } else { 0.9 };
        state.set_viewport(0., 0., scale, 1024., 1024., dpr);
        state.render(1000., &clock);
        assert_eq!(state.lod_flags.show_labels, high);
        if frame == 0 {
            let batch = state
                .inflight_metatile
                .as_ref()
                .expect("first slice started")
                .batch();
            let tile = batch.origin();
            let pixels = read_tile(state.textures.get_mut(tile).expect("seeded tile"));
            initial = Some((tile, pixels));
        } else if let Some((tile, old)) = &initial {
            if state
                .textures
                .get_mut(*tile)
                .is_some_and(|surface| read_tile(surface) != *old)
            {
                published = true;
                break;
            }
        }
    }
    assert!(
        published,
        "the same visible batch restarted on every chrome-only threshold crossing"
    );
}

#[test]
fn changed_paint_inputs_cancel_and_restart_an_inflight_metatile() {
    let Some((mut state, _before)) = seeded_production_state() else {
        eprintln!("SKIP: no Metal device");
        return;
    };
    let clock = crate::render::InstantClock::default();
    state.render(1_000.0, &clock);
    assert!(state.inflight_metatile.is_some(), "first slice started");

    assert!(state.modifiers.set_modifier(1, 3.0, 0.0));
    state.render(1_000.0, &clock);
    assert!(
        state.inflight_metatile.is_some(),
        "the changed scene starts a fresh continuation"
    );

    let mut frames_after_restart = 0;
    while state.inflight_metatile.is_some() {
        frames_after_restart += 1;
        assert!(
            frames_after_restart <= 8,
            "restarted job failed to converge"
        );
        state.render(1_000.0, &clock);
    }
    assert_eq!(
        frames_after_restart, 3,
        "a stale 8-root prefix was discarded; the new job drains 8+8+8+4"
    );
}

#[test]
fn two_by_two_metatile_preserves_blur_pixels_and_deduplicates_work() {
    let Some((mut ctx, _anchor)) = crate::platform::metal::offscreen_pair(32, 32) else {
        eprintln!("SKIP: no Metal device");
        return;
    };
    let (pool, relevant) = scene(1, true);
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: (GROUP_W as f32) * TILE_SIZE,
        surface_h: (GROUP_H as f32) * TILE_SIZE,
        ..Viewport::default()
    };
    let modifiers = Modifiers::new();
    let side = TILE_SIZE as i32;
    let mut baseline_scratch = make_surface(&mut ctx, side + 2 * MARGIN, side + 2 * MARGIN);
    let mut metatile_scratch = make_surface(
        &mut ctx,
        GROUP_W as i32 * side + 2 * MARGIN,
        GROUP_H as i32 * side + 2 * MARGIN,
    );
    let mut baseline_outputs = make_tile_surfaces(&mut ctx);
    let mut metatile_outputs = make_tile_surfaces(&mut ctx);

    // Warm both shader/surface paths before recording. Alternate order during
    // measurement to avoid assigning thermal drift to one implementation.
    for _ in 0..3 {
        paint_baseline(
            &mut ctx,
            &mut baseline_scratch,
            &mut baseline_outputs,
            &pool,
            &relevant,
            &viewport,
            &modifiers,
        );
        paint_metatile(
            &mut ctx,
            &mut metatile_scratch,
            &mut metatile_outputs,
            &pool,
            &relevant,
            &viewport,
            &modifiers,
        );
    }

    let mut baseline_samples = Vec::with_capacity(RUNS);
    let mut metatile_samples = Vec::with_capacity(RUNS);
    let mut baseline_metrics = FrameMetrics::default();
    let mut metatile_metrics = FrameMetrics::default();
    for run in 0..RUNS {
        if run % 2 == 0 {
            let a = paint_baseline(
                &mut ctx,
                &mut baseline_scratch,
                &mut baseline_outputs,
                &pool,
                &relevant,
                &viewport,
                &modifiers,
            );
            let b = paint_metatile(
                &mut ctx,
                &mut metatile_scratch,
                &mut metatile_outputs,
                &pool,
                &relevant,
                &viewport,
                &modifiers,
            );
            baseline_samples.push(a.elapsed);
            metatile_samples.push(b.elapsed);
            baseline_metrics = a.metrics;
            metatile_metrics = b.metrics;
        } else {
            let b = paint_metatile(
                &mut ctx,
                &mut metatile_scratch,
                &mut metatile_outputs,
                &pool,
                &relevant,
                &viewport,
                &modifiers,
            );
            let a = paint_baseline(
                &mut ctx,
                &mut baseline_scratch,
                &mut baseline_outputs,
                &pool,
                &relevant,
                &viewport,
                &modifiers,
            );
            baseline_samples.push(a.elapsed);
            metatile_samples.push(b.elapsed);
            baseline_metrics = a.metrics;
            metatile_metrics = b.metrics;
        }
    }

    let mut differing_channels = 0usize;
    let mut max_error = 0u8;
    for (baseline, metatile) in baseline_outputs.iter_mut().zip(metatile_outputs.iter_mut()) {
        let baseline_pixels = read_tile(baseline);
        for (a, b) in baseline_pixels.into_iter().zip(read_tile(metatile)) {
            let error = a.abs_diff(b);
            max_error = max_error.max(error);
            if error > 2 {
                differing_channels += 1;
            }
        }
    }

    let baseline_p50 = percentile(&baseline_samples, 50);
    let baseline_p95 = percentile(&baseline_samples, 95);
    let metatile_p50 = percentile(&metatile_samples, 50);
    let metatile_p95 = percentile(&metatile_samples, 95);
    eprintln!(
        "four tiles: p50={:.3}ms p95={:.3}ms walks={} effects={}; metatile: p50={:.3}ms p95={:.3}ms walks={} effects={}; pixels: max_error={} channels_over_2={}",
        milliseconds(baseline_p50),
        milliseconds(baseline_p95),
        baseline_metrics.paint_walk_nodes,
        baseline_metrics.effect_rebakes,
        milliseconds(metatile_p50),
        milliseconds(metatile_p95),
        metatile_metrics.paint_walk_nodes,
        metatile_metrics.effect_rebakes,
        max_error,
        differing_channels,
    );

    assert_eq!(differing_channels, 0, "metatile changed rendered pixels");
    assert_eq!(
        baseline_metrics.paint_walk_nodes,
        4 * metatile_metrics.paint_walk_nodes
    );
    assert_eq!(
        baseline_metrics.effect_rebakes,
        4 * metatile_metrics.effect_rebakes
    );

    // Keep a deep, bounded breakdown available to the manual `--nocapture`
    // profiler without making wall-clock values part of correctness.
    #[cfg(debug_assertions)]
    {
        let (heavy_pool, heavy_relevant) = scene(28, true);
        crate::diagnostics::set_enabled(true);
        crate::diagnostics::reset();
        let _ = paint_metatile(
            &mut ctx,
            &mut metatile_scratch,
            &mut metatile_outputs,
            &heavy_pool,
            &heavy_relevant,
            &viewport,
            &modifiers,
        );
        let diagnostics = crate::diagnostics::snapshot();
        crate::diagnostics::set_enabled(false);
        for function in [
            crate::diagnostics::functions::Function::TileBleed,
            crate::diagnostics::functions::Function::TileRaster,
            crate::diagnostics::functions::Function::MetatileSlice,
        ] {
            let measurement = diagnostics.functions.functions[function as usize];
            eprintln!(
                "{}: calls={} inclusive={:.3}ms self={:.3}ms max={:.3}ms",
                crate::diagnostics::functions::NAMES[function as usize],
                measurement.calls,
                measurement.inclusive_ns as f64 / 1_000_000.0,
                measurement.self_ns as f64 / 1_000_000.0,
                measurement.max_ns as f64 / 1_000_000.0,
            );
        }
    }
}

#[test]
fn geometric_leaf_blur_keeps_its_authored_radius_across_zoom_and_dpr() {
    use skia_safe::{Color, Matrix};
    let (mut ctx, _anchor) = crate::platform::metal::offscreen_pair(32, 32).expect("Metal device");
    let modifiers = Modifiers::new();
    for kind in [
        crate::scene::shape::Kind::Rect,
        crate::scene::shape::Kind::Ellipse,
    ] {
        for (scale, dpr) in [(0.25, 1.0), (0.5, 1.0), (1.0, 1.0), (1.0, 2.0), (2.0, 2.0)] {
            let viewport = Viewport {
                scale,
                dpr,
                ..Viewport::default()
            };
            let factor = viewport.factor();
            // Identical device geometry isolates the effect's authored sigma
            // from layout, source clipping, resource preparation and LOD.
            let mut pool = ShapesPool::new();
            pool.upsert(Shape {
                id: 1,
                kind: kind.clone(),
                x: 192.0 / factor,
                y: 192.0 / factor,
                w: 128.0 / factor,
                h: 128.0 / factor,
                corner_radius: [12.0 / factor; 4],
                fills: vec![Fill {
                    visible: true,
                    opacity: 1.0,
                    blend_mode: BlendMode::Normal,
                    paint: Paint::Solid { rgba: 0xEF1F49FF },
                }],
                effects: vec![Effect {
                    program: None,
                    kind: EffectKind::Blur,
                    visible: true,
                    blend_mode: BlendMode::Normal,
                    radius: 128.0,
                    rgba: 0,
                    offset: (0.0, 0.0),
                    spread: 0.0,
                }],
                ..Shape::default()
            });
            assert_eq!(
                super::tile_bleed_bucket(&pool, &HashSet::from([1]), factor, &modifiers),
                0,
                "a geometric source does not read surrounding scratch pixels"
            );
            let mut reference = make_surface(&mut ctx, 512, 512);
            reference.canvas().clear(Color::TRANSPARENT);
            crate::render::paint::try_paint_export_root_slice(
                reference.canvas(),
                &pool,
                &modifiers,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                &[1],
                &Matrix::scale((factor, factor)),
                factor,
                None,
            )
            .unwrap();
            for margin in [0, 64, 128] {
                let mut scratch = make_surface(&mut ctx, 512 + 2 * margin, 512 + 2 * margin);
                let mut tiled = make_surface(&mut ctx, 512, 512);
                bake_tile_with_bleed(&mut scratch, &mut tiled, margin, |canvas| {
                    paint_tile(
                        canvas,
                        (0, 0),
                        margin,
                        &pool,
                        &modifiers,
                        &viewport,
                        &EmptyImageProvider,
                        &EmptyInstanceProvider,
                        &EmptyTextLayoutProvider,
                        &crate::render::programs::NoPrograms,
                        LodFlags::default(),
                        false,
                        None,
                    );
                });
                ctx.flush_and_submit().expect("Skia flush");
                let max_error = read_tile(&mut tiled)
                    .into_iter()
                    .zip(read_tile(&mut reference))
                    .map(|(a, b)| a.abs_diff(b))
                    .max()
                    .unwrap();
                eprintln!("BLUR-ZOOM kind={kind:?} scale={scale} dpr={dpr} margin={margin} max_error={max_error}");
                assert!(
                    max_error <= 2,
                    "a geometric blur must not inherit the scratch sampling cap"
                );
            }
        }
    }
}

#[test]
fn large_solid_leaf_blur_keeps_center_coverage_across_zoom() {
    let (mut ctx, _anchor) = crate::platform::metal::offscreen_pair(32, 32).expect("Metal device");
    for layered in [false, true] {
        for radius in [64.0, 128.0, 400.0] {
            let mut coverages = Vec::new();
            for (scale, dpr) in [
                (0.5, 1.0),
                (1.0, 1.0),
                (2.0, 1.0),
                (4.0, 1.0),
                (2.0, 2.0),
                (4.0, 2.0),
                (8.0, 2.0),
            ] {
                let factor = scale * dpr;
                if layered && factor > 8.0 {
                    // The general save-layer source path has a separate GPU
                    // allocation limit above this size; this test pins the
                    // fused path through the extreme case.
                    continue;
                }
                let mut pool = ShapesPool::new();
                let mut fills = vec![Fill {
                    visible: true,
                    opacity: 1.0,
                    blend_mode: BlendMode::Normal,
                    paint: Paint::Solid { rgba: 0xE86B19FF },
                }];
                if layered {
                    // A second transparent fill forces the source-compositing
                    // route without changing the visible source pixels.
                    fills.push(Fill {
                        visible: true,
                        opacity: 0.0,
                        blend_mode: BlendMode::Normal,
                        paint: Paint::Solid { rgba: 0xE86B19FF },
                    });
                }
                pool.upsert(Shape {
                    id: 1,
                    x: 256.0 / factor - 50.0,
                    y: 256.0 / factor - 50.0,
                    w: 100.0,
                    h: 100.0,
                    fills,
                    effects: vec![Effect {
                        program: None,
                        kind: EffectKind::Blur,
                        visible: true,
                        blend_mode: BlendMode::Normal,
                        radius,
                        rgba: 0,
                        offset: (0.0, 0.0),
                        spread: 0.0,
                    }],
                    ..Shape::default()
                });
                let viewport = Viewport {
                    scale,
                    dpr,
                    ..Viewport::default()
                };
                let mut tile = make_surface(&mut ctx, 512, 512);
                paint_tile(
                    tile.canvas(),
                    (0, 0),
                    0,
                    &pool,
                    &Modifiers::new(),
                    &viewport,
                    &EmptyImageProvider,
                    &EmptyInstanceProvider,
                    &EmptyTextLayoutProvider,
                    &crate::render::programs::NoPrograms,
                    LodFlags::default(),
                    false,
                    None,
                );
                ctx.flush_and_submit().expect("Skia flush");
                let pixels = read_tile(&mut tile);
                coverages.push(pixels[(256 * 512 + 256) * 4 + 3]);
            }
            assert!(
                coverages.iter().all(|alpha| alpha.abs_diff(coverages[0]) <= 3),
                "one authored blur should have stable center coverage across zoom: layered={layered} radius={radius} {coverages:?}"
            );
        }
    }
}

#[test]
fn large_solid_leaf_blur_has_no_tile_seam() {
    use skia_safe::{Color, Matrix};
    let (mut ctx, _anchor) = crate::platform::metal::offscreen_pair(32, 32).expect("Metal device");
    let scale = 16.0;
    let mut pool = ShapesPool::new();
    pool.upsert(Shape {
        id: 1,
        x: 512.0 / scale - 25.0,
        y: 256.0 / scale - 25.0,
        w: 50.0,
        h: 50.0,
        fills: vec![Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: BlendMode::Normal,
            paint: Paint::Solid { rgba: 0xE86B19FF },
        }],
        effects: vec![Effect {
            program: None,
            kind: EffectKind::Blur,
            visible: true,
            blend_mode: BlendMode::Normal,
            radius: 400.0,
            rgba: 0,
            offset: (0.0, 0.0),
            spread: 0.0,
        }],
        ..Shape::default()
    });
    let viewport = Viewport {
        scale,
        dpr: 1.0,
        ..Viewport::default()
    };
    let mut edges = Vec::new();
    let mut tile_pixels = Vec::new();
    for col in [0, 1] {
        let mut tile = make_surface(&mut ctx, 512, 512);
        paint_tile(
            tile.canvas(),
            (col, 0),
            0,
            &pool,
            &Modifiers::new(),
            &viewport,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            LodFlags::default(),
            false,
            None,
        );
        ctx.flush_and_submit().expect("Skia flush");
        let pixels = read_tile(&mut tile);
        let x = if col == 0 { 511 } else { 0 };
        edges.push(pixels[(256 * 512 + x) * 4 + 3]);
        tile_pixels.push(pixels);
    }
    assert!(edges[0].abs_diff(edges[1]) <= 1, "blur seam: {edges:?}");
    let mut reference = make_surface(&mut ctx, 1024, 512);
    reference.canvas().clear(Color::TRANSPARENT);
    crate::render::paint::try_paint_export_root_slice(
        reference.canvas(),
        &pool,
        &Modifiers::new(),
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        &[1],
        &Matrix::scale((scale, scale)),
        scale,
        None,
    )
    .unwrap();
    ctx.flush_and_submit().expect("Skia flush");
    let mut expected = vec![0; 1024 * 512 * 4];
    let info = ImageInfo::new((1024, 512), ColorType::RGBA8888, AlphaType::Premul, None);
    assert!(reference.read_pixels(&info, &mut expected, 1024 * 4, (0, 0)));
    let mut peak = 0;
    for (col, pixels) in tile_pixels.iter().enumerate() {
        for y in 0..512 {
            for x in 0..512 {
                let local = (y * 512 + x) * 4;
                let global = (y * 1024 + col * 512 + x) * 4;
                peak = peak.max(pixels[local + 3].abs_diff(expected[global + 3]));
            }
        }
    }
    assert!(
        peak <= 2,
        "tile blur differs from one-surface reference: peak={peak}"
    );
}

#[test]
fn background_blur_tile_matches_uncapped_export_across_zoom() {
    use skia_safe::{Color, Matrix};
    let (mut ctx, _anchor) = crate::platform::metal::offscreen_pair(32, 32).expect("Metal device");
    let modifiers = Modifiers::new();
    for radius in [8.0, 40.0, 80.0] {
        for scale in [1.0, 4.0] {
            let mut pool = ShapesPool::new();
            let background = |id, x, w, rgba| Shape {
                id,
                x,
                w,
                h: 2048.0 / scale,
                fills: vec![Fill {
                    visible: true,
                    opacity: 1.0,
                    blend_mode: BlendMode::Normal,
                    paint: Paint::Solid { rgba },
                }],
                ..Shape::default()
            };
            pool.upsert(background(1, 0.0, 768.0 / scale, 0x0000FFFF));
            pool.upsert(background(2, 768.0 / scale, 1280.0 / scale, 0xFF0000FF));
            pool.upsert(Shape {
                id: 3,
                x: 640.0 / scale,
                y: 640.0 / scale,
                w: 256.0 / scale,
                h: 256.0 / scale,
                fills: vec![Fill {
                    visible: true,
                    opacity: 1.0,
                    blend_mode: BlendMode::Normal,
                    paint: Paint::Solid { rgba: 0xFFFFFF80 },
                }],
                effects: vec![Effect {
                    program: None,
                    kind: EffectKind::BackgroundBlur,
                    visible: true,
                    blend_mode: BlendMode::Normal,
                    radius,
                    rgba: 0,
                    offset: (0.0, 0.0),
                    spread: 0.0,
                }],
                ..Shape::default()
            });
            let viewport = Viewport {
                scale,
                dpr: 1.0,
                ..Viewport::default()
            };
            let mut reference = make_surface(&mut ctx, 2048, 2048);
            reference.canvas().clear(Color::TRANSPARENT);
            crate::render::paint::try_paint_export_root_slice(
                reference.canvas(),
                &pool,
                &modifiers,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                &[1, 2, 3],
                &Matrix::scale((scale, scale)),
                scale,
                None,
            )
            .unwrap();
            let margin =
                super::tile_bleed_bucket(&pool, &HashSet::from([1, 2, 3]), scale, &modifiers);
            let mut scratch = make_surface(&mut ctx, 512 + margin * 2, 512 + margin * 2);
            let mut tiled = make_surface(&mut ctx, 512, 512);
            bake_tile_with_bleed(&mut scratch, &mut tiled, margin, |canvas| {
                paint_tile(
                    canvas,
                    (1, 1),
                    margin,
                    &pool,
                    &modifiers,
                    &viewport,
                    &EmptyImageProvider,
                    &EmptyInstanceProvider,
                    &EmptyTextLayoutProvider,
                    &crate::render::programs::NoPrograms,
                    LodFlags::default(),
                    false,
                    None,
                );
            });
            ctx.flush_and_submit().expect("Skia flush");
            let a = read_tile(&mut tiled);
            let mut b = vec![0; 512 * 512 * 4];
            let info = ImageInfo::new((512, 512), ColorType::RGBA8888, AlphaType::Premul, None);
            assert!(reference.read_pixels(&info, &mut b, 512 * 4, (512, 512)));
            let peak = a.iter().zip(&b).map(|(a, b)| a.abs_diff(*b)).max().unwrap();
            assert!(
                peak <= 1,
                "background blur must keep its authored radius at zoom {scale} (radius {radius}, bleed {margin}, max channel error {peak})"
            );
        }
    }
}

#[test]
fn nested_background_blur_tile_matches_ordered_export() {
    use skia_safe::{Color, Matrix};

    let (mut ctx, _anchor) = crate::platform::metal::offscreen_pair(32, 32).expect("Metal device");
    let mut pool = ShapesPool::new();
    let fill = |rgba| {
        vec![Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: BlendMode::Normal,
            paint: Paint::Solid { rgba },
        }]
    };
    pool.upsert(Shape {
        id: 1,
        w: 480.0,
        h: 1024.0,
        fills: fill(0x123CC8FF),
        ..Shape::default()
    });
    pool.upsert(Shape {
        id: 2,
        x: 480.0,
        w: 544.0,
        h: 1024.0,
        fills: fill(0xE68C1EFF),
        ..Shape::default()
    });
    pool.upsert(Shape {
        id: 3,
        kind: crate::scene::shape::Kind::Frame,
        w: 1024.0,
        h: 1024.0,
        clip_content: true,
        opacity: 0.7,
        ..Shape::default()
    });
    pool.upsert(Shape {
        id: 4,
        parent: 3,
        x: 470.0,
        y: 544.0,
        w: 40.0,
        h: 80.0,
        fills: fill(0xFF0000FF),
        ..Shape::default()
    });
    pool.upsert(Shape {
        id: 5,
        parent: 3,
        x: 490.0,
        y: 544.0,
        w: 80.0,
        h: 80.0,
        fills: fill(0xFFFFFF33),
        effects: vec![Effect {
            program: None,
            kind: EffectKind::BackgroundBlur,
            visible: true,
            blend_mode: BlendMode::Normal,
            radius: 20.0,
            rgba: 0,
            offset: (0.0, 0.0),
            spread: 0.0,
        }],
        ..Shape::default()
    });
    pool.upsert(Shape {
        id: 6,
        parent: 3,
        x: 580.0,
        y: 544.0,
        w: 40.0,
        h: 80.0,
        fills: fill(0x00FF00FF),
        ..Shape::default()
    });

    let modifiers = Modifiers::new();
    let mut reference = make_surface(&mut ctx, 1024, 1024);
    reference.canvas().clear(Color::TRANSPARENT);
    crate::render::paint::try_paint_export_root_slice(
        reference.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        &[1, 2, 3],
        &Matrix::new_identity(),
        1.0,
        None,
    )
    .unwrap();
    let margin =
        super::tile_bleed_bucket(&pool, &HashSet::from([1, 2, 3, 4, 5, 6]), 1.0, &modifiers);
    let mut scratch = make_surface(&mut ctx, 512 + margin * 2, 512 + margin * 2);
    let mut tiled = make_surface(&mut ctx, 512, 512);
    bake_tile_with_bleed(&mut scratch, &mut tiled, margin, |canvas| {
        paint_tile(
            canvas,
            (1, 1),
            margin,
            &pool,
            &modifiers,
            &Viewport::default(),
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            LodFlags::default(),
            false,
            None,
        );
    });
    ctx.flush_and_submit().expect("Skia flush");
    let actual = read_tile(&mut tiled);
    let info = ImageInfo::new((512, 512), ColorType::RGBA8888, AlphaType::Premul, None);
    let mut expected = vec![0; 512 * 512 * 4];
    assert!(reference.read_pixels(&info, &mut expected, 512 * 4, (512, 512)));
    let max_error = actual
        .iter()
        .zip(&expected)
        .map(|(a, b)| a.abs_diff(*b))
        .max()
        .unwrap();
    assert!(
        max_error <= 1,
        "nested backdrop blur must preserve ordered group pixels across a tile edge (margin {margin}, max channel error {max_error})"
    );
}

#[test]
fn stacked_layer_blurs_match_uncapped_export_across_zoom() {
    use skia_safe::{Color, Matrix};
    let (mut ctx, _anchor) = crate::platform::metal::offscreen_pair(32, 32).expect("Metal device");
    let modifiers = Modifiers::new();
    for scale in [1.0, 4.0] {
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 1,
            x: 640.0 / scale,
            y: 640.0 / scale,
            w: 256.0 / scale,
            h: 256.0 / scale,
            fills: vec![Fill {
                visible: true,
                opacity: 1.0,
                blend_mode: BlendMode::Normal,
                paint: Paint::Solid { rgba: 0x2244EEFF },
            }],
            effects: (0..2)
                .map(|_| Effect {
                    program: None,
                    kind: EffectKind::Blur,
                    visible: true,
                    blend_mode: BlendMode::Normal,
                    radius: 40.0,
                    rgba: 0,
                    offset: (0.0, 0.0),
                    spread: 0.0,
                })
                .collect(),
            ..Shape::default()
        });
        let mut reference = make_surface(&mut ctx, 2048, 2048);
        reference.canvas().clear(Color::TRANSPARENT);
        crate::render::paint::try_paint_export_root_slice(
            reference.canvas(),
            &pool,
            &modifiers,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            &[1],
            &Matrix::scale((scale, scale)),
            scale,
            None,
        )
        .unwrap();
        let margin = super::tile_bleed_bucket(&pool, &HashSet::from([1]), scale, &modifiers);
        let mut scratch = make_surface(&mut ctx, 512 + margin * 2, 512 + margin * 2);
        let mut tiled = make_surface(&mut ctx, 512, 512);
        bake_tile_with_bleed(&mut scratch, &mut tiled, margin, |canvas| {
            paint_tile(
                canvas,
                (1, 1),
                margin,
                &pool,
                &modifiers,
                &Viewport {
                    scale,
                    dpr: 1.0,
                    ..Viewport::default()
                },
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                LodFlags::default(),
                false,
                None,
            );
        });
        ctx.flush_and_submit().expect("Skia flush");
        let mut reference_pixels = vec![0; 512 * 512 * 4];
        let info = ImageInfo::new((512, 512), ColorType::RGBA8888, AlphaType::Premul, None);
        assert!(reference.read_pixels(&info, &mut reference_pixels, 512 * 4, (512, 512)));
        let peak = read_tile(&mut tiled)
            .iter()
            .zip(&reference_pixels)
            .map(|(tile, export)| tile.abs_diff(*export))
            .max()
            .unwrap();
        assert!(
            peak <= 1,
            "stacked blur changed at zoom {scale} (bleed {margin}, max channel error {peak})"
        );
    }
}

#[test]
fn geometric_blur_does_not_remove_sampling_support_of_other_filters() {
    use crate::scene::shape::Kind;
    let blur = Effect {
        program: None,
        kind: EffectKind::Blur,
        visible: true,
        blend_mode: BlendMode::Normal,
        radius: 8.0,
        rgba: 0,
        offset: (0.0, 0.0),
        spread: 0.0,
    };
    let fill = Fill {
        visible: true,
        opacity: 1.0,
        blend_mode: BlendMode::Normal,
        paint: Paint::Solid { rgba: 0xEF1F49FF },
    };
    let mut pool = ShapesPool::new();
    pool.upsert(Shape {
        id: 1,
        kind: Kind::Frame,
        effects: vec![blur.clone()],
        ..Shape::default()
    });
    pool.upsert(Shape {
        id: 2,
        parent: 1,
        fills: vec![fill.clone()],
        effects: vec![Effect {
            radius: 128.0,
            ..blur.clone()
        }],
        ..Shape::default()
    });
    let modifiers = Modifiers::new();
    assert_eq!(
        super::tile_bleed_bucket(&pool, &HashSet::from([1, 2]), 1.0, &modifiers),
        64,
        "the ancestor's image filter still needs neighboring input pixels"
    );
    let mut leaf = pool.get(2).unwrap().clone();
    leaf.parent = ROOT_PARENT;
    leaf.effects = vec![
        blur.clone(),
        Effect {
            kind: EffectKind::BackgroundBlur,
            ..blur.clone()
        },
    ];
    pool.upsert(leaf.clone());
    assert_eq!(
        super::tile_bleed_bucket(&pool, &HashSet::from([2]), 1.0, &modifiers),
        64,
        "a backdrop prevents fusion and retains its sampling support"
    );
    leaf.effects = vec![blur];
    leaf.fills = vec![gradient_fill(1)];
    pool.upsert(leaf);
    assert_eq!(
        super::tile_bleed_bucket(&pool, &HashSet::from([2]), 1.0, &modifiers),
        64,
        "gradient colors are image-filtered, not geometric mask-filtered"
    );
}

#[test]
#[ignore = "manual paired native geometric blur scratch versus direct-tile timing"]
fn reports_geometric_blur_scratch_removal_cost() {
    use skia_safe::Color;
    let (mut ctx, _anchor) = crate::platform::metal::offscreen_pair(32, 32).expect("Metal device");
    let modifiers = Modifiers::new();
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        ..Viewport::default()
    };
    for count in [1_usize, 2, 100, 10_000] {
        let mut pool = ShapesPool::new();
        let columns = (count as f32).sqrt().ceil() as usize;
        let cell = 480.0 / columns as f32;
        for index in 0..count {
            pool.upsert(Shape {
                id: index as u32 + 1,
                x: 16.0 + (index % columns) as f32 * cell,
                y: 16.0 + (index / columns) as f32 * cell,
                w: cell * 0.5,
                h: cell * 0.5,
                fills: vec![Fill {
                    visible: true,
                    opacity: 1.0,
                    blend_mode: BlendMode::Normal,
                    paint: Paint::Solid { rgba: 0xEF1F49C0 },
                }],
                effects: vec![Effect {
                    program: None,
                    kind: EffectKind::Blur,
                    visible: true,
                    blend_mode: BlendMode::Normal,
                    radius: 8.0,
                    rgba: 0,
                    offset: (0.0, 0.0),
                    spread: 0.0,
                }],
                ..Shape::default()
            });
        }
        let relevant = (1..=count as u32).collect();
        let mut scratch = make_surface(&mut ctx, 512 + 2 * MARGIN, 512 + 2 * MARGIN);
        let mut old = make_surface(&mut ctx, 512, 512);
        let mut direct = make_surface(&mut ctx, 512, 512);
        let mut samples = [Vec::new(), Vec::new()];
        for round in 0..15 {
            for variant in if round % 2 == 0 { [0, 1] } else { [1, 0] } {
                let start = Instant::now();
                if variant == 0 {
                    bake_tile_with_bleed(&mut scratch, &mut old, MARGIN, |canvas| {
                        paint_tile(
                            canvas,
                            (0, 0),
                            MARGIN,
                            &pool,
                            &modifiers,
                            &viewport,
                            &EmptyImageProvider,
                            &EmptyInstanceProvider,
                            &EmptyTextLayoutProvider,
                            &crate::render::programs::NoPrograms,
                            LodFlags::default(),
                            false,
                            Some(&relevant),
                        );
                    });
                } else {
                    direct.canvas().clear(Color::TRANSPARENT);
                    paint_tile(
                        direct.canvas(),
                        (0, 0),
                        0,
                        &pool,
                        &modifiers,
                        &viewport,
                        &EmptyImageProvider,
                        &EmptyInstanceProvider,
                        &EmptyTextLayoutProvider,
                        &crate::render::programs::NoPrograms,
                        LodFlags::default(),
                        false,
                        Some(&relevant),
                    );
                }
                ctx.flush_and_submit().expect("Skia flush");
                force_completion(if variant == 0 { &mut old } else { &mut direct });
                if round >= 3 {
                    samples[variant].push(start.elapsed());
                }
            }
        }
        let max_error = read_tile(&mut old)
            .into_iter()
            .zip(read_tile(&mut direct))
            .map(|(a, b)| a.abs_diff(b))
            .max()
            .unwrap();
        assert!(
            max_error <= 2,
            "removing unused input margins changed output pixels"
        );
        eprintln!("GEOMETRIC-BLUR count={count} scratch_p50={:.3}ms direct_p50={:.3}ms scratch_p95={:.3}ms direct_p95={:.3}ms max_error={max_error}",
            milliseconds(percentile(&samples[0],50)), milliseconds(percentile(&samples[1],50)),
            milliseconds(percentile(&samples[0],95)), milliseconds(percentile(&samples[1],95)));
    }
}

#[test]
#[ignore = "manual visual fixtures for the frozen geometric blur sampling-cap regression"]
fn writes_geometric_blur_zoom_comparison() {
    use skia_safe::Color;
    let directory = std::path::PathBuf::from(
        std::env::var("CRYSTAL_BLUR_ZOOM_REFERENCE_DIR")
            .expect("explicit fixture output directory"),
    );
    std::fs::create_dir_all(&directory).unwrap();
    let (mut ctx, _anchor) = crate::platform::metal::offscreen_pair(32, 32).expect("Metal device");
    let modifiers = Modifiers::new();
    for factor in [0.5_f32, 1.0, 2.0] {
        let mut pool = ShapesPool::new();
        let original = Shape {
            id: 1,
            x: 192.0 / factor,
            y: 192.0 / factor,
            w: 128.0 / factor,
            h: 128.0 / factor,
            corner_radius: [12.0 / factor; 4],
            fills: vec![Fill {
                visible: true,
                opacity: 1.0,
                blend_mode: BlendMode::Normal,
                paint: Paint::Solid { rgba: 0xEF1F49FF },
            }],
            effects: vec![Effect {
                program: None,
                kind: EffectKind::Blur,
                visible: true,
                blend_mode: BlendMode::Normal,
                radius: 128.0,
                rgba: 0,
                offset: (0.0, 0.0),
                spread: 0.0,
            }],
            ..Shape::default()
        };
        for mode in ["before", "after"] {
            let mut shape = original.clone();
            if mode == "before" {
                // Frozen old renderer rule; geometry and all other inputs stay
                // identical. It limited device sigma to MARGIN/3 during painting.
                shape.effects[0].radius = shape.effects[0]
                    .radius
                    .min(2.0 * MARGIN as f32 / 3.0 / factor);
            }
            pool.upsert(shape);
            let viewport = Viewport {
                scale: factor,
                dpr: 1.0,
                ..Viewport::default()
            };
            let mut target = make_surface(&mut ctx, 512, 512);
            target.canvas().clear(Color::TRANSPARENT);
            paint_tile(
                target.canvas(),
                (0, 0),
                0,
                &pool,
                &modifiers,
                &viewport,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                LodFlags::default(),
                false,
                None,
            );
            ctx.flush_and_submit().expect("Skia flush");
            let png = target
                .image_snapshot()
                .encode(Some(&mut ctx), skia_safe::EncodedImageFormat::PNG, None)
                .unwrap();
            std::fs::write(
                directory.join(format!("zoom-{factor}-{mode}.png")),
                png.as_bytes(),
            )
            .unwrap();
        }
    }
}

#[test]
fn native_filter_continuation_publishes_only_complete_tiles_and_cancels_stale_sources() {
    let (mut state, before) =
        seeded_production_state_with_effects(true).expect("native test needs Metal");
    let clock = crate::render::InstantClock::default();
    state.render(1_000.0, &clock);
    assert!(
        state
            .inflight_metatile
            .as_ref()
            .is_some_and(|job| job.owns_scratch()),
        "large native sources must use owned continuation"
    );
    for (&tile, expected) in TILES.iter().zip(&before) {
        assert_eq!(
            read_tile(state.textures.get_mut(tile).unwrap()),
            *expected,
            "partial source must not publish"
        );
    }
    // Go through the public delta owner: direct pool mutation deliberately does
    // not advance content_epoch and is not an application input boundary.
    use crate::delta::generated_layout_v2::*;
    let mut core = vec![0; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&1u32.to_le_bytes());
    core[OFFSET_KIND] = KIND_FRAME;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE | CORE_FLAG_CLIP_CONTENT;
    core[OFFSET_BLENDMODE] = BLEND_PASS_THROUGH;
    for (offset, value) in [
        (OFFSET_X, 37.375f32),
        (OFFSET_W, 1024.0),
        (OFFSET_H, 1024.0),
        (OFFSET_OPACITY, 1.0),
    ] {
        core[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
    }
    let mut change = DELTA_MAGIC_BYTES.to_vec();
    change.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    change.extend_from_slice(&1u32.to_le_bytes());
    change.extend_from_slice(&0u16.to_le_bytes());
    change.extend_from_slice(&[OP_UPSERT, 0, 0, 0]);
    change.extend_from_slice(&(UPSERT_CORE_SIZE as u32).to_le_bytes());
    change.extend(core);
    assert_eq!(state.apply_deltas(&change), 0);
    for turn in 0..64 {
        let result = state.render(1_000.0, &clock);
        let _ = read_tile(state.textures.get_mut((0, 0)).unwrap());
        if result == crate::render::FrameType::Full && state.inflight_metatile.is_none() {
            break;
        }

        assert!(turn < 63, "native continuation must drain");
    }
    let (mut reference, _) = seeded_production_state_with_effects(true).unwrap();
    assert_eq!(reference.apply_deltas(&change), 0);
    assert_eq!(
        state.pool.children_of(1),
        reference.pool.children_of(1),
        "paired states must preserve authored order"
    );
    for turn in 0..64 {
        let result = reference.render(1_000.0, &clock);
        let _ = read_tile(reference.textures.get_mut((0, 0)).unwrap());
        if result == crate::render::FrameType::Full && reference.inflight_metatile.is_none() {
            break;
        }
        assert!(turn < 63);
    }
    for tile in TILES {
        let a = read_tile(state.textures.get_mut(tile).unwrap());
        let b = read_tile(reference.textures.get_mut(tile).unwrap());
        let max = a.iter().zip(&b).map(|(a, b)| a.abs_diff(*b)).max().unwrap();
        let changed = a.iter().zip(&b).filter(|(a, b)| a != b).count();
        assert_eq!(
            max, 0,
            "stale filter prefix leaked into tile {tile:?}: changed channels={changed}"
        );
    }
}

#[test]
fn native_gaussian_tile_and_metatile_have_the_same_filter_phase() {
    let mut metal = crate::platform::metal::make_context().unwrap();
    let mut executor = crate::platform::metal::gaussian::GaussianExecutor::new(
        metal.queue.clone(),
        crate::budget::VramBudget::desktop(),
    )
    .unwrap();
    let (pool, relevant) = scene_in_passthrough_frame(2);
    let plan = RegionPaintPlan::new(&relevant, &pool);
    let modifiers = Modifiers::new();
    for factor in [0.5, 1.0, 2.0] {
        let viewport = Viewport {
            scale: factor,
            ..Viewport::default()
        };
        let mut group = make_surface(&mut metal.skia, 1024 + 2 * MARGIN, 1024 + 2 * MARGIN);
        prepare_region_with_bleed(&mut group, MARGIN, true);
        let mut next = 0;
        while next < plan.unit_count() {
            crate::render::effects::executor::EffectExecutor::begin_frame(&mut executor);
            next = crate::render::paint::paint_region_root_slice_with_effects(
                group.canvas(),
                (0, 0),
                2,
                2,
                MARGIN,
                &pool,
                &modifiers,
                &viewport,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                LodFlags::default(),
                false,
                Some(&plan),
                next..plan.unit_count(),
                u32::MAX,
                false,
                &mut metal.skia,
                &mut executor,
            );
            force_completion(&mut group);
        }
        let mut expected = make_surface(&mut metal.skia, 512, 512);
        copy_region_with_bleed(&mut group, MARGIN, 2, 2, |x, y, image, src| {
            if x == 0 && y == 0 {
                crate::render::bleed::copy_bleed_cell(image, src, &mut expected);
            }
        });
        let mut single = make_surface(&mut metal.skia, 512 + 2 * MARGIN, 512 + 2 * MARGIN);
        prepare_region_with_bleed(&mut single, MARGIN, true);
        let mut next = 0;
        while next < plan.unit_count() {
            crate::render::effects::executor::EffectExecutor::begin_frame(&mut executor);
            next = crate::render::paint::paint_region_root_slice_with_effects(
                single.canvas(),
                (0, 0),
                1,
                1,
                MARGIN,
                &pool,
                &modifiers,
                &viewport,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                LodFlags::default(),
                false,
                Some(&plan),
                next..plan.unit_count(),
                u32::MAX,
                false,
                &mut metal.skia,
                &mut executor,
            );
            force_completion(&mut single);
        }
        let mut actual = make_surface(&mut metal.skia, 512, 512);
        crate::render::bleed::copy_bleed_cell(
            &single.image_snapshot(),
            Rect::from_xywh(MARGIN as f32, MARGIN as f32, 512.0, 512.0),
            &mut actual,
        );
        let a = read_tile(&mut actual);
        let b = read_tile(&mut expected);
        let max = a.iter().zip(&b).map(|(a, b)| a.abs_diff(*b)).max().unwrap();
        assert!(
            max <= 1,
            "native filter changes between 1x1 and 2x2, factor={factor} max={max}"
        );
    }
}
