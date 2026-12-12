//! BLOK 3.1: per-frame TEXT LAYOUT budget. A scene whose visible text set far
//! exceeds `MAX_TEXT_LAYOUTS_PER_FRAME` (the zoom-to-fit / doc-open case) must
//! NOT lay everything out in one frame: the pre-pass lays out at most the cap,
//! DEFERS the rest (frames report Partial so the loop stays awake), and drains
//! over the following frames until every node is laid out.
#![cfg(feature = "metal")]

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{KIND_RECT, KIND_TEXT, SECTION_BIT_TEXT};
use render_core::metrics::frame_metrics;
use render_core::platform::metal::offscreen_pair;
use render_core::render::InstantClock;
use render_core::render::{Clock, FrameType, RenderState, Viewport, MAX_TEXT_LAYOUTS_PER_FRAME};
use render_core::testing::delta::{
    bulk_header, delta, header, upsert_record, write_remove, write_upsert, CoreSpec,
};

const SURFACE: i32 = 1024;

/// Scripted clock: every `now_ms` call advances by `step_ms`; models work whose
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

/// A visible root TEXT node at `(x, y)`, `w`x`h`.
fn text_core(id: u32, x: f32, y: f32, w: f32, h: f32) -> CoreSpec {
    CoreSpec::boxed(id, 0, KIND_TEXT, x, y, w, h, SECTION_BIT_TEXT)
}

/// One-paragraph one-span TEXT section carrying `text` (valid UTF-8).
fn text_section(text: &str) -> Vec<u8> {
    render_core::testing::delta::solid_text_section(text, 1, 16.0, 0xff000000, 1)
}

fn many_text_nodes(count: u32) -> Vec<u8> {
    let mut buf = bulk_header(count);
    for i in 0..count {
        let (x, y) = (((i % 16) * 64) as f32, ((i / 16) * 40) as f32);
        write_upsert(
            &mut buf,
            &text_core(i + 1, x, y, 60.0, 30.0),
            &text_section("budget"),
        );
    }
    buf
}

fn two_text_nodes(first_x: f32, second_x: f32) -> Vec<u8> {
    let mut buf = bulk_header(2);
    for (id, x, text) in [(1, first_x, "selected"), (2, second_x, "stationary")] {
        write_upsert(
            &mut buf,
            &text_core(id, x, 40.0, 180.0, 40.0),
            &text_section(text),
        );
    }
    buf
}

#[test]
fn partial_drag_lays_out_offscreen_selected_text_that_enters_the_viewport() {
    let (live_ctx, live_screen) = offscreen_pair(SURFACE, SURFACE).expect("Metal device required");
    let (reference_ctx, reference_screen) =
        offscreen_pair(SURFACE, SURFACE).expect("Metal device required");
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
    let clock = InstantClock::new();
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
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("text_budget: no system-default Metal device, skipping");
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

    let clock = InstantClock::new();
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
        "budget constant drifted: update the literals"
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
    // (deadline in the past: the earlier passes ate it) must still make
    // minimum progress, or a heavy scene would defer everything forever.
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("text_budget_progress: no system-default Metal device, skipping");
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

    let clock = InstantClock::new();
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

/// BLOK 3b(i) (COST-AWARE min-progress: the B#22 guarantee keeps laying out
/// past the deadline, but it must be bounded by TIME, not only by node count)
/// eight pathological nodes (huge glyph counts) would otherwise eat several
/// frames' worth of wall clock inside one frame. With per-layout cost far above
/// the budget, the pass lays out AT LEAST one node (convergence) but yields
/// BEFORE the fixed 8-node floor.
#[test]
fn min_progress_is_cost_aware_not_count_blind() {
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("text_budget_cost: no system-default Metal device, skipping");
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

    // Every now_ms() call advances 10 ms: each laid-out node "costs" tens of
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
         8-node floor (laid {laid}): min-progress is a convergence guarantee, \
         not a license to spend unbounded time"
    );
}

/// Leaving the interest region does not change a paragraph's shaping inputs.
/// Returning to already-prepared text must not create another deferred-layout
/// drain (and its textless tile bakes) merely because the camera moved.
#[test]
fn returning_to_unchanged_text_reuses_layouts_without_another_drain() {
    let (ctx, screen) =
        offscreen_pair(SURFACE, SURFACE).expect("Metal device required for cache regression");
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
    let clock = InstantClock::new();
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
    let mut core = CoreSpec {
        kind,
        ..text_core(1, 0.0, 0.0, w, h)
    };
    let sections = if kind == KIND_TEXT {
        text_section(text)
    } else {
        core.section_mask = 0;
        Vec::new()
    };
    delta(false, &[upsert_record(&core, &sections)])
}

fn text_state() -> (RenderState, InstantClock) {
    let (ctx, screen) =
        offscreen_pair(SURFACE, SURFACE).expect("Metal device required for cache regression");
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
    (state, InstantClock::new())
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
                let mut remove = header(1, 0);
                write_remove(&mut remove, 1);
                assert_eq!(state.apply_deltas(&remove), 0);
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
                if change == "emoji" && tx < 0.0 {
                    // The visible pass removed the emoji alias. Restore and warm
                    // it before testing a separate removal while offscreen.
                    state.register_font(
                        999,
                        999,
                        include_bytes!("../src/text/text_fonts/Inter-Regular.ttf"),
                        400,
                        0,
                        2,
                    );
                    assert_eq!(settle_at(&mut state, &clock, 0.0), 1);
                    assert!(!state.text_layout_snapshot(1).is_empty());
                }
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
