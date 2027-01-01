//! Synchronous Skia and scene-storage callbacks for the Blood paint walk.

use super::{
    enter_node, is_subpixel_leaf, ActivePath, NodeScope, OpenNode, PaintNode, PaintPass,
    PaintWalkError, RootPaintScope, ScopeLayers,
};
use crate::blood::CallbackHost;
use crate::scene::{
    modifiers::EffectiveLocal,
    shape::{Kind, Shape},
};
use skia_safe::{Canvas, Paint};

#[repr(u8)]
#[derive(Default)]
enum Entered {
    #[default]
    Abort,
    Skip,
    Leaf,
    Parent,
    Cycle,
    ResourceLimit,
    NoFrameStorage,
}

#[repr(u8)]
#[derive(Default)]
enum Child {
    #[default]
    End,
    Culled,
    Ready,
}

unsafe extern "C" {
    fn crystal_paint_walk(host: u64, base_depth: u64) -> u8;
}

struct WalkHost<'call, 'scene> {
    canvas: &'call Canvas,
    pass: &'call PaintPass<'scene>,
    active: &'call mut ActivePath,
    next: Option<PaintNode<'scene>>,
    frames: Vec<OpenNode<'scene>>,
    temporary: Option<OpenNode<'scene>>,
    composition: Option<Paint>,
}

pub(super) fn walk<'a>(
    canvas: &Canvas,
    pass: &PaintPass<'a>,
    node: PaintNode<'a>,
    depth: usize,
    active: &mut ActivePath,
) -> Result<Option<Paint>, PaintWalkError> {
    let mut host = CallbackHost::new(WalkHost {
        canvas,
        pass,
        active,
        next: Some(node),
        frames: Vec::new(),
        temporary: None,
        composition: None,
    });
    // SAFETY: the handle is lent to synchronous callbacks on this thread.
    // They never retain it or overlap mutable host borrows.
    let result = crate::blood::checked(|| unsafe {
        crystal_paint_walk(std::ptr::from_mut(&mut host) as u64, depth as u64)
    });
    let host = host.finish();
    match result {
        0 => Ok(host.composition),
        1 => Err(PaintWalkError::Cycle),
        2 => Err(PaintWalkError::ResourceLimit),
        _ => unreachable!("Blood paint walk aborted without a host panic"),
    }
}

fn invoke<T: Default>(handle: u64, callback: impl FnOnce(&mut WalkHost<'_, '_>) -> T) -> T {
    // SAFETY: the export only borrows its live host through these callbacks.
    let host = unsafe { &mut *(handle as *mut CallbackHost<WalkHost<'_, '_>>) };
    host.invoke(callback)
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_walk_enter(handle: u64, depth: u64) -> u8 {
    invoke(handle, |host| {
        let next = host.next.take().expect("pending paint node");
        match enter_node(host.canvas, host.pass, next, depth as usize, host.active) {
            Ok(None) => Entered::Skip,
            Err(PaintWalkError::Cycle) => Entered::Cycle,
            Err(PaintWalkError::ResourceLimit) => Entered::ResourceLimit,
            Ok(Some(frame)) if frame.children.len() == 0 && frame.variant.is_none() => {
                host.temporary = Some(frame);
                Entered::Leaf
            }
            Ok(Some(frame)) if host.frames.try_reserve(1).is_err() => {
                host.temporary = Some(frame);
                Entered::NoFrameStorage
            }
            Ok(Some(frame)) => {
                host.frames.push(frame);
                Entered::Parent
            }
        }
    }) as u8
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_walk_close_variant(handle: u64) -> bool {
    invoke(handle, |host| {
        let frame = host.frames.last_mut().expect("open paint frame");
        if frame.in_variant {
            host.canvas.restore();
            frame.in_variant = false;
        }
        true
    })
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_walk_may_descend(handle: u64) -> bool {
    invoke(handle, |host| {
        host.pass
            .backdrop_capture
            .is_none_or(|capture| !capture.done())
    })
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_walk_open_variant(handle: u64) -> bool {
    invoke(handle, |host| {
        let frame = host.frames.last_mut().expect("open paint frame");
        let Some((node, source_base)) = frame.variant.take() else {
            return false;
        };
        host.canvas.save();
        host.canvas.concat(&source_base);
        frame.in_variant = true;
        host.next = Some(node);
        true
    })
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_walk_next_child(handle: u64) -> u8 {
    invoke(handle, |host| {
        let frame = host.frames.last_mut().expect("open paint frame");
        let Some(&id) = frame.children.next() else {
            return Child::End;
        };
        let has_overrides = frame.node.overrides.is_some();
        let pass = host.pass;
        // An overridden child's cull needs its resolved effective shape.
        if !has_overrides
            && !pass.pool.get(id).is_some_and(|shape| {
                !is_subpixel_leaf(
                    shape,
                    pass.pool,
                    pass.factor,
                    pass.modifiers,
                    pass.text_layout,
                )
            })
        {
            return Child::Culled;
        }
        host.next = Some(PaintNode {
            id,
            parent_matrix: frame.world,
            opacity: frame.scope.body_opacity,
            overrides: frame.node.overrides.clone(),
            inline_variant: frame.node.inline_variant,
            check_effective_leaf: has_overrides,
            scope: super::RootPaintScope::Complete,
        });
        Child::Ready
    }) as u8
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_walk_finish(handle: u64, temporary: bool, root: bool) -> bool {
    invoke(handle, |host| {
        let frame = if temporary {
            host.temporary.take().expect("temporary paint frame")
        } else {
            host.frames.pop().expect("open paint frame")
        };
        let composition = frame.finish(host.canvas, host.pass, host.active);
        if root {
            host.composition = composition;
        }
        true
    })
}

#[repr(u8)]
#[derive(Clone, Copy)]
#[allow(dead_code, reason = "Blood selects the native draw commands")]
pub(in crate::render::paint) enum DrawCommand {
    CountDrawables,
    SaveGroup,
    PushBlur,
    OverSubtree,
    ComponentOutline,
    Restore,
    SliceGuide,
    UnderBody,
    StopAtBackdrop,
    OpenBackdrop,
    Image,
    Fills,
    PrepareText,
    TextShadows,
    Text,
    Strokes,
    OverBody,
    OpenNodeLayers,
    TrackNodeLayer,
    Body,
    Variant,
    ClipChildren,
    SaveAncestors,
    ApplyAncestor,
    PaintUnit,
    EnterActiveAncestor,
    LeaveActiveAncestor,
    SaveProgram,
    ProgramContent,
    ProgramShader,
    MarkProgramOutline,
    SaveProgramGroup,
    DrawProgramOutput,
    ReportMissingProgramContent,
}

#[repr(C)]
struct DrawRun {
    count: u64,
    command: DrawCommand,
}

#[repr(C)]
struct DrawFeedback {
    backdrop_layers: u64,
    last: u64,
}

#[repr(C)]
pub(super) struct GroupComposition {
    pub body_opacity: f32,
    pub alpha: f32,
    pub apply_alpha: bool,
    pub apply_blend: bool,
}

#[repr(C)]
pub(super) struct NodeSequence {
    pub scope: RootPaintScope,
    pub intersects: bool,
    pub open_layer: bool,
    pub paint_here: bool,
    pub tracks_backdrop: bool,
    pub reveal_opacity: bool,
    pub group: bool,
    pub instance: bool,
}

unsafe extern "C" {
    fn crystal_paint_group_composition(
        host: u64,
        parent_opacity: f32,
        own_opacity: f32,
        container: bool,
        real_blend: bool,
    ) -> GroupComposition;
    fn crystal_paint_begin_layers(host: u64, capture: bool, group: bool, fused_blur: bool) -> u64;
    fn crystal_paint_finish_layers(
        host: u64,
        capture: bool,
        group: bool,
        intersects: bool,
        show_shadows: bool,
        slice: bool,
        component_outline: bool,
        blur_layers: u64,
    ) -> bool;
    fn crystal_paint_body_sequence(
        host: u64,
        slice: bool,
        show_guides: bool,
        shadows: bool,
        image: bool,
        text: bool,
        backdrop_capture: bool,
    );
    fn crystal_paint_node_sequence(host: u64, input: *const NodeSequence) -> u8;
    fn crystal_paint_apply_ancestor_scope(host: u64, count: u64);
    fn crystal_paint_active_ancestors(host: u64, count: u64, enter: bool) -> bool;
    fn crystal_paint_program_sequence(host: u64) -> u8;
}

type DrawHost<'a> = CallbackHost<&'a mut dyn FnMut(DrawCommand) -> u64>;

fn with_draw_host<R>(
    mut callback: impl FnMut(DrawCommand) -> u64,
    run: impl FnOnce(u64) -> R,
) -> R {
    let mut host: DrawHost<'_> = CallbackHost::new(&mut callback);
    let result = run(std::ptr::from_mut(&mut host) as u64);
    host.finish();
    result
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_paint_draw_batch(
    handle: u64,
    runs: *const DrawRun,
    len: usize,
    feedback: &mut DrawFeedback,
) -> bool {
    // SAFETY: this export lends the live host and initialized runs for the
    // synchronous callback. The feedback is disjoint from both.
    let host = unsafe { &mut *(handle as *mut DrawHost<'_>) };
    host.invoke(|callback| {
        feedback.backdrop_layers = 0;
        feedback.last = 0;
        if len != 0 {
            let runs = unsafe { std::slice::from_raw_parts(runs, len) };
            for run in runs {
                for _ in 0..run.count {
                    feedback.last = callback(run.command);
                    if matches!(run.command, DrawCommand::OpenBackdrop) {
                        feedback.backdrop_layers = feedback.last;
                    }
                }
            }
        }
        true
    })
}

pub(super) fn group_composition(
    parent_opacity: f32,
    own_opacity: f32,
    is_container: bool,
    real_blend: bool,
    count_drawables: impl FnOnce() -> usize,
) -> GroupComposition {
    let mut count_drawables = Some(count_drawables);
    with_draw_host(
        |command| match command {
            DrawCommand::CountDrawables => {
                count_drawables.take().expect("group drawable count")() as u64
            }
            _ => unreachable!("unexpected group composition command"),
        },
        |host| {
            // SAFETY: the matching draw host is live only during this call.
            crate::blood::checked(|| unsafe {
                crystal_paint_group_composition(
                    host,
                    parent_opacity,
                    own_opacity,
                    is_container,
                    real_blend,
                )
            })
        },
    )
}

pub(super) fn begin_layers<'a>(
    scope: &NodeScope,
    canvas: &Canvas,
    pass: &PaintPass,
    effect_shape: impl FnOnce() -> Option<&'a Shape>,
    eff: &EffectiveLocal,
) -> usize {
    let mut effect_shape = Some(effect_shape);
    with_draw_host(
        |command| match command {
            DrawCommand::SaveGroup => {
                super::tracked_save_layer(canvas, scope.group_paint.as_ref().expect("group layer"));
                0
            }
            DrawCommand::PushBlur => effect_shape.take().expect("scope blur shape")()
                .map_or(0, |shape| {
                    scope.push_scope_blur(canvas, pass, shape, eff) as u64
                }),
            _ => unreachable!("unexpected layer entry command"),
        },
        |host| {
            // SAFETY: the matching draw host is live only during this call.
            crate::blood::checked(|| unsafe {
                crystal_paint_begin_layers(
                    host,
                    scope.captures_source,
                    scope.group_paint.is_some(),
                    scope.fused_blur.is_some(),
                )
            }) as usize
        },
    )
}

pub(super) fn finish_layers<'a>(
    scope: &NodeScope,
    canvas: &Canvas,
    kind: &Kind,
    effect_shape: impl FnOnce() -> Option<&'a Shape>,
    eff: &EffectiveLocal,
    intersects: bool,
    layers: ScopeLayers,
) -> Option<Paint> {
    let mut effect_shape = Some(effect_shape);
    let take_composition = with_draw_host(
        |command| {
            match command {
                DrawCommand::OverSubtree => {
                    if let Some(shape) = effect_shape.take().expect("scope shadow shape")() {
                        scope.draw_scope_shadows(canvas, shape, eff);
                    }
                }
                DrawCommand::ComponentOutline => scope.draw_scope_outline(canvas, eff),
                DrawCommand::Restore => {
                    canvas.restore();
                }
                _ => unreachable!("unexpected layer exit command"),
            }
            0
        },
        |host| {
            // SAFETY: the matching draw host is live only during this call.
            crate::blood::checked(|| unsafe {
                crystal_paint_finish_layers(
                    host,
                    scope.captures_source,
                    scope.group_paint.is_some(),
                    intersects,
                    scope.shadows_visible,
                    matches!(kind, Kind::Slice),
                    scope.component_set_outline,
                    layers.blur_layers as u64,
                )
            })
        },
    );
    if take_composition {
        scope.group_paint.clone()
    } else {
        None
    }
}

pub(super) fn body_sequence(
    slice: bool,
    show_guides: bool,
    shadows: bool,
    image: bool,
    text: bool,
    backdrop_capture: bool,
    draw: impl FnMut(DrawCommand) -> u64,
) {
    with_draw_host(draw, |host| {
        // SAFETY: the matching draw host is live only during this call.
        crate::blood::checked(|| unsafe {
            crystal_paint_body_sequence(
                host,
                slice,
                show_guides,
                shadows,
                image,
                text,
                backdrop_capture,
            )
        });
    });
}

pub(super) fn node_sequence(
    input: NodeSequence,
    draw: impl FnMut(DrawCommand) -> u64,
) -> Option<bool> {
    with_draw_host(draw, |host| {
        // SAFETY: the matching draw host is live, and input is immutable during the call.
        match crate::blood::checked(|| unsafe { crystal_paint_node_sequence(host, &input) }) {
            0 => None,
            1 => Some(false),
            2 => Some(true),
            _ => unreachable!("invalid Blood paint node continuation"),
        }
    })
}

pub(in crate::render::paint) fn apply_ancestor_scope(
    count: usize,
    draw: impl FnMut(DrawCommand) -> u64,
) {
    with_draw_host(draw, |host| {
        // SAFETY: the matching draw host is live only during this call.
        crate::blood::checked(|| unsafe { crystal_paint_apply_ancestor_scope(host, count as u64) });
    });
}

pub(in crate::render::paint) fn active_ancestors(
    count: usize,
    enter: bool,
    draw: impl FnMut(DrawCommand) -> u64,
) -> bool {
    with_draw_host(draw, |host| {
        // SAFETY: the matching draw host is live only during this call.
        crate::blood::checked(|| unsafe {
            crystal_paint_active_ancestors(host, count as u64, enter)
        })
    })
}

pub(in crate::render::paint) enum ProgramDraw {
    Fallback,
    Handled,
    Error,
}

pub(in crate::render::paint) fn program_sequence(
    draw: impl FnMut(DrawCommand) -> u64,
) -> ProgramDraw {
    // SAFETY: the matching draw host is live only during this call.
    let result = with_draw_host(draw, |host| {
        crate::blood::checked(|| unsafe { crystal_paint_program_sequence(host) })
    });
    match result {
        1 => ProgramDraw::Fallback,
        2 => ProgramDraw::Handled,
        3 => ProgramDraw::Error,
        _ => unreachable!("Blood program sequence aborted without a host panic"),
    }
}
