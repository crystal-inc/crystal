#[cfg(not(feature = "blood"))]
use std::collections::HashSet;

use super::ShapeSource;
#[cfg(not(feature = "blood"))]
use crate::scene::shape::Kind;

#[cfg(feature = "blood")]
#[path = "blood_walk.rs"]
mod blood_walk;

/// One shared cap for synchronous scene/export walks. Callers may use a lower
/// injected limit in tests, but must not invent another production constant.
pub(crate) const SCENE_WALK_VISIT_LIMIT: usize = 100_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SceneWalkError {
    Limit,
    Cycle,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SceneWalkEvent {
    Enter(u32),
    Exit(u32),
}

#[derive(Clone, Copy)]
pub(crate) struct SceneWalkOptions {
    pub follow_instance_variants: bool,
    pub visible_only: bool,
}

/// Shared work accounting for custom context-sensitive walks such as the PDF
/// effective-instance projection. Fanout is rejected before callers reserve ids
/// or schedule work, so both work and temporary memory stay bounded.
pub(crate) struct SceneWalkBudget {
    remaining: usize,
    visits: usize,
}

impl SceneWalkBudget {
    pub fn production() -> Self {
        Self::with_limit(SCENE_WALK_VISIT_LIMIT)
    }

    pub fn with_limit(limit: usize) -> Self {
        Self {
            remaining: limit,
            visits: 0,
        }
    }

    /// Reject a known pending set before the caller reserves storage for it.
    pub fn preflight(&self, pending: usize) -> Result<(), SceneWalkError> {
        if pending > self.remaining {
            return Err(SceneWalkError::Limit);
        }
        Ok(())
    }

    pub fn enter(&mut self, fanout: usize) -> Result<(), SceneWalkError> {
        self.enter_with_pending(0, fanout)
    }

    /// Charge one visit and reject a bulk enqueue if the already-pending work
    /// plus the new fanout could exceed the remaining cumulative budget.
    #[cfg(not(feature = "blood"))]
    pub fn enter_with_pending(
        &mut self,
        pending: usize,
        fanout: usize,
    ) -> Result<(), SceneWalkError> {
        let scheduled = pending.checked_add(fanout).ok_or(SceneWalkError::Limit)?;
        if self.remaining == 0 || scheduled > self.remaining.saturating_sub(1) {
            return Err(SceneWalkError::Limit);
        }
        self.remaining -= 1;
        self.visits += 1;
        Ok(())
    }

    pub fn visits(&self) -> usize {
        self.visits
    }
}

#[cfg(not(feature = "blood"))]
struct Frame {
    id: u32,
    instance_scope: Option<SceneWalkInstanceScope>,
    entered: bool,
    next_child: usize,
    variant_scheduled: bool,
}

/// The instance whose virtual variant subtree contains the current walk frame.
/// Physical children inherit the scope; entering another instance's variant
/// replaces it with that nested instance's own effective-visibility policy.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct SceneWalkInstanceScope {
    pub instance_id: u32,
    pub variant_root: u32,
}

/// Owned continuation for a bounded scene walk. The source and roots are
/// supplied per step so resumable exports can retain this state without a
/// self-referential borrow into their pinned scene.
pub(crate) struct SceneWalkState {
    #[cfg(feature = "blood")]
    owned: blood_walk::OwnedWalk,
    next_root: usize,
    options: SceneWalkOptions,
    #[cfg(not(feature = "blood"))]
    stack: Vec<Frame>,
    #[cfg(not(feature = "blood"))]
    active: HashSet<u32>,
    #[cfg(not(feature = "blood"))]
    complete: HashSet<u32>,
    budget: SceneWalkBudget,
}

impl SceneWalkState {
    pub fn with_limit(options: SceneWalkOptions, visit_limit: usize) -> Self {
        Self {
            #[cfg(feature = "blood")]
            owned: blood_walk::OwnedWalk::new(),
            next_root: 0,
            options,
            #[cfg(not(feature = "blood"))]
            stack: Vec::new(),
            #[cfg(not(feature = "blood"))]
            active: HashSet::new(),
            #[cfg(not(feature = "blood"))]
            complete: HashSet::new(),
            budget: SceneWalkBudget::with_limit(visit_limit),
        }
    }

    pub fn visits(&self) -> usize {
        self.budget.visits()
    }

    pub fn next_event(
        &mut self,
        source: &dyn ShapeSource,
        roots: &[u32],
    ) -> Result<Option<SceneWalkEvent>, SceneWalkError> {
        self.next_event_with_visibility(source, roots, |_, shape, _| shape.visible)
    }

    /// Advance the walk while allowing a caller to resolve effective visibility
    /// for nodes in a virtual instance subtree. The predicate runs before visit,
    /// fanout, depth, and cycle accounting, so a hidden subtree is genuinely
    /// absent from the walk rather than merely omitted from its output.
    #[cfg(not(feature = "blood"))]
    pub fn next_event_with_visibility(
        &mut self,
        source: &dyn ShapeSource,
        roots: &[u32],
        mut is_visible: impl FnMut(
            u32,
            &crate::scene::shape::Shape,
            Option<SceneWalkInstanceScope>,
        ) -> bool,
    ) -> Result<Option<SceneWalkEvent>, SceneWalkError> {
        loop {
            if self.stack.is_empty() {
                let Some(&root) = roots.get(self.next_root) else {
                    return Ok(None);
                };
                self.next_root += 1;
                self.push(root, None);
            }

            let frame_index = self.stack.len() - 1;
            let id = self.stack[frame_index].id;
            if !self.stack[frame_index].entered {
                let Some(shape) = source.get(id) else {
                    self.stack.pop();
                    continue;
                };
                if self.options.visible_only
                    && !is_visible(id, shape, self.stack[frame_index].instance_scope)
                {
                    self.stack.pop();
                    continue;
                }
                let variant = usize::from(
                    self.options.follow_instance_variants
                        && matches!(shape.kind, Kind::Instance)
                        && shape.instance_variant.is_some(),
                );
                self.budget
                    .enter(source.children_of(id).len().saturating_add(variant))?;
                if self.active.contains(&id) {
                    return Err(SceneWalkError::Cycle);
                }
                if self.complete.contains(&id) {
                    self.stack.pop();
                    continue;
                }
                self.active.insert(id);
                self.stack[frame_index].entered = true;
                return Ok(Some(SceneWalkEvent::Enter(id)));
            }

            let children = source.children_of(id);
            if self.stack[frame_index].next_child < children.len() {
                let child = children[self.stack[frame_index].next_child];
                self.stack[frame_index].next_child += 1;
                let scope = self.stack[frame_index].instance_scope;
                self.push(child, scope);
                continue;
            }

            if !self.stack[frame_index].variant_scheduled {
                self.stack[frame_index].variant_scheduled = true;
                let variant = source.get(id).and_then(|shape| {
                    (self.options.follow_instance_variants && matches!(shape.kind, Kind::Instance))
                        .then_some(shape.instance_variant)
                        .flatten()
                });
                if let Some(variant) = variant {
                    self.push(
                        variant,
                        Some(SceneWalkInstanceScope {
                            instance_id: id,
                            variant_root: variant,
                        }),
                    );
                    continue;
                }
            }

            self.stack.pop();
            self.active.remove(&id);
            self.complete.insert(id);
            return Ok(Some(SceneWalkEvent::Exit(id)));
        }
    }

    #[cfg(not(feature = "blood"))]
    fn push(&mut self, id: u32, instance_scope: Option<SceneWalkInstanceScope>) {
        self.stack.push(Frame {
            id,
            instance_scope,
            entered: false,
            next_child: 0,
            variant_scheduled: false,
        });
    }
}

/// Borrowing iterator-frame DFS. Roots are never copied and only one child is
/// scheduled at a time, so temporary memory is O(active depth), not O(fanout).
pub(crate) struct SceneWalk<'a> {
    source: &'a dyn ShapeSource,
    roots: &'a [u32],
    state: SceneWalkState,
}

impl<'a> SceneWalk<'a> {
    pub fn new(source: &'a dyn ShapeSource, roots: &'a [u32], options: SceneWalkOptions) -> Self {
        Self::with_limit(source, roots, options, SCENE_WALK_VISIT_LIMIT)
    }

    pub fn with_limit(
        source: &'a dyn ShapeSource,
        roots: &'a [u32],
        options: SceneWalkOptions,
        limit: usize,
    ) -> Self {
        Self {
            source,
            roots,
            state: SceneWalkState::with_limit(options, limit),
        }
    }

    pub fn visits(&self) -> usize {
        self.state.visits()
    }

    pub fn next_event(&mut self) -> Result<Option<SceneWalkEvent>, SceneWalkError> {
        self.state.next_event(self.source, self.roots)
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use super::*;
    use crate::scene::shape::{Kind, Shape};
    use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};

    struct WideSource {
        root: Shape,
        children: Vec<u32>,
        gets: Cell<usize>,
    }

    impl ShapeSource for WideSource {
        fn get(&self, id: u32) -> Option<&Shape> {
            self.gets.set(self.gets.get() + 1);
            (id == self.root.id).then_some(&self.root)
        }

        fn children_of(&self, id: u32) -> &[u32] {
            if id == self.root.id {
                self.children.as_slice()
            } else {
                &[]
            }
        }

        fn text_version(&self, _id: u32) -> u64 {
            0
        }
    }

    #[test]
    fn rejects_fanout_before_scheduling_or_reading_a_child() {
        let source = WideSource {
            root: Shape {
                id: 1,
                visible: true,
                ..Shape::default()
            },
            children: (2..=102).collect(),
            gets: Cell::new(0),
        };
        let mut walk = SceneWalk::with_limit(
            &source,
            &[1],
            SceneWalkOptions {
                follow_instance_variants: false,
                visible_only: true,
            },
            100,
        );
        assert_eq!(walk.next_event(), Err(SceneWalkError::Limit));
        assert_eq!(source.gets.get(), 1);
    }

    #[test]
    fn budget_rejects_nested_bulk_fanout_before_pending_work_can_accumulate() {
        let mut budget = SceneWalkBudget::with_limit(10);
        budget.preflight(1).unwrap();
        budget.enter_with_pending(0, 8).unwrap();
        assert_eq!(budget.enter_with_pending(7, 8), Err(SceneWalkError::Limit));
        assert_eq!(
            budget.visits(),
            1,
            "rejected work is never charged or enqueued"
        );
    }

    #[test]
    fn effective_hidden_variant_is_pruned_before_cycle_fanout_and_visit_accounting() {
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 10,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            visible: true,
            ..Shape::default()
        });
        for id in 100..=120 {
            pool.upsert(Shape {
                id,
                parent: 10,
                kind: Kind::Rect,
                visible: true,
                ..Shape::default()
            });
        }
        pool.upsert(Shape {
            id: 11,
            parent: 10,
            kind: Kind::Instance,
            visible: true,
            instance_variant: Some(10),
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 20,
            parent: ROOT_PARENT,
            kind: Kind::Instance,
            visible: true,
            instance_variant: Some(10),
            ..Shape::default()
        });
        let mut walk = SceneWalkState::with_limit(
            SceneWalkOptions {
                follow_instance_variants: true,
                visible_only: true,
            },
            10,
        );
        let roots = [20];

        assert_eq!(
            walk.next_event_with_visibility(&pool, &roots, |_, shape, scope| {
                scope.is_none() && shape.visible
            }),
            Ok(Some(SceneWalkEvent::Enter(20)))
        );
        assert_eq!(
            walk.next_event_with_visibility(&pool, &roots, |_, shape, scope| {
                scope.is_none() && shape.visible
            }),
            Ok(Some(SceneWalkEvent::Exit(20)))
        );
        assert_eq!(
            walk.next_event_with_visibility(&pool, &roots, |_, shape, scope| {
                scope.is_none() && shape.visible
            }),
            Ok(None)
        );
        assert_eq!(walk.visits(), 1);
    }
}
