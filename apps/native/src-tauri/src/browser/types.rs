use serde::{Deserialize, Serialize};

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

/// What the guest shows, as the editor's controls read it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserState {
    pub url: Option<String>,
    pub title: String,
    pub loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    pub error: Option<String>,
    pub error_url: Option<String>,
    pub notice: Option<String>,
    pub focused: bool,
    pub profile_persistent: bool,
}
#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum BrowserEvent {
    State { state: BrowserState },
    OpenUrl { url: String },
    FocusAddress,
    NewTab,
    CloseTab,
}
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// Radii of the bottom corners, left then right.
    #[serde(default)]
    pub bottom_corners: [f64; 2],
}

#[derive(Clone, Copy, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum BrowserOcclusionKind {
    #[default]
    Cutout,
    Backdrop,
}

/// Trusted product overlays, in window CSS pixels.
#[derive(Clone, Copy, Deserialize)]
pub struct BrowserOcclusion {
    #[serde(default = "overlay_is_interactive")]
    pub interactive: bool,
    #[serde(default)]
    pub kind: BrowserOcclusionKind,
    #[serde(default)]
    pub color: [f64; 4],
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub radius: f64,
}

fn overlay_is_interactive() -> bool {
    true
}
