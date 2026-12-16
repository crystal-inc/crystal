//! Checked retained-payload accounting shared by scene projections and export
//! resource discovery. These functions measure authored heap payload without
//! allocating or cloning it.

use super::shape::{InstanceNodeOverride, PropValue, Shape};

fn vec_storage<T>(len: usize) -> Option<usize> {
    len.checked_mul(std::mem::size_of::<T>())
}

fn paint_payload_bytes(paint: &super::paint_data::Paint) -> Option<usize> {
    use super::paint_data::Paint;
    if let Paint::Program { knobs, .. } = paint {
        return vec_storage::<f32>(knobs.len());
    }
    let stops = match paint {
        Paint::Linear { stops, .. }
        | Paint::Radial { stops, .. }
        | Paint::Angular { stops, .. }
        | Paint::Diamond { stops, .. } => stops.len(),
        Paint::Solid { .. } | Paint::Image { .. } | Paint::Program { .. } => 0,
    };
    vec_storage::<super::paint_data::GradientStop>(stops)
}

fn sub_path_payload_bytes(sub_path: &super::paint_data::SubPath) -> Option<usize> {
    vec_storage::<super::paint_data::PathVertex>(sub_path.vertices.len())?
        .checked_add(vec_storage::<f32>(sub_path.effective_areas.len())?)
}

fn path_payload_header_bytes(path: &super::paint_data::PathData) -> Option<usize> {
    vec_storage::<super::paint_data::SubPath>(path.sub_paths.len())
}

fn text_payload_header_bytes(text: &crate::text::doc::TextData) -> Option<usize> {
    vec_storage::<crate::text::doc::TextParagraph>(text.paragraphs.len())
}

fn text_paragraph_payload_header_bytes(
    paragraph: &crate::text::doc::TextParagraph,
) -> Option<usize> {
    vec_storage::<crate::text::doc::TextSpan>(paragraph.spans.len())
}

fn text_span_payload_bytes(span: &crate::text::doc::TextSpan) -> Option<usize> {
    let mut bytes = span
        .font_alias
        .len()
        .checked_add(span.text.len())?
        .checked_add(vec_storage::<super::paint_data::Fill>(span.fills.len())?)?;
    for fill in &span.fills {
        bytes = bytes.checked_add(paint_payload_bytes(&fill.paint)?)?;
    }
    Some(bytes)
}

fn prop_value_payload_bytes(value: &PropValue) -> usize {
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

#[derive(Clone, Copy)]
enum PayloadSubject<'a> {
    Shape(&'a Shape),
    Record(&'a InstanceNodeOverride),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PayloadRoot {
    Shape,
    Record,
}

pub(crate) enum PayloadMeasureStep {
    Inspected,
    Complete(usize),
}

struct PayloadFieldsCursor {
    initialized: bool,
    fill: usize,
    stroke: usize,
    stroke_path: Option<usize>,
    path: usize,
    paragraph: usize,
    span: usize,
    paragraph_initialized: bool,
    value: usize,
}

enum PayloadFieldsStep {
    Inspected(usize),
    Complete,
}

pub(crate) struct PayloadMeasureCursor {
    root: PayloadRoot,
    active_record: Option<usize>,
    fields: PayloadFieldsCursor,
    bytes: usize,
}

struct PayloadFields<'a> {
    fills: &'a [super::paint_data::Fill],
    strokes: &'a [super::paint_data::Stroke],
    effects: &'a [super::paint_data::Effect],
    points_len: Option<usize>,
    path: Option<&'a super::paint_data::PathData>,
    text: Option<&'a crate::text::doc::TextData>,
    values: Option<&'a [(u32, PropValue)]>,
    initial_extra: usize,
}

impl PayloadFieldsCursor {
    fn new() -> Self {
        Self {
            initialized: false,
            fill: 0,
            stroke: 0,
            stroke_path: None,
            path: 0,
            paragraph: 0,
            span: 0,
            paragraph_initialized: false,
            value: 0,
        }
    }

    fn advance(&mut self, fields: PayloadFields<'_>) -> Option<PayloadFieldsStep> {
        if !self.initialized {
            self.initialized = true;
            let mut bytes = fields
                .initial_extra
                .checked_add(vec_storage::<super::paint_data::Fill>(fields.fills.len())?)?
                .checked_add(vec_storage::<super::paint_data::Stroke>(
                    fields.strokes.len(),
                )?)?
                .checked_add(vec_storage::<super::paint_data::Effect>(
                    fields.effects.len(),
                )?)?;
            for effect in fields.effects {
                if let Some(program) = &effect.program {
                    bytes = bytes.checked_add(vec_storage::<f32>(program.knobs.len())?)?;
                }
            }
            if let Some(points_len) = fields.points_len {
                bytes = bytes.checked_add(vec_storage::<(f32, f32)>(points_len)?)?;
            }
            if let Some(path) = fields.path {
                bytes = bytes.checked_add(path_payload_header_bytes(path)?)?;
            }
            if let Some(text) = fields.text {
                bytes = bytes.checked_add(text_payload_header_bytes(text)?)?;
            }
            if let Some(values) = fields.values {
                bytes = bytes.checked_add(vec_storage::<(u32, PropValue)>(values.len())?)?;
            }
            return Some(PayloadFieldsStep::Inspected(bytes));
        }
        if let Some(fill) = fields.fills.get(self.fill) {
            self.fill += 1;
            return Some(PayloadFieldsStep::Inspected(paint_payload_bytes(
                &fill.paint,
            )?));
        }
        if let Some(stroke) = fields.strokes.get(self.stroke) {
            if let Some(sub_path_index) = self.stroke_path {
                let path = stroke.border_contour.as_ref()?;
                if let Some(sub_path) = path.sub_paths.get(sub_path_index) {
                    self.stroke_path = Some(sub_path_index + 1);
                    return Some(PayloadFieldsStep::Inspected(sub_path_payload_bytes(
                        sub_path,
                    )?));
                }
                self.stroke_path = None;
                self.stroke += 1;
                return Some(PayloadFieldsStep::Inspected(0));
            }
            let mut bytes = vec_storage::<f32>(stroke.dash.len())?
                .checked_add(paint_payload_bytes(&stroke.paint)?)?;
            if let Some(path) = stroke.border_contour.as_ref() {
                bytes = bytes.checked_add(path_payload_header_bytes(path)?)?;
                self.stroke_path = Some(0);
            } else {
                self.stroke += 1;
            }
            return Some(PayloadFieldsStep::Inspected(bytes));
        }
        if let Some(path) = fields.path {
            if let Some(sub_path) = path.sub_paths.get(self.path) {
                self.path += 1;
                return Some(PayloadFieldsStep::Inspected(sub_path_payload_bytes(
                    sub_path,
                )?));
            }
        }
        if let Some(text) = fields.text {
            if let Some(paragraph) = text.paragraphs.get(self.paragraph) {
                if !self.paragraph_initialized {
                    self.paragraph_initialized = true;
                    return Some(PayloadFieldsStep::Inspected(
                        text_paragraph_payload_header_bytes(paragraph)?,
                    ));
                }
                if let Some(span) = paragraph.spans.get(self.span) {
                    self.span += 1;
                    return Some(PayloadFieldsStep::Inspected(text_span_payload_bytes(span)?));
                }
                self.paragraph += 1;
                self.span = 0;
                self.paragraph_initialized = false;
                return Some(PayloadFieldsStep::Inspected(0));
            }
        }
        if let Some(values) = fields.values {
            if let Some((_, value)) = values.get(self.value) {
                self.value += 1;
                return Some(PayloadFieldsStep::Inspected(prop_value_payload_bytes(
                    value,
                )));
            }
        }
        Some(PayloadFieldsStep::Complete)
    }
}

impl<'a> PayloadSubject<'a> {
    fn fields(self) -> Option<PayloadFields<'a>> {
        match self {
            PayloadSubject::Shape(shape) => {
                let Shape {
                    id: _,
                    parent: _,
                    kind: _,
                    x: _,
                    y: _,
                    w: _,
                    h: _,
                    rotation: _,
                    skew: _,
                    opacity: _,
                    visible: _,
                    clip_content: _,
                    flip_horizontal: _,
                    component_set: _,
                    component_variant: _,
                    blend_mode: _,
                    corner_radius: _,
                    corner_smoothing: _,
                    fills,
                    strokes,
                    effects,
                    instance_appearance_overrides: _,
                    points,
                    path,
                    radial: _,
                    image: _,
                    text,
                    instance_variant: _,
                    component_prop_refs: _,
                    component_props,
                    instance_overrides,
                } = shape;
                Some(PayloadFields {
                    fills,
                    strokes,
                    effects,
                    points_len: points.as_ref().map(|points| points.points.len()),
                    path: path.as_ref(),
                    text: text.as_ref(),
                    values: component_props.as_deref(),
                    initial_extra: std::mem::size_of::<Shape>().checked_add(vec_storage::<
                        InstanceNodeOverride,
                    >(
                        instance_overrides
                            .as_ref()
                            .map(|overrides| overrides.records.len())
                            .unwrap_or(0),
                    )?)?,
                })
            }
            PayloadSubject::Record(record) => {
                let InstanceNodeOverride {
                    source_id: _,
                    scope,
                    core_mask: _,
                    section_mask: _,
                    opacity: _,
                    visible: _,
                    clip_content: _,
                    blend_mode: _,
                    instance_variant: _,
                    corner_radius: _,
                    corner_smoothing: _,
                    width: _,
                    height: _,
                    x: _,
                    y: _,
                    fills,
                    strokes,
                    effects,
                    points,
                    path,
                    radial: _,
                    image: _,
                    text,
                    component_prop_refs: _,
                    component_props,
                } = record;
                Some(PayloadFields {
                    fills,
                    strokes,
                    effects,
                    points_len: points.as_ref().map(|points| points.points.len()),
                    path: path.as_ref(),
                    text: text.as_ref(),
                    values: component_props.as_deref(),
                    initial_extra: vec_storage::<u32>(scope.len())?,
                })
            }
        }
    }
}

impl PayloadMeasureCursor {
    pub(crate) fn shape() -> Self {
        Self::new(PayloadRoot::Shape)
    }

    pub(crate) fn record() -> Self {
        Self::new(PayloadRoot::Record)
    }

    fn new(root: PayloadRoot) -> Self {
        Self {
            root,
            active_record: None,
            fields: PayloadFieldsCursor::new(),
            bytes: 0,
        }
    }

    pub(crate) fn advance_shape(&mut self, shape: &Shape) -> Option<PayloadMeasureStep> {
        self.advance(PayloadSubject::Shape(shape))
    }

    pub(crate) fn advance_record(
        &mut self,
        record: &InstanceNodeOverride,
    ) -> Option<PayloadMeasureStep> {
        self.advance(PayloadSubject::Record(record))
    }

    fn advance(&mut self, subject: PayloadSubject<'_>) -> Option<PayloadMeasureStep> {
        let current = match (self.root, self.active_record, subject) {
            (PayloadRoot::Shape, None, PayloadSubject::Shape(shape)) => {
                PayloadSubject::Shape(shape)
            }
            (PayloadRoot::Shape, Some(index), PayloadSubject::Shape(shape)) => {
                PayloadSubject::Record(shape.instance_overrides.as_ref()?.records.get(index)?)
            }
            (PayloadRoot::Record, None, PayloadSubject::Record(record)) => {
                PayloadSubject::Record(record)
            }
            _ => return None,
        };
        match self.fields.advance(current.fields()?)? {
            PayloadFieldsStep::Inspected(bytes) => {
                self.bytes = self.bytes.checked_add(bytes)?;
                Some(PayloadMeasureStep::Inspected)
            }
            PayloadFieldsStep::Complete => {
                if self.root == PayloadRoot::Shape {
                    let shape = match subject {
                        PayloadSubject::Shape(shape) => shape,
                        PayloadSubject::Record(_) => return None,
                    };
                    let next = self.active_record.map_or(0, |index| index + 1);
                    if shape
                        .instance_overrides
                        .as_ref()
                        .and_then(|overrides| overrides.records.get(next))
                        .is_some()
                    {
                        self.active_record = Some(next);
                        self.fields = PayloadFieldsCursor::new();
                        return Some(PayloadMeasureStep::Inspected);
                    }
                }
                Some(PayloadMeasureStep::Complete(self.bytes))
            }
        }
    }
}

fn payload_bytes(subject: PayloadSubject<'_>) -> Option<usize> {
    let mut cursor = match subject {
        PayloadSubject::Shape(_) => PayloadMeasureCursor::shape(),
        PayloadSubject::Record(_) => PayloadMeasureCursor::record(),
    };
    loop {
        match cursor.advance(match subject {
            PayloadSubject::Shape(shape) => PayloadSubject::Shape(shape),
            PayloadSubject::Record(record) => PayloadSubject::Record(record),
        })? {
            PayloadMeasureStep::Inspected => {}
            PayloadMeasureStep::Complete(bytes) => return Some(bytes),
        }
    }
}

#[cfg(test)]
pub(crate) fn override_record_payload_bytes(record: &InstanceNodeOverride) -> Option<usize> {
    payload_bytes(PayloadSubject::Record(record))
}

pub(crate) fn shape_payload_bytes(shape: &Shape) -> Option<usize> {
    payload_bytes(PayloadSubject::Shape(shape))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{
        BlendMode, Effect, EffectKind, EndpointKind, Fill, FillRule, GradientStop, Paint, PathData,
        PathVertex, PointsData, Stroke, StrokeCap, StrokePosition, SubPath, VertexType,
    };
    use crate::scene::shape::{InstanceOverrides, PropValue};
    use crate::text::doc::{TextData, TextParagraph, TextSpan};

    fn path() -> PathData {
        PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![SubPath {
                closed: true,
                vertices: vec![PathVertex {
                    x: 1.0,
                    y: 2.0,
                    handle_in: None,
                    handle_out: None,
                    vertex_type: VertexType::Straight,
                }],
                effective_areas: vec![3.0],
            }],
        }
    }

    fn text() -> TextData {
        TextData {
            paragraphs: vec![TextParagraph {
                align: Default::default(),
                list_style: Default::default(),
                paragraph_spacing: 0.0,
                paragraph_indent: 0.0,
                list_level: 0,
                wrap_strategy: Default::default(),
                spans: vec![TextSpan {
                    font_id: 1,
                    font_alias: "font-alias".to_string(),
                    pm_start: 0,
                    text: "glyphs".to_string(),
                    font_size: 16.0,
                    font_weight: 400,
                    fills: vec![crate::scene::paint_data::Fill {
                        visible: true,
                        opacity: 1.0,
                        blend_mode: crate::scene::paint_data::BlendMode::Normal,
                        paint: crate::scene::paint_data::Paint::Solid { rgba: 0 },
                    }],
                    letter_spacing: 0.0,
                    letter_spacing_unit: Default::default(),
                    line_height: 0.0,
                    line_height_unit: Default::default(),
                    italic: false,
                    text_case: Default::default(),
                    decoration: Default::default(),
                    decoration_style: 0,
                    decoration_color: 0,
                    decoration_thickness: 0.0,
                    decoration_offset: 0.0,
                }],
            }],
            ..TextData::default()
        }
    }

    #[test]
    fn synchronous_and_resumable_accounting_share_one_complete_inventory() {
        let record = InstanceNodeOverride {
            scope: vec![7, 8],
            component_props: Some(vec![(3, PropValue::Text("record-text".to_string()))]),
            ..InstanceNodeOverride::default()
        };
        let shape = Shape {
            fills: vec![Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: Paint::Linear {
                    stops: vec![
                        GradientStop {
                            position: 0.0,
                            rgba: 0,
                        },
                        GradientStop {
                            position: 1.0,
                            rgba: u32::MAX,
                        },
                    ],
                    angle: 0.0,
                    transform: None,
                },
            }],
            strokes: vec![Stroke {
                visible: true,
                blend_mode: BlendMode::Normal,
                position: StrokePosition::Center,
                cap: StrokeCap::Butt,
                opacity: 1.0,
                width: 1.0,
                dash: vec![2.0, 3.0],
                dash_phase: 0.0,
                paint: Paint::Linear {
                    stops: vec![GradientStop {
                        position: 0.5,
                        rgba: 1,
                    }],
                    angle: 90.0,
                    transform: None,
                },
                border_contour: Some(path()),
            }],
            effects: vec![Effect {
                program: None,
                kind: EffectKind::Blur,
                visible: true,
                blend_mode: BlendMode::Normal,
                rgba: 0,
                offset: (0.0, 0.0),
                radius: 1.0,
                spread: 0.0,
            }],
            points: Some(PointsData {
                start_endpoint: EndpointKind::None,
                end_endpoint: EndpointKind::Arrow,
                points: vec![(1.0, 2.0), (3.0, 4.0)],
            }),
            path: Some(path()),
            text: Some(text()),
            component_props: Some(vec![(2, PropValue::Text("shape-text".to_string()))]),
            instance_overrides: Some(InstanceOverrides {
                hash: 1,
                records: vec![record.clone()],
            }),
            ..Shape::default()
        };
        let record_expected = 2 * std::mem::size_of::<u32>()
            + std::mem::size_of::<(u32, PropValue)>()
            + "record-text".len();
        let shape_expected = std::mem::size_of::<Shape>()
            + std::mem::size_of::<Fill>()
            + 2 * std::mem::size_of::<GradientStop>()
            + std::mem::size_of::<Stroke>()
            + 2 * std::mem::size_of::<f32>()
            + std::mem::size_of::<GradientStop>()
            + std::mem::size_of::<SubPath>()
            + std::mem::size_of::<PathVertex>()
            + std::mem::size_of::<f32>()
            + std::mem::size_of::<Effect>()
            + 2 * std::mem::size_of::<(f32, f32)>()
            + std::mem::size_of::<SubPath>()
            + std::mem::size_of::<PathVertex>()
            + std::mem::size_of::<f32>()
            + std::mem::size_of::<TextParagraph>()
            + std::mem::size_of::<TextSpan>()
            + std::mem::size_of::<Fill>()
            + "font-alias".len()
            + "glyphs".len()
            + std::mem::size_of::<(u32, PropValue)>()
            + "shape-text".len()
            + std::mem::size_of::<InstanceNodeOverride>()
            + record_expected;

        assert_eq!(
            override_record_payload_bytes(&record),
            Some(record_expected)
        );
        assert_eq!(shape_payload_bytes(&shape), Some(shape_expected));

        let mut cursor = PayloadMeasureCursor::shape();
        let mut inspected = 0;
        let resumed = loop {
            match cursor.advance_shape(&shape) {
                Some(PayloadMeasureStep::Inspected) => inspected += 1,
                Some(PayloadMeasureStep::Complete(bytes)) => break bytes,
                None => panic!("rich payload accounting overflowed"),
            }
        };
        assert!(inspected > 1, "the rich payload must remain resumable");
        assert_eq!(resumed, shape_expected);
    }

    #[test]
    fn program_effect_knobs_are_accounted() {
        use crate::scene::paint_data::ProgramUse;
        let with_knobs = |n: usize| Shape {
            effects: vec![Effect {
                kind: EffectKind::Program,
                visible: true,
                blend_mode: BlendMode::Normal,
                rgba: 0,
                offset: (0.0, 0.0),
                radius: 0.0,
                spread: 0.0,
                program: Some(ProgramUse {
                    wire_id: 1,
                    knobs: vec![0.0; n].into_boxed_slice(),
                    bleed: 0.0,
                }),
            }],
            ..Shape::default()
        };
        let bare = shape_payload_bytes(&with_knobs(0)).unwrap();
        let heavy = shape_payload_bytes(&with_knobs(16)).unwrap();
        assert!(heavy >= bare + 16 * std::mem::size_of::<f32>());
    }
}
