//! macOS-only editor host for the Blood experiment. AppKit owns the window,
//! Blood owns the session and UI, and RenderHost owns the real Metal surface.
mod document;
mod presentation;
mod scene;

use document::Document;
use objc2::rc::Retained;
use objc2_quartz_core::CAMetalLayer;
use presentation::{Pose, Sample, Stream};
use render_core::native_api::{HostConfig, RenderDrivePolicy, RenderHost};
use render_core::platform::metal::{LayerTarget, SendLayer};
use render_core::render::Viewport;
use std::ffi::{c_char, c_void, CString};
use std::sync::{Arc, OnceLock};
use std::time::Instant;

#[repr(C)]
#[derive(Default, Debug, Clone, Copy)]
struct EditorNode {
    id: u32,
    parent: u32,
    kind: u32,
    depth: u32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
}

#[derive(Default, Debug, Clone, Copy)]
#[repr(C)]
struct EditorView {
    tx: f64,
    ty: f64,
    scale: f32,
    width: f32,
    height: f32,
    selected: u32,
    tool: u32,
    undo: bool,
    redo: bool,
    dragging: bool,
}

#[repr(C)]
struct EditorEvent {
    kind: u32,
    id: u32,
    x: f32,
    y: f32,
    dx: f32,
    dy: f32,
}

#[repr(C)]
struct Snapshot {
    view: EditorView,
    selected: EditorNode,
    rows: *const EditorNode,
    count: usize,
    selected_row: usize,
}

#[link(name = "AppKit", kind = "framework")]
unsafe extern "C" {}
#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {}
#[link(name = "Metal", kind = "framework")]
unsafe extern "C" {}
#[link(name = "QuartzCore", kind = "framework")]
unsafe extern "C" {}
#[link(name = "crystal_editor", kind = "static")]
unsafe extern "C" {
    fn crystal_window_run(owner: *mut c_void, demo: bool, replay: bool) -> i32;
    fn crystal_editor_new(view: &mut EditorView) -> u64;
    fn crystal_editor_drop(model: u64);
    fn crystal_editor_event(
        model: u64,
        view: &mut EditorView,
        nodes: *mut EditorNode,
        count: usize,
        event: &EditorEvent,
    ) -> u32;
    fn blood_last_trap_code() -> i32;
    fn blood_last_trap_msg() -> *const c_char;
}

fn checked<T>(value: T) -> T {
    // SAFETY: diagnostics belong to this thread until its next Blood call.
    let code = unsafe { blood_last_trap_code() };
    if code != 0 {
        let msg = unsafe { blood_last_trap_msg() };
        let reason = if msg.is_null() {
            "unknown".into()
        } else {
            unsafe { std::ffi::CStr::from_ptr(msg) }.to_string_lossy()
        };
        panic!("Blood editor trap {code}: {reason}")
    }
    value
}

struct Editor {
    start: Instant,
    doc: Document,
    view: EditorView,
    model: u64,
    seq: u64,
    dpr: f32,
    stream: Option<Stream>,
    host: Option<Arc<RenderHost>>,
    positions: std::collections::HashMap<u32, usize>,
}

static NAMES: OnceLock<std::collections::HashMap<u32, CString>> = OnceLock::new();

#[no_mangle]
extern "C" fn crystal_editor_name(id: u32) -> *const c_char {
    NAMES
        .get()
        .and_then(|names| names.get(&id))
        .map_or(std::ptr::null(), |s| s.as_ptr())
}

// The window is synchronous, runs on the main thread, and never retains owner
// after crystal_window_run returns. Every callback is a separate exclusive borrow.
fn with_editor<T: Default>(owner: *mut c_void, call: impl FnOnce(&mut Editor) -> T) -> T {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        // SAFETY: owner is the Editor in main, see the lifetime contract above.
        call(unsafe { &mut *owner.cast::<Editor>() })
    }));
    result.unwrap_or_else(|_| {
        eprintln!("native editor callback failed");
        std::process::abort()
    })
}

#[no_mangle]
extern "C" fn crystal_attach(
    owner: *mut c_void,
    raw: *mut CAMetalLayer,
    width: f32,
    height: f32,
    dpr: f32,
    snapshot: &mut Snapshot,
) -> bool {
    with_editor(owner, |e| {
        // SAFETY: AppKit retains the view's Metal layer on the main thread.
        // RenderHost coordinates device, queue and drawable access on its thread.
        let layer = unsafe { Retained::retain(raw) }.expect("attached CAMetalLayer");
        let layer = unsafe { SendLayer::new_unchecked(layer) };
        let w = (width * dpr).round() as i32;
        let h = (height * dpr).round() as i32;
        let host = RenderHost::spawn(
            move || LayerTarget::build(layer, w, h),
            HostConfig {
                viewport: Viewport {
                    scale: 1.,
                    dpr,
                    surface_w: w as f32,
                    surface_h: h as f32,
                    ..Default::default()
                },
                budget: None,
                frame_budget_ms: 16.,
                render_drive: RenderDrivePolicy::Autonomous,
            },
        )
        .expect("Metal host");
        e.doc.register(&host);
        let status = host
            .apply_deltas(std::mem::take(&mut e.doc.bytes))
            .expect("scene channel");
        if status < 0 {
            eprintln!("scene rejected: {status}");
            host.shutdown();
            return false;
        }
        e.dpr = dpr;
        e.view = EditorView {
            width,
            height,
            scale: 1.,
            ..Default::default()
        };
        if e.doc.modern {
            e.view.tx = width as f64 * 0.5 - 120.;
            e.view.ty = height as f64 * 0.5 - 220.;
        }
        e.model = checked(unsafe { crystal_editor_new(&mut e.view) });
        assert_ne!(e.model, 0);
        if e.doc.demo {
            e.apply(&EditorEvent {
                kind: 12,
                id: 0,
                x: 0.,
                y: 0.,
                dx: 0.,
                dy: 0.,
            });
        }
        let v = e.view;
        host.set_camera_presentation_owner(Some(presentation::OWNER));
        host.set_viewport(v.tx as f32, v.ty as f32, v.scale, w as f32, h as f32, dpr)
            .expect("viewport");
        let host = Arc::new(host);
        e.stream = Some(Stream::spawn(
            Arc::clone(&host),
            std::env::var_os("CRYSTAL_NATIVE_REPORT").is_some(),
        ));
        e.host = Some(host);
        *snapshot = e.snapshot();
        eprintln!(
            "loaded nodes={} canvas={}x{} dpr={} app_ready_ms={:.2}",
            e.doc.nodes.len(),
            width,
            height,
            dpr,
            e.start.elapsed().as_secs_f64() * 1000.
        );
        true
    })
}

impl Editor {
    fn snapshot(&self) -> Snapshot {
        let pos = self.positions.get(&self.view.selected).copied();
        Snapshot {
            view: self.view,
            selected: pos.map(|i| self.doc.nodes[i]).unwrap_or_default(),
            rows: self.doc.nodes.as_ptr(),
            count: self.doc.nodes.len(),
            selected_row: pos.unwrap_or_default(),
        }
    }

    fn apply(&mut self, event: &EditorEvent) -> u32 {
        // SAFETY: the model handle is live and the mutable slice cannot resize.
        checked(unsafe {
            crystal_editor_event(
                self.model,
                &mut self.view,
                self.doc.nodes.as_mut_ptr(),
                self.doc.nodes.len(),
                event,
            )
        })
    }

    fn stop(&mut self) {
        if let (Some(stream), Some(host)) = (self.stream.take(), self.host.take()) {
            let rows = stream.finish(&host);
            if let Some(path) = std::env::var_os("CRYSTAL_NATIVE_REPORT") {
                std::fs::write(
                    path,
                    serde_json::to_vec(&rows).expect("presentation report"),
                )
                .expect("write report");
            }
        }
        if self.model != 0 {
            unsafe { crystal_editor_drop(std::mem::take(&mut self.model)) };
            checked(());
        }
    }
}

#[no_mangle]
extern "C" fn crystal_dispatch(
    owner: *mut c_void,
    event: &EditorEvent,
    dpr: f32,
    phase: u32,
    input_ms: f64,
    out: &mut Snapshot,
) {
    with_editor(owner, |e| {
        let old = e.view;
        let changed = e.apply(event);
        let v = e.view;
        let host = e.host.as_ref().unwrap();
        let resize = (old.width, old.height, e.dpr) != (v.width, v.height, dpr);
        if resize {
            e.dpr = dpr;
            host.resize_surface(
                (v.width * dpr).round() as i32,
                (v.height * dpr).round() as i32,
            )
            .expect("resize");
        }
        if changed != 0 {
            if let Some([x, y, w, h]) = scene::local_box(&e.doc.nodes, changed) {
                host.set_modifier_box(changed, x, y, w, h, 0., 0., false)
                    .expect("publish geometry");
            }
        }
        if resize || event.kind == 16 || (v.tx, v.ty, v.scale) != (old.tx, old.ty, old.scale) {
            e.seq += 1;
            // The editor keeps the exact position across inputs. As in Crystal,
            // snap only the published pan or settled zoom to backing pixels.
            let mut view = v;
            if matches!(event.kind, 4 | 16) {
                let pixels = f64::from(dpr) * f64::from(v.scale);
                let snap = |value: f64| (value * pixels + 0.5).floor() / pixels;
                view.tx = snap(v.tx);
                view.ty = snap(v.ty);
            }
            let pose = Pose {
                view,
                dpr,
                sample: Sample {
                    seq: e.seq,
                    phase,
                    input_ms,
                },
            };
            // The desktop client's early camera mailbox is independent of
            // ordered commits. Both receive precisely the same absolute pose.
            host.set_camera_presentation_pose(presentation::OWNER, e.seq, 0, pose.values());
            e.stream.as_ref().unwrap().submit(pose);
        } else if phase != 0 {
            e.seq += 1;
            e.stream.as_mut().unwrap().unchanged(Sample {
                seq: e.seq,
                phase,
                input_ms,
            });
        }
        *out = e.snapshot();
    })
}

#[no_mangle]
extern "C" fn crystal_full(owner: *mut c_void) -> bool {
    with_editor(owner, |e| {
        let Ok(s) = e.host.as_ref().unwrap().read_presentation_state() else {
            return false;
        };
        s.scene_generation > 0 && s.presented_scene_generation == Some(s.scene_generation)
    })
}

#[no_mangle]
extern "C" fn crystal_still(owner: *mut c_void, path: *const c_char) {
    with_editor(owner, |e| {
        let path = unsafe { std::ffi::CStr::from_ptr(path) }.to_string_lossy();
        if let Ok(Some(image)) = e.host.as_ref().unwrap().screen_still(8192) {
            eprintln!("still {}x{} at {}", image.width, image.height, path);
            std::fs::write(path.as_ref(), image.pixels).expect("write native still");
        }
    })
}

fn main() -> Result<(), String> {
    let start = Instant::now();
    let mut doc = Document::load(
        std::env::args_os()
            .nth(1)
            .filter(|s| !s.to_string_lossy().starts_with("-psn_"))
            .map(Into::into),
    )?;
    if doc.demo {
        for (id, name) in [
            (1, "Kinetic Forms"),
            (2, "Form Field"),
            (3, "Folio"),
            (5, "Kinetic"),
            (6, "Forms"),
            (8, "Volume"),
            (9, "Mass"),
            (10, "Concentric mass"),
            (42, "Orbit study"),
            (50, "Interval and drift"),
        ] {
            doc.names.insert(id, CString::new(name).unwrap());
        }
    }
    let _ = NAMES.set(std::mem::take(&mut doc.names));
    let demo = doc.demo;
    let positions = doc
        .nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (n.id, i))
        .collect();
    let mut editor = Editor {
        start,
        doc,
        positions,
        model: 0,
        seq: 0,
        dpr: 1.,
        host: None,
        stream: None,
        view: EditorView::default(),
    };
    let replay = std::env::var_os("CRYSTAL_NATIVE_REPORT").is_some();
    // SAFETY: all callbacks finish before AppKit releases the last view and returns.
    let code = unsafe { crystal_window_run(std::ptr::from_mut(&mut editor).cast(), demo, replay) };
    editor.stop();
    if code == 0 {
        Ok(())
    } else {
        Err(format!("native host exited with {code}"))
    }
}
