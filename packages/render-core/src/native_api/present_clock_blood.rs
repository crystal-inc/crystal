//! C layout for the Blood display clock. All updates happen under the same
//! host or presenter lock that protects their associated submissions.

#[derive(Debug, Default)]
#[repr(C)]
struct PendingPresent {
    ordinal: u64,
    target: f64,
}

#[derive(Debug, Default)]
#[repr(C)]
pub(crate) struct ClockTime {
    value: f64,
    valid: bool,
}

impl ClockTime {
    pub(crate) fn option(self) -> Option<f64> {
        self.valid.then_some(self.value)
    }
}

impl From<Option<f64>> for ClockTime {
    fn from(value: Option<f64>) -> Self {
        Self {
            value: value.unwrap_or_default(),
            valid: value.is_some(),
        }
    }
}

#[derive(Debug, Default)]
#[repr(C)]
pub(crate) struct PresentClock {
    shown: [f64; 9],
    pending: [PendingPresent; 16],
    shown_count: u64,
    pending_count: u64,
    last_target: ClockTime,
    started: ClockTime,
    rendering: ClockTime,
    render_ms: f64,
    margin_ms: f64,
}

const _: () = {
    assert!(std::mem::size_of::<PresentClock>() == 408);
    assert!(std::mem::align_of::<PresentClock>() == 8);
};

unsafe extern "C" {
    fn crystal_metal_clock_interval(clock: *const PresentClock, out: *mut f64) -> bool;
    fn crystal_metal_clock_predict(clock: *mut PresentClock, now: f64, out: *mut f64) -> bool;
    fn crystal_metal_clock_submit(clock: *mut PresentClock, ordinal: u64, now: f64);
    fn crystal_metal_clock_shown(clock: *mut PresentClock, ordinal: u64, presented: f64);
    fn crystal_metal_clock_observe(clock: *mut PresentClock, presented: f64) -> bool;
    fn crystal_metal_clock_dropped(clock: *mut PresentClock, ordinal: u64);
    fn crystal_metal_output_due(
        clock: *const PresentClock,
        fastest: f64,
        handed_over: *const ClockTime,
        now: f64,
        patient: bool,
        out: *mut f64,
    ) -> bool;
    fn crystal_metal_output_answer(
        clock: *const PresentClock,
        from: f64,
        at: f64,
        late: u32,
    ) -> u32;
}

impl PresentClock {
    pub(crate) fn interval(&self) -> Option<f64> {
        let mut out = 0.;
        let valid =
            crate::blood::checked(|| unsafe { crystal_metal_clock_interval(self, &mut out) });
        valid.then_some(out)
    }

    pub(crate) fn predict(&mut self, now: f64) -> Option<f64> {
        let mut out = 0.;
        let valid =
            crate::blood::checked(|| unsafe { crystal_metal_clock_predict(self, now, &mut out) });
        valid.then_some(out)
    }

    pub(crate) fn submitted(&mut self, ordinal: u64, now: f64) {
        crate::blood::checked(|| unsafe { crystal_metal_clock_submit(self, ordinal, now) });
    }

    pub(crate) fn shown(&mut self, ordinal: u64, presented: f64) {
        crate::blood::checked(|| unsafe { crystal_metal_clock_shown(self, ordinal, presented) });
    }

    pub(crate) fn observe_display(&mut self, presented: f64) -> bool {
        crate::blood::checked(|| unsafe { crystal_metal_clock_observe(self, presented) })
    }

    pub(crate) fn dropped(&mut self, ordinal: u64) {
        crate::blood::checked(|| unsafe { crystal_metal_clock_dropped(self, ordinal) });
    }

    pub(crate) fn output_due(
        &self,
        fastest: f64,
        handed_over: Option<f64>,
        now: f64,
        patient: bool,
    ) -> Option<f64> {
        let mut out = 0.;
        let handed_over = handed_over.into();
        let valid = crate::blood::checked(|| unsafe {
            crystal_metal_output_due(self, fastest, &handed_over, now, patient, &mut out)
        });
        valid.then_some(out)
    }

    pub(crate) fn output_answer(&self, from: f64, at: f64, late: u32) -> u32 {
        crate::blood::checked(|| unsafe { crystal_metal_output_answer(self, from, at, late) })
    }
}
