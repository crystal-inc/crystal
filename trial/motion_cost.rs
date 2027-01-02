//! What one run of a pan and a zoom costs on this computer: the longest single
//! render call and the most memory the process held while the view moved.
#![cfg(all(target_os = "macos", feature = "metal"))]
use render_core::delta::generated_layout_v2::*;
use render_core::native_api::{HostConfig, RenderDrivePolicy, RenderHost};
use render_core::platform::metal::{LayerTarget, SendLayer};
use render_core::render::{FrameType, RenderState, Viewport};
use render_core::testing::delta::{bulk_header, solid_fills, solid_text_section, write_upsert, CoreSpec};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const MASTERS: u32 = 70;
const COPIES: u32 = 3;
const PARTS: u32 = 40;
const CARD: (f32, f32) = (220., 300.);
const PITCH: (f32, f32) = (240., 320.);

/// A page of components, each used several times, and a dense field around it.
fn page() -> Vec<u8> {
    let field: u32 = 120;
    let n = MASTERS * (1 + PARTS + COPIES) + field * field;
    let mut buf = bulk_header(n);
    let mut id = 1;
    let put = |buf: &mut Vec<u8>, core: CoreSpec, s: &[u8]| write_upsert(buf, &core, s);
    for m in 0..MASTERS {
        let master = id;
        // Masters stay outside of the view.
        put(&mut buf, CoreSpec::boxed(master, 0, KIND_FRAME, -20000. + m as f32 * 240., -9000., CARD.0, CARD.1, SECTION_BIT_FILLS), &solid_fills(0xFFFFFFFF));
        id += 1;
        for p in 0..PARTS {
            let (x, y) = (8. + (p % 4) as f32 * 52., 8. + (p / 4) as f32 * 28.);
            if p % 2 == 0 {
                let mut c = CoreSpec::boxed(id, master, KIND_RECT, x, y, 46., 22., SECTION_BIT_FILLS);
                c.corner_radius = [6.; 4];
                put(&mut buf, c, &solid_fills(0x2244_88FF ^ ((p * 0x0731_1100) & 0xFFFF_FF00)));
            } else {
                put(&mut buf, CoreSpec::boxed(id, master, KIND_TEXT, x, y, 46., 22., SECTION_BIT_TEXT), &solid_text_section("Label", 0, 11., 0x222222FF, 1));
            }
            id += 1;
        }
        for c in 0..COPIES {
            let at = m * COPIES + c;
            let mut core = CoreSpec::boxed(id, 0, KIND_INSTANCE, (at % 15) as f32 * PITCH.0, (at / 15) as f32 * PITCH.1, CARD.0, CARD.1, 0);
            core.reserved = master;
            put(&mut buf, core, &[]);
            id += 1;
        }
    }
    for i in 0..field * field {
        put(&mut buf, CoreSpec::boxed(id, 0, KIND_RECT, (i % field) as f32 * 50. - 1200., (i / field) as f32 * 50. + 4700., 40., 40., SECTION_BIT_FILLS), &solid_fills(0x3366CCFF));
        id += 1;
    }
    buf
}

/// The middle of the view and its scale, for the part of the gesture that is done.
type Path = fn(f32) -> (f32, f32, f32);
const PAN: Path = |t| {
    let t = if t < 0.5 { t * 2. } else { 2. - t * 2. };
    (900. + 1800. * t, 700. + 1600. * t, 1.)
};
/// Out, in beyond the start, and back, with a stop at each end.
const STOPS: [f32; 7] = [1., 0.5, 0.8, 0.4, 1.25, 0.6, 1.];
const ZOOM: Path = |t| {
    let at = t * (STOPS.len() - 1) as f32;
    let i = (at as usize).min(STOPS.len() - 2);
    let part = ((at - i as f32) * 2.).min(1.);
    (1800., 1100., STOPS[i] * (STOPS[i + 1] / STOPS[i]).powf(part))
};

fn cpu_ms() -> f64 {
    extern "C" { fn clock_gettime_nsec_np(c: i32) -> u64; }
    unsafe { clock_gettime_nsec_np(16) as f64 / 1e6 }
}
const VIEW: (f32, f32) = (1512., 900.);
const DPR: f32 = 2.;
fn camera((x, y, s): (f32, f32, f32)) -> (f32, f32, f32) {
    (VIEW.0 / (2. * s) - x, VIEW.1 / (2. * s) - y, s)
}

/// Time passes only with the tiles painted, so every run paints the same ones
/// in the same call, on any computer.
struct WorkClock { now: std::cell::Cell<f64>, counted: std::cell::Cell<u32> }
impl render_core::render::Clock for WorkClock {
    fn now_ms(&self) -> f64 {
        let painted = render_core::metrics::frame_metrics().tiles_painted;
        let before = self.counted.replace(painted);
        let new = painted.checked_sub(before).unwrap_or(painted);
        self.now.set(self.now.get() + f64::from(new) * 1.5);
        self.now.get()
    }
}

const PASSES: usize = 9;
fn stall() {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair((VIEW.0 * DPR) as i32, (VIEW.1 * DPR) as i32).expect("metal");
    let mut st = RenderState::new(ctx, screen, Viewport::default());
    render_core::testing::configure_test_background(&mut st);
    st.set_settle_quiet_ms(120.);
    assert_eq!(st.apply_deltas(&page()), 0);
    let clock = WorkClock { now: Default::default(), counted: Default::default() };
    let mut call = |p: (f32, f32, f32)| {
        use render_core::render::Clock;
        let (x, y, s) = camera(p);
        st.set_viewport(x, y, s, VIEW.0 * DPR, VIEW.1 * DPR, DPR);
        let begun = clock.now_ms();
        let c = cpu_ms();
        let w = Instant::now();
        let out = st.render(8.33, &clock);
        let took = (cpu_ms() - c, w.elapsed().as_secs_f64() * 1e3, render_core::metrics::frame_metrics().tiles_painted);
        let ended = clock.now_ms();
        clock.now.set(ended.max(begun + 1000. / 60.));
        (took, out == FrameType::Full && st.settle_due_ms().is_none())
    };
    for (name, path, frames) in [("pan", PAN, 90u32), ("zoom", ZOOM, 240)] {
        let mut runs: Vec<Vec<(f64, f64, u32)>> = vec![];
        for _ in 0..=PASSES {
            // Resting at another scale drops the tiles of the run before.
            let (x, y, scale) = path(0.);
            for view in [(x, y, scale * 0.3), (x, y, scale)] {
                let mut still = 0;
                for _ in 0..300 { let ((_, _, t), done) = call(view); still = if done && t == 0 { still + 1 } else { 0 }; if still > 3 { break; } }
            }
            runs.push((0..=frames).map(|f| call(path(f as f32 / frames as f32)).0).collect());
        }
        let runs = &runs[1..];
        let same = (0..=frames as usize).all(|f| runs.iter().all(|r| r[f].2 == runs[0][f].2));
        let by = |pick: fn(&(f64, f64, u32)) -> f64, q: usize| (0..=frames as usize).map(|f| { let mut v: Vec<f64> = runs.iter().map(|r| pick(&r[f])).collect(); v.sort_by(f64::total_cmp); v[q] }).enumerate().max_by(|a, b| a.1.total_cmp(&b.1)).unwrap();
        let (at, cpu) = by(|c| c.0, PASSES / 2);
        let tiles: u32 = runs[0].iter().map(|c| c.2).sum();
        println!("{{\"k\":\"stall\",\"g\":\"{name}\",\"cpu\":{:.2},\"cpumin\":{:.2},\"wall\":{:.2},\"at\":{at},\"tiles\":{tiles},\"same\":{same}}}", cpu, by(|c| c.0, 0).1, by(|c| c.1, PASSES / 2).1);
    }
}

/// Outlines of several selected layers, which keep their size on the screen.
fn chrome() -> Vec<u8> {
    const N: u16 = 24;
    let mut b = vec![0u8; CHROME_HEADER_SIZE];
    let put = |b: &mut Vec<u8>, at: usize, v: &[u8]| b[at..at + v.len()].copy_from_slice(v);
    put(&mut b, CHROME_HEADER_OFFSET_SELECTIONCOUNT, &N.to_le_bytes());
    put(&mut b, CHROME_HEADER_OFFSET_SELECTIONCOLOR, &0x0D99FFFFu32.to_le_bytes());
    for i in 0..N as u32 {
        let at = b.len();
        b.resize(at + CHROME_SELECTION_RECORD_SIZE, 0);
        for (o, v) in [(CHROME_SELECTION_OFFSET_X, (i % 6 + 2) as f32 * PITCH.0), (CHROME_SELECTION_OFFSET_Y, (i / 6 + 1) as f32 * PITCH.1), (CHROME_SELECTION_OFFSET_W, CARD.0), (CHROME_SELECTION_OFFSET_H, CARD.1)] {
            put(&mut b, at + o, &v.to_le_bytes());
        }
    }
    b
}

fn footprint() -> u64 {
    extern "C" { fn proc_pid_rusage(pid: i32, flavor: i32, buf: *mut u64) -> i32; fn getpid() -> i32; }
    let mut b = [0u64; 64];
    unsafe { assert_eq!(proc_pid_rusage(getpid(), 0, b.as_mut_ptr()), 0) };
    b[9] // ri_phys_footprint: after the 16-byte uuid, 7 words before it
}

fn memory() {
    use objc2_quartz_core::CAMetalLayer;
    let (w, h) = ((VIEW.0 * DPR) as i32, (VIEW.1 * DPR) as i32);
    let layer = CAMetalLayer::new();
    layer.setPixelFormat(objc2_metal::MTLPixelFormat::BGRA8Unorm);
    layer.setFramebufferOnly(false);
    layer.setDrawableSize(objc2_core_foundation::CGSize::new(w as f64, h as f64));
    let layer = unsafe { SendLayer::new_unchecked(layer) };
    let host = RenderHost::spawn(move || LayerTarget::build(layer, w, h), HostConfig {
        viewport: Viewport { surface_w: w as f32, surface_h: h as f32, dpr: DPR, ..Viewport::default() },
        budget: None, frame_budget_ms: 8.33, render_drive: RenderDrivePolicy::Autonomous,
    }).ok().expect("host");
    host.set_background(0xF6F7F8, 0xE0E0E0, 1).unwrap();
    assert_eq!(host.apply_deltas(page()).unwrap(), 0);
    host.set_chrome(chrome()).unwrap();
    let go = |p: (f32, f32, f32)| { let (x, y, s) = camera(p); host.set_viewport(x, y, s, w as f32, h as f32, DPR).unwrap(); };
    go(PAN(0.));
    std::thread::sleep(Duration::from_secs(3));
    let peak = Arc::new(AtomicU64::new(0));
    let stop = Arc::new(AtomicBool::new(false));
    let t = { let (peak, stop) = (peak.clone(), stop.clone()); std::thread::spawn(move || while !stop.load(Ordering::Relaxed) { peak.fetch_max(footprint(), Ordering::Relaxed); std::thread::sleep(Duration::from_millis(1)); }) };
    let rest = footprint();
    for (name, path, ms) in [("pan", PAN, 2000.), ("zoom", ZOOM, 4000.)] {
        peak.store(0, Ordering::Relaxed);
        let b = Instant::now();
        loop {
            let t = (b.elapsed().as_secs_f32() * 1e3 / ms).min(1.);
            go(path(t));
            if t >= 1. { break; }
            std::thread::sleep(Duration::from_micros(8333));
        }
        println!("{{\"k\":\"memory\",\"g\":\"{name}\",\"peak\":{:.1},\"rest\":{:.1}}}", peak.load(Ordering::Relaxed) as f64 / 1048576., rest as f64 / 1048576.);
        std::thread::sleep(Duration::from_millis(500));
    }
    stop.store(true, Ordering::Relaxed);
    t.join().unwrap();
}

fn main() {
    match std::env::args().nth(1).as_deref() { Some("memory") => memory(), _ => stall() }
}
