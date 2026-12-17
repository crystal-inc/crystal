//! A backdrop needing pixels beneath an editor outline replays that part of
//! the authored paint order without outlines. The replay starts in the same
//! transparent compositing layer that the live backdrop would sample.

use std::cell::Cell;

use skia_safe::{Canvas, Matrix, Picture, PictureRecorder, Rect};

use crate::scene::component_set::has_wrapper;
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::EffectKind;
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::ShapesPool;

use super::{walk::ActivePath, PaintPass};

pub(super) struct BackdropCapture<'a> {
    target: &'a [u32],
    layer_depth: usize,
    done: Cell<bool>,
}

impl BackdropCapture<'_> {
    pub(super) fn visits(&self, parent: &[u32], id: u32) -> bool {
        let layer = &self.target[..self.layer_depth];
        !self.done.get()
            && if parent.len() >= layer.len() {
                parent.starts_with(layer)
            } else {
                layer.starts_with(parent) && layer[parent.len()] == id
            }
    }

    pub(super) fn inside_layer(&self, depth: usize) -> bool {
        depth >= self.layer_depth
    }

    pub(super) fn opens_layer(&self, depth: usize) -> bool {
        depth > self.layer_depth
    }

    pub(super) fn stop_at(&self, path: &[u32]) -> bool {
        if self.target != path {
            return false;
        }
        self.done.set(true);
        true
    }

    pub(super) fn done(&self) -> bool {
        self.done.get()
    }
}

/// Replay the actual tile or viewport plan, resuming from the start of the
/// source layer if there is a continuation.
pub(super) struct GuideBackdrop<'a> {
    pub prefix: &'a dyn Fn(&Canvas, &BackdropCapture<'_>),
    pub outlines: &'a [OutlineBounds],
    pub pool: &'a ShapesPool,
}

pub(super) struct OutlineBounds {
    id: u32,
    edges: [Rect; 4],
}

pub(super) fn overlaps_a_backdrop(
    pool: &ShapesPool,
    pass: &PaintPass<'_>,
    ids: impl Iterator<Item = u32>,
    outlines: &[OutlineBounds],
) -> bool {
    !outlines.is_empty()
        && ids.filter_map(|id| pool.get(id)).any(|shape| {
            if !shape.visible {
                return false;
            }
            // A live instance can bring a backdrop reader into the tile without
            // its source appearing in the induced tree.
            if shape.instance_variant.is_some() {
                return true;
            }
            let Some(radius) = crate::render::effects::max_visible_background_blur_radius(shape)
            else {
                return false;
            };
            let Some(parent) = pool.parent_world_affine(shape.id, pass.modifiers) else {
                return false;
            };
            let local = pass.modifiers.effective_local(shape);
            let world = parent.concat(&crate::scene::shapes_pool::local_affine(&local));
            let sample = sampling_rect(&local, radius, pass.blur_sigma_cap);
            let sample = affine_rect(world, sample);
            outlines.iter().any(|outline| {
                outline.id != shape.id
                    && outline
                        .edges
                        .iter()
                        .any(|edge| super::cull::rects_touch(*edge, sample))
            })
        })
}

fn affine_rect(world: crate::scene::shapes_pool::Affine, rect: Rect) -> Rect {
    let a = world.map_point(rect.left, rect.top);
    let b = world.map_point(rect.right, rect.top);
    let c = world.map_point(rect.left, rect.bottom);
    let d = world.map_point(rect.right, rect.bottom);
    Rect::new(
        a.0.min(b.0).min(c.0).min(d.0),
        a.1.min(b.1).min(c.1).min(d.1),
        a.0.max(b.0).max(c.0).max(d.0),
        a.1.max(b.1).max(c.1).max(d.1),
    )
}

fn sampling_rect(local: &EffectiveLocal, radius: f32, sigma_cap: f32) -> Rect {
    let halo = (radius / 2.0).min(sigma_cap) * 3.0 + 2.0;
    Rect::from_wh(local.w, local.h).with_outset((halo, halo))
}

pub(super) fn outline_bounds(
    pool: &ShapesPool,
    pass: &PaintPass<'_>,
    ids: impl Iterator<Item = u32>,
) -> Vec<OutlineBounds> {
    ids.filter_map(|id| {
        let shape = pool.get(id)?;
        if !shape.visible || !has_wrapper(pool, shape) {
            return None;
        }
        // A lower layer blur or procedural effect can put pixels from the
        // outline beyond its original edge. Let the clean replay handle those
        // pixels whenever that effect's subtree is relevant to this tile.
        if outline_passes_through_an_effect(pool, shape) {
            return Some(OutlineBounds {
                id,
                edges: [pass.tile_world; 4],
            });
        }
        let parent = pool.parent_world_affine(id, pass.modifiers)?;
        let local = pass.modifiers.effective_local(shape);
        let world = parent.concat(&crate::scene::shapes_pool::local_affine(&local));
        // The entire rounded corner lies in these edge strips. Do not treat
        // the interior of a large set as possible outline input.
        let edge = super::component_set::CORNER_RADIUS_WORLD + 1.0;
        let edges = [
            (0., 0., local.w, edge),
            (0., local.h - edge, local.w, edge),
            (0., 0., edge, local.h),
            (local.w - edge, 0., edge, local.h),
        ]
        .map(|(x, y, w, h)| affine_rect(world, Rect::from_xywh(x, y, w, h)));
        edges
            .iter()
            .any(|edge| super::cull::rects_touch(*edge, pass.tile_world))
            .then_some(OutlineBounds { id, edges })
    })
    .collect()
}

fn outline_passes_through_an_effect<'a>(pool: &'a ShapesPool, mut shape: &'a Shape) -> bool {
    for _ in 0..=pool.len() {
        if shape.effects.iter().any(|effect| {
            effect.visible
                && ((effect.kind == EffectKind::Blur && effect.radius > 0.0)
                    || crate::render::effects::reads_node_image(effect))
        }) {
            return true;
        }
        let Some(parent) = pool.get(shape.parent) else {
            break;
        };
        shape = parent;
    }
    false
}

fn is_in_prefix(pool: &ShapesPool, mut guide: u32, active: &ActivePath) -> bool {
    let mut ancestry = crate::scratch::ID_VECS.acquire();
    for _ in 0..=pool.len() {
        let Some(shape) = pool.get(guide).filter(|shape| shape.visible) else {
            return false;
        };
        ancestry.push(guide);
        if shape.parent == crate::scene::shapes_pool::ROOT_PARENT {
            break;
        }
        guide = shape.parent;
    }
    let target = active.ids();
    let common = ancestry
        .iter()
        .rev()
        .zip(target)
        .take_while(|(left, right)| left == right)
        .count();
    if common < active.layer_depth() || common == ancestry.len() || common == target.len() {
        return false;
    }
    let prior = ancestry[ancestry.len() - common - 1];
    match (pool.child_order(prior), pool.child_order(target[common])) {
        (Some((a, i)), Some((b, j))) => a == b && i < j,
        _ => false,
    }
}

pub(super) fn input(
    pass: &PaintPass<'_>,
    shape: &Shape,
    eff: &EffectiveLocal,
    world: &Matrix,
    active: &ActivePath,
) -> Option<Picture> {
    let replay = pass.guide_backdrop?;
    let radius = crate::render::effects::max_visible_background_blur_radius(shape)?;
    let sigma = (radius / 2.0).min(pass.blur_sigma_cap);
    if !sigma.is_finite() || sigma <= 0. {
        return None;
    }
    let sample = sampling_rect(eff, radius, pass.blur_sigma_cap);
    let sample_world = world.map_rect(sample).0;
    if !replay.outlines.iter().any(|outline| {
        outline
            .edges
            .iter()
            .any(|edge| super::cull::rects_touch(*edge, sample_world))
            && is_in_prefix(replay.pool, outline.id, active)
    }) {
        return None;
    }

    let to_local = world.invert()?;
    // Keep the full tile as the recording's input. An earlier blur in the
    // prefix may itself need pixels outside this effect's immediate halo.
    let bounds = to_local.map_rect(pass.tile_world).0;
    if !bounds.is_finite() || bounds.is_empty() {
        return None;
    }
    let capture = BackdropCapture {
        target: active.ids(),
        layer_depth: active.layer_depth(),
        done: Cell::new(false),
    };
    let mut recorder = PictureRecorder::new();
    let canvas = recorder.begin_recording(bounds, false);
    canvas.concat(&to_local);
    (replay.prefix)(canvas, &capture);
    if !capture.done() {
        return None;
    }
    recorder.finish_recording_as_picture(None)
}
