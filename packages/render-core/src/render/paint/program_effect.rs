//! Program effects in the paint walk: a node whose effects include a program
//! is drawn FROM an image of its own subtree rather than painted directly.
//!
//! A program effect samples its node's rendered subtree as the child `content`,
//! in node-local units, covering what the node PAINTS (its box, its own
//! strokes and canvas effects (a shadow), and children overflowing it) and
//! transparent outside that. A layer filter opened per tile cannot give it
//! that: inside a tile it sees the tile's pixels in the tile's coordinates, so
//! `p` is wrong, two tiles resolve a sample across their edge differently (a
//! seam) and the output escapes the node. Instead the subtree is baked ONCE
//! into a node-local image over its painted extent (by the frame's pre-pass
//! for the canvas occurrence, or here, on demand and within a per-paint budget,
//! for an occurrence the pre-pass does not know (a component instance, an
//! export)) and every tile draws the program over that extent grown by its
//! declared bleed, sampling that one image. Nothing else of the subtree is
//! painted.
//!
//! The image carries the subtree without the node's own opacity, blend and
//! program effects: those apply to the OUTPUT (CSS order: the filter, then
//! the group's opacity and blend).

use skia_safe::{
    Canvas, Color, FilterMode, ImageInfo, Matrix, MipmapMode, Paint, Rect, SamplingOptions, Shader,
    TileMode,
};

use crate::render::effects::{content_outset_per_side, reads_node_image};
use std::cell::Cell;

use crate::render::instances::subtree_painted_outset_per_side;
use crate::render::programs::{
    EffectBakeKey, EffectContent, EffectOccurrence, ProgramEffectUse, FALLBACK_MAX_TEXTURE_SIDE,
    MAX_EFFECT_BAKE_PIXELS,
};
use crate::render::text::TextLayoutProvider;
use crate::render::transform::local_matrix;
use crate::scene::modifiers::{EffectiveLocal, Modifiers};
use crate::scene::paint_data::{BlendMode, ProgramUse};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ShapeSource;

use super::cull::rects_touch;
use super::walk::{paint_subtree, ActivePath, NodeScope, PaintWalkError};
use super::{OverrideContext, PaintPass};

/// Most descendants the painted-extent walk visits; past it the extent is
/// what was found so far (content beyond it is cut off), never unbounded work.
const MAX_EXTENT_NODES: usize = 50_000;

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

/// Device pixels per local unit `m` maps to: the area scale as a length.
pub(crate) fn linear_scale(m: &Matrix) -> f32 {
    let det = m.scale_x() * m.scale_y() - m.skew_x() * m.skew_y();
    let s = det.abs().sqrt();
    if s.is_finite() {
        s
    } else {
        0.0
    }
}

/// The local rect a node draws its body in: its box, united with text ink or
/// an authored contour that leaves it (`body_paint_extent`).
fn body_rect(
    pool: &dyn ShapeSource,
    text: &dyn TextLayoutProvider,
    overrides: Option<&OverrideContext>,
    shape: &Shape,
    w: f32,
    h: f32,
) -> Rect {
    let [l, t, r, b] = crate::render::paint_extent::body_paint_extent(shape, w, h, || {
        super::occurrence_paragraph(pool, text, overrides, shape, (w, h))
    });
    Rect::new(l, t, r, b)
}

/// What node `shape` (drawn at `eff`) PAINTS before its program effects, in
/// its own local units: its body grown by its own strokes and canvas effects,
/// united with every visible descendant's painted bounds unless the node clips
/// its children. Inside a component instance, `overrides` is the occurrence's
/// lens: a descendant is measured as that occurrence draws it (an override
/// that moves, grows, unhides it or gives it a shadow counts). The second
/// value is whether the walk stopped at [`MAX_EXTENT_NODES`].
pub(crate) fn effect_content_extent(
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    text: &dyn TextLayoutProvider,
    overrides: Option<&OverrideContext>,
    shape: &Shape,
    eff: &EffectiveLocal,
) -> (Rect, bool) {
    let [l, t, r, b] = content_outset_per_side(shape);
    let body = body_rect(pool, text, overrides, shape, eff.w, eff.h);
    let mut extent = Rect::new(body.left - l, body.top - t, body.right + r, body.bottom + b);
    if matches!(shape.kind, Kind::Frame) && shape.clip_content {
        // An animated background can be shorter than the clip its children
        // still paint through. Include that canonical clip in the shader input.
        if !pool.children_of(shape.id).is_empty() {
            let clip = modifiers.effective_local(shape);
            extent.join(Rect::from_wh(clip.w, clip.h));
        }
        return (extent, false);
    }
    let mut stack: Vec<(u32, Matrix)> = pool
        .children_of(shape.id)
        .iter()
        .map(|&child| (child, Matrix::new_identity()))
        .collect();
    let mut visited = 0usize;
    while let Some((id, parent)) = stack.pop() {
        visited += 1;
        if visited > MAX_EXTENT_NODES {
            return (extent, true);
        }
        let Some(source) = pool.get(id) else {
            continue;
        };
        let overridden = overrides.and_then(|o| o.apply_shape(id, source));
        let child = overridden.as_ref().unwrap_or(source);
        let visible = overrides.map_or(child.visible, |o| o.resolve_shape_visible(child));
        if !visible {
            continue;
        }
        let local = modifiers.effective_local(child);
        let m = parent * local_matrix(&local);
        let [l, t, r, b] = subtree_painted_outset_per_side(pool, child, modifiers, text);
        let body = body_rect(pool, text, overrides, child, local.w, local.h);
        let bounds = Rect::new(body.left - l, body.top - t, body.right + r, body.bottom + b);
        extent.join(m.map_rect(bounds).0);
        if !(matches!(child.kind, Kind::Frame) && child.clip_content) {
            stack.extend(pool.children_of(id).iter().map(|&c| (c, m)));
        }
    }
    (extent, false)
}

/// How a node's content is baked: `density` image pixels per local unit over
/// an `iw × ih` image.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct BakeSize {
    pub density: f32,
    pub iw: i32,
    pub ih: i32,
    /// Whether `density` is below the one asked for (a limit was hit).
    pub reduced: bool,
}

/// The bake of a `w × h` extent that wants `wanted` image pixels per local
/// unit: that density, unless a side would pass `max_side` or the image would
/// pass [`MAX_EFFECT_BAKE_PIXELS`], then the highest density that fits.
/// `None` for an extent or density nothing can be baked at.
pub(crate) fn bake_density(w: f32, h: f32, wanted: f32, max_side: i32) -> Option<BakeSize> {
    if !(w > 0.0 && h > 0.0 && wanted > 0.0 && wanted.is_finite() && w.is_finite() && h.is_finite())
    {
        return None;
    }
    let side = max_side.max(1) as f32;
    let budget = MAX_EFFECT_BAKE_PIXELS as f32;
    let fit = (side / w).min(side / h).min((budget / (w * h)).sqrt());
    let mut density = wanted.min(fit);
    let size = |d: f32| ((w * d).ceil().max(1.0), (h * d).ceil().max(1.0));
    let (mut iw, mut ih) = size(density);
    // Rounding up can push a fitted image one pixel over; step down until not.
    for _ in 0..8 {
        if iw <= side && ih <= side && iw * ih <= budget {
            break;
        }
        density *= 0.999;
        (iw, ih) = size(density);
    }
    if !(density > 0.0 && density.is_finite()) {
        return None;
    }
    Some(BakeSize {
        density,
        iw: iw as i32,
        ih: ih as i32,
        reduced: density < wanted,
    })
}

/// The diagnostic a node gets (once) when its content is baked below the
/// density of the pixels it feeds.
pub(crate) fn density_reduction_message(node_id: u32) -> String {
    format!(
        "node {node_id}: effect content baked below its pixel density (texture limits); \
         the effect is softer there"
    )
}

/// Paint node `id`'s subtree into `canvas` as its program effects' input: the
/// canvas covers `extent` (node-local) at `density` pixels per local unit;
/// the node's own opacity / blend / program effects are left out. `world` is
/// the node's real local → world matrix, so the content's built-ins (the
/// pointer) map exactly as they do outside an effect. `pass` supplies the
/// providers and the occurrence's override lens; culling and tile pruning are
/// replaced by the whole subtree.
#[allow(clippy::too_many_arguments)]
pub(super) fn paint_effect_content(
    canvas: &Canvas,
    pass: &PaintPass,
    id: u32,
    local: &Matrix,
    world: &Matrix,
    extent: Rect,
    density: f32,
    depth: usize,
    active: &mut ActivePath,
) -> Result<bool, PaintWalkError> {
    canvas.clear(Color::TRANSPARENT);
    let Some(to_local) = local.invert() else {
        return Ok(false);
    };
    // The walk reads `factor × world scale` as a node's raster density; the
    // content's real density is `density × scale relative to this node`.
    let world_scale = linear_scale(world);
    let factor = if world_scale > 0.0 {
        density / world_scale
    } else {
        density
    };
    let outline_trace = Cell::new(false);
    let content_pass = PaintPass {
        tile_world: Rect::new(f32::MIN, f32::MIN, f32::MAX, f32::MAX),
        factor,
        isolate_wide_blurs: false,
        blur_sigma_cap: f32::INFINITY,
        relevant: None,
        path_simplify_area: 0.0,
        program_content_root: Some(id),
        component_set_outline_trace: Some(&outline_trace),
        guide_backdrop: None,
        backdrop_capture: None,
        ..*pass
    };
    canvas.save();
    canvas.scale((density, density));
    canvas.translate((-extent.left, -extent.top));
    canvas.concat(&to_local);
    let parent_world = *world * to_local;
    let result = paint_subtree(canvas, &content_pass, id, &parent_world, 1.0, depth, active);
    canvas.restore();
    result.map(|()| outline_trace.get())
}

/// Draw node `id` (`shape`) through its program effects, if it has any that can
/// draw. `None` when it has none: the caller paints the node as usual (an
/// unusable program is diagnosed and leaves the subtree drawn without it).
#[allow(clippy::too_many_arguments)]
pub(super) fn paint_through_program_effects(
    canvas: &Canvas,
    pass: &PaintPass,
    shape: &Shape,
    eff: &EffectiveLocal,
    local: &Matrix,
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
    let Some(bleed) = pass.programs.effect_bleed(&uses) else {
        // No effect of the stack can draw (unregistered, refused, wrong knob
        // count): the node is painted as if it carried none, and an export
        // says so.
        pass.programs.effect_omitted(shape.id);
        return None;
    };
    if !pass.programs.all_effects_usable(&uses) {
        // Some of the stack draws; the rest is left out.
        pass.programs.effect_omitted(shape.id);
    }
    let replacement = EffectReplacement {
        canvas,
        pass,
        shape,
        eff,
        local,
        world,
        scope,
        uses: &uses,
        bleed,
        depth,
        first_wire: uses.first().map_or(0, |program| program.wire_id),
    };
    #[cfg(not(feature = "blood"))]
    {
        replacement.draw_reference(active)
    }
    #[cfg(feature = "blood")]
    {
        replacement.draw_blood(active)
    }
}

struct EffectReplacement<'call, 'scene> {
    canvas: &'call Canvas,
    pass: &'call PaintPass<'scene>,
    shape: &'call Shape,
    eff: &'call EffectiveLocal,
    local: &'call Matrix,
    world: &'call Matrix,
    scope: &'call NodeScope,
    uses: &'call [&'call ProgramUse],
    bleed: f32,
    depth: usize,
    first_wire: u32,
}

impl EffectReplacement<'_, '_> {
    fn save(&self) -> f32 {
        self.canvas.save();
        self.canvas.concat(self.local);
        // Match the source bake density to the device transform of its output.
        linear_scale(&self.canvas.local_to_device_as_3x3())
    }

    fn content(
        &self,
        pixel_scale: f32,
        active: &mut ActivePath,
    ) -> Result<Content, PaintWalkError> {
        let request = ContentRequest {
            id: self.shape.id,
            shape: self.shape,
            eff: self.eff,
            local: self.local,
            world: self.world,
            pixel_scale,
            first_wire: self.first_wire,
        };
        effect_content(
            self.canvas,
            self.pass,
            &request,
            self.bleed,
            self.depth,
            active,
        )
    }

    fn output(&self, content: &EffectContent, pixel_scale: f32) -> Option<(Rect, Shader)> {
        let output = content_extent(content).with_outset((self.bleed, self.bleed));
        let sampling = SamplingOptions::new(FilterMode::Linear, MipmapMode::None);
        // Image pixels → node-local units.
        let to_local = Matrix::translate((content.origin[0], content.origin[1]))
            * Matrix::scale((1.0 / content.density, 1.0 / content.density));
        let content_shader =
            content
                .image
                .to_shader((TileMode::Decal, TileMode::Decal), sampling, &to_local)?;
        let shader = self.pass.programs.effect_shader(
            &ProgramEffectUse {
                node_id: self.shape.id,
                uses: self.uses,
                size: [self.eff.w, self.eff.h],
                world: self.world,
                pixel_scale,
            },
            content_shader,
        )?;
        Some((output, shader))
    }

    fn mark_outline(&self, content: &EffectContent) {
        if content.contains_component_set_outline {
            if let Some(trace) = self.pass.component_set_outline_trace {
                trace.set(true);
            }
        }
    }

    fn draw(&self, output: Rect, shader: Shader) {
        let mut paint = Paint::default();
        paint.set_shader(shader);
        paint.set_alpha_f(self.scope.body_opacity.clamp(0.0, 1.0));
        paint.set_anti_alias(!self.pass.fast_mode);
        self.canvas.draw_rect(output, &paint);
    }

    fn note_failed_bake(&self) {
        self.pass.programs.refuse(
            self.first_wire,
            &format!(
                "node {}: its content could not be baked; drawn without the effect",
                self.shape.id
            ),
        );
        self.pass.programs.effect_omitted(self.shape.id);
    }

    #[cfg(not(feature = "blood"))]
    fn draw_reference(&self, active: &mut ActivePath) -> Option<Result<(), PaintWalkError>> {
        let pixel_scale = self.save();
        let content = match self.content(pixel_scale, active) {
            Ok(Content::Ready(content)) => content,
            Ok(Content::Culled | Content::Deferred) => {
                self.canvas.restore();
                return Some(Ok(()));
            }
            Ok(Content::Failed) => {
                self.canvas.restore();
                self.note_failed_bake();
                return None;
            }
            Err(error) => {
                self.canvas.restore();
                return Some(Err(error));
            }
        };
        if let Some((output, shader)) = self.output(&content, pixel_scale) {
            self.mark_outline(&content);
            let grouped = self.scope.begin_group(self.canvas);
            self.draw(output, shader);
            if grouped {
                self.canvas.restore();
            }
        }
        self.canvas.restore();
        Some(Ok(()))
    }

    #[cfg(feature = "blood")]
    fn draw_blood(&self, active: &mut ActivePath) -> Option<Result<(), PaintWalkError>> {
        use super::walk::blood::{program_sequence, DrawCommand, ProgramDraw};

        let mut content = None;
        let mut pixel_scale = None;
        let mut output = None;
        let mut error = None;
        let result = program_sequence(|command| {
            match command {
                DrawCommand::SaveProgram => pixel_scale = Some(self.save()),
                DrawCommand::ProgramContent => {
                    return match self
                        .content(pixel_scale.expect("program coordinate space"), active)
                    {
                        Err(cause) => {
                            error = Some(cause);
                            0
                        }
                        Ok(Content::Culled | Content::Deferred) => 1,
                        Ok(Content::Failed) => 2,
                        Ok(Content::Ready(bake)) => {
                            content = Some(bake);
                            3
                        }
                    };
                }
                DrawCommand::ProgramShader => {
                    output = self.output(
                        content.as_ref().expect("program effect bake"),
                        pixel_scale.expect("program coordinate space"),
                    );
                    return u64::from(output.is_some());
                }
                DrawCommand::MarkProgramOutline => {
                    self.mark_outline(content.as_ref().expect("program effect bake"))
                }
                DrawCommand::SaveProgramGroup => {
                    return u64::from(self.scope.begin_group(self.canvas))
                }
                DrawCommand::DrawProgramOutput => {
                    let (extent, shader) = output.take().expect("prepared program output");
                    self.draw(extent, shader);
                }
                DrawCommand::Restore => {
                    self.canvas.restore();
                }
                DrawCommand::ReportMissingProgramContent => self.note_failed_bake(),
                _ => unreachable!("unexpected program paint command"),
            }
            0
        });
        match result {
            ProgramDraw::Fallback => None,
            ProgramDraw::Handled => Some(Ok(())),
            ProgramDraw::Error => Some(Err(error.expect("program paint error"))),
        }
    }
}

struct ContentRequest<'a> {
    id: u32,
    shape: &'a Shape,
    eff: &'a EffectiveLocal,
    local: &'a Matrix,
    world: &'a Matrix,
    pixel_scale: f32,
    first_wire: u32,
}

enum Content {
    Ready(EffectContent),
    /// Its output does not reach this tile.
    Culled,
    /// No bake exists and the paint's on-demand budget is spent: drawn later.
    Deferred,
    /// Nothing can be baked (a degenerate extent, an allocation failure).
    Failed,
}

/// The node-local extent a bake covers.
fn content_extent(content: &EffectContent) -> Rect {
    let d = content.density;
    Rect::from_xywh(
        content.origin[0],
        content.origin[1],
        content.image.width() as f32 / d,
        content.image.height() as f32 / d,
    )
}

fn culled(pass: &PaintPass, world: &Matrix, extent: Rect, bleed: f32) -> bool {
    !rects_touch(
        world.map_rect(extent.with_outset((bleed, bleed))).0,
        pass.tile_world,
    )
}

/// The occurrence's content: the frame pre-pass bake for the canvas
/// occurrence; else a bake keyed by the occurrence's content (made in an
/// earlier render or tile, or now within the paint's budget); else, past the
/// budget, the occurrence's newest earlier bake as a stand-in.
fn effect_content(
    canvas: &Canvas,
    pass: &PaintPass,
    request: &ContentRequest,
    bleed: f32,
    depth: usize,
    active: &mut ActivePath,
) -> Result<Content, PaintWalkError> {
    let transient = pass
        .scene_reveals
        .is_some_and(|plan| plan.changed_inputs.contains(&request.id));
    let authored_bake = || {
        pass.programs
            .baked_effect_content(request.id)
            .filter(|content| {
                pass.paint_component_set_outlines || !content.contains_component_set_outline
            })
    };
    if !transient && pass.overrides.is_none() {
        if let Some(content) = authored_bake() {
            return Ok(
                if culled(pass, request.world, content_extent(&content), bleed) {
                    Content::Culled
                } else {
                    Content::Ready(content)
                },
            );
        }
    }
    let mut occurrence = EffectOccurrence::new(
        request.id,
        pass.overrides.map_or(0, |o| o.occurrence_key()),
        request.world,
    );
    occurrence.revealed = transient;
    occurrence.paint_component_set_outlines = pass.paint_component_set_outlines;
    let override_wires = pass
        .overrides
        .map(|o| o.program_wire_ids())
        .unwrap_or_default();
    let key = EffectBakeKey {
        occurrence,
        pixel_scale: request.pixel_scale.to_bits(),
        epoch: pass.programs.effect_epoch(),
        frame: pass
            .programs
            .effect_content_frame(request.id, &override_wires),
    };
    if let Some(content) = pass.programs.cached_effect_content(&key) {
        return Ok(
            if culled(pass, request.world, content_extent(&content), bleed) {
                Content::Culled
            } else {
                Content::Ready(content)
            },
        );
    }
    // Measured only for a bake about to be made.
    let (extent, truncated) = effect_content_extent(
        pass.pool,
        pass.modifiers,
        pass.text_layout,
        pass.overrides,
        request.shape,
        request.eff,
    );
    if truncated {
        pass.programs.refuse(
            request.first_wire,
            &format!(
                "node {}: its painted extent was measured over the first {MAX_EXTENT_NODES} \
                 descendants only",
                request.id
            ),
        );
    }
    let world_output = request.world.map_rect(extent.with_outset((bleed, bleed))).0;
    if !rects_touch(world_output, pass.tile_world) {
        return Ok(Content::Culled);
    }
    let max_side = canvas
        .recording_context()
        .map_or(FALLBACK_MAX_TEXTURE_SIDE, |c| c.max_texture_size());
    let Some(size) = bake_density(
        extent.width(),
        extent.height(),
        request.pixel_scale,
        max_side,
    ) else {
        return Ok(Content::Failed);
    };
    let bytes = (size.iw as usize) * (size.ih as usize) * 4;
    if !pass.programs.admit_on_demand_bake(bytes) {
        // Past the budget: repaint this region later, and meanwhile draw the
        // occurrence's newest earlier bake if it has one (its content may be
        // a frame old), never the occurrence without its effect.
        pass.programs.defer_effect(world_output);
        pass.programs.refuse(
            request.first_wire,
            "on-demand effect bake budget of one render exhausted; \
             the rest bake on later renders",
        );
        let stand_in = pass
            .programs
            .latest_effect_content(&occurrence)
            .or_else(|| {
                if !transient {
                    return None;
                }
                if pass.overrides.is_none() {
                    if let Some(content) = authored_bake() {
                        return Some(content);
                    }
                }
                pass.programs.latest_effect_content(&EffectOccurrence {
                    revealed: false,
                    ..occurrence
                })
            });
        return Ok(match stand_in {
            Some(content) => Content::Ready(content),
            None => Content::Deferred,
        });
    }
    let Some(mut surface) =
        canvas.new_surface(&ImageInfo::new_n32_premul((size.iw, size.ih), None), None)
    else {
        return Ok(Content::Failed);
    };
    let contains_component_set_outline = paint_effect_content(
        surface.canvas(),
        pass,
        request.id,
        request.local,
        request.world,
        extent,
        size.density,
        depth,
        active,
    )?;
    crate::metrics::bump_program_effect_bakes();
    if size.reduced {
        crate::metrics::bump_program_effect_density_reductions();
        pass.programs
            .refuse(request.first_wire, &density_reduction_message(request.id));
    }
    let content = EffectContent {
        image: surface.image_snapshot(),
        density: size.density,
        origin: [extent.left, extent.top],
        contains_component_set_outline,
    };
    pass.programs.remember_effect_content(key, content.clone());
    Ok(Content::Ready(content))
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use skia_safe::{surfaces, Canvas, Color, Matrix, Shader};

    use super::*;
    use crate::render::images::EmptyImageProvider;
    use crate::render::instances::EmptyInstanceProvider;
    use crate::render::programs::{ProgramFillUse, ProgramProvider};
    use crate::render::text::EmptyTextLayoutProvider;
    use crate::scene::paint_data::{Effect, EffectKind, Fill, Paint as FillPaint};
    use crate::scene::shapes_pool::ShapesPool;

    /// Records the world matrix every program fill is drawn through; every
    /// effect is usable and passes its content through.
    #[derive(Default)]
    struct Recording {
        fills: RefCell<Vec<(u32, Matrix)>>,
        prebaked: Option<EffectContent>,
    }

    impl ProgramProvider for Recording {
        fn fill_shader(&self, fill: &ProgramFillUse, _: &Canvas) -> Option<Shader> {
            self.fills.borrow_mut().push((fill.node_id, *fill.world));
            None
        }
        fn refuse(&self, _: u32, _: &str) {}
        fn effect_bleed(&self, _: &[&ProgramUse]) -> Option<f32> {
            Some(0.0)
        }
        fn effect_shader(&self, _: &ProgramEffectUse, content: Shader) -> Option<Shader> {
            Some(content)
        }
        fn baked_effect_content(&self, node: u32) -> Option<EffectContent> {
            (node == 1).then(|| self.prebaked.clone()).flatten()
        }
    }

    fn scene(with_effect: bool) -> ShapesPool {
        let mut pool = ShapesPool::new();
        let mut card = Shape {
            id: 1,
            kind: Kind::Frame,
            x: 240.0,
            y: 130.0,
            w: 100.0,
            h: 80.0,
            visible: true,
            opacity: 1.0,
            ..Shape::default()
        };
        if with_effect {
            card.effects = vec![Effect {
                kind: EffectKind::Program,
                visible: true,
                blend_mode: BlendMode::Normal,
                rgba: 0,
                offset: (0.0, 0.0),
                radius: 0.0,
                spread: 0.0,
                program: Some(ProgramUse {
                    wire_id: 1,
                    knobs: Box::new([]),
                    bleed: 0.0,
                }),
            }];
        }
        pool.upsert(card);
        pool.upsert(Shape {
            id: 2,
            parent: 1,
            kind: Kind::Rect,
            x: 10.0,
            y: 20.0,
            w: 30.0,
            h: 30.0,
            visible: true,
            opacity: 1.0,
            fills: vec![Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: FillPaint::Program {
                    wire_id: 2,
                    knobs: vec![],
                },
            }],
            ..Shape::default()
        });
        pool
    }

    fn fill_world(with_effect: bool) -> Matrix {
        let pool = scene(with_effect);
        let programs = Recording::default();
        let mut surface = surfaces::raster_n32_premul((400, 300)).expect("surface");
        crate::render::paint::paint_export_subtree(
            surface.canvas(),
            &pool,
            &Modifiers::new(),
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &EmptyTextLayoutProvider,
            &programs,
            1,
            &Matrix::new_identity(),
            1.0,
            Color::TRANSPARENT,
        );
        let fills = programs.fills.borrow();
        let (_, world) = fills
            .iter()
            .find(|(id, _)| *id == 2)
            .expect("the child's program fill is drawn");
        *world
    }

    #[test]
    fn a_fill_inside_effect_content_sees_its_real_world_placement() {
        let plain = fill_world(false);
        let in_effect = fill_world(true);
        for i in 0..9 {
            assert!(
                (plain[i] - in_effect[i]).abs() < 1e-4,
                "world differs at {i}: {plain:?} vs {in_effect:?}"
            );
        }
        // A pointer at a world point maps to the same local point either way.
        let p = (265.0, 165.0);
        let a = plain.invert().unwrap().map_point(p);
        let b = in_effect.invert().unwrap().map_point(p);
        assert!((a.x - b.x).abs() < 1e-3 && (a.y - b.y).abs() < 1e-3);
    }

    #[test]
    fn inline_instance_does_not_reuse_an_effect_bake_with_a_component_set_outline() {
        let mut pool = scene(true);
        pool.upsert(Shape {
            id: 3,
            parent: 1,
            kind: Kind::Frame,
            w: 80.0,
            h: 60.0,
            component_set: true,
            ..Shape::default()
        });
        for (id, x) in [(4, 10.0), (5, 40.0)] {
            pool.upsert(Shape {
                id,
                parent: 3,
                kind: Kind::Frame,
                x,
                y: 10.0,
                w: 20.0,
                h: 20.0,
                component_variant: true,
                fills: vec![Fill {
                    visible: true,
                    blend_mode: BlendMode::Normal,
                    opacity: 1.0,
                    paint: FillPaint::Solid { rgba: 0x00FF00FF },
                }],
                ..Shape::default()
            });
        }
        pool.upsert(Shape {
            id: 6,
            kind: Kind::Instance,
            x: 12.0,
            y: 12.0,
            w: 100.0,
            h: 80.0,
            instance_variant: Some(1),
            ..Shape::default()
        });
        let mut programs = Recording::default();
        let modifiers = Modifiers::new();
        let mut input = surfaces::raster_n32_premul((100, 80)).expect("effect input");
        let contains_component_set_outline = crate::render::paint::bake_program_effect_content(
            input.canvas(),
            &pool,
            &modifiers,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &EmptyTextLayoutProvider,
            &programs,
            1,
            &Matrix::translate((240.0, 130.0)),
            Rect::from_wh(100.0, 80.0),
            1.0,
        );
        assert!(contains_component_set_outline);
        programs.prebaked = Some(EffectContent {
            image: input.image_snapshot(),
            density: 1.0,
            origin: [0.0, 0.0],
            contains_component_set_outline,
        });

        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("tile");
        crate::render::paint::paint_tile(
            surface.canvas(),
            (0, 0),
            0,
            &pool,
            &modifiers,
            &crate::render::Viewport::default(),
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &EmptyTextLayoutProvider,
            &programs,
            crate::render::lod::lod_flags_for(1.0),
            false,
            None,
        );
        let read = |surface: &mut skia_safe::Surface, x, y, width: i32| {
            let info = ImageInfo::new(
                (width, 1),
                skia_safe::ColorType::RGBA8888,
                skia_safe::AlphaType::Unpremul,
                None,
            );
            let mut pixels = vec![0; width as usize * 4];
            assert!(surface.read_pixels(&info, &mut pixels, width as usize * 4, (x, y)));
            pixels
        };
        assert!(read(&mut surface, 260, 130, 45)
            .chunks_exact(4)
            .any(|p| p[3] > 0));
        assert!(read(&mut surface, 32, 12, 45)
            .chunks_exact(4)
            .all(|p| p[3] == 0));
        assert_eq!(read(&mut surface, 27, 27, 1), [0, 255, 0, 255]);
    }

    #[test]
    fn bake_density_keeps_full_density_within_both_limits() {
        let size = bake_density(1440.0, 5000.0, 1.0, 16384).unwrap();
        assert_eq!(
            (size.density, size.iw, size.ih, size.reduced),
            (1.0, 1440, 5000, false)
        );
    }

    #[test]
    fn bake_density_fits_the_pixel_budget_and_the_texture_side() {
        let size = bake_density(1440.0, 5000.0, 2.0, 16384).unwrap();
        assert!(size.reduced);
        assert!((size.iw as u64) * (size.ih as u64) <= MAX_EFFECT_BAKE_PIXELS);
        let narrow = bake_density(100.0, 9000.0, 1.0, 4096).unwrap();
        assert!(narrow.reduced && narrow.ih <= 4096);
    }
}
