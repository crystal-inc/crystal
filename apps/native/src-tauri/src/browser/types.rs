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
}
#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum BrowserEvent {
    State { state: BrowserState },
    OpenUrl { url: String },
    FocusAddress,
}
#[derive(Clone, Copy, Deserialize)]
pub struct BrowserRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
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
