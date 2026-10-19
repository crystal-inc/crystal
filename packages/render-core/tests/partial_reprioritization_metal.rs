//! Per-frame schedule re-prioritization against the LIVE viewport (backlog 04
//! follow-up; Chromium `cc` re-sorts tile priorities every frame).
//!
//! Two behaviors a carried `Partial` continuation must NOT break:
//!
//!   (a) REPRIORITIZATION — a pan mid-drain moves the visible rect; the very
//!       next frame's budget must go to the NEW viewport's visible tiles, not
//!       to the old queue's scrolled-away remainder. Probe: after one frame at
//!       the new viewport, its visible content is PAINTED (not background).
//!
//!   (b) SCROLL-BACK FRESHNESS — a tile whose content went dirty while cached
//!       (the B2 keep-and-rebake-in-place rule) and then left visible∪interest
//!       before its re-bake must NOT blit its stale texture when it scrolls
//!       back in. The old carried-queue model eventually painted it off-screen;
//!       a rebuilt schedule drops out-of-range tiles, so the stale texture must
//!       be dropped WITH them (the same "off-screen costs nothing" rule
//!       `invalidate_stale_textures` applies) — otherwise scroll-back flashes
//!       the old content until the AA-settle sweep repairs it.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the golden/reorder/eviction native tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use objc2::rc::Retained;
use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};

use skia_safe::{
    gpu::{self, mtl, Budgeted, SurfaceOrigin},
    AlphaType, ColorType, ImageInfo,
};

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY,
    OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, PAINT_SOLID,
    SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
};
use render_core::render::{Clock, FrameType, RenderState, Viewport};

const SURFACE: i32 = 1024;

/// Scripted clock: every `now_ms` call advances by `step_ms`. A large step
/// exhausts the frame deadline after very few tiles (forces `Partial`); a zero
/// step never exhausts it (forces `Full`).
struct StepClock {
    t: std::cell::Cell<f64>,
    step_ms: f64,
}
impl StepClock {
    fn new(step_ms: f64) -> Self {
        Self {
            t: std::cell::Cell::new(0.0),
            step_ms,
        }
    }
}
impl Clock for StepClock {
    fn now_ms(&self) -> f64 {
        let v = self.t.get();
        self.t.set(v + self.step_ms);
        v
    }
}

/// The schema-generated CORE block for one node.
#[allow(clippy::too_many_arguments)]
fn core_bytes(
    id: u32,
    parent: u32,
    kind: u8,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    mask: u16,
) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&parent.to_le_bytes());
    core[OFFSET_KIND] = kind;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&mask.to_le_bytes());
    core
}

/// One opaque FILL item with a solid paint, count-prefixed.
fn fills_section(rgba: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes()); // count
    b.push(1); // visible
    b.push(BLEND_NORMAL);
    b.extend_from_slice(&[0u8; 2]); // pad
    b.extend_from_slice(&1.0f32.to_le_bytes()); // opacity
    b.push(PAINT_SOLID);
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

fn write_upsert(buf: &mut Vec<u8>, core: &[u8], sections: &[u8]) {
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]); // pad
    buf.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
    buf.extend_from_slice(core);
    buf.extend_from_slice(sections);
}

fn header(count: u32, flags: u16) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&count.to_le_bytes());
    buf.extend_from_slice(&flags.to_le_bytes());
    buf
}

const GREEN: u32 = 0x00FF00FF;
const RED: u32 = 0xFF0000FF;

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

fn fresh_state(ctx: gpu::DirectContext, screen: skia_safe::Surface) -> RenderState {
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state
}

fn is_greenish(px: &[u8]) -> bool {
    px[1] > 150 && px[0] < 100 && px[2] < 100
}

fn different_pixels(left: &[u8], right: &[u8]) -> usize {
    left.chunks_exact(4)
        .zip(right.chunks_exact(4))
        .filter(|(left, right)| left != right)
        .count()
}

/// (a) REPRIORITIZATION. A dense rect carpet spans world x 0..20480 (40 bake
/// tiles wide). Frame 1 at the LEFT end runs with a deadline-per-tile clock →
/// `Partial` (a long carried queue). The viewport then jumps to the FAR RIGHT
/// end and frame 2 runs at full budget: its visible content must be PAINTED —
/// a stale carried queue would spend the frame on the left end's (now
/// off-screen) tiles and leave the right end blank until frame 3.
#[test]
fn pan_mid_drain_repaints_the_new_viewport_first() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("partial_reprioritization: no system-default Metal device — skipping");
        return;
    };
    let mut state = fresh_state(ctx, screen);

    // Carpet: 80 columns × 5 rows of 240×240 rects at 256px pitch → dirty work
    // across 40+ bake tiles horizontally, 2.5 vertically.
    let cols = 80u32;
    let rows = 5u32;
    let mut buf = header(cols * rows, HEADER_FLAG_BULK);
    let mask = SECTION_BIT_FILLS;
    for c in 0..cols {
        for r in 0..rows {
            let id = 1 + c * rows + r;
            write_upsert(
                &mut buf,
                &core_bytes(
                    id,
                    0,
                    KIND_RECT,
                    (c * 256) as f32,
                    (r * 256) as f32,
                    240.0,
                    240.0,
                    mask,
                ),
                &fills_section(GREEN),
            );
        }
    }
    state.apply_deltas(&buf);

    // Frame 1 — LEFT end, deadline-starved: a big per-call clock step burns the
    // frame budget after very few tiles → Partial with a long carried queue.
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let starved = StepClock::new(40.0);
    let code = state.render(50.0, &starved);
    assert!(
        matches!(code, FrameType::Partial),
        "frame 1 must be Partial (carried queue) for the probe to mean anything, got {code:?}"
    );

    // Pan far right: world x 19456.. lands on screen (disjoint from frame 1's
    // visible AND interest range).
    state.set_viewport(-19456.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let generous = StepClock::new(0.0);
    state.render(1_000.0, &generous);

    // The new viewport's interior must show the carpet — screen (512, 128) sits
    // inside rect column 77 (world 19712+..19952, y 0..240 rows).
    let px = state.sample_pixels(512, 128, 1, 1);
    assert_eq!(px.len(), 4);
    assert!(
        is_greenish(&px),
        "one full-budget frame after the pan must paint the NEW visible region \
         (got rgba={px:?} — the budget went to the old queue's scrolled-away tiles)"
    );
}

/// (b) SCROLL-BACK FRESHNESS. A green rect's tile is baked, then the rect MOVES
/// far away (its old tile stays cached with the stale pixels — the B2 visible
/// keep-and-rebake rule) and the viewport pans off before the re-bake. When the
/// viewport returns, the first full-budget frame must show the rect GONE from
/// its old position — not the stale cached texture.
#[test]
fn scroll_back_after_offscreen_dirty_shows_fresh_content() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("partial_reprioritization: no system-default Metal device — skipping");
        return;
    };
    let mut state = fresh_state(ctx, screen);

    // One green rect fully inside the first bake tile.
    let mut buf = header(1, HEADER_FLAG_BULK);
    write_upsert(
        &mut buf,
        &core_bytes(
            1,
            0,
            KIND_RECT,
            100.0,
            100.0,
            200.0,
            200.0,
            SECTION_BIT_FILLS,
        ),
        &fills_section(GREEN),
    );
    state.apply_deltas(&buf);

    // Bake it at viewport A (Full).
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let full = StepClock::new(0.0);
    for _ in 0..4 {
        state.render(1_000.0, &full);
    }
    let before = state.sample_pixels(200, 200, 1, 1);
    assert!(
        is_greenish(&before),
        "precondition: the rect is painted at A (got {before:?})"
    );

    // MOVE the rect far away (incremental upsert, same id). Its old tile is
    // VISIBLE at delta time → texture kept + grid dirtied (re-bake in place).
    let mut mv = header(1, 0u16);
    write_upsert(
        &mut mv,
        &core_bytes(
            1,
            0,
            KIND_RECT,
            30_000.0,
            100.0,
            200.0,
            200.0,
            SECTION_BIT_FILLS,
        ),
        &fills_section(RED),
    );
    state.apply_deltas(&mv);

    // BEFORE rendering, pan far off (the dirty old tile leaves visible ∪
    // interest) and let the schedule rebuild + drain there.
    state.set_viewport(-60_000.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    for _ in 0..4 {
        state.render(1_000.0, &full);
    }

    // Scroll BACK to A: the FIRST full-budget frame must not flash the stale
    // texture — the rect moved away, so its old interior is page background.
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(1_000.0, &full);
    let after = state.sample_pixels(200, 200, 1, 1);
    assert!(
        !is_greenish(&after),
        "scroll-back must not blit the stale pre-move texture (got green rgba={after:?} \
         at the rect's OLD position on the first frame back)"
    );
}

/// A multi-selection drag is one visual state transition. Even when the normal
/// tile raster path cannot drain its dirty work inside one frame budget, the
/// screen must never combine a newly moved selected root with selected roots
/// that are still shown at their committed positions.
#[test]
fn partial_multi_drag_never_presents_mixed_selected_positions() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("partial_multi_drag: no system-default Metal device — skipping");
        return;
    };
    let mut state = fresh_state(ctx, screen);

    // Four selected roots occupy four distinct 512px tiles. The fifth root is
    // deliberately off-screen and unselected: this is a partial root selection,
    // so the whole-scene compositor translation cannot apply.
    let mut buf = header(5, HEADER_FLAG_BULK);
    for (id, x, y) in [
        (1, 100.0, 100.0),
        (2, 612.0, 100.0),
        (3, 100.0, 612.0),
        (4, 612.0, 612.0),
        (5, 5_000.0, 5_000.0),
    ] {
        write_upsert(
            &mut buf,
            &core_bytes(id, 0, KIND_RECT, x, y, 200.0, 200.0, SECTION_BIT_FILLS),
            &fills_section(GREEN),
        );
    }
    assert_eq!(state.apply_deltas(&buf), 0);

    let full = StepClock::new(0.0);
    for _ in 0..4 {
        state.render(1_000.0, &full);
    }
    let committed = state.sample_pixels(0, 0, SURFACE, SURFACE);

    assert!(state.set_modifier_group(&[1, 2, 3, 4], 256.0, 0.0));
    let starved = StepClock::new(40.0);
    let frame = state.render(0.0, &starved);
    assert_eq!(
        frame,
        FrameType::Partial,
        "the probe must stop after one tile"
    );
    let presented = state.sample_pixels(0, 0, SURFACE, SURFACE);

    let Some((reference_ctx, reference_screen)) = make_metal() else {
        unreachable!("the same test already created one Metal context");
    };
    let mut reference = fresh_state(reference_ctx, reference_screen);
    assert_eq!(reference.apply_deltas(&buf), 0);
    for _ in 0..4 {
        reference.render(1_000.0, &full);
    }
    assert!(reference.set_modifier_group(&[1, 2, 3, 4], 256.0, 0.0));
    for _ in 0..4 {
        reference.render(1_000.0, &full);
    }
    let moved = reference.sample_pixels(0, 0, SURFACE, SURFACE);
    assert!(!is_greenish(&reference.sample_pixels(150, 150, 1, 1)));
    assert!(is_greenish(&reference.sample_pixels(400, 150, 1, 1)));
    assert!(!is_greenish(&reference.sample_pixels(700, 700, 1, 1)));
    assert!(is_greenish(&reference.sample_pixels(900, 700, 1, 1)));

    let changed_from_committed = different_pixels(&presented, &committed);
    let missing_from_moved = different_pixels(&presented, &moved);
    assert!(
        changed_from_committed > 0,
        "at least one selected tile must advance"
    );
    assert_eq!(
        missing_from_moved,
        0,
        "one presented drag frame must contain one coherent position for every selected root; \
         changed_from_committed={changed_from_committed}, missing_from_moved={missing_from_moved}, \
         top_left_old={}, top_left_new={}, bottom_right_old={}, bottom_right_new={}",
        is_greenish(&state.sample_pixels(150, 150, 1, 1)),
        is_greenish(&state.sample_pixels(400, 150, 1, 1)),
        is_greenish(&state.sample_pixels(700, 700, 1, 1)),
        is_greenish(&state.sample_pixels(900, 700, 1, 1)),
    );
}

#[test]
fn partial_400_drag_matches_a_fully_rendered_frame() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("partial_400_drag: no system-default Metal device — skipping");
        return;
    };
    let mut buf = header(401, HEADER_FLAG_BULK);
    for id in 1..=400u32 {
        let index = id - 1;
        let x = 50.0 + (index % 20) as f32 * 40.0;
        let y = 50.0 + (index / 20) as f32 * 40.0;
        write_upsert(
            &mut buf,
            &core_bytes(id, 0, KIND_RECT, x, y, 24.0, 24.0, SECTION_BIT_FILLS),
            &fills_section(GREEN),
        );
    }
    write_upsert(
        &mut buf,
        &core_bytes(
            401,
            0,
            KIND_RECT,
            5_000.0,
            5_000.0,
            24.0,
            24.0,
            SECTION_BIT_FILLS,
        ),
        &fills_section(RED),
    );
    let selected: Vec<u32> = (1..=400).collect();
    let full = StepClock::new(0.0);
    let mut state = fresh_state(ctx, screen);
    assert_eq!(state.apply_deltas(&buf), 0);
    for _ in 0..4 {
        state.render(1_000.0, &full);
    }
    let committed = state.sample_pixels(0, 0, SURFACE, SURFACE);
    assert!(state.set_modifier_group(&selected, 64.0, 0.0));
    let starved = StepClock::new(40.0);
    let frame = state.render(0.0, &starved);
    assert_eq!(frame, FrameType::Partial);
    let presented = state.sample_pixels(0, 0, SURFACE, SURFACE);

    let Some((reference_ctx, reference_screen)) = make_metal() else {
        unreachable!()
    };
    let mut reference = fresh_state(reference_ctx, reference_screen);
    assert_eq!(reference.apply_deltas(&buf), 0);
    for _ in 0..4 {
        reference.render(1_000.0, &full);
    }
    assert!(reference.set_modifier_group(&selected, 64.0, 0.0));
    for _ in 0..4 {
        reference.render(1_000.0, &full);
    }
    let moved = reference.sample_pixels(0, 0, SURFACE, SURFACE);
    assert!(different_pixels(&presented, &committed) > 0);
    assert_eq!(
        different_pixels(&presented, &moved),
        0,
        "400 roots must move together on the first partial frame"
    );
}

/// MID-ZOOM DELTA SPACE-CONSISTENCY (the README "delta landing MID-ZOOM mixes
/// spaces" caveat — pinned here to retire it). While a zoom sweep is IN FLIGHT
/// (live scale ≠ the stable bake scale; no settle), an incremental delta moves
/// a rect. The canonical tile index is SCALE-INVARIANT (C.8) and the schedule
/// maps canonical dirt into the STABLE bake space, so the edit must paint at
/// its new world position projected at the LIVE scale — softly (stale-stretch
/// is fine), but at the CORRECT screen coords, before any settle re-tile.
#[test]
fn a_delta_landing_mid_zoom_paints_at_the_correct_live_position() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("mid_zoom_delta: no system-default Metal device — skipping");
        return;
    };
    let mut state = fresh_state(ctx, screen);

    // One green rect at world (100,100)-(300,300).
    let mut buf = header(1, HEADER_FLAG_BULK);
    write_upsert(
        &mut buf,
        &core_bytes(
            1,
            0,
            KIND_RECT,
            100.0,
            100.0,
            200.0,
            200.0,
            SECTION_BIT_FILLS,
        ),
        &fills_section(GREEN),
    );
    state.apply_deltas(&buf);

    // Settle at 1.0 first (a clean baked base)…
    let full = StepClock::new(0.0);
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    for _ in 0..4 {
        state.render(1_000.0, &full);
    }

    // …then sweep the zoom WITHOUT settling: a fresh scale every frame keeps
    // the settle re-tile from firing (live ≠ bake space from here on).
    for (i, s) in [1.1f32, 1.2, 1.3, 1.4, 1.5].iter().enumerate() {
        let _ = i;
        state.set_viewport(0.0, 0.0, *s, SURFACE as f32, SURFACE as f32, 1.0);
        state.render(1_000.0, &full);
    }

    // Mid-sweep: MOVE the rect to world (400,100) and keep sweeping (no settle).
    let mut mv = header(1, 0u16);
    write_upsert(
        &mut mv,
        &core_bytes(
            1,
            0,
            KIND_RECT,
            400.0,
            100.0,
            200.0,
            200.0,
            SECTION_BIT_FILLS,
        ),
        &fills_section(GREEN),
    );
    state.apply_deltas(&mv);
    for s in [1.55f32, 1.6] {
        state.set_viewport(0.0, 0.0, s, SURFACE as f32, SURFACE as f32, 1.0);
        state.render(1_000.0, &full);
    }

    // At live scale 1.6: new center world (500,200) → screen (800,320) must be
    // green; the OLD center world (200,200) → screen (320,320) must be page bg.
    let at_new = state.sample_pixels(800, 320, 1, 1);
    let at_old = state.sample_pixels(320, 320, 1, 1);
    assert!(
        is_greenish(&at_new),
        "mid-zoom delta must paint at the NEW world position projected at the \
         LIVE scale (screen 800,320), got rgba={at_new:?} — bake/live space mixing"
    );
    assert!(
        !is_greenish(&at_old),
        "the rect's OLD position must be cleared mid-sweep (screen 320,320), \
         got rgba={at_old:?} — stale content at the pre-move coords"
    );
}

/// F32 PRECISION ENVELOPE (backlog 07). World coordinates cross the wire as
/// f32 and the tile CTM multiplies them by `scale·dpr` in f32 — far from the
/// origin the product quantizes (ULP(8e7) = 8 device px) and the STORAGE
/// itself quantizes (ULP(5e6) = 0.5 world units), so an UNBOUNDED canvas
/// jitters at deep zoom. The pragmatic industry envelope (Figma bounds its
/// canvas to ±~65k) keeps everything sub-pixel: at ±131,072 world units the
/// f32 ULP is 1/64 world unit → ≤0.25 device px at a 16× device factor. This
/// pins that a rect at the envelope's edge paints within 1 device px of its
/// exact position at deep zoom — the guarantee a document-coordinate clamp
/// (the Figma model) relies on, WITHOUT camera-relative rebase machinery.
#[test]
fn f32_precision_stays_subpixel_within_the_document_envelope() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("f32_envelope: no system-default Metal device — skipping");
        return;
    };
    let mut state = fresh_state(ctx, screen);

    // A green rect at the FAR EDGE of the envelope: world x 131,000.
    const FAR_X: f32 = 131_000.0;
    let mut buf = header(1, HEADER_FLAG_BULK);
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, FAR_X, 100.0, 50.0, 50.0, SECTION_BIT_FILLS),
        &fills_section(GREEN),
    );
    state.apply_deltas(&buf);

    // Deep zoom onto it: scale 8, dpr 2 → device factor 16. Pan so the rect's
    // left edge lands at screen CSS x=100 → device 200.
    let scale = 8.0f32;
    let dpr = 2.0f32;
    let tx = -(FAR_X) + 100.0 / scale; // world pan: edge at CSS 100
    let full = StepClock::new(0.0);
    state.set_viewport(tx, -50.0, scale, SURFACE as f32, SURFACE as f32, dpr);
    for _ in 0..6 {
        state.render(1_000.0, &full);
    }

    // Expected edge at device x = 200 (CSS 100 × dpr 2). Probe 2px inside and
    // 2px outside — a >1px quantization error flips one of them. Vertically the
    // rect spans world y 100..150 → CSS (y+50)·8 = 1200..1600 … pan puts it at
    // CSS 400..800 → device 800..1600; probe at device y=900 (inside SURFACE).
    let inside = state.sample_pixels(202, 900, 1, 1);
    let outside = state.sample_pixels(197, 900, 1, 1);
    assert!(
        is_greenish(&inside),
        "2px inside the expected edge must be rect content (got {inside:?}) — \
         f32 quantization pushed the edge past 1 device px inside the envelope"
    );
    assert!(
        !is_greenish(&outside),
        "2px outside the expected edge must be background (got {outside:?}) — \
         f32 quantization pushed the edge past 1 device px inside the envelope"
    );
}

#[test]
fn released_translation_never_flashes_pixels_at_the_old_position() {
    use render_core::delta::generated_layout_v2::{OP_POSITION, POSITION_RECORD_SIZE};
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(2048, 1024)
        .expect("release ghost regression requires real Metal");
    let mut state = RenderState::with_budget(
        ctx,
        screen,
        Viewport {
            scale: 1.,
            dpr: 1.,
            surface_w: 2048.,
            surface_h: 1024.,
            ..Default::default()
        },
        VramBudget::desktop(),
    );
    render_core::testing::configure_test_background(&mut state);
    let roots = [(1u32, 100f32, 100f32)];
    let mut initial = header(1, HEADER_FLAG_BULK);
    for (id, x, y) in roots {
        let mut core = core_bytes(id, 0, KIND_RECT, x, y, 200., 200., SECTION_BIT_FILLS);
        core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&0.5f32.to_le_bytes());
        write_upsert(&mut initial, &core, &fills_section(GREEN));
    }
    assert_eq!(state.apply_deltas(&initial), 0);
    let full = StepClock::new(0.);
    for _ in 0..8 {
        state.render(1000., &full);
    }
    let background = state.sample_pixels(20, 20, 1, 1);
    assert_ne!(state.sample_pixels(150, 150, 1, 1), background);
    assert!(state.set_modifier_group(&[1], 256., 0.));
    for _ in 0..4 {
        state.render(1000., &full);
    }
    assert_eq!(
        state.sample_pixels(150, 150, 1, 1),
        background,
        "live preview must already clear the old position"
    );
    let mut committed = header(1, 0);
    for (id, x, y) in roots {
        committed.push(OP_POSITION);
        committed.extend_from_slice(&[0; 3]);
        committed.extend_from_slice(&(POSITION_RECORD_SIZE as u32).to_le_bytes());
        committed.extend_from_slice(&id.to_le_bytes());
        committed.extend_from_slice(&(x + 256.).to_le_bytes());
        committed.extend_from_slice(&y.to_le_bytes());
    }
    assert_eq!(state.apply_deltas(&committed), 0);
    assert!(state.clean_modifiers());
    let starved = StepClock::new(40.);
    let kind = state.render(0., &starved);
    let old_positions = [(150, 150)];
    let first_frame: Vec<_> = old_positions
        .iter()
        .map(|&(x, y)| state.sample_pixels(x, y, 1, 1))
        .collect();
    // Distinguish a transient presentation bug from incorrect committed data.
    for _ in 0..4 {
        state.render(1000., &full);
    }
    for (x, y) in old_positions {
        assert_eq!(
            state.sample_pixels(x, y, 1, 1),
            background,
            "full frame must clear old canonical positions"
        );
        assert_ne!(
            state.sample_pixels(x + 256, y, 1, 1),
            background,
            "committed destination must be present"
        );
    }
    for ((x, y), actual) in old_positions.into_iter().zip(first_frame) {
        assert_eq!(actual, background, "released old position ({x},{y}), kind={kind:?}: stale/faded source pixels are visible only in the first partial frame");
    }
}
