//! Materialize native geometry and execute the retained replay command span.

use skia_safe::{Canvas, M44};

use super::{walk, PaintPass, Program, ReplayBody, ScopeLayers};
use crate::render::paint::{cull::BloodBounds, telemetry::tracked_save_layer};
use crate::scratch::scratch_pool;

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct ReplayNode {
    end: u64,
    bounds: BloodBounds,
    reveal_opacity: f32,
    reveal_clip: f32,
    height: f32,
    body: u8,
    has_children: bool,
    subpixel: bool,
    fallback: bool,
    clips: bool,
    has_group: bool,
    captures_source: bool,
    fused_blur: bool,
    shadows: bool,
    slice: bool,
    outline: bool,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Decision {
    height: f32,
    body: u8,
    saved: bool,
    faded: bool,
    open_group: bool,
    open_blur: bool,
    clip: bool,
    reinstall_matrix: bool,
    over_shadow: bool,
    outline: bool,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Step {
    index: u64,
    op: u8,
}

scratch_pool!(REPLAY_NODES: Vec<ReplayNode>);
scratch_pool!(REPLAY_STEPS: Vec<Step>);
scratch_pool!(REPLAY_DECISIONS: Vec<Decision>);

unsafe extern "C" {
    fn crystal_paint_retained_plan(
        nodes: *const ReplayNode,
        nodes_len: usize,
        tile: *const BloodBounds,
        exits: *mut usize,
        exits_len: usize,
        decisions: *mut Decision,
        decisions_len: usize,
        steps: *mut Step,
        steps_len: usize,
    ) -> u64;
}

pub(super) fn paint(program: &mut Program, canvas: &Canvas, pass: &PaintPass, delta: (f32, f32)) {
    let count = program.nodes.len();
    let viewport_ctm = canvas.local_to_device();
    let mut nodes = REPLAY_NODES.acquire();
    nodes.resize(count, ReplayNode::default());
    prepare_geometry(program, pass, delta, &viewport_ctm, &mut nodes);

    program.exits.resize(count, 0);
    let mut decisions = REPLAY_DECISIONS.acquire();
    decisions.resize(count, Decision::default());
    let mut steps = REPLAY_STEPS.acquire();
    steps.resize(
        count.checked_mul(2).expect("retained replay capacity"),
        Step::default(),
    );
    // SAFETY: all initialized spans are disjoint and live for this synchronous call.
    let written = crate::blood::checked(|| unsafe {
        crystal_paint_retained_plan(
            nodes.as_ptr(),
            nodes.len(),
            &pass.tile_world.into(),
            program.exits.as_mut_ptr(),
            program.exits.len(),
            decisions.as_mut_ptr(),
            decisions.len(),
            steps.as_mut_ptr(),
            steps.len(),
        )
    });
    program.exits.clear();

    for step in &steps[..written as usize] {
        let index = step.index as usize;
        match step.op {
            0 => enter(
                program,
                canvas,
                pass,
                index,
                decisions[index],
                nodes[index].reveal_opacity,
            ),
            1 => exit(program, canvas, pass, index, decisions[index]),
            2 => program.paint_fallback(canvas, pass, index, &viewport_ctm),
            3 => crate::metrics::bump_paint_walk_nodes(),
            _ => unreachable!("retained replay command"),
        }
    }
}

fn prepare_geometry(
    program: &mut Program,
    pass: &PaintPass,
    delta: (f32, f32),
    viewport_ctm: &M44,
    facts: &mut [ReplayNode],
) {
    let mut index = 0;
    while index < program.nodes.len() {
        let node = &program.nodes[index];
        let reveal = pass.scene_reveals.and_then(|plan| plan.nodes.get(&node.id));
        let row = &mut facts[index];
        row.end = node.end as u64;
        row.has_children = node.has_children;
        row.subpixel = node.subpixel;
        row.fallback = node.fallback;
        row.reveal_opacity = reveal.map_or(1.0, |reveal| reveal.opacity);
        row.reveal_clip = reveal.map_or(1.0, |reveal| reveal.clip);
        // These ranges never require a native matrix. Blood still owns the
        // replay outcome, including whether to count the node as visited.
        if node.subpixel || node.fallback || row.reveal_opacity <= 0.0 {
            index = node.end + 1;
            continue;
        }
        let (parent_world, parent_ctm) = program.parent_matrices(node, viewport_ctm);
        let mut eff = node.eff;
        let local = if node.selected {
            eff.x += delta.0;
            eff.y += delta.1;
            super::local_matrix(&eff)
        } else {
            node.base
        };
        let world = parent_world * local;
        let scope = node.scope.as_ref().expect("compiled scope");
        row.bounds = world.map_rect(scope.body_rect).0.into();
        row.height = eff.h;
        row.body = match node.body.replay_body() {
            ReplayBody::Empty => 0,
            ReplayBody::Fills => 1,
            ReplayBody::Picture => 2,
            ReplayBody::Live => 3,
            ReplayBody::None => unreachable!("stored replay body"),
        };
        row.clips = scope.clips;
        row.has_group = scope.group_paint.is_some();
        row.captures_source = scope.captures_source;
        row.fused_blur = scope.fused_blur.is_some();
        row.shadows = scope.shadows_visible;
        row.slice = matches!(node.kind, crate::scene::shape::Kind::Slice);
        row.outline = scope.component_set_outline;
        let runtime = &mut program.runtime[index];
        runtime.world = world;
        runtime.ctm = &parent_ctm * &skia_safe::M44::from(local);
        runtime.eff = Some(eff);
        index += 1;
    }
}

fn enter(
    program: &mut Program,
    canvas: &Canvas,
    pass: &PaintPass,
    index: usize,
    op: Decision,
    fade: f32,
) {
    crate::metrics::bump_paint_walk_nodes();
    let node = &program.nodes[index];
    let runtime = &mut program.runtime[index];
    let scope = node.scope.as_ref().expect("compiled scope");
    canvas.set_matrix(&runtime.ctm);
    if op.saved {
        canvas.save();
    }
    if op.faded {
        walk::begin_reveal_opacity(canvas, fade);
    }
    if op.open_group {
        tracked_save_layer(
            canvas,
            scope.group_paint.as_ref().expect("retained group paint"),
        );
    }
    let eff = runtime.eff.as_mut().expect("native replay geometry");
    eff.h = op.height;
    let blur_layers = if op.open_blur {
        pass.pool
            .get(node.id)
            .map_or(0, |shape| scope.push_scope_blur(canvas, pass, shape, eff))
    } else {
        0
    };
    runtime.layers = ScopeLayers::record_blurs(blur_layers);
    runtime.saved = op.saved;
    runtime.reveal_opacity_layer = op.faded;
    runtime.intersects = op.body != 0;
    let body = match op.body {
        0 => ReplayBody::None,
        1 => ReplayBody::Empty,
        2 => ReplayBody::Fills,
        3 => ReplayBody::Picture,
        4 => ReplayBody::Live,
        _ => unreachable!("retained paint route"),
    };
    program.draw_replay_body(canvas, pass, index, body);
    if op.clip {
        scope.clip_children(canvas);
    }
}

fn exit(program: &Program, canvas: &Canvas, pass: &PaintPass, index: usize, op: Decision) {
    let node = &program.nodes[index];
    let runtime = &program.runtime[index];
    let scope = node.scope.as_ref().expect("compiled scope");
    let eff = runtime.eff.as_ref().expect("live effective local");
    if op.reinstall_matrix {
        canvas.set_matrix(&runtime.ctm);
    }
    debug_assert!(!(op.over_shadow || op.outline) || runtime.intersects);
    if op.over_shadow {
        if let Some(shape) = pass.pool.get(node.id) {
            scope.draw_scope_shadows(canvas, shape, eff);
        }
    }
    if op.outline {
        scope.draw_scope_outline(canvas, eff);
    }
    for _ in 0..runtime.layers.blur_layers {
        canvas.restore();
    }
    if op.open_group {
        canvas.restore();
    }
    if runtime.reveal_opacity_layer {
        canvas.restore();
    }
    if runtime.saved {
        canvas.restore();
    }
}
