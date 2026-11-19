//! Renderer-owned ordered intrinsic commands. Static scene interpretation is
//! retained; live local placement and closed-edge culling preserve the ordinary
//! paint walk. No raster snapshots or selection regrouping are introduced.
use super::{
    cull::{gradient_below_perceptible, is_subpixel_leaf, rects_touch},
    telemetry::{self, bump_save_layer_count},
    tree::PaintTree,
    walk::{self, ActivePath, NodeScope, ScopeLayers},
    PaintPass,
};
use crate::render::{geometry::silhouette_lod, transform::local_matrix};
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
use crate::budget::MAX_RECORDED_PAINT_BYTES as MAX_RETAINED_BYTES;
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
    /// Nodes whose recorded body no longer matches what they paint — a text
    /// node whose paragraphs were laid out since it was recorded. Their bodies
    /// are recorded again before the next paint; nothing else is.
    stale_bodies: HashSet<u32>,
    #[cfg(test)]
    builds: usize,
    #[cfg(test)]
    body_recompiles: usize,
}
impl Default for RetainedProgramCache {
    fn default() -> Self {
        Self {
            key: None,
            program: None,
            byte_limit: MAX_RETAINED_BYTES,
            stale_bodies: HashSet::new(),
            #[cfg(test)]
            builds: 0,
            #[cfg(test)]
            body_recompiles: 0,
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
        let reveal_without_modifiers =
            pass.scene_reveals.is_some() && pass.modifiers.is_empty();
        if !reveal_without_modifiers && !pass.modifiers.is_pure_translation_group() {
            self.key = None;
            self.program = None;
            return false;
        }
        let key = Key::new(pass);
        if self.key != Some(key) {
            self.program = Program::compile(pass, tree, self.byte_limit);
            self.key = Some(key);
            self.stale_bodies.clear();
            #[cfg(test)]
            {
                self.builds += 1;
            }
        } else if !self.stale_bodies.is_empty() {
            let stale = std::mem::take(&mut self.stale_bodies);
            if let Some(program) = self.program.as_mut() {
                #[cfg(test)]
                {
                    self.body_recompiles += 1;
                }
                if program
                    .recompile_bodies(pass, &stale, self.byte_limit)
                    .is_none()
                {
                    // Over the cap or unrecordable: the ordinary walk paints it.
                    self.program = None;
                }
            }
        }
        let Some(program) = self.program.as_mut() else {
            return false;
        };
        let delta = pass.modifiers.translation_group_value().unwrap_or((0., 0.));
        program.paint(canvas, pass, delta);
        true
    }
    /// Record these nodes' bodies again before the next paint. Only a node's
    /// own body is affected: its geometry, scope and place in the order are
    /// unchanged, so the rest of the program stands.
    pub(super) fn invalidate_bodies(&mut self, ids: impl IntoIterator<Item = u32>) {
        if self.program.is_some() {
            self.stale_bodies.extend(ids);
        }
    }
    #[cfg(test)]
    pub(super) fn body_recompiles(&self) -> usize {
        self.body_recompiles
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
    Picture(Picture, usize),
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
    layers: ScopeLayers,
    reveal_opacity_layer: bool,
    saved: bool,
    eff: Option<EffectiveLocal>,
}
impl Default for Runtime {
    fn default() -> Self {
        Self {
            world: Matrix::new_identity(),
            ctm: M44::default(),
            intersects: false,
            layers: ScopeLayers::default(),
            reveal_opacity_layer: false,
            saved: false,
            eff: None,
        }
    }
}
struct Program {
    nodes: Vec<Node>,
    runtime: Vec<Runtime>,
    exits: Vec<usize>,
    // Picture counters share one program-owned allocation, absent for plain fills.
    // Indices stay valid until this program is dropped; capacity is part of its cap.
    picture_metrics: Vec<crate::metrics::FrameMetrics>,
    bytes: usize,
    #[cfg(test)]
    metrics_growths: usize,
}
impl Program {
    fn compile(pass: &PaintPass, tree: &PaintTree, cap: usize) -> Option<Self> {
        let selected: HashSet<u32> = pass.modifiers.active_translation_roots().collect();
        let mut program = Self {
            nodes: Vec::new(),
            runtime: Vec::new(),
            exits: Vec::new(),
            picture_metrics: Vec::new(),
            bytes: 0,
            #[cfg(test)]
            metrics_growths: 0,
        };
        let mut active = ActivePath::default();
        // Emit preorder records and close each subtree after its last child.
        let mut frames = vec![(None::<usize>, tree.children_of(0).iter(), 1.0)];
        while let Some((parent, children, opacity)) = frames.last_mut() {
            let Some(&id) = children.next() else {
                if let Some(index) = *parent {
                    program.nodes[index].end = program.nodes.len() - 1;
                    active.leave(program.nodes[index].id);
                }
                frames.pop();
                continue;
            };
            let shape = pass.pool.get(id)?;
            if !shape.visible { continue; }
            if !active.enter(id) { return None; }
            let (parent, opacity) = (*parent, *opacity);
            let children = tree.children_of(id);
            let index = program.nodes.len();
            let child_opacity = program.compile_node(pass, shape, parent, opacity, frames.len() - 1,
                &selected, !children.is_empty(), cap)?;
            if !program.nodes[index].fallback && !children.is_empty() {
                frames.push((Some(index), children.iter(), child_opacity));
            } else {
                active.leave(id);
            }
        }
        program.bytes = program
            .bytes
            .checked_add(
                program
                    .nodes
                    .capacity()
                    .checked_mul(std::mem::size_of::<Node>())?,
            )?
            .checked_add(
                program
                    .picture_metrics
                    .capacity()
                    .checked_mul(std::mem::size_of::<crate::metrics::FrameMetrics>())?,
            )?;
        let runtime_bytes = program
            .nodes
            .len()
            .checked_mul(std::mem::size_of::<Runtime>())?;
        if program.bytes.checked_add(runtime_bytes)? > cap {
            return None;
        }
        program
            .runtime
            .try_reserve_exact(program.nodes.len())
            .ok()?;
        program
            .runtime
            .resize(program.nodes.len(), Runtime::default());
        program.exits.try_reserve_exact(program.nodes.len()).ok()?;
        program.bytes = program
            .bytes
            .checked_add(
                program
                    .runtime
                    .capacity()
                    .checked_mul(std::mem::size_of::<Runtime>())?,
            )?
            .checked_add(
                program
                    .exits
                    .capacity()
                    .checked_mul(std::mem::size_of::<usize>())?,
            )?;
        if program.bytes > cap {
            return None;
        }
        Some(program)
    }
    #[allow(clippy::too_many_arguments)]
    fn compile_node(
        &mut self,
        pass: &PaintPass,
        s: &Shape,
        parent: Option<usize>,
        opacity: f32,
        depth: usize,
        selected: &HashSet<u32>,
        has_children: bool,
        cap: usize,
    ) -> Option<f32> {
        let id = s.id;
        let eff = EffectiveLocal::from_shape(s);
        let base = local_matrix(&eff);
        let index = self.nodes.len();
        // Instances carry occurrence lenses and variant scopes that are resolved
        // by the ordinary owner. A fallback is one ordered subtree operation,
        // never a threshold or a flattening of its backdrop.
        // A node drawn through its program effects is drawn from an image of
        // its subtree the walk owns (`program_effect`), never recorded here.
        let fallback = matches!(s.kind, Kind::Instance)
            || s.effects
                .iter()
                .any(|e| e.visible && crate::render::effects::reads_node_image(e));
        let scope = if fallback {
            None
        } else {
            Some(walk::prepare_node_scope(pass, s, s, eff, opacity, false))
        };
        let child_opacity = scope.as_ref().map_or(opacity, |s| s.body_opacity);
        let body = if let Some(scope) = scope.as_ref() {
            self.compile_body(pass, s, eff, scope, cap)?
        } else {
            Body::Empty
        };
        if let Some(path) = scope.as_ref().and_then(|s| s.clip_path.as_ref()) {
            self.bytes = self.bytes.checked_add(path.approximate_bytes_used())?;
        }
        self.nodes.push(Node {
            id,
            kind: s.kind.clone(),
            parent,
            end: index,
            eff,
            base,
            selected: selected.contains(&id),
            subpixel: is_subpixel_leaf(s, pass.pool, pass.factor, pass.modifiers, pass.text_layout),
            scope,
            body,
            fallback,
            has_children,
            inherited_opacity: opacity,
            depth,
        });
        let owned = self
            .bytes
            .checked_add(
                self.nodes
                    .capacity()
                    .checked_mul(std::mem::size_of::<Node>())?,
            )?
            .checked_add(
                self.picture_metrics
                    .capacity()
                    .checked_mul(std::mem::size_of::<crate::metrics::FrameMetrics>())?,
            )?;
        if owned > cap {
            return None;
        }
        Some(child_opacity)
    }
    /// Replace the recorded bodies and any bounds derived from their resources.
    /// The node transforms and ordered tree are unchanged.
    fn recompile_bodies(&mut self, pass: &PaintPass, ids: &HashSet<u32>, cap: usize) -> Option<()> {
        for index in 0..self.nodes.len() {
            let node = &self.nodes[index];
            if node.fallback || !ids.contains(&node.id) {
                continue;
            }
            let Some(mut scope) = self.nodes[index].scope.take() else {
                continue;
            };
            let s = pass.pool.get(self.nodes[index].id)?;
            let eff = self.nodes[index].eff;
            if matches!(s.kind, Kind::Text) {
                // A new paragraph can paint outside the authored box without
                // changing the tile index or the retained tree.
                scope = walk::prepare_node_scope(
                    pass,
                    s,
                    s,
                    eff,
                    self.nodes[index].inherited_opacity,
                    false,
                );
            }
            if let Body::Picture(picture, _) = &self.nodes[index].body {
                self.bytes = self.bytes.saturating_sub(picture.approximate_bytes_used());
            }
            let body = self.compile_body(pass, s, eff, &scope, cap);
            self.nodes[index].scope = Some(scope);
            self.nodes[index].body = body?;
            if self.bytes > cap {
                return None;
            }
        }
        Some(())
    }
    fn compile_body(
        &mut self,
        pass: &PaintPass,
        s: &Shape,
        eff: EffectiveLocal,
        scope: &NodeScope,
        cap: usize,
    ) -> Option<Body> {
        // Effect construction can depend on the actual Canvas/device sigma or
        // backdrop. Retain its source and execute the shared intrinsic owner
        // under live CTM; group/child scope handling remains compiled.
        if !s.effects.is_empty() {
            return Some(Body::Live);
        }
        // A program fill's pixels are the program's, evaluated now (its clock,
        // pointer and state move without an edit): never record it.
        if s.fills
            .iter()
            .any(|f| f.visible && matches!(f.paint, UserPaint::Program { .. }))
        {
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
        let (_, counts) = telemetry::capture_body_metrics(|| {
            walk::paint_body(canvas, pass, s, eff, scope.body_opacity, scope.shadows_visible, scope.fused_blur, Matrix::new_identity())
        });
        let picture = recorder.finish_recording_as_picture(None)?;
        self.bytes = self.bytes.checked_add(picture.approximate_bytes_used())?;
        let counts_index = self.picture_metrics.len();
        #[cfg(test)]
        let previous_capacity = self.picture_metrics.capacity();
        self.picture_metrics.try_reserve(1).ok()?;
        let metrics_bytes = self
            .picture_metrics
            .capacity()
            .checked_mul(std::mem::size_of::<crate::metrics::FrameMetrics>())?;
        if self.bytes.checked_add(metrics_bytes)? > cap {
            return None;
        }
        self.picture_metrics.push(counts);
        #[cfg(test)]
        if self.picture_metrics.capacity() != previous_capacity {
            self.metrics_growths += 1;
        }
        Some(Body::Picture(picture, counts_index))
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
            let reveal = pass.scene_reveals.and_then(|plan| plan.nodes.get(&node.id));
            if reveal.is_some_and(|reveal| reveal.opacity <= 0.) {
                index = node.end + 1;
                continue;
            }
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
            let live_body = matches!(node.body, Body::Live);
            // The canonical scope owns child placement and clipping. Only the
            // body's geometry tracks the reveal; opacity encloses the subtree.
            let clip = reveal.map_or(1., |reveal| reveal.clip);
            eff.h *= clip;
            let saved = node.has_children || live_body || scope.needs_canvas_scope();
            if saved {
                canvas.save();
            }
            let fade = reveal.filter(|r| r.opacity < 1.);
            if let Some(reveal) = fade {
                walk::begin_reveal_opacity(canvas, reveal.opacity);
            }
            let layers = scope.begin_layers(
                canvas,
                pass,
                || live_body.then(|| pass.pool.get(node.id)).flatten(),
                &eff,
            );
            self.runtime[index] = Runtime {
                world,
                ctm,
                intersects,
                layers,
                reveal_opacity_layer: fade.is_some(),
                saved,
                eff: Some(eff),
            };
            if intersects {
                match (&node.body, clip != 1.) {
                    (Body::Fills(fills), false) => {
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
                    (Body::Empty, false) => {
                        telemetry::bump_paint_kind(&node.kind);
                        bump_save_layer_count(0);
                    }
                    (Body::Picture(picture, counts), false) => {
                        canvas.draw_picture(picture, None, None);
                        replay_counts(&self.picture_metrics[*counts]);
                    }
                    (Body::Live, _) | (_, true) => {
                        let s = pass.pool.get(node.id).expect("retained scene epoch");
                        walk::paint_body(canvas, pass, s, eff, scope.body_opacity, scope.shadows_visible, scope.fused_blur, world);
                    }
                }
            }
            scope.clip_children(canvas);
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
        let live_body = matches!(node.body, Body::Live);
        if node.has_children || live_body {
            canvas.set_matrix(&runtime.ctm);
        }
        let _ = scope.finish_layers(
            canvas,
            &node.kind,
            || live_body.then(|| pass.pool.get(node.id)).flatten(),
            runtime.eff.as_ref().expect("live effective local"),
            runtime.intersects,
            runtime.layers,
        );
        if runtime.reveal_opacity_layer {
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

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(
        count: u32,
        pictures: bool,
    ) -> (
        crate::scene::shapes_pool::ShapesPool,
        crate::scene::modifiers::Modifiers,
        PaintTree,
    ) {
        use crate::scene::{
            modifiers::Modifiers,
            paint_data::{BlendMode, Fill, ImageRef, Paint as UserPaint},
            shape::{Kind, Shape},
            shapes_pool::ShapesPool,
        };
        let mut pool = ShapesPool::new();
        for id in 1..=count {
            let mut shape = Shape {
                id,
                kind: Kind::Rect,
                x: 2.0,
                y: 3.0,
                w: 10.0,
                h: 12.0,
                fills: vec![Fill {
                    visible: true,
                    blend_mode: BlendMode::Normal,
                    opacity: 1.0,
                    paint: UserPaint::Solid { rgba: 0x336699ff },
                }],
                ..Default::default()
            };
            if pictures {
                shape.kind = Kind::Image;
                shape.image = Some(ImageRef {
                    asset_id: 77,
                    ..Default::default()
                });
            }
            pool.upsert(shape);
        }
        let ids: Vec<_> = (1..=count).collect();
        let tree = PaintTree::new(&ids.iter().copied().collect(), &pool);
        let mut mods = Modifiers::new();
        assert!(mods.set_translation_group(&ids, 0.0, 0.0));
        (pool, mods, tree)
    }

    fn pass<'a>(
        pool: &'a crate::scene::shapes_pool::ShapesPool,
        modifiers: &'a crate::scene::modifiers::Modifiers,
    ) -> PaintPass<'a> {
        PaintPass {
            scene_reveals: None,
            pool,
            modifiers,
            tile_world: skia_safe::Rect::from_xywh(0.0, 0.0, 192.0, 192.0),
            factor: 1.0,
            blur_sigma_cap: f32::INFINITY,
            show_shadows: true,
            screen_scale: 1.0,
            paint_slice_guides: false,
            images: &crate::render::images::EmptyImageProvider,
            instances: &crate::render::instances::EmptyInstanceProvider,
            relevant: None,
            text_layout: &crate::render::text::EmptyTextLayoutProvider,
            programs: &crate::render::programs::NoPrograms,
            path_simplify_area: 0.0,
            fast_mode: false,
            overrides: None,
            program_content_root: None,
        }
    }

    #[test]
    fn deep_retained_hierarchy_records_the_leaf_and_subtree_ends() {
        const DEPTH: u32 = 12_000;
        let mut pool = crate::scene::shapes_pool::ShapesPool::new();
        for id in 1..=DEPTH {
            pool.upsert(Shape { id, parent: id - 1, kind: Kind::Frame, ..Shape::default() });
        }
        let ids = (1..=DEPTH).collect();
        let tree = PaintTree::new(&ids, &pool);
        let modifiers = crate::scene::modifiers::Modifiers::new();
        let program = Program::compile(&pass(&pool, &modifiers), &tree, MAX_RETAINED_BYTES).unwrap();
        assert_eq!(program.nodes.len(), DEPTH as usize);
        assert_eq!(program.nodes.last().unwrap().id, DEPTH);
        assert!(program.nodes.iter().all(|node| node.end + 1 == program.nodes.len()));
    }

    #[test]
    fn picture_metrics_capacity_is_fully_charged_to_the_owned_byte_cap() {
        let (pool, mods, tree) = fixture(1, true);
        let pass = pass(&pool, &mods);
        let program = Program::compile(&pass, &tree, usize::MAX).unwrap();
        let picture_bytes: usize = program
            .nodes
            .iter()
            .map(|node| match &node.body {
                Body::Picture(picture, _) => picture.approximate_bytes_used(),
                _ => 0,
            })
            .sum();
        let expected = picture_bytes
            + program.nodes.capacity() * std::mem::size_of::<Node>()
            + program.runtime.capacity() * std::mem::size_of::<Runtime>()
            + program.exits.capacity() * std::mem::size_of::<usize>()
            + program.picture_metrics.capacity()
                * std::mem::size_of::<crate::metrics::FrameMetrics>();
        assert_eq!(
            program.bytes, expected,
            "include unused metrics capacity, not just its length"
        );
        assert!(Program::compile(&pass, &tree, expected).is_some());
        assert!(Program::compile(&pass, &tree, expected - 1).is_none());
    }

    #[test]
    fn picture_metrics_allocate_in_batches_and_scalar_paint_reuses_them() {
        const NODES: u32 = 10_000;
        let (pool, mut mods, tree) = fixture(NODES, true);
        let mut program = Program::compile(&pass(&pool, &mods), &tree, MAX_RETAINED_BYTES).unwrap();
        assert_eq!(program.picture_metrics.len(), NODES as usize);
        assert!(
            program.metrics_growths <= 32,
            "metrics vector must not allocate separately for every picture"
        );
        eprintln!("retained-picture-storage nodes={NODES} node_size={} metrics_size={} metrics_capacity={} metrics_growths={} owned_bytes={}", std::mem::size_of::<Node>(), std::mem::size_of::<crate::metrics::FrameMetrics>(), program.picture_metrics.capacity(), program.metrics_growths, program.bytes);
        let growths = program.metrics_growths;
        let mut surface = skia_safe::surfaces::raster_n32_premul((192, 192)).unwrap();
        for delta in [(0.375, 0.625), (2.125, -1.375)] {
            mods.update_translation_group(delta.0, delta.1);
            program.paint(surface.canvas(), &pass(&pool, &mods), delta);
        }
        assert_eq!(program.metrics_growths, growths);
        let (pool, mods, tree) = fixture(NODES, false);
        let plain = Program::compile(&pass(&pool, &mods), &tree, MAX_RETAINED_BYTES).unwrap();
        assert_eq!(
            plain.picture_metrics.capacity(),
            0,
            "plain nodes allocate no picture counters"
        );
        assert_eq!(plain.metrics_growths, 0);
        eprintln!(
            "retained-plain-storage nodes={NODES} node_size={} owned_bytes={}",
            std::mem::size_of::<Node>(),
            plain.bytes
        );
    }

    #[test]
    fn plain_node_storage_does_not_inline_full_frame_metrics() {
        let body = std::mem::size_of::<Body>();
        let node = std::mem::size_of::<Node>();
        let metrics = std::mem::size_of::<crate::metrics::FrameMetrics>();
        eprintln!("retained-footprint body={body} node={node} frame_metrics={metrics}");
        assert!(
            body < metrics,
            "plain retained nodes must not carry the complete picture metrics inline"
        );
    }
}
