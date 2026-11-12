//! Program effects in the paint walk: a node whose effects include a program
//! is drawn FROM an image of its own subtree rather than painted directly.
//!
//! A program effect samples its node's rendered subtree as the child `content`,
//! in node-local units, transparent (decal) outside the box. A layer filter
//! opened per tile cannot give it that: inside a tile it sees the tile's pixels
//! in the tile's coordinates, so `p` is wrong, two tiles resolve a sample across
//! their edge differently (a seam) and the output escapes the node. Instead the
//! subtree is baked ONCE into a node-local image covering the box — by the
//! frame's pre-pass for the canvas occurrence, or here, on demand, for an
//! occurrence the pre-pass does not know (a component instance, an export) —
//! and every tile draws the program over the box grown by its declared bleed,
//! sampling that one image. Nothing else of the subtree is painted.
//!
//! The image carries the subtree without the node's own opacity, blend and
//! program effects: those apply to the OUTPUT (CSS order — the filter, then
//! the group's opacity and blend).

use skia_safe::{
    Canvas, Color, FilterMode, ImageInfo, Matrix, MipmapMode, Paint, Rect, SamplingOptions,
    TileMode,
};

use crate::render::effects::reads_node_image;
use crate::render::programs::{EffectBakeKey, EffectContent, ProgramEffectUse, MAX_STATE_SIDE};
use crate::render::transform::local_matrix;
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::{BlendMode, ProgramUse};
use crate::scene::shape::Shape;

use super::cull::rects_touch;
use super::walk::{paint_subtree, ActivePath, NodeScope, PaintWalkError};
use super::PaintPass;

/// The visible program effects of `shape`, in stack order.
pub(crate) fn program_effects(shape: &Shape) -> Vec<&ProgramUse> {
    shape
        .effects
        .iter()
        .filter(|effect| effect.visible && reads_node_image(effect))
        .filter_map(|effect| effect.program.as_ref())
        .collect()
}

/// `shape` as the input of its own program effects: no opacity, no blend, and
/// none of the effects that read this very image.
pub(super) fn content_root_body(shape: &Shape) -> Shape {
    let mut body = shape.clone();
    body.opacity = 1.0;
    if !matches!(body.blend_mode, BlendMode::PassThrough) {
        body.blend_mode = BlendMode::Normal;
    }
    body.effects
        .retain(|effect| !(effect.visible && reads_node_image(effect)));
    body
}

/// Device pixels per local unit `m` maps to — the area scale as a length.
pub(super) fn linear_scale(m: &Matrix) -> f32 {
    let det = m.scale_x() * m.scale_y() - m.skew_x() * m.skew_y();
    let s = det.abs().sqrt();
    if s.is_finite() {
        s
    } else {
        0.0
    }
}

/// The density a bake of a `w × h` box takes when it wants `wanted` image
/// pixels per local unit: that, lowered so no side exceeds the state side
/// limit. `None` for a box or density nothing can be baked at.
pub(crate) fn bake_density(w: f32, h: f32, wanted: f32) -> Option<(f32, i32, i32)> {
    if !(w > 0.0 && h > 0.0 && wanted > 0.0 && wanted.is_finite() && w.is_finite() && h.is_finite())
    {
        return None;
    }
    let cap = MAX_STATE_SIDE as f32;
    let density = wanted.min(cap / w).min(cap / h);
    let iw = ((w * density).ceil() as i32).clamp(1, MAX_STATE_SIDE);
    let ih = ((h * density).ceil() as i32).clamp(1, MAX_STATE_SIDE);
    Some((density, iw, ih))
}

/// Paint node `id`'s subtree into `canvas` (sized for the node's box at
/// `density`) as its program effects' input: node-local, clipped to the box,
/// the node's own opacity / blend / program effects left out. `pass` supplies
/// the providers and the occurrence's override lens; culling and tile pruning
/// are replaced by the whole subtree.
#[allow(clippy::too_many_arguments)]
pub(super) fn paint_effect_content(
    canvas: &Canvas,
    pass: &PaintPass,
    id: u32,
    eff: &EffectiveLocal,
    density: f32,
    depth: usize,
    active: &mut ActivePath,
) -> Result<(), PaintWalkError> {
    canvas.clear(Color::TRANSPARENT);
    let Some(to_local) = local_matrix(eff).invert() else {
        return Ok(());
    };
    let content_pass = PaintPass {
        scene_reveals: &[],
        tile_world: Rect::new(f32::MIN, f32::MIN, f32::MAX, f32::MAX),
        factor: density,
        blur_sigma_cap: f32::INFINITY,
        relevant: None,
        path_simplify_area: 0.0,
        program_content_root: Some(id),
        ..*pass
    };
    canvas.save();
    canvas.scale((density, density));
    canvas.clip_rect(Rect::from_wh(eff.w, eff.h), None, true);
    canvas.concat(&to_local);
    let result = paint_subtree(canvas, &content_pass, id, &to_local, 1.0, depth, active);
    canvas.restore();
    result
}

/// Draw node `id` (`shape`) through its program effects, if it has any that can
/// draw. `None` when it has none — the caller paints the node as usual (an
/// unusable program is diagnosed and leaves the subtree drawn without it).
#[allow(clippy::too_many_arguments)]
pub(super) fn paint_through_program_effects(
    canvas: &Canvas,
    pass: &PaintPass,
    shape: &Shape,
    eff: &EffectiveLocal,
    world: &Matrix,
    scope: &NodeScope,
    depth: usize,
    active: &mut ActivePath,
) -> Option<Result<(), PaintWalkError>> {
    if pass.program_content_root == Some(shape.id) {
        return None;
    }
    let uses = program_effects(shape);
    if uses.is_empty() {
        return None;
    }
    let bleed = pass.programs.effect_bleed(&uses)?;
    let output = Rect::new(-bleed, -bleed, eff.w + bleed, eff.h + bleed);
    if !rects_touch(world.map_rect(output).0, pass.tile_world) {
        return Some(Ok(()));
    }

    let local = local_matrix(eff);
    canvas.save();
    canvas.concat(&local);
    // The output's raster density: what `pixelScale` reports and what an
    // on-demand bake aims for, so its image is as sharp as the pixels it feeds.
    let pixel_scale = linear_scale(&canvas.local_to_device_as_3x3());
    let content = match effect_content(
        canvas,
        pass,
        shape.id,
        eff,
        world,
        pixel_scale,
        depth,
        active,
    ) {
        Ok(Some(content)) => content,
        Ok(None) => {
            canvas.restore();
            if let Some(first) = uses.first() {
                pass.programs.refuse(
                    first.wire_id,
                    &format!(
                        "node {}: its {}x{} content could not be baked; drawn without the effect",
                        shape.id, eff.w, eff.h
                    ),
                );
            }
            return None;
        }
        Err(error) => {
            canvas.restore();
            return Some(Err(error));
        }
    };
    let sampling = SamplingOptions::new(FilterMode::Linear, MipmapMode::None);
    let to_image = Matrix::scale((1.0 / content.density, 1.0 / content.density));
    let shader = content
        .image
        .to_shader((TileMode::Decal, TileMode::Decal), sampling, &to_image)
        .and_then(|content_shader| {
            pass.programs.effect_shader(
                &ProgramEffectUse {
                    node_id: shape.id,
                    uses: &uses,
                    size: [eff.w, eff.h],
                    world,
                    pixel_scale,
                },
                content_shader,
            )
        });
    if let Some(shader) = shader {
        let grouped = scope.begin_group(canvas);
        let mut paint = Paint::default();
        paint.set_shader(shader);
        paint.set_alpha_f(scope.body_opacity.clamp(0.0, 1.0));
        paint.set_anti_alias(!pass.fast_mode);
        canvas.draw_rect(output, &paint);
        if grouped {
            canvas.restore();
        }
    }
    canvas.restore();
    Some(Ok(()))
}

/// The node's baked subtree: the frame's pre-pass bake for the canvas
/// occurrence, else one made now (kept for the rest of this paint).
#[allow(clippy::too_many_arguments)]
fn effect_content(
    canvas: &Canvas,
    pass: &PaintPass,
    id: u32,
    eff: &EffectiveLocal,
    world: &Matrix,
    pixel_scale: f32,
    depth: usize,
    active: &mut ActivePath,
) -> Result<Option<EffectContent>, PaintWalkError> {
    if pass.overrides.is_none() {
        if let Some(content) = pass.programs.baked_effect_content(id) {
            return Ok(Some(content));
        }
    }
    let Some((density, iw, ih)) = bake_density(eff.w, eff.h, pixel_scale) else {
        return Ok(None);
    };
    let occurrence = pass.overrides.map_or(0, |o| o.occurrence_key());
    let key = EffectBakeKey::new(id, occurrence, world, density);
    if let Some(content) = pass.programs.cached_effect_content(&key) {
        return Ok(Some(content));
    }
    let Some(mut surface) = canvas.new_surface(&ImageInfo::new_n32_premul((iw, ih), None), None)
    else {
        return Ok(None);
    };
    paint_effect_content(surface.canvas(), pass, id, eff, density, depth, active)?;
    crate::metrics::bump_program_effect_bakes();
    let content = EffectContent {
        image: surface.image_snapshot(),
        density,
    };
    pass.programs.remember_effect_content(key, content.clone());
    Ok(Some(content))
}
