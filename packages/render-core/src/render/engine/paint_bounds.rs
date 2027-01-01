//! The physical hierarchy's paint projection, shared by indexing and texture
//! invalidation. A descendant's pixels pass through every ancestor layer filter;
//! their support adds in world space after mapping the descendant's local paint.
//! No retained cache: the stack and cycle guard belong to this one traversal.

use std::collections::{HashMap, HashSet};

use crate::render::effects::{subtree_effect_outset_per_side, subtree_sample_outset_per_side};
use crate::scene::modifiers::{EffectiveLocal, Modifiers};
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::{local_affine, Aabb, Affine, ShapeSource, ROOT_PARENT};
use crate::scratch::{scratch_pool, Recycled};

/// Paint extends in the body's local axes. Its full envelope must rotate and
/// shear with the body before becoming a world-space axis-aligned rectangle.
pub(super) fn world_paint_bounds(
    world: &Affine,
    [left, top, right, bottom]: [f32; 4],
    [out_left, out_top, out_right, out_bottom]: [f32; 4],
) -> Aabb {
    world.map_rect_aabb_ltrb(
        left - out_left,
        top - out_top,
        right + out_right,
        bottom + out_bottom,
    )
}

/// Project a single resource owner's painted body, including its current text
/// ink or instance content. Only its own ancestor chain is read for placement.
pub(super) fn resource_paint_bounds(
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    shape: &Shape,
    layouts: &dyn crate::render::text::TextLayoutProvider,
) -> Option<Aabb> {
    let local = modifiers.effective_local(shape);
    let world = pool
        .parent_world_affine(shape.id, modifiers)?
        .concat(&local_affine(&local));
    let body = crate::render::paint_extent::body_paint_extent(shape, local.w, local.h, || {
        layouts.layout(shape.id)
    });
    let reach =
        crate::render::instances::subtree_painted_outset_per_side(pool, shape, modifiers, layouts);
    Some(world_paint_bounds(&world, body, reach))
}

#[derive(Clone, Copy)]
#[cfg_attr(feature = "blood", repr(C))]
struct Context {
    world: Affine,
    /// What ancestor filters SAMPLE around this node's pixels: the tile
    /// scratch margin a bake must hold.
    filter_support: [f32; 2],
    /// How far ancestor effects may carry this node's pixels: its indexed
    /// bounds. Includes a program effect's bleed, which samples its own
    /// node image and so claims no margin.
    bounds_support: [f32; 2],
    /// This node or an ancestor is not visible: the paint walk skips it.
    hidden: bool,
}

impl Context {
    const ROOT: Self = Self {
        world: Affine::IDENTITY,
        filter_support: [0.0; 2],
        bounds_support: [0.0; 2],
        hidden: false,
    };

    #[cfg(feature = "blood")]
    fn descend(mut self, shape: &Shape, local: &EffectiveLocal) -> Self {
        unsafe extern "C" {
            fn crystal_project_child(
                context: *mut Context,
                local: *const Affine,
                sample: f32,
                effect: f32,
                visible: bool,
            );
        }
        let transform = local_affine(local);
        // SAFETY: both repr(C) values live for this call and do not alias.
        crate::blood::checked(|| unsafe {
            crystal_project_child(
                &mut self,
                &transform,
                subtree_sample_outset_per_side(shape)[0],
                subtree_effect_outset_per_side(shape)[0],
                shape.visible,
            )
        });
        self
    }

    #[cfg(not(feature = "blood"))]
    fn descend(self, shape: &Shape, local: &EffectiveLocal) -> Self {
        let world = self.world.concat(&local_affine(local));
        let grow = |support: [f32; 2], reach: f32| {
            let x = world.map_vector(reach, 0.0);
            let y = world.map_vector(0.0, reach);
            [
                support[0] + x.0.abs() + y.0.abs(),
                support[1] + x.1.abs() + y.1.abs(),
            ]
        };
        Self {
            world,
            filter_support: grow(
                self.filter_support,
                subtree_sample_outset_per_side(shape)[0],
            ),
            bounds_support: grow(
                self.bounds_support,
                subtree_effect_outset_per_side(shape)[0],
            ),
            hidden: self.hidden || !shape.visible,
        }
    }
}

enum Frame {
    Root(u32),
    Child(u32, Context),
}

pub(super) struct ProjectedNode {
    pub id: u32,
    pub local: EffectiveLocal,
    pub world: Affine,
    pub ancestor_filter_support: [f32; 2],
}

pub(super) struct PaintBoundsWalk<'a> {
    pool: &'a dyn ShapeSource,
    modifiers: &'a Modifiers,
    stack: Vec<Frame>,
    visited: HashSet<u32>,
    relevant_children: Option<HashMap<u32, Vec<u32>>>,
}

impl<'a> PaintBoundsWalk<'a> {
    pub fn new(pool: &'a dyn ShapeSource, modifiers: &'a Modifiers, roots: &[u32]) -> Self {
        // A selected parent already projects its physical children. Starting
        // those children independently would compose the same ancestor chain
        // before the visited guard can help. Keep only boundary entry points;
        // a missing parent must not suppress a live forward-referenced child.
        let seeds: HashSet<_> = roots.iter().copied().collect();
        let stack = roots
            .iter()
            .copied()
            .filter(|&id| {
                pool.get(id).is_none_or(|shape| {
                    shape.parent == ROOT_PARENT
                        || !seeds.contains(&shape.parent)
                        || pool.get(shape.parent).is_none()
                })
            })
            .map(Frame::Root)
            .collect();
        Self {
            pool,
            modifiers,
            stack,
            visited: HashSet::new(),
            relevant_children: None,
        }
    }

    /// Traverse only a region's ancestor-closed projection, never siblings that
    /// cannot contribute. Seed boundary roots once so shared ancestor chains
    /// are composed once rather than once per candidate. Tests only: the bleed
    /// query projects just the nodes carrying effects (`ContextMemo`), and this
    /// full projection is the reference it is held to.
    #[cfg(test)]
    pub fn relevant(
        pool: &'a dyn ShapeSource,
        modifiers: &'a Modifiers,
        relevant: &'a HashSet<u32>,
    ) -> Self {
        let mut walk = Self::new(pool, modifiers, &[]);
        let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
        for &id in relevant {
            let Some(shape) = pool.get(id) else { continue };
            if relevant.contains(&shape.parent) {
                children.entry(shape.parent).or_default().push(id);
            } else {
                walk.stack.push(Frame::Root(id));
            }
        }
        walk.relevant_children = Some(children);
        walk
    }

    fn parent_context(&self, id: u32) -> Option<Context> {
        let mut chain =
            crate::scene::shapes_pool::parent_chain(self.pool, self.pool.get(id)?.parent);
        let ancestors: Vec<_> = chain.by_ref().collect();
        if chain.cyclic {
            return None;
        }
        let mut context = Context::ROOT;
        for shape in ancestors.into_iter().rev() {
            context = context.descend(shape, &self.modifiers.effective_local(shape));
        }
        Some(context)
    }
}

impl Iterator for PaintBoundsWalk<'_> {
    type Item = ProjectedNode;

    fn next(&mut self) -> Option<Self::Item> {
        self.next_with_visibility().map(|(node, _)| node)
    }
}

impl PaintBoundsWalk<'_> {
    /// The next projected node and whether it is hidden: its own `visible`
    /// flag or an ancestor's is off, so the tile paint walk never draws it.
    pub fn next_with_visibility(&mut self) -> Option<(ProjectedNode, bool)> {
        while let Some(frame) = self.stack.pop() {
            let id = match &frame {
                Frame::Root(id) | Frame::Child(id, _) => *id,
            };
            if !self.visited.insert(id) {
                continue;
            }
            let Some(shape) = self.pool.get(id) else {
                continue;
            };
            let parent = match frame {
                Frame::Root(_) => match self.parent_context(id) {
                    Some(context) => context,
                    None => continue,
                },
                Frame::Child(_, context) => context,
            };
            let local = self.modifiers.effective_local(shape);
            let context = parent.descend(shape, &local);
            let children = match &self.relevant_children {
                Some(children) => children.get(&id).map_or(&[][..], Vec::as_slice),
                None => self.pool.children_of(id),
            };
            for &child in children {
                self.stack.push(Frame::Child(child, context));
            }
            return Some((
                ProjectedNode {
                    id,
                    local,
                    world: context.world,
                    ancestor_filter_support: parent.bounds_support,
                },
                context.hidden,
            ));
        }
        None
    }
}

/// One node's paint context: its world matrix, the filter support its
/// ancestors apply to its pixels, and the support it passes to its children.
pub(super) struct NodeContext {
    pub world: Affine,
    pub parent_filter_support: [f32; 2],
    pub filter_support: [f32; 2],
    /// `ProjectedNode::ancestor_filter_support` for this node's bounds.
    pub parent_bounds_support: [f32; 2],
}

scratch_pool!(CONTEXTS: HashMap<u32, Option<Context>>);
scratch_pool!(CONTEXT_CHAIN: Vec<u32>);

/// Paint contexts for chosen nodes, composing each shared ancestor chain once.
/// A query that only needs the nodes carrying effects asks for those, instead
/// of projecting every node of a region the way [`PaintBoundsWalk`] does. Lives
/// for one query: the memo is not invalidated, so it must not outlast the pool
/// or modifiers it read.
pub(super) struct ContextMemo<'a> {
    pool: &'a dyn ShapeSource,
    modifiers: &'a Modifiers,
    after: Recycled<HashMap<u32, Option<Context>>>,
    chain: Recycled<Vec<u32>>,
}

impl<'a> ContextMemo<'a> {
    pub fn new(pool: &'a dyn ShapeSource, modifiers: &'a Modifiers) -> Self {
        Self {
            pool,
            modifiers,
            after: CONTEXTS.acquire(),
            chain: CONTEXT_CHAIN.acquire(),
        }
    }

    /// The context `id` paints in, or `None` when it is missing or its
    /// ancestor chain is longer than the walk's cycle guard allows. A missing
    /// parent is treated as the root, as the walk treats it.
    pub fn context(&mut self, id: u32) -> Option<NodeContext> {
        let shape = self.pool.get(id)?;
        let parent = if shape.parent == ROOT_PARENT || self.pool.get(shape.parent).is_none() {
            Context::ROOT
        } else {
            self.after(shape.parent)?
        };
        let own = self.after(id)?;
        Some(NodeContext {
            world: own.world,
            parent_filter_support: parent.filter_support,
            filter_support: own.filter_support,
            parent_bounds_support: parent.bounds_support,
        })
    }

    pub fn projected_node(&mut self, id: u32) -> Option<ProjectedNode> {
        let shape = self.pool.get(id)?;
        let context = self.context(id)?;
        Some(ProjectedNode {
            id,
            local: self.modifiers.effective_local(shape),
            world: context.world,
            ancestor_filter_support: context.parent_bounds_support,
        })
    }

    /// The context below `id`: what its children inherit.
    fn after(&mut self, id: u32) -> Option<Context> {
        if let Some(&memo) = self.after.get(&id) {
            return memo;
        }
        self.chain.clear();
        self.pool.get(id)?;
        let mut parents = crate::scene::shapes_pool::parent_chain(self.pool, id);
        let mut base = Some(Context::ROOT);
        for current in parents.by_ref() {
            self.chain.push(current.id);
            if let Some(&memo) = self.after.get(&current.parent) {
                base = memo;
                break;
            }
        }
        if parents.cyclic {
            base = None;
        }
        let mut context = base;
        for &id in self.chain.iter().rev() {
            let shape = self
                .pool
                .get(id)
                .expect("ancestor belongs to the borrowed source");
            context = context.map(|c| c.descend(shape, &self.modifiers.effective_local(shape)));
            self.after.insert(shape.id, context);
        }
        context
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
    use crate::scene::shape::Kind;
    use crate::scene::shapes_pool::ShapesPool;

    fn scene(count: usize, structure: &str) -> ShapesPool {
        let mut pool = ShapesPool::new();
        for index in 0..count {
            let id = index as u32 + 1;
            let parent = match structure {
                "frame" if id > 1 => 1,
                "depth-32" if index % 32 > 0 => id - 1,
                _ => ROOT_PARENT,
            };
            pool.upsert(Shape {
                id,
                parent,
                kind: Kind::Frame,
                clip_content: false,
                x: (index % 64) as f32 * 72.0,
                y: (index / 64) as f32 * 72.0,
                w: 63.0,
                h: 128.0,
                rotation: if index % 7 == 0 { 13.0 } else { 0.0 },
                effects: if index % 3 == 0 {
                    vec![Effect {
                        program: None,
                        kind: EffectKind::Blur,
                        visible: true,
                        radius: 12.0,
                        blend_mode: BlendMode::Normal,
                        rgba: 0,
                        offset: (0.0, 0.0),
                        spread: 0.0,
                    }]
                } else {
                    vec![]
                },
                ..Shape::default()
            });
        }
        pool
    }

    #[test]
    fn incremental_entry_inherits_the_same_projection_as_a_full_walk() {
        let pool = scene(32, "depth-32");
        let mut modifiers = Modifiers::new();
        modifiers.set_modifier(1, 17.5, -3.25);
        let full: Vec<_> = PaintBoundsWalk::new(&pool, &modifiers, pool.roots()).collect();
        let partial: Vec<_> = PaintBoundsWalk::new(&pool, &modifiers, &[17]).collect();
        for actual in partial {
            let expected = full.iter().find(|node| node.id == actual.id).unwrap();
            assert_eq!(
                actual.world.map_point(11.0, 23.0),
                expected.world.map_point(11.0, 23.0)
            );
            assert_eq!(
                actual.ancestor_filter_support,
                expected.ancestor_filter_support
            );
        }
    }

    #[test]
    fn region_projection_never_traverses_unrelated_siblings() {
        let pool = scene(10_000, "frame");
        let modifiers = Modifiers::new();
        let relevant = HashSet::from([1, 9999]);
        let ids: HashSet<_> = PaintBoundsWalk::relevant(&pool, &modifiers, &relevant)
            .map(|node| node.id)
            .collect();
        assert_eq!(ids, relevant);
    }

    #[test]
    fn overlapping_update_roots_visit_each_physical_node_once() {
        let pool = scene(32, "depth-32");
        let modifiers = Modifiers::new();
        let nodes: Vec<_> = PaintBoundsWalk::new(&pool, &modifiers, &[1, 17, 32]).collect();
        assert_eq!(nodes.len(), 32);
        assert_eq!(
            nodes
                .iter()
                .map(|node| node.id)
                .collect::<HashSet<_>>()
                .len(),
            32
        );
    }

    #[test]
    fn selected_nested_roots_compose_ancestors_in_linear_work() {
        use std::cell::Cell;
        struct Counted<'a> {
            pool: &'a ShapesPool,
            reads: Cell<usize>,
        }
        impl ShapeSource for Counted<'_> {
            fn get(&self, id: u32) -> Option<&Shape> {
                self.reads.set(self.reads.get() + 1);
                self.pool.get(id)
            }
            fn children_of(&self, id: u32) -> &[u32] {
                self.pool.children_of(id)
            }
            fn text_version(&self, id: u32) -> u64 {
                self.pool.text_version(id)
            }
        }
        let mut pool = scene(500, "depth-32");
        for id in 2..=500 {
            let mut shape = pool.get(id).unwrap().clone();
            shape.parent = id - 1;
            pool.upsert(shape);
        }
        let source = Counted {
            pool: &pool,
            reads: Cell::new(0),
        };
        let modifiers = Modifiers::new();
        let roots: Vec<_> = (1..=500).collect();
        assert_eq!(
            PaintBoundsWalk::new(&source, &modifiers, &roots).count(),
            500
        );
        assert!(
            source.reads.get() <= 6 * 500,
            "{} shape reads",
            source.reads.get()
        );
    }

    #[test]
    fn root_order_and_duplicates_preserve_world_geometry_and_filter_support() {
        let pool = scene(32, "depth-32");
        let mut modifiers = Modifiers::new();
        modifiers.set_modifier(1, 17.5, -3.25);
        modifiers.set_modifier(17, -9.0, 5.0);
        let expected: HashMap<_, _> = PaintBoundsWalk::new(&pool, &modifiers, &[1])
            .map(|node| {
                (
                    node.id,
                    (
                        node.world.map_rect_aabb(node.local.w, node.local.h),
                        node.ancestor_filter_support,
                    ),
                )
            })
            .collect();
        for roots in [
            (1..=32).collect::<Vec<_>>(),
            (1..=32).rev().collect(),
            vec![32, 17, 1, 1, 17, 32],
            vec![1, 17, 32],
        ] {
            let actual: HashMap<_, _> = PaintBoundsWalk::new(&pool, &modifiers, &roots)
                .map(|node| {
                    (
                        node.id,
                        (
                            node.world.map_rect_aabb(node.local.w, node.local.h),
                            node.ancestor_filter_support,
                        ),
                    )
                })
                .collect();
            assert_eq!(actual, expected);
        }
    }

    #[test]
    fn selected_missing_parent_does_not_suppress_a_live_child() {
        let mut pool = scene(2, "flat");
        let mut child = pool.get(1).unwrap().clone();
        child.parent = 999;
        pool.upsert(child.clone());
        let modifiers = Modifiers::new();
        for roots in [vec![1, 999], vec![999, 1]] {
            let actual: Vec<_> = PaintBoundsWalk::new(&pool, &modifiers, &roots).collect();
            assert_eq!(actual.len(), 1);
            assert_eq!(actual[0].id, 1);
            let expected = PaintBoundsWalk::new(&pool, &modifiers, &[1])
                .next()
                .unwrap();
            assert_eq!(
                actual[0].world.map_rect_aabb(child.w, child.h),
                expected.world.map_rect_aabb(child.w, child.h)
            );
            assert_eq!(actual[0].ancestor_filter_support, [0.0; 2]);
        }
    }

    #[test]
    #[ignore = "manual paired CPU projection experiment; not a frame/GPU timing"]
    fn reports_shared_prefix_projection_cost() {
        use std::hint::black_box;
        use std::time::Instant;
        for count in [1, 2, 8, 256, 10_000] {
            for structure in ["flat", "frame", "depth-32"] {
                let pool = scene(count, structure);
                let modifiers = Modifiers::new();
                let reference_walk = PaintBoundsWalk::new(&pool, &modifiers, &[]);
                let expected: HashMap<_, _> = pool
                    .ids()
                    .map(|id| {
                        let shape = pool.get(id).unwrap();
                        let parent = reference_walk.parent_context(id).unwrap();
                        let local = modifiers.effective_local(shape);
                        let current = parent.descend(shape, &local);
                        (
                            id,
                            (
                                current.world.map_rect_aabb(local.w, local.h),
                                parent.filter_support,
                            ),
                        )
                    })
                    .collect();
                for node in PaintBoundsWalk::new(&pool, &modifiers, pool.roots()) {
                    assert_eq!(
                        (
                            node.world.map_rect_aabb(node.local.w, node.local.h),
                            node.ancestor_filter_support
                        ),
                        expected[&node.id]
                    );
                }
                let mut per_node = Vec::new();
                let mut prefix = Vec::new();
                for round in 0..25 {
                    for individual in [round % 2 == 0, round % 2 != 0] {
                        let start = Instant::now();
                        if individual {
                            for id in pool.ids() {
                                let shape = pool.get(id).unwrap();
                                let parent = reference_walk.parent_context(id).unwrap();
                                let local = modifiers.effective_local(shape);
                                let current = parent.descend(shape, &local);
                                black_box((
                                    current.world.map_rect_aabb(local.w, local.h),
                                    parent.filter_support,
                                ));
                            }
                            per_node.push(start.elapsed());
                        } else {
                            for node in PaintBoundsWalk::new(&pool, &modifiers, pool.roots()) {
                                black_box((
                                    node.world.map_rect_aabb(node.local.w, node.local.h),
                                    node.ancestor_filter_support,
                                ));
                            }
                            prefix.push(start.elapsed());
                        }
                    }
                }
                per_node.sort_unstable();
                prefix.sort_unstable();
                eprintln!("SUPPORT-PROJECTION nodes={count} structure={structure} per_node_p50={:.6}ms p95={:.6}ms shared_prefix_p50={:.6}ms p95={:.6}ms",per_node[12].as_secs_f64()*1000.0,per_node[23].as_secs_f64()*1000.0,prefix[12].as_secs_f64()*1000.0,prefix[23].as_secs_f64()*1000.0);
            }
        }
    }

    #[cfg(feature = "metal")]
    #[test]
    #[ignore = "manual paired native production indexing cost; no frame rendering"]
    fn reports_native_production_index_cost() {
        use crate::render::engine::RenderState;
        use crate::render::instances::subtree_painted_outset_per_side;
        use crate::tiles::grid::{world_to_tiles, Bounds, TileGrid};
        use std::time::Instant;
        // Frozen pre-change indexer: parent transforms are threaded, but
        // ancestor filter support is absent and each root owns a separate guard.
        // These fixtures contain no text layouts or instance variants.
        fn legacy(state: &mut RenderState) {
            let live: HashSet<_> = state.pool.ids().collect();
            let removed: Vec<_> = state
                .tracked_ids
                .iter()
                .copied()
                .filter(|id| !live.contains(id))
                .collect();
            for id in removed {
                state.grid.remove(id);
                state.tracked_ids.remove(&id);
            }
            for root in state.pool.roots().to_vec() {
                let parent = state
                    .pool
                    .parent_world_affine(root, &state.modifiers)
                    .unwrap();
                let mut stack = vec![(root, parent)];
                let mut visited = HashSet::new();
                while let Some((id, parent)) = stack.pop() {
                    if !visited.insert(id) {
                        continue;
                    }
                    let shape = state.pool.get(id).unwrap();
                    let local = state.modifiers.effective_local(shape);
                    let world = parent.concat(&local_affine(&local));
                    let [l, t, r, b] = subtree_painted_outset_per_side(
                        &state.pool,
                        shape,
                        &state.modifiers,
                        &state.text_layouts(),
                    );
                    let aabb = world.map_rect_aabb_ltrb(-l, -t, local.w + r, local.h + b);
                    for &child in state.pool.children_of(id) {
                        stack.push((child, world));
                    }
                    state.grid.update(
                        id,
                        world_to_tiles(
                            &Bounds {
                                x: aabb.x,
                                y: aabb.y,
                                w: aabb.w,
                                h: aabb.h,
                            },
                            1.0,
                            1.0,
                        ),
                    );
                    state.tracked_ids.insert(id);
                }
            }
        }
        let make = || {
            let (ctx, screen) =
                crate::platform::metal::offscreen_pair(64, 64).expect("Metal device");
            RenderState::new(ctx, screen, crate::render::Viewport::default())
        };
        let mut baseline = make();
        let mut shared = make();
        for count in [1, 2, 10_000] {
            for structure in ["flat", "frame", "depth-32"] {
                baseline.pool = scene(count, structure);
                shared.pool = scene(count, structure);
                baseline.grid = TileGrid::new();
                shared.grid = TileGrid::new();
                baseline.tracked_ids.clear();
                shared.tracked_ids.clear();
                for cold in [true, false] {
                    let mut old = Vec::new();
                    let mut new = Vec::new();
                    for round in 0..19 {
                        for old_first in [round % 2 == 0, round % 2 != 0] {
                            let state = if old_first {
                                &mut baseline
                            } else {
                                &mut shared
                            };
                            if cold {
                                state.grid = TileGrid::new();
                                state.tracked_ids.clear();
                            }
                            let start = Instant::now();
                            if old_first {
                                legacy(state)
                            } else {
                                super::super::tiles::reindex_grid(state)
                            }
                            let elapsed = start.elapsed();
                            assert_eq!(state.tracked_ids.len(), count);
                            if round > 0 {
                                if old_first {
                                    old.push(elapsed)
                                } else {
                                    new.push(elapsed)
                                }
                            }
                        }
                    }
                    old.sort_unstable();
                    new.sort_unstable();
                    eprintln!("PRODUCTION-INDEX nodes={count} structure={structure} cold={cold} old_p50={:.6}ms p95={:.6}ms shared_p50={:.6}ms p95={:.6}ms",old[9].as_secs_f64()*1000.0,old[17].as_secs_f64()*1000.0,new[9].as_secs_f64()*1000.0,new[17].as_secs_f64()*1000.0);
                }
            }
        }
    }
}
