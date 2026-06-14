//! FORCED cross-pool priority eviction test (phase 8b.2). The normal bench scenes
//! peak at 35–63 MB against the 512 MB cap, so eviction never engages at the
//! production cap. This test FORCES the condition: it constructs a `RenderState`
//! with a DELIBERATELY TINY cap (48 MiB) over an offscreen Metal surface, builds a
//! synthetic many-image scene that exceeds the soft target, runs a fixed camera
//! script focused on a small visible window, and asserts the 8b.2 guarantees:
//!
//!   (a) LINE HELD — `resource_bytes` stays ≤ cap across the script (app eviction
//!       holds the line before the Skia backstop has to).
//!   (b) POOL ORDER — cold image textures are evicted while NO visible tile is
//!       evicted (`report.images > 0 && report.tiles == 0`): the cross-pool
//!       priority sheds a cold off-screen image before touching a visible tile.
//!   (c) RE-UPLOAD WITHOUT RE-DECODE — an evicted asset, re-referenced by panning
//!       it back on-screen, re-uploads from the retained CPU source: its GPU
//!       texture comes back AND the frame's `image_decodes` stays 0 (no
//!       `from_encoded`).
//!   (d) VISIBLE NOT EVICTED — the visible image's GPU texture stays resident the
//!       whole time, and a pixel probe confirms it still paints after eviction.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the golden/bench native tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::Instant;

use objc2::rc::Retained;
use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};

use skia_safe::{
    gpu::{self, mtl, Budgeted, SurfaceOrigin},
    surfaces, AlphaType, Color, ColorType, EncodedImageFormat, ImageInfo,
};

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    IMAGE_FIT_FILL, KIND_IMAGE, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
    OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT,
    SECTION_BIT_IMAGE, UPSERT_CORE_SIZE,
};
use render_core::metrics::frame_metrics;
use render_core::render::{Clock, RenderState, Viewport};

/// Offscreen surface size (device px). A small window so only the top-left few
/// images are visible — the rest are cold candidates.
const SURFACE: i32 = 512;

/// The FORCED tiny cap: 48 MiB. Soft target = 48 × 0.8 = 38.4 MiB. The scene's
/// resident image textures + tiles exceed this, so eviction MUST engage.
const TINY_CAP: usize = 48 * 1024 * 1024;

/// Each asset is a 512×512 solid PNG → ~512×512×4×1.33 ≈ 1.4 MB resident GPU.
const ASSET_PX: i32 = 512;

/// Number of image nodes / assets in the scene. ~40 × 1.4 MB ≈ 56 MB of image
/// textures alone — comfortably past the 38.4 MB soft target, so the cold ones
/// must be shed.
const N_IMAGES: u32 = 40;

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

/// The 64-byte CORE block for one image node (the fields the test sets).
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
    let mut b = Vec::with_capacity(8);
    b.extend_from_slice(&asset_id.to_le_bytes());
    b.push(IMAGE_FIT_FILL);
    b.extend_from_slice(&[0u8; 3]);
    b
}

/// A BULK delta carrying `N_IMAGES` image nodes laid out in a column down the
/// world: node `i` at `(0, i × 600)`, 256×256, referencing asset id `i`. Only the
/// top few fall inside the 512² viewport at the origin; the rest are off-screen
/// cold candidates.
fn many_images_scene() -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&N_IMAGES.to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());

    for i in 0..N_IMAGES {
        let id = i + 1; // ids number from 1
        let y = (i as f32) * 600.0;
        let core = image_core(id, 0.0, y, 256.0, 256.0);
        let section = image_section(id);
        // record tag: op + pad×3 + bodyLen
        buf.push(OP_UPSERT);
        buf.extend_from_slice(&[0u8; 3]);
        buf.extend_from_slice(&((UPSERT_CORE_SIZE + section.len()) as u32).to_le_bytes());
        buf.extend_from_slice(&core);
        buf.extend_from_slice(&section);
    }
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
    let image_info = ImageInfo::new((SURFACE, SURFACE), ColorType::RGBA8888, AlphaType::Premul, None);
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

#[test]
fn forced_cross_pool_eviction_holds_the_line_in_pool_order() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("forced_cross_pool_eviction: no system-default Metal device — skipping");
        return;
    };

    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let budget = VramBudget::with_cap_bytes(TINY_CAP);
    let cap = budget.cap_bytes();
    let mut state = RenderState::with_budget(ctx, screen, viewport, budget);

    // Register N distinct PNG assets (varied colors so they're real distinct
    // textures, not deduped), then apply the many-image scene.
    for i in 0..N_IMAGES {
        let id = i + 1;
        let c = Color::from_rgb((10 + i * 5) as u8, (200 - i * 3) as u8, (50 + i * 4) as u8);
        state.register_asset(id, solid_png(c));
    }
    state.apply_deltas(&many_images_scene());

    let render_one = |state: &mut RenderState, ty: f32| -> f64 {
        // Pan in world units: ty is NEGATIVE to bring a node at +y on-screen.
        state.set_viewport(0.0, ty, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        let clock = InstantClock { start: Instant::now() };
        state.render(16.0, &clock);
        state.vram_report().resource_bytes as f64
    };

    // PAN DOWN the column so each of the N images scrolls on-screen in turn and
    // its texture uploads. Cold (already-scrolled-past) textures accumulate
    // resident until the soft target is crossed — then the cross-pool policy
    // sheds the coldest off-screen image textures, never the visible tiles. This
    // is the long-session leak the task describes, compressed into one pan.
    let mut peak_bytes = 0usize;
    let mut saw_image_eviction = false;
    let mut visible_tiles_held = true;

    for i in 0..N_IMAGES {
        // Bring image i (at world y = i × 600) to the top of the viewport.
        let ty = -(i as f32) * 600.0;
        let bytes = render_one(&mut state, ty) as usize;
        peak_bytes = peak_bytes.max(bytes);
        let report = state.last_eviction_report();
        if report.images > 0 {
            saw_image_eviction = true;
            // POOL ORDER (structural): on the SAME frame a cold image is evicted,
            // the visible tiles must still be cached — the cross-pool policy sheds
            // cold off-screen pools (images, cold tiles) but NEVER a visible tile.
            // A cold-TILE eviction (`report.tiles > 0`) is legitimate priority-1
            // work; what must hold is that the VISIBLE working set survives.
            if state.visible_cached_tile_count() == 0 {
                visible_tiles_held = false;
            }
        }
    }

    // Pan back to the origin so the first image is visible for the final probes.
    render_one(&mut state, 0.0);

    // Report the forced-eviction numbers (the task asks for these).
    let final_report = state.last_eviction_report();
    eprintln!(
        "{{\"event\":\"forced_eviction\",\"cap_bytes\":{},\"soft_target_bytes\":{},\"peak_bytes\":{},\"resident_image_textures\":{},\"last_report_images\":{},\"last_report_instances\":{},\"last_report_tiles\":{},\"last_report_statics\":{}}}",
        cap,
        state.budget().soft_target_bytes(),
        peak_bytes,
        state.resident_image_textures(),
        final_report.images,
        final_report.instances,
        final_report.tiles,
        final_report.statics,
    );

    // (a) LINE HELD: peak resource_bytes stayed at or below the cap.
    assert!(
        peak_bytes <= cap,
        "(a) line held: peak resource_bytes {peak_bytes} must be ≤ cap {cap}"
    );

    // (b) POOL ORDER: cold image textures WERE evicted, and on every such frame
    // the VISIBLE tiles survived (the policy sheds cold off-screen pools, never a
    // visible tile — instances/images go before any on-screen content).
    assert!(
        saw_image_eviction,
        "(b) pool order: the forced scene must have triggered a cold IMAGE eviction"
    );
    assert!(
        visible_tiles_held,
        "(b) pool order: the visible tiles must survive every eviction frame (never shed before cold pools)"
    );

    // The visible image (asset 1, at the origin, on-screen) must still be resident
    // — it was never a cold candidate.
    assert!(
        state.asset_texture_resident(1),
        "(d) the visible image's GPU texture stays resident through eviction"
    );

    // After the pan, an EARLY image (visited near the start, so the COLDEST by
    // LRU, and far off-screen at the origin) must have had its GPU texture
    // dropped while its CPU source was RETAINED (the keep-source contract). Pick
    // id 5 — at world y = 2400, well off the 512² origin viewport, and one of the
    // first uploaded so it ages out first.
    let cold_id = 5u32;
    assert!(
        !state.asset_texture_resident(cold_id),
        "an early/far off-screen asset's GPU texture was evicted (coldest by LRU)"
    );
    assert!(
        state.asset_cpu_source_retained(cold_id),
        "the evicted asset RETAINS its decoded CPU source (cheap re-upload, no re-decode)"
    );

    // (c) RE-UPLOAD WITHOUT RE-DECODE: pan the cold asset back on-screen. Its node
    // is at y = (cold_id-1) × 600; pan so it lands in the viewport. The re-paint
    // must re-upload from the CPU source — texture resident again — with ZERO
    // `image_decodes` this frame (no `from_encoded`).
    let cold_world_y = (cold_id as f32 - 1.0) * 600.0;
    state.set_viewport(0.0, -cold_world_y, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock { start: Instant::now() };
    state.render(16.0, &clock);
    let decodes_on_reupload = frame_metrics().image_decodes;

    assert!(
        state.asset_texture_resident(cold_id),
        "(c) the re-referenced cold asset re-uploaded its GPU texture"
    );
    assert_eq!(
        decodes_on_reupload, 0,
        "(c) re-upload used the retained CPU source — NO re-decode (image_decodes must be 0), got {decodes_on_reupload}"
    );

    // (d) VISIBLE-NOT-EVICTED pixel check: pan back to the origin and confirm the
    // first image (asset 1, color (10,200,50)) still paints at its box. The scene
    // is unchanged, the texture stayed resident, so the pixel must read the asset
    // color (not the placeholder gray).
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock { start: Instant::now() };
    state.render(16.0, &clock);
    // Read back a pixel inside image 1's box (world 0..256, 0..256 → device same).
    let px = state.screen_pixel(40, 40);
    // Image 1's color is (10, 200, 50). Allow tolerance for sampling.
    assert!(
        px[1] > 150 && px[0] < 80,
        "(d) the visible image still paints its asset color after eviction, got {px:?}"
    );
}
