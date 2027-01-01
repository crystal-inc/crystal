//! An instance that follows a node carries the node's live preview: its world
//! placement is composed with the affine taking the node's box as it stood when
//! the placement was accepted to the box it is drawn in now. Modifiers on the
//! node and on every ancestor are folded in by the same chain the tiles use.
use super::player::{Placement, Playing};
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::{local_affine, ShapeSource};
use std::borrow::Cow;

/// A node's box in the world: the world affine of its local frame and its size.
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(C)]
pub(crate) struct NodeBox {
    world: [f32; 6],
    w: f32,
    h: f32,
}

/// Below this a side has no extent to scale by; that axis follows rigidly.
#[cfg(not(feature = "blood"))]
const DEGENERATE_SIDE: f64 = 1e-6;

pub(crate) fn node_box(pool: &dyn ShapeSource, modifiers: &Modifiers, id: u32) -> Option<NodeBox> {
    let shape = pool.get(id)?;
    let local = modifiers.effective_local(shape);
    let world = pool
        .parent_world_affine(id, modifiers)?
        .concat(&local_affine(&local))
        .coefficients();
    Some(NodeBox {
        world,
        w: local.w,
        h: local.h,
    })
}

/// `[a, b, c, d, tx, ty]`, Canvas2D order: x' = a·x + c·y + tx.
#[cfg(not(feature = "blood"))]
type Affine64 = [f64; 6];

#[cfg(not(feature = "blood"))]
fn mul(m: Affine64, n: Affine64) -> Affine64 {
    [
        m[0] * n[0] + m[2] * n[1],
        m[1] * n[0] + m[3] * n[1],
        m[0] * n[2] + m[2] * n[3],
        m[1] * n[2] + m[3] * n[3],
        m[0] * n[4] + m[2] * n[5] + m[4],
        m[1] * n[4] + m[3] * n[5] + m[5],
    ]
}

#[cfg(not(feature = "blood"))]
fn invert(m: Affine64) -> Option<Affine64> {
    let det = m[0] * m[3] - m[1] * m[2];
    if det == 0. || !det.is_finite() {
        return None;
    }
    let [a, b, c, d] = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
    Some([a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])])
}

/// The world affine carrying everything placed against `from` onto `to`: the
/// box's own frame moves rigidly with the node and stretches with its size.
/// `None` when nothing moved (exactly) or the box cannot be inverted.
#[cfg(not(feature = "blood"))]
pub(crate) fn follow_delta(from: &NodeBox, to: &NodeBox) -> Option<[f32; 6]> {
    if from == to {
        return None;
    }
    let side = |a: f32, b: f32| {
        let (a, b) = (f64::from(a), f64::from(b));
        if a.abs() < DEGENERATE_SIDE || b.abs() < DEGENERATE_SIDE {
            (1., 1.)
        } else {
            (a, b)
        }
    };
    let (from_w, to_w) = side(from.w, to.w);
    let (from_h, to_h) = side(from.h, to.h);
    let frame = |b: &NodeBox, w: f64, h: f64| mul(b.world.map(f64::from), [w, 0., 0., h, 0., 0.]);
    let delta = mul(frame(to, to_w, to_h), invert(frame(from, from_w, from_h))?);
    delta
        .iter()
        .all(|v| v.is_finite())
        .then(|| delta.map(|v| v as f32))
}

#[cfg(feature = "blood")]
pub(crate) fn follow_delta(from: &NodeBox, to: &NodeBox) -> Option<[f32; 6]> {
    super::blood_geometry::follow_delta(from, to)
}

/// The quad a follow delta would carry onto `drawn`.
#[cfg(not(feature = "blood"))]
pub(crate) fn unfollowed(delta: [f32; 6], drawn: [f32; 8]) -> Option<[f32; 8]> {
    let inverse = invert(delta.map(f64::from))?;
    Some(std::array::from_fn(|i| {
        let (x, y) = (f64::from(drawn[i & !1]), f64::from(drawn[i | 1]));
        (if i % 2 == 0 {
            inverse[0] * x + inverse[2] * y + inverse[4]
        } else {
            inverse[1] * x + inverse[3] * y + inverse[5]
        }) as f32
    }))
}

#[cfg(feature = "blood")]
pub(crate) fn unfollowed(delta: [f32; 6], drawn: [f32; 8]) -> Option<[f32; 8]> {
    super::blood_geometry::unfollow_quad(&delta, &drawn)
}

/// Compose a world placement with a follow delta; a screen placement is never followed.
pub(crate) fn followed<'a>(
    delta: Option<[f32; 6]>,
    placement: Cow<'a, Placement>,
) -> Cow<'a, Placement> {
    let (Some(m), Placement::World(q)) = (delta, placement.as_ref()) else {
        return placement;
    };
    #[cfg(not(feature = "blood"))]
    let quad = std::array::from_fn(|i| {
        let (x, y) = (q[i & !1], q[i | 1]);
        if i % 2 == 0 {
            m[0] * x + m[2] * y + m[4]
        } else {
            m[1] * x + m[3] * y + m[5]
        }
    });
    #[cfg(feature = "blood")]
    let quad = super::blood_geometry::follow_quad(&m, q);
    Cow::Owned(Placement::World(quad))
}

impl Playing {
    /// Capture the reference box on first sight of the node (its committed box,
    /// which is what the sender measured), then measure the live box against it.
    pub(super) fn sync_follow(&mut self, pool: &dyn ShapeSource, modifiers: &Modifiers) {
        let Some(node) = self.instance.follow_node else {
            self.follow_delta = None;
            return;
        };
        if self.follow_reference.is_none() {
            self.follow_reference = node_box(pool, &Modifiers::new(), node);
        }
        self.follow_delta = self
            .follow_reference
            .as_ref()
            .and_then(|reference| follow_delta(reference, &node_box(pool, modifiers, node)?));
        self.rebase_departure();
    }
}

impl super::player::AnimationPlayer {
    /// Once per frame, after deltas and modifiers are applied and before any
    /// placement is read. Modifier and delta changes already wake the frame.
    pub fn sync_follow(&mut self, pool: &dyn ShapeSource, modifiers: &Modifiers) {
        for playing in &mut self.instances {
            playing.sync_follow(pool, modifiers);
        }
    }
}
