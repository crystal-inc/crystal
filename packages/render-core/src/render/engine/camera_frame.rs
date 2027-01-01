//! One camera transition per pass. The state is kept in the renderer so a new
//! scene and explicit gesture ends can reset the affected channels independently.
use super::settle::{MotionSettle, SettleClock, TravelSpeed, ZoomSpeed};
use super::{RenderState, FAST_MODE_IDLE_FRAMES, SETTLE_FRAMES};

#[repr(C)]
struct History {
    presence: MotionSettle,
    viewport: MotionSettle,
    zoom: MotionSettle,
    exact: MotionSettle,
    zoom_speed: ZoomSpeed,
    travel_speed: TravelSpeed,
    stable_scale: f32,
    drawn_scale: f32,
    streak: u32,
    has_drawn: bool,
    zoom_settled: bool,
    scale_rests: bool,
}

#[repr(C)]
struct Sample {
    now: f64,
    quiet_ms: f64,
    lead_ms: f64,
    interest_ms: f64,
    scale: f32,
    dpr: f32,
    bake_scale: f32,
    middle_x: f32,
    middle_y: f32,
    idle_ticks: u32,
    settle_ticks: u32,
    presence: bool,
    ended: bool,
    moving: bool,
    override_set: bool,
    override_value: bool,
    changing: bool,
    painted_ahead: bool,
}

#[repr(C)]
pub(super) struct Plan {
    pub target: f32,
    pub reached: f32,
    pub travel_x: f32,
    pub travel_y: f32,
    pub interacting: bool,
    pub retile: bool,
    pub rest_camera: bool,
}

unsafe extern "C" {
    fn crystal_camera_advance(history: &mut History, sample: &Sample) -> Plan;
    fn crystal_camera_deadline(
        presence: &MotionSettle,
        viewport: &MotionSettle,
        zoom: &MotionSettle,
        exact: &MotionSettle,
        quiet_ms: f64,
        automatic: bool,
        zoom_settled: bool,
        scale_rests: bool,
        due: &mut f64,
    ) -> bool;
}

fn quiet_ms(clock: SettleClock) -> f64 {
    match clock {
        SettleClock::Quiet(ms) => ms,
        SettleClock::Ticks => 0.0,
    }
}

pub(super) fn deadline(state: &RenderState) -> Option<f64> {
    let mut due = 0.0;
    // SAFETY: Blood reads the four scalar histories synchronously.
    crate::blood::checked(|| unsafe {
        crystal_camera_deadline(
            &state.presence_motion,
            &state.viewport_motion,
            &state.zoom_motion,
            &state.scale_motion,
            quiet_ms(state.settle_clock),
            state.was_interacting && state.fast_mode_override.is_none(),
            state.zoom_settled,
            state.scale_rests,
            &mut due,
        )
    })
    .then_some(due)
}

pub(super) fn advance(state: &mut RenderState, now: f64, lead_ms: f64, interest_ms: f64) -> Plan {
    if state.zoom_settled {
        state.retained_prev.zoom_rests();
    }
    let mut history = History {
        presence: state.presence_motion,
        viewport: state.viewport_motion,
        zoom: state.zoom_motion,
        exact: state.scale_motion,
        zoom_speed: state.zoom_speed,
        travel_speed: state.travel_speed,
        stable_scale: state.last_render_scale.unwrap_or(state.viewport.scale),
        drawn_scale: state.drawn_scale.unwrap_or_default(),
        streak: state.fast_viewport_motion_frames,
        has_drawn: state.drawn_scale.is_some(),
        zoom_settled: state.zoom_settled,
        scale_rests: state.scale_rests,
    };
    let (middle_x, middle_y) = super::tile_space::view_middle(&state.viewport);
    let sample = Sample {
        now,
        quiet_ms: quiet_ms(state.settle_clock),
        lead_ms,
        interest_ms,
        scale: state.viewport.scale,
        dpr: state.viewport.dpr,
        bake_scale: state.bake_scale,
        middle_x,
        middle_y,
        idle_ticks: FAST_MODE_IDLE_FRAMES,
        settle_ticks: SETTLE_FRAMES,
        presence: std::mem::take(&mut state.fast_presence_this_frame),
        ended: std::mem::take(&mut state.fast_presence_ended_this_frame),
        moving: std::mem::take(&mut state.fast_viewport_motion_this_frame),
        override_set: state.fast_mode_override.is_some(),
        override_value: state.fast_mode_override.unwrap_or_default(),
        changing: state.retained_prev.is_outdated(),
        painted_ahead: state.painted_ahead,
    };
    // SAFETY: All fields are fixed-layout scalars. Each pace is three f64
    // values and a flag, and travel contains the two X/Y paces in that order.
    let plan = crate::blood::checked(|| unsafe { crystal_camera_advance(&mut history, &sample) });
    state.presence_motion = history.presence;
    state.viewport_motion = history.viewport;
    state.zoom_motion = history.zoom;
    state.scale_motion = history.exact;
    state.zoom_speed = history.zoom_speed;
    state.travel_speed = history.travel_speed;
    state.last_render_scale = Some(history.stable_scale);
    state.drawn_scale = Some(history.drawn_scale);
    state.fast_viewport_motion_frames = history.streak;
    state.zoom_settled = history.zoom_settled;
    state.scale_rests = history.scale_rests;
    plan
}
