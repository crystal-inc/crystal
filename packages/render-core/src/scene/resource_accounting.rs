//! Checked retained-payload accounting shared by scene projections and export
//! resource discovery. These functions measure authored heap payload without
//! allocating or cloning it.

use super::shape::{InstanceNodeOverride, PropValue, Shape};

pub(crate) fn vec_storage<T>(len: usize) -> Option<usize> {
    len.checked_mul(std::mem::size_of::<T>())
}

pub(crate) fn paint_payload_bytes(paint: &super::paint_data::Paint) -> Option<usize> {
    use super::paint_data::Paint;
    let stops = match paint {
        Paint::Linear { stops, .. }
        | Paint::Radial { stops, .. }
        | Paint::Angular { stops, .. }
        | Paint::Diamond { stops, .. } => stops.len(),
        Paint::Solid { .. } | Paint::Image { .. } => 0,
    };
    vec_storage::<super::paint_data::GradientStop>(stops)
}

pub(crate) fn sub_path_payload_bytes(sub_path: &super::paint_data::SubPath) -> Option<usize> {
    vec_storage::<super::paint_data::PathVertex>(sub_path.vertices.len())?
        .checked_add(vec_storage::<f32>(sub_path.effective_areas.len())?)
}

pub(crate) fn path_payload_header_bytes(path: &super::paint_data::PathData) -> Option<usize> {
    vec_storage::<super::paint_data::SubPath>(path.sub_paths.len())
}

fn path_payload_bytes(path: &super::paint_data::PathData) -> Option<usize> {
    let mut bytes = path_payload_header_bytes(path)?;
    for sub_path in &path.sub_paths {
        bytes = bytes.checked_add(sub_path_payload_bytes(sub_path)?)?;
    }
    Some(bytes)
}

fn fills_payload_bytes(fills: &[super::paint_data::Fill]) -> Option<usize> {
    let mut bytes = vec_storage::<super::paint_data::Fill>(fills.len())?;
    for fill in fills {
        bytes = bytes.checked_add(paint_payload_bytes(&fill.paint)?)?;
    }
    Some(bytes)
}

fn strokes_payload_bytes(strokes: &[super::paint_data::Stroke]) -> Option<usize> {
    let mut bytes = vec_storage::<super::paint_data::Stroke>(strokes.len())?;
    for stroke in strokes {
        bytes = bytes
            .checked_add(vec_storage::<f32>(stroke.dash.len())?)?
            .checked_add(paint_payload_bytes(&stroke.paint)?)?;
        if let Some(path) = stroke.border_contour.as_ref() {
            bytes = bytes.checked_add(path_payload_bytes(path)?)?;
        }
    }
    Some(bytes)
}

pub(crate) fn text_payload_header_bytes(text: &crate::text::doc::TextData) -> Option<usize> {
    vec_storage::<crate::text::doc::TextParagraph>(text.paragraphs.len())
}

pub(crate) fn text_paragraph_payload_header_bytes(
    paragraph: &crate::text::doc::TextParagraph,
) -> Option<usize> {
    vec_storage::<crate::text::doc::TextSpan>(paragraph.spans.len())
}

pub(crate) fn text_span_payload_bytes(span: &crate::text::doc::TextSpan) -> Option<usize> {
    span.font_alias.len().checked_add(span.text.len())
}

fn text_payload_bytes(text: &crate::text::doc::TextData) -> Option<usize> {
    let mut bytes = text_payload_header_bytes(text)?;
    for paragraph in &text.paragraphs {
        bytes = bytes.checked_add(text_paragraph_payload_header_bytes(paragraph)?)?;
        for span in &paragraph.spans {
            bytes = bytes.checked_add(text_span_payload_bytes(span)?)?;
        }
    }
    Some(bytes)
}

pub(crate) fn prop_value_payload_bytes(value: &PropValue) -> usize {
    match value {
        PropValue::Text(text) => text.len(),
        _ => 0,
    }
}

pub(crate) fn prop_values_payload_bytes(values: &[(u32, PropValue)]) -> Option<usize> {
    let mut bytes = vec_storage::<(u32, PropValue)>(values.len())?;
    for (_, value) in values {
        bytes = bytes.checked_add(prop_value_payload_bytes(value))?;
    }
    Some(bytes)
}

pub(crate) fn override_record_payload_bytes(record: &InstanceNodeOverride) -> Option<usize> {
    let mut bytes = vec_storage::<u32>(record.scope.len())?
        .checked_add(fills_payload_bytes(&record.fills)?)?
        .checked_add(strokes_payload_bytes(&record.strokes)?)?
        .checked_add(vec_storage::<super::paint_data::Effect>(
            record.effects.len(),
        )?)?;
    if let Some(points) = record.points.as_ref() {
        bytes = bytes.checked_add(vec_storage::<(f32, f32)>(points.points.len())?)?;
    }
    if let Some(path) = record.path.as_ref() {
        bytes = bytes.checked_add(path_payload_bytes(path)?)?;
    }
    if let Some(text) = record.text.as_ref() {
        bytes = bytes.checked_add(text_payload_bytes(text)?)?;
    }
    if let Some(values) = record.component_props.as_deref() {
        bytes = bytes.checked_add(prop_values_payload_bytes(values)?)?;
    }
    Some(bytes)
}

pub(crate) fn shape_payload_bytes(shape: &Shape) -> Option<usize> {
    let mut bytes = std::mem::size_of::<Shape>()
        .checked_add(fills_payload_bytes(&shape.fills)?)?
        .checked_add(strokes_payload_bytes(&shape.strokes)?)?
        .checked_add(vec_storage::<super::paint_data::Effect>(
            shape.effects.len(),
        )?)?;
    if let Some(points) = shape.points.as_ref() {
        bytes = bytes.checked_add(vec_storage::<(f32, f32)>(points.points.len())?)?;
    }
    if let Some(path) = shape.path.as_ref() {
        bytes = bytes.checked_add(path_payload_bytes(path)?)?;
    }
    if let Some(text) = shape.text.as_ref() {
        bytes = bytes.checked_add(text_payload_bytes(text)?)?;
    }
    if let Some(values) = shape.component_props.as_deref() {
        bytes = bytes.checked_add(prop_values_payload_bytes(values)?)?;
    }
    if let Some(overrides) = shape.instance_overrides.as_ref() {
        bytes = bytes.checked_add(vec_storage::<InstanceNodeOverride>(
            overrides.records.len(),
        )?)?;
        for record in &overrides.records {
            bytes = bytes.checked_add(override_record_payload_bytes(record)?)?;
        }
    }
    Some(bytes)
}
