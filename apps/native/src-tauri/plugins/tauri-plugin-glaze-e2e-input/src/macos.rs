use crate::protocol::{
    InputCommand, InputError, InputErrorCode, PointerProgramRequest, PointerState, PROTOCOL_VERSION,
};

pub(crate) fn native_dispatch_not_implemented(request: &PointerProgramRequest) -> InputError {
    InputError {
        status: "error",
        protocol_version: PROTOCOL_VERSION,
        command: InputCommand::Perform,
        code: InputErrorCode::NativeDispatchFailed,
        message: "native pointer dispatch is not implemented in the plugin shell".to_owned(),
        program_id: Some(request.program_id.clone()),
        tick_index: None,
        action_index: None,
        platform_reason: Some("Task 8 owns scheduling and Task 10 owns AppKit delivery".to_owned()),
        executed_event_count: 0,
        elapsed_duration_ms: 0,
        final_pointer_state: PointerState::cleared(),
    }
}
