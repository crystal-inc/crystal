//! BLOK 3.1: per-frame TEXT LAYOUT budget. A scene whose visible text set far
//! exceeds `MAX_TEXT_LAYOUTS_PER_FRAME` (the zoom-to-fit / doc-open case) must
//! NOT lay everything out in one frame — the pre-pass lays out at most the cap,
//! DEFERS the rest (frames report Partial so the loop stays awake), and drains
//! over the following frames until every node is laid out.
#![cfg(feature = "metal")]

use std::time::Instant;

use objc2::rc::Retained;
use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};
use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{
    AUTO_RESIZE_FIXED, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    KIND_TEXT, LIST_STYLE_NONE, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
    OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT,
    SECTION_BIT_TEXT, TEXT_ALIGN_LEFT, TEXT_TRUNCATION_NONE, UPSERT_CORE_SIZE, VERTICAL_ALIGN_TOP,
};
use render_core::metrics::frame_metrics;
use render_core::render::{Clock, FrameType, RenderState, Viewport, MAX_TEXT_LAYOUTS_PER_FRAME};
use skia_safe::{
    gpu::{self, mtl, Budgeted, SurfaceOrigin},
    AlphaType, ColorType, ImageInfo,
};

const SURFACE: i32 = 1024;
const BLEND_NORMAL: u8 = 1;

struct InstantClock {
    start: Instant,
}
impl Clock for InstantClock {
    fn now_ms(&self) -> f64 {
        self.start.elapsed().as_secs_f64() * 1000.0
    }
}

/// Scripted clock: every `now_ms` call advances by `step_ms` — models work whose
/// per-item cost dwarfs the frame budget (the cost-aware min-progress test).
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

fn core_bytes(id: u32, x: f32, y: f32, w: f32, h: f32) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&0u32.to_le_bytes());
    core[OFFSET_KIND] = KIND_TEXT;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
        .copy_from_slice(&SECTION_BIT_TEXT.to_le_bytes());
    core
}

/// One-paragraph one-span TEXT section carrying `text` (valid UTF-8).
fn text_section(text: &str) -> Vec<u8> {
    let blob = text.as_bytes();
    // container header (12 B)
    let mut b = vec![
        AUTO_RESIZE_FIXED,
        VERTICAL_ALIGN_TOP,
        TEXT_TRUNCATION_NONE,
        0,
    ];
    b.extend_from_slice(&(-1i32).to_le_bytes()); // maxLines: none
    b.extend_from_slice(&1u16.to_le_bytes()); // paragraphCount
    b.extend_from_slice(&[0u8; 2]); // pad2
                                    // paragraph header (16 B)
    b.extend_from_slice(&1u16.to_le_bytes()); // spanCount
    b.push(TEXT_ALIGN_LEFT);
    b.push(LIST_STYLE_NONE);
    b.extend_from_slice(&0f32.to_le_bytes()); // paragraphSpacing
    b.extend_from_slice(&0f32.to_le_bytes()); // paragraphIndent
    b.extend_from_slice(&0u16.to_le_bytes()); // listLevel
    b.extend_from_slice(&[0u8; 2]); // pad
                                    // span record (52 B — exact generated_layout_v2 offsets)
    let mut span = vec![0u8; 52];
    span[0..4].copy_from_slice(&1u32.to_le_bytes()); // fontId
    span[4..8].copy_from_slice(&0u32.to_le_bytes()); // pmStart
    span[8..12].copy_from_slice(&(blob.len() as u32).to_le_bytes()); // byteLen
    span[12..16].copy_from_slice(&16f32.to_le_bytes()); // fontSize
    span[16..20].copy_from_slice(&400i32.to_le_bytes()); // fontWeight
    span[20..24].copy_from_slice(&0xFF000000u32.to_le_bytes()); // color
    span[24..28].copy_from_slice(&0f32.to_le_bytes()); // letterSpacing
    span[28..32].copy_from_slice(&0f32.to_le_bytes()); // lineHeight
                                                       // units/fontStyle/textCase/decoration bytes stay 0 (their none/auto encodings)
    b.extend_from_slice(&span);
    b.extend_from_slice(blob);
    b
}

fn many_text_nodes(count: u32) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&count.to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    for i in 0..count {
        let core = core_bytes(
            i + 1,
            ((i % 16) * 64) as f32,
            ((i / 16) * 40) as f32,
            60.0,
            30.0,
        );
        let sections = text_section("budget");
        buf.push(OP_UPSERT);
        buf.extend_from_slice(&[0u8; 3]);
        buf.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
        buf.extend_from_slice(&core);
        buf.extend_from_slice(&sections);
    }
    buf
}

fn two_text_nodes(first_x: f32, second_x: f32) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&2u32.to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    for (id, x, text) in [(1, first_x, "selected"), (2, second_x, "stationary")] {
        let core = core_bytes(id, x, 40.0, 180.0, 40.0);
        let sections = text_section(text);
        buf.extend_from_slice(&[OP_UPSERT, 0, 0, 0]);
        buf.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
        buf.extend_from_slice(&core);
        buf.extend_from_slice(&sections);
    }
    buf
}

#[test]
fn partial_drag_lays_out_offscreen_selected_text_that_enters_the_viewport() {
    let (live_ctx, live_screen) = make_metal().expect("Metal device required");
    let (reference_ctx, reference_screen) = make_metal().expect("Metal device required");
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut live = RenderState::with_budget(live_ctx, live_screen, viewport, VramBudget::desktop());
    let mut reference = RenderState::with_budget(
        reference_ctx,
        reference_screen,
        viewport,
        VramBudget::desktop(),
    );
    render_core::testing::configure_test_background(&mut live);
    render_core::testing::configure_test_background(&mut reference);
    live.set_fast_mode(false);
    reference.set_fast_mode(false);
    assert_eq!(live.apply_deltas(&two_text_nodes(1_600.0, 2_000.0)), 0);
    assert_eq!(reference.apply_deltas(&two_text_nodes(100.0, 2_000.0)), 0);
    let clock = InstantClock {
        start: Instant::now(),
    };
    for _ in 0..12 {
        live.render(1_000.0, &clock);
        reference.render(1_000.0, &clock);
    }
    assert!(live.set_modifier_group(&[1], -1_500.0, 0.0));
    for _ in 0..12 {
        live.render(1_000.0, &clock);
    }
    assert!(!live.text_layout_snapshot(1).is_empty());
    assert_eq!(
        live.read_screen_rgba_for_test(),
        reference.read_screen_rgba_for_test(),
        "direct gesture paint and text admission must use the same selected subtrees",
    );
}

#[test]
fn text_layout_budget_caps_per_frame_and_drains() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("text_budget: no system-default Metal device — skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);

    const NODES: u32 = 200; // > 3 × the cap → needs ≥ 4 frames to drain
    assert_eq!(
        state.apply_deltas(&many_text_nodes(NODES)),
        0,
        "delta must apply cleanly"
    );

    let clock = InstantClock {
        start: Instant::now(),
    };
    let mut total_laid = 0u32;
    let mut max_per_frame = 0u32;
    let mut frames = 0u32;
    loop {
        state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        let frame_type = state.render(1000.0, &clock);
        let laid = frame_metrics().text_nodes_laid_out;
        total_laid += laid;
        max_per_frame = max_per_frame.max(laid);
        frames += 1;
        if total_laid >= NODES {
            break;
        }
        assert!(
            matches!(frame_type, FrameType::Partial),
            "a frame that deferred text layouts must report Partial so the loop drains \
             (frame {frames}, laid {laid}, total {total_laid})"
        );
        assert!(
            frames < 32,
            "the drain must converge (stuck at {total_laid}/{NODES})"
        );
    }

    // Pin the cap value so the assertions below are literal (a test referencing
    // only the const would trivially pass under any const value).
    assert_eq!(
        MAX_TEXT_LAYOUTS_PER_FRAME, 64,
        "budget constant drifted — update the literals"
    );
    assert!(
        max_per_frame <= 64,
        "no frame may lay out more than the budget: peak {max_per_frame} > cap 64"
    );
    assert_eq!(
        total_laid, NODES,
        "every visible text node lays out eventually"
    );
    assert!(
        frames >= 4,
        "the 200-node drain spans multiple frames (got {frames})"
    );
}

#[test]
fn text_layout_budget_guarantees_progress_past_the_deadline() {
    // B#22: a frame whose budget is ALREADY spent when the text pass runs
    // (deadline in the past — the earlier passes ate it) must still make
    // minimum progress, or a heavy scene would defer everything forever.
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("text_budget_progress: no system-default Metal device — skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    const NODES: u32 = 40;
    assert_eq!(state.apply_deltas(&many_text_nodes(NODES)), 0);

    let clock = InstantClock {
        start: Instant::now(),
    };
    let mut total = 0u32;
    for frame in 0..32 {
        state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        // ZERO frame budget: the deadline is past the moment the pass starts.
        state.render(0.0, &clock);
        total += frame_metrics().text_nodes_laid_out;
        if total >= NODES {
            eprintln!("drained in {} frames", frame + 1);
            break;
        }
    }
    assert_eq!(
        total, NODES,
        "the zero-budget drain must still converge via the minimum-progress guarantee"
    );
}

/// BLOK 3b(i) — COST-AWARE min-progress: the B#22 guarantee keeps laying out
/// past the deadline, but it must be bounded by TIME, not only by node count —
/// eight pathological nodes (huge glyph counts) would otherwise eat several
/// frames' worth of wall clock inside one frame. With per-layout cost far above
/// the budget, the pass lays out AT LEAST one node (convergence) but yields
/// BEFORE the fixed 8-node floor.
#[test]
fn min_progress_is_cost_aware_not_count_blind() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("text_budget_cost: no system-default Metal device — skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    const NODES: u32 = 40;
    assert_eq!(state.apply_deltas(&many_text_nodes(NODES)), 0);

    // Every now_ms() call advances 10 ms — each laid-out node "costs" tens of
    // ms of wall clock, so the min-progress hard ceiling engages after the
    // first node(s), long before the 8-node floor.
    let slow = StepClock::new(10.0);
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(0.0, &slow);
    let laid = frame_metrics().text_nodes_laid_out;
    assert!(
        laid >= 1,
        "at least one node lays out per frame (convergence)"
    );
    assert!(
        laid < 8,
        "with per-node cost far above the budget the pass must yield before the \
         8-node floor (laid {laid}) — min-progress is a convergence guarantee, \
         not a license to spend unbounded time"
    );
}

/// Leaving the interest region does not change a paragraph's shaping inputs.
/// Returning to already-prepared text must not create another deferred-layout
/// drain (and its textless tile bakes) merely because the camera moved.
#[test]
fn returning_to_unchanged_text_reuses_layouts_without_another_drain() {
    let (ctx, screen) = make_metal().expect("Metal device required for cache regression");
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(state.apply_deltas(&many_text_nodes(200)), 0);
    let clock = InstantClock {
        start: Instant::now(),
    };
    let mut layouts = 0;
    for _ in 0..24 {
        state.render(1000.0, &clock);
        layouts += frame_metrics().text_nodes_laid_out;
    }
    assert_eq!(layouts, 200);
    let snapshots: Vec<_> = (1..=200).map(|id| state.text_layout_snapshot(id)).collect();
    assert!(snapshots.iter().all(|snapshot| !snapshot.is_empty()));
    for _ in 0..2 {
        state.set_viewport(-100_000.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        for _ in 0..8 {
            state.render(1000.0, &clock);
            assert_eq!(frame_metrics().text_nodes_laid_out, 0);
        }
        state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        for frame in 0..24 {
            state.render(1000.0, &clock);
            assert_eq!(
                frame_metrics().text_nodes_laid_out,
                0,
                "camera return must reuse the same paragraphs (frame {frame})"
            );
        }
        assert_eq!(
            (1..=200)
                .map(|id| state.text_layout_snapshot(id))
                .collect::<Vec<_>>(),
            snapshots
        );
    }
}

fn one_text_delta(text: &str, w: f32, h: f32, kind: u8) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&1u32.to_le_bytes());
    buf.extend_from_slice(&0u16.to_le_bytes());
    let mut core = core_bytes(1, 0.0, 0.0, w, h);
    core[OFFSET_KIND] = kind;
    let sections = if kind == KIND_TEXT {
        text_section(text)
    } else {
        core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&0u16.to_le_bytes());
        Vec::new()
    };
    buf.extend_from_slice(&[OP_UPSERT, 0, 0, 0]);
    buf.extend_from_slice(&((core.len() + sections.len()) as u32).to_le_bytes());
    buf.extend_from_slice(&core);
    buf.extend_from_slice(&sections);
    buf
}

fn text_state() -> (RenderState, InstantClock) {
    let (ctx, screen) = make_metal().expect("Metal device required for cache regression");
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(
        state.apply_deltas(&one_text_delta(
            "Original paragraph",
            200.0,
            100.0,
            KIND_TEXT
        )),
        0
    );
    (
        state,
        InstantClock {
            start: Instant::now(),
        },
    )
}

fn settle_at(state: &mut RenderState, clock: &InstantClock, tx: f32) -> u32 {
    state.set_viewport(tx, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let mut layouts = 0;
    for _ in 0..12 {
        state.render(1000.0, clock);
        layouts += frame_metrics().text_nodes_laid_out;
    }
    layouts
}

fn assert_no_text_readbacks(state: &RenderState, change: &str) {
    assert!(
        state.text_layout_snapshot(1).is_empty(),
        "stale snapshot after {change}"
    );
    assert_eq!(state.caret_rect_for(1, 1), [0.0, 0.0, 0.0]);
    assert_eq!(state.selection_rects_for(1, 0, 4), 0u32.to_le_bytes());
    assert_eq!(state.pm_pos_at_point(1, 20.0, 10.0), 0);
}

#[test]
fn offscreen_text_readbacks_reject_content_box_type_delete_and_font_changes() {
    use render_core::delta::generated_layout_v2::{KIND_RECT, OP_REMOVE};
    for change in [
        "content", "box", "type", "delete", "font", "bulk", "fallback", "emoji",
    ] {
        let (mut state, clock) = text_state();
        assert_eq!(settle_at(&mut state, &clock, 0.0), 1);
        let original = state.text_layout_snapshot(1);
        assert!(!original.is_empty());
        let caret = state.caret_rect_for(1, 1);
        let selection = state.selection_rects_for(1, 0, 4);
        let hit = state.pm_pos_at_point(1, 20.0, 10.0);
        settle_at(&mut state, &clock, -100_000.0);
        assert_eq!(state.text_layout_snapshot(1), original, "{change}");
        assert_eq!(state.caret_rect_for(1, 1), caret);
        assert_eq!(state.selection_rects_for(1, 0, 4), selection);
        assert_eq!(state.pm_pos_at_point(1, 20.0, 10.0), hit);
        match change {
            "content" => assert_eq!(
                state.apply_deltas(&one_text_delta(
                    "Changed content with more wrapping",
                    200.0,
                    100.0,
                    KIND_TEXT
                )),
                0
            ),
            "box" => assert_eq!(
                state.apply_deltas(&one_text_delta("Original paragraph", 30.0, 20.0, KIND_TEXT)),
                0
            ),
            "type" => assert_eq!(
                state.apply_deltas(&one_text_delta("", 200.0, 100.0, KIND_RECT)),
                0
            ),
            "delete" => {
                let mut delta = Vec::new();
                delta.extend_from_slice(&DELTA_MAGIC_BYTES);
                delta.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
                delta.extend_from_slice(&1u32.to_le_bytes());
                delta.extend_from_slice(&0u16.to_le_bytes());
                delta.extend_from_slice(&[OP_REMOVE, 0, 0, 0]);
                delta.extend_from_slice(&4u32.to_le_bytes());
                delta.extend_from_slice(&1u32.to_le_bytes());
                assert_eq!(state.apply_deltas(&delta), 0);
            }
            "font" => state.register_font(
                1,
                1,
                include_bytes!("../src/text/text_fonts/Inter-Regular.ttf"),
                400,
                0,
                0,
            ),
            "bulk" => assert_eq!(state.apply_deltas(&many_text_nodes(0)), 0),
            "fallback" | "emoji" => state.register_font(
                999,
                999,
                include_bytes!("../src/text/text_fonts/Inter-Regular.ttf"),
                400,
                0,
                if change == "fallback" { 1 } else { 2 },
            ),
            _ => unreachable!(),
        }
        // No intervening render: do not combine changed source/geometry with
        // an old paragraph. A reused id must not resurrect its former version.
        assert_no_text_readbacks(&state, &format!("{change} mutation"));
        if matches!(change, "delete" | "type" | "bulk") {
            assert_eq!(
                state.apply_deltas(&one_text_delta("Replacement", 200.0, 100.0, KIND_TEXT)),
                0
            );
            assert_no_text_readbacks(&state, &format!("{change} replacement"));
        }
        assert_eq!(settle_at(&mut state, &clock, 0.0), 1, "{change}");
        assert!(!state.text_layout_snapshot(1).is_empty());
        if matches!(change, "fallback" | "emoji") {
            for tx in [0.0, -100_000.0] {
                settle_at(&mut state, &clock, tx);
                let before_registration = state.text_layout_snapshot(1);
                state.register_font(
                    999,
                    999,
                    include_bytes!("../src/text/text_fonts/Inter-Regular.ttf"),
                    400,
                    0,
                    0,
                );
                if change == "fallback" && tx < 0.0 {
                    // The first flags=0 registration removed this alias from the
                    // fallback chain. Repeating the same regular registration is
                    // not a text-input or effective-font change, so the retained
                    // offscreen paragraph remains valid.
                    assert_eq!(state.text_layout_snapshot(1), before_registration);
                    assert_eq!(settle_at(&mut state, &clock, 0.0), 0);
                } else {
                    assert_no_text_readbacks(
                        &state,
                        &format!("{change} flag removal at viewport {tx}"),
                    );
                    assert_eq!(settle_at(&mut state, &clock, 0.0), 1);
                }
            }
        }
    }
}

#[test]
fn offscreen_resize_modifier_and_cancellation_validate_effective_box() {
    let (mut state, clock) = text_state();
    assert_eq!(settle_at(&mut state, &clock, 0.0), 1);
    let original = state.text_layout_snapshot(1);
    settle_at(&mut state, &clock, -100_000.0);
    assert!(state.set_modifier_box(1, 0.0, 0.0, 40.0, 100.0, 0.0, 0.0, false));
    assert_no_text_readbacks(&state, "resize modifier");
    assert!(state.clean_modifiers());
    // Cancellation before shaping restores the original valid input key.
    assert_eq!(state.text_layout_snapshot(1), original);
    assert_eq!(settle_at(&mut state, &clock, 0.0), 0);
    assert!(state.set_modifier_box(1, 0.0, 0.0, 40.0, 100.0, 0.0, 0.0, false));
    assert_eq!(settle_at(&mut state, &clock, 0.0), 1);
    assert_ne!(state.text_layout_snapshot(1), original);
    settle_at(&mut state, &clock, -100_000.0);
    assert!(state.clean_modifiers());
    assert_no_text_readbacks(&state, "modifier cancellation");
    assert_eq!(settle_at(&mut state, &clock, 0.0), 1);
    assert_eq!(state.text_layout_snapshot(1), original);
}

#[test]
fn unrelated_regular_and_rejected_font_registrations_keep_text_layouts() {
    let (mut state, clock) = text_state();
    assert_eq!(settle_at(&mut state, &clock, 0.0), 1);
    let original = state.text_layout_snapshot(1);
    for tx in [0.0, -100_000.0] {
        settle_at(&mut state, &clock, tx);
        state.register_font(
            999,
            999,
            include_bytes!("../src/text/text_fonts/Inter-Regular.ttf"),
            400,
            0,
            0,
        );
        assert_eq!(state.text_layout_snapshot(1), original);
        state.register_font(998, 998, b"not a font", 400, 0, 3);
        assert_eq!(state.text_layout_snapshot(1), original);
        assert_eq!(settle_at(&mut state, &clock, 0.0), 0);
    }
}
