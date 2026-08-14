use std::collections::HashSet;

use super::ShapeSource;
use crate::scene::shape::Kind;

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

struct Frame {
    id: u32,
    entered: bool,
    next_child: usize,
    variant_scheduled: bool,
}

/// Borrowing iterator-frame DFS. Roots are never copied and only one child is
/// scheduled at a time, so temporary memory is O(active depth), not O(fanout).
pub(crate) struct SceneWalk<'a> {
    source: &'a dyn ShapeSource,
    roots: &'a [u32],
    next_root: usize,
    options: SceneWalkOptions,
    stack: Vec<Frame>,
    active: HashSet<u32>,
    complete: HashSet<u32>,
    budget: SceneWalkBudget,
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
            next_root: 0,
            options,
            stack: Vec::new(),
            active: HashSet::new(),
            complete: HashSet::new(),
            budget: SceneWalkBudget::with_limit(limit),
        }
    }

    pub fn visits(&self) -> usize {
        self.budget.visits()
    }

    pub fn next_event(&mut self) -> Result<Option<SceneWalkEvent>, SceneWalkError> {
        loop {
            if self.stack.is_empty() {
                let Some(&root) = self.roots.get(self.next_root) else {
                    return Ok(None);
                };
                self.next_root += 1;
                self.stack.push(Frame {
                    id: root,
                    entered: false,
                    next_child: 0,
                    variant_scheduled: false,
                });
            }

            let frame_index = self.stack.len() - 1;
            let id = self.stack[frame_index].id;
            if !self.stack[frame_index].entered {
                let Some(shape) = self.source.get(id) else {
                    self.stack.pop();
                    continue;
                };
                if self.options.visible_only && !shape.visible {
                    self.stack.pop();
                    continue;
                }
                let variant = usize::from(
                    self.options.follow_instance_variants
                        && matches!(shape.kind, Kind::Instance)
                        && shape.instance_variant.is_some(),
                );
                self.budget
                    .enter(self.source.children_of(id).len().saturating_add(variant))?;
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

            let children = self.source.children_of(id);
            if self.stack[frame_index].next_child < children.len() {
                let child = children[self.stack[frame_index].next_child];
                self.stack[frame_index].next_child += 1;
                self.stack.push(Frame {
                    id: child,
                    entered: false,
                    next_child: 0,
                    variant_scheduled: false,
                });
                continue;
            }

            if !self.stack[frame_index].variant_scheduled {
                self.stack[frame_index].variant_scheduled = true;
                let variant = self.source.get(id).and_then(|shape| {
                    (self.options.follow_instance_variants && matches!(shape.kind, Kind::Instance))
                        .then_some(shape.instance_variant)
                        .flatten()
                });
                if let Some(variant) = variant {
                    self.stack.push(Frame {
                        id: variant,
                        entered: false,
                        next_child: 0,
                        variant_scheduled: false,
                    });
                    continue;
                }
            }

            self.stack.pop();
            self.active.remove(&id);
            self.complete.insert(id);
            return Ok(Some(SceneWalkEvent::Exit(id)));
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use super::*;
    use crate::scene::shape::Shape;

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
            (id == self.root.id)
                .then_some(self.children.as_slice())
                .unwrap_or(&[])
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
}
