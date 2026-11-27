//! Shared bounded image/text resource payload inspection for live and export.
use crate::render::text::{
    OccurrenceTextSource, TextLayoutWorkingBytesCursor, TextLayoutWorkingBytesStep, TextStroke,
    TextStrokeSelectionCursor, TextStrokeSelectionStep,
};
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::ShapeSource;

pub(in crate::render::engine) enum ResourceOccurrenceStep {
    InspectedImage(Option<crate::scene::paint_data::ImageRef>),
    InspectedStroke,
    InspectedText(Option<u32>),
    Complete { working_bytes: Option<usize> },
    Overflow,
}

/// Continuation inside one effective occurrence. Only lightweight field
/// locators are retained; authored payload remains borrowed from the pinned
/// scene and is scanned incrementally.
pub(in crate::render::engine) struct ResourceOccurrenceCursor {
    pub source_id: u32,
    pub text_source: OccurrenceTextSource,
    component_text_bytes: usize,
    resources: crate::render::paint::EffectiveOccurrenceResources,
    images: crate::render::paint::ImageResourceCursor,
    inspect_images: bool,
    has_text: bool,
    text_stroke_selection: TextStrokeSelectionCursor,
    text_stroke: Option<TextStroke>,
    text_working: Option<TextLayoutWorkingBytesCursor>,
}

impl ResourceOccurrenceCursor {
    pub(in crate::render::engine) fn new(
        source_id: u32,
        text_source: OccurrenceTextSource,
        component_text_bytes: usize,
        resources: crate::render::paint::EffectiveOccurrenceResources,
        source: &dyn ShapeSource,
    ) -> Option<Self> {
        let has_text = resources.text(source).is_some();
        Some(Self {
            source_id,
            text_source,
            component_text_bytes,
            resources,
            images: crate::render::paint::ImageResourceCursor::default(),
            inspect_images: true,
            has_text,
            text_stroke_selection: TextStrokeSelectionCursor::new(),
            text_stroke: None,
            text_working: None,
        })
    }

    /// Stroke identity is available before remaining text payload inspection.
    /// advance may have consumed the first bounded paragraph item; no full scan.
    pub(in crate::render::engine) fn text_identity_ready(&self) -> bool {
        self.text_working.is_some()
    }

    /// Live discovery already inspects images through its existing PendingNode.
    /// Reuse this cursor for text only without rescanning the fill slots.
    pub(in crate::render::engine) fn for_text(
        source_id: u32,
        text_source: OccurrenceTextSource,
        component_text_bytes: usize,
        resources: crate::render::paint::EffectiveOccurrenceResources,
        source: &dyn ShapeSource,
    ) -> Option<Self> {
        let mut cursor = Self::new(
            source_id,
            text_source,
            component_text_bytes,
            resources,
            source,
        )?;
        cursor.inspect_images = false;
        Some(cursor)
    }

    pub(in crate::render::engine) fn text<'a>(
        &self,
        source: &'a dyn ShapeSource,
    ) -> Option<&'a crate::text::doc::TextData> {
        self.resources.text(source)
    }

    pub(in crate::render::engine) fn text_box(&self, modifiers: &Modifiers) -> (f32, f32) {
        self.resources.text_box(self.source_id, modifiers)
    }

    pub(in crate::render::engine) fn uses_base_text_layout(
        &self,
        source: &dyn ShapeSource,
        modifiers: &Modifiers,
    ) -> bool {
        self.resources
            .uses_base_text_layout(source, modifiers, self.source_id, self.text_source)
    }

    pub(in crate::render::engine) fn component_text_bytes(&self) -> usize {
        self.component_text_bytes
    }

    pub(in crate::render::engine) fn text_stroke(&self) -> Option<TextStroke> {
        self.text_stroke
    }

    pub(in crate::render::engine) fn advance(
        &mut self,
        source: &dyn ShapeSource,
    ) -> ResourceOccurrenceStep {
        if self.inspect_images {
            if let Some(image) = self.images.advance(&self.resources, source) {
                return ResourceOccurrenceStep::InspectedImage(image.copied());
            }
            self.inspect_images = false;
        }
        if !self.has_text {
            return ResourceOccurrenceStep::Complete {
                working_bytes: None,
            };
        }
        if self.text_working.is_none() {
            let strokes = self.resources.strokes(source);
            let step = strokes.map(|strokes| self.text_stroke_selection.advance(strokes));
            match step {
                Some(TextStrokeSelectionStep::Inspected) => {
                    return ResourceOccurrenceStep::InspectedStroke;
                }
                Some(TextStrokeSelectionStep::Complete(stroke)) => {
                    self.text_stroke = stroke;
                    let Some(text) = self.resources.text(source) else {
                        return ResourceOccurrenceStep::Overflow;
                    };
                    let Some(cursor) = TextLayoutWorkingBytesCursor::new(text, stroke.is_some())
                    else {
                        return ResourceOccurrenceStep::Overflow;
                    };
                    self.text_working = Some(cursor);
                }
                None => return ResourceOccurrenceStep::Overflow,
            }
        }
        let Some(mut cursor) = self.text_working.take() else {
            return ResourceOccurrenceStep::Overflow;
        };
        let step = self
            .resources
            .text(source)
            .and_then(|text| cursor.advance(text));
        self.text_working = Some(cursor);
        match step {
            Some(TextLayoutWorkingBytesStep::Inspected { font_id }) => {
                #[cfg(test)]
                super::resource_text::record_test_text_payload_step();
                ResourceOccurrenceStep::InspectedText(font_id)
            }
            Some(TextLayoutWorkingBytesStep::Complete(bytes)) => ResourceOccurrenceStep::Complete {
                working_bytes: Some(bytes),
            },
            None => ResourceOccurrenceStep::Overflow,
        }
    }
}
