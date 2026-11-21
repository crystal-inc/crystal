//! Repaint the old and new ink of a translated selection on a persistent,
//! transparent scene layer. The presentation target still receives a complete
//! scene every frame, with the current background and screen-space overlays.
use std::collections::{HashMap, HashSet};

use skia_safe::{
    gpu, Canvas, ClipOp, Color, IRect, Matrix, Rect, RoundOut, SamplingOptions, Surface,
};

use super::{alloc_render_target, RenderState};
use crate::budget::VramBudget;
use crate::render::transform::local_matrix;
use crate::render::{LodFlags, Viewport};
use crate::scene::apply_delta_v2::AppliedDelta;
use crate::scene::modifiers::{EffectiveLocal, Modifiers};
use crate::scene::paint_data::{BlendMode, Paint};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::{ShapeSource, ShapesPool, ROOT_PARENT};

// Limit per-viewport ink storage and edits coalesced between presentations.
const MAX_INDEXED_RECTS: usize = 4096;
const MAX_CHANGED_RECTS: usize = 256;

/// One budgeted target, released on gesture end or memory pressure. A rebuilt
/// command plan may reuse it only after reconciling accepted local changes.
pub(super) struct TranslationLayer {
    moving: u32,
    view: [f32; 6],
    scene: u64,
    static_ink: HashMap<u32, IRect>,
    changed: HashSet<u32>,
    edit_damage: IRect,
    surface: Option<Surface>,
    previous: Option<Pose>,
    #[cfg(test)]
    pub(super) partial_frames: usize,
}

#[derive(Clone, Copy, PartialEq)]
struct Pose {
    translation: (f32, f32),
    ink: IRect,
    lod: LodFlags,
    fast: bool,
}

impl TranslationLayer {
    pub(super) fn after_delta(
        mut self,
        previous: u64,
        pool: &ShapesPool,
        applied: &AppliedDelta,
    ) -> Option<Self> {
        if previous != self.scene
            || applied.bulk
            || !applied.dirty_variants.is_empty()
            || !applied.reordered_moved.is_empty()
            || !applied.previous_ancestors.is_empty()
            || !applied.removed_ancestors.is_empty()
            || self
                .changed
                .len()
                .saturating_add(applied.upserted.len())
                .saturating_add(applied.removed.len())
                > MAX_CHANGED_RECTS
            || applied.upserted.iter().any(|&id| {
                pool.get(id)
                    .is_some_and(|s| !local_rect(s) || !pool.children_of(id).is_empty())
            })
        {
            return None;
        }
        self.changed
            .extend(applied.upserted.iter().chain(&applied.removed).copied());
        self.scene = pool.scene_revision();
        Some(self)
    }

    pub(super) fn prepare(
        state: &RenderState,
        relevant: &HashSet<u32>,
        previous: Option<Self>,
    ) -> Option<Self> {
        if !cfg!(all(target_os = "macos", feature = "metal"))
            || state.ctx.backend() != gpu::ganesh::BackendApi::Metal
            || state.viewport.surface_w != state.screen.width() as f32
            || state.viewport.surface_h != state.screen.height() as f32
            || !state.direct_modifier_paint
            || !state.modifiers.is_pure_translation_group()
        {
            return None;
        }
        let info = state.screen.image_info();
        if !matches!(
            info.color_type(),
            skia_safe::ColorType::RGBA8888 | skia_safe::ColorType::BGRA8888
        ) || info.color_space().is_some()
            || info.alpha_type() != skia_safe::AlphaType::Premul
        {
            return None;
        }
        let mut roots = state.modifiers.active_translation_roots();
        let moving = roots.next()?;
        // Admit one root and a scene whose raster coverage is local to each
        // box. Filter sampling, live resources, transformed clips and text
        // catch-up use the full painter until their damage is provable.
        if roots.next().is_some()
            || relevant.len() > MAX_INDEXED_RECTS
            || !relevant.contains(&moving)
            || !relevant.iter().all(|&id| {
                state.pool.get(id).is_some_and(local_rect) && state.pool.children_of(id).is_empty()
            })
        {
            return None;
        }
        let vp = state.viewport;
        let view = [vp.tx, vp.ty, vp.scale, vp.dpr, vp.surface_w, vp.surface_h];
        let scene = state.pool.scene_revision();
        if let Some(mut layer) =
            previous.filter(|l| l.view == view && l.moving == moving && l.scene == scene)
        {
            for id in layer.changed.drain() {
                let old = if id == moving {
                    layer.previous.map(|pose| pose.ink)
                } else {
                    layer.static_ink.remove(&id)
                }
                .unwrap_or_default();
                let new = if relevant.contains(&id) {
                    device_ink(&vp, state.modifiers.effective_local(state.pool.get(id)?))?
                } else {
                    IRect::default()
                };
                if id != moving && !new.is_empty() {
                    layer.static_ink.insert(id, new);
                }
                layer.edit_damage = IRect::join(&layer.edit_damage, &IRect::join(&old, &new));
            }
            return Some(layer);
        }
        let mut static_ink = HashMap::new();
        for &id in relevant {
            if id != moving {
                let shape = state.pool.get(id)?;
                let ink = device_ink(&vp, EffectiveLocal::from_shape(shape))?;
                if !ink.is_empty() {
                    static_ink.insert(id, ink);
                }
            }
        }
        Some(Self {
            moving,
            scene,
            view,
            static_ink,
            edit_damage: IRect::default(),
            changed: HashSet::new(),
            surface: None,
            previous: None,
            #[cfg(test)]
            partial_frames: 0,
        })
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn compose(
        &mut self,
        target: &Canvas,
        ctx: &mut gpu::DirectContext,
        budget: VramBudget,
        vp: &Viewport,
        lod: LodFlags,
        fast: bool,
        pool: &ShapesPool,
        modifiers: &Modifiers,
        paint: impl FnOnce(&Canvas, Option<Rect>),
    ) -> bool {
        let Some(shape) = pool.get(self.moving) else {
            return false;
        };
        let Some(translation) = modifiers.translation_group_value() else {
            return false;
        };
        let size = IRect::from_wh(vp.surface_w as i32, vp.surface_h as i32);
        let factor = vp.factor();
        let Some(ink) = device_ink(vp, modifiers.effective_local(shape)) else {
            return false;
        };
        let pose = Pose {
            ink,
            translation,
            lod,
            fast,
        };
        if self.surface.is_none() {
            if large(ink, size) {
                return false;
            }
            let bytes = (size.width() as usize)
                .saturating_mul(size.height() as usize)
                .saturating_mul(4);
            if !budget.admits_gpu_allocation(
                ctx.resource_cache_usage().resource_bytes,
                ctx.resource_cache_purgeable_bytes(),
                bytes,
            ) {
                return false;
            }
            self.surface = alloc_render_target(ctx, size.width(), size.height());
        }
        let Some(surface) = &mut self.surface else {
            return false;
        };
        let movement = match self.previous {
            Some(last) if last == pose => IRect::default(),
            Some(last) if last.lod == lod && last.fast == fast => IRect::join(&last.ink, &ink),
            _ => size,
        };
        let area = IRect::join(&movement, &std::mem::take(&mut self.edit_damage));
        if !area.is_empty() {
            let area = if large(area, size) { size } else { area };
            let canvas = surface.canvas();
            canvas.save();
            canvas.clip_irect(area, ClipOp::Intersect);
            canvas.clear(Color::TRANSPARENT);
            let world = if area == size {
                None
            } else {
                #[cfg(test)]
                {
                    self.partial_frames += 1;
                }
                // Expand the CPU cull beyond the hard device scissor for AA.
                // Intersect it with the ordinary viewport cull so a clipped draw
                // cannot admit a body the full painter would have skipped.
                let mut world = Rect::new(
                    (area.left as f32 - 2.) / factor - vp.tx,
                    (area.top as f32 - 2.) / factor - vp.ty,
                    (area.right as f32 + 2.) / factor - vp.tx,
                    (area.bottom as f32 + 2.) / factor - vp.ty,
                );
                world.intersect(Rect::from_xywh(
                    -vp.tx,
                    -vp.ty,
                    vp.surface_w / factor,
                    vp.surface_h / factor,
                ));
                Some(world)
            };
            paint(canvas, world);
            canvas.restore();
        }
        self.previous = Some(pose);
        surface.draw(target, (0., 0.), SamplingOptions::default(), None);
        true
    }
}

// Empty ink is valid and entirely offscreen. Unrepresentable geometry
// rejects the partial raster rather than guessing at a scissor.
fn device_ink(vp: &Viewport, eff: EffectiveLocal) -> Option<IRect> {
    let size = IRect::from_wh(vp.surface_w as i32, vp.surface_h as i32);
    let factor = vp.factor();
    let view =
        Matrix::translate((vp.tx * factor, vp.ty * factor)) * Matrix::scale((factor, factor));
    let mapped = (view * local_matrix(&eff))
        .map_rect(Rect::from_wh(eff.w, eff.h))
        .0;
    // Check the pan separately: a large pan can cancel the world position,
    // leaving a small mapped value whose inverse no longer resolves a pixel.
    if !factor.is_finite()
        || factor <= 0.
        || [vp.tx * factor, vp.ty * factor]
            .into_iter()
            .any(|v| !v.is_finite() || v.abs() >= 8_388_608.)
    {
        return None;
    }
    // Beyond this range a float loses the device-pixel guard.
    if !mapped.is_finite()
        || [mapped.left, mapped.top, mapped.right, mapped.bottom]
            .iter()
            .any(|v| v.abs() >= 8_388_608.)
    {
        return None;
    }
    Some(IRect::intersect(&size, &mapped.with_outset((2., 2.)).round_out()).unwrap_or_default())
}

fn local_rect(shape: &Shape) -> bool {
    shape.kind == Kind::Rect
        && shape.parent == ROOT_PARENT
        && shape.rotation == 0.
        && shape.skew == 0.
        && !shape.flip_horizontal
        && shape.corner_radius == [0.; 4]
        && matches!(shape.blend_mode, BlendMode::Normal | BlendMode::PassThrough)
        && shape.strokes.is_empty()
        && shape.effects.is_empty()
        && shape
            .fills
            .iter()
            .all(|f| matches!(f.paint, Paint::Solid { .. }) && f.blend_mode == BlendMode::Normal)
}

fn large(area: IRect, screen: IRect) -> bool {
    let pixels = |r: IRect| i64::from(r.width()) * i64::from(r.height());
    pixels(area) > pixels(screen) / 2
}

#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod tests;
