//! Renderer-owned ordered intrinsic commands. Static scene interpretation is
//! retained; live local placement and closed-edge culling preserve the ordinary
//! paint walk. No raster snapshots or selection regrouping are introduced.
#[cfg(not(feature = "blood"))]
use super::cull::rects_touch;
use super::{
    cull::{gradient_below_perceptible, is_subpixel_leaf},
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
use std::collections::{HashMap, HashSet};

// Cache validity belongs to the same RenderState source/modifier owner as its
// PaintTree. Membership revision is monotonic within that owner; replacing the
// source or modifier owner also replaces its enclosing DirectPaintPlan.
/// CPU command ownership only: paths, picture records and owned containers.
/// Images/shaders/fonts referenced by Skia handles remain resource-owner/GPU
/// allocations, not an additive process-memory estimate.
use crate::budget::MAX_RECORDED_PAINT_BYTES as MAX_RETAINED_BYTES;
/// Pass inputs every recorded body depends on.
#[derive(Clone, Copy, PartialEq, Eq)]
struct PassKey {
    factor: u32,
    scale: u32,
    path_area: u32,
    shadows: bool,
    fast: bool,
    slice_guides: bool,
    component_set_outlines: bool,
}
impl PassKey {
    fn new(pass: &PaintPass) -> Self {
        Self {
            factor: pass.factor.to_bits(),
            scale: pass.screen_scale.to_bits(),
            path_area: pass.path_simplify_area.to_bits(),
            shadows: pass.show_shadows,
            fast: pass.fast_mode,
            slice_guides: pass.paint_slice_guides,
            component_set_outlines: pass.paint_component_set_outlines,
        }
    }
}
#[derive(Clone, Copy, PartialEq, Eq)]
struct Key {
    scene: u64,
    selection: u64,
    pass: PassKey,
}
impl Key {
    fn new(pass: &PaintPass) -> Self {
        Self {
            scene: pass.pool.scene_revision(),
            selection: pass.modifiers.translation_group_membership_revision(),
            pass: PassKey::new(pass),
        }
    }
}
/// Digest of a body's own inputs: the node's paint stamp and what its scope
/// hands the body (inherited opacity included). With the program's `PassKey`
/// an equal digest draws an equal body. A body input outside both needs an
/// invalidation owner of its own (`invalidate_bodies`, as text layout has).
fn body_digest(pass: &PaintPass, id: u32, scope: &NodeScope) -> u64 {
    use std::hash::{Hash, Hasher};
    let r = scope.body_rect;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    pass.pool.paint_stamp(id).hash(&mut hasher);
    scope.body_opacity.to_bits().hash(&mut hasher);
    [r.left, r.top, r.right, r.bottom]
        .map(f32::to_bits)
        .hash(&mut hasher);
    scope.fused_blur.map(f32::to_bits).hash(&mut hasher);
    scope.shadows_visible.hash(&mut hasher);
    hasher.finish()
}
/// Bodies leaving one program for the next compile of the same owner. Picture
/// bodies keep their slot in `metrics`, copied only when one is reused.
struct Retired {
    bodies: HashMap<u32, (u64, Body)>,
    metrics: Vec<crate::metrics::FrameMetrics>,
}
// Owner: the enclosing ViewportPaintPlan, then (adopted) its successor.
// Validity: the compile key; a body is reused only under an equal pass key and
// digest, never when stale. Capacity: `byte_limit` per program; during one
// compile at most the previous program's bodies (same pass only) coexist.
pub(super) struct RetainedProgramCache {
    key: Option<Key>,
    program: Option<Program>,
    byte_limit: usize,
    /// Nodes whose recorded body no longer matches what they paint: a text
    /// node whose paragraphs were laid out since it was recorded. Their bodies
    /// are recorded again before the next paint; nothing else is.
    stale_bodies: HashSet<u32>,
    /// Nodes a content edit changed. Refreshed in place; a body is recorded
    /// again only when its key changed.
    changed_nodes: HashSet<u32>,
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
            changed_nodes: HashSet::new(),
            #[cfg(test)]
            builds: 0,
            #[cfg(test)]
            body_recompiles: 0,
        }
    }
}
/// Retained work on this thread so far: bodies recorded, bodies reused by a
/// compile, and program compiles.
#[cfg(test)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct RetainedCounts {
    pub recorded: usize,
    pub reused: usize,
    pub compiles: usize,
}
#[cfg(test)]
thread_local! {
    static COUNTS: std::cell::Cell<RetainedCounts> = std::cell::Cell::default();
}
#[cfg(test)]
pub(crate) fn retained_counts_for_test() -> RetainedCounts {
    COUNTS.with(std::cell::Cell::get)
}
#[cfg(test)]
fn count(update: impl FnOnce(&mut RetainedCounts)) {
    COUNTS.with(|cell| {
        let mut counts = cell.get();
        update(&mut counts);
        cell.set(counts);
    });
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
        let reveal_without_modifiers = pass.scene_reveals.is_some() && pass.modifiers.is_empty();
        if !reveal_without_modifiers && !pass.modifiers.is_pure_translation_group() {
            self.key = None;
            self.program = None;
            return false;
        }
        let key = Key::new(pass);
        let stale = std::mem::take(&mut self.stale_bodies);
        let changed = std::mem::take(&mut self.changed_nodes);
        let mut compile = self.key != Some(key);
        if !compile && (!stale.is_empty() || !changed.is_empty()) {
            if let Some(program) = self.program.as_mut() {
                #[cfg(test)]
                {
                    self.body_recompiles += 1;
                }
                match program.refresh(pass, &stale, &changed, self.byte_limit) {
                    Some(true) => {}
                    // An opacity handed down changed: the traversal compiles.
                    Some(false) => compile = true,
                    // Over the cap or unrecordable: the ordinary walk paints it.
                    None => self.program = None,
                }
            }
        }
        if compile {
            self.program =
                Program::compile(pass, tree, self.byte_limit, self.program.take(), &stale);
            self.key = Some(key);
            #[cfg(test)]
            {
                self.builds += 1;
                count(|c| c.compiles += 1);
            }
        }
        let Some(program) = self.program.as_mut() else {
            return false;
        };
        let delta = pass.modifiers.translation_group_value().unwrap_or((0., 0.));
        program.paint(canvas, pass, delta);
        true
    }

    /// Take over a replaced plan's program so the next compile reuses its
    /// bodies; its traversal is not trusted and is always compiled again.
    pub(super) fn adopt(&mut self, older: Self) {
        self.key = None;
        self.program = older.program;
        self.stale_bodies = older.stale_bodies;
        self.changed_nodes.clear();
    }

    /// The scene moved from `previous` to `current` by a content edit of
    /// `ids` that keeps the traversal. A current program refreshes just them.
    pub(super) fn keep_across_edit(
        &mut self,
        previous: u64,
        current: u64,
        ids: impl IntoIterator<Item = u32>,
    ) {
        if self.program.is_none() {
            return;
        }
        if let Some(key) = self.key.as_mut().filter(|key| key.scene == previous) {
            key.scene = current;
            self.changed_nodes.extend(ids);
        }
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
        self.program.as_ref().map_or(0, Program::owned_bytes)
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
#[derive(Clone, Copy)]
enum ReplayBody {
    None,
    Empty,
    Fills,
    Picture,
    Live,
}

impl Body {
    fn replay_body(&self) -> ReplayBody {
        match self {
            Self::Empty => ReplayBody::Empty,
            Self::Fills(_) => ReplayBody::Fills,
            Self::Picture(_, _) => ReplayBody::Picture,
            Self::Live => ReplayBody::Live,
        }
    }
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
    /// `body_digest` of `body`; unused for a fallback node.
    body_digest: u64,
    fallback: bool,
    has_children: bool,
    inherited_opacity: f32,
    depth: usize,
}
impl Node {
    /// Retained allocations outside the program's vectors. All fill commands
    /// for a body share one SkPath, regardless of how many paints it uses.
    fn recorded_bytes(&self) -> usize {
        let body = match &self.body {
            Body::Fills(fills) => {
                let paths = fills
                    .first()
                    .map_or(0, |fill| fill.path.approximate_bytes_used());
                (fills.capacity() * std::mem::size_of::<FillCommand>()).saturating_add(paths)
            }
            Body::Picture(picture, _) => picture.approximate_bytes_used(),
            Body::Live | Body::Empty => 0,
        };
        let clip = self
            .scope
            .as_ref()
            .and_then(|scope| scope.clip_path.as_ref());
        body.saturating_add(clip.map_or(0, Path::approximate_bytes_used))
    }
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
#[cfg(feature = "blood")]
#[path = "retained_blood.rs"]
mod blood;

struct Program {
    nodes: Vec<Node>,
    runtime: Vec<Runtime>,
    exits: Vec<usize>,
    // Picture counters share one program-owned allocation, absent for plain fills.
    // Indices stay valid until this program is dropped; capacity is part of its cap.
    picture_metrics: Vec<crate::metrics::FrameMetrics>,
    /// Slots a refreshed body stopped using, handed out before new ones.
    free_metrics: Vec<usize>,
    /// What every body here was drawn under.
    pass: PassKey,
    recorded_bytes: usize,
    #[cfg(test)]
    metrics_growths: usize,
}
impl Program {
    fn owned_bytes(&self) -> usize {
        self.recorded_bytes
            .saturating_add(self.nodes.capacity() * std::mem::size_of::<Node>())
            .saturating_add(self.runtime.capacity() * std::mem::size_of::<Runtime>())
            .saturating_add(self.exits.capacity() * std::mem::size_of::<usize>())
            .saturating_add(
                self.picture_metrics.capacity()
                    * std::mem::size_of::<crate::metrics::FrameMetrics>(),
            )
            .saturating_add(self.free_metrics.capacity() * std::mem::size_of::<usize>())
    }

    /// Bodies of `previous` whose digest still matches are moved, not recorded;
    /// `stale` ones never are. The rest of `previous` is freed on return, and
    /// all of it at once when it was drawn under another pass.
    fn compile(
        pass: &PaintPass,
        tree: &PaintTree,
        cap: usize,
        previous: Option<Program>,
        stale: &HashSet<u32>,
    ) -> Option<Self> {
        let key = PassKey::new(pass);
        let mut retired = previous
            .filter(|previous| previous.pass == key)
            .map(|previous| previous.retire(stale));
        let selected: HashSet<u32> = pass.modifiers.active_translation_roots().collect();
        let mut program = Self {
            nodes: Vec::new(),
            runtime: Vec::new(),
            exits: Vec::new(),
            picture_metrics: Vec::new(),
            free_metrics: Vec::new(),
            pass: key,
            recorded_bytes: 0,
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
            if !shape.visible {
                continue;
            }
            if !active.enter(id) {
                return None;
            }
            let (parent, opacity) = (*parent, *opacity);
            let children = tree.children_of(id);
            let index = program.nodes.len();
            let child_opacity = program.compile_node(
                pass,
                shape,
                parent,
                opacity,
                frames.len() - 1,
                &selected,
                !children.is_empty(),
                cap,
                &mut retired,
            )?;
            if !program.nodes[index].fallback && !children.is_empty() {
                frames.push((Some(index), children.iter(), child_opacity));
            } else {
                active.leave(id);
            }
        }
        let runtime_bytes = program
            .nodes
            .len()
            .checked_mul(std::mem::size_of::<Runtime>() + std::mem::size_of::<usize>())?;
        if program.owned_bytes().checked_add(runtime_bytes)? > cap {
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
        if program.owned_bytes() > cap {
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
        retired: &mut Option<Retired>,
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
        let digest = scope
            .as_ref()
            .map_or(0, |scope| body_digest(pass, id, scope));
        let body = match scope.as_ref() {
            None => Body::Empty,
            Some(scope) => match self.adopt_body(retired, id, digest)? {
                Some(body) => body,
                None => self.compile_body(pass, s, eff, scope, None)?,
            },
        };
        let node = Node {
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
            body_digest: digest,
            fallback,
            has_children,
            inherited_opacity: opacity,
            depth,
        };
        self.recorded_bytes = self.recorded_bytes.checked_add(node.recorded_bytes())?;
        self.nodes.push(node);
        if self.owned_bytes() > cap {
            return None;
        }
        Some(child_opacity)
    }
    /// Refresh `stale` (body always recorded again) and `changed` nodes (body
    /// recorded only under a new digest) in place. `Some(false)`, before any
    /// write, when an opacity handed down may have changed: compile instead.
    fn refresh(
        &mut self,
        pass: &PaintPass,
        stale: &HashSet<u32>,
        changed: &HashSet<u32>,
        cap: usize,
    ) -> Option<bool> {
        // A fallback node keeps compile-time state (its cull, scope, box)
        // that nothing here re-derives: compile, reusing every body.
        if self
            .nodes
            .iter()
            .any(|node| node.fallback && changed.contains(&node.id))
        {
            return Some(false);
        }
        let targets: Vec<usize> = (0..self.nodes.len())
            .filter(|&i| {
                let node = &self.nodes[i];
                !node.fallback && (stale.contains(&node.id) || changed.contains(&node.id))
            })
            .collect();
        // A changed node drawn outside this program (off-plan, or inside a
        // fallback) still counts toward a translucent ancestor's alpha layer.
        let refreshed: HashSet<u32> = targets.iter().map(|&i| self.nodes[i].id).collect();
        if changed
            .iter()
            .any(|&id| !refreshed.contains(&id) && has_translucent_ancestor(pass, id))
        {
            return Some(false);
        }
        let mut scopes = Vec::with_capacity(targets.len());
        for &index in &targets {
            if !self.ancestors_hand_down_the_same_opacity(pass, index)? {
                return Some(false);
            }
            let node = &self.nodes[index];
            let s = pass.pool.get(node.id)?;
            let eff = EffectiveLocal::from_shape(s);
            let scope = walk::prepare_node_scope(pass, s, s, eff, node.inherited_opacity, false);
            if node.end > index && scope.body_opacity != node.scope.as_ref()?.body_opacity {
                return Some(false);
            }
            scopes.push((index, s, eff, scope));
        }
        for (index, s, eff, scope) in scopes {
            let node = &self.nodes[index];
            let digest = body_digest(pass, node.id, &scope);
            let record = stale.contains(&node.id) || node.body_digest != digest;
            let metrics_slot = match &node.body {
                Body::Picture(_, slot) => Some(*slot),
                _ => None,
            };
            self.recorded_bytes = self.recorded_bytes.checked_sub(node.recorded_bytes())?;
            if record {
                let body = self.compile_body(pass, s, eff, &scope, metrics_slot)?;
                if let (Some(slot), false) = (metrics_slot, matches!(body, Body::Picture(..))) {
                    self.free_metrics.try_reserve(1).ok()?;
                    self.free_metrics.push(slot);
                }
                self.nodes[index].body = body;
                self.nodes[index].body_digest = digest;
            }
            let node = &mut self.nodes[index];
            node.subpixel =
                is_subpixel_leaf(s, pass.pool, pass.factor, pass.modifiers, pass.text_layout);
            node.eff = eff;
            node.base = local_matrix(&eff);
            node.scope = Some(scope);
            self.recorded_bytes = self
                .recorded_bytes
                .checked_add(self.nodes[index].recorded_bytes())?;
            if self.owned_bytes() > cap {
                return None;
            }
        }
        Some(true)
    }
    /// Whether every ancestor still hands its subtree the opacity it was
    /// compiled with: a body edit can change whether one needs an alpha layer.
    fn ancestors_hand_down_the_same_opacity(&self, pass: &PaintPass, index: usize) -> Option<bool> {
        let mut parent = self.nodes[index].parent;
        while let Some(p) = parent {
            let node = &self.nodes[p];
            let s = pass.pool.get(node.id)?;
            if s.opacity < 1. {
                let eff = EffectiveLocal::from_shape(s);
                let scope =
                    walk::prepare_node_scope(pass, s, s, eff, node.inherited_opacity, false);
                if scope.body_opacity != node.scope.as_ref()?.body_opacity {
                    return Some(false);
                }
            }
            parent = node.parent;
        }
        Some(true)
    }
    /// This program's bodies, keyed by node, for the next compile to reuse.
    fn retire(self, stale: &HashSet<u32>) -> Retired {
        let bodies = self
            .nodes
            .into_iter()
            .filter(|node| !node.fallback && !stale.contains(&node.id))
            .map(|node| (node.id, (node.body_digest, node.body)))
            .collect();
        Retired {
            bodies,
            metrics: self.picture_metrics,
        }
    }
    /// Move `id`'s retired body here when its digest matches.
    fn adopt_body(
        &mut self,
        retired: &mut Option<Retired>,
        id: u32,
        digest: u64,
    ) -> Option<Option<Body>> {
        let Some(retired) = retired.as_mut() else {
            return Some(None);
        };
        let Some((_, body)) = retired.bodies.remove(&id).filter(|(old, _)| *old == digest) else {
            return Some(None);
        };
        #[cfg(test)]
        if matches!(body, Body::Fills(_) | Body::Picture(..)) {
            count(|c| c.reused += 1);
        }
        let Body::Picture(picture, slot) = body else {
            return Some(Some(body));
        };
        let counts = retired.metrics[slot];
        Some(Some(Body::Picture(picture, self.push_counts(counts)?)))
    }
    fn push_counts(&mut self, counts: crate::metrics::FrameMetrics) -> Option<usize> {
        if let Some(slot) = self.free_metrics.pop() {
            self.picture_metrics[slot] = counts;
            return Some(slot);
        }
        let index = self.picture_metrics.len();
        #[cfg(test)]
        let previous_capacity = self.picture_metrics.capacity();
        self.picture_metrics.try_reserve(1).ok()?;
        self.picture_metrics.push(counts);
        #[cfg(test)]
        if self.picture_metrics.capacity() != previous_capacity {
            self.metrics_growths += 1;
        }
        Some(index)
    }
    fn compile_body(
        &mut self,
        pass: &PaintPass,
        s: &Shape,
        eff: EffectiveLocal,
        scope: &NodeScope,
        metrics_slot: Option<usize>,
    ) -> Option<Body> {
        // Effect construction can depend on the actual Canvas/device sigma or
        // backdrop. Retain its source and execute the shared intrinsic owner
        // under live CTM; group/child scope handling remains compiled.
        if !s.effects.is_empty() {
            return Some(Body::Live);
        }
        // A program fill's pixels are the program's, evaluated now (its clock,
        // pointer and state move without an edit): never record it. A picture
        // picks its texture and its filter by its size on the screen, which a
        // recording does not know.
        let live = |paint: &UserPaint| {
            matches!(paint, UserPaint::Program { .. } | UserPaint::Image { .. })
        };
        if matches!(s.kind, Kind::Image) || s.fills.iter().any(|f| f.visible && live(&f.paint)) {
            return Some(Body::Live);
        }
        let simple =
            s.strokes.is_empty() && !matches!(s.kind, Kind::Text | Kind::Instance | Kind::Slice);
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
                        pass.edges().for_thickness(
                            crate::render::geometry::silhouette_min_thickness(s, &eff),
                        ),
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
            #[cfg(test)]
            count(|c| c.recorded += 1);
            return Some(Body::Fills(fills));
        }
        let mut recorder = PictureRecorder::new();
        let mut bounds = scope.body_rect;
        bounds.outset((1., 1.));
        let canvas = recorder.begin_recording(bounds, false);
        let (_, counts) = telemetry::capture_body_metrics(|| {
            walk::paint_body(
                canvas,
                pass,
                s,
                eff,
                scope.body_opacity,
                scope.shadows_visible,
                scope.fused_blur,
                Matrix::new_identity(),
                None,
            )
        });
        let picture = recorder.finish_recording_as_picture(None)?;
        #[cfg(test)]
        count(|c| c.recorded += 1);
        if let Some(slot) = metrics_slot {
            self.picture_metrics[slot] = counts;
            return Some(Body::Picture(picture, slot));
        }
        Some(Body::Picture(picture, self.push_counts(counts)?))
    }
    fn paint(&mut self, canvas: &Canvas, pass: &PaintPass, delta: (f32, f32)) {
        #[cfg(not(feature = "blood"))]
        self.paint_reference(canvas, pass, delta);
        #[cfg(feature = "blood")]
        blood::paint(self, canvas, pass, delta);
    }

    #[cfg(not(feature = "blood"))]
    fn paint_reference(&mut self, canvas: &Canvas, pass: &PaintPass, delta: (f32, f32)) {
        let viewport_ctm = canvas.local_to_device();
        let mut index = 0;
        self.exits.clear();
        while index < self.nodes.len() {
            while self
                .exits
                .last()
                .is_some_and(|i| self.nodes[*i].end < index)
            {
                let exited = self.exits.pop().expect("pending retained exit");
                self.exit_node(canvas, pass, exited);
            }
            let node = &self.nodes[index];
            if node.subpixel {
                index = node.end + 1;
                continue;
            }
            if node.fallback {
                self.paint_fallback(canvas, pass, index, &viewport_ctm);
                index = node.end + 1;
                continue;
            }
            if !self.enter_node(canvas, pass, index, delta, &viewport_ctm) {
                index = self.nodes[index].end + 1;
                continue;
            }
            if self.nodes[index].has_children {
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

    fn parent_matrices(&self, node: &Node, viewport_ctm: &M44) -> (Matrix, M44) {
        node.parent.map_or_else(
            || (Matrix::new_identity(), viewport_ctm.clone()),
            |parent| (self.runtime[parent].world, self.runtime[parent].ctm.clone()),
        )
    }

    fn paint_fallback(&self, canvas: &Canvas, pass: &PaintPass, index: usize, viewport_ctm: &M44) {
        let node = &self.nodes[index];
        let (parent_world, parent_ctm) = self.parent_matrices(node, viewport_ctm);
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
    }

    #[cfg(not(feature = "blood"))]
    fn enter_node(
        &mut self,
        canvas: &Canvas,
        pass: &PaintPass,
        index: usize,
        delta: (f32, f32),
        viewport_ctm: &M44,
    ) -> bool {
        let node = &self.nodes[index];
        let (parent_world, parent_ctm) = self.parent_matrices(node, viewport_ctm);
        crate::metrics::bump_paint_walk_nodes();
        let reveal = pass.scene_reveals.and_then(|plan| plan.nodes.get(&node.id));
        if reveal.is_some_and(|reveal| reveal.opacity <= 0.) {
            return false;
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
            return false;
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
        let body = if !intersects {
            ReplayBody::None
        } else if clip != 1. {
            ReplayBody::Live
        } else {
            node.body.replay_body()
        };
        self.draw_replay_body(canvas, pass, index, body);
        scope.clip_children(canvas);
        true
    }

    fn draw_replay_body(&self, canvas: &Canvas, pass: &PaintPass, index: usize, body: ReplayBody) {
        let node = &self.nodes[index];
        match body {
            ReplayBody::None => {}
            ReplayBody::Fills => {
                let Body::Fills(fills) = &node.body else {
                    unreachable!("recorded fill body")
                };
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
            ReplayBody::Empty => {
                telemetry::bump_paint_kind(&node.kind);
                bump_save_layer_count(0);
            }
            ReplayBody::Picture => {
                let Body::Picture(picture, counts) = &node.body else {
                    unreachable!("recorded picture body")
                };
                canvas.draw_picture(picture, None, None);
                replay_counts(&self.picture_metrics[*counts]);
            }
            ReplayBody::Live => {
                let shape = pass.pool.get(node.id).expect("retained scene epoch");
                let scope = node.scope.as_ref().expect("compiled scope");
                let runtime = &self.runtime[index];
                walk::paint_body(
                    canvas,
                    pass,
                    shape,
                    runtime.eff.expect("live effective local"),
                    scope.body_opacity,
                    scope.shadows_visible,
                    scope.fused_blur,
                    runtime.world,
                    None,
                );
            }
        }
    }

    #[cfg(not(feature = "blood"))]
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
/// Whether a pool ancestor of `id` may paint its subtree through an alpha
/// layer, a decision that counts every drawable below it.
fn has_translucent_ancestor(pass: &PaintPass, id: u32) -> bool {
    let mut current = pass.pool.get(id).map(|s| s.parent);
    for _ in 0..=u16::MAX {
        let Some(shape) = current.filter(|&p| p != 0).and_then(|p| pass.pool.get(p)) else {
            return false;
        };
        if shape.opacity < 1. {
            return true;
        }
        current = Some(shape.parent);
    }
    true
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

    /// With one of these a body is recorded as a picture, not as fills.
    fn stroke() -> crate::scene::paint_data::Stroke {
        use crate::scene::paint_data::{BlendMode, Stroke, StrokeCap, StrokePosition};
        Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position: StrokePosition::Inside,
            cap: StrokeCap::Butt,
            opacity: 1.,
            width: 1.,
            dash: Vec::new(),
            dash_phase: 0.,
            paint: UserPaint::Solid { rgba: 0x112233ff },
            border_contour: None,
        }
    }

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
            paint_data::{BlendMode, Fill, Paint as UserPaint},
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
                shape.strokes.push(stroke());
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
            isolate_wide_blurs: false,
            blur_sigma_cap: f32::INFINITY,
            show_shadows: true,
            screen_scale: 1.0,
            paint_slice_guides: false,
            paint_component_set_outlines: false,
            component_set_outline_trace: None,
            guide_backdrop: None,
            backdrop_capture: None,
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
            pool.upsert(Shape {
                id,
                parent: id - 1,
                kind: Kind::Frame,
                ..Shape::default()
            });
        }
        let ids = (1..=DEPTH).collect();
        let tree = PaintTree::new(&ids, &pool);
        let modifiers = crate::scene::modifiers::Modifiers::new();
        let program = Program::compile(
            &pass(&pool, &modifiers),
            &tree,
            MAX_RETAINED_BYTES,
            None,
            &HashSet::new(),
        )
        .unwrap();
        assert_eq!(program.nodes.len(), DEPTH as usize);
        assert_eq!(program.nodes.last().unwrap().id, DEPTH);
        assert!(program
            .nodes
            .iter()
            .all(|node| node.end + 1 == program.nodes.len()));
    }

    #[test]
    fn replacing_fill_bodies_releases_the_old_paths_and_commands() {
        let (pool, mods, tree) = fixture(2, false);
        let pass = pass(&pool, &mods);
        let mut program =
            Program::compile(&pass, &tree, usize::MAX, None, &HashSet::new()).unwrap();
        let cap = program.owned_bytes();
        let stale = HashSet::from([2]);
        for _ in 0..4 {
            assert_eq!(
                program.refresh(&pass, &stale, &HashSet::new(), cap),
                Some(true)
            );
            assert_eq!(program.owned_bytes(), cap);
        }
    }

    #[test]
    fn a_compile_moves_matching_bodies_and_charges_them_to_the_same_cap() {
        let (mut pool, mods, tree) = fixture(3, true);
        let none = HashSet::new();
        let first = Program::compile(&pass(&pool, &mods), &tree, usize::MAX, None, &none).unwrap();
        let bytes = first.owned_bytes();
        let RetainedCounts {
            recorded, reused, ..
        } = retained_counts_for_test();
        let counts = || {
            let c = retained_counts_for_test();
            (c.recorded, c.reused)
        };
        let second =
            Program::compile(&pass(&pool, &mods), &tree, bytes, Some(first), &none).unwrap();
        assert_eq!(
            second.owned_bytes(),
            bytes,
            "a reused body costs what it cost"
        );
        assert_eq!(counts(), (recorded, reused + 3));

        let stale = HashSet::from([2]);
        let third =
            Program::compile(&pass(&pool, &mods), &tree, bytes, Some(second), &stale).unwrap();
        assert_eq!(
            counts(),
            (recorded + 1, reused + 5),
            "stale is never reused"
        );
        let mut edited = pool.get(3).unwrap().clone();
        edited.w += 1.;
        pool.upsert(edited);
        let fourth =
            Program::compile(&pass(&pool, &mods), &tree, usize::MAX, Some(third), &none).unwrap();
        assert_eq!(counts(), (recorded + 2, reused + 7), "a new paint stamp");
        let mut zoomed = pass(&pool, &mods);
        zoomed.factor = 2.;
        let fifth = Program::compile(&zoomed, &tree, usize::MAX, Some(fourth), &none).unwrap();
        assert_eq!(counts(), (recorded + 5, reused + 7), "another pass");
        let cap = fifth.owned_bytes() - 1;
        assert!(Program::compile(&zoomed, &tree, cap, Some(fifth), &none).is_none());
    }

    /// Fills/Picture churn across nodes: every Picture body's counter slot is
    /// its own and holds what a fresh compile records for it.
    #[test]
    fn refresh_keeps_picture_metrics_attributed_to_their_bodies() {
        use crate::scene::paint_data::ImageRef;
        let (mut pool, mods, tree) = fixture(6, false);
        let image = || UserPaint::Image {
            image: ImageRef {
                asset_id: 77,
                ..Default::default()
            },
        };
        let none = HashSet::new();
        let mut program =
            Program::compile(&pass(&pool, &mods), &tree, usize::MAX, None, &none).unwrap();
        let mut seed = 0x9e3779b97f4a7c15u64;
        for round in 0..400 {
            let mut changed = HashSet::new();
            for _ in 0..(1 + round % 3) {
                seed ^= seed << 13;
                seed ^= seed >> 7;
                seed ^= seed << 17;
                let id = 1 + (seed % 6) as u32;
                let mut s = pool.get(id).unwrap().clone();
                let (strokes, paint) = match (seed >> 8) % 4 {
                    0 => (vec![], UserPaint::Solid { rgba: 0x336699ff }),
                    1 => (vec![stroke()], UserPaint::Solid { rgba: 0x336699ff }),
                    2 => (vec![], image()),
                    _ => (vec![stroke(), stroke()], image()),
                };
                s.strokes = strokes;
                s.fills[0].paint = paint;
                pool.upsert(s);
                changed.insert(id);
            }
            let p = pass(&pool, &mods);
            assert_eq!(program.refresh(&p, &none, &changed, usize::MAX), Some(true));
            if round % 7 == 0 {
                program = Program::compile(&p, &tree, usize::MAX, Some(program), &none).unwrap();
            }
            let fresh = Program::compile(&p, &tree, usize::MAX, None, &none).unwrap();
            let mut used = HashSet::new();
            for (a, b) in program.nodes.iter().zip(&fresh.nodes) {
                assert_eq!(a.id, b.id);
                match (&a.body, &b.body) {
                    (Body::Picture(_, sa), Body::Picture(_, sb)) => {
                        assert!(used.insert(*sa), "slot {sa} shared (round {round})");
                        assert!(
                            !program.free_metrics.contains(sa),
                            "live slot {sa} is free (round {round})"
                        );
                        let (ma, mb) = (program.picture_metrics[*sa], fresh.picture_metrics[*sb]);
                        assert_eq!(
                            (ma.paint, ma.save_layers),
                            (mb.paint, mb.save_layers),
                            "node {} round {round}",
                            a.id
                        );
                    }
                    (Body::Fills(_), Body::Fills(_))
                    | (Body::Empty, Body::Empty)
                    | (Body::Live, Body::Live) => {}
                    _ => panic!("body kinds differ for node {} round {round}", a.id),
                }
            }
            assert!(
                program.picture_metrics.len() <= 6,
                "slots grew to {} (round {round})",
                program.picture_metrics.len()
            );
        }
    }

    #[test]
    fn picture_metrics_capacity_is_fully_charged_to_the_owned_byte_cap() {
        let (pool, mods, tree) = fixture(1, true);
        let pass = pass(&pool, &mods);
        let program = Program::compile(&pass, &tree, usize::MAX, None, &HashSet::new()).unwrap();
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
            program.owned_bytes(),
            expected,
            "include unused metrics capacity, not just its length"
        );
        assert!(Program::compile(&pass, &tree, expected, None, &HashSet::new()).is_some());
        assert!(Program::compile(&pass, &tree, expected - 1, None, &HashSet::new()).is_none());
    }

    #[test]
    fn picture_metrics_allocate_in_batches_and_scalar_paint_reuses_them() {
        const NODES: u32 = 10_000;
        let (pool, mut mods, tree) = fixture(NODES, true);
        let mut program = Program::compile(
            &pass(&pool, &mods),
            &tree,
            MAX_RETAINED_BYTES,
            None,
            &HashSet::new(),
        )
        .unwrap();
        assert_eq!(program.picture_metrics.len(), NODES as usize);
        assert!(
            program.metrics_growths <= 32,
            "metrics vector must not allocate separately for every picture"
        );
        eprintln!("retained-picture-storage nodes={NODES} node_size={} metrics_size={} metrics_capacity={} metrics_growths={} owned_bytes={}", std::mem::size_of::<Node>(), std::mem::size_of::<crate::metrics::FrameMetrics>(), program.picture_metrics.capacity(), program.metrics_growths, program.owned_bytes());
        let growths = program.metrics_growths;
        let mut surface = skia_safe::surfaces::raster_n32_premul((192, 192)).unwrap();
        for delta in [(0.375, 0.625), (2.125, -1.375)] {
            mods.update_translation_group(delta.0, delta.1);
            program.paint(surface.canvas(), &pass(&pool, &mods), delta);
        }
        assert_eq!(program.metrics_growths, growths);
        let (pool, mods, tree) = fixture(NODES, false);
        let plain = Program::compile(
            &pass(&pool, &mods),
            &tree,
            MAX_RETAINED_BYTES,
            None,
            &HashSet::new(),
        )
        .unwrap();
        assert_eq!(
            plain.picture_metrics.capacity(),
            0,
            "plain nodes allocate no picture counters"
        );
        assert_eq!(plain.metrics_growths, 0);
        eprintln!(
            "retained-plain-storage nodes={NODES} node_size={} owned_bytes={}",
            std::mem::size_of::<Node>(),
            plain.owned_bytes()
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
        // Every byte here is a node fewer under the cap: body reuse adds one
        // digest per node; its pass key is stored once per program.
        assert!(node <= 336, "retained node grew to {node} bytes");
    }
}
