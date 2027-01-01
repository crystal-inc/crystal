//! Native body operations used by both paint sequences.

use skia_safe::{Canvas, Matrix};

use crate::render::effects::{draw_effects_at, push_effect_layers_at, EffectScope};
use crate::render::geometry::silhouette_min_thickness;
use crate::render::images::{draw_image, ImageDraw};
use crate::render::strokes::draw_shape_strokes;
use crate::render::text::{paint_text, paint_text_shadows, text_vertical_offset, CachedText};
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::shape::{Kind, Shape};

use super::super::cull::gradient_below_perceptible;
use super::super::fills::{draw_shape_fills, ProgramScope};
use super::super::slice::draw_slice_marker;
use super::super::telemetry::{bump_paint_kind, bump_save_layer_count};
use super::{ActivePath, PaintPass};

/// Intrinsic local drawing shared by ordinary traversal and retained bodies.
#[allow(clippy::too_many_arguments)]
pub(in crate::render::paint) fn paint_body(
    canvas: &Canvas,
    pass: &PaintPass,
    shape: &Shape,
    eff: EffectiveLocal,
    opacity: f32,
    shadows: bool,
    fused_blur: Option<f32>,
    world: Matrix,
    active: Option<&ActivePath>,
) {
    bump_paint_kind(&shape.kind);
    let body = Body {
        canvas,
        pass,
        shape,
        eff,
        opacity,
        fused_blur,
        world,
        active,
    };
    #[cfg(not(feature = "blood"))]
    body.draw_reference(shadows);
    #[cfg(feature = "blood")]
    body.draw_blood(shadows);
}

struct Body<'call, 'scene> {
    canvas: &'call Canvas,
    pass: &'call PaintPass<'scene>,
    shape: &'call Shape,
    eff: EffectiveLocal,
    opacity: f32,
    fused_blur: Option<f32>,
    world: Matrix,
    active: Option<&'call ActivePath>,
}

struct BodyText<'a> {
    layout: &'a CachedText,
    offset: f32,
}

impl<'scene> Body<'_, 'scene> {
    #[cfg(not(feature = "blood"))]
    fn draw_reference(&self, shadows: bool) {
        if matches!(self.shape.kind, Kind::Slice) {
            if self.pass.paint_slice_guides {
                self.draw_slice();
            }
            return;
        }
        if shadows {
            self.draw_effects(EffectScope::UnderBody);
        }
        if self.stop_at_backdrop() {
            return;
        }
        let frost = self.open_backdrop();
        if matches!(self.shape.kind, Kind::Image) {
            self.draw_image();
        }
        let flatten_gradient = self.draw_fills();
        if matches!(self.shape.kind, Kind::Text) {
            if let Some(text) = self.prepare_text() {
                if shadows {
                    self.draw_text_shadows(&text);
                }
                self.draw_text(&text);
            }
        }
        self.draw_strokes(flatten_gradient);
        for _ in 0..frost {
            self.canvas.restore();
        }
        self.draw_effects(EffectScope::OverBody);
    }

    #[cfg(feature = "blood")]
    fn draw_blood(&self, shadows: bool) {
        use super::blood::DrawCommand;

        let mut flatten_gradient = None;
        let mut text = None;
        super::blood::body_sequence(
            matches!(self.shape.kind, Kind::Slice),
            self.pass.paint_slice_guides,
            shadows,
            matches!(self.shape.kind, Kind::Image),
            matches!(self.shape.kind, Kind::Text),
            self.pass.backdrop_capture.is_some() && self.active.is_some(),
            |command| {
                match command {
                    DrawCommand::SliceGuide => self.draw_slice(),
                    DrawCommand::UnderBody => self.draw_effects(EffectScope::UnderBody),
                    DrawCommand::StopAtBackdrop => return u64::from(self.stop_at_backdrop()),
                    DrawCommand::OpenBackdrop => return self.open_backdrop() as u64,
                    DrawCommand::Image => self.draw_image(),
                    DrawCommand::Fills => flatten_gradient = Some(self.draw_fills()),
                    DrawCommand::PrepareText => {
                        text = self.prepare_text();
                        return u64::from(text.is_some());
                    }
                    DrawCommand::TextShadows => {
                        self.draw_text_shadows(text.as_ref().expect("prepared text"))
                    }
                    DrawCommand::Text => self.draw_text(text.as_ref().expect("prepared text")),
                    DrawCommand::Strokes => {
                        self.draw_strokes(flatten_gradient.expect("prepared fill LOD"))
                    }
                    DrawCommand::Restore => {
                        self.canvas.restore();
                    }
                    DrawCommand::OverBody => self.draw_effects(EffectScope::OverBody),
                    _ => unreachable!("unexpected body paint command"),
                }
                0
            },
        );
    }

    fn draw_slice(&self) {
        draw_slice_marker(
            self.canvas,
            &self.eff,
            self.opacity,
            self.pass.screen_scale,
            self.pass.edges().for_thickness(0.0),
        );
    }

    fn draw_effects(&self, scope: EffectScope) {
        draw_effects_at(self.canvas, self.shape, &self.eff, scope, self.opacity);
    }

    fn stop_at_backdrop(&self) -> bool {
        self.pass
            .backdrop_capture
            .zip(self.active)
            .is_some_and(|(capture, path)| capture.stop_at(path.ids()))
    }

    fn open_backdrop(&self) -> usize {
        // The backdrop samples the surface after drop shadows and before the
        // body. Its clip and layer are gone before the descendants paint.
        let input = self.active.and_then(|path| {
            super::super::guide_backdrop::input(self.pass, self.shape, &self.eff, &self.world, path)
        });
        let replaced_backdrop = input.is_some();
        let layers = match input {
            Some(input) => crate::render::effects::push_background_blur_with_input(
                self.canvas,
                self.shape,
                &self.eff,
                self.pass.blur_sigma_cap,
                Some(input),
            ),
            None => push_effect_layers_at(
                self.canvas,
                self.shape,
                &self.eff,
                EffectScope::BehindBody,
                self.pass.blur_sigma_cap,
                None,
            ),
        };
        // The clip's restore does not count toward the GPU budget.
        if layers > 0 {
            bump_save_layer_count(1 + u32::from(replaced_backdrop));
        }
        layers
    }

    fn draw_image(&self) {
        if let Some(image) = &self.shape.image {
            draw_image(
                self.canvas,
                ImageDraw {
                    detail: Some(self.pass.images),
                    eff: &self.eff,
                    image: self.pass.images.image(image.asset_id),
                    image_ref: image,
                    smoothing: self.shape.corner_smoothing,
                    opacity: self.opacity,
                },
            );
            crate::metrics::with_paint(|p| p.image_draws = p.image_draws.saturating_add(1));
        }
    }

    fn draw_fills(&self) -> bool {
        let flatten = gradient_below_perceptible(self.eff.w, self.eff.h, self.pass.factor);
        draw_shape_fills(
            self.canvas,
            self.shape,
            self.pass.images,
            &self.eff,
            self.opacity,
            flatten,
            self.pass
                .edges()
                .for_thickness(silhouette_min_thickness(self.shape, &self.eff)),
            self.pass.path_simplify_area,
            self.fused_blur,
            ProgramScope {
                provider: self.pass.programs,
                world: &self.world,
                factor: self.pass.factor,
            },
        );
        flatten
    }

    fn prepare_text(&self) -> Option<BodyText<'scene>> {
        // Text paints prelaid glyphs at every zoom. Program fills have no
        // glyph-local box and report their refusal through the provider.
        let span_fills = self
            .shape
            .text
            .iter()
            .flat_map(|text| &text.paragraphs)
            .flat_map(|paragraph| &paragraph.spans)
            .flat_map(|span| &span.fills);
        for fill in self
            .shape
            .fills
            .iter()
            .chain(span_fills)
            .filter(|fill| fill.visible)
        {
            if let crate::scene::paint_data::Paint::Program { wire_id, .. } = fill.paint {
                self.pass
                    .programs
                    .refuse(wire_id, "a program fill on text draws nothing");
            }
        }
        let layout = super::super::occurrence_paragraph(
            self.pass.pool,
            self.pass.text_layout,
            self.pass.overrides,
            self.shape,
            (self.eff.w, self.eff.h),
        )?;
        let offset =
            text_vertical_offset(self.shape.text.as_ref(), self.eff.h, layout.total_height);
        Some(BodyText { layout, offset })
    }

    fn draw_text_shadows(&self, text: &BodyText<'_>) {
        paint_text_shadows(
            self.canvas,
            text.layout,
            0.0,
            0.0,
            text.offset,
            &self.shape.effects,
            self.opacity,
        );
    }

    fn draw_text(&self, text: &BodyText<'_>) {
        paint_text(
            self.canvas,
            text.layout,
            0.0,
            0.0,
            text.offset,
            self.opacity,
        );
    }

    fn draw_strokes(&self, flatten_gradient: bool) {
        draw_shape_strokes(
            self.canvas,
            self.shape,
            &self.eff,
            self.opacity,
            flatten_gradient,
            self.pass.edges(),
        );
    }
}
