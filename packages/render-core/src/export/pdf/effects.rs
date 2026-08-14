//! Effect isolation (Task 5.5): the raster-isolation input seam
//! (`PdfEffectRasterizer` + `RasterIsland`), the per-node effect classification
//! (`effect_disposition` → `EffectDisposition`), and canonical isolation-region
//! geometry (`effect_subtree_island_geometry` → `EffectIslandGeometry`).

use std::collections::{HashMap, HashSet};

use skia_safe::{Matrix, Rect};

use crate::render::effects::{
    body_painted_outset_per_side, degrades_in_pdf, requires_pdf_raster,
    subtree_effect_outset_per_side,
};
use crate::render::instances::snapshot_base_matrix;
use crate::render::text::{text_extent_height, TextLayoutProvider};
use crate::render::transform::local_matrix;
use crate::scene::modifiers::Modifiers;
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::{local_affine, Aabb, ShapeSource};

/// The device cap for an effect island (same 4096² limit the raster export honors).
/// An island whose reach-inflated box exceeds it in either axis is not baked — the
/// failed island is reported honestly and the emitter preserves vector content
/// without the unsupported effect.
pub const MAX_EFFECT_ISLAND_PX: i32 = 4096;

/// A raster-isolated effect subtree (Task 5.5): the RGBA pixels of a node's subtree
/// (with its non-vector effects — drop/inner shadow, layer blur — baked IN) plus the
/// node-LOCAL rect the image covers. The emitter draws it under the node's own
/// already-pushed `local` matrix, so a rotated node's island rotates with it.
#[derive(Clone, Debug)]
pub struct RasterIsland {
    /// Straight-alpha RGBA8, row-major, `px_w × px_h`.
    pub rgba: Vec<u8>,
    pub px_w: u32,
    pub px_h: u32,
    /// `[x, y, w, h]` in the node's LOCAL space. It encloses the complete painted
    /// subtree and scales to fill this rect exactly.
    pub local_rect: (f32, f32, f32, f32),
}

/// Bakes a node's subtree (INCLUDING its non-vector effects) into a [`RasterIsland`]
/// for embedding as a PDF image. The emitter calls this ONLY for a node the vector
/// policy can't represent faithfully (see [`effect_disposition`]). Dependency-
/// inverted exactly like [`PdfImageResolver`](super::image::PdfImageResolver): the
/// emitter never sees a Skia surface or the asset store — production wires the
/// `paint_export_subtree` bake behind it (`RenderState::export_node_pdf`), tests pass
/// a pre-baked map.
pub trait PdfEffectRasterizer {
    /// The island for node `id`, or `None` when it can't be produced (degenerate /
    /// over-cap size, or no rasterizer wired). `None` makes the emitter preserve
    /// vector content and report `effect-rasterization-failed`.
    fn rasterize(&self, id: u32) -> Option<RasterIsland>;
}

/// A rasterizer that never produces an island — the default for a subtree with no
/// effect nodes (a fully-vector export).
pub struct NoEffects;

impl PdfEffectRasterizer for NoEffects {
    fn rasterize(&self, _id: u32) -> Option<RasterIsland> {
        None
    }
}

/// A pre-baked island map IS a rasterizer (the production + parity wiring bakes every
/// island up front — mirroring how images/text are pre-materialized — then hands the
/// emitter a plain lookup).
impl PdfEffectRasterizer for HashMap<u32, RasterIsland> {
    fn rasterize(&self, id: u32) -> Option<RasterIsland> {
        self.get(&id).cloned()
    }
}

/// How the vector emitter must treat a node's effects.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EffectDisposition {
    /// No visible effect the vector policy can't represent — the normal vector path.
    Plain,
    /// A visible drop/inner shadow or layer blur — raster-isolate the smallest safe
    /// subtree (the node + descendants + effect reach) and embed it as one image.
    Rasterize,
    /// The node emits as ordinary vector content and the effect itself is lost.
    /// Raster isolation could not reproduce it either — an island bakes the
    /// node's OWN subtree, and a backdrop filter reads everything OUTSIDE it —
    /// so rasterizing would trade the node's vector fidelity for a blur of an
    /// empty backdrop. The emitter reports the loss instead of hiding it.
    VectorWithoutEffect,
}

/// Classify a node's effects for the emitter. A kind the registry marks as
/// unreproducible in raster wins and degrades the node to vector-without-effect;
/// otherwise a visible drop/inner/layer effect triggers raster isolation;
/// otherwise the node is a plain vector node. Deterministic in the shape's
/// effect bag.
///
/// Degrading concerns the EFFECT only — the node's body emits either way, the
/// same as the raster walk paints it. Both paths lose the frosted region and
/// keep the node.
pub fn effect_disposition(shape: &Shape) -> EffectDisposition {
    // Read per-kind policy from the effect registry rather than re-deciding it
    // here: `render/effects/registry` is where an effect states what a vector
    // emitter can do with it, and a kind added there must not need a second
    // answer in this file.
    let mut disposition = EffectDisposition::Plain;
    for effect in shape.effects.iter().filter(|e| e.visible) {
        if requires_pdf_raster(effect) {
            return EffectDisposition::Rasterize;
        }
        if degrades_in_pdf(effect) {
            disposition = EffectDisposition::VectorWithoutEffect;
        }
    }
    disposition
}

/// The leaf-compatible device size, world-cancel base matrix, and node-local rect
/// for a box plus authored reach. Production subtree baking uses
/// [`effect_subtree_island_geometry`], which delegates to the same capped rect
/// geometry after calculating descendant visual bounds.
///
/// `reach` is `painted_outset_per_side(shape)` (`[left, top, right, bottom]`, LOCAL
/// units). `local` is the node's own local matrix; it is CANCELED in the bake base
/// (`base · local == S(scale) · T(l, t)`), so `paint_export_subtree(id, base, scale)`
/// paints the subtree AXIS-ALIGNED in the node's own frame — the emitter re-applies
/// `local` (rotation included) when drawing the image. `None` when the island would
/// be degenerate (≤ 0) or exceed [`MAX_EFFECT_ISLAND_PX`] in either axis.
pub fn effect_island_geometry(
    w: f32,
    h: f32,
    reach: [f32; 4],
    local: &Matrix,
    scale: f32,
) -> Option<EffectIslandGeometry> {
    let [l, t, r, b] = reach;
    let (l, t, r, b) = (l.max(0.0), t.max(0.0), r.max(0.0), b.max(0.0));
    effect_island_geometry_for_rect(
        Aabb {
            x: -l,
            y: -t,
            w: w + l + r,
            h: h + t + b,
        },
        local,
        scale,
    )
}

/// The canonical raster-island geometry for an effect-bearing node's complete
/// painted subtree. Bounds are accumulated bottom-up in each node's local
/// coordinate space so nested transforms, descendant strokes/effects, and open
/// container overflow are retained. A clipping frame intersects descendant
/// bounds with its own silhouette AABB; its own body remains unclipped. Effects
/// that wrap a subtree expand the body+descendant union exactly once.
///
/// The walk is iterative and capped. Malformed cycles or a graph beyond the
/// normal scene-walk limit return `None` rather than producing a truncated,
/// falsely-safe island.
pub fn effect_subtree_island_geometry(
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    id: u32,
    text_layout: &dyn TextLayoutProvider,
    scale: f32,
) -> Option<EffectIslandGeometry> {
    const MAX_VISITS: usize = 100_000;

    struct Frame {
        id: u32,
        entered: bool,
        next_child: usize,
        variant_scheduled: bool,
    }

    let root = pool.get(id)?;
    let root_local = local_matrix(&modifiers.effective_local(root));
    let mut stack = vec![Frame {
        id,
        entered: false,
        next_child: 0,
        variant_scheduled: false,
    }];
    let mut active = HashSet::new();
    let mut complete = HashSet::new();
    let mut bounds: HashMap<u32, Option<Aabb>> = HashMap::new();
    let mut visits = 0usize;

    while !stack.is_empty() {
        let frame_index = stack.len() - 1;
        let nid = stack[frame_index].id;
        if !stack[frame_index].entered {
            visits += 1;
            if visits > MAX_VISITS || active.contains(&nid) {
                return None;
            }
            if complete.contains(&nid) {
                continue;
            }
            let Some(shape) = pool.get(nid) else {
                complete.insert(nid);
                bounds.insert(nid, None);
                stack.pop();
                continue;
            };
            if !shape.visible {
                complete.insert(nid);
                bounds.insert(nid, None);
                stack.pop();
                continue;
            }
            let virtual_edges = usize::from(
                matches!(shape.kind, crate::scene::shape::Kind::Instance)
                    && shape.instance_variant.is_some(),
            );
            if pool.children_of(nid).len() + virtual_edges > MAX_VISITS.saturating_sub(visits) {
                return None;
            }
            active.insert(nid);
            stack[frame_index].entered = true;
            continue;
        }

        let children = pool.children_of(nid);
        if stack[frame_index].next_child < children.len() {
            let child = children[stack[frame_index].next_child];
            stack[frame_index].next_child += 1;
            if complete.contains(&child) {
                continue;
            }
            if active.contains(&child) {
                return None;
            }
            stack.push(Frame {
                id: child,
                entered: false,
                next_child: 0,
                variant_scheduled: false,
            });
            continue;
        }

        if !stack[frame_index].variant_scheduled {
            stack[frame_index].variant_scheduled = true;
            let variant = pool.get(nid).and_then(|shape| {
                matches!(shape.kind, crate::scene::shape::Kind::Instance)
                    .then_some(shape.instance_variant)
                    .flatten()
            });
            if let Some(variant) = variant {
                if active.contains(&variant) {
                    return None;
                }
                if !complete.contains(&variant) {
                    stack.push(Frame {
                        id: variant,
                        entered: false,
                        next_child: 0,
                        variant_scheduled: false,
                    });
                    continue;
                }
            }
        }

        stack.pop();
        active.remove(&nid);
        complete.insert(nid);
        let Some(shape) = pool.get(nid) else {
            bounds.insert(nid, None);
            continue;
        };
        let eff = modifiers.effective_local(shape);
        let reach = body_painted_outset_per_side(shape);
        let [left, top, right, bottom] = reach;
        let body_height = if matches!(shape.kind, crate::scene::shape::Kind::Text) {
            text_extent_height(
                eff.h,
                text_layout.layout(nid).map(|layout| layout.total_height),
            )
        } else {
            eff.h
        };
        let mut union = valid_aabb(Aabb {
            x: -left,
            y: -top,
            w: eff.w + left + right,
            h: body_height + top + bottom,
        });
        let descendant_clip = (matches!(shape.kind, crate::scene::shape::Kind::Frame)
            && shape.clip_content)
            .then_some(Aabb {
                x: 0.0,
                y: 0.0,
                w: eff.w,
                h: eff.h,
            });

        for &child in pool.children_of(nid) {
            let Some(Some(child_bounds)) = bounds.get(&child).copied() else {
                continue;
            };
            let Some(child_shape) = pool.get(child) else {
                continue;
            };
            let child_local = local_affine(&modifiers.effective_local(child_shape));
            let mapped = child_local.map_rect_aabb_ltrb(
                child_bounds.x,
                child_bounds.y,
                child_bounds.x + child_bounds.w,
                child_bounds.y + child_bounds.h,
            );
            let visible = descendant_clip
                .and_then(|clip| intersect_aabb(mapped, clip))
                .or_else(|| descendant_clip.is_none().then_some(mapped));
            union = union_aabb(union, visible);
        }

        if matches!(shape.kind, crate::scene::shape::Kind::Instance) {
            if let Some(variant_id) = shape.instance_variant {
                if let (Some(Some(variant_bounds)), Some(variant)) =
                    (bounds.get(&variant_id).copied(), pool.get(variant_id))
                {
                    let variant_matrix = snapshot_base_matrix(variant.x, variant.y, 1.0)
                        * local_matrix(&modifiers.effective_local(variant));
                    union = union_aabb(union, map_matrix_aabb(&variant_matrix, variant_bounds));
                }
            }
        }

        if let Some(mut subtree) = union {
            let [left, top, right, bottom] = subtree_effect_outset_per_side(shape);
            subtree.x -= left;
            subtree.y -= top;
            subtree.w += left + right;
            subtree.h += top + bottom;
            union = valid_aabb(subtree);
        }
        bounds.insert(nid, union);
    }

    let local_rect = bounds.remove(&id).flatten()?;
    effect_island_geometry_for_rect(local_rect, &root_local, scale)
}

fn map_matrix_aabb(matrix: &Matrix, bounds: Aabb) -> Option<Aabb> {
    let (mapped, _) = matrix.map_rect(Rect::from_xywh(bounds.x, bounds.y, bounds.w, bounds.h));
    valid_aabb(Aabb {
        x: mapped.left,
        y: mapped.top,
        w: mapped.width(),
        h: mapped.height(),
    })
}

fn effect_island_geometry_for_rect(
    rect: Aabb,
    local: &Matrix,
    scale: f32,
) -> Option<EffectIslandGeometry> {
    if !scale.is_finite() || scale <= 0.0 || !rect.w.is_finite() || !rect.h.is_finite() {
        return None;
    }
    let dev_w = (rect.w * scale).ceil() as i32;
    let dev_h = (rect.h * scale).ceil() as i32;
    if dev_w <= 0 || dev_h <= 0 || dev_w > MAX_EFFECT_ISLAND_PX || dev_h > MAX_EFFECT_ISLAND_PX {
        return None;
    }
    let inv = local.invert()?;
    let base = Matrix::scale((scale, scale)) * Matrix::translate((-rect.x, -rect.y)) * inv;
    Some(EffectIslandGeometry {
        dev_w,
        dev_h,
        base,
        local_rect: (rect.x, rect.y, rect.w, rect.h),
    })
}

fn valid_aabb(bounds: Aabb) -> Option<Aabb> {
    (bounds.x.is_finite()
        && bounds.y.is_finite()
        && bounds.w.is_finite()
        && bounds.h.is_finite()
        && bounds.w > 0.0
        && bounds.h > 0.0)
        .then_some(bounds)
}

fn union_aabb(left: Option<Aabb>, right: Option<Aabb>) -> Option<Aabb> {
    match (left, right) {
        (None, bounds) | (bounds, None) => bounds,
        (Some(a), Some(b)) => {
            let x = a.x.min(b.x);
            let y = a.y.min(b.y);
            let right = (a.x + a.w).max(b.x + b.w);
            let bottom = (a.y + a.h).max(b.y + b.h);
            Some(Aabb {
                x,
                y,
                w: right - x,
                h: bottom - y,
            })
        }
    }
}

fn intersect_aabb(left: Aabb, right: Aabb) -> Option<Aabb> {
    let x = left.x.max(right.x);
    let y = left.y.max(right.y);
    let far_x = (left.x + left.w).min(right.x + right.w);
    let far_y = (left.y + left.h).min(right.y + right.h);
    valid_aabb(Aabb {
        x,
        y,
        w: far_x - x,
        h: far_y - y,
    })
}

/// The bake geometry for one effect island (see [`effect_island_geometry`]).
#[derive(Clone, Debug)]
pub struct EffectIslandGeometry {
    /// Device pixel size of the bake surface.
    pub dev_w: i32,
    pub dev_h: i32,
    /// World-cancel bake base: `paint_export_subtree(id, &base, scale)` paints the
    /// subtree axis-aligned in the node's local frame at `scale`× over the visual bounds.
    pub base: Matrix,
    /// The node-local rect the baked image covers (`[x, y, w, h]`).
    pub local_rect: (f32, f32, f32, f32),
}

#[cfg(test)]
mod bounded_walk_tests {
    use std::cell::Cell;

    use super::*;
    use crate::render::text::EmptyTextLayoutProvider;
    use crate::scene::shape::Kind;

    struct WideSource {
        root: Shape,
        children: Vec<u32>,
        get_calls: Cell<usize>,
    }

    impl ShapeSource for WideSource {
        fn get(&self, id: u32) -> Option<&Shape> {
            self.get_calls.set(self.get_calls.get() + 1);
            (id == self.root.id).then_some(&self.root)
        }

        fn children_of(&self, parent: u32) -> &[u32] {
            if parent == self.root.id {
                &self.children
            } else {
                &[]
            }
        }

        fn text_version(&self, _id: u32) -> u64 {
            0
        }
    }

    #[test]
    fn rejects_wide_fanout_before_scheduling_child_enters() {
        let source = WideSource {
            root: Shape {
                id: 1,
                kind: Kind::Frame,
                visible: true,
                w: 10.0,
                h: 10.0,
                ..Shape::default()
            },
            children: (2..=100_002).collect(),
            get_calls: Cell::new(0),
        };

        assert!(effect_subtree_island_geometry(
            &source,
            &Modifiers::new(),
            1,
            &EmptyTextLayoutProvider,
            1.0,
        )
        .is_none());
        assert!(
            source.get_calls.get() <= 2,
            "fanout must be rejected before child nodes are scheduled or visited"
        );
    }
}
