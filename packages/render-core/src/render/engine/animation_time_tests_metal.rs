//! A frame samples every animation at one time: its render start, or the
//! moment the host predicts its pixels reach the screen.
use crate::delta::generated_layout_v2::*;
use crate::render::{Clock, RenderState, Viewport};

struct At(f64);
impl Clock for At {
    fn now_ms(&self) -> f64 {
        self.0
    }
}

fn state() -> RenderState {
    let (ctx, surface) =
        crate::platform::metal::offscreen_pair(64, 64).expect("real Metal required");
    let mut state = RenderState::new(
        ctx,
        surface,
        Viewport {
            surface_w: 64.,
            surface_h: 64.,
            ..Default::default()
        },
    );
    crate::testing::configure_test_background(&mut state);
    let clip = include_bytes!("../../../tests/fixtures/animations/clip.bin");
    state
        .register_animation_clip(1, clip)
        .expect("fixture clip");
    state
}

/// One instance of clip 1, sent `elapsed_ms` into its playback.
fn chrome(elapsed_ms: f32) -> Vec<u8> {
    let mut bytes = vec![0u8; CHROME_HEADER_SIZE + ANIMATION_INSTANCE_SIZE + 4];
    bytes[CHROME_HEADER_OFFSET_ANIMATIONCOUNT..CHROME_HEADER_OFFSET_ANIMATIONCOUNT + 2]
        .copy_from_slice(&1u16.to_le_bytes());
    bytes[CHROME_HEADER_OFFSET_ANIMATIONVERSION..CHROME_HEADER_OFFSET_ANIMATIONVERSION + 2]
        .copy_from_slice(&(ANIMATION_VERSION as u16).to_le_bytes());
    let r = &mut bytes[CHROME_HEADER_SIZE..];
    for (off, value) in [
        (ANIMATION_INSTANCE_OFFSET_ID, 7u32),
        (ANIMATION_INSTANCE_OFFSET_GENERATION, 1),
        (ANIMATION_INSTANCE_OFFSET_CLIP_ID, 1),
        (ANIMATION_INSTANCE_OFFSET_TINT_COUNT, 1),
    ] {
        r[off..off + 4].copy_from_slice(&value.to_le_bytes());
    }
    r[ANIMATION_INSTANCE_OFFSET_ELAPSED_MS..ANIMATION_INSTANCE_OFFSET_ELAPSED_MS + 4]
        .copy_from_slice(&elapsed_ms.to_le_bytes());
    for (i, n) in [0f32, 0., 10., 0., 10., 10., 0., 10.]
        .into_iter()
        .enumerate()
    {
        let off = ANIMATION_INSTANCE_OFFSET_PLACEMENT0 + i * 4;
        r[off..off + 4].copy_from_slice(&n.to_le_bytes());
    }
    r[ANIMATION_INSTANCE_SIZE..].copy_from_slice(&0xff00_00ffu32.to_le_bytes());
    bytes
}

#[test]
fn a_frame_samples_animations_at_its_lead_and_accepts_instances_there() {
    let mut state = state();
    assert!(state.set_chrome(&chrome(40.)));
    state.set_animation_present_lead_ms(25.);
    state.render(16., &At(1000.));
    assert_eq!(state.animation_frame_ms, 1025.);
    assert_eq!(state.animation_lead_ms(), 25.);
    // Accepted at the time it is first drawn for: its first pose is the
    // elapsed time it was sent with, as without a lead.
    assert_eq!(
        state.animation_player.elapsed(7, state.animation_frame_ms),
        Some(40.)
    );
    state.set_animation_present_lead_ms(20.);
    state.render(16., &At(1016.));
    assert_eq!(
        state.animation_player.elapsed(7, state.animation_frame_ms),
        Some(51.)
    );
}

#[test]
fn losing_the_prediction_holds_motion_instead_of_reversing_it() {
    let mut state = state();
    assert!(state.set_chrome(&chrome(0.)));
    state.set_animation_present_lead_ms(30.);
    state.render(16., &At(1000.));
    state.render(16., &At(1010.));
    assert_eq!(state.animation_frame_ms, 1030., "held at the last led time");
    state.render(16., &At(1040.));
    assert_eq!(state.animation_frame_ms, 1040., "render start once past it");
}

#[test]
fn without_a_lead_animations_sample_at_render_start() {
    let mut state = state();
    assert!(state.set_chrome(&chrome(0.)));
    state.render(16., &At(500.));
    assert_eq!(state.animation_frame_ms, 500.);
    assert_eq!(state.animation_lead_ms(), 0.);
}
