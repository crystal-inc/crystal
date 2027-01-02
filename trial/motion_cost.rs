//! What a pan and a zoom cost on this computer: `calls` prints the longest single
//! render call, `memory` the most memory the process held while the view moved.
//! One JSON line for each gesture. `scripts/compare-motion-cost.sh` runs two
//! versions by turns; one run alone says little.
//!
//! It is built into older versions too, so it uses only what they have as well.

#[cfg(all(target_os = "macos", feature = "metal"))]
fn main() {
    match std::env::args().nth(1).as_deref() {
        Some("calls") => motion::calls(),
        Some("memory") => motion::memory(),
        _ => {
            eprintln!("usage: motion_cost calls|memory");
            std::process::exit(2);
        }
    }
}

#[cfg(not(all(target_os = "macos", feature = "metal")))]
fn main() {
    eprintln!("motion_cost: requires macOS and the `metal` feature");
    std::process::exit(2);
}

#[cfg(all(target_os = "macos", feature = "metal"))]
mod motion {
    use std::cell::Cell;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::time::{Duration, Instant};

    use objc2_quartz_core::CAMetalLayer;
    use render_core::delta::generated_layout_v2::*;
    use render_core::metrics::frame_metrics;
    use render_core::native_api::{HostConfig, RenderDrivePolicy, RenderHost};
    use render_core::platform::metal::{LayerTarget, SendLayer};
    use render_core::render::{Clock, FrameType, RenderState, Viewport};
    use render_core::testing::delta::{
        bulk_header, solid_fills, solid_text_section, write_upsert, CoreSpec,
    };

    /// A laptop screen.
    const VIEW: (f32, f32) = (1512., 900.);
    const DPR: f32 = 2.;
    const SCREEN: (f32, f32) = (VIEW.0 * DPR, VIEW.1 * DPR);
    /// What a display of 120 Hz leaves for a frame.
    const FRAME_MS: f64 = 1000. / 120.;

    const COMPONENTS: u32 = 70;
    const COPIES: u32 = 3;
    const PARTS: u32 = 40;
    const COPIES_IN_A_ROW: u32 = 15;
    const CARD: (f32, f32) = (220., 300.);
    const PITCH: (f32, f32) = (240., 320.);
    /// Plain layers on each side of the field below the copies.
    const FIELD: u32 = 120;

    /// 210 copies of 70 components, each of 40 layers, above a dense field.
    fn page() -> Vec<u8> {
        let mut page = bulk_header(COMPONENTS * (1 + PARTS + COPIES) + FIELD * FIELD);
        let mut ids = 1..;
        let mut layer = |parent, kind, (x, y), (w, h), mask, main, sections: &[u8]| {
            let id = ids.next().unwrap();
            let core = CoreSpec {
                reserved: main,
                ..CoreSpec::boxed(id, parent, kind, x, y, w, h, mask)
            };
            write_upsert(&mut page, &core, sections);
            id
        };
        for component in 0..COMPONENTS {
            // Far away: only the copies are seen.
            let at = (-20_000. + component as f32 * PITCH.0, -9_000.);
            let white = solid_fills(0xFFFF_FFFF);
            let main = layer(0, KIND_FRAME, at, CARD, SECTION_BIT_FILLS, 0, &white);
            for part in 0..PARTS {
                let at = (8. + (part % 4) as f32 * 52., 8. + (part / 4) as f32 * 28.);
                let size = (46., 22.);
                if part % 2 == 0 {
                    let fill = solid_fills(0x2244_88FF ^ ((part * 0x0731_1100) & 0xFFFF_FF00));
                    layer(main, KIND_RECT, at, size, SECTION_BIT_FILLS, 0, &fill);
                } else {
                    let label = solid_text_section("Label", 0, 11., 0x2222_22FF, 1);
                    layer(main, KIND_TEXT, at, size, SECTION_BIT_TEXT, 0, &label);
                }
            }
            for copy in component * COPIES..(component + 1) * COPIES {
                layer(0, KIND_INSTANCE, place(copy), CARD, 0, main, &[]);
            }
        }
        for i in 0..FIELD * FIELD {
            let at = (
                (i % FIELD) as f32 * 50. - 1200.,
                (i / FIELD) as f32 * 50. + 4700.,
            );
            let fill = solid_fills(0x3366_CCFF);
            layer(0, KIND_RECT, at, (40., 40.), SECTION_BIT_FILLS, 0, &fill);
        }
        page
    }

    fn place(copy: u32) -> (f32, f32) {
        (
            (copy % COPIES_IN_A_ROW) as f32 * PITCH.0,
            (copy / COPIES_IN_A_ROW) as f32 * PITCH.1,
        )
    }

    /// The outlines of 24 selected copies, which keep their width at every scale.
    fn selection() -> Vec<u8> {
        fn put(buf: &mut [u8], at: usize, value: &[u8]) {
            buf[at..at + value.len()].copy_from_slice(value);
        }
        let mut chrome = vec![0; CHROME_HEADER_SIZE];
        put(
            &mut chrome,
            CHROME_HEADER_OFFSET_SELECTIONCOUNT,
            &24u16.to_le_bytes(),
        );
        put(
            &mut chrome,
            CHROME_HEADER_OFFSET_SELECTIONCOLOR,
            &0x0D99_FFFFu32.to_le_bytes(),
        );
        for i in 0..24 {
            let (x, y) = place((i / 6 + 1) * COPIES_IN_A_ROW + i % 6 + 2);
            let mut outline = [0; CHROME_SELECTION_RECORD_SIZE];
            for (at, value) in [
                (CHROME_SELECTION_OFFSET_X, x),
                (CHROME_SELECTION_OFFSET_Y, y),
                (CHROME_SELECTION_OFFSET_W, CARD.0),
                (CHROME_SELECTION_OFFSET_H, CARD.1),
            ] {
                put(&mut outline, at, &value.to_le_bytes());
            }
            chrome.extend_from_slice(&outline);
        }
        chrome
    }

    /// The point in the middle of the view and the scale.
    type Camera = (f32, f32, f32);

    struct Gesture {
        name: &'static str,
        frames: u32,
        /// The camera once this part of the way, from 0 to 1, is done.
        camera: fn(f32) -> Camera,
    }

    const GESTURES: [Gesture; 2] = [
        // Away and back.
        Gesture {
            name: "pan",
            frames: 90,
            camera: |done| {
                let way = 1. - (1. - 2. * done).abs();
                (900. + 1800. * way, 700. + 1600. * way, 1.)
            },
        },
        // From stop to stop: half of each part moves, the other half stands still.
        Gesture {
            name: "zoom",
            frames: 240,
            camera: |done| {
                const STOPS: [f32; 7] = [1., 0.5, 0.8, 0.4, 1.25, 0.6, 1.];
                let at = done * (STOPS.len() - 1) as f32;
                let part = (at as usize).min(STOPS.len() - 2);
                let (from, to) = (STOPS[part], STOPS[part + 1]);
                let way = ((at - part as f32) * 2.).min(1.);
                (1800., 1100., from * (to / from).powf(way))
            },
        },
    ];

    /// The place of the page for a camera.
    fn offset((x, y, scale): Camera) -> (f32, f32) {
        (VIEW.0 / (2. * scale) - x, VIEW.1 / (2. * scale) - y)
    }

    fn print(gesture: &Gesture, measure: &str, value: f64) {
        println!(
            r#"{{"measure":"{measure}","gesture":"{}","value":{value:.3}}}"#,
            gesture.name
        );
    }

    /// Time passes only with the tiles that are painted. So every run paints the
    /// same tiles in the same call, however busy the computer is.
    #[derive(Default)]
    struct WorkClock {
        now: Cell<f64>,
        counted: Cell<u32>,
    }

    impl Clock for WorkClock {
        fn now_ms(&self) -> f64 {
            let painted = frame_metrics().tiles_painted;
            // A frame counts from zero.
            let before = self.counted.replace(painted);
            let new = painted.checked_sub(before).unwrap_or(painted);
            self.now.set(self.now.get() + f64::from(new) * 1.5);
            self.now.get()
        }
    }

    /// Time this thread was running, without the time it was waiting for its turn.
    fn thread_ms() -> f64 {
        extern "C" {
            fn clock_gettime_nsec_np(clock: i32) -> u64;
        }
        const CLOCK_THREAD_CPUTIME_ID: i32 = 16;
        // SAFETY: a plain libc read of the calling thread's clock.
        unsafe { clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) as f64 / 1e6 }
    }

    struct Call {
        ms: f64,
        tiles: u32,
        rested: bool,
    }

    struct Canvas {
        state: RenderState,
        clock: WorkClock,
    }

    impl Canvas {
        fn new() -> Self {
            let mut state = render_core::testing::offscreen_state(SCREEN.0 as i32, SCREEN.1 as i32)
                .expect("a Metal device");
            state.set_settle_quiet_ms(120.);
            assert_eq!(state.apply_deltas(&page()), 0);
            Self {
                state,
                clock: WorkClock::default(),
            }
        }

        fn call(&mut self, camera: Camera) -> Call {
            let (x, y) = offset(camera);
            self.state
                .set_viewport(x, y, camera.2, SCREEN.0, SCREEN.1, DPR);
            let begun = self.clock.now_ms();
            let from = thread_ms();
            let outcome = self.state.render(FRAME_MS, &self.clock);
            let ms = thread_ms() - from;
            let ended = self.clock.now_ms();
            self.clock.now.set(ended.max(begun + 1000. / 60.));
            Call {
                ms,
                tiles: frame_metrics().tiles_painted,
                rested: outcome == FrameType::Full && self.state.settle_due_ms().is_none(),
            }
        }

        fn rest(&mut self, camera: Camera) {
            let mut still = 0;
            for _ in 0..300 {
                let call = self.call(camera);
                still = if call.rested && call.tiles == 0 {
                    still + 1
                } else {
                    0
                };
                if still > 3 {
                    return;
                }
            }
            panic!("the view never came to rest");
        }
    }

    /// The longest render call of each gesture. A call counts with its fastest time
    /// over all runs: the work is the same each time, so whatever a run took longer
    /// came from the computer.
    pub fn calls() {
        const RUNS: usize = 9;
        let mut canvas = Canvas::new();
        for gesture in &GESTURES {
            let mut calls = vec![Vec::with_capacity(RUNS); gesture.frames as usize + 1];
            // The first run only warms up.
            for run in 0..=RUNS {
                // Standing still at another scale drops the tiles of the run before.
                let (x, y, scale) = (gesture.camera)(0.);
                canvas.rest((x, y, scale * 0.3));
                canvas.rest((x, y, scale));
                for (frame, times) in calls.iter_mut().enumerate() {
                    let done = frame as f32 / gesture.frames as f32;
                    let call = canvas.call((gesture.camera)(done));
                    if run > 0 {
                        times.push(call.ms);
                    }
                }
            }
            let longest = calls
                .iter()
                .map(|times| times.iter().copied().fold(f64::INFINITY, f64::min));
            print(gesture, "longestCallMs", longest.fold(0., f64::max));
        }
    }

    /// Memory of this process as the system counts it, with that of the graphics chip.
    fn footprint() -> u64 {
        extern "C" {
            fn proc_pid_rusage(pid: i32, flavor: i32, usage: *mut u64) -> i32;
        }
        const RUSAGE_INFO_V0: i32 = 0;
        /// `ri_phys_footprint`, in words from the start of `rusage_info_v0`.
        const PHYS_FOOTPRINT: usize = 9;
        let mut usage = [0; 12];
        // SAFETY: `rusage_info_v0` is twelve words long.
        let read = unsafe {
            proc_pid_rusage(
                std::process::id() as i32,
                RUSAGE_INFO_V0,
                usage.as_mut_ptr(),
            )
        };
        assert_eq!(read, 0);
        usage[PHYS_FOOTPRINT]
    }

    /// The most memory held during each gesture, drawn as the app draws: by the
    /// render thread, into a layer that hands pictures to the display.
    pub fn memory() {
        let layer = CAMetalLayer::new();
        layer.setPixelFormat(objc2_metal::MTLPixelFormat::BGRA8Unorm);
        layer.setFramebufferOnly(false);
        layer.setDrawableSize(objc2_core_foundation::CGSize::new(
            SCREEN.0 as f64,
            SCREEN.1 as f64,
        ));
        // SAFETY: only the render thread uses the layer from here on.
        let layer = unsafe { SendLayer::new_unchecked(layer) };
        let host = RenderHost::spawn(
            move || LayerTarget::build(layer, SCREEN.0 as i32, SCREEN.1 as i32),
            HostConfig {
                viewport: Viewport {
                    surface_w: SCREEN.0,
                    surface_h: SCREEN.1,
                    dpr: DPR,
                    ..Viewport::default()
                },
                budget: None,
                frame_budget_ms: FRAME_MS,
                render_drive: RenderDrivePolicy::Autonomous,
            },
        )
        .unwrap_or_else(|_| panic!("a render thread"));
        host.set_background(0xF6F7F8, 0xE0E0E0, 1).unwrap();
        assert_eq!(host.apply_deltas(page()).unwrap(), 0);
        host.set_chrome(selection()).unwrap();
        let show = |camera: Camera| {
            let (x, y) = offset(camera);
            host.set_viewport(x, y, camera.2, SCREEN.0, SCREEN.1, DPR)
                .unwrap();
        };
        show((GESTURES[0].camera)(0.));
        std::thread::sleep(Duration::from_secs(3));

        let (peak, done) = (AtomicU64::new(0), AtomicBool::new(false));
        std::thread::scope(|scope| {
            scope.spawn(|| {
                while !done.load(Ordering::Relaxed) {
                    peak.fetch_max(footprint(), Ordering::Relaxed);
                    std::thread::sleep(Duration::from_millis(1));
                }
            });
            for gesture in &GESTURES {
                peak.store(0, Ordering::Relaxed);
                let lasts = f64::from(gesture.frames) / 60.;
                let begun = Instant::now();
                loop {
                    let way = (begun.elapsed().as_secs_f64() / lasts).min(1.);
                    show((gesture.camera)(way as f32));
                    if way >= 1. {
                        break;
                    }
                    std::thread::sleep(Duration::from_secs_f64(FRAME_MS / 1000.));
                }
                let bytes = peak.load(Ordering::Relaxed) as f64;
                print(gesture, "peakMemoryMb", bytes / 1e6);
                std::thread::sleep(Duration::from_millis(500));
            }
            done.store(true, Ordering::Relaxed);
        });
        host.shutdown();
    }
}
