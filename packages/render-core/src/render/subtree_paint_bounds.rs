//! Painted bounds in each node's local frame, including nested instance
//! sources, transforms, strokes, filters, text ink and clipping ancestors.

use crate::render::effects::PaintReach;
use crate::render::engine::resource_walk::{
    EffectiveOccurrenceResourceStep, EffectiveOccurrenceResourceWalk,
};
use crate::render::geometry::{contour_paint_extent_of, Contour};
use crate::render::text::{text_paint_extent, TextLayoutProvider};
use crate::scene::modifiers::{EffectiveLocal, Modifiers};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::{
    instance_source_pose_base, local_affine, Aabb, Affine, SceneWalk, SceneWalkEvent,
    SceneWalkOptions, ShapeSource,
};
use std::collections::HashMap;

pub(crate) struct SubtreePaintBounds {
    bounds: HashMap<u32, Option<Aabb>>,
    pub(crate) visits: usize,
}

impl SubtreePaintBounds {
    pub(crate) fn build(
        pool: &dyn ShapeSource,
        modifiers: &Modifiers,
        roots: &[u32],
        text_layout: &dyn TextLayoutProvider,
        mut visit: impl FnMut(&Shape),
    ) -> Option<Self> {
        let mut bounds: HashMap<u32, Option<Aabb>> = HashMap::new();
        let mut walk = SceneWalk::new(
            pool,
            roots,
            SceneWalkOptions {
                follow_instance_variants: true,
                visible_only: true,
            },
        );
        while let Some(event) = walk.next_event().ok()? {
            let SceneWalkEvent::Exit(nid) = event else {
                continue;
            };
            let Some(shape) = pool.get(nid) else {
                continue;
            };
            let eff = modifiers.effective_local(shape);
            let reach = PaintReach::from(shape);
            let mut node = NodePaintBounds::new(
                &reach,
                &eff,
                shape.clip_content,
                shape.text.as_ref(),
                text_layout.layout(nid),
                Contour {
                    kind: &shape.kind,
                    path: shape.path.as_ref(),
                    points: shape.points.as_ref(),
                    committed: (shape.w, shape.h),
                },
            );
            for &child in pool.children_of(nid) {
                if let (Some(Some(bounds)), Some(child_shape)) =
                    (bounds.get(&child), pool.get(child))
                {
                    node.include(mapped(
                        local_affine(&modifiers.effective_local(child_shape)),
                        *bounds,
                    ));
                }
            }
            if let Some(variant) = shape
                .instance_variant
                .filter(|_| matches!(shape.kind, Kind::Instance))
            {
                if let (Some(Some(bounds)), Some(variant)) =
                    (bounds.get(&variant), pool.get(variant))
                {
                    let local = modifiers.effective_local(variant);
                    node.include(mapped(
                        instance_source_pose_base(&local).concat(&local_affine(&local)),
                        *bounds,
                    ));
                }
            }
            bounds.insert(nid, node.finish());
            visit(shape);
        }

        let visits = walk.visits();
        Some(Self { bounds, visits })
    }

    pub(crate) fn get(&self, id: u32) -> Option<Aabb> {
        self.bounds.get(&id).copied().flatten()
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
struct NodePaintBounds {
    bounds: Aabb,
    outset: [f32; 4],
    width: f32,
    height: f32,
    clips: bool,
    present: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_subtree_start(node: &mut NodePaintBounds, body: *const f32, len: usize);
    fn crystal_subtree_include(node: &mut NodePaintBounds, child: &Aabb);
    fn crystal_subtree_finish(node: &mut NodePaintBounds) -> bool;
}

#[cfg(not(feature = "blood"))]
struct NodePaintBounds {
    union: Option<Aabb>,
    clip: Option<Aabb>,
    outset: [f32; 4],
}

impl NodePaintBounds {
    fn new(
        reach: &PaintReach,
        local: &EffectiveLocal,
        clips: bool,
        text: Option<&crate::text::doc::TextData>,
        layout: Option<&crate::render::text::CachedText>,
        contour: Contour,
    ) -> Self {
        let body = reach.body();
        // The same union `body_paint_extent` takes, over parts this walk
        // resolves per occurrence (an override's text, path or points).
        let [x0, y0, x1, y1] = if matches!(reach.kind, Kind::Text) {
            text_paint_extent(text, local.w, local.h, layout)
        } else {
            contour_paint_extent_of(&contour, local.w, local.h)
        };
        let clip = matches!(reach.kind, Kind::Frame) && clips;
        #[cfg(feature = "blood")]
        {
            let mut node = Self {
                bounds: Aabb {
                    x: x0,
                    y: y0,
                    w: x1 - x0,
                    h: y1 - y0,
                },
                outset: reach.subtree(),
                width: local.w,
                height: local.h,
                clips: clip,
                present: false,
            };
            // SAFETY: the C-layout accumulator and four edge values live across this call.
            crate::blood::checked(|| unsafe {
                crystal_subtree_start(&mut node, body.as_ptr(), body.len())
            });
            node
        }
        #[cfg(not(feature = "blood"))]
        {
            let [l, t, r, b] = body;
            Self {
                union: valid_aabb(Aabb {
                    x: x0 - l,
                    y: y0 - t,
                    w: x1 - x0 + l + r,
                    h: y1 - y0 + t + b,
                }),
                clip: clip.then_some(Aabb {
                    x: 0.,
                    y: 0.,
                    w: local.w,
                    h: local.h,
                }),
                outset: reach.subtree(),
            }
        }
    }

    #[cfg(feature = "blood")]
    fn include(&mut self, child: Aabb) {
        // SAFETY: child is an independent copy. Neither borrow escapes the call.
        crate::blood::checked(|| unsafe { crystal_subtree_include(self, &child) });
    }

    #[cfg(feature = "blood")]
    fn finish(mut self) -> Option<Aabb> {
        // SAFETY: the accumulator is exclusively owned until the call returns.
        crate::blood::checked(|| unsafe { crystal_subtree_finish(&mut self) })
            .then_some(self.bounds)
    }

    #[cfg(not(feature = "blood"))]
    fn include(&mut self, child: Aabb) {
        self.union = union_aabb(
            self.union,
            match self.clip {
                Some(clip) => intersect_aabb(child, clip),
                None => Some(child),
            },
        );
    }
    #[cfg(not(feature = "blood"))]
    fn finish(self) -> Option<Aabb> {
        let bounds = self.union?;
        let [l, t, r, b] = self.outset;
        valid_aabb(Aabb {
            x: bounds.x - l,
            y: bounds.y - t,
            w: bounds.w + l + r,
            h: bounds.h + t + b,
        })
    }
}

fn mapped(matrix: Affine, bounds: Aabb) -> Aabb {
    matrix.map_rect_aabb_ltrb(bounds.x, bounds.y, bounds.x + bounds.w, bounds.y + bounds.h)
}

struct OccurrenceBounds {
    geometry: NodePaintBounds,
    to_parent: Affine,
}

/// Measure a snapshot in its instance-local frame. An override can move or
/// unhide a descendant, or substitute a different nested variant. The resource
/// walker already resolves each occurrence separately without cloning shapes.
pub(crate) fn instance_content_bounds(
    pool: &dyn ShapeSource,
    variant: u32,
    owner: Option<u32>,
    modifiers: &Modifiers,
    layouts: &dyn TextLayoutProvider,
) -> Option<Aabb> {
    let roots = [owner.unwrap_or(variant)];
    let mut walk = match owner {
        Some(owner) => EffectiveOccurrenceResourceWalk::for_instance_variant(owner, variant),
        None => EffectiveOccurrenceResourceWalk::new(),
    };
    let mut stack: Vec<OccurrenceBounds> = Vec::new();
    let mut result = None;
    loop {
        let next = match walk
            .advance_with_modifiers(pool, &roots, Some(modifiers))
            .ok()?
        {
            EffectiveOccurrenceResourceStep::Inspected => continue,
            EffectiveOccurrenceResourceStep::Node(node) => Some(node),
            EffectiveOccurrenceResourceStep::Complete => None,
        };
        let depth = next
            .as_ref()
            .map_or(0, |node| node.depth - usize::from(owner.is_some()));
        while stack.len() > depth {
            let last = stack.pop()?;
            if let Some(bounds) = last.geometry.finish() {
                let child = mapped(last.to_parent, bounds);
                if let Some(parent) = stack.last_mut() {
                    parent.geometry.include(child);
                } else {
                    result = Some(child);
                }
            }
        }
        let Some(node) = next else {
            return result;
        };
        let source = pool.get(node.source_id)?;
        let fields = &node.occurrence.resources;
        let mut matrix = local_affine(&node.local);
        if node.variant_root || (node.depth == 0 && owner.is_none()) {
            matrix = instance_source_pose_base(&modifiers.effective_local(source)).concat(&matrix);
        }
        let reach = fields.paint_reach(pool, source)?;
        let text = fields.text(pool);
        let layout = text.and_then(|text| {
            let key = crate::render::text::OccurrenceTextLayoutKey::for_occurrence(
                pool,
                source.id,
                node.occurrence.text_source,
                text,
                (node.local.w, node.local.h),
                crate::render::text::text_stroke(reach.strokes),
            );
            layouts
                .layout_override(source.id, key)
                .or_else(|| layouts.layout(source.id))
        });
        stack.push(OccurrenceBounds {
            geometry: NodePaintBounds::new(
                &reach,
                &node.local,
                fields.clips,
                text,
                layout,
                // An occurrence's path is authored at the occurrence's own box.
                Contour {
                    kind: reach.kind,
                    path: fields.path(pool),
                    points: reach.points,
                    committed: (node.local.w, node.local.h),
                },
            ),
            to_parent: matrix,
        });
    }
}

#[cfg(not(feature = "blood"))]
fn valid_aabb(bounds: Aabb) -> Option<Aabb> {
    (bounds.x.is_finite()
        && bounds.y.is_finite()
        && bounds.w.is_finite()
        && bounds.h.is_finite()
        && bounds.w > 0.0
        && bounds.h > 0.0)
        .then_some(bounds)
}

#[cfg(not(feature = "blood"))]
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

#[cfg(not(feature = "blood"))]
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::delta::generated_layout_v2::{
        INSTANCE_OVERRIDE_CORE_FLAG_CLIP_CONTENT, INSTANCE_OVERRIDE_CORE_FLAG_INSTANCE_VARIANT,
    };
    use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides};
    use crate::scene::shapes_pool::ShapesPool;

    #[test]
    fn a_hidden_representatives_swapped_source_obeys_its_override_clip() {
        let mut pool = ShapesPool::new();
        let frame = |id, w| Shape {
            id,
            kind: Kind::Frame,
            w,
            h: 30.,
            ..Default::default()
        };
        pool.upsert(frame(1, 45.));
        pool.upsert(Shape {
            id: 2,
            parent: 1,
            x: 20.,
            kind: Kind::Instance,
            instance_variant: Some(3),
            w: 25.,
            h: 30.,
            ..Default::default()
        });
        pool.upsert(frame(3, 25.));
        pool.upsert(frame(4, 200.));
        for clip in [false, true] {
            pool.upsert(Shape {
                id: 10,
                kind: Kind::Instance,
                instance_variant: Some(1),
                visible: false,
                instance_overrides: Some(InstanceOverrides {
                    hash: 42,
                    records: vec![
                        InstanceNodeOverride {
                            source_id: 1,
                            core_mask: INSTANCE_OVERRIDE_CORE_FLAG_CLIP_CONTENT,
                            clip_content: clip,
                            ..Default::default()
                        },
                        InstanceNodeOverride {
                            source_id: 2,
                            core_mask: INSTANCE_OVERRIDE_CORE_FLAG_INSTANCE_VARIANT,
                            instance_variant: Some(4),
                            ..Default::default()
                        },
                    ],
                }),
                ..Default::default()
            });
            let bounds = instance_content_bounds(
                &pool,
                1,
                Some(10),
                &Default::default(),
                &crate::render::text::EmptyTextLayoutProvider,
            )
            .unwrap();
            assert_eq!((bounds.x, bounds.w), (0., if clip { 45. } else { 220. }));
        }
    }
}
