use crate::{
    macos,
    protocol::{
        ClearedPointerState, InputCommand, InputError, PerformSuccess, PointerProgramRequest,
        ReleaseSuccess, PROTOCOL_VERSION,
    },
};

pub(crate) fn perform(request: PointerProgramRequest) -> Result<PerformSuccess, Box<InputError>> {
    Err(Box::new(macos::native_dispatch_not_implemented(&request)))
}

pub(crate) fn release_all() -> ReleaseSuccess {
    ReleaseSuccess {
        status: "success",
        protocol_version: PROTOCOL_VERSION,
        command: InputCommand::ReleaseAll,
        executed_event_count: 0,
        elapsed_duration_ms: 0,
        final_pointer_state: ClearedPointerState::default(),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::protocol::{parse_request, InputErrorCode, PointerState};

    #[test]
    fn shell_perform_returns_the_stable_not_implemented_error() {
        let request = parse_request(json!({
            "protocolVersion": 1,
            "programId": "shell-program",
            "ticks": [{
                "durationMs": 0,
                "actions": [{ "type": "pointerMove", "x": 10, "y": 20 }]
            }]
        }))
        .unwrap();

        let error = perform(request).unwrap_err();
        assert_eq!(error.command, InputCommand::Perform);
        assert_eq!(error.code, InputErrorCode::NativeDispatchFailed);
        assert_eq!(error.program_id.as_deref(), Some("shell-program"));
        assert!(error.platform_reason.is_some());
        assert_eq!(error.final_pointer_state, PointerState::cleared());
    }

    #[test]
    fn shell_release_is_exactly_cleared() {
        assert_eq!(
            release_all().final_pointer_state,
            ClearedPointerState::default()
        );
    }
}
