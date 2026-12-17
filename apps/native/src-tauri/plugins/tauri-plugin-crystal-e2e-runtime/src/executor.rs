use std::{future::Future, sync::Arc, time::Duration};

use tauri::async_runtime::Mutex;

use crate::protocol::{
    ClearedPointerState, CoordinateSpace, InputCommand, InputError, InputErrorCode, Modifier,
    PerformSuccess, PhysicalKey, PointerAction, PointerButton, PointerPosition,
    PointerProgramRequest, PointerState, PointerTick, ReleaseSuccess, PROTOCOL_VERSION,
};

const SAMPLE_CADENCE: Duration = Duration::from_millis(8);

pub(crate) trait Clock: Send + Sync {
    fn now(&self) -> Duration;

    fn wait_until(&self, deadline: Duration) -> impl Future<Output = ()> + Send;
}

pub(crate) trait EventSink: Send + Sync {
    fn emit(
        &self,
        event: NativePointerEvent,
    ) -> impl Future<Output = Result<(), InputError>> + Send;

    fn emit_key(
        &self,
        event: NativeKeyEvent,
    ) -> impl Future<Output = Result<(), InputError>> + Send;

    // The protocol counts pointer and physical key events separately from
    // modifier state. WebKit also needs the transitions at a stationary cursor.
    fn modifiers_changed(
        &self,
        changed: Modifier,
        pressed: Vec<Modifier>,
    ) -> impl Future<Output = Result<(), InputError>> + Send;

    fn reset_diagnostics(&self) {}

    fn take_diagnostics(&self) -> Vec<String> {
        Vec::new()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum NativeKeyPhase {
    Down,
    Up,
}

impl NativeKeyPhase {
    fn diagnostic_name(self) -> &'static str {
        match self {
            Self::Down => "key-down",
            Self::Up => "key-up",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct NativeKeyEvent {
    pub program_id: Option<String>,
    pub tick_index: Option<usize>,
    pub action_index: Option<usize>,
    pub dispatch_phase: NativeDispatchPhase,
    pub phase: NativeKeyPhase,
    pub key: PhysicalKey,
    pub pressed_buttons: Vec<PointerButton>,
    pub pressed_modifiers: Vec<Modifier>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum NativePointerPhase {
    Move,
    Scroll { delta_x: i32, delta_y: i32 },
    Drag,
    Down,
    Up,
}

impl NativePointerPhase {
    fn diagnostic_name(self) -> &'static str {
        match self {
            Self::Move => "move",
            Self::Scroll { .. } => "scroll",
            Self::Drag => "drag",
            Self::Down => "down",
            Self::Up => "up",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum NativeDispatchPhase {
    Program,
    Cleanup,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct NativePointerEvent {
    pub program_id: Option<String>,
    pub tick_index: Option<usize>,
    pub action_index: Option<usize>,
    pub dispatch_phase: NativeDispatchPhase,
    pub coordinate_space: CoordinateSpace,
    pub phase: NativePointerPhase,
    pub position: PointerPosition,
    pub button: Option<PointerButton>,
    pub pressed_buttons: Vec<PointerButton>,
    pub pressed_modifiers: Vec<Modifier>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ExecutionCursor {
    program_id: String,
    tick_index: usize,
    action_index: Option<usize>,
}

#[derive(Debug, Default)]
struct ExecutorState {
    coordinate_space: Option<CoordinateSpace>,
    position: Option<PointerPosition>,
    pressed_buttons: Vec<PointerButton>,
    pressed_modifiers: Vec<Modifier>,
    pressed_keys: Vec<PhysicalKey>,
    active: Option<ExecutionCursor>,
}

impl ExecutorState {
    fn pointer_state(&self) -> PointerState {
        PointerState {
            position: self.position.clone(),
            pressed_buttons: self.pressed_buttons.clone(),
            pressed_modifiers: self.pressed_modifiers.clone(),
            pressed_keys: self.pressed_keys.clone(),
        }
    }

    fn program_event(
        &self,
        phase: NativePointerPhase,
        position: PointerPosition,
        button: Option<PointerButton>,
        pressed_buttons: Vec<PointerButton>,
    ) -> NativePointerEvent {
        let cursor = self
            .active
            .as_ref()
            .expect("program event requires an active execution cursor");
        NativePointerEvent {
            program_id: Some(cursor.program_id.clone()),
            tick_index: Some(cursor.tick_index),
            action_index: cursor.action_index,
            dispatch_phase: NativeDispatchPhase::Program,
            coordinate_space: self
                .coordinate_space
                .expect("program event requires a coordinate space"),
            phase,
            position,
            button,
            pressed_buttons,
            pressed_modifiers: self.pressed_modifiers.clone(),
        }
    }

    fn program_key_event(&self, phase: NativeKeyPhase, key: PhysicalKey) -> NativeKeyEvent {
        let cursor = self
            .active
            .as_ref()
            .expect("program key event requires an active execution cursor");
        NativeKeyEvent {
            program_id: Some(cursor.program_id.clone()),
            tick_index: Some(cursor.tick_index),
            action_index: cursor.action_index,
            dispatch_phase: NativeDispatchPhase::Program,
            phase,
            key,
            pressed_buttons: self.pressed_buttons.clone(),
            pressed_modifiers: self.pressed_modifiers.clone(),
        }
    }
}

#[derive(Debug)]
struct DispatchFailure {
    error: InputError,
    tick_index: usize,
    action_index: usize,
    phase: &'static str,
}

pub(crate) struct SequenceExecutor<C, S> {
    clock: Arc<C>,
    sink: Arc<S>,
    state: Mutex<ExecutorState>,
}

impl<C, S> SequenceExecutor<C, S>
where
    C: Clock,
    S: EventSink,
{
    pub(crate) fn new(clock: Arc<C>, sink: Arc<S>) -> Self {
        Self {
            clock,
            sink,
            state: Mutex::new(ExecutorState::default()),
        }
    }

    pub(crate) async fn perform(
        &self,
        request: PointerProgramRequest,
    ) -> Result<PerformSuccess, InputError> {
        if let Err(validation) = request.validate() {
            return Err(InputError::from_validation(
                Some(request.program_id),
                validation,
            ));
        }

        self.perform_validated(request).await
    }

    pub(crate) async fn begin_held(
        &self,
        request: PointerProgramRequest,
    ) -> Result<PerformSuccess, InputError> {
        if let Err(validation) = request.validate_held() {
            return Err(InputError::from_validation(
                Some(request.program_id),
                validation,
            ));
        }

        self.perform_validated(request).await
    }

    async fn perform_validated(
        &self,
        request: PointerProgramRequest,
    ) -> Result<PerformSuccess, InputError> {
        self.sink.reset_diagnostics();
        let mut state = self.state.lock().await;
        state.coordinate_space = Some(request.coordinate_space);
        let started_at = self.clock.now();
        let mut executed_event_count = 0_u64;

        for (tick_index, tick) in request.ticks.iter().enumerate() {
            state.active = Some(ExecutionCursor {
                program_id: request.program_id.clone(),
                tick_index,
                action_index: (!tick.actions.is_empty()).then_some(0),
            });
            if let Err(failure) = self
                .execute_tick(&mut state, tick, tick_index, &mut executed_event_count)
                .await
            {
                let cleanup_failure = self
                    .cleanup_state(
                        &mut state,
                        Some(&request.program_id),
                        &mut executed_event_count,
                    )
                    .await;
                let elapsed = elapsed_ms(started_at, self.clock.now());
                let final_pointer_state = state.pointer_state();
                return Err(perform_error(
                    failure,
                    &request.program_id,
                    cleanup_failure,
                    executed_event_count,
                    elapsed,
                    final_pointer_state,
                ));
            }
        }

        state.active = None;
        Ok(PerformSuccess {
            status: "success",
            protocol_version: PROTOCOL_VERSION,
            command: InputCommand::Perform,
            program_id: request.program_id,
            executed_event_count,
            elapsed_duration_ms: elapsed_ms(started_at, self.clock.now()),
            final_pointer_state: state.pointer_state(),
            native_dispatch_log: self.sink.take_diagnostics(),
        })
    }

    pub(crate) async fn release_all(&self) -> Result<ReleaseSuccess, InputError> {
        let mut state = self.state.lock().await;
        let started_at = self.clock.now();
        let mut executed_event_count = 0_u64;
        let cleanup_failure = self
            .cleanup_state(&mut state, None, &mut executed_event_count)
            .await;
        let elapsed_duration_ms = elapsed_ms(started_at, self.clock.now());

        if let Some(reason) = cleanup_failure {
            let final_pointer_state = state.pointer_state();
            return Err(InputError {
                status: "error",
                protocol_version: PROTOCOL_VERSION,
                command: InputCommand::ReleaseAll,
                code: InputErrorCode::CleanupFailed,
                message: "native pointer cleanup failed".to_owned(),
                program_id: None,
                tick_index: None,
                action_index: None,
                platform_reason: Some(format!("nativePhase=up; cleanupFailure={reason:?}")),
                executed_event_count,
                elapsed_duration_ms,
                final_pointer_state,
            });
        }

        Ok(ReleaseSuccess {
            status: "success",
            protocol_version: PROTOCOL_VERSION,
            command: InputCommand::ReleaseAll,
            executed_event_count,
            elapsed_duration_ms,
            final_pointer_state: ClearedPointerState::default(),
        })
    }

    async fn execute_tick(
        &self,
        state: &mut ExecutorState,
        tick: &PointerTick,
        tick_index: usize,
        executed_event_count: &mut u64,
    ) -> Result<(), DispatchFailure> {
        let tick_started_at = self.clock.now();
        let deadline = tick_started_at
            .checked_add(Duration::from_millis(tick.duration_ms))
            .expect("validated input duration fits monotonic time");

        let Some(action) = tick.actions.first() else {
            self.wait_if_needed(deadline).await;
            return Ok(());
        };

        match action {
            PointerAction::PointerMove { x, y } => {
                self.execute_move(
                    state,
                    tick_index,
                    tick.duration_ms,
                    deadline,
                    PointerPosition { x: *x, y: *y },
                    executed_event_count,
                )
                .await?;
            }
            PointerAction::Scroll {
                x,
                y,
                delta_x,
                delta_y,
            } => {
                let phase = NativePointerPhase::Scroll {
                    delta_x: *delta_x,
                    delta_y: *delta_y,
                };
                let event = state.program_event(
                    phase,
                    PointerPosition { x: *x, y: *y },
                    None,
                    state.pressed_buttons.clone(),
                );
                self.emit(event, tick_index, phase, executed_event_count)
                    .await?;
                self.wait_if_needed(deadline).await;
            }
            PointerAction::PointerDown { button } => {
                let position = state.position.clone().ok_or_else(|| DispatchFailure {
                    error: local_dispatch_error("pointer position is not initialized"),
                    tick_index,
                    action_index: 0,
                    phase: NativePointerPhase::Down.diagnostic_name(),
                })?;
                state.pressed_buttons.push(*button);
                let event = state.program_event(
                    NativePointerPhase::Down,
                    position,
                    Some(*button),
                    state.pressed_buttons.clone(),
                );
                self.emit(
                    event,
                    tick_index,
                    NativePointerPhase::Down,
                    executed_event_count,
                )
                .await?;
                self.wait_if_needed(deadline).await;
            }
            PointerAction::PointerUp { button } => {
                let position = state.position.clone().ok_or_else(|| DispatchFailure {
                    error: local_dispatch_error("pointer position is not initialized"),
                    tick_index,
                    action_index: 0,
                    phase: NativePointerPhase::Up.diagnostic_name(),
                })?;
                let mut released_state = state.pressed_buttons.clone();
                let held_index = released_state
                    .iter()
                    .position(|held| held == button)
                    .expect("validated pointer up has a matching pointer down");
                released_state.remove(held_index);
                let event = state.program_event(
                    NativePointerPhase::Up,
                    position,
                    Some(*button),
                    released_state.clone(),
                );
                self.emit(
                    event,
                    tick_index,
                    NativePointerPhase::Up,
                    executed_event_count,
                )
                .await?;
                state.pressed_buttons = released_state;
                self.wait_if_needed(deadline).await;
            }
            PointerAction::ModifierDown { modifier } => {
                state.pressed_modifiers.push(*modifier);
                self.sink
                    .modifiers_changed(*modifier, state.pressed_modifiers.clone())
                    .await
                    .map_err(|error| DispatchFailure {
                        error,
                        tick_index,
                        action_index: 0,
                        phase: "modifier-down",
                    })?;
                self.wait_if_needed(deadline).await;
            }
            PointerAction::ModifierUp { modifier } => {
                let held_index = state
                    .pressed_modifiers
                    .iter()
                    .position(|held| held == modifier)
                    .expect("validated modifier up has a matching modifier down");
                let mut remaining = state.pressed_modifiers.clone();
                remaining.remove(held_index);
                self.sink
                    .modifiers_changed(*modifier, remaining.clone())
                    .await
                    .map_err(|error| DispatchFailure {
                        error,
                        tick_index,
                        action_index: 0,
                        phase: "modifier-up",
                    })?;
                state.pressed_modifiers = remaining;
                self.wait_if_needed(deadline).await;
            }
            PointerAction::KeyDown { key } => {
                state.pressed_keys.push(*key);
                let event = state.program_key_event(NativeKeyPhase::Down, *key);
                self.emit_key(
                    event,
                    tick_index,
                    NativeKeyPhase::Down,
                    executed_event_count,
                )
                .await?;
                self.wait_if_needed(deadline).await;
            }
            PointerAction::KeyUp { key } => {
                let event = state.program_key_event(NativeKeyPhase::Up, *key);
                self.emit_key(event, tick_index, NativeKeyPhase::Up, executed_event_count)
                    .await?;
                let held_index = state
                    .pressed_keys
                    .iter()
                    .position(|held| held == key)
                    .expect("validated key up has a matching key down");
                state.pressed_keys.remove(held_index);
                self.wait_if_needed(deadline).await;
            }
        }
        Ok(())
    }

    async fn execute_move(
        &self,
        state: &mut ExecutorState,
        tick_index: usize,
        duration_ms: u64,
        deadline: Duration,
        target: PointerPosition,
        executed_event_count: &mut u64,
    ) -> Result<(), DispatchFailure> {
        let start = state.position.clone();
        if duration_ms > 0 {
            if let Some(start) = start {
                self.emit_timed_samples(
                    state,
                    tick_index,
                    start,
                    &target,
                    Duration::from_millis(duration_ms),
                    deadline,
                    executed_event_count,
                )
                .await?;
            } else {
                self.wait_if_needed(deadline).await;
            }
        }

        let phase = pointer_motion_phase(&state.pressed_buttons);
        let event = state.program_event(phase, target.clone(), None, state.pressed_buttons.clone());
        self.emit(event, tick_index, phase, executed_event_count)
            .await?;
        state.position = Some(target);
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn emit_timed_samples(
        &self,
        state: &mut ExecutorState,
        tick_index: usize,
        start: PointerPosition,
        target: &PointerPosition,
        duration: Duration,
        deadline: Duration,
        executed_event_count: &mut u64,
    ) -> Result<(), DispatchFailure> {
        let started_at = deadline
            .checked_sub(duration)
            .expect("deadline includes the validated movement duration");
        let mut next_sample = started_at
            .checked_add(SAMPLE_CADENCE.min(duration))
            .expect("sample deadline fits monotonic time");

        while self.clock.now() < deadline {
            self.clock.wait_until(next_sample).await;
            let now = self.clock.now();
            if now >= deadline {
                break;
            }

            let elapsed = now.saturating_sub(started_at);
            let sample = interpolate(&start, target, elapsed, duration);
            let phase = pointer_motion_phase(&state.pressed_buttons);
            let event =
                state.program_event(phase, sample.clone(), None, state.pressed_buttons.clone());
            self.emit(event, tick_index, phase, executed_event_count)
                .await?;
            state.position = Some(sample);

            next_sample = next_sample_deadline(next_sample, now, deadline);
        }
        Ok(())
    }

    async fn emit(
        &self,
        event: NativePointerEvent,
        tick_index: usize,
        phase: NativePointerPhase,
        executed_event_count: &mut u64,
    ) -> Result<(), DispatchFailure> {
        self.sink
            .emit(event)
            .await
            .map_err(|error| DispatchFailure {
                error,
                tick_index,
                action_index: 0,
                phase: phase.diagnostic_name(),
            })?;
        *executed_event_count = executed_event_count.saturating_add(1);
        Ok(())
    }

    async fn emit_key(
        &self,
        event: NativeKeyEvent,
        tick_index: usize,
        phase: NativeKeyPhase,
        executed_event_count: &mut u64,
    ) -> Result<(), DispatchFailure> {
        self.sink
            .emit_key(event)
            .await
            .map_err(|error| DispatchFailure {
                error,
                tick_index,
                action_index: 0,
                phase: phase.diagnostic_name(),
            })?;
        *executed_event_count = executed_event_count.saturating_add(1);
        Ok(())
    }

    async fn wait_if_needed(&self, deadline: Duration) {
        if self.clock.now() < deadline {
            self.clock.wait_until(deadline).await;
        }
    }

    async fn cleanup_state(
        &self,
        state: &mut ExecutorState,
        program_id: Option<&str>,
        executed_event_count: &mut u64,
    ) -> Option<String> {
        let mut first_failure = None;
        let key_release_order = state.pressed_keys.clone();
        for key in key_release_order.into_iter().rev() {
            let result = self
                .sink
                .emit_key(NativeKeyEvent {
                    program_id: program_id.map(str::to_owned),
                    tick_index: None,
                    action_index: None,
                    dispatch_phase: NativeDispatchPhase::Cleanup,
                    phase: NativeKeyPhase::Up,
                    key,
                    pressed_buttons: state.pressed_buttons.clone(),
                    pressed_modifiers: state.pressed_modifiers.clone(),
                })
                .await;
            match result {
                Ok(()) => {
                    if let Some(held_index) =
                        state.pressed_keys.iter().position(|held| *held == key)
                    {
                        state.pressed_keys.remove(held_index);
                    }
                    *executed_event_count = executed_event_count.saturating_add(1);
                }
                Err(error) => {
                    if first_failure.is_none() {
                        first_failure = Some(error_reason(&error));
                    }
                }
            }
        }
        let release_order = state.pressed_buttons.clone();
        for button in release_order.into_iter().rev() {
            let mut released_state = state.pressed_buttons.clone();
            let held_index = released_state
                .iter()
                .position(|held| *held == button)
                .expect("cleanup release order contains only held buttons");
            released_state.remove(held_index);
            let result = match state.position.clone() {
                Some(position) => {
                    let event = NativePointerEvent {
                        program_id: program_id.map(str::to_owned),
                        tick_index: None,
                        action_index: None,
                        dispatch_phase: NativeDispatchPhase::Cleanup,
                        coordinate_space: state
                            .coordinate_space
                            .expect("cleanup event requires a coordinate space"),
                        phase: NativePointerPhase::Up,
                        position,
                        button: Some(button),
                        pressed_buttons: released_state.clone(),
                        pressed_modifiers: state.pressed_modifiers.clone(),
                    };
                    self.sink.emit(event).await
                }
                None => Err(local_dispatch_error("pointer position is not initialized")),
            };
            match result {
                Ok(()) => {
                    state.pressed_buttons = released_state;
                    *executed_event_count = executed_event_count.saturating_add(1);
                }
                Err(error) => {
                    if first_failure.is_none() {
                        first_failure = Some(error_reason(&error));
                    }
                }
            }
        }
        if state.pressed_buttons.is_empty() {
            state.position = None;
            state.coordinate_space = None;
        }
        for modifier in state.pressed_modifiers.clone().into_iter().rev() {
            let mut remaining = state.pressed_modifiers.clone();
            remaining.retain(|held| *held != modifier);
            match self
                .sink
                .modifiers_changed(modifier, remaining.clone())
                .await
            {
                Ok(()) => state.pressed_modifiers = remaining,
                Err(error) => {
                    first_failure.get_or_insert_with(|| error_reason(&error));
                }
            }
        }
        state.active = None;
        first_failure
    }

    #[cfg(test)]
    async fn seed_state_for_test(
        &self,
        position: Option<PointerPosition>,
        pressed_buttons: Vec<PointerButton>,
    ) {
        let mut state = self.state.lock().await;
        state.coordinate_space = position
            .as_ref()
            .map(|_| CoordinateSpace::ViewportCssPixels);
        state.position = position;
        state.pressed_buttons = pressed_buttons;
        state.pressed_modifiers.clear();
        state.active = None;
    }
}

fn pointer_motion_phase(pressed_buttons: &[PointerButton]) -> NativePointerPhase {
    if pressed_buttons.is_empty() {
        NativePointerPhase::Move
    } else {
        NativePointerPhase::Drag
    }
}

fn interpolate(
    start: &PointerPosition,
    target: &PointerPosition,
    elapsed: Duration,
    duration: Duration,
) -> PointerPosition {
    let numerator = elapsed.as_nanos().min(duration.as_nanos());
    let denominator = duration.as_nanos();
    PointerPosition {
        x: interpolate_axis(start.x, target.x, numerator, denominator),
        y: interpolate_axis(start.y, target.y, numerator, denominator),
    }
}

fn interpolate_axis(start: u64, target: u64, numerator: u128, denominator: u128) -> u64 {
    if target >= start {
        let offset = u128::from(target - start) * numerator / denominator;
        start + u64::try_from(offset).expect("interpolated coordinate remains in u64")
    } else {
        let offset = u128::from(start - target) * numerator / denominator;
        start - u64::try_from(offset).expect("interpolated coordinate remains in u64")
    }
}

fn next_sample_deadline(current: Duration, now: Duration, deadline: Duration) -> Duration {
    let cadence_nanos = SAMPLE_CADENCE.as_nanos();
    let overdue_remainder = now.saturating_sub(current).as_nanos() % cadence_nanos;
    let until_next_nanos = cadence_nanos - overdue_remainder;
    let until_next = Duration::from_nanos(
        u64::try_from(until_next_nanos).expect("native cadence fits a u64 nanosecond duration"),
    );
    now.saturating_add(until_next).min(deadline)
}

fn elapsed_ms(started_at: Duration, finished_at: Duration) -> u64 {
    u64::try_from(finished_at.saturating_sub(started_at).as_millis()).unwrap_or(u64::MAX)
}

fn local_dispatch_error(reason: &str) -> InputError {
    InputError {
        status: "error",
        protocol_version: PROTOCOL_VERSION,
        command: InputCommand::Perform,
        code: InputErrorCode::NativeDispatchFailed,
        message: "native pointer dispatch could not be scheduled".to_owned(),
        program_id: None,
        tick_index: None,
        action_index: None,
        platform_reason: Some(reason.to_owned()),
        executed_event_count: 0,
        elapsed_duration_ms: 0,
        final_pointer_state: PointerState::cleared(),
    }
}

fn error_reason(error: &InputError) -> String {
    error
        .platform_reason
        .clone()
        .unwrap_or_else(|| error.message.clone())
}

fn perform_error(
    failure: DispatchFailure,
    program_id: &str,
    cleanup_failure: Option<String>,
    executed_event_count: u64,
    elapsed_duration_ms: u64,
    final_pointer_state: PointerState,
) -> InputError {
    let dispatch_reason = error_reason(&failure.error);
    let cleanup_evidence = cleanup_failure
        .as_ref()
        .map_or_else(|| "none".to_owned(), |reason| format!("{reason:?}"));
    InputError {
        program_id: Some(program_id.to_owned()),
        tick_index: Some(failure.tick_index),
        action_index: Some(failure.action_index),
        platform_reason: Some(format!(
            "nativePhase={}; dispatchReason={dispatch_reason:?}; cleanupFailure={cleanup_evidence}",
            failure.phase
        )),
        executed_event_count,
        elapsed_duration_ms,
        final_pointer_state,
        ..failure.error
    }
}

#[cfg(test)]
mod tests {
    use std::{
        collections::{HashMap, VecDeque},
        future::{poll_fn, Future},
        pin::pin,
        sync::{
            atomic::{AtomicBool, AtomicU64, Ordering},
            Arc, Mutex as SyncMutex,
        },
        task::{Poll, Waker},
        time::Duration,
    };

    use super::*;
    use crate::protocol::{
        InputErrorCode, PointerAction, PointerButton, PointerPosition, PointerState, PointerTick,
    };

    #[derive(Debug, Default)]
    struct FakeClock {
        now_ms: AtomicU64,
        waits: SyncMutex<Vec<Duration>>,
        jumps: SyncMutex<VecDeque<Duration>>,
    }

    impl FakeClock {
        fn with_jumps(jumps_ms: impl IntoIterator<Item = u64>) -> Self {
            Self {
                jumps: SyncMutex::new(jumps_ms.into_iter().map(Duration::from_millis).collect()),
                ..Self::default()
            }
        }

        fn advance(&self, duration: Duration) {
            self.now_ms.fetch_add(
                u64::try_from(duration.as_millis()).expect("test duration fits u64"),
                Ordering::SeqCst,
            );
        }

        fn waits(&self) -> Vec<Duration> {
            self.waits.lock().unwrap().clone()
        }
    }

    impl Clock for FakeClock {
        fn now(&self) -> Duration {
            Duration::from_millis(self.now_ms.load(Ordering::SeqCst))
        }

        async fn wait_until(&self, deadline: Duration) {
            self.waits.lock().unwrap().push(deadline);
            let jumped_to = self.jumps.lock().unwrap().pop_front();
            let reached = jumped_to.map_or(deadline, |jump| jump.max(deadline));
            self.now_ms.store(
                u64::try_from(reached.as_millis()).expect("test duration fits u64"),
                Ordering::SeqCst,
            );
        }
    }

    #[derive(Debug, Clone, PartialEq, Eq)]
    struct ObservedEvent {
        at: Duration,
        event: NativePointerEvent,
    }

    #[derive(Debug, Clone, PartialEq, Eq)]
    struct ObservedKeyEvent {
        at: Duration,
        event: NativeKeyEvent,
    }

    #[derive(Debug)]
    struct RecordingSink {
        modifiers: SyncMutex<Vec<(Modifier, Vec<Modifier>)>>,
        clock: Arc<FakeClock>,
        attempts: SyncMutex<Vec<ObservedEvent>>,
        key_attempts: SyncMutex<Vec<ObservedKeyEvent>>,
        failures: SyncMutex<HashMap<usize, &'static str>>,
        emit_cost: Duration,
        attempt_count: AtomicU64,
    }

    impl RecordingSink {
        fn new(clock: Arc<FakeClock>) -> Self {
            Self {
                modifiers: SyncMutex::new(Vec::new()),
                clock,
                attempts: SyncMutex::new(Vec::new()),
                key_attempts: SyncMutex::new(Vec::new()),
                failures: SyncMutex::new(HashMap::new()),
                emit_cost: Duration::ZERO,
                attempt_count: AtomicU64::new(0),
            }
        }

        fn with_emit_cost(clock: Arc<FakeClock>, emit_cost: Duration) -> Self {
            Self {
                emit_cost,
                ..Self::new(clock)
            }
        }

        fn fail_attempt(&self, attempt: usize, reason: &'static str) {
            self.failures.lock().unwrap().insert(attempt, reason);
        }

        fn attempts(&self) -> Vec<ObservedEvent> {
            self.attempts.lock().unwrap().clone()
        }

        fn key_attempts(&self) -> Vec<ObservedKeyEvent> {
            self.key_attempts.lock().unwrap().clone()
        }
    }

    impl EventSink for RecordingSink {
        async fn modifiers_changed(
            &self,
            changed: Modifier,
            pressed: Vec<Modifier>,
        ) -> Result<(), InputError> {
            self.modifiers.lock().unwrap().push((changed, pressed));
            Ok(())
        }

        async fn emit(&self, event: NativePointerEvent) -> Result<(), InputError> {
            let attempt =
                usize::try_from(self.attempt_count.fetch_add(1, Ordering::SeqCst)).unwrap();
            self.attempts.lock().unwrap().push(ObservedEvent {
                at: self.clock.now(),
                event,
            });
            self.clock.advance(self.emit_cost);
            match self.failures.lock().unwrap().remove(&attempt) {
                Some(reason) => Err(sink_error(reason)),
                None => Ok(()),
            }
        }

        async fn emit_key(&self, event: NativeKeyEvent) -> Result<(), InputError> {
            let attempt =
                usize::try_from(self.attempt_count.fetch_add(1, Ordering::SeqCst)).unwrap();
            self.key_attempts.lock().unwrap().push(ObservedKeyEvent {
                at: self.clock.now(),
                event,
            });
            self.clock.advance(self.emit_cost);
            match self.failures.lock().unwrap().remove(&attempt) {
                Some(reason) => Err(sink_error(reason)),
                None => Ok(()),
            }
        }
    }

    fn sink_error(reason: &str) -> InputError {
        InputError {
            status: "error",
            protocol_version: PROTOCOL_VERSION,
            command: InputCommand::Perform,
            code: InputErrorCode::NativeDispatchFailed,
            message: "event sink rejected native dispatch".to_owned(),
            program_id: None,
            tick_index: None,
            action_index: None,
            platform_reason: Some(reason.to_owned()),
            executed_event_count: 0,
            elapsed_duration_ms: 0,
            final_pointer_state: PointerState::cleared(),
        }
    }

    fn tick(duration_ms: u64, action: Option<PointerAction>) -> PointerTick {
        PointerTick {
            duration_ms,
            actions: action.into_iter().collect(),
        }
    }

    fn request(id: &str, ticks: Vec<PointerTick>) -> PointerProgramRequest {
        PointerProgramRequest {
            protocol_version: PROTOCOL_VERSION,
            coordinate_space: CoordinateSpace::ViewportCssPixels,
            program_id: id.to_owned(),
            ticks,
        }
    }

    fn position(x: u64, y: u64) -> PointerPosition {
        PointerPosition { x, y }
    }

    fn move_to(x: u64, y: u64) -> PointerAction {
        PointerAction::PointerMove { x, y }
    }

    fn down(button: PointerButton) -> PointerAction {
        PointerAction::PointerDown { button }
    }

    fn up(button: PointerButton) -> PointerAction {
        PointerAction::PointerUp { button }
    }

    fn modifier_down(modifier: Modifier) -> PointerAction {
        PointerAction::ModifierDown { modifier }
    }

    fn modifier_up(modifier: Modifier) -> PointerAction {
        PointerAction::ModifierUp { modifier }
    }

    fn key_down(key: PhysicalKey) -> PointerAction {
        PointerAction::KeyDown { key }
    }

    fn key_up(key: PhysicalKey) -> PointerAction {
        PointerAction::KeyUp { key }
    }

    fn test_executor(
        clock: Arc<FakeClock>,
        sink: Arc<RecordingSink>,
    ) -> SequenceExecutor<FakeClock, RecordingSink> {
        SequenceExecutor::new(clock, sink)
    }

    #[test]
    fn modifier_wheel_runs_in_tick_order_and_releases_its_modifiers() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));
            let request = crate::protocol::parse_request(serde_json::json!({
                "protocolVersion": PROTOCOL_VERSION,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "control-wheel",
                "ticks": [
                    {"durationMs": 0, "actions": [{"type": "modifierDown", "modifier": "control"}]},
                    {"durationMs": 100, "actions": [{"type": "scroll", "x": 956, "y": 343, "deltaX": 60, "deltaY": -80}]},
                    {"durationMs": 0, "actions": [{"type": "modifierUp", "modifier": "control"}]}
                ]
            })).unwrap();
            let result = executor.perform(request).await.unwrap();
            assert_eq!(result.executed_event_count, 1);
            assert_eq!(result.elapsed_duration_ms, 100);
            assert!(result.final_pointer_state.pressed_modifiers.is_empty());
            assert_eq!(result.final_pointer_state.position, None);
            let attempts = sink.attempts();
            assert_eq!(attempts.len(), 1);
            assert_eq!(attempts[0].at, Duration::ZERO);
            assert_eq!(attempts[0].event.position, position(956, 343));
            assert_eq!(
                attempts[0].event.phase,
                NativePointerPhase::Scroll {
                    delta_x: 60,
                    delta_y: -80
                }
            );
            assert_eq!(attempts[0].event.pressed_modifiers, vec![Modifier::Control]);
            assert_eq!(attempts[0].event.tick_index, Some(1));
            let request = crate::protocol::parse_request(serde_json::json!({
                "protocolVersion": PROTOCOL_VERSION,
                "coordinateSpace": "viewport-css-pixels",
                "programId": "plain-wheel",
                "ticks": [{"durationMs": 0, "actions": [{"type": "scroll", "x": 2, "y": 3, "deltaX": 0, "deltaY": 20}]}]
            })).unwrap();
            executor.perform(request).await.unwrap();
            assert!(sink.attempts()[1].event.pressed_modifiers.is_empty());
            assert_eq!(sink.attempts()[1].at, Duration::from_millis(100));
        });
    }

    #[test]
    fn scroll_failure_releases_held_button_and_modifiers() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            sink.fail_attempt(2, "scroll rejected");
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));
            let error = executor
                .perform(request(
                    "wheel-failure",
                    vec![
                        tick(0, Some(modifier_down(Modifier::Control))),
                        tick(0, Some(move_to(10, 20))),
                        tick(0, Some(down(PointerButton::Primary))),
                        tick(
                            100,
                            Some(PointerAction::Scroll {
                                x: 30,
                                y: 40,
                                delta_x: 60,
                                delta_y: -80,
                            }),
                        ),
                        tick(0, Some(up(PointerButton::Primary))),
                        tick(0, Some(modifier_up(Modifier::Control))),
                    ],
                ))
                .await
                .unwrap_err();
            assert_eq!(error.code, InputErrorCode::NativeDispatchFailed);
            assert_eq!(error.tick_index, Some(3));
            assert!(error.platform_reason.unwrap().contains("scroll rejected"));
            assert_eq!(error.final_pointer_state, PointerState::cleared());
            let events = sink.attempts();
            assert_eq!(events[2].event.pressed_modifiers, vec![Modifier::Control]);
            assert_eq!(events[3].event.phase, NativePointerPhase::Up);
            assert_eq!(events[3].event.dispatch_phase, NativeDispatchPhase::Cleanup);
        });
    }

    #[test]
    fn zero_duration_move_emits_the_exact_final_coordinate_once() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));

            let result = executor
                .perform(request("zero-move", vec![tick(0, Some(move_to(17, 29)))]))
                .await
                .unwrap();

            let attempts = sink.attempts();
            assert_eq!(attempts.len(), 1);
            assert_eq!(attempts[0].event.position, position(17, 29));
            assert_eq!(attempts[0].event.phase, NativePointerPhase::Move);
            assert_eq!(result.executed_event_count, 1);
            assert_eq!(result.elapsed_duration_ms, 0);
            assert!(result.native_dispatch_log.is_empty());
            assert!(clock.waits().is_empty());
        });
    }

    #[test]
    fn modifier_state_is_attached_to_every_pointer_event_and_then_released() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));

            let result = executor
                .perform(request(
                    "shift-drag",
                    vec![
                        tick(0, Some(modifier_down(Modifier::Shift))),
                        tick(0, Some(move_to(10, 20))),
                        tick(0, Some(down(PointerButton::Primary))),
                        tick(40, Some(move_to(80, 90))),
                        tick(0, Some(up(PointerButton::Primary))),
                        tick(0, Some(modifier_up(Modifier::Shift))),
                    ],
                ))
                .await
                .unwrap();

            let attempts = sink.attempts();
            assert!(!attempts.is_empty());
            assert!(attempts
                .iter()
                .all(|attempt| attempt.event.pressed_modifiers == vec![Modifier::Shift]));
            assert!(result.final_pointer_state.pressed_modifiers.is_empty());
            assert!(result.final_pointer_state.pressed_buttons.is_empty());
        });
    }

    #[test]
    fn escape_is_dispatched_while_the_pointer_button_remains_held() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));

            let result = executor
                .perform(request(
                    "drag-and-cancel",
                    vec![
                        tick(0, Some(move_to(10, 20))),
                        tick(0, Some(down(PointerButton::Primary))),
                        tick(0, Some(move_to(80, 90))),
                        tick(0, Some(key_down(PhysicalKey::Escape))),
                        tick(0, Some(key_up(PhysicalKey::Escape))),
                        tick(0, Some(up(PointerButton::Primary))),
                    ],
                ))
                .await
                .unwrap();

            let key_attempts = sink.key_attempts();
            assert_eq!(key_attempts.len(), 2);
            assert_eq!(key_attempts[0].event.phase, NativeKeyPhase::Down);
            assert_eq!(key_attempts[0].event.tick_index, Some(3));
            assert_eq!(key_attempts[1].event.phase, NativeKeyPhase::Up);
            assert_eq!(key_attempts[1].event.tick_index, Some(4));
            assert!(key_attempts.iter().all(|attempt| {
                attempt.event.key == PhysicalKey::Escape
                    && attempt.event.pressed_buttons == vec![PointerButton::Primary]
            }));
            let pointer_attempts = sink.attempts();
            assert_eq!(
                pointer_attempts.last().unwrap().event.phase,
                NativePointerPhase::Up
            );
            assert_eq!(pointer_attempts.last().unwrap().event.tick_index, Some(5));
            assert_eq!(result.executed_event_count, 6);
        });
    }

    #[test]
    fn keyboard_only_cut_chord_preserves_command_modifier_state() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));

            let result = executor
                .perform(request(
                    "clipboard-cut",
                    vec![
                        tick(0, Some(modifier_down(Modifier::Meta))),
                        tick(0, Some(key_down(PhysicalKey::X))),
                        tick(0, Some(key_up(PhysicalKey::X))),
                        tick(0, Some(modifier_up(Modifier::Meta))),
                    ],
                ))
                .await
                .unwrap();

            let key_attempts = sink.key_attempts();
            assert_eq!(key_attempts.len(), 2);
            assert!(key_attempts.iter().all(|attempt| {
                attempt.event.key == PhysicalKey::X
                    && attempt.event.pressed_modifiers == vec![Modifier::Meta]
                    && attempt.event.pressed_buttons.is_empty()
            }));
            assert_eq!(result.executed_event_count, 2);
            assert!(result.final_pointer_state.position.is_none());
            assert!(result.final_pointer_state.pressed_modifiers.is_empty());
        });
    }

    #[test]
    fn backwards_form_navigation_preserves_option_and_shift_and_releases_them() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));
            let result = executor
                .perform(request(
                    "form-navigation",
                    vec![
                        tick(0, Some(modifier_down(Modifier::Alt))),
                        tick(0, Some(modifier_down(Modifier::Shift))),
                        tick(0, Some(key_down(PhysicalKey::Tab))),
                        tick(0, Some(key_up(PhysicalKey::Tab))),
                        tick(0, Some(modifier_up(Modifier::Shift))),
                        tick(0, Some(modifier_up(Modifier::Alt))),
                    ],
                ))
                .await
                .unwrap();
            let attempts = sink.key_attempts();
            assert_eq!(attempts.len(), 2);
            assert_eq!(attempts[0].event.phase, NativeKeyPhase::Down);
            assert_eq!(attempts[1].event.phase, NativeKeyPhase::Up);
            assert!(attempts
                .iter()
                .all(|attempt| attempt.event.key == PhysicalKey::Tab
                    && attempt.event.pressed_modifiers == vec![Modifier::Alt, Modifier::Shift]));
            assert!(result.final_pointer_state.pressed_keys.is_empty());
            assert!(result.final_pointer_state.pressed_modifiers.is_empty());
        });
    }

    #[test]
    fn release_all_clears_modifier_state_even_when_no_pointer_button_is_held() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));
            {
                let mut state = executor.state.lock().await;
                state.position = Some(position(10, 20));
                state.pressed_modifiers = vec![Modifier::Alt];
            }

            let result = executor.release_all().await.unwrap();

            assert_eq!(
                *sink.modifiers.lock().unwrap(),
                vec![(Modifier::Alt, vec![])]
            );
            assert_eq!(result.executed_event_count, 0);
            assert_eq!(result.final_pointer_state, ClearedPointerState::default());
            assert!(sink.attempts().is_empty());
        });
    }

    #[test]
    fn failed_key_cleanup_reports_the_held_key_and_retries_it() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            sink.fail_attempt(0, "escape release failed");
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));
            {
                let mut state = executor.state.lock().await;
                state.pressed_keys = vec![PhysicalKey::Escape];
            }

            let error = executor.release_all().await.unwrap_err();
            assert_eq!(
                error.final_pointer_state.pressed_keys,
                vec![PhysicalKey::Escape]
            );

            let retry = executor.release_all().await.unwrap();
            assert_eq!(retry.executed_event_count, 1);
            assert_eq!(retry.final_pointer_state, ClearedPointerState::default());
            assert_eq!(
                sink.key_attempts()
                    .iter()
                    .map(|attempt| (attempt.event.phase, attempt.event.key))
                    .collect::<Vec<_>>(),
                vec![
                    (NativeKeyPhase::Up, PhysicalKey::Escape),
                    (NativeKeyPhase::Up, PhysicalKey::Escape),
                ]
            );
        });
    }

    #[test]
    fn actionless_positive_tick_waits_to_its_exact_deadline_without_an_event() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));

            let result = executor
                .perform(request(
                    "wait",
                    vec![
                        tick(0, Some(move_to(1, 2))),
                        tick(37, None),
                        tick(0, Some(move_to(3, 4))),
                    ],
                ))
                .await
                .unwrap();

            assert_eq!(clock.waits(), vec![Duration::from_millis(37)]);
            assert_eq!(sink.attempts().len(), 2);
            assert_eq!(result.elapsed_duration_ms, 37);
        });
    }

    #[test]
    fn timed_move_uses_monotonic_elapsed_time_and_always_emits_the_exact_target() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));

            executor
                .perform(request(
                    "interpolate",
                    vec![
                        tick(0, Some(move_to(0, 20))),
                        tick(25, Some(move_to(100, 70))),
                    ],
                ))
                .await
                .unwrap();

            let attempts = sink.attempts();
            let samples = &attempts[1..];
            assert!(
                samples.len() >= 2,
                "timed move needs an intermediate and an exact final sample"
            );
            for sample in &samples[..samples.len() - 1] {
                let elapsed = sample.at.as_millis();
                assert_eq!(
                    sample.event.position,
                    position(
                        u64::try_from(100_u128 * elapsed / 25).unwrap(),
                        20 + u64::try_from(50_u128 * elapsed / 25).unwrap(),
                    )
                );
            }
            assert_eq!(samples.last().unwrap().event.position, position(100, 70));
            assert_eq!(samples.last().unwrap().at, Duration::from_millis(25));
        });
    }

    #[test]
    fn interpolation_uses_wide_arithmetic_for_safe_integer_coordinates() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));
            let max_safe = 9_007_199_254_740_991;

            executor
                .perform(request(
                    "wide-interpolation",
                    vec![
                        tick(0, Some(move_to(max_safe, max_safe))),
                        tick(25, Some(move_to(0, 0))),
                    ],
                ))
                .await
                .unwrap();

            assert_eq!(
                sink.attempts().last().unwrap().event.position,
                position(0, 0)
            );
        });
    }

    #[test]
    fn delayed_clock_skips_obsolete_samples_without_extending_the_deadline() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::with_jumps([50]));
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));

            let result = executor
                .perform(request(
                    "delayed",
                    vec![
                        tick(0, Some(move_to(0, 0))),
                        tick(30, Some(move_to(90, 30))),
                    ],
                ))
                .await
                .unwrap();

            let waits = clock.waits();
            assert_eq!(waits.len(), 1);
            assert!(waits[0] <= Duration::from_millis(30));
            assert_eq!(sink.attempts().len(), 2);
            assert_eq!(
                sink.attempts().last().unwrap().event.position,
                position(90, 30)
            );
            assert_eq!(result.elapsed_duration_ms, 50);
        });
    }

    #[test]
    fn next_sample_skips_every_obsolete_deadline_for_max_safe_durations() {
        let current = Duration::from_millis(8);
        let now = Duration::from_millis(5_000_000_000_000);
        let deadline = Duration::from_millis(9_007_199_254_740_991);

        let next = next_sample_deadline(current, now, deadline);

        assert!(next > now);
        assert!(next <= deadline);
    }

    #[test]
    fn first_timed_move_waits_its_duration_then_emits_only_the_exact_target() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));

            let result = executor
                .perform(request(
                    "first-approach",
                    vec![tick(45, Some(move_to(80, 90)))],
                ))
                .await
                .unwrap();

            assert_eq!(clock.waits(), vec![Duration::from_millis(45)]);
            assert_eq!(
                sink.attempts(),
                vec![ObservedEvent {
                    at: Duration::from_millis(45),
                    event: NativePointerEvent {
                        program_id: Some("first-approach".to_owned()),
                        tick_index: Some(0),
                        action_index: Some(0),
                        dispatch_phase: NativeDispatchPhase::Program,
                        coordinate_space: CoordinateSpace::ViewportCssPixels,
                        phase: NativePointerPhase::Move,
                        position: position(80, 90),
                        button: None,
                        pressed_buttons: vec![],
                        pressed_modifiers: vec![],
                    },
                }]
            );
            assert_eq!(result.elapsed_duration_ms, 45);
        });
    }

    #[test]
    fn button_action_is_immediate_at_a_positive_duration_tick_boundary() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));

            executor
                .perform(request(
                    "button-boundary",
                    vec![
                        tick(0, Some(move_to(1, 2))),
                        tick(25, Some(down(PointerButton::Primary))),
                        tick(0, Some(up(PointerButton::Primary))),
                    ],
                ))
                .await
                .unwrap();

            let attempts = sink.attempts();
            assert_eq!(attempts[1].event.phase, NativePointerPhase::Down);
            assert_eq!(attempts[1].at, Duration::ZERO);
            assert_eq!(attempts[2].event.phase, NativePointerPhase::Up);
            assert_eq!(attempts[2].at, Duration::from_millis(25));
            assert_eq!(clock.waits(), vec![Duration::from_millis(25)]);
        });
    }

    #[test]
    fn down_drag_up_order_and_pressed_state_are_stable() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));

            executor
                .perform(request(
                    "drag",
                    vec![
                        tick(0, Some(move_to(10, 20))),
                        tick(0, Some(down(PointerButton::Primary))),
                        tick(0, Some(move_to(30, 40))),
                        tick(0, Some(up(PointerButton::Primary))),
                    ],
                ))
                .await
                .unwrap();

            let events: Vec<_> = sink
                .attempts()
                .into_iter()
                .map(|observed| observed.event)
                .collect();
            assert_eq!(
                events.iter().map(|event| event.phase).collect::<Vec<_>>(),
                vec![
                    NativePointerPhase::Move,
                    NativePointerPhase::Down,
                    NativePointerPhase::Drag,
                    NativePointerPhase::Up,
                ]
            );
            assert_eq!(events[1].button, Some(PointerButton::Primary));
            assert_eq!(events[1].pressed_buttons, vec![PointerButton::Primary]);
            assert_eq!(events[2].pressed_buttons, vec![PointerButton::Primary]);
            assert!(events[3].pressed_buttons.is_empty());
            assert_eq!(events[3].position, position(30, 40));
            assert_eq!(events[3].tick_index, Some(3));
            assert_eq!(events[3].action_index, Some(0));
        });
    }

    #[test]
    fn elapsed_duration_is_measured_from_the_clock_not_inferred_from_event_count() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::with_emit_cost(
                Arc::clone(&clock),
                Duration::from_millis(3),
            ));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));

            let result = executor
                .perform(request(
                    "measured",
                    vec![tick(0, Some(move_to(1, 1))), tick(0, Some(move_to(2, 2)))],
                ))
                .await
                .unwrap();

            assert_eq!(result.executed_event_count, 2);
            assert_eq!(result.elapsed_duration_ms, 6);
        });
    }

    #[test]
    fn dispatch_failure_keeps_primary_error_and_reports_reverse_cleanup_failure() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            sink.fail_attempt(3, "primary dispatch");
            sink.fail_attempt(4, "secondary cleanup");
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));

            let error = executor
                .perform(request(
                    "failing-drag",
                    vec![
                        tick(0, Some(move_to(10, 20))),
                        tick(0, Some(down(PointerButton::Primary))),
                        tick(0, Some(down(PointerButton::Secondary))),
                        tick(20, Some(move_to(30, 40))),
                        tick(0, Some(up(PointerButton::Secondary))),
                        tick(0, Some(up(PointerButton::Primary))),
                    ],
                ))
                .await
                .unwrap_err();

            assert_eq!(error.code, InputErrorCode::NativeDispatchFailed);
            assert_eq!(error.message, "event sink rejected native dispatch");
            assert_eq!(error.program_id.as_deref(), Some("failing-drag"));
            assert_eq!(error.tick_index, Some(3));
            assert_eq!(error.action_index, Some(0));
            assert_eq!(
                error.platform_reason.as_deref(),
                Some(
                    "nativePhase=drag; dispatchReason=\"primary dispatch\"; \
                     cleanupFailure=\"secondary cleanup\""
                )
            );
            assert_eq!(
                error.final_pointer_state,
                PointerState {
                    position: Some(position(10, 20)),
                    pressed_buttons: vec![PointerButton::Secondary],
                    pressed_modifiers: vec![],
                    pressed_keys: vec![],
                }
            );
            assert_eq!(error.executed_event_count, 4);

            let cleanup: Vec<_> = sink
                .attempts()
                .into_iter()
                .skip(4)
                .map(|observed| {
                    (
                        observed.event.button,
                        observed.event.dispatch_phase,
                        observed.event.pressed_buttons,
                    )
                })
                .collect();
            assert_eq!(
                cleanup,
                vec![
                    (
                        Some(PointerButton::Secondary),
                        NativeDispatchPhase::Cleanup,
                        vec![PointerButton::Primary],
                    ),
                    (
                        Some(PointerButton::Primary),
                        NativeDispatchPhase::Cleanup,
                        vec![PointerButton::Secondary],
                    ),
                ]
            );
        });
    }

    #[test]
    fn explicit_release_is_reverse_order_idempotent_and_clears_position() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));
            executor
                .seed_state_for_test(
                    Some(position(7, 9)),
                    vec![
                        PointerButton::Primary,
                        PointerButton::Secondary,
                        PointerButton::Auxiliary,
                    ],
                )
                .await;

            let first = executor.release_all().await.unwrap();
            let second = executor.release_all().await.unwrap();

            let buttons: Vec<_> = sink
                .attempts()
                .iter()
                .map(|observed| observed.event.button.unwrap())
                .collect();
            assert_eq!(
                buttons,
                vec![
                    PointerButton::Auxiliary,
                    PointerButton::Secondary,
                    PointerButton::Primary,
                ]
            );
            assert_eq!(first.executed_event_count, 3);
            assert_eq!(second.executed_event_count, 0);
            assert_eq!(first.final_pointer_state, ClearedPointerState::default());
            assert_eq!(second.final_pointer_state, ClearedPointerState::default());
        });
    }

    #[test]
    fn failed_explicit_release_remains_retryable_without_repeating_successful_buttons() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            sink.fail_attempt(0, "auxiliary release failed");
            sink.fail_attempt(2, "primary release failed");
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));
            executor
                .seed_state_for_test(
                    Some(position(7, 9)),
                    vec![
                        PointerButton::Primary,
                        PointerButton::Secondary,
                        PointerButton::Auxiliary,
                    ],
                )
                .await;

            let error = executor.release_all().await.unwrap_err();
            let second = executor.release_all().await.unwrap();

            assert_eq!(error.code, InputErrorCode::CleanupFailed);
            assert_eq!(
                error.platform_reason.as_deref(),
                Some("nativePhase=up; cleanupFailure=\"auxiliary release failed\"")
            );
            assert_eq!(error.executed_event_count, 1);
            assert_eq!(
                error.final_pointer_state,
                PointerState {
                    position: Some(position(7, 9)),
                    pressed_buttons: vec![PointerButton::Primary, PointerButton::Auxiliary],
                    pressed_modifiers: vec![],
                    pressed_keys: vec![],
                }
            );
            assert_eq!(second.executed_event_count, 2);
            assert_eq!(second.final_pointer_state, ClearedPointerState::default());
            assert_eq!(
                sink.attempts()
                    .iter()
                    .map(|observed| observed.event.button.unwrap())
                    .collect::<Vec<_>>(),
                vec![
                    PointerButton::Auxiliary,
                    PointerButton::Secondary,
                    PointerButton::Primary,
                    PointerButton::Auxiliary,
                    PointerButton::Primary,
                ]
            );
        });
    }

    #[test]
    fn a_program_after_a_cleanup_failure_starts_with_clean_button_state() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let sink = Arc::new(RecordingSink::new(Arc::clone(&clock)));
            sink.fail_attempt(2, "drag failed");
            sink.fail_attempt(3, "cleanup failed");
            let executor = test_executor(Arc::clone(&clock), Arc::clone(&sink));

            let error = executor
                .perform(request(
                    "first",
                    vec![
                        tick(0, Some(move_to(0, 0))),
                        tick(0, Some(down(PointerButton::Primary))),
                        tick(0, Some(move_to(5, 5))),
                        tick(0, Some(up(PointerButton::Primary))),
                    ],
                ))
                .await
                .unwrap_err();
            assert_eq!(
                error.final_pointer_state,
                PointerState {
                    position: Some(position(0, 0)),
                    pressed_buttons: vec![PointerButton::Primary],
                    pressed_modifiers: vec![],
                    pressed_keys: vec![],
                }
            );
            let release = executor.release_all().await.unwrap();
            assert_eq!(release.executed_event_count, 1);
            executor
                .perform(request("second", vec![tick(0, Some(move_to(9, 9)))]))
                .await
                .unwrap();

            let second = sink
                .attempts()
                .into_iter()
                .find(|observed| observed.event.program_id.as_deref() == Some("second"))
                .unwrap();
            assert_eq!(second.event.phase, NativePointerPhase::Move);
            assert!(second.event.pressed_buttons.is_empty());
        });
    }

    #[derive(Debug, Default)]
    struct AsyncGate {
        open: AtomicBool,
        waiters: SyncMutex<Vec<Waker>>,
    }

    impl AsyncGate {
        fn wait(&self) -> impl Future<Output = ()> + Send + use<'_> {
            poll_fn(|context| {
                if self.open.load(Ordering::SeqCst) {
                    Poll::Ready(())
                } else {
                    self.waiters.lock().unwrap().push(context.waker().clone());
                    Poll::Pending
                }
            })
        }

        fn open(&self) {
            self.open.store(true, Ordering::SeqCst);
            for waiter in self.waiters.lock().unwrap().drain(..) {
                waiter.wake();
            }
        }
    }

    #[derive(Debug)]
    struct GatedSink {
        gate: Arc<AsyncGate>,
        program_order: SyncMutex<Vec<String>>,
        blocked_once: AtomicBool,
    }

    impl EventSink for GatedSink {
        async fn modifiers_changed(
            &self,
            _changed: Modifier,
            _pressed: Vec<Modifier>,
        ) -> Result<(), InputError> {
            Ok(())
        }

        async fn emit(&self, event: NativePointerEvent) -> Result<(), InputError> {
            self.program_order.lock().unwrap().push(
                event
                    .program_id
                    .clone()
                    .unwrap_or_else(|| "<cleanup>".to_owned()),
            );
            if !self.blocked_once.swap(true, Ordering::SeqCst) {
                self.gate.wait().await;
            }
            Ok(())
        }

        async fn emit_key(&self, event: NativeKeyEvent) -> Result<(), InputError> {
            self.program_order.lock().unwrap().push(
                event
                    .program_id
                    .clone()
                    .unwrap_or_else(|| "<cleanup>".to_owned()),
            );
            if !self.blocked_once.swap(true, Ordering::SeqCst) {
                self.gate.wait().await;
            }
            Ok(())
        }
    }

    #[test]
    fn cancelled_release_keeps_an_unconfirmed_button_retryable() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let gate = Arc::new(AsyncGate::default());
            let sink = Arc::new(GatedSink {
                gate,
                program_order: SyncMutex::new(Vec::new()),
                blocked_once: AtomicBool::new(false),
            });
            let executor = SequenceExecutor::new(clock, Arc::clone(&sink));
            executor
                .seed_state_for_test(Some(position(7, 9)), vec![PointerButton::Primary])
                .await;

            let mut cancelled_release = Box::pin(executor.release_all());
            poll_fn(|context| match cancelled_release.as_mut().poll(context) {
                Poll::Pending => Poll::Ready(()),
                Poll::Ready(_) => panic!("first release must remain pending in the sink"),
            })
            .await;
            drop(cancelled_release);

            let retry = executor.release_all().await.unwrap();

            assert_eq!(retry.executed_event_count, 1);
            assert_eq!(retry.final_pointer_state, ClearedPointerState::default());
            assert_eq!(
                *sink.program_order.lock().unwrap(),
                ["<cleanup>", "<cleanup>"]
            );
        });
    }

    #[test]
    fn concurrent_programs_never_interleave() {
        tauri::async_runtime::block_on(async {
            let clock = Arc::new(FakeClock::default());
            let gate = Arc::new(AsyncGate::default());
            let sink = Arc::new(GatedSink {
                gate: Arc::clone(&gate),
                program_order: SyncMutex::new(Vec::new()),
                blocked_once: AtomicBool::new(false),
            });
            let executor = Arc::new(SequenceExecutor::new(clock, Arc::clone(&sink)));

            let mut first = pin!(executor.perform(request(
                "first",
                vec![tick(0, Some(move_to(1, 1))), tick(0, Some(move_to(2, 2))),],
            )));
            let mut second =
                pin!(executor.perform(request("second", vec![tick(0, Some(move_to(3, 3)))],)));
            let mut first_result = None;
            let mut second_result = None;
            let mut observed_block = false;

            poll_fn(|context| {
                if first_result.is_none() {
                    if let Poll::Ready(result) = first.as_mut().poll(context) {
                        first_result = Some(result);
                    }
                }
                if second_result.is_none() {
                    if let Poll::Ready(result) = second.as_mut().poll(context) {
                        second_result = Some(result);
                    }
                }
                if !observed_block {
                    let order = sink.program_order.lock().unwrap().clone();
                    if order == ["first"] {
                        observed_block = true;
                        gate.open();
                    }
                }
                if first_result.is_some() && second_result.is_some() {
                    Poll::Ready(())
                } else {
                    Poll::Pending
                }
            })
            .await;

            assert!(observed_block);
            first_result.unwrap().unwrap();
            second_result.unwrap().unwrap();
            assert_eq!(
                *sink.program_order.lock().unwrap(),
                ["first", "first", "second"]
            );
        });
    }
}
