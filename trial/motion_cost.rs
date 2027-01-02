//! What one run of a pan and a zoom costs on this computer: the longest single
//! render call and the most memory the process held while the view moved.
#![cfg(all(target_os = "macos", feature = "metal"))]
use render_core::delta::generated_layout_v2::*;
use render_core::native_api::{HostConfig, RenderDrivePolicy, RenderHost};
use render_core::platform::metal::{LayerTarget, SendLayer};
use render_core::render::{FrameType, InstantClock, RenderState, Viewport};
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

fn stall() {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair((VIEW.0 * DPR) as i32, (VIEW.1 * DPR) as i32).expect("metal");
    let mut st = RenderState::new(ctx, screen, Viewport::default());
    render_core::testing::configure_test_background(&mut st);
    assert_eq!(st.apply_deltas(&page()), 0);
    for (name, path, frames) in [("pan", PAN, 90u32), ("zoom", ZOOM, 240)] {
        for pass in 0..3 {
            let (mut wall, mut cpu, mut sum) = (vec![], vec![], 0.);
            for f in 0..=frames {
                let (x, y, s) = camera(path(f as f32 / frames as f32));
                let begun = Instant::now();
                st.set_viewport(x, y, s, VIEW.0 * DPR, VIEW.1 * DPR, DPR);
                let c = cpu_ms();
                let w = Instant::now();
                let _ = st.render(8.33, &InstantClock::new()) == FrameType::Full;
                wall.push(w.elapsed().as_secs_f64() * 1e3);
                cpu.push(cpu_ms() - c);
                sum += cpu.last().unwrap();
                if let Some(rest) = Duration::from_micros(16667).checked_sub(begun.elapsed()) { std::thread::sleep(rest); }
            }
            let max = |v: &[f64]| v.iter().cloned().fold(0., f64::max);
            println!("{{\"k\":\"stall\",\"g\":\"{name}\",\"pass\":{pass},\"wall\":{:.2},\"cpu\":{:.2},\"sum\":{:.1}}}", max(&wall), max(&cpu), sum);
        }
    }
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
