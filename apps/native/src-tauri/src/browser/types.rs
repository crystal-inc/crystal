use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserState {
    pub url: Option<String>,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview_title: Option<String>,
    pub loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    pub error: Option<String>,
    pub error_url: Option<String>,
    pub notice: Option<String>,
    pub focused: bool,
    pub profile_persistent: bool,
    /// Bumped when the guest commits a navigation to a new document. A picked
    /// element or capture is meaningful only for the document it came from.
    pub document_id: u64,
    /// Whether the element picker is running in the current document.
    pub picking: bool,
}
/// An element's border box in the guest document's viewport, in CSS px.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
/// The element the user picked in the guest, as described by the capture world.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedElement {
    pub name: String,
    pub tag: String,
    pub path: String,
    pub rect: PickedRect,
}
/// What the picker's action pill asks the editor to do with the selection.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum PickerAction {
    Insert,
    Copy,
}
#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum BrowserEvent {
    State {
        state: BrowserState,
    },
    OpenUrl {
        url: String,
    },
    FocusAddress,
    NewTab,
    CloseTab,
    SelectTab {
        number: u8,
    },
    CommandModifier {
        pressed: bool,
    },
    Selection {
        #[serde(rename = "documentId")]
        document_id: u64,
        selection: Option<PickedElement>,
    },
    /// Insert or Copy pressed on the picker pill inside the guest page.
    Action {
        #[serde(rename = "documentId")]
        document_id: u64,
        action: PickerAction,
    },
}
#[derive(Clone, Copy, Deserialize)]
pub struct BrowserRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// Rounds the guest's BOTTOM corners so it sits flush in the rounded pane
    /// holding it. The top edge meets the product's own controls and stays
    /// square. Absent from older callers, which keep a square guest.
    #[serde(default, rename = "bottomCornerRadius")]
    pub bottom_corner_radius: f64,
}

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

#[derive(Clone, Deserialize)]
pub struct BrowserHtmlDocument {
    pub html: String,
    pub title: String,
}
impl BrowserHtmlDocument {
    pub fn validate(&self) -> Result<(), String> {
        if self.html.len() > 32 * 1024 * 1024 || self.title.len() > 32 * 1024 * 1024 {
            Err("Frame preview exceeds its resource limit".to_owned())
        } else {
            Ok(())
        }
    }
}

/// Live screenshot options shared by app and MCP. Defaults are resolved natively.
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct BrowserScreenshotOptions {
    pub viewport: Option<ScreenshotViewport>,
    pub target: Option<ScreenshotTarget>,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(untagged)]
pub enum ScreenshotViewport {
    Named(UserViewport),
    Size { width: u32, height: u32 },
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum UserViewport {
    User,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(untagged)]
pub enum ScreenshotTarget {
    Named(ScreenshotArea),
    Element { selector: String },
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ScreenshotArea {
    Viewport,
    Page,
}

#[derive(Clone, Copy, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum BrowserOcclusionKind {
    #[default]
    Cutout,
    Backdrop,
}

#[derive(Clone, Deserialize)]
pub struct BrowserOverlayShadow {
    pub blur: f64,
    pub color: [f64; 4],
}

#[derive(Clone, Deserialize)]
pub struct BrowserOverlayBorder {
    pub width: f64,
    pub color: [f64; 4],
}

/// Trusted product overlays, in window CSS pixels.
#[derive(Clone, Deserialize)]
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
    #[serde(default)]
    pub border: Option<BrowserOverlayBorder>,
    #[serde(default)]
    pub shadows: Vec<BrowserOverlayShadow>,
}

fn overlay_is_interactive() -> bool {
    true
}
