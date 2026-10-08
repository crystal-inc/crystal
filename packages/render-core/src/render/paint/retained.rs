//! Renderer-owned ordered intrinsic commands. Static scene interpretation is
//! retained; live local placement and closed-edge culling preserve the ordinary
//! paint walk. No raster snapshots or selection regrouping are introduced.
use super::{
    cull::{gradient_below_perceptible, is_subpixel_leaf, rects_touch},
    telemetry::{self, bump_save_layer_count, tracked_save_layer},
    tree::PaintTree,
    walk::{self, ActivePath, NodeScope},
    PaintPass,
};
use crate::render::{
    effects::{draw_effects_at, push_effect_layers_at, EffectScope},
    geometry::silhouette_lod,
    transform::local_matrix,
};
use crate::scene::{
    modifiers::EffectiveLocal,
    paint_data::Paint as UserPaint,
    shape::{Kind, Shape},
};
use skia_safe::{Canvas, Matrix, Paint, Path, Picture, PictureRecorder, M44};
use std::collections::HashSet;

// Cache validity belongs to the same RenderState source/modifier owner as its
// PaintTree. Membership revision is monotonic within that owner; replacing the
// source or modifier owner also replaces its enclosing DirectPaintPlan.
/// CPU command ownership only: paths, picture records and owned containers.
/// Images/shaders/fonts referenced by Skia handles remain resource-owner/GPU
/// allocations, not an additive process-memory estimate.
const MAX_RETAINED_BYTES: usize = 64 * 1024 * 1024;
#[derive(Clone, Copy, PartialEq, Eq)]
struct Key {
    scene: u64,
    selection: u64,
    factor: u32,
    scale: u32,
    path_area: u32,
    shadows: bool,
    fast: bool,
    guides: bool,
}
impl Key {
    fn new(pass: &PaintPass) -> Self {
        Self {
            scene: pass.pool.scene_revision(),
            selection: pass.modifiers.translation_group_membership_revision(),
            factor: pass.factor.to_bits(),
            scale: pass.screen_scale.to_bits(),
            path_area: pass.path_simplify_area.to_bits(),
            shadows: pass.show_shadows,
            fast: pass.fast_mode,
            guides: pass.paint_slice_guides,
        }
    }
}
pub(super) struct RetainedProgramCache {
    key: Option<Key>,
    program: Option<Program>,
    byte_limit: usize,
    #[cfg(test)]
    builds: usize,
}
impl Default for RetainedProgramCache {
    fn default() -> Self {
        Self {
            key: None,
            program: None,
            byte_limit: MAX_RETAINED_BYTES,
            #[cfg(test)]
            builds: 0,
        }
    }
}
impl RetainedProgramCache {
    #[cfg(test)]
    pub(super) fn with_byte_limit(byte_limit: usize) -> Self {
        Self {
            byte_limit,
            ..Self::default()
        }
    }

    pub(super) fn paint(&mut self, canvas: &Canvas, pass: &PaintPass, tree: &PaintTree) -> bool {
        // This contract is about immutable intrinsic geometry and dynamic
        // translation slots, not scene size or flatness. Other edit kinds keep
        // the ordinary path until their changing intrinsic inputs are compiled.
        if !pass.modifiers.is_pure_translation_group() {
            self.key = None;
            self.program = None;
            return false;
        }
        let key = Key::new(pass);
        if self.key != Some(key) {
            self.program = Program::compile(pass, tree, self.byte_limit);
            self.key = Some(key);
            #[cfg(test)]
            {
                self.builds += 1;
            }
        }
        let Some(program) = self.program.as_mut() else {
            return false;
        };
        let Some(delta) = pass.modifiers.translation_group_value() else {
            return false;
        };
        program.paint(canvas, pass, delta);
        true
    }
    #[cfg(test)]
    pub(super) fn bytes(&self) -> usize {
        self.program.as_ref().map_or(0, |p| p.bytes)
    }
    #[cfg(test)]
    pub(super) fn builds(&self) -> usize {
        self.builds
    }
}
struct FillCommand {
    path: Path,
    paint: Paint,
    gradient: bool,
}
enum Body {
    Fills(Vec<FillCommand>),
    Picture(Picture, crate::metrics::FrameMetrics),
    Live,
    Empty,
}
struct Node {
    id: u32,
    kind: Kind,
    parent: Option<usize>,
    end: usize,
    eff: EffectiveLocal,
    base: Matrix,
    selected: bool,
    subpixel: bool,
    scope: Option<NodeScope>,
    body: Body,
    effects: bool,
    fallback: bool,
    has_children: bool,
    inherited_opacity: f32,
    depth: usize,
}
#[derive(Clone)]
struct Runtime {
    world: Matrix,
    ctm: M44,
    intersects: bool,
    blur_layers: usize,
    saved: bool,
    eff: Option<EffectiveLocal>,
}
impl Default for Runtime {
    fn default() -> Self {
        Self {
            world: Matrix::new_identity(),
            ctm: M44::default(),
            intersects: false,
            blur_layers: 0,
            saved: false,
            eff: None,
        }
    }
}
struct Program {
    nodes: Vec<Node>,
    runtime: Vec<Runtime>,
    exits: Vec<usize>,
    bytes: usize,
}
impl Program {
    fn compile(pass: &PaintPass, tree: &PaintTree, cap: usize) -> Option<Self> {
        let selected: HashSet<u32> = pass.modifiers.active_translation_roots().collect();
        let mut program = Self {
            nodes: Vec::new(),
            runtime: Vec::new(),
            exits: Vec::new(),
            bytes: 0,
        };
        let mut active = ActivePath::default();
        for &id in tree.children_of(0) {
            program.compile_node(pass, tree, id, None, 1., 0, &selected, &mut active, cap)?;
        }
        program.bytes = program
            .bytes
            .checked_add(program.nodes.capacity() * std::mem::size_of::<Node>())?
            .checked_add(program.nodes.len() * std::mem::size_of::<Runtime>())?;
        if program.bytes > cap {
            return None;
        }
        program
            .runtime
            .resize(program.nodes.len(), Runtime::default());
        program.exits = Vec::with_capacity(program.nodes.len());
        program.bytes = program
            .bytes
            .checked_add(program.exits.capacity() * std::mem::size_of::<usize>())?;
        if program.bytes > cap {
            return None;
        }
        Some(program)
    }
    #[allow(clippy::too_many_arguments)]
    fn compile_node(
        &mut self,
        pass: &PaintPass,
        tree: &PaintTree,
        id: u32,
        parent: Option<usize>,
        opacity: f32,
        depth: usize,
        selected: &HashSet<u32>,
        active: &mut ActivePath,
        cap: usize,
    ) -> Option<()> {
        if depth >= walk::MAX_PAINT_DEPTH || !active.enter(id) {
            return None;
        }
        let s = pass.pool.get(id)?;
        if !s.visible {
            active.leave(id);
            return Some(());
        }
        let eff = EffectiveLocal::from_shape(s);
        let base = local_matrix(&eff);
        let index = self.nodes.len();
        // Instances carry occurrence lenses and variant scopes that are resolved
        // by the ordinary owner. A fallback is one ordered subtree operation,
        // never a threshold or a flattening of its backdrop.
        let fallback = matches!(s.kind, Kind::Instance);
        let scope = if fallback {
            None
        } else {
            Some(walk::prepare_node_scope(pass, s, s, eff, opacity, false))
        };
        let child_opacity = scope.as_ref().map_or(opacity, |s| s.body_opacity);
        let body = if let Some(scope) = scope.as_ref() {
            self.compile_body(pass, s, eff, scope)?
        } else {
            Body::Empty
        };
        if let Some(path) = scope.as_ref().and_then(|s| s.clip_path.as_ref()) {
            self.bytes = self.bytes.checked_add(path.approximate_bytes_used())?;
        }
        let effects = !s.effects.is_empty();
        let has_children = !tree.children_of(id).is_empty();
        self.nodes.push(Node {
            id,
            kind: s.kind.clone(),
            parent,
            end: index,
            eff,
            base,
            selected: selected.contains(&id),
            subpixel: is_subpixel_leaf(s, pass.pool, pass.factor),
            scope,
            body,
            effects,
            fallback,
            has_children,
            inherited_opacity: opacity,
            depth,
        });
        if self.bytes + self.nodes.len() * std::mem::size_of::<Node>() > cap {
            return None;
        }
        if !fallback {
            for &child in tree.children_of(id) {
                self.compile_node(
                    pass,
                    tree,
                    child,
                    Some(index),
                    child_opacity,
                    depth + 1,
                    selected,
                    active,
                    cap,
                )?;
            }
        }
        self.nodes[index].end = self.nodes.len() - 1;
        active.leave(id);
        Some(())
    }
    fn compile_body(
        &mut self,
        pass: &PaintPass,
        s: &Shape,
        eff: EffectiveLocal,
        scope: &NodeScope,
    ) -> Option<Body> {
        // Effect construction can depend on the actual Canvas/device sigma or
        // backdrop. Retain its source and execute the shared intrinsic owner
        // under live CTM; group/child scope handling remains compiled.
        if !s.effects.is_empty() {
            return Some(Body::Live);
        }
        let simple = s.strokes.is_empty()
            && !matches!(
                s.kind,
                Kind::Text | Kind::Image | Kind::Instance | Kind::Slice
            )
            && !s
                .fills
                .iter()
                .any(|f| f.visible && matches!(f.paint, UserPaint::Image { .. }));
        if simple {
            if matches!(s.kind, Kind::Line | Kind::Arrow) || !s.fills.iter().any(|f| f.visible) {
                return Some(Body::Empty);
            }
            let Some(path) = silhouette_lod(s, &eff, pass.path_simplify_area) else {
                return Some(Body::Empty);
            };
            let flatten = gradient_below_perceptible(eff.w, eff.h, pass.factor);
            let fills: Vec<_> = s
                .fills
                .iter()
                .filter(|f| f.visible)
                .map(|fill| FillCommand {
                    path: path.clone(),
                    paint: super::fills::fill_paint(
                        fill,
                        &eff,
                        scope.body_opacity,
                        flatten,
                        !pass.fast_mode,
                    ),
                    gradient: !flatten
                        && matches!(
                            fill.paint,
                            UserPaint::Linear { .. }
                                | UserPaint::Radial { .. }
                                | UserPaint::Angular { .. }
                                | UserPaint::Diamond { .. }
                        ),
                })
                .collect();
            self.bytes = self
                .bytes
                .checked_add(path.approximate_bytes_used())?
                .checked_add(fills.capacity() * std::mem::size_of::<FillCommand>())?;
            return Some(Body::Fills(fills));
        }
        let mut recorder = PictureRecorder::new();
        let mut bounds = scope.body_rect;
        bounds.outset((1., 1.));
        let canvas = recorder.begin_recording(bounds, false);
        let mut active = ActivePath::default();
        let mut error = None;
        let (_, counts) = telemetry::capture_body_metrics(|| {
            walk::paint_body(
                canvas,
                pass,
                s,
                s,
                eff,
                scope.body_opacity,
                scope.shadows_visible,
                scope.fused_blur,
                Matrix::new_identity(),
                0,
                &mut active,
                &mut error,
            )
        });
        if error.is_some() {
            return None;
        }
        let picture = recorder.finish_recording_as_picture(None)?;
        self.bytes = self.bytes.checked_add(picture.approximate_bytes_used())?;
        Some(Body::Picture(picture, counts))
    }
    fn paint(&mut self, canvas: &Canvas, pass: &PaintPass, delta: (f32, f32)) {
        let viewport_ctm = canvas.local_to_device();
        let mut index = 0;
        self.exits.clear();
        while index < self.nodes.len() {
            while self
                .exits
                .last()
                .is_some_and(|i| self.nodes[*i].end < index)
            {
                let exited = self.exits.pop().unwrap();
                self.exit_node(canvas, pass, exited);
            }
            let node = &self.nodes[index];
            if node.subpixel {
                index = node.end + 1;
                continue;
            }
            let (parent_world, parent_ctm) = node
                .parent
                .map_or((Matrix::new_identity(), viewport_ctm.clone()), |p| {
                    (self.runtime[p].world, self.runtime[p].ctm.clone())
                });
            if node.fallback {
                canvas.set_matrix(&parent_ctm);
                let mut active = ActivePath::default();
                let mut ancestors = Vec::new();
                let mut parent = node.parent;
                while let Some(p) = parent {
                    ancestors.push(self.nodes[p].id);
                    parent = self.nodes[p].parent;
                }
                for id in ancestors.into_iter().rev() {
                    active.enter(id);
                }
                let _ = walk::paint_subtree(
                    canvas,
                    pass,
                    node.id,
                    &parent_world,
                    node.inherited_opacity,
                    node.depth,
                    &mut active,
                );
                index = node.end + 1;
                continue;
            }
            crate::metrics::bump_paint_walk_nodes();
            let mut eff = node.eff;
            let local = if node.selected {
                eff.x += delta.0;
                eff.y += delta.1;
                local_matrix(&eff)
            } else {
                node.base
            };
            let world = parent_world * local;
            let scope = node.scope.as_ref().expect("compiled scope");
            let intersects = rects_touch(world.map_rect(scope.body_rect).0, pass.tile_world);
            if scope.clips && !intersects {
                index = node.end + 1;
                continue;
            }
            let ctm = &parent_ctm * &M44::from(local);
            canvas.set_matrix(&ctm);
            let saved =
                node.has_children || scope.group_paint.is_some() || node.effects || scope.clips;
            if saved {
                canvas.save();
            }
            if let Some(paint) = &scope.group_paint {
                tracked_save_layer(canvas, paint);
            }
            let blur_layers = if scope.fused_blur.is_some() {
                0
            } else {
                if node.effects {
                    pass.pool.get(node.id).map_or(0, |s| {
                        push_effect_layers_at(
                            canvas,
                            s,
                            &eff,
                            EffectScope::AroundSubtree,
                            pass.blur_sigma_cap,
                            scope.blur_bounds,
                        )
                    })
                } else {
                    0
                }
            };
            bump_save_layer_count(blur_layers as u32);
            crate::metrics::with_paint(|p| {
                p.blur_layers = p.blur_layers.saturating_add(blur_layers as u32)
            });
            self.runtime[index] = Runtime {
                world,
                ctm,
                intersects,
                blur_layers,
                saved,
                eff: Some(eff),
            };
            if intersects {
                match &node.body {
                    Body::Fills(fills) => {
                        telemetry::bump_paint_kind(&node.kind);
                        for fill in fills {
                            canvas.draw_path(&fill.path, &fill.paint);
                            crate::metrics::with_paint(|p| {
                                if fill.gradient {
                                    p.gradient_fills = p.gradient_fills.saturating_add(1)
                                } else {
                                    p.solid_fills = p.solid_fills.saturating_add(1)
                                }
                            });
                        }
                        bump_save_layer_count(0);
                    }
                    Body::Empty => {
                        telemetry::bump_paint_kind(&node.kind);
                        bump_save_layer_count(0);
                    }
                    Body::Picture(picture, counts) => {
                        canvas.draw_picture(picture, None, None);
                        replay_counts(counts);
                    }
                    Body::Live => {
                        let s = pass.pool.get(node.id).expect("retained scene epoch");
                        let mut active = ActivePath::default();
                        let mut error = None;
                        walk::paint_body(
                            canvas,
                            pass,
                            s,
                            s,
                            eff,
                            scope.body_opacity,
                            scope.shadows_visible,
                            scope.fused_blur,
                            world,
                            0,
                            &mut active,
                            &mut error,
                        );
                    }
                }
            }
            if let Some(path) = scope.clip_path.as_ref() {
                canvas.clip_path(path, skia_safe::ClipOp::Intersect, true);
                crate::metrics::with_paint(|p| p.clips = p.clips.saturating_add(1));
            }
            if node.has_children {
                self.exits.push(index);
            } else {
                self.exit_node(canvas, pass, index);
            }
            index += 1;
        }
        while let Some(index) = self.exits.pop() {
            self.exit_node(canvas, pass, index);
        }
    }
    fn exit_node(&self, canvas: &Canvas, pass: &PaintPass, index: usize) {
        let node = &self.nodes[index];
        let runtime = &self.runtime[index];
        let scope = node.scope.as_ref().expect("compiled scope");
        if node.has_children || node.effects {
            canvas.set_matrix(&runtime.ctm);
        }
        if runtime.intersects && scope.shadows_visible && !matches!(node.kind, Kind::Slice) {
            if node.effects {
                if let Some(s) = pass.pool.get(node.id) {
                    draw_effects_at(
                        canvas,
                        s,
                        runtime.eff.as_ref().expect("live effective local"),
                        EffectScope::OverSubtree,
                        scope.body_opacity,
                    );
                }
            }
        }
        for _ in 0..runtime.blur_layers {
            canvas.restore();
        }
        if scope.group_paint.is_some() {
            canvas.restore();
        }
        if runtime.saved {
            canvas.restore();
        }
    }
}
fn replay_counts(counts: &crate::metrics::FrameMetrics) {
    crate::metrics::with_paint(|p| {
        macro_rules! add {($($field:ident),*)=>{$(p.$field=p.$field.saturating_add(counts.paint.$field);)*};}
        add!(
            rect,
            frame,
            ellipse,
            line,
            arrow,
            path,
            slice,
            section,
            image,
            instance,
            text,
            group,
            solid_fills,
            gradient_fills,
            strokes,
            glyph_runs,
            image_draws,
            clips,
            drop_shadows,
            inner_shadows,
            blur_layers
        );
    });
    bump_save_layer_count(counts.save_layers);
}
