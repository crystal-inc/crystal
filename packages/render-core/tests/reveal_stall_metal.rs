//! MEASUREMENT (ignored by default): the frames after a large imported page is
//! revealed — many big images plus shadows and blurs — while the camera zooms
//! and pans, then settles.
//!
//! The scene is shaped like a web import: one root frame staged hidden, 181
//! image cards with drop shadows, blurred decorative blobs and a background-blur
//! header. The root is revealed by one visibility flip, then the camera zooms
//! in, pans, zooms out and rests. Every frame's wall time and `FrameMetrics` are
//! recorded; the summary reports max / p95 frame time and time to settled, and
//! the settled pixels are hashed so a change can be checked for identity.
//!
//! Run:
//!   cargo test --release --features metal --test reveal_stall_metal -- --ignored --nocapture
//! `REVEAL_ENCODED=1` registers JPEG bytes instead of decoded RGBA.
//! `REVEAL_TEXT=n` adds `n` text nodes to every card (a title and wrapped
//! copy), so the page carries the text a web import does.
//! `REVEAL_WEB=1` puts every row in a frame with a background image, and
//! `REVEAL_ROOT_IMAGE=1` gives the page itself one, as web imports do.
//! `REVEAL_DEPTH=d` nests each card's content `d` frames deep, and
//! `REVEAL_INSTANCES=n` makes every `n`th card an instance of one component.
//! `REVEAL_ZOOM_ONLY=1` replaces the script with a continuous zoom in and out.
//! `REVEAL_WARMUP=1` first runs the idle pipeline warm-up to completion on its
//! own thread and context, as the native host does once the canvas is idle.
//!
//! COLD PROCESS. Metal caches compiled shaders on disk per application, so a
//! second launch of the same binary is already warm. To measure the first-use
//! compile a fresh install pays, run the binary from inside a throwaway `.app`
//! bundle with a unique `CFBundleIdentifier` (an empty cache directory); the
//! `first_frame_ms` / `first_frames_max_ms` line reports the spike.
#![cfg(all(target_os = "macos", feature = "metal"))]

#[path = "support/text_fixture.rs"]
mod text_fixture;

use std::time::Instant;

use objc2::rc::Retained;
use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};
use skia_safe::{
    gpu::{self, mtl, Budgeted, SurfaceOrigin},
    surfaces, AlphaType, ColorType, EncodedImageFormat, ImageInfo,
};

use render_core::delta::generated_layout_v2::*;
use render_core::metrics::frame_metrics;
use render_core::render::{Clock, FrameType, RenderState, Viewport};

const SURFACE_W: i32 = 2880;
const SURFACE_H: i32 = 1800;
const DPR: f32 = 2.0;
const ROOT: u32 = 2;
const IMAGES: u32 = 181;
const ASSET_W: u32 = 960;
const ASSET_H: u32 = 640;
const BUDGET_MS: f64 = 16.0;

struct InstantClock {
    start: Instant,
}
impl Clock for InstantClock {
    fn now_ms(&self) -> f64 {
        self.start.elapsed().as_secs_f64() * 1000.0
    }
}

#[allow(clippy::too_many_arguments)]
fn core(
    id: u32,
    parent: u32,
    kind: u8,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    mask: u16,
    flags: u8,
) -> Vec<u8> {
    let mut c = vec![0u8; UPSERT_CORE_SIZE];
    c[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    c[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&parent.to_le_bytes());
    c[OFFSET_KIND] = kind;
    c[OFFSET_FLAGS] = flags;
    c[OFFSET_BLENDMODE] = BLEND_NORMAL;
    c[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    c[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    c[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    c[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    c[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    c[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&mask.to_le_bytes());
    c
}

fn fills(rgba: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes());
    b.push(1);
    b.push(BLEND_NORMAL);
    b.extend_from_slice(&[0u8; 2]);
    b.extend_from_slice(&1.0f32.to_le_bytes());
    b.push(PAINT_SOLID);
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

fn effect(kind: u8, rgba: u32, offset: (f32, f32), radius: f32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes());
    b.push(kind);
    b.push(1);
    b.push(BLEND_NORMAL);
    b.push(0);
    b.extend_from_slice(&rgba.to_le_bytes());
    b.extend_from_slice(&offset.0.to_le_bytes());
    b.extend_from_slice(&offset.1.to_le_bytes());
    b.extend_from_slice(&radius.to_le_bytes());
    b.extend_from_slice(&0f32.to_le_bytes());
    b
}

fn image_section(asset: u32) -> Vec<u8> {
    let mut b = asset.to_le_bytes().to_vec();
    b.push(IMAGE_FIT_COVER);
    b.extend_from_slice(&[0u8; 3]);
    b
}

/// A FILLS section holding one image paint of `asset`.
fn image_fill(asset: u32) -> Vec<u8> {
    let mut fill = 1u16.to_le_bytes().to_vec();
    fill.extend_from_slice(&[1, BLEND_NORMAL, 0, 0]);
    fill.extend_from_slice(&1f32.to_le_bytes());
    fill.push(PAINT_IMAGE);
    fill.extend(image_section(asset));
    fill
}

fn upsert(buf: &mut Vec<u8>, core: &[u8], sections: &[u8]) {
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]);
    buf.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
    buf.extend_from_slice(core);
    buf.extend_from_slice(sections);
}

fn header(count: u32, flags: u16) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&DELTA_MAGIC_BYTES);
    b.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    b.extend_from_slice(&count.to_le_bytes());
    b.extend_from_slice(&flags.to_le_bytes());
    b
}

const COLS: u32 = 3;
const CARD_W: f32 = 440.;
const CARD_H: f32 = 360.;
const GAP: f32 = 30.;

fn text_per_card() -> u32 {
    std::env::var("REVEAL_TEXT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0)
}

fn rows() -> u32 {
    IMAGES.div_ceil(COLS)
}

fn page_h() -> f32 {
    120. + rows() as f32 * (CARD_H + GAP)
}

fn root(visible: bool) -> (Vec<u8>, Vec<u8>) {
    let flags = CORE_FLAG_CLIP_CONTENT | if visible { CORE_FLAG_VISIBLE } else { 0 };
    (
        core(
            ROOT,
            0,
            KIND_FRAME,
            0.,
            0.,
            1440.,
            page_h(),
            SECTION_BIT_FILLS,
            flags,
        ),
        if std::env::var("REVEAL_ROOT_IMAGE").is_ok() {
            // The page itself has a background image: one image-filled frame
            // owns every node.
            image_fill(1000)
        } else {
            fills(0xf4f4f6ff)
        },
    )
}

/// The staged page: hidden root, cards, images, blobs, a blurred header.
/// `REVEAL_HIDE=card,image,blob,header` stages those nodes hidden, to find
/// which family a frame's cost belongs to.
fn shown(class: &str) -> u8 {
    let hidden = std::env::var("REVEAL_HIDE").unwrap_or_default();
    if hidden.split(',').any(|h| h == class) {
        0
    } else {
        CORE_FLAG_VISIBLE
    }
}

/// Id of the component instances draw (`REVEAL_INSTANCES`).
const VARIANT: u32 = 900_000;

/// `REVEAL_INSTANCES=n` makes every `n`th card an instance of one component.
fn instance_every() -> Option<u32> {
    std::env::var("REVEAL_INSTANCES")
        .ok()
        .and_then(|v| v.parse().ok())
        .filter(|&n| n > 0)
}

/// `REVEAL_DEPTH=d` nests every card's content `d` frames deep.
fn card_depth() -> u32 {
    std::env::var("REVEAL_DEPTH")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0)
}

/// One card at `(x, y)` in `parent`: its content nested `card_depth()` frames
/// deep, then a shadowed panel, an image of `asset` and the text. Returns the
/// nodes written.
fn card(
    buf: &mut Vec<u8>,
    id: &mut u32,
    mut parent: u32,
    mut x: f32,
    mut y: f32,
    asset: u32,
) -> u32 {
    let mut count = 0;
    for _ in 0..card_depth() {
        upsert(
            buf,
            &core(
                *id,
                parent,
                KIND_FRAME,
                x,
                y,
                CARD_W,
                CARD_H,
                0,
                shown("card"),
            ),
            &[],
        );
        parent = *id;
        (x, y) = (0., 0.);
        *id += 1;
        count += 1;
    }
    let mut s = fills(0xffffffff);
    s.extend(effect(EFFECT_DROP_SHADOW, 0x00000040, (0., 12.), 32.));
    upsert(
        buf,
        &core(
            *id,
            parent,
            KIND_RECT,
            x,
            y,
            CARD_W,
            CARD_H,
            SECTION_BIT_FILLS | SECTION_BIT_EFFECTS,
            shown("card"),
        ),
        &s,
    );
    *id += 1;
    upsert(
        buf,
        &core(
            *id,
            parent,
            KIND_IMAGE,
            x + 20.,
            y + 20.,
            CARD_W - 40.,
            260.,
            SECTION_BIT_IMAGE,
            shown("image"),
        ),
        &image_section(asset),
    );
    *id += 1;
    count += 2;
    for t in 0..text_per_card() {
        let (size, copy) = if t == 0 {
            (22., "Northwind field notes")
        } else {
            (14., "Hand-picked stays along the coast, with tide tables, ferry times and a short walk to every trailhead from the harbour.")
        };
        let ty = y + 290. + t as f32 * 4.;
        upsert(
            buf,
            &core(
                *id,
                parent,
                KIND_TEXT,
                x + 20.,
                ty.min(y + CARD_H - 24.),
                CARD_W - 40.,
                60.,
                SECTION_BIT_TEXT,
                shown("text"),
            ),
            &text_fixture::solid_text_section(copy, 1, size, 0x202024ff, 1),
        );
        *id += 1;
        count += 1;
    }
    count
}

fn scene() -> Vec<u8> {
    let mut buf = Vec::new();
    let mut count = 0;
    let (c, s) = root(false);
    upsert(&mut buf, &c, &s);
    count += 1;
    let mut id = 100;
    let web = std::env::var("REVEAL_WEB").is_ok();
    let mut band = ROOT;
    let mut band_y = 0.;
    for i in 0..IMAGES {
        let (col, row) = (i % COLS, i / COLS);
        let x = 30. + col as f32 * (CARD_W + GAP);
        let mut y = 120. + row as f32 * (CARD_H + GAP);
        if web {
            // A web import: each row sits in a band frame painted with a
            // background image, so image-filled frames own whole subtrees.
            if col == 0 {
                band = id;
                band_y = y - 10.;
                let fill = image_fill(1000 + (IMAGES - 1 - row));
                upsert(
                    &mut buf,
                    &core(
                        id,
                        ROOT,
                        KIND_FRAME,
                        0.,
                        band_y,
                        1440.,
                        CARD_H + 20.,
                        SECTION_BIT_FILLS,
                        CORE_FLAG_VISIBLE | CORE_FLAG_CLIP_CONTENT,
                    ),
                    &fill,
                );
                id += 1;
                count += 1;
            }
            y -= band_y;
        }
        let instanced = instance_every().is_some_and(|n| i % n == 0);
        if instanced {
            // A component instance standing where the card would be.
            let mut c = core(
                id,
                band,
                KIND_INSTANCE,
                x,
                y,
                CARD_W,
                CARD_H,
                0,
                shown("card"),
            );
            c[OFFSET__RESERVED..OFFSET__RESERVED + 4].copy_from_slice(&VARIANT.to_le_bytes());
            upsert(&mut buf, &c, &[]);
            id += 1;
            count += 1;
        } else {
            count += card(&mut buf, &mut id, band, x, y, 1000 + i);
        }
        if i % 9 == 4 {
            let mut s = fills(0x7c5bf5aa);
            s.extend(effect(EFFECT_BLUR, 0, (0., 0.), 90.));
            upsert(
                &mut buf,
                &core(
                    id,
                    ROOT,
                    KIND_ELLIPSE,
                    x - 120.,
                    y + (if web { band_y } else { 0. }) - 60.,
                    520.,
                    420.,
                    SECTION_BIT_FILLS | SECTION_BIT_EFFECTS,
                    shown("blob"),
                ),
                &s,
            );
            id += 1;
            count += 1;
        }
    }
    if instance_every().is_some() {
        // The component the instances draw, beside the page as a web import
        // places its component sets.
        upsert(
            &mut buf,
            &core(
                VARIANT,
                0,
                KIND_FRAME,
                1600.,
                0.,
                CARD_W,
                CARD_H,
                0,
                CORE_FLAG_VISIBLE,
            ),
            &[],
        );
        let mut variant_id = VARIANT + 1;
        count += 1 + card(&mut buf, &mut variant_id, VARIANT, 0., 0., 1000);
    }
    let mut s = fills(0xffffff99);
    s.extend(effect(EFFECT_BACKGROUND_BLUR, 0, (0., 0.), 40.));
    upsert(
        &mut buf,
        &core(
            id,
            ROOT,
            KIND_RECT,
            0.,
            0.,
            1440.,
            96.,
            SECTION_BIT_FILLS | SECTION_BIT_EFFECTS,
            shown("header"),
        ),
        &s,
    );
    count += 1;
    let mut out = header(count, HEADER_FLAG_BULK);
    out.extend(buf);
    out
}

fn reveal() -> Vec<u8> {
    let mut out = header(1, 0);
    let (c, s) = root(true);
    upsert(&mut out, &c, &s);
    out
}

/// A photo-like RGBA plane: gradients plus a deterministic texture.
fn asset_rgba(seed: u32) -> Vec<u8> {
    let mut px = Vec::with_capacity((ASSET_W * ASSET_H * 4) as usize);
    let mut s = seed.wrapping_mul(2654435761).wrapping_add(1);
    for y in 0..ASSET_H {
        for x in 0..ASSET_W {
            s ^= s << 13;
            s ^= s >> 17;
            s ^= s << 5;
            let n = (s & 31) as u8;
            px.push(((x * 255 / ASSET_W) as u8).wrapping_add(n));
            px.push(((y * 255 / ASSET_H) as u8).wrapping_add(seed as u8));
            px.push((((x + y) & 255) as u8) ^ n);
            px.push(255);
        }
    }
    px
}

fn asset_jpeg(rgba: &[u8]) -> Vec<u8> {
    let info = ImageInfo::new(
        (ASSET_W as i32, ASSET_H as i32),
        ColorType::RGBA8888,
        AlphaType::Unpremul,
        None,
    );
    let img = skia_safe::images::raster_from_data(
        &info,
        skia_safe::Data::new_copy(rgba),
        ASSET_W as usize * 4,
    )
    .expect("raster");
    let mut surface =
        surfaces::raster_n32_premul((ASSET_W as i32, ASSET_H as i32)).expect("surface");
    surface.canvas().draw_image(&img, (0, 0), None);
    surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::JPEG, Some(85))
        .expect("jpeg")
        .as_bytes()
        .to_vec()
}

fn make_metal() -> Option<(gpu::DirectContext, skia_safe::Surface)> {
    let device = MTLCreateSystemDefaultDevice()?;
    let queue = device.newCommandQueue()?;
    let backend = unsafe {
        mtl::BackendContext::new(
            Retained::as_ptr(&device) as mtl::Handle,
            Retained::as_ptr(&queue) as mtl::Handle,
        )
    };
    let mut options = gpu::ContextOptions::new();
    options.reduced_shader_variations = std::env::var("REVEAL_REDUCED").is_ok();
    let mut ctx = gpu::direct_contexts::make_metal(&backend, &options)?;
    let info = ImageInfo::new(
        (SURFACE_W, SURFACE_H),
        ColorType::BGRA8888,
        AlphaType::Premul,
        None,
    );
    let surface = gpu::surfaces::render_target(
        &mut ctx,
        Budgeted::Yes,
        &info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )?;
    Some((ctx, surface))
}

#[derive(Clone, Copy)]
struct Rec {
    phase: &'static str,
    wall_ms: f64,
    full: bool,
    decode: f64,
    text: f64,
    steps: u32,
    tile_paint: f64,
    upgrade: f64,
    compose: f64,
    painted: u32,
    pending: u32,
    rebakes: u32,
    uploads: u32,
    decodes: u32,
    blank: u32,
}

/// The camera: (tx, ty, scale) in screen CSS px over world units.
type Cam = (f32, f32, f32);

fn script(k: f32) -> Vec<(&'static str, Cam)> {
    let (w, h) = (SURFACE_W as f32 / DPR, SURFACE_H as f32 / DPR);
    let mut out = Vec::new();
    let mut cam: Cam = (0., 0., 0.5 * k);
    for _ in 0..20 {
        out.push(("reveal", cam));
    }
    // Zoom in about the screen centre, one step per frame.
    let zoom = |cam: Cam, to: f32| -> Cam {
        let (cx, cy) = (w / 2., h / 2.);
        let wx = (cx - cam.0) / cam.2;
        let wy = (cy - cam.1) / cam.2;
        (cx - wx * to, cy - wy * to, to)
    };
    for i in 1..=40 {
        let s = k * 0.5 * (3.0f32).powf(i as f32 / 40.);
        cam = zoom(cam, s);
        out.push(("zoom-in", cam));
    }
    for _ in 0..30 {
        cam.1 -= 40.;
        out.push(("pan", cam));
    }
    for i in 1..=30 {
        let s = k * 1.5 * (1. / 6.0f32).powf(i as f32 / 30.);
        cam = zoom(cam, s);
        out.push(("zoom-out", cam));
    }
    out.push(("settle", cam));
    if std::env::var("REVEAL_ZOOM_ONLY").is_ok() {
        out.clear();
        cam = (0., 0., 0.5 * k);
        for _ in 0..4 {
            for i in 1..=60 {
                let s = k * 0.5 * (4.0f32).powf((i as f32 / 60.).min(1.));
                cam = zoom(cam, s);
                out.push(("zoom-in", cam));
            }
            for i in 1..=60 {
                let s = k * 2.0 * (1. / 4.0f32).powf(i as f32 / 60.);
                cam = zoom(cam, s);
                out.push(("zoom-out", cam));
            }
        }
        out.push(("settle", cam));
    }
    out
}

fn ms(us: u32) -> f64 {
    us as f64 / 1000.
}

fn percentile(v: &[f64], p: f64) -> f64 {
    if v.is_empty() {
        return 0.;
    }
    let mut s = v.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap());
    s[((s.len() - 1) as f64 * p).round() as usize]
}

#[test]
#[ignore = "measurement; run with --ignored --nocapture"]
fn reveal_then_zoom_pan_frame_costs() {
    let runs: usize = std::env::var("REVEAL_RUNS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1);
    for run in 0..runs {
        eprintln!("--- run {run}");
        // `REVEAL_SCALE_STEP` shifts every later run's zoom, so device-space
        // blur sizes differ from the first run's while GPU programs repeat.
        let step: f32 = std::env::var("REVEAL_SCALE_STEP")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(0.);
        measure(1. + step * run as f32);
    }
}

fn warm_up_first() {
    use render_core::platform::metal::{layer_screen_surface, make_context};
    use render_core::render::pipeline_warmup::{self, WarmupGate};
    let report = std::thread::spawn(|| {
        let gate = WarmupGate::new();
        gate.mark_presented();
        gate.set_idle(true);
        pipeline_warmup::run(&gate, || {
            let mut skia = make_context()?.skia;
            let screen = layer_screen_surface(
                &mut skia,
                pipeline_warmup::SCREEN_W,
                pipeline_warmup::SCREEN_H,
            )?;
            Some((skia, screen))
        })
    })
    .join()
    .expect("warm-up thread");
    eprintln!(
        "warmup outcome={:?} frames={} wall_ms={:.0} busy_ms={:.0} max_frame_ms={:.1} peak_gpu_mib={:.1}",
        report.outcome,
        report.frames,
        report.wall_ms,
        report.busy_ms,
        report.max_frame_ms,
        report.peak_gpu_bytes as f64 / 1048576.
    );
    if std::env::var("REVEAL_WARMUP_STEPS").is_ok() {
        for (i, (frames, ms)) in report.steps.iter().enumerate() {
            eprintln!("warmup step {i:2} frames={frames:3} ms={ms:7.1}");
        }
    }
}

fn measure(k: f32) {
    if std::env::var("REVEAL_WARMUP").is_ok() {
        warm_up_first();
    }
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("no Metal device — skipping");
        return;
    };
    let encoded = std::env::var("REVEAL_ENCODED").is_ok();
    let vp = Viewport {
        scale: 0.5 * k,
        dpr: DPR,
        surface_w: SURFACE_W as f32,
        surface_h: SURFACE_H as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, vp);
    render_core::testing::configure_test_background(&mut state);
    let clock = InstantClock {
        start: Instant::now(),
    };
    let register_start = Instant::now();
    for i in 0..IMAGES {
        let rgba = asset_rgba(i);
        if encoded {
            state.register_asset(1000 + i, asset_jpeg(&rgba));
        } else {
            state.register_asset_rgba(1000 + i, rgba, ASSET_W, ASSET_H);
        }
    }
    state.register_font(
        1,
        1,
        include_bytes!("../src/text/text_fonts/Inter-Regular.ttf"),
        400,
        0,
        0,
    );
    let register_ms = register_start.elapsed().as_secs_f64() * 1000.;
    let (w, h) = (SURFACE_W as f32 / DPR, SURFACE_H as f32 / DPR);
    state.set_viewport(0., 0., 0.5 * k, w * DPR, h * DPR, DPR);
    assert_eq!(state.apply_deltas(&scene()), 0);
    for _ in 0..60 {
        if state.render(BUDGET_MS, &clock) == FrameType::Full {
            break;
        }
    }
    assert_eq!(state.apply_deltas(&reveal()), 0);

    let mut recs: Vec<Rec> = Vec::new();
    let mut steps = script(k);
    if std::env::var("REVEAL_DIRECT").is_ok() {
        // The same final camera reached with no history: the settled reference.
        steps = vec![*steps.last().expect("steps")];
    }
    let reveal_start = Instant::now();
    let mut settled_at = None;
    let mut i = 0usize;
    loop {
        let (phase, cam) = steps[i.min(steps.len() - 1)];
        state.set_viewport(cam.0, cam.1, cam.2, w * DPR, h * DPR, DPR);
        let t = Instant::now();
        let ft = state.render(BUDGET_MS, &clock);
        let wall_ms = t.elapsed().as_secs_f64() * 1000.;
        let m = frame_metrics();
        recs.push(Rec {
            phase,
            wall_ms,
            full: ft == FrameType::Full,
            decode: ms(m.decode_us),
            text: ms(m.text_layout_us + m.override_text_us),
            steps: m.resource_discovery_steps,
            tile_paint: ms(m.tile_paint_us),
            upgrade: ms(m.asset_upgrade_us),
            compose: ms(m.blit_visible_us + m.blit_chrome_us + m.flush_submit_us),
            painted: m.tiles_painted,
            pending: m.tiles_pending_remaining,
            rebakes: m.effect_rebakes + m.instance_rebakes,
            uploads: m.image_uploads,
            decodes: m.image_decodes,
            blank: m.blank_visible_tiles,
        });
        i += 1;
        if i >= steps.len()
            && ft == FrameType::Full
            && m.tiles_pending_remaining == 0
            && m.blank_visible_tiles == 0
        {
            settled_at = Some(reveal_start.elapsed().as_secs_f64() * 1000.);
            break;
        }
        if i > steps.len() + 1200 {
            break;
        }
    }
    let total_ms = reveal_start.elapsed().as_secs_f64() * 1000.;

    if std::env::var("REVEAL_FRAMES").is_ok() {
        for (n, r) in recs.iter().enumerate() {
            eprintln!(
                "{n:4} {:9} wall={:7.1} full={} decode={:5.1} steps={:5} text={:5.1} tile={:6.1} upgrade={:5.1} compose={:4.1} painted={:3} pending={:3} rebakes={:3} uploads={} decodes={} blank={}",
                r.phase, r.wall_ms, r.full as u8, r.decode, r.steps, r.text, r.tile_paint, r.upgrade, r.compose, r.painted, r.pending, r.rebakes, r.uploads, r.decodes, r.blank
            );
        }
    }
    let walls: Vec<f64> = recs.iter().map(|r| r.wall_ms).collect();
    eprintln!(
        "first_frame_ms={:.1} first_frames_max_ms={:.1} first_tile_painted={}",
        walls.first().copied().unwrap_or(0.),
        walls.iter().take(3).copied().fold(0., f64::max),
        recs.first().map_or(0, |r| r.painted),
    );
    for phase in ["reveal", "zoom-in", "pan", "zoom-out", "settle"] {
        let v: Vec<f64> = recs
            .iter()
            .filter(|r| r.phase == phase)
            .map(|r| r.wall_ms)
            .collect();
        let over = v.iter().filter(|&&x| x > BUDGET_MS + 0.7).count();
        eprintln!(
            "phase={phase:9} frames={:4} max={:7.1} p95={:6.1} mean={:5.1} over16.7={over}",
            v.len(),
            percentile(&v, 1.),
            percentile(&v, 0.95),
            v.iter().sum::<f64>() / v.len().max(1) as f64
        );
    }
    let sum = |f: fn(&Rec) -> f64| recs.iter().map(f).sum::<f64>();
    eprintln!(
        "encoded={encoded} register_ms={register_ms:.0} frames={} max={:.1} p95={:.1} over16.7={} settled_ms={settled_at:?} total_ms={total_ms:.0} sum_decode={:.0} sum_tile={:.0} sum_upgrade={:.0} uploads={} decodes={} rebakes={} discovery_steps={}",
        recs.len(),
        percentile(&walls, 1.),
        percentile(&walls, 0.95),
        walls.iter().filter(|&&x| x > BUDGET_MS + 0.7).count(),
        sum(|r| r.decode),
        sum(|r| r.tile_paint),
        sum(|r| r.upgrade),
        recs.iter().map(|r| r.uploads).sum::<u32>(),
        recs.iter().map(|r| r.decodes).sum::<u32>(),
        recs.iter().map(|r| r.rebakes).sum::<u32>(),
        recs.iter().map(|r| r.steps).sum::<u32>(),
    );
    // Settled pixels: a coarse hash of the whole surface, after the loop has
    // had every chance to finish what it owes.
    let mut tail = 0;
    for _ in 0..600 {
        tail += 1;
        if state.render(BUDGET_MS, &clock) == FrameType::Full && tail > 60 {
            break;
        }
    }
    let px = state.sample_pixels(0, 0, SURFACE_W, SURFACE_H);
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in &px {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    let uploads: Vec<String> = (0..IMAGES)
        .filter(|i| state.asset_texture_resident(1000 + i))
        .map(|i| {
            let (w, h) = state.asset_upload_px(1000 + i);
            format!(
                "{i}:{w}x{h}{}",
                if state.asset_mipmapped(1000 + i) {
                    "m"
                } else {
                    ""
                }
            )
        })
        .collect();
    eprintln!(
        "settled_pixels_fnv={hash:016x} bytes={} resident_textures={}",
        px.len(),
        state.resident_image_textures()
    );
    if std::env::var("REVEAL_TEXTURES").is_ok() {
        eprintln!("textures {}", uploads.join(" "));
    }
    if std::env::var("REVEAL_DUMP").is_ok() {
        let path = std::env::var("REVEAL_DUMP").unwrap();
        std::fs::write(&path, &px).expect("dump");
        eprintln!("dumped {path}");
    }
    if let Ok(path) = std::env::var("REVEAL_COMPARE") {
        let other = std::fs::read(&path).expect("compare file");
        let mut differing = 0usize;
        let mut max = 0u8;
        for (a, b) in px.chunks(4).zip(other.chunks(4)) {
            let d = a
                .iter()
                .zip(b)
                .map(|(x, y)| x.abs_diff(*y))
                .max()
                .unwrap_or(0);
            if d > 0 {
                differing += 1;
                max = max.max(d);
            }
        }
        eprintln!("compare {path}: differing_px={differing} max_channel_diff={max}");
    }
}
