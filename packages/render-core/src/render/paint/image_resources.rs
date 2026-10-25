//! Bounded image-reference inspection shared by live and exported occurrences.
use super::EffectiveOccurrenceResources;
use crate::scene::shapes_pool::ShapeSource;

#[derive(Default)]
pub(crate) struct ImageResourceCursor {
    shape_slot: usize,
    shape_complete: bool,
    paragraph: usize,
    span: usize,
    fill: usize,
}
impl ImageResourceCursor {
    pub(crate) fn advance<'a>(
        &mut self,
        resources: &EffectiveOccurrenceResources,
        pool: &'a dyn ShapeSource,
    ) -> Option<Option<&'a crate::scene::paint_data::ImageRef>> {
        if !self.shape_complete {
            if let Some(image) = resources.image_slot(pool, self.shape_slot) {
                self.shape_slot += 1;
                return Some(image);
            }
            self.shape_complete = true;
        }
        let text = resources.text(pool)?;
        let paragraph = text.paragraphs.get(self.paragraph)?;
        let Some(span) = paragraph.spans.get(self.span) else {
            self.paragraph += 1;
            self.span = 0;
            self.fill = 0;
            return Some(None);
        };
        let Some(fill) = span.fills.get(self.fill) else {
            self.span += 1;
            self.fill = 0;
            return Some(None);
        };
        self.fill += 1;
        Some(match &fill.paint {
            crate::scene::paint_data::Paint::Image { image } if fill.visible => Some(image),
            _ => None,
        })
    }
}
