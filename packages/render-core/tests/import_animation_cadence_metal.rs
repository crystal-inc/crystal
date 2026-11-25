//! MEASUREMENT (ignored by default): how evenly a render-core canvas animation
//! reaches the display while a large import lands on the native host.
//!
//! Drives the REAL native render loop (`RenderHost`, `RenderDrivePolicy::Autonomous`)
//! through its public message API, with a Metal offscreen target that emulates a
//! 60 Hz display: every submitted frame is "displayed" on the first vsync tick
//! after its submission (and after the previous display), and its presented
//! callback fires then — so `AnimationPacing`'s display credits work as with a
//! `CAMetalLayer`.
//!
//! Run:
//!   cargo test --release --features metal --test import_animation_cadence_metal \
//!     -- --ignored --nocapture
#![cfg(all(target_os = "macos", feature = "metal"))]

#[path = "support/text_fixture.rs"]
mod text_fixture;

use render_core::delta::generated_layout_v2::*;
use render_core::native_api::{
    BuiltTarget, FramePresentOutcome, FrameTarget, HostConfig, PresentedFrameCallback,
    RenderDrivePolicy, RenderHost,
};
use render_core::render::{RenderState, Viewport};
use skia_safe::gpu::DirectContext;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const SURFACE_W: i32 = 2880;
const SURFACE_H: i32 = 1800;
const DPR: f32 = 2.0;
const SCALE: f32 = 0.5;
fn vsync() -> Duration {
    let hz: f64 = std::env::var("CADENCE_HZ")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(60.);
    Duration::from_secs_f64(1. / hz)
}

const PLACEHOLDER: u32 = 1;
const ROOT: u32 = 2;
const FIRST_CHILD: u32 = 10;
const FRAME_W: f32 = 1440.;
const FRAME_H: f32 = 12230.;

#[derive(Clone, Copy, Debug)]
struct FrameRecord {
    begin: Instant,
    rendered: Instant,
    total_us: u32,
    delta_apply_us: u32,
    text_layout_us: u32,
    tile_paint_us: u32,
    compose_us: u32,
    asset_upgrade_us: u32,
    housekeeping_us: u32,
    unattributed_us: u32,
    frame_type: u8,
    pending: u32,
    lead_ms: f64,
    cpu_ns: u64,
}

#[derive(Default)]
struct Log {
    frames: Vec<FrameRecord>,
    displayed: Vec<Instant>,
}

/// The Metal offscreen target plus a simulated display link.
struct VsyncTarget {
    inner: Box<dyn FrameTarget>,
    log: Arc<Mutex<Log>>,
    display: mpsc::Sender<(Instant, Option<PresentedFrameCallback>)>,
    begin: Instant,
}

impl FrameTarget for VsyncTarget {
    fn observes_display(&self) -> bool {
        true
    }
    fn initialize_renderer(&mut self, state: &mut RenderState) {
        if let Some(qos) = std::env::var("CADENCE_RENDER_QOS")
            .ok()
            .and_then(|v| u32::from_str_radix(&v, 16).ok())
        {
            unsafe { pthread_set_qos_class_self_np(qos, 0) };
        }
        self.inner.initialize_renderer(state);
    }
    fn begin_frame(&mut self, ctx: &mut DirectContext, state: &mut RenderState) -> bool {
        self.begin = Instant::now();
        RENDER_QOS.store(
            unsafe { qos_class_self() },
            std::sync::atomic::Ordering::Relaxed,
        );
        self.inner.begin_frame(ctx, state)
    }
    fn acquire_presentation(&mut self, ctx: &mut DirectContext, state: &mut RenderState) -> bool {
        let m = render_core::metrics::frame_metrics();
        self.log.lock().unwrap().frames.push(FrameRecord {
            begin: self.begin,
            rendered: Instant::now(),
            total_us: m.total_frame_us,
            delta_apply_us: m.delta_apply_us,
            text_layout_us: m.text_layout_us,
            tile_paint_us: m.tile_paint_us,
            compose_us: m.blit_visible_us + m.blit_chrome_us + m.flush_submit_us,
            asset_upgrade_us: m.asset_upgrade_us,
            housekeeping_us: m.housekeeping_us + m.eviction_us + m.staleness_us,
            unattributed_us: m.unattributed_frame_us,
            frame_type: m.frame_type,
            pending: m.tiles_pending_remaining,
            lead_ms: state.animation_lead_ms(),
            cpu_ns: unsafe { clock_gettime_nsec_np(16) },
        });
        self.inner.acquire_presentation(ctx, state)
    }
    fn end_frame(&mut self, ctx: &mut DirectContext) -> FramePresentOutcome {
        let outcome = self.inner.end_frame(ctx);
        let _ = self.display.send((Instant::now(), None));
        outcome
    }
    fn end_frame_observed(
        &mut self,
        ctx: &mut DirectContext,
        presented: PresentedFrameCallback,
    ) -> FramePresentOutcome {
        let outcome = self.inner.end_frame(ctx);
        let _ = self.display.send((Instant::now(), Some(presented)));
        outcome
    }
}

fn spawn_display(
    log: Arc<Mutex<Log>>,
    origin: Instant,
) -> mpsc::Sender<(Instant, Option<PresentedFrameCallback>)> {
    let (tx, rx) = mpsc::channel::<(Instant, Option<PresentedFrameCallback>)>();
    std::thread::spawn(move || {
        // The display is the window server's: not contended by app threads.
        unsafe { pthread_set_qos_class_self_np(0x21, 0) };
        let mut last: Option<Instant> = None;
        while let Ok((submitted, callback)) = rx.recv() {
            // The first vsync tick after submission, one display per tick.
            let since = submitted.saturating_duration_since(origin);
            let ticks = since.as_nanos() / vsync().as_nanos() + 1;
            let mut at = origin + vsync() * ticks as u32;
            if let Some(last) = last {
                if at <= last {
                    at = last + vsync();
                }
            }
            let now = Instant::now();
            if at > now {
                std::thread::sleep(at - now);
            }
            last = Some(at);
            log.lock().unwrap().displayed.push(at);
            if let Some(callback) = callback {
                // Metal reports `presentedTime` on the CACurrentMediaTime clock.
                let behind = Instant::now().saturating_duration_since(at).as_secs_f64();
                callback(objc2_quartz_core::CACurrentMediaTime() - behind);
            }
        }
    });
    tx
}

extern "C" {
    fn qos_class_self() -> u32;
    fn pthread_set_qos_class_self_np(qos: u32, priority: i32) -> i32;
    /// 16 = CLOCK_THREAD_CPUTIME_ID on Darwin.
    fn clock_gettime_nsec_np(clock_id: u32) -> u64;
}
static RENDER_QOS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(u32::MAX);

// ── wire builders ────────────────────────────────────────────────────────────

fn delta(records: &[Vec<u8>], bulk: bool) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&(records.len() as u32).to_le_bytes());
    buf.extend_from_slice(&(if bulk { HEADER_FLAG_BULK } else { 0 }).to_le_bytes());
    for r in records {
        buf.extend_from_slice(r);
    }
    buf
}

fn solid_fills(rgba: u32) -> Vec<u8> {
    let mut fills = Vec::new();
    fills.extend_from_slice(&1u16.to_le_bytes());
    fills.push(1);
    fills.push(BLEND_NORMAL);
    fills.extend_from_slice(&[0u8; 2]);
    fills.extend_from_slice(&1.0f32.to_le_bytes());
    fills.push(PAINT_SOLID);
    fills.extend_from_slice(&rgba.to_le_bytes());
    fills
}

#[allow(clippy::too_many_arguments)]
fn upsert(
    id: u32,
    parent: u32,
    kind: u8,
    visible: bool,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    mask: u16,
    sections: &[u8],
) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&parent.to_le_bytes());
    core[OFFSET_KIND] = kind;
    core[OFFSET_FLAGS] = if visible { CORE_FLAG_VISIBLE } else { 0 };
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&mask.to_le_bytes());
    let mut r = vec![OP_UPSERT, 0, 0, 0];
    r.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
    r.extend_from_slice(&core);
    r.extend_from_slice(sections);
    r
}

fn remove(id: u32) -> Vec<u8> {
    let mut r = vec![OP_REMOVE, 0, 0, 0];
    r.extend_from_slice(&4u32.to_le_bytes());
    r.extend_from_slice(&id.to_le_bytes());
    r
}

const WORDS: &[&str] = &[
    "Design",
    "systems",
    "ship",
    "faster",
    "when",
    "every",
    "component",
    "has",
    "one",
    "owner",
    "and",
    "tokens",
    "describe",
    "intent",
    "not",
    "pixels",
    "teams",
    "review",
    "changes",
    "inline",
];

fn sentence(seed: u32, words: u32) -> String {
    (0..words)
        .map(|i| {
            WORDS[((seed.wrapping_mul(2654435761) >> 7).wrapping_add(i * 7) % WORDS.len() as u32)
                as usize]
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Child `i` of the import: a card (rect) or a text block, on a 4-column grid
/// inside the 1440 × 12230 frame.
fn child(i: u32, visible_root: bool) -> Vec<u8> {
    let _ = visible_root;
    let col = i % 4;
    let row = i / 4;
    let x = 24. + col as f32 * 352.;
    let y = 24. + row as f32 * 24.4;
    let id = FIRST_CHILD + i;
    if i % 5 < 2 {
        let words = 6 + (i % 23);
        let text = sentence(i, words);
        let section = text_fixture::solid_text_section(text, 1, 14.0, 0x1b1d22ff, 1);
        upsert(
            id,
            ROOT,
            KIND_TEXT,
            true,
            x,
            y,
            320.,
            22.,
            SECTION_BIT_TEXT,
            &section,
        )
    } else {
        let rgba = [0xf1f3f6ff, 0xdde3ecff, 0x7c5bf5ff, 0xffffffff][(i % 4) as usize];
        upsert(
            id,
            ROOT,
            KIND_RECT,
            true,
            x,
            y,
            320.,
            20.,
            SECTION_BIT_FILLS,
            &solid_fills(rgba),
        )
    }
}

fn root(visible: bool) -> Vec<u8> {
    upsert(
        ROOT,
        0,
        KIND_FRAME,
        visible,
        0.,
        0.,
        FRAME_W,
        FRAME_H,
        SECTION_BIT_FILLS,
        &solid_fills(0xffffffff),
    )
}

fn placeholder() -> Vec<u8> {
    upsert(
        PLACEHOLDER,
        0,
        KIND_FRAME,
        true,
        0.,
        0.,
        FRAME_W,
        FRAME_H,
        SECTION_BIT_FILLS,
        &solid_fills(0xecedf0ff),
    )
}

fn chrome(elapsed_ms: f32, with_sheen: bool) -> Vec<u8> {
    let tints = [0xecedf0ffu32, 0xfafbfcffu32];
    let n = if with_sheen { 1 } else { 0 };
    let mut bytes = vec![0u8; CHROME_HEADER_SIZE + n * (ANIMATION_INSTANCE_SIZE + 4 * tints.len())];
    bytes[CHROME_HEADER_OFFSET_ANIMATIONCOUNT..CHROME_HEADER_OFFSET_ANIMATIONCOUNT + 2]
        .copy_from_slice(&(n as u16).to_le_bytes());
    bytes[CHROME_HEADER_OFFSET_ANIMATIONVERSION..CHROME_HEADER_OFFSET_ANIMATIONVERSION + 2]
        .copy_from_slice(&(ANIMATION_VERSION as u16).to_le_bytes());
    if !with_sheen {
        return bytes;
    }
    let r = &mut bytes[CHROME_HEADER_SIZE..];
    for (off, value) in [
        (ANIMATION_INSTANCE_OFFSET_ID, 1u32),
        (ANIMATION_INSTANCE_OFFSET_GENERATION, 1),
        (ANIMATION_INSTANCE_OFFSET_CLIP_ID, 1),
        (ANIMATION_INSTANCE_OFFSET_FLAGS, 0),
        (ANIMATION_INSTANCE_OFFSET_TINT_COUNT, tints.len() as u32),
    ] {
        r[off..off + 4].copy_from_slice(&value.to_le_bytes());
    }
    r[ANIMATION_INSTANCE_OFFSET_ELAPSED_MS..ANIMATION_INSTANCE_OFFSET_ELAPSED_MS + 4]
        .copy_from_slice(&elapsed_ms.to_le_bytes());
    for (i, n) in [0., 0., FRAME_W, 0., FRAME_W, FRAME_H, 0., FRAME_H]
        .into_iter()
        .enumerate()
    {
        let off = ANIMATION_INSTANCE_OFFSET_PLACEMENT0 + i * 4;
        r[off..off + 4].copy_from_slice(&n.to_le_bytes());
    }
    for (i, tint) in tints.iter().enumerate() {
        let off = ANIMATION_INSTANCE_SIZE + i * 4;
        r[off..off + 4].copy_from_slice(&tint.to_le_bytes());
    }
    bytes
}

/// A v1 frame commit (no profiler context) of `(tag, body)` records.
fn commit(records: &[(u8, Vec<u8>)]) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&0x465a_4c47u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&(records.len() as u16).to_le_bytes());
    buf.extend_from_slice(&0u32.to_le_bytes());
    for (tag, body) in records {
        buf.push(*tag);
        buf.extend_from_slice(&[0, 0, 0]);
        buf.extend_from_slice(&(body.len() as u32).to_le_bytes());
        buf.extend_from_slice(body);
    }
    buf
}
const TAG_APPLY_DELTAS: u8 = 1;
const TAG_SET_CHROME: u8 = 3;

// ── analysis ─────────────────────────────────────────────────────────────────

fn percentile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return f64::NAN;
    }
    let idx = ((sorted.len() - 1) as f64 * p).round() as usize;
    sorted[idx]
}

struct PhaseStats {
    name: &'static str,
    intervals: usize,
    p50: f64,
    p95: f64,
    max: f64,
    missed_vsyncs: u64,
    duration_ms: f64,
}

fn display_stats(
    name: &'static str,
    displayed: &[Instant],
    from: Instant,
    to: Instant,
) -> PhaseStats {
    let shown: Vec<Instant> = displayed
        .iter()
        .copied()
        .filter(|t| *t >= from && *t < to)
        .collect();
    let mut gaps: Vec<f64> = shown
        .windows(2)
        .map(|w| (w[1] - w[0]).as_secs_f64() * 1000.)
        .collect();
    let missed: u64 = gaps
        .iter()
        .map(|g| ((g / (vsync().as_secs_f64() * 1000.)).round() as u64).saturating_sub(1))
        .sum();
    gaps.sort_by(|a, b| a.partial_cmp(b).unwrap());
    PhaseStats {
        name,
        intervals: gaps.len(),
        p50: percentile(&gaps, 0.5),
        p95: percentile(&gaps, 0.95),
        max: gaps.last().copied().unwrap_or(f64::NAN),
        missed_vsyncs: missed,
        duration_ms: (to - from).as_secs_f64() * 1000.,
    }
}

/// Pose clock vs display clock: a displayed animation frame samples time at
/// its render start; judder is how unevenly pose time advances per display.
fn pose_stats(name: &str, log: &Log, from: Instant, to: Instant) {
    let n = log.frames.len().min(log.displayed.len());
    // (pose instant, display instant) per displayed frame.
    let pairs: Vec<(Instant, Instant)> = (0..n)
        .map(|i| {
            let f = &log.frames[i];
            (
                f.begin + Duration::from_secs_f64(f.lead_ms / 1000.),
                log.displayed[i],
            )
        })
        .filter(|(_, d)| *d >= from && *d < to)
        .collect();
    let mut error: Vec<f64> = pairs
        .iter()
        .map(|(p, d)| {
            (d.duration_since(from).as_secs_f64() - p.duration_since(from).as_secs_f64()) * 1000.
        })
        .collect();
    let mut judder: Vec<f64> = pairs
        .windows(2)
        .map(|w| {
            let pose = (w[1].0 - w[0].0).as_secs_f64() * 1000.;
            let shown = (w[1].1 - w[0].1).as_secs_f64() * 1000.;
            (pose - shown).abs()
        })
        .collect();
    error.sort_by(|a, b| a.partial_cmp(b).unwrap());
    judder.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!(
        "  pose    {name:<7} display-pose p5={:6.2} p50={:6.2} p95={:6.2} | |pose step - display step| p50={:5.2} p95={:6.2} max={:6.2} ms",
        percentile(&error, 0.05),
        percentile(&error, 0.5),
        percentile(&error, 0.95),
        percentile(&judder, 0.5),
        percentile(&judder, 0.95),
        judder.last().copied().unwrap_or(f64::NAN),
    );
}

fn frame_stats(name: &str, frames: &[FrameRecord], from: Instant, to: Instant) {
    let fs: Vec<&FrameRecord> = frames
        .iter()
        .filter(|f| f.begin >= from && f.begin < to)
        .collect();
    if fs.is_empty() {
        return;
    }
    let mut totals: Vec<f64> = fs.iter().map(|f| f.total_us as f64 / 1000.).collect();
    totals.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let sum = |f: fn(&FrameRecord) -> u32| fs.iter().map(|r| f(r) as f64).sum::<f64>() / 1000.;
    // Idle on the render thread between frames (message handling + waiting).
    let mut between: Vec<f64> = fs
        .windows(2)
        .map(|w| (w[1].begin - w[0].rendered).as_secs_f64() * 1000.)
        .collect();
    between.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!(
        "  {name:<10} frames={:4} render p50={:6.2} p95={:6.2} max={:6.2} ms | sums ms: delta_apply={:7.1} text_layout={:7.1} tile_paint={:7.1} compose={:6.1} asset_up={:5.1} housekeep={:5.1} unattr={:6.1} | partial={} | gap(rendered->next begin) p95={:6.2} max={:6.2}",
        fs.len(),
        percentile(&totals, 0.5),
        percentile(&totals, 0.95),
        totals.last().unwrap(),
        sum(|r| r.delta_apply_us),
        sum(|r| r.text_layout_us),
        sum(|r| r.tile_paint_us),
        sum(|r| r.compose_us),
        sum(|r| r.asset_upgrade_us),
        sum(|r| r.housekeeping_us),
        sum(|r| r.unattributed_us),
        fs.iter().filter(|f| f.frame_type == 1).count(),
        percentile(&between, 0.95),
        between.last().copied().unwrap_or(0.),
    );
    // The five longest frames, attributed.
    let mut worst: Vec<&&FrameRecord> = fs.iter().collect();
    worst.sort_by_key(|f| std::cmp::Reverse(f.total_us));
    for f in worst.iter().take(3) {
        println!(
            "      worst: total={:6.2} delta={:6.2} text={:6.2} tiles={:6.2} compose={:5.2} unattr={:6.2} pending={}",
            f.total_us as f64 / 1000.,
            f.delta_apply_us as f64 / 1000.,
            f.text_layout_us as f64 / 1000.,
            f.tile_paint_us as f64 / 1000.,
            f.compose_us as f64 / 1000.,
            f.unattributed_us as f64 / 1000.,
            f.pending,
        );
    }
}

struct Scenario {
    nodes: u32,
    slices: u32,
    slice_interval: Duration,
    /// Re-send the animation instances with every slice (today's `lease.set`
    /// on every scene change re-encodes them into chrome).
    resend_chrome_each_slice: bool,
    /// Only the placeholder and its sheen, for `empty_ms`.
    empty_ms: Option<u64>,
}

/// Shown frames' `display time − animation time`, in ms.
fn pose_errors(log: &Log, from: Instant, to: Instant) -> Vec<f64> {
    let n = log.frames.len().min(log.displayed.len());
    (0..n)
        .filter(|&i| log.displayed[i] >= from && log.displayed[i] < to)
        .map(|i| {
            let f = &log.frames[i];
            let pose = f.begin + Duration::from_secs_f64(f.lead_ms.max(0.) / 1000.);
            (log.displayed[i].duration_since(from).as_secs_f64()
                - pose.duration_since(from).as_secs_f64())
                * 1000.
        })
        .collect()
}

fn run(label: &str, scenario: &Scenario) -> (Vec<PhaseStats>, Vec<f64>) {
    if let Some(qos) = std::env::var("CADENCE_SPAWN_QOS")
        .ok()
        .and_then(|v| u32::from_str_radix(&v, 16).ok())
    {
        unsafe { pthread_set_qos_class_self_np(qos, 0) };
    }
    let log = Arc::new(Mutex::new(Log::default()));
    let origin = Instant::now();
    let display = spawn_display(Arc::clone(&log), origin);
    let target_log = Arc::clone(&log);
    let build = move || {
        let mut metal = render_core::platform::metal::make_context()?;
        let screen =
            render_core::platform::metal::offscreen_surface(&mut metal.skia, SURFACE_W, SURFACE_H)?;
        Some(BuiltTarget {
            ctx: metal.skia,
            screen,
            target: Box::new(VsyncTarget {
                inner: Box::new(render_core::platform::metal::TimedOffscreenTarget::new(
                    metal.queue,
                )),
                log: target_log,
                display,
                begin: Instant::now(),
            }),
            resize: Box::new(render_core::platform::metal::offscreen_surface),
        })
    };
    let viewport = Viewport {
        scale: SCALE,
        dpr: DPR,
        surface_w: SURFACE_W as f32,
        surface_h: SURFACE_H as f32,
        ..Viewport::default()
    };
    let host = Arc::new(
        RenderHost::spawn(
            build,
            HostConfig {
                viewport,
                budget: None,
                frame_budget_ms: 16.0,
                render_drive: RenderDrivePolicy::Autonomous,
            },
        )
        .expect("Metal required"),
    );
    host.set_background(0xf5f5f7, 0xd0d0d8, 1).unwrap();
    let inter = include_bytes!("../src/text/text_fonts/Inter-Regular.ttf").to_vec();
    host.register_font(1, 1, inter, 400, 0, 0).unwrap();
    let clip = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/animations/sheen-5.bin"
    ))
    .unwrap();
    host.register_animation_clip(1, clip).unwrap();

    let started = Instant::now();
    let elapsed = || started.elapsed().as_secs_f32() * 1000.;
    // Placeholder + sheen.
    assert_eq!(
        host.frame_commit(commit(&[
            (TAG_APPLY_DELTAS, delta(&[placeholder()], true)),
            (TAG_SET_CHROME, chrome(0., true)),
        ]))
        .unwrap(),
        0
    );
    std::thread::sleep(Duration::from_millis(500)); // warm up (first bakes)
    let a0 = Instant::now();
    let empty_ms = scenario
        .empty_ms
        .or_else(|| std::env::var_os("CADENCE_EMPTY").map(|_| 6000));
    if let Some(empty_ms) = empty_ms {
        // Input probes: a chrome change (a 1-unit tint step) at uneven times;
        // each one's next frame is a Fresh frame.
        let mut probes = Vec::new();
        let mut toggle = false;
        while a0.elapsed() < Duration::from_millis(empty_ms) {
            std::thread::sleep(Duration::from_micros(
                97_000 + (probes.len() as u64 * 7_919) % 13_000,
            ));
            toggle = !toggle;
            let mut bytes = chrome(elapsed(), true);
            if toggle {
                let off = CHROME_HEADER_SIZE + ANIMATION_INSTANCE_SIZE;
                bytes[off..off + 4].copy_from_slice(&0xecedf1ffu32.to_le_bytes());
            }
            let sent = Instant::now();
            host.frame_commit(commit(&[(TAG_SET_CHROME, bytes)]))
                .unwrap();
            probes.push(sent);
        }
        let b0 = Instant::now();
        drop(host);
        std::thread::sleep(Duration::from_millis(100));
        let log = log.lock().unwrap();
        let p = display_stats("empty", &log.displayed, a0, b0);
        println!(
            "\n=== {label} empty === (render thread qos=0x{:x})",
            RENDER_QOS.load(std::sync::atomic::Ordering::Relaxed)
        );
        println!(
            "  display {:<7} {:6.0} ms: intervals={:4} p50={:6.2} p95={:6.2} max={:7.2} ms missed_vsyncs={}",
            p.name, p.duration_ms, p.intervals, p.p50, p.p95, p.max, p.missed_vsyncs
        );
        pose_stats("empty", &log, a0, b0);
        frame_stats("empty", &log.frames, a0, b0);
        let n = log.frames.len().min(log.displayed.len());
        let mut input: Vec<f64> = probes
            .iter()
            .filter_map(|sent| {
                (0..n)
                    .find(|&i| log.frames[i].begin > *sent)
                    .map(|i| (log.displayed[i] - *sent).as_secs_f64() * 1000.)
            })
            .collect();
        input.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let window: Vec<&FrameRecord> = log
            .frames
            .iter()
            .filter(|f| f.begin >= a0 && f.begin < b0)
            .collect();
        let secs = (b0 - a0).as_secs_f64();
        let cpu_ms = (window.last().unwrap().cpu_ns - window[0].cpu_ns) as f64 / 1e6;
        let render_ms: f64 = window.iter().map(|f| f.total_us as f64 / 1000.).sum();
        println!(
            "  cost    frames/s={:6.1} render-thread CPU={:6.1} ms/s (render() {:5.1} ms/s) | input->display p50={:6.2} p95={:6.2} max={:6.2} ms (n={})",
            window.len() as f64 / secs,
            cpu_ms / secs,
            render_ms / secs,
            percentile(&input, 0.5),
            percentile(&input, 0.95),
            input.last().copied().unwrap_or(f64::NAN),
            input.len()
        );
        let errors = pose_errors(&log, a0, b0);
        return (vec![p], errors);
    }
    std::thread::sleep(Duration::from_millis(2000));
    let b0 = Instant::now();
    let per_slice = scenario.nodes / scenario.slices;
    let mut commit_rtts = Vec::new();
    for s in 0..scenario.slices {
        let mut records = Vec::new();
        if s == 0 {
            records.push(root(false));
        }
        for i in s * per_slice..(s + 1) * per_slice {
            records.push(child(i, false));
        }
        let mut frame = vec![(TAG_APPLY_DELTAS, delta(&records, false))];
        if scenario.resend_chrome_each_slice {
            frame.push((TAG_SET_CHROME, chrome(elapsed(), true)));
        }
        let t = Instant::now();
        assert_eq!(host.frame_commit(commit(&frame)).unwrap(), 0);
        commit_rtts.push(t.elapsed().as_secs_f64() * 1000.);
        std::thread::sleep(scenario.slice_interval.saturating_sub(t.elapsed()));
    }
    let c0 = Instant::now();
    // Reveal: flip the root, drop the placeholder; the sheen keeps playing.
    let t = Instant::now();
    assert_eq!(
        host.frame_commit(commit(&[
            (
                TAG_APPLY_DELTAS,
                delta(&[root(true), remove(PLACEHOLDER)], false)
            ),
            (TAG_SET_CHROME, chrome(elapsed(), true)),
        ]))
        .unwrap(),
        0
    );
    let reveal_rtt = t.elapsed().as_secs_f64() * 1000.;
    std::thread::sleep(Duration::from_millis(2500));
    let d0 = Instant::now();
    std::thread::sleep(Duration::from_millis(1500));
    let e0 = Instant::now();
    drop(host);
    std::thread::sleep(Duration::from_millis(100));

    let log = log.lock().unwrap();
    let phases = vec![
        display_stats("idle", &log.displayed, a0, b0),
        display_stats("stream", &log.displayed, b0, c0),
        display_stats("reveal", &log.displayed, c0, d0),
        display_stats("after", &log.displayed, d0, e0),
    ];
    println!(
        "\n=== {label} === (spawning thread qos=0x{:x}, render thread qos=0x{:x})",
        unsafe { qos_class_self() },
        RENDER_QOS.load(std::sync::atomic::Ordering::Relaxed)
    );
    let mut rtts = commit_rtts.clone();
    rtts.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!(
        "  slice frame_commit round trip ms: p50={:.2} max={:.2}; reveal commit {:.2}",
        percentile(&rtts, 0.5),
        rtts.last().unwrap(),
        reveal_rtt
    );
    for p in &phases {
        println!(
            "  display {:<7} {:6.0} ms: intervals={:4} p50={:6.2} p95={:6.2} max={:7.2} ms missed_vsyncs={}",
            p.name, p.duration_ms, p.intervals, p.p50, p.p95, p.max, p.missed_vsyncs
        );
    }
    pose_stats("idle", &log, a0, b0);
    pose_stats("stream", &log, b0, c0);
    pose_stats("reveal", &log, c0, d0);
    pose_stats("after", &log, d0, e0);
    frame_stats("idle", &log.frames, a0, b0);
    frame_stats("stream", &log.frames, b0, c0);
    frame_stats("reveal", &log.frames, c0, d0);
    frame_stats("after", &log.frames, d0, e0);
    (phases, Vec::new())
}

#[test]
#[ignore = "measurement; run explicitly with --ignored --nocapture"]
fn import_animation_cadence() {
    let runs: u32 = std::env::var("CADENCE_RUNS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(3);
    let nodes: u32 = std::env::var("CADENCE_NODES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(2000);
    let slices: u32 = std::env::var("CADENCE_SLICES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(10);
    let resend = std::env::var("CADENCE_RESEND")
        .map(|v| v != "0")
        .unwrap_or(true);
    let interval: u64 = std::env::var("CADENCE_INTERVAL_MS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(100);
    // Busy threads standing in for the web content process + IPC under load.
    let contention: usize = std::env::var("CADENCE_CONTENTION")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let busy: Vec<_> = (0..contention)
        .map(|_| {
            let stop = Arc::clone(&stop);
            std::thread::spawn(move || {
                let mut x = 0u64;
                while !stop.load(std::sync::atomic::Ordering::Relaxed) {
                    x = x.wrapping_mul(6364136223846793005).wrapping_add(1);
                }
                std::hint::black_box(x);
            })
        })
        .collect();
    for run_index in 0..runs {
        run(
            if run_index == 0 { "run 1" } else { "run n" },
            &Scenario {
                nodes,
                slices,
                slice_interval: Duration::from_millis(interval),
                resend_chrome_each_slice: resend,
                empty_ms: None,
            },
        );
    }
    stop.store(true, std::sync::atomic::Ordering::Relaxed);
    for t in busy {
        t.join().unwrap();
    }
}

/// With a display reporting when it shows each frame, every animation pose is
/// sampled for that moment, not for when its frame started rendering.
#[test]
fn animation_poses_are_sampled_at_the_predicted_present_time() {
    let (_, errors) = run(
        "poses",
        &Scenario {
            nodes: 0,
            slices: 1,
            slice_interval: Duration::ZERO,
            resend_chrome_each_slice: false,
            empty_ms: Some(1500),
        },
    );
    assert!(errors.len() > 60, "frames shown: {}", errors.len());
    let mut off: Vec<f64> = errors.iter().map(|e| e.abs()).collect();
    off.sort_by(f64::total_cmp);
    // Render-start sampling puts every pose 1–2 refreshes (17–33 ms) early.
    // A frame that misses its refresh is one refresh off, so allow a few.
    let p75 = off[off.len() * 3 / 4];
    assert!(p75 < 1.5, "pose to present p75 {p75:.2} ms; all {off:?}");
}
