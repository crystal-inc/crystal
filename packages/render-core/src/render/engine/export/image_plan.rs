//! What a raster export needs of each image: the largest device size it paints
//! the image's whole source at, which node first draws it, and, for a region,
//! whether any of its occurrences can reach the exported rect at all.
//!
//! The resource walk visits every effective occurrence in depth-first order and
//! hands each one to [`ExportImagePlan::enter`]; each image payload of that
//! occurrence then goes through [`ExportImagePlan::image`]. Snapshotting reads
//! the result per asset, so each source is decoded once, at the size the export
//! draws it, and never for an export that cannot show it.

use std::collections::HashMap;

use skia_safe::{Matrix, Rect};

use super::super::resource_walk::EffectiveOccurrenceResourceNode;
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::ImageRef;
use crate::scene::shapes_pool::{Affine, ShapeSource};

#[cfg(feature = "blood")]
use crate::export::blood::ExportRect;

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodPair {
    x: f32,
    y: f32,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodOccurrenceGeometry {
    device: BloodPair,
    support: BloodPair,
    in_view: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_export_image_occurrence(
        world: &Affine,
        local_w: f32,
        local_h: f32,
        paint_scale: f32,
        inherited: &BloodPair,
        measured: bool,
        body: *const f32,
        body_len: usize,
        subtree: *const f32,
        subtree_len: usize,
        clipped: bool,
        bounds: &ExportRect,
        view: &Rect,
    ) -> BloodOccurrenceGeometry;
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_export_host_hypot(x: f32, y: f32) -> f32 {
    x.hypot(y)
}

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
}

/// The occurrence the walk is inside.
#[derive(Clone, Copy)]
struct Occurrence {
    node: u32,
    local: (f32, f32),
    device: (f32, f32),
    in_view: bool,
}

pub(super) struct ExportImagePlan {
    /// The world rect a region export shows; `None` for every other export,
    /// which draws everything it walks.
    view: Option<Rect>,
    /// World → device scale of the export.
    paint_scale: f32,
    /// How far, in world units per axis, ancestor effects may carry the pixels
    /// of a node at each walk depth (the same support the tile index uses).
    support: Vec<[f32; 2]>,
    /// The world placement of the current walk root's parent: the walk starts
    /// every root at the identity.
    root_parent: Option<(u32, Affine)>,
    occurrence: Option<Occurrence>,
    assets: HashMap<u32, AssetDraw>,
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
            support: Vec::new(),
            root_parent: None,
            occurrence: None,
            assets: HashMap::new(),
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
        #[cfg(feature = "blood")]
        let (device, in_view) = {
            self.support.truncate(node.depth);
            let [x, y] = self.support.last().copied().unwrap_or([0.0; 2]);
            let inherited = BloodPair { x, y };
            let reach = pool
                .get(node.source_id)
                .and_then(|shape| node.occurrence.resources.paint_reach(pool, shape));
            let (body, subtree) = reach.as_ref().map_or(([0.0; 4], [0.0; 4]), |reach| {
                (reach.body(), reach.subtree())
            });
            let clipped = self.view.is_some();
            let view = self.view.unwrap_or_default();
            let mut bounds = ExportRect {
                x: 0.0,
                y: 0.0,
                w: 0.0,
                h: 0.0,
            };
            if clipped && reach.is_some() {
                let placed = world.map_rect_aabb_ltrb(0.0, 0.0, local.w, local.h);
                bounds = ExportRect {
                    x: placed.x,
                    y: placed.y,
                    w: placed.w,
                    h: placed.h,
                };
            }
            let facts = crate::blood::checked(|| unsafe {
                crystal_export_image_occurrence(
                    &world,
                    local.w,
                    local.h,
                    self.paint_scale,
                    &inherited,
                    reach.is_some(),
                    body.as_ptr(),
                    body.len(),
                    subtree.as_ptr(),
                    subtree.len(),
                    clipped,
                    &bounds,
                    &view,
                )
            });
            self.support.push([facts.support.x, facts.support.y]);
            ((facts.device.x, facts.device.y), facts.in_view)
        };
        #[cfg(not(feature = "blood"))]
        let (device, in_view) = {
            let edge = |x: f32, y: f32| {
                let (dx, dy) = world.map_vector(x, y);
                dx.hypot(dy) * self.paint_scale
            };
            let device = (edge(local.w, 0.0), edge(0.0, local.h));

            self.support.truncate(node.depth);
            let inherited = self.support.last().copied().unwrap_or([0.0; 2]);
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
            let (body, subtree) = reach.map_or(([0.0; 4], [0.0; 4]), |reach| {
                (reach.body(), reach.subtree())
            });
            let max_side = |sides: [f32; 4]| sides.into_iter().fold(0.0_f32, f32::max);
            let own = max_side(body).max(max_side(subtree));
            self.support.push(if measured {
                grow(inherited, max_side(subtree))
            } else {
                [f32::INFINITY; 2]
            });

            let in_view = match self.view {
                None => true,
                // An unmeasurable reach is unbounded: such a node is never culled.
                Some(_) if !measured => true,
                Some(view) => {
                    let [grow_x, grow_y] = grow(inherited, own);
                    let bounds = world.map_rect_aabb_ltrb(0.0, 0.0, local.w, local.h);
                    let painted = Rect::from_xywh(
                        bounds.x - grow_x,
                        bounds.y - grow_y,
                        bounds.w + 2.0 * grow_x,
                        bounds.h + 2.0 * grow_y,
                    );
                    !painted.is_finite() || Rect::intersects2(painted, view)
                }
            };
            (device, in_view)
        };
        self.occurrence = Some(Occurrence {
            node: node.source_id,
            local: (local.w, local.h),
            device,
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
