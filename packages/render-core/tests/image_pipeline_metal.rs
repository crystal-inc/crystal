//! GATED-MIPMAP + PLACEHOLDER-THEN-UPGRADE image-pipeline tests (phase 8e.1),
//! driven through a real `RenderState` over an offscreen Metal surface (mirrors
//! `eviction_metal.rs`). Two guarantees:
//!
//!   (1) MIPMAP GATE — an image a visible node draws BELOW its native pixel size
//!       uploads WITH a mip chain (`asset_mipmapped` true); an image drawn at/
//!       above native size uploads PLAIN (no mip chain → −1/3 VRAM). The VRAM
//!       report for the at-native asset is LOWER than the mipmapped one of the
//!       same native size, proving the saving.
//!
//!   (2) PLACEHOLDER-THEN-UPGRADE — the first frame a never-decoded image becomes
//!       visible paints the GRAY PLACEHOLDER (the decode is deferred past paint),
//!       and the NEXT frame — with NO new decode — pops to the real image pixels.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the golden/bench/eviction native tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::Instant;

use objc2::rc::Retained;
use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};

use skia_safe::{
    gpu::{self, mtl, Budgeted, SurfaceOrigin},
    surfaces, AlphaType, Color, ColorType, EncodedImageFormat, ImageInfo,
};

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    IMAGE_FIT_COVER, IMAGE_FIT_FILL, KIND_IMAGE, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H,
    OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X,
    OFFSET_Y, OP_UPSERT, SECTION_BIT_IMAGE, UPSERT_CORE_SIZE,
};
use render_core::metrics::frame_metrics;
use render_core::render::{Clock, RenderState, Viewport};

const SURFACE: i32 = 512;
/// Native pixel size of the test assets.
const ASSET_PX: i32 = 200;

struct InstantClock {
    start: Instant,
}
impl Clock for InstantClock {
    fn now_ms(&self) -> f64 {
        self.start.elapsed().as_secs_f64() * 1000.0
    }
}

/// A solid `ASSET_PX`-square PNG of one RGB color — a real decodable asset.
fn solid_png(color: Color) -> Vec<u8> {
    let mut surface = surfaces::raster_n32_premul((ASSET_PX, ASSET_PX)).expect("raster");
    surface.canvas().clear(color);
    surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("png")
        .as_bytes()
        .to_vec()
}

/// The schema-generated CORE block for one image node.
fn image_core(id: u32, x: f32, y: f32, w: f32, h: f32) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&0u32.to_le_bytes());
    core[OFFSET_KIND] = KIND_IMAGE;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
        .copy_from_slice(&SECTION_BIT_IMAGE.to_le_bytes());
    core
}

/// The 8-byte IMAGE section (assetId u32 + fit u8 + pad×3).
fn image_section(asset_id: u32) -> Vec<u8> {
    image_section_fit(asset_id, IMAGE_FIT_FILL)
}

/// Same as `image_section` with an explicit fit byte (fill / contain / cover).
fn image_section_fit(asset_id: u32, fit: u8) -> Vec<u8> {
    let mut b = Vec::with_capacity(8);
    b.extend_from_slice(&asset_id.to_le_bytes());
    b.push(fit);
    b.extend_from_slice(&[0u8; 3]);
    b
}

/// One UPSERT record (CORE + IMAGE section) appended to a BULK delta buffer
/// under construction — the shared per-node building block the multi-node
/// tests below use instead of the single-node `one_image_scene`.
fn push_image_upsert(buf: &mut Vec<u8>, id: u32, x: f32, y: f32, w: f32, h: f32, section: Vec<u8>) {
    let core = image_core(id, x, y, w, h);
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]);
    buf.extend_from_slice(&((UPSERT_CORE_SIZE + section.len()) as u32).to_le_bytes());
    buf.extend_from_slice(&core);
    buf.extend_from_slice(&section);
}

/// A BULK delta header (magic + version + `count` ops + BULK flag) — the
/// shared prefix every multi-node scene builder below writes before appending
/// its own `push_image_upsert` calls.
fn bulk_header(count: u32) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&count.to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    buf
}

/// A BULK delta with one image node at `(x, y)`, `w`×`h`, referencing `asset_id`.
fn one_image_scene(id: u32, x: f32, y: f32, w: f32, h: f32, asset_id: u32) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&1u32.to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());

    let core = image_core(id, x, y, w, h);
    let section = image_section(asset_id);
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]);
    buf.extend_from_slice(&((UPSERT_CORE_SIZE + section.len()) as u32).to_le_bytes());
    buf.extend_from_slice(&core);
    buf.extend_from_slice(&section);
    buf
}

fn make_metal() -> Option<(gpu::DirectContext, skia_safe::Surface)> {
    let device = MTLCreateSystemDefaultDevice()?;
    let command_queue = device.newCommandQueue()?;
    let backend = unsafe {
        mtl::BackendContext::new(
            Retained::as_ptr(&device) as mtl::Handle,
            Retained::as_ptr(&command_queue) as mtl::Handle,
        )
    };
    let mut ctx = gpu::direct_contexts::make_metal(&backend, None)?;
    let image_info = ImageInfo::new(
        (SURFACE, SURFACE),
        ColorType::RGBA8888,
        AlphaType::Premul,
        None,
    );
    let surface = gpu::surfaces::render_target(
        &mut ctx,
        Budgeted::Yes,
        &image_info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )?;
    Some((ctx, surface))
}

fn viewport() -> Viewport {
    Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    }
}

/// One frame, then wait for the image preparation it queued (decodes and
/// resamples run off the render thread), so the next frame finds it ready.
fn render_once(state: &mut RenderState) {
    let clock = InstantClock {
        start: Instant::now(),
    };
    state.render(16.0, &clock);
    render_core::testing::await_image_preparation(state);
}

/// (1) MIPMAP GATE: a 200px-native asset drawn into an 80×80 box (downscale) is
/// uploaded mipmapped; the SAME asset drawn into a 300×300 box (upscale, at/above
/// native) is uploaded plain — and the plain texture's VRAM share is the −1/3
/// lower (no mip chain).
#[test]
fn mipmap_gate_mips_downscaled_and_not_at_native() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("mipmap_gate: no system-default Metal device — skipping");
        return;
    };
    let mut state = RenderState::new(ctx, screen, viewport());
    render_core::testing::configure_test_background(&mut state);

    // ── downscaled: 200px asset into an 80×80 box → below native in both axes.
    state.register_asset(1, solid_png(Color::from_rgb(0, 200, 0)));
    state.apply_deltas(&one_image_scene(10, 20.0, 20.0, 80.0, 80.0, 1));
    // First render defers the decode (placeholder); second uploads + the gate
    // applies. Run a couple of frames so the upgrade lands and is sampled.
    render_once(&mut state);
    render_once(&mut state);
    let downscaled_vram = state.vram_report().resource_bytes;
    assert!(
        state.asset_mipmapped(1),
        "a downscaled image (200px asset in an 80px box) must upload MIPMAPPED"
    );

    // ── at/above native: a fresh state with the asset drawn into a 300×300 box.
    let Some((ctx2, screen2)) = make_metal() else {
        return;
    };
    let mut state2 = RenderState::new(ctx2, screen2, viewport());
    render_core::testing::configure_test_background(&mut state2);
    state2.register_asset(1, solid_png(Color::from_rgb(0, 200, 0)));
    state2.apply_deltas(&one_image_scene(10, 20.0, 20.0, 300.0, 300.0, 1));
    render_once(&mut state2);
    render_once(&mut state2);
    let at_native_vram = state2.vram_report().resource_bytes;
    assert!(
        !state2.asset_mipmapped(1),
        "an at/above-native image (200px asset in a 300px box) must upload PLAIN (no mip chain)"
    );

    // The mip OVERHEAD (+1/3) is verified like-for-like on each texture's own
    // upload size (8e.2 footprint-downscale means the two assets no longer upload
    // at the SAME size — the downscaled one is now SMALLER too, so a raw
    // cross-state VRAM compare would conflate two savings). For each, derive the
    // expected per-texel estimate from its actual uploaded dims and assert the
    // mipmapped one carries the +1/3 while the plain one does not.
    let (mw, mh) = state.asset_upload_px(1);
    let (pw, ph) = state2.asset_upload_px(1);
    let mip_texels = (mw as usize) * (mh as usize) * 4;
    let plain_texels = (pw as usize) * (ph as usize) * 4;
    let image_est_mip = state.vram_report().image_est;
    let image_est_plain = state2.vram_report().image_est;
    eprintln!(
        "{{\"event\":\"mipmap_gate\",\"asset_px\":{},\"downscaled_resource_bytes\":{},\"at_native_resource_bytes\":{},\"mip_upload_px\":[{mw},{mh}],\"plain_upload_px\":[{pw},{ph}],\"image_est_mip\":{image_est_mip},\"image_est_plain\":{image_est_plain}}}",
        ASSET_PX, downscaled_vram, at_native_vram,
    );
    // Mipmapped texture's VRAM share = texels × 4/3 (the +1/3 mip chain).
    assert_eq!(
        image_est_mip,
        mip_texels + mip_texels / 3,
        "mipmapped image VRAM carries the +1/3 mip chain"
    );
    // Plain texture's VRAM share = exactly its texels (no mip chain).
    assert_eq!(
        image_est_plain, plain_texels,
        "at-native image VRAM is plain (no +1/3 mip overhead — the gated saving)"
    );
}

/// (2) PLACEHOLDER-THEN-UPGRADE: a never-decoded visible image paints the gray
/// placeholder on the FIRST frame (its decode queued off the render thread),
/// then pops to the real pixels on the first frame after the decode finished,
/// which takes it with no decode of its own — and no later frame decodes again.
#[test]
fn placeholder_first_frame_then_real_image_pops_next_frame() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("placeholder_pop: no system-default Metal device — skipping");
        return;
    };
    let mut state = RenderState::new(ctx, screen, viewport());
    render_core::testing::configure_test_background(&mut state);

    // A red 200px asset drawn 1:1 into a 200×200 box at the origin.
    state.register_asset(1, solid_png(Color::from_rgb(220, 30, 30)));
    state.apply_deltas(&one_image_scene(10, 0.0, 0.0, 200.0, 200.0, 1));

    // ── FRAME 1: the image is visible but never decoded → the paint draws the
    // gray placeholder (#E8E8E8); the decode is queued after the blit and runs
    // on the preparation pool, never inside this frame. Probe a pixel away from
    // the centered photo-icon glyph (top-left interior) so we read the flat
    // placeholder fill, not the icon.
    render_once(&mut state);
    let px1 = state.screen_pixel(10, 10);
    assert!(
        px1[0] > 0xD0 && px1[1] > 0xD0 && px1[2] > 0xD0 && px1[0].abs_diff(px1[1]) < 16,
        "(2) frame 1 paints the GRAY placeholder (decode deferred), got {px1:?}"
    );
    let decodes_frame1 = frame_metrics().image_decodes;
    assert_eq!(
        decodes_frame1, 0,
        "(2) frame 1 only queues the decode, got {decodes_frame1}"
    );

    // ── FRAME 2: the finished decode lands before paint (counted once), its
    // texture uploads, and the node's tiles re-bake with it: the pixel pops red.
    render_once(&mut state);
    let decodes_frame2 = frame_metrics().image_decodes;
    let px2 = state.screen_pixel(10, 10);
    assert_eq!(
        decodes_frame2, 1,
        "(2) the prepared decode lands once on frame 2, got {decodes_frame2}"
    );
    assert!(
        px2[0] > 150 && px2[1] < 90 && px2[2] < 90,
        "(2) frame 2 POPS to the real red image, got {px2:?}"
    );

    // ── FRAME 3: the asset is hot — NO new decode.
    render_once(&mut state);
    assert_eq!(
        frame_metrics().image_decodes,
        0,
        "(2) a hot texture never decodes again"
    );
    eprintln!(
        "{{\"event\":\"placeholder_pop\",\"frame1_pixel\":{px1:?},\"frame2_pixel\":{px2:?},\"frame1_decodes\":{decodes_frame1},\"frame2_decodes\":{decodes_frame2}}}"
    );
}

/// A solid `ASSET_PX`-square block of UNPREMULTIPLIED RGBA8 — the off-thread
/// decode product the web shell hands to `register_asset_rgba` (no PNG header).
fn solid_rgba(color: Color) -> (Vec<u8>, u32, u32) {
    let (r, g, b) = (color.r(), color.g(), color.b());
    let mut px = Vec::with_capacity((ASSET_PX * ASSET_PX * 4) as usize);
    for _ in 0..(ASSET_PX * ASSET_PX) {
        px.extend_from_slice(&[r, g, b, 255]);
    }
    (px, ASSET_PX as u32, ASSET_PX as u32)
}

/// (2b — THE off-thread-decode regression) The web fast path decodes images OFF
/// the render thread and lands them via `register_asset_rgba` (which seats
/// `cpu_source`) AFTER the scene's tiles are already painted + cached, with only a
/// bare `markDirty()` — NO scene delta. Before the fix, `decode_referenced_assets`
/// uploaded the texture but never dirtied the referencing node's cached tiles, so
/// the image stayed a gray placeholder until an unrelated viewport change happened
/// to re-raster it (the "images only appear after I scroll, all-or-nothing" bug).
/// This asserts the image POPS on the very next render with NO viewport change and
/// the node's tiles actually re-raster.
#[test]
fn rgba_asset_registered_after_paint_pops_same_frame_without_scroll() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("rgba_post_paint_pop: no system-default Metal device — skipping");
        return;
    };
    let mut state = RenderState::new(ctx, screen, viewport());
    render_core::testing::configure_test_background(&mut state);

    // The scene references asset 7, but it is NOT registered yet — exactly the
    // real flow: the node commits before its off-thread decode resolves.
    state.apply_deltas(&one_image_scene(10, 0.0, 0.0, 200.0, 200.0, 7));

    // ── FRAME 1: no asset → the paint draws the gray placeholder and CACHES the
    // tile. Probe the flat top-left interior (away from the centered photo glyph).
    render_once(&mut state);
    let px1 = state.screen_pixel(10, 10);
    assert!(
        px1[0] > 0xD0 && px1[1] > 0xD0 && px1[2] > 0xD0,
        "frame 1 paints the gray placeholder (asset not yet registered), got {px1:?}"
    );

    // The off-thread decode resolves: the web shell hands raw RGBA in. This is a
    // bare register with NO delta — the only signal is `markDirty()` (the loop wakes
    // and renders the next frame), so render-core itself must dirty the tiles.
    let (rgba, w, h) = solid_rgba(Color::from_rgb(30, 30, 220));
    state.register_asset_rgba(7, rgba, w, h);

    // ── FRAME 2: NO viewport change, NO delta — just the next render after the
    // asset landed. The fix dirties the node's tiles in `decode_referenced_assets`
    // (before the schedule's `take_dirty`), so they re-raster THIS frame and the
    // probed pixel pops to blue.
    render_once(&mut state);
    let rerastered = frame_metrics().tiles_rerastered;
    let px2 = state.screen_pixel(10, 10);
    assert!(
        rerastered > 0,
        "frame 2 re-rasters the image's tiles after the post-paint RGBA upload, got {rerastered}"
    );
    assert!(
        px2[2] > 150 && px2[0] < 90 && px2[1] < 90,
        "frame 2 POPS to the real blue image without any scroll, got {px2:?}"
    );
    eprintln!(
        "{{\"event\":\"rgba_post_paint_pop\",\"frame1_pixel\":{px1:?},\"frame2_pixel\":{px2:?},\"frame2_rerastered\":{rerastered}}}"
    );
}

/// (3 — Lever 1) FOOTPRINT DOWNSCALE: a 200px-native asset drawn into a small
/// 50×50 box uploads a SMALL texture (≈ the displayed footprint, stepped), NOT
/// the full 200×200 native — the core VRAM lever. Asserts the uploaded dims are
/// well below native AND the image VRAM is a fraction of a full-size upload.
#[test]
fn upload_downscales_a_large_asset_to_its_small_footprint() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("footprint_downscale: no system-default Metal device — skipping");
        return;
    };
    let mut state = RenderState::new(ctx, screen, viewport());
    render_core::testing::configure_test_background(&mut state);

    // 200px asset drawn 1:1 INTO a 50×50 box at scale 1 → device footprint 50.
    state.register_asset(1, solid_png(Color::from_rgb(0, 200, 0)));
    state.apply_deltas(&one_image_scene(10, 20.0, 20.0, 50.0, 50.0, 1));
    // Frame 1 defers the decode (placeholder); frame 2 decodes + uploads resized.
    render_once(&mut state);
    render_once(&mut state);

    let (uw, uh) = state.asset_upload_px(1);
    let (nw, nh) = state.asset_native_px(1);
    // The native source is retained full-size (for a future zoom-in re-derive)…
    assert_eq!(
        (nw, nh),
        (ASSET_PX, ASSET_PX),
        "native source kept full-size"
    );
    // …but the GPU texture is uploaded at ≈ the displayed footprint (50 → step 64),
    // FAR below native (200). This is THE Lever-1 assertion: dims ≈ footprint.
    assert!(
        uw <= 64 && uh <= 64,
        "uploaded texture ≈ footprint (≤64), not native — got {uw}×{uh}"
    );
    assert!(
        uw < nw && uh < nh,
        "uploaded smaller than native: {uw}×{uh} vs {nw}×{nh}"
    );

    // VRAM: the image's attributed share is the small texture, a fraction of the
    // full-size ~200²×4 ≈ 160KB it would otherwise hold.
    let image_est = state.vram_report().image_est;
    let full_size_est = (ASSET_PX as usize) * (ASSET_PX as usize) * 4;
    assert!(
        image_est < full_size_est / 4,
        "footprint upload cuts image VRAM to a fraction: {image_est} vs full {full_size_est}"
    );
    eprintln!(
        "{{\"event\":\"footprint_downscale\",\"native_px\":[{nw},{nh}],\"upload_px\":[{uw},{uh}],\"image_est\":{image_est},\"full_size_est\":{full_size_est}}}"
    );
}

/// (3 — Lever 3) UPLOAD TIMESLICE: a single frame newly referencing MANY
/// never-decoded images keeps its (re)uploads within the per-frame budget
/// (`MAX_IMAGE_UPLOADS_PER_FRAME` uploads, `MAX_IMAGE_UPLOAD_BYTES_PER_FRAME`
/// bytes) — the rest defer to later frames (placeholder meanwhile), so one frame
/// can never freeze on a pathological batch. Renders repeatedly and asserts NO
/// frame ever exceeds the budget, and that the working set fully resolves across
/// frames.
#[test]
fn per_frame_image_uploads_are_capped_by_the_budget() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("upload_timeslice: no system-default Metal device — skipping");
        return;
    };
    let mut state = RenderState::new(ctx, screen, viewport());
    render_core::testing::configure_test_background(&mut state);

    // Pack MANY small images all inside the viewport so every one is visible the
    // first frame → all need a first upload at once (the batch the budget spreads).
    const N: u32 = 30;
    let mut buf = Vec::new();
    buf.extend_from_slice(&render_core::delta::generated_layout_v2::DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&N.to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    for i in 0..N {
        let id = i + 1;
        // A grid inside the 512² viewport: 6 cols × 5 rows of 40px boxes.
        let col = (i % 6) as f32;
        let row = (i / 6) as f32;
        let core = image_core(id, col * 60.0 + 5.0, row * 60.0 + 5.0, 40.0, 40.0);
        let section = image_section(id);
        buf.push(OP_UPSERT);
        buf.extend_from_slice(&[0u8; 3]);
        buf.extend_from_slice(&((UPSERT_CORE_SIZE + section.len()) as u32).to_le_bytes());
        buf.extend_from_slice(&core);
        buf.extend_from_slice(&section);
        // Distinct color per asset so they're real distinct textures.
        state.register_asset(id, solid_png(Color::from_rgb((10 + i * 5) as u8, 180, 60)));
    }
    state.apply_deltas(&buf);

    // Render up to many frames; each frame's image_uploads must stay ≤ the budget,
    // and the whole working set must resolve (all textures resident) within a
    // bounded number of frames (the timeslice drains over frames).
    let budget = render_core::render::MAX_IMAGE_UPLOADS_PER_FRAME;
    let mut max_uploads_seen = 0u32;
    let mut frames_to_resolve = 0;
    for f in 0..20 {
        render_once(&mut state);
        let uploaded = frame_metrics().image_uploads;
        max_uploads_seen = max_uploads_seen.max(uploaded);
        assert!(
            uploaded <= budget,
            "frame {f}: image_uploads {uploaded} must not exceed the budget {budget}"
        );
        assert!(
            uploaded <= 1
                || frame_metrics().image_upload_bytes
                    <= render_core::render::MAX_IMAGE_UPLOAD_BYTES_PER_FRAME,
            "frame {f}: more bytes than the budget"
        );
        if state.resident_image_textures() == N as usize {
            frames_to_resolve = f + 1;
            break;
        }
    }
    assert!(
        state.resident_image_textures() == N as usize,
        "the full {N}-image working set resolved across frames (timeslice drained)"
    );
    // Each first decode is prepared off the render thread and uploads on a
    // later frame — so MORE than one frame did the work, never all in one.
    assert!(
        frames_to_resolve > 1,
        "the batch spread across multiple frames (not one freeze), took {frames_to_resolve}"
    );
    eprintln!(
        "{{\"event\":\"upload_timeslice\",\"n_images\":{N},\"budget\":{budget},\"max_uploads_per_frame\":{max_uploads_seen},\"frames_to_resolve\":{frames_to_resolve}}}"
    );
}

/// (FIX #6) SHARED-ASSET MIPMAP GATE: a hero node draws an asset UPSCALED (no
/// downscale) while a thumbnail node draws the SAME asset DOWNSCALED. Before
/// the fix, the per-asset footprint aggregate was the MAX across referencing
/// nodes — so the gate saw only the hero's at/above-native footprint and never
/// mipmapped, leaving the thumbnail aliased forever. The fix aggregates via
/// MIN for the mip decision, so ANY downscaling referencing node wins.
#[test]
fn mipmap_gate_uses_any_downscaling_referencing_node_not_the_largest() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("shared_asset_mipmap: no system-default Metal device — skipping");
        return;
    };
    let mut state = RenderState::new(ctx, screen, viewport());
    render_core::testing::configure_test_background(&mut state);

    // ONE asset (200px native), referenced by TWO nodes:
    //   hero:      300×300 box → upscale (no downscale on its own).
    //   thumbnail: 40×40 box   → downscale.
    state.register_asset(1, solid_png(Color::from_rgb(0, 200, 0)));
    let mut buf = bulk_header(2);
    push_image_upsert(&mut buf, 10, 20.0, 20.0, 300.0, 300.0, image_section(1));
    push_image_upsert(&mut buf, 11, 340.0, 20.0, 40.0, 40.0, image_section(1));
    state.apply_deltas(&buf);

    // Frame 1 defers the first decode (placeholder); frame 2 decodes + uploads
    // + applies the gate against the just-learned native size.
    render_once(&mut state);
    render_once(&mut state);

    assert!(
        state.asset_mipmapped(1),
        "a shared asset must mip when ANY referencing node (the thumbnail) downscales it, \
         even though the hero alone draws it upscaled"
    );
}

/// (FIX #7) COVER-FIT FOOTPRINT: a WIDE, SHORT box (200×25) covers a SQUARE
/// (250×250) native asset. Cover scales by the axis that DICTATES the
/// max-scale — here the width (200/250 = 0.8) — producing a 200×200 painted
/// dst, not the box's own 200×25. Before the fix the upload footprint was the
/// raw AABB box (200×25), starving the upload to a ~32px-tall texture for a
/// region that's actually sampled at ~200px tall.
#[test]
fn cover_fit_footprint_follows_the_dst_rect_not_the_raw_box() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("cover_footprint: no system-default Metal device — skipping");
        return;
    };
    let mut state = RenderState::new(ctx, screen, viewport());
    render_core::testing::configure_test_background(&mut state);

    const NATIVE: i32 = 250;
    let mut png_surface = surfaces::raster_n32_premul((NATIVE, NATIVE)).expect("raster");
    png_surface.canvas().clear(Color::from_rgb(0, 200, 0));
    let png = png_surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("png")
        .as_bytes()
        .to_vec();
    state.register_asset(1, png);

    let mut buf = bulk_header(1);
    push_image_upsert(
        &mut buf,
        10,
        20.0,
        20.0,
        200.0,
        25.0,
        image_section_fit(1, IMAGE_FIT_COVER),
    );
    state.apply_deltas(&buf);

    // Keep decode/admission deterministic in this geometry probe. The real
    // worker completes preparation between the placeholder and upload frames.
    let clock = StepClock {
        t: std::cell::Cell::new(0.0),
        calls: std::cell::Cell::new(0),
        switch_after: 0,
        pre_step: 0.01,
        post_step: 0.01,
    };
    for _ in 0..2 {
        state.render(16.0, &clock);
        render_core::testing::await_image_preparation(&mut state);
    }

    let (uw, uh) = state.asset_upload_px(1);
    // The fixed footprint (≈200×200, stepped/capped at native 250×250) is FAR
    // taller than the pre-fix AABB-based one would have been (height ≈32, the
    // stepped target for a raw 25px-tall box). Assert the fixed height clears
    // that pre-fix ceiling by a wide margin — a tight >=100 bound that only
    // the fit-aware footprint (not the raw box) can satisfy.
    assert!(
        uh >= 100,
        "cover's dst-rect footprint must size the upload from the ~200px-tall \
         painted region, not the box's own 25px height — got {uw}×{uh}"
    );
    eprintln!("{{\"event\":\"cover_footprint\",\"upload_px\":[{uw},{uh}]}}");
}

/// A deterministic clock for the decode-budget test below. Unlike `InstantClock`
/// (real wall time, too fast/variable for a tiny test asset's decode to
/// reliably exhaust a budget), this reproduces the REAL cost asymmetry the
/// production pipeline has: the pre-pass's per-footprint check
/// (`decode_referenced_assets`) is CHEAP (a HashMap/Vec op — no decode), while
/// the post-paint upgrade's per-item work (`ensure_asset_uploaded`, when it
/// decodes) is the EXPENSIVE part (60–326 ms in production). The first
/// `switch_after` calls advance by `pre_step` (cheap — lets the pre-pass queue
/// the WHOLE batch into `deferred` well within its own half-budget deadline);
/// every call after that advances by `post_step` (expensive — trips the
/// post-paint budget quickly, so only a few items decode before it stops).
/// A FRESH instance is used for every `render()` call in the test (the clock
/// carries no state `RenderState` itself depends on across frames), so each
/// frame gets the same cheap-then-expensive shape from scratch.
struct StepClock {
    t: std::cell::Cell<f64>,
    calls: std::cell::Cell<u32>,
    switch_after: u32,
    pre_step: f64,
    post_step: f64,
}
impl Clock for StepClock {
    fn now_ms(&self) -> f64 {
        let v = self.t.get();
        let n = self.calls.get();
        let step = if n < self.switch_after {
            self.pre_step
        } else {
            self.post_step
        };
        self.t.set(v + step);
        self.calls.set(n + 1);
        v
    }
}

/// (FIX #22) DECODE BUDGET: a batch of NEWLY-referenced images (never decoded)
/// all become visible on the same frame. Before the fix, the post-paint
/// upgrade pass decoded EVERY one of them in a single `render()` call — no
/// deadline, only the (post-decode) upload COUNT was budgeted (the sibling
/// `per_frame_image_uploads_are_capped_by_the_budget` test above only checks
/// `image_uploads`, which is why it didn't catch this — `image_decodes` was
/// unbounded even though `image_uploads` was fine). With a step-clock
/// simulating a tight shared per-frame budget, one `render()` call must decode
/// ONLY PART of the batch (progress guaranteed, never zero — see the pure
/// `upgrade_budget_tests` in `assets.rs` — but never the WHOLE batch either);
/// repeated renders drain the rest, and every asset eventually resolves —
/// nothing is permanently lost.
#[test]
fn deferred_decode_batch_spreads_across_frames_under_a_tight_budget() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("decode_budget: no system-default Metal device — skipping");
        return;
    };
    let mut state = RenderState::new(ctx, screen, viewport());
    render_core::testing::configure_test_background(&mut state);

    const N: u32 = 40;
    let mut buf = bulk_header(N);
    for i in 0..N {
        state.register_asset(i + 1, solid_png(Color::from_rgb((i * 5) as u8, 100, 200)));
        // Tiny (4×4) nodes packed tightly near the origin so the whole batch
        // lands in a handful of tiles — keeps paint's OWN clock checks (a
        // batch boundary every 16 painted tiles) out of the picture.
        push_image_upsert(
            &mut buf,
            10 + i,
            (i % 8) as f32 * 4.0,
            (i / 8) as f32 * 4.0,
            4.0,
            4.0,
            image_section(i + 1),
        );
    }
    state.apply_deltas(&buf);

    // A realistic 16ms frame budget. `switch_after` sits just past the
    // pre-pass's own clock reads (1 frame-start + N footprint checks, all
    // CHEAP) so the whole 40-asset batch reliably lands in `deferred`; a
    // handful of items into the post-paint upgrade the clock flips to the
    // EXPENSIVE step, tripping the shared deadline well before all 40 decode.
    let budget_ms = 16.0;
    let make_clock = || StepClock {
        t: std::cell::Cell::new(0.0),
        calls: std::cell::Cell::new(0),
        switch_after: N + 1 + 5, // frame-start + N footprint checks + 5 cheap upgrade items
        pre_step: 0.01,
        post_step: 20.0, // > budget_ms → a single expensive call trips the deadline
    };

    state.render(budget_ms, &make_clock());
    let decodes_frame1 = frame_metrics().image_decodes;
    assert!(
        decodes_frame1 < N,
        "a tight budget must NOT decode the WHOLE batch in one frame, got {decodes_frame1}/{N}"
    );

    // Repeated renders (the SAME tight per-frame shape every time — a fresh
    // clock per call, since nothing in `RenderState` depends on clock state
    // surviving across frames) eventually resolve the WHOLE batch — nothing
    // lost, just spread across frames.
    for _ in 0..300 {
        state.render(budget_ms, &make_clock());
        render_core::testing::await_image_preparation(&mut state);
    }
    let missing: Vec<u32> = (0..N)
        .filter(|&i| !state.asset_texture_resident(i + 1))
        .collect();
    assert!(
        missing.is_empty(),
        "every asset must eventually resolve, missing ids: {missing:?}"
    );
    eprintln!(
        "{{\"event\":\"decode_budget\",\"decodes_frame1\":{decodes_frame1},\"total_assets\":{N}}}"
    );
}

/// A SETTLED ZOOM UPLOADS ONCE, A PAN NEVER. An image is drawn from a texture
/// the size of its footprint, so it is as sharp as the vectors beside it; each
/// settled zoom that changes the footprint replaces it with exactly one upload,
/// and moving the view at the same zoom uploads nothing.
#[test]
fn a_settled_zoom_uploads_the_image_once_at_its_footprint() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("settled_zoom_upload: no system-default Metal device — skipping");
        return;
    };
    let mut state = RenderState::new(ctx, screen, viewport());
    render_core::testing::configure_test_background(&mut state);
    state.register_asset(1, solid_png(Color::from_rgb(0, 200, 0)));
    // 200px native drawn into a 160×160 box.
    state.apply_deltas(&one_image_scene(10, 0.0, 0.0, 160.0, 160.0, 1));
    for _ in 0..4 {
        render_once(&mut state);
    }
    assert_eq!(state.asset_upload_px(1), (160, 160));

    for scale in [0.5_f32, 0.25, 0.125, 0.25, 0.5, 1.0] {
        state.set_viewport(0.0, 0.0, scale, SURFACE as f32, SURFACE as f32, 1.0);
        let mut uploads = 0;
        for _ in 0..4 {
            render_once(&mut state);
            uploads += frame_metrics().image_uploads;
        }
        let edge = (160.0 * scale) as i32;
        assert_eq!(uploads, 1, "the zoom to {scale} uploaded {uploads} time(s)");
        assert_eq!(state.asset_upload_px(1), (edge, edge));
        let px = state.screen_pixel(edge / 2, edge / 2);
        assert!(
            px[1] > 150 && px[0] < 90 && px[2] < 90,
            "the image draws at scale {scale}, got {px:?}"
        );
    }

    state.set_viewport(-40.0, -30.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let mut uploads = 0;
    for _ in 0..4 {
        render_once(&mut state);
        uploads += frame_metrics().image_uploads;
    }
    assert_eq!(uploads, 0, "a pan re-uploaded the image {uploads} time(s)");
}

/// A SETTLED ZOOM SHARPENS AN IMAGE IN ONE STEP. The image's texture for the
/// new zoom is prepared off the render thread; until it lands, the image's
/// tiles keep showing the previous generation rather than being baked from the
/// old texture and baked again when the new one arrives.
#[test]
fn a_settled_zoom_bakes_the_image_tiles_once_with_the_new_texture() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("settled_zoom_once: no system-default Metal device — skipping");
        return;
    };
    let mut state = RenderState::new(ctx, screen, viewport());
    render_core::testing::configure_test_background(&mut state);
    state.register_asset(1, solid_png(Color::from_rgb(0, 200, 0)));
    state.apply_deltas(&one_image_scene(10, 0.0, 0.0, 160.0, 160.0, 1));
    for _ in 0..4 {
        render_once(&mut state);
    }
    state.set_viewport(0.0, 0.0, 0.5, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock {
        start: Instant::now(),
    };
    // (tiles painted, image uploads, image tiles held) per frame.
    let mut frames = Vec::new();
    for _ in 0..12 {
        state.render(16.0, &clock);
        let m = frame_metrics();
        frames.push((
            m.tiles_painted,
            m.image_uploads,
            state.image_tiles_held_for_test(),
        ));
        render_core::testing::await_image_preparation(&mut state);
    }
    let upload = frames
        .iter()
        .position(|&(_, uploads, _)| uploads > 0)
        .expect("the zoom re-uploads the image");
    let held = frames
        .iter()
        .position(|&(_, _, held)| held)
        .unwrap_or_else(|| panic!("the image's tile was baked from the old texture: {frames:?}"));
    assert!(
        held < upload,
        "the texture is prepared off the render thread: {frames:?}"
    );
    assert!(
        frames[held..upload].iter().all(|&(_, _, held)| held),
        "the image's tile was baked from the old texture: {frames:?}"
    );
    assert!(
        frames[upload].0 > 0,
        "the image's tile bakes with the new texture: {frames:?}"
    );
    assert!(!frames[upload].2);
    assert_eq!(state.asset_upload_px(1), (80, 80));
}
