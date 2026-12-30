//! What a raster export needs of each image: the largest device size it paints
//! the image's whole source at, which node first draws it, and, for a region,
//! whether any of its occurrences can reach the exported rect at all.
//!
//! The resource walk visits every effective occurrence in depth-first order and
//! hands each one to [`ExportImagePlan::enter`]; each image payload of that
//! occurrence then goes through [`ExportImagePlan::image`]. Snapshotting reads
//! the result per asset, so each source is decoded once, at the size the export
//! draws it, and never for an export that cannot show it.
//!
//! An export painted in parts (`parts`) also reads here which part an image is
//! needed for, and how far the effects of its layers reach.

use std::collections::HashMap;

use skia_safe::{Matrix, Rect};

use super::super::resource_walk::EffectiveOccurrenceResourceNode;
use crate::render::effects::reads_node_image;
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::ImageRef;
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::{Affine, ShapeSource};

/// One referenced asset.
#[derive(Clone, Copy, Debug)]
struct AssetDraw {
    /// The largest device size, per axis, any occurrence paints the whole
    /// source at (see `images::image_source_device_footprint`).
    footprint: (f32, f32),
    /// The source's pixel size from its registration's metadata.
    native: Option<(u32, u32)>,
    /// The first node that draws it: the node an omission is reported on.
    node: u32,
    /// The world rect that holds every occurrence's pixels; `None` when it is not
    /// known, or not enough: a text's layout takes its images in, and an effect
    /// that reads a layer as one picture needs all of it at once.
    painted: Option<Rect>,
}

#[derive(Clone, Copy, Default)]
struct Above {
    /// How far, in world units per axis, effects may carry the pixels (the same
    /// support the tile index uses).
    support: [f32; 2],
    /// Whether an effect reads them as one picture, wherever they are.
    read_whole: bool,
}

/// The occurrence the walk is inside.
#[derive(Clone, Copy)]
struct Occurrence {
    node: u32,
    local: (f32, f32),
    device: (f32, f32),
    painted: Option<Rect>,
    in_view: bool,
}

pub(super) struct ExportImagePlan {
    /// The world rect a region export shows; `None` for every other export,
    /// which draws everything it walks.
    view: Option<Rect>,
    /// World → device scale of the export.
    paint_scale: f32,
    /// What the nodes down to each walk depth do with the pixels below them.
    above: Vec<Above>,
    /// The world placement of the current walk root's parent: the walk starts
    /// every root at the identity.
    root_parent: Option<(u32, Affine)>,
    occurrence: Option<Occurrence>,
    assets: HashMap<u32, AssetDraw>,
    /// The farthest, in world units, that effects carry pixels out of a layer
    /// they wrap, and that a filter reads around the pixels it gives.
    carried: f32,
    sampled: f32,
}

impl ExportImagePlan {
    /// `view` is the device crop mapped back to world units through `base`
    /// when the export shows a fixed region of the whole document.
    pub(super) fn new(view: Option<(&Matrix, (i32, i32))>, paint_scale: f32) -> Self {
        let view = view.and_then(|(base, device)| {
            let inverse = base.invert()?;
            let (rect, _) = inverse.map_rect(Rect::from_wh(
                device.0.max(0) as f32,
                device.1.max(0) as f32,
            ));
            rect.is_finite().then_some(rect)
        });
        Self {
            view,
            paint_scale,
            above: Vec::new(),
            root_parent: None,
            occurrence: None,
            assets: HashMap::new(),
            carried: 0.0,
            sampled: 0.0,
        }
    }

    /// Enter one effective occurrence of the walk.
    pub(super) fn enter(
        &mut self,
        pool: &dyn ShapeSource,
        modifiers: &Modifiers,
        node: &EffectiveOccurrenceResourceNode<'_>,
    ) {
        if self
            .root_parent
            .is_none_or(|(root, _)| root != node.root_id)
        {
            let parent = pool
                .parent_world_affine(node.root_id, modifiers)
                .unwrap_or(Affine::IDENTITY);
            self.root_parent = Some((node.root_id, parent));
        }
        let parent = self
            .root_parent
            .map_or(Affine::IDENTITY, |(_, parent)| parent);
        let world = parent.concat(&node.world);
        let local = node.occurrence.resources.local(node.source_id, modifiers);
        let edge = |x: f32, y: f32| {
            let (dx, dy) = world.map_vector(x, y);
            dx.hypot(dy) * self.paint_scale
        };
        let device = (edge(local.w, 0.0), edge(0.0, local.h));

        self.above.truncate(node.depth);
        let Above {
            support: inherited,
            mut read_whole,
        } = self.above.last().copied().unwrap_or_default();
        let grow = |support: [f32; 2], reach: f32| {
            let x = world.map_vector(reach, 0.0);
            let y = world.map_vector(0.0, reach);
            [
                support[0] + x.0.abs() + y.0.abs(),
                support[1] + x.1.abs() + y.1.abs(),
            ]
        };
        let reach = pool
            .get(node.source_id)
            .and_then(|shape| node.occurrence.resources.paint_reach(pool, shape));
        let measured = reach.is_some();
        // A contour may leave its box, so an image on one is not placed by it.
        let boxed = reach.as_ref().is_some_and(|reach| {
            read_whole |= reach
                .effects
                .iter()
                .any(|effect| effect.visible && reads_node_image(effect));
            !matches!(
                reach.kind,
                Kind::Path | Kind::Line | Kind::Arrow | Kind::Text
            )
        });
        let (body, subtree, sampled) = reach.map_or(([0.0; 4], [0.0; 4], 0.0), |reach| {
            (reach.body(), reach.subtree(), reach.filter_sample())
        });
        let max_side = |sides: [f32; 4]| sides.into_iter().fold(0.0_f32, f32::max);
        let own = max_side(body).max(max_side(subtree));
        let support = if measured {
            grow(inherited, max_side(subtree))
        } else {
            [f32::INFINITY; 2]
        };
        self.above.push(Above {
            support,
            read_whole,
        });
        self.carried = self.carried.max(support[0].hypot(support[1]));
        self.sampled = if measured {
            let [x, y] = grow([0.0; 2], sampled);
            self.sampled.max(x).max(y)
        } else {
            f32::INFINITY
        };

        // An unmeasurable reach is unbounded: such a node is never culled.
        let painted = measured
            .then(|| {
                let [grow_x, grow_y] = grow(inherited, own);
                let bounds = world.map_rect_aabb_ltrb(0.0, 0.0, local.w, local.h);
                Rect::from_xywh(
                    bounds.x - grow_x,
                    bounds.y - grow_y,
                    bounds.w + 2.0 * grow_x,
                    bounds.h + 2.0 * grow_y,
                )
            })
            .filter(Rect::is_finite);
        let in_view = match (self.view, painted) {
            (Some(view), Some(painted)) => Rect::intersects2(painted, view),
            _ => true,
        };
        self.occurrence = Some(Occurrence {
            node: node.source_id,
            local: (local.w, local.h),
            device,
            painted: painted.filter(|_| boxed && !read_whole),
            in_view,
        });
    }

    /// Record one image payload of the current occurrence. `native` is the
    /// source's pixel size, read only for a fit that needs it. Answers whether
    /// the export can show the image, i.e. whether it must be prepared.
    pub(super) fn image(
        &mut self,
        image: &ImageRef,
        native: impl FnOnce() -> Option<(u32, u32)>,
    ) -> bool {
        let Some(occurrence) = self.occurrence else {
            return true;
        };
        if !occurrence.in_view {
            return false;
        }
        let draw = self
            .assets
            .entry(image.asset_id)
            .or_insert_with(|| AssetDraw {
                footprint: (0.0, 0.0),
                // Read once per asset: every later occurrence reuses it.
                native: native(),
                node: occurrence.node,
                painted: occurrence.painted,
            });
        draw.painted = draw.painted.zip(occurrence.painted).map(|(a, b)| {
            Rect::new(
                a.left.min(b.left),
                a.top.min(b.top),
                a.right.max(b.right),
                a.bottom.max(b.bottom),
            )
        });
        let footprint = match draw.native {
            Some(native) => crate::render::images::image_source_device_footprint(
                image,
                occurrence.local,
                occurrence.device,
                native,
            ),
            // Unknown metadata: nothing to size, and snapshotting refuses it.
            None => (f32::INFINITY, f32::INFINITY),
        };
        draw.footprint.0 = draw.footprint.0.max(footprint.0);
        draw.footprint.1 = draw.footprint.1.max(footprint.1);
        true
    }

    /// The largest device size `asset`'s whole source is painted at; the
    /// native size (no downsampling) when the walk never sized it.
    pub(super) fn footprint(&self, asset: u32) -> (f32, f32) {
        self.assets
            .get(&asset)
            .map_or((f32::INFINITY, f32::INFINITY), |draw| draw.footprint)
    }

    /// The rows of the picture `asset` is drawn in; `None` when it is needed from
    /// the start to the end. `to_picture` maps the world to the picture's pixels.
    pub(super) fn rows(&self, asset: u32, to_picture: &Matrix) -> Option<(f32, f32)> {
        let painted = self.assets.get(&asset)?.painted?;
        let rows = to_picture.map_rect(painted).0;
        // Soft edges and rounding.
        Some((rows.top - 1.0, rows.bottom + 1.0))
    }

    /// How far, in pixels of the picture, effects carry pixels out of a layer.
    pub(super) fn carried(&self) -> f32 {
        self.carried * self.paint_scale
    }

    /// How far, in pixels of the picture, a filter reads around its own pixels.
    pub(super) fn sampled(&self) -> f32 {
        self.sampled * self.paint_scale
    }

    /// The node an omission of `asset` is reported on.
    pub(super) fn node(&self, asset: u32) -> Option<u32> {
        self.assets.get(&asset).map(|draw| draw.node)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_region_view_is_the_device_crop_in_world_units() {
        let base = Matrix::translate((-100.0, -50.0)) * Matrix::scale((0.5, 0.5));
        let plan = ExportImagePlan::new(Some((&base, (720, 450))), 0.5);
        let view = plan.view.expect("invertible base");
        assert_eq!(
            (view.left, view.top, view.right, view.bottom),
            (200.0, 100.0, 1640.0, 1000.0)
        );
    }

    #[test]
    fn an_unsized_asset_keeps_its_native_resolution() {
        let plan = ExportImagePlan::new(None, 1.0);
        assert_eq!(plan.footprint(7), (f32::INFINITY, f32::INFINITY));
        assert_eq!(plan.node(7), None);
    }
}
