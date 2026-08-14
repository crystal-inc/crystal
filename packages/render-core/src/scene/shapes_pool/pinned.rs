use super::{Shape, ShapeSource, ShapesPool, ROOT_PARENT};
use crate::scene::versioned::ScenePin;

/// Read-only shapes and hierarchy resolved at one retained revision.
pub struct PinnedShapes<'a> {
    pool: &'a ShapesPool,
    revision: u64,
}

impl ShapeSource for PinnedShapes<'_> {
    fn get(&self, id: u32) -> Option<&Shape> {
        PinnedShapes::get(self, id)
    }

    fn children_of(&self, parent: u32) -> &[u32] {
        PinnedShapes::children_of(self, parent)
    }

    fn text_version(&self, _id: u32) -> u64 {
        self.revision
    }

    fn scene_revision(&self) -> u64 {
        self.revision
    }
}

impl<'a> PinnedShapes<'a> {
    pub(super) fn new(pool: &'a ShapesPool, pin: &ScenePin) -> Self {
        assert!(
            pool.pin_registry.owns(pin),
            "scene pin is not live for this pool"
        );
        Self {
            pool,
            revision: pin.revision(),
        }
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn get(&self, id: u32) -> Option<&'a Shape> {
        match self.pool.shape_history.resolve(&id, self.revision) {
            Some(shape) => shape.as_ref(),
            None => self.pool.get(id),
        }
    }

    pub fn children_of(&self, parent: u32) -> &'a [u32] {
        match self.pool.children_history.resolve(&parent, self.revision) {
            Some(children) => children.as_slice(),
            None => self.pool.children_of(parent),
        }
    }

    pub fn roots(&self) -> &'a [u32] {
        self.children_of(ROOT_PARENT)
    }
}
