//! Small code-native drawing primitives shared by otherwise independent render
//! passes. Primitives own mechanics only; every visual value is supplied by the
//! caller so Slice, chrome, and future consumers cannot accidentally share a
//! product style.

use skia_safe::{Canvas, Color, Paint, PathBuilder, PathDirection, Rect};

use crate::render::geometry::{budgeted_corner_radii, rrect_with_radii};
use crate::render::strokes::{set_stroke_geometry, DashPattern};
use crate::scene::paint_data::StrokeCap;

pub(crate) struct DashedRoundedRect {
    pub rect: Rect,
    pub corner_radius: f32,
    pub dash_length: f32,
    pub gap_length: f32,
    pub stroke_width: f32,
    pub color: Color,
    pub opacity: f32,
    pub anti_alias: bool,
}

/// Draw a deterministic clockwise dashed rounded rectangle. This helper has no
/// screen/world-unit policy and no visual defaults; callers convert their own
/// values into the coordinate space of `rect` before invoking it.
pub(crate) fn draw_dashed_rounded_rect(canvas: &Canvas, props: &DashedRoundedRect) {
    let rect = props.rect;
    if !rect.is_finite()
        || rect.width() <= 0.0
        || rect.height() <= 0.0
        || !props.corner_radius.is_finite()
        || !props.dash_length.is_finite()
        || props.dash_length <= 0.0
        || !props.gap_length.is_finite()
        || props.gap_length <= 0.0
        || !props.stroke_width.is_finite()
        || props.stroke_width <= 0.0
        || !props.opacity.is_finite()
        || props.opacity <= 0.0
    {
        return;
    }

    let radius = props.corner_radius.max(0.0);
    let radii = budgeted_corner_radii(rect.width(), rect.height(), [radius; 4]);
    let rrect = rrect_with_radii(rect, radii);
    let path = PathBuilder::new()
        .add_rrect(rrect, PathDirection::CW, Some(0))
        .detach();

    let mut paint = Paint::default();
    paint.set_anti_alias(props.anti_alias);
    paint.set_color(props.color);
    paint.set_alpha_f(paint.alpha_f() * props.opacity.clamp(0.0, 1.0));
    let intervals = [props.dash_length, props.gap_length];
    set_stroke_geometry(
        &mut paint,
        props.stroke_width,
        StrokeCap::Butt,
        Some(DashPattern {
            intervals: &intervals,
            phase: 0.0,
        }),
    );
    canvas.draw_path(&path, &paint);
}
