use std::collections::HashSet;

use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u8 = 5;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PointerButton {
    Primary,
    Auxiliary,
    Secondary,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Modifier {
    Shift,
    Control,
    Alt,
    Meta,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PhysicalKey {
    Escape,
    Tab,
    C,
    V,
    X,
    Z,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum CoordinateSpace {
    ViewportCssPixels,
    ScreenPoints,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum PointerAction {
    PointerMove {
        x: u64,
        y: u64,
    },
    Scroll {
        x: u64,
        y: u64,
        #[serde(rename = "deltaX")]
        delta_x: i32,
        #[serde(rename = "deltaY")]
        delta_y: i32,
    },
    PointerDown {
        button: PointerButton,
    },
    PointerUp {
        button: PointerButton,
    },
    ModifierDown {
        modifier: Modifier,
    },
    ModifierUp {
        modifier: Modifier,
    },
    KeyDown {
        key: PhysicalKey,
    },
    KeyUp {
        key: PhysicalKey,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PointerTick {
    pub duration_ms: u64,
    pub actions: Vec<PointerAction>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PointerProgramRequest {
    pub protocol_version: u8,
    pub coordinate_space: CoordinateSpace,
    pub program_id: String,
    pub ticks: Vec<PointerTick>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RequestValidationError {
    pub code: InputErrorCode,
    pub message: String,
    pub tick_index: Option<usize>,
    pub action_index: Option<usize>,
}

impl RequestValidationError {
    fn request(message: impl Into<String>) -> Self {
        Self {
            code: InputErrorCode::InvalidRequest,
            message: message.into(),
            tick_index: None,
            action_index: None,
        }
    }

    fn tick(tick_index: usize, message: impl Into<String>) -> Self {
        Self {
            code: InputErrorCode::InvalidRequest,
            message: message.into(),
            tick_index: Some(tick_index),
            action_index: None,
        }
    }

    fn action(tick_index: usize, action_index: usize, message: impl Into<String>) -> Self {
        Self {
            code: InputErrorCode::InvalidRequest,
            message: message.into(),
            tick_index: Some(tick_index),
            action_index: Some(action_index),
        }
    }

    fn version_mismatch() -> Self {
        Self {
            code: InputErrorCode::VersionMismatch,
            message: format!("expected protocol version {PROTOCOL_VERSION}"),
            tick_index: None,
            action_index: None,
        }
    }
}

fn safe_non_negative(value: u64) -> bool {
    value <= MAX_SAFE_INTEGER
}

impl PointerProgramRequest {
    pub fn validate(&self) -> Result<(), RequestValidationError> {
        self.validate_with_completion(true)
    }

    pub fn validate_held(&self) -> Result<(), RequestValidationError> {
        self.validate_with_completion(false)
    }

    fn validate_with_completion(
        &self,
        require_released: bool,
    ) -> Result<(), RequestValidationError> {
        if self.protocol_version != PROTOCOL_VERSION {
            return Err(RequestValidationError::version_mismatch());
        }
        if self.program_id.trim().is_empty() {
            return Err(RequestValidationError::request(
                "programId must be a non-whitespace string",
            ));
        }
        if self.ticks.is_empty() {
            return Err(RequestValidationError::request(
                "ticks must contain at least one tick",
            ));
        }

        let mut action_count = 0;
        let mut pressed_buttons = HashSet::new();
        let mut pressed_modifiers = HashSet::new();
        let mut pressed_keys = HashSet::new();
        for (tick_index, tick) in self.ticks.iter().enumerate() {
            if !safe_non_negative(tick.duration_ms) {
                return Err(RequestValidationError::tick(
                    tick_index,
                    "durationMs must be a non-negative safe integer",
                ));
            }
            if tick.actions.len() > 1 {
                return Err(RequestValidationError::tick(
                    tick_index,
                    "a tick may contain at most one native input action",
                ));
            }
            if tick.actions.is_empty() && tick.duration_ms == 0 {
                return Err(RequestValidationError::tick(
                    tick_index,
                    "an actionless tick requires a positive duration",
                ));
            }

            for (action_index, action) in tick.actions.iter().enumerate() {
                action_count += 1;
                match action {
                    PointerAction::PointerMove { x, y } => {
                        if !safe_non_negative(*x) || !safe_non_negative(*y) {
                            return Err(RequestValidationError::action(
                                tick_index,
                                action_index,
                                "pointer coordinates must be non-negative safe integers",
                            ));
                        }
                    }
                    PointerAction::Scroll {
                        x,
                        y,
                        delta_x,
                        delta_y,
                    } => {
                        if !safe_non_negative(*x) || !safe_non_negative(*y) {
                            return Err(RequestValidationError::action(
                                tick_index,
                                action_index,
                                "scroll coordinates must be non-negative safe integers",
                            ));
                        }
                        if (*delta_x == 0 && *delta_y == 0)
                            || *delta_x == i32::MIN
                            || *delta_y == i32::MIN
                        {
                            return Err(RequestValidationError::action(
                                tick_index,
                                action_index,
                                "scroll requires a nonzero, invertible signed 32-bit delta",
                            ));
                        }
                    }
                    PointerAction::PointerDown { button } => {
                        if !pressed_buttons.insert(*button) {
                            return Err(RequestValidationError::action(
                                tick_index,
                                action_index,
                                format!("{button:?} is already pressed"),
                            ));
                        }
                    }
                    PointerAction::PointerUp { button } => {
                        if !pressed_buttons.remove(button) {
                            return Err(RequestValidationError::action(
                                tick_index,
                                action_index,
                                format!("{button:?} is not pressed"),
                            ));
                        }
                    }
                    PointerAction::ModifierDown { modifier } => {
                        if !pressed_modifiers.insert(*modifier) {
                            return Err(RequestValidationError::action(
                                tick_index,
                                action_index,
                                format!("{modifier:?} is already pressed"),
                            ));
                        }
                    }
                    PointerAction::ModifierUp { modifier } => {
                        if !pressed_modifiers.remove(modifier) {
                            return Err(RequestValidationError::action(
                                tick_index,
                                action_index,
                                format!("{modifier:?} is not pressed"),
                            ));
                        }
                    }
                    PointerAction::KeyDown { key } => {
                        if !pressed_keys.insert(*key) {
                            return Err(RequestValidationError::action(
                                tick_index,
                                action_index,
                                format!("{key:?} is already pressed"),
                            ));
                        }
                    }
                    PointerAction::KeyUp { key } => {
                        if !pressed_keys.remove(key) {
                            return Err(RequestValidationError::action(
                                tick_index,
                                action_index,
                                format!("{key:?} is not pressed"),
                            ));
                        }
                    }
                }
            }
        }

        if action_count == 0 {
            return Err(RequestValidationError::request(
                "ticks must contain at least one native input action",
            ));
        }
        if require_released {
            if let Some(button) = pressed_buttons.iter().next() {
                return Err(RequestValidationError::request(format!(
                    "{button:?} remains pressed at program end"
                )));
            }
            if let Some(modifier) = pressed_modifiers.iter().next() {
                return Err(RequestValidationError::request(format!(
                    "{modifier:?} remains pressed at program end"
                )));
            }
            if let Some(key) = pressed_keys.iter().next() {
                return Err(RequestValidationError::request(format!(
                    "{key:?} remains pressed at program end"
                )));
            }
        }
        Ok(())
    }
}

pub fn parse_request(
    value: serde_json::Value,
) -> Result<PointerProgramRequest, RequestValidationError> {
    let request: PointerProgramRequest = serde_json::from_value(value).map_err(|error| {
        RequestValidationError::request(format!("request shape is invalid: {error}"))
    })?;
    request.validate()?;
    Ok(request)
}

pub fn parse_held_request(
    value: serde_json::Value,
) -> Result<PointerProgramRequest, RequestValidationError> {
    let request: PointerProgramRequest = serde_json::from_value(value).map_err(|error| {
        RequestValidationError::request(format!("request shape is invalid: {error}"))
    })?;
    request.validate_held()?;
    Ok(request)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputCapabilities {
    pub protocol_version: u8,
    pub platform: &'static str,
    pub supported_coordinate_spaces: [&'static str; 2],
    pub supported_devices: [&'static str; 4],
    pub scroll_delta_range: [i32; 2],
}

impl Default for InputCapabilities {
    fn default() -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION,
            platform: "macos",
            supported_coordinate_spaces: ["viewport-css-pixels", "screen-points"],
            supported_devices: ["pointer", "modifier-state", "physical-key", "scroll-wheel"],
            scroll_delta_range: [-i32::MAX, i32::MAX],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PointerPosition {
    pub x: u64,
    pub y: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PointerState {
    pub position: Option<PointerPosition>,
    pub pressed_buttons: Vec<PointerButton>,
    pub pressed_modifiers: Vec<Modifier>,
    pub pressed_keys: Vec<PhysicalKey>,
}

impl PointerState {
    pub fn cleared() -> Self {
        Self {
            position: None,
            pressed_buttons: Vec::new(),
            pressed_modifiers: Vec::new(),
            pressed_keys: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClearedPointerState {
    pub position: (),
    pub pressed_buttons: [PointerButton; 0],
    pub pressed_modifiers: [Modifier; 0],
    pub pressed_keys: [PhysicalKey; 0],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum InputCommand {
    Capabilities,
    Perform,
    ReleaseAll,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum InputErrorCode {
    VersionMismatch,
    UnsupportedCapability,
    InvalidRequest,
    ViewportOutOfBounds,
    MissingWebview,
    NativeDispatchFailed,
    CleanupFailed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputError {
    pub status: &'static str,
    pub protocol_version: u8,
    pub command: InputCommand,
    pub code: InputErrorCode,
    pub message: String,
    pub program_id: Option<String>,
    pub tick_index: Option<usize>,
    pub action_index: Option<usize>,
    pub platform_reason: Option<String>,
    pub executed_event_count: u64,
    pub elapsed_duration_ms: u64,
    pub final_pointer_state: PointerState,
}

impl InputError {
    pub fn from_validation(program_id: Option<String>, error: RequestValidationError) -> Self {
        Self {
            status: "error",
            protocol_version: PROTOCOL_VERSION,
            command: InputCommand::Perform,
            code: error.code,
            message: error.message,
            program_id,
            tick_index: error.tick_index,
            action_index: error.action_index,
            platform_reason: None,
            executed_event_count: 0,
            elapsed_duration_ms: 0,
            final_pointer_state: PointerState::cleared(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerformSuccess {
    pub status: &'static str,
    pub protocol_version: u8,
    pub command: InputCommand,
    pub program_id: String,
    pub executed_event_count: u64,
    pub elapsed_duration_ms: u64,
    pub final_pointer_state: PointerState,
    pub native_dispatch_log: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseSuccess {
    pub status: &'static str,
    pub protocol_version: u8,
    pub command: InputCommand,
    pub executed_event_count: u64,
    pub elapsed_duration_ms: u64,
    pub final_pointer_state: ClearedPointerState,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn valid_request() -> Value {
        json!({
            "protocolVersion": 5,
            "coordinateSpace": "viewport-css-pixels",
            "programId": "create-rectangle",
            "ticks": [
                {
                    "durationMs": 120,
                    "actions": [{ "type": "pointerMove", "x": 120, "y": 80 }]
                },
                {
                    "durationMs": 0,
                    "actions": [{ "type": "pointerDown", "button": "primary" }]
                },
                {
                    "durationMs": 40,
                    "actions": []
                },
                {
                    "durationMs": 0,
                    "actions": [{ "type": "pointerUp", "button": "primary" }]
                }
            ]
        })
    }

    #[test]
    fn mirrors_the_exact_typescript_request_shape() {
        let parsed = parse_request(valid_request()).expect("valid request");
        assert_eq!(serde_json::to_value(parsed).unwrap(), valid_request());
    }

    #[test]
    fn accepts_exact_modifier_state_transitions_around_pointer_actions() {
        let request = json!({
            "protocolVersion": 5,
            "coordinateSpace": "screen-points",
            "programId": "shift-drag",
            "ticks": [
                {
                    "durationMs": 0,
                    "actions": [{ "type": "modifierDown", "modifier": "shift" }]
                },
                {
                    "durationMs": 0,
                    "actions": [{ "type": "pointerMove", "x": 10, "y": 20 }]
                },
                {
                    "durationMs": 0,
                    "actions": [{ "type": "modifierUp", "modifier": "shift" }]
                }
            ]
        });

        let parsed = parse_request(request.clone()).expect("valid modifier request");
        assert_eq!(serde_json::to_value(parsed).unwrap(), request);
    }

    #[test]
    fn accepts_balanced_escape_transitions_inside_a_pointer_program() {
        let request = json!({
            "protocolVersion": 5,
            "coordinateSpace": "viewport-css-pixels",
            "programId": "drag-and-cancel",
            "ticks": [
                {
                    "durationMs": 0,
                    "actions": [{ "type": "pointerMove", "x": 10, "y": 20 }]
                },
                {
                    "durationMs": 0,
                    "actions": [{ "type": "keyDown", "key": "escape" }]
                },
                {
                    "durationMs": 0,
                    "actions": [{ "type": "keyUp", "key": "escape" }]
                }
            ]
        });

        let parsed = parse_request(request.clone()).expect("valid Escape request");
        assert_eq!(serde_json::to_value(parsed).unwrap(), request);
    }

    #[test]
    fn accepts_a_balanced_keyboard_only_undo_chord() {
        let request = json!({
            "protocolVersion": PROTOCOL_VERSION,
            "coordinateSpace": "viewport-css-pixels",
            "programId": "native-undo",
            "ticks": [
                { "durationMs": 0, "actions": [{ "type": "modifierDown", "modifier": "meta" }] },
                { "durationMs": 0, "actions": [{ "type": "keyDown", "key": "z" }] },
                { "durationMs": 0, "actions": [{ "type": "keyUp", "key": "z" }] },
                { "durationMs": 0, "actions": [{ "type": "modifierUp", "modifier": "meta" }] }
            ]
        });
        let parsed = parse_request(request.clone()).expect("valid native Undo chord");
        assert_eq!(serde_json::to_value(parsed).unwrap(), request);
    }

    #[test]
    fn accepts_a_balanced_keyboard_only_cut_chord() {
        let request = json!({
            "protocolVersion": 5,
            "coordinateSpace": "viewport-css-pixels",
            "programId": "clipboard-cut",
            "ticks": [
                {
                    "durationMs": 0,
                    "actions": [{ "type": "modifierDown", "modifier": "meta" }]
                },
                {
                    "durationMs": 0,
                    "actions": [{ "type": "keyDown", "key": "x" }]
                },
                {
                    "durationMs": 0,
                    "actions": [{ "type": "keyUp", "key": "x" }]
                },
                {
                    "durationMs": 0,
                    "actions": [{ "type": "modifierUp", "modifier": "meta" }]
                }
            ]
        });

        let parsed = parse_request(request.clone()).expect("valid clipboard chord");
        assert_eq!(serde_json::to_value(parsed).unwrap(), request);
    }

    #[test]
    fn rejects_unknown_fields_at_every_request_boundary() {
        let mut root = valid_request();
        root["requiredCapabilities"] = json!(["pointer"]);
        assert!(parse_request(root).is_err());

        let mut tick = valid_request();
        tick["ticks"][0]["extra"] = json!(true);
        assert!(parse_request(tick).is_err());

        let mut action = valid_request();
        action["ticks"][0]["actions"][0]["button"] = json!("primary");
        assert!(parse_request(action).is_err());
    }

    #[test]
    fn rejects_invalid_versions_ids_and_tick_shapes() {
        let invalid = [
            json!(null),
            json!([]),
            json!({}),
            json!({ "protocolVersion": 5, "programId": "program", "ticks": [] }),
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": " ",
                "ticks": []
            }),
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": []
            }),
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [{ "durationMs": 0, "actions": [] }]
            }),
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [{ "durationMs": 1, "actions": [] }]
            }),
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [{
                    "durationMs": 0,
                    "actions": [
                        { "type": "pointerMove", "x": 1, "y": 1 },
                        { "type": "pointerMove", "x": 2, "y": 2 }
                    ]
                }]
            }),
        ];
        for candidate in invalid {
            let description = candidate.to_string();
            assert!(parse_request(candidate).is_err(), "{description}");
        }
    }

    #[test]
    fn rejects_values_outside_the_javascript_safe_integer_range() {
        for candidate in [
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [{
                    "durationMs": 9_007_199_254_740_992_u64,
                    "actions": [{ "type": "pointerMove", "x": 0, "y": 0 }]
                }]
            }),
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [{
                    "durationMs": 0,
                    "actions": [{
                        "type": "pointerMove",
                        "x": 9_007_199_254_740_992_u64,
                        "y": 0
                    }]
                }]
            }),
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [{
                    "durationMs": -1,
                    "actions": [{ "type": "pointerMove", "x": 0, "y": 0 }]
                }]
            }),
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [{
                    "durationMs": 1.5,
                    "actions": [{ "type": "pointerMove", "x": 0, "y": 0 }]
                }]
            }),
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [{
                    "durationMs": 0,
                    "actions": [{ "type": "pointerMove", "x": -1, "y": 0 }]
                }]
            }),
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [{
                    "durationMs": 0,
                    "actions": [{ "type": "pointerMove", "x": 1.25, "y": 0 }]
                }]
            }),
        ] {
            assert!(parse_request(candidate).is_err());
        }
    }

    #[test]
    fn rejects_incomplete_scroll_actions_and_unknown_button_names() {
        for candidate in [
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [{
                    "durationMs": 0,
                    "actions": [{ "type": "scroll", "deltaY": 20 }]
                }]
            }),
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [{
                    "durationMs": 0,
                    "actions": [{ "type": "pointerDown", "button": "left" }]
                }]
            }),
        ] {
            assert!(parse_request(candidate).is_err());
        }
    }

    #[test]
    fn validates_physical_scroll_payload_limits_without_silent_coercion() {
        for action in [
            json!({"type": "scroll", "x": 956, "y": 343, "deltaX": 0, "deltaY": 0}),
            json!({"type": "scroll", "x": -1, "y": 343, "deltaX": 60, "deltaY": -80}),
            json!({"type": "scroll", "x": 956, "y": 343, "deltaX": 9007199254740992_i64, "deltaY": -80}),
            json!({"type": "scroll", "x": 956, "y": 343, "deltaX": -9007199254740992_i64, "deltaY": -80}),
            json!({"type": "scroll", "x": 956, "y": 343, "deltaX": -2147483648_i64, "deltaY": -80}),
            json!({"type": "scroll", "x": 956, "y": 343, "deltaX": 0.5, "deltaY": -80}),
            json!({"type": "scroll", "x": 956, "y": 343, "deltaX": 60, "deltaY": -80, "ctrlKey": true}),
        ] {
            assert!(parse_request(json!({
                "protocolVersion": PROTOCOL_VERSION,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "invalid-scroll",
                "ticks": [{"durationMs": 100, "actions": [action]}]
            }))
            .is_err());
        }
    }

    #[test]
    fn validates_balanced_pointer_transitions() {
        for candidate in [
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [{
                    "durationMs": 0,
                    "actions": [{ "type": "pointerUp", "button": "primary" }]
                }]
            }),
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [
                    {
                        "durationMs": 0,
                        "actions": [{ "type": "pointerDown", "button": "primary" }]
                    },
                    {
                        "durationMs": 0,
                        "actions": [{ "type": "pointerDown", "button": "primary" }]
                    }
                ]
            }),
            json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "program",
                "ticks": [{
                    "durationMs": 0,
                    "actions": [{ "type": "pointerDown", "button": "primary" }]
                }]
            }),
        ] {
            assert!(parse_request(candidate).is_err());
        }
    }

    #[test]
    fn release_success_has_the_exact_cleared_state() {
        let release = ReleaseSuccess {
            status: "success",
            protocol_version: PROTOCOL_VERSION,
            command: InputCommand::ReleaseAll,
            executed_event_count: 0,
            elapsed_duration_ms: 0,
            final_pointer_state: ClearedPointerState::default(),
        };
        assert_eq!(
            serde_json::to_value(release).unwrap(),
            json!({
                "status": "success",
                "protocolVersion": 5,
                "command": "release_all",
                "executedEventCount": 0,
                "elapsedDurationMs": 0,
                "finalPointerState": {
                    "position": null,
                    "pressedButtons": [],
                    "pressedModifiers": [],
                    "pressedKeys": []
                }
            })
        );
    }

    #[test]
    fn serializes_the_stable_error_vocabulary() {
        let codes = [
            InputErrorCode::VersionMismatch,
            InputErrorCode::UnsupportedCapability,
            InputErrorCode::InvalidRequest,
            InputErrorCode::ViewportOutOfBounds,
            InputErrorCode::MissingWebview,
            InputErrorCode::NativeDispatchFailed,
            InputErrorCode::CleanupFailed,
        ];
        assert_eq!(
            serde_json::to_value(codes).unwrap(),
            json!([
                "version-mismatch",
                "unsupported-capability",
                "invalid-request",
                "viewport-out-of-bounds",
                "missing-webview",
                "native-dispatch-failed",
                "cleanup-failed"
            ])
        );
    }

    #[test]
    fn distinguishes_version_mismatch_from_other_invalid_requests() {
        let mismatch = parse_request(json!({
            "protocolVersion": 2,
            "coordinateSpace": "viewport-css-pixels",
            "programId": "program",
            "ticks": [{
                "durationMs": 0,
                "actions": [{ "type": "pointerMove", "x": 0, "y": 0 }]
            }]
        }))
        .unwrap_err();
        assert_eq!(mismatch.code, InputErrorCode::VersionMismatch);

        let invalid = parse_request(json!({
            "protocolVersion": 5,
            "coordinateSpace": "viewport-css-pixels",
            "programId": "program",
            "ticks": [{
                "durationMs": 0,
                "actions": [{ "type": "pointerMove", "x": -1, "y": 0 }]
            }]
        }))
        .unwrap_err();
        assert_eq!(invalid.code, InputErrorCode::InvalidRequest);
    }
}
