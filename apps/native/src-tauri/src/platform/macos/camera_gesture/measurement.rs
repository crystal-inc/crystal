//! Opt-in embedded performance rig. Only wheel deltas and camera geometry
//! cross the queue. No file IO, formatting or waits on AppKit or Metal.
use std::io::Write;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{
    mpsc::{sync_channel, SyncSender},
    OnceLock,
};

struct Event(&'static str, f64, f64, [f32; 3], bool);
static SINK: OnceLock<SyncSender<Event>> = OnceLock::new();
static DROPPED: AtomicU64 = AtomicU64::new(0);

fn record(event: Event) {
    if SINK.get().is_some_and(|sink| sink.try_send(event).is_err()) {
        DROPPED.fetch_add(1, Ordering::Relaxed);
    }
}

pub(super) fn install() {
    let Some(path) = std::env::var_os("CRYSTAL_CAMERA_METRICS") else {
        return;
    };
    let Ok(mut file) = std::fs::OpenOptions::new()
        .append(true)
        .create(true)
        .open(path)
    else {
        return;
    };
    let (sender, events) = sync_channel(4096);
    if SINK.set(sender).is_err() {
        return;
    }
    std::thread::spawn(move || {
        while let Ok(Event(kind, time, source, [x, y, z], flag)) = events.recv() {
            let lost = DROPPED.load(Ordering::Relaxed);
            if writeln!(
                file,
                "{kind},{time:.6},{source:.6},{x},{y},{z},{},{lost}",
                u8::from(flag)
            )
            .is_err()
            {
                break;
            }
        }
    });
    render_core::platform::metal::observe_camera_output(|shown, submitted, pose, preview| {
        record(Event("metal", shown, submitted, pose, preview));
    });
}

pub(super) fn input(raw: f64, at: f64, delta: [f32; 2], zoom: bool, accepted: bool) {
    record(Event(
        "input",
        at,
        raw,
        [delta[0], delta[1], u8::from(zoom) as f32],
        accepted,
    ));
}

pub(super) fn receipt(raw: f64, camera: [f32; 6], matched: bool) {
    let [tx, ty, scale, ..] = camera;
    record(Event(
        "editor",
        objc2_quartz_core::CACurrentMediaTime() * 1000.,
        raw,
        [tx * scale, ty * scale, scale],
        matched,
    ));
}
