use serde::Deserialize;

/// A rect in a captured document's own coordinates, in CSS px.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct DocumentRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
#[cfg(target_os = "macos")]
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

/// Native boundary shared by hidden navigation and external browser launches.
pub(super) fn web_address(value: &str) -> Option<url::Url> {
    let full_scheme = value
        .get(..7)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("http://"))
        || value
            .get(..8)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("https://"));
    if !full_scheme {
        return None;
    }
    url::Url::parse(value).ok().filter(|url| {
        matches!(url.scheme(), "http" | "https")
            && url.host().is_some()
            && url.username().is_empty()
            && url.password().is_none()
    })
}
