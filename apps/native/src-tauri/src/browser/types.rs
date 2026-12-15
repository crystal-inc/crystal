use serde::Deserialize;

/// A rect in a captured document's own coordinates, in CSS px.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct DocumentRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
impl DocumentRect {
    /// Finite, with a positive area.
    pub fn is_drawable(&self) -> bool {
        [self.x, self.y, self.width, self.height]
            .iter()
            .all(|value| value.is_finite())
            && self.width > 0.
            && self.height > 0.
    }
}
