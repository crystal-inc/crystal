use super::*;
use crate::delta::generated_layout_v2::*;
use crate::render::{Clock, FrameType};
struct At(f64);
impl Clock for At {
    fn now_ms(&self) -> f64 {
        self.0
    }
}
const WIRE: &[u8] = include_bytes!("../../../../tests/fixtures/animations/frame-growth.bin");
const QUAD: [f64; 8] = [
    242.123456789,
    126.,
    284.,
    128.,
    296.313579103,
    198.420019,
    249.500001,
    195.234567891,
];

fn track(generation: u32, previous: u32, from: f64, to: f64, elapsed: f64) -> Vec<u8> {
    let mut wire = WIRE.to_vec();
    let off =
        wire.len() - ANIMATION_FRAME_GROWTH_PLACEMENT_SIZE - ANIMATION_FRAME_GROWTH_TRACK_SIZE;
    for (field, n) in [
        (ANIMATION_FRAME_GROWTH_TRACK_OFFSET_GENERATION, generation),
        (
            ANIMATION_FRAME_GROWTH_TRACK_OFFSET_PREVIOUS_GENERATION,
            previous,
        ),
    ] {
        wire[off + field..off + field + 4].copy_from_slice(&n.to_le_bytes());
    }
    for (field, n) in [
        (ANIMATION_FRAME_GROWTH_TRACK_OFFSET_FROM_HEIGHT, from),
        (ANIMATION_FRAME_GROWTH_TRACK_OFFSET_TO_HEIGHT, to),
        (ANIMATION_FRAME_GROWTH_TRACK_OFFSET_ELAPSED_MS, elapsed),
    ] {
        wire[off + field..off + field + 8].copy_from_slice(&n.to_le_bytes());
    }
    wire
}

fn legacy(fraction: f64) -> Vec<u8> {
    let mut wire = WIRE
        [..CHROME_HEADER_SIZE + CHROME_SCENE_REVEAL_RECORD_SIZE + ANIMATION_INSTANCE_SIZE + 4]
        .to_vec();
    wire[CHROME_HEADER_OFFSET_FLAGS..CHROME_HEADER_OFFSET_FLAGS + 2].fill(0);
    let row = CHROME_HEADER_SIZE;
    wire[row + CHROME_SCENE_REVEAL_OFFSET_CLIP..row + CHROME_SCENE_REVEAL_OFFSET_CLIP + 4]
        .copy_from_slice(&(fraction as f32).to_le_bytes());
    let quad = row + CHROME_SCENE_REVEAL_RECORD_SIZE + ANIMATION_INSTANCE_OFFSET_PLACEMENT0;
    for i in 0..8 {
        let a = QUAD[[0, 1, 2, 3, 2, 3, 0, 1][i]];
        let n = (a + (QUAD[i] - a) * fraction) as f32;
        wire[quad + i * 4..quad + i * 4 + 4].copy_from_slice(&n.to_le_bytes());
    }
    if fraction == 1. {
        wire[CHROME_HEADER_OFFSET_SCENEREVEALCOUNT..CHROME_HEADER_OFFSET_SCENEREVEALCOUNT + 2]
            .fill(0);
        wire.drain(row..row + CHROME_SCENE_REVEAL_RECORD_SIZE);
    }
    wire
}

fn scene() -> RenderState {
    let (ctx, surface) =
        crate::platform::metal::offscreen_pair(380, 260).expect("real Metal required");
    let mut rs = RenderState::new(
        ctx,
        surface,
        Viewport {
            surface_w: 380.,
            surface_h: 260.,
            ..Default::default()
        },
    );
    rs.set_background(0xffffff, 0xffffff, 1);
    rs.set_fast_mode(false);
    let mut node = super::tests::rect(2, 0, 240., 120., 54., 80., 0x4422ffff);
    node.kind = Kind::Frame;
    rs.pool.upsert(node);
    rs.pool
        .upsert(super::tests::rect(3, 2, 16., 32., 23., 64., 0xffae00af));
    super::super::tiles::reindex_grid(&mut rs);
    rs.register_animation_clip(
        1,
        include_bytes!("../../../../tests/fixtures/animations/fill.bin"),
    )
    .unwrap();
    for _ in 0..8 {
        rs.render(100., &At(0.));
    }
    rs
}

fn frame(rs: &mut RenderState, time: f64) -> Vec<u8> {
    for _ in 0..16 {
        if rs.render(100., &At(time)) == FrameType::Full {
            break;
        }
    }
    rs.sample_pixels(0, 0, 380, 260)
}

#[test]
fn shared_frame_growth_matches_legacy_metal_pixels_across_retarget_camera_and_cancellation() {
    let (mut actual, mut expected) = (scene(), scene());
    let curve = |from: f64, to: f64, t: f64| from + (to - from) * (1. - (1. - t).powi(3));
    actual.set_chrome(WIRE);
    let mut first = None;
    let mut changed = false;
    let check = |actual: &mut RenderState, expected: &mut RenderState, t: f64, f: f64| {
        expected.set_chrome(&legacy(f));
        let a = frame(actual, t);
        let b = frame(expected, t);
        assert!(
            a == b,
            "full RGBA mismatch at {t} ms, fraction {f}: {} unequal bytes",
            a.iter().zip(&b).filter(|(x, y)| x != y).count()
        );
        a
    };
    for t in [100., 116., 140., 175.] {
        let a = check(
            &mut actual,
            &mut expected,
            t,
            curve(25.125, 80.875, (t - 100.) / 300.) / 80.875,
        );
        changed |= first.as_ref().is_some_and(|prev| prev != &a);
        first.get_or_insert(a);
    }
    assert!(changed, "the growth must alter rendered pixels");
    let height = curve(25.125, 80.875, 0.25);
    actual.set_chrome(&track(2, 1, 64., 110., 50.));
    check(&mut actual, &mut expected, 175., height / 110.);
    for rs in [&mut actual, &mut expected] {
        rs.set_viewport(-5.5, -2.25, 1.13, 380., 260., 1.);
    }
    for t in [198., 230., 260.] {
        check(
            &mut actual,
            &mut expected,
            t,
            curve(height, 110., (t - 175.) / 250.) / 110.,
        );
    }
    // Cancellation followed immediately by an unrelated growth did not
    // present the intermediate clear. Its predecessor is explicitly absent.
    actual.set_chrome(&[]);
    actual.set_chrome(&track(3, 0, 91., 126., 25.));
    check(
        &mut actual,
        &mut expected,
        261.,
        curve(91., 126., 25. / 300.) / 126.,
    );
    for t in [325., 450., 535.8, 536., 600.] {
        check(
            &mut actual,
            &mut expected,
            t,
            curve(91., 126., ((t - 236.) / 300.0_f64).min(1.)) / 126.,
        );
    }
    assert!(!actual.needs_animation_frame(600.));
    actual.scene_presentation.resume();
    actual.set_chrome(&legacy(1.));
    assert!(
        !actual.scene_presentation.is_pending(),
        "finished motion cannot re-arm a handoff"
    );
}

#[test]
fn frame_growth_schedules_an_onscreen_instance_of_an_offscreen_master() {
    let mut rs = scene();
    let mut master = super::tests::rect(40, 0, 100_000., 0., 80., 100., 0xffff00ff);
    master.kind = Kind::Frame;
    let mut node = super::tests::rect(2, 40, 1., 1., 54., 80., 0x4422ffff);
    node.kind = Kind::Frame;
    let mut instance = super::tests::rect(41, 0, 100., 20., 80., 100., 0xffffff);
    instance.kind = Kind::Instance;
    instance.instance_variant = Some(40);
    for shape in [master, node, instance] {
        rs.pool.upsert(shape);
    }
    super::super::tiles::reindex_grid(&mut rs);
    let mut only = WIRE.to_vec();
    only.truncate(only.len() - ANIMATION_FRAME_GROWTH_PLACEMENT_SIZE);
    let base = CHROME_HEADER_SIZE + CHROME_SCENE_REVEAL_RECORD_SIZE;
    only.drain(base..base + ANIMATION_INSTANCE_SIZE + 4);
    only[base + ANIMATION_FRAME_GROWTH_HEADER_OFFSET_PLACEMENTS
        ..base + ANIMATION_FRAME_GROWTH_HEADER_OFFSET_PLACEMENTS + 2]
        .fill(0);
    only[CHROME_HEADER_OFFSET_ANIMATIONCOUNT..CHROME_HEADER_OFFSET_ANIMATIONCOUNT + 2].fill(0);
    assert!(rs.set_chrome(&only));
    frame(&mut rs, 200.);
    assert!(rs.needs_animation_frame(200.));
    rs.set_viewport(-50_000., 0., 1., 380., 260., 1.);
    frame(&mut rs, 240.);
    assert!(!rs.needs_animation_frame(240.));
    rs.set_viewport(0., 0., 1., 380., 260., 1.);
    let later = frame(&mut rs, 280.);
    let terminal = frame(&mut rs, 500.);
    assert!(later != terminal, "instance should visibly grow");
    assert!(!rs.needs_animation_frame(500.));
}

#[test]
fn bulk_reuse_of_a_numeric_id_does_not_retarget_another_scenes_height() {
    let mut rs = scene();
    rs.set_chrome(WIRE);
    frame(&mut rs, 100.);
    frame(&mut rs, 230.);
    rs.set_chrome(&[]); // The clear can arrive without an intervening paint.
    let mut bulk = DELTA_MAGIC_BYTES.to_vec();
    bulk.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    bulk.extend_from_slice(&0u32.to_le_bytes());
    bulk.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    assert_eq!(rs.apply_deltas(&bulk), 0);
    assert!(rs.chrome.frame_growth.tracks.is_empty());
    rs.set_chrome(&track(1, 0, 10., 100., 0.));
    frame(&mut rs, 250.);
    let pose = rs.animation_player.growth.reveals(&rs.chrome.scene_reveals);
    assert_eq!(pose[0].clip, 0.1);
}

#[test]
fn nested_frame_growth_matches_independent_legacy_clips_and_opacity() {
    let (mut actual, mut expected) = (scene(), scene());
    for state in [&mut actual, &mut expected] {
        let mut child = super::tests::rect(3, 2, 2., 2., 40., 64., 0xffae00af);
        child.kind = Kind::Frame;
        state.pool.upsert(child);
        super::super::tiles::reindex_grid(state);
    }
    // The child joins 120ms into its own segment and keeps an independent
    // opacity after finishing. The parent starts at the beginning of its clip.
    let mut packet = WIRE.to_vec();
    let track_offset =
        packet.len() - ANIMATION_FRAME_GROWTH_PLACEMENT_SIZE - ANIMATION_FRAME_GROWTH_TRACK_SIZE;
    let mut child = packet[track_offset..track_offset + ANIMATION_FRAME_GROWTH_TRACK_SIZE].to_vec();
    child[ANIMATION_FRAME_GROWTH_TRACK_OFFSET_NODE_ID..][..4].copy_from_slice(&3u32.to_le_bytes());
    child[ANIMATION_FRAME_GROWTH_TRACK_OFFSET_ELAPSED_MS..][..8]
        .copy_from_slice(&120f64.to_le_bytes());
    let header_offset = track_offset - ANIMATION_FRAME_GROWTH_HEADER_SIZE;
    packet[header_offset + ANIMATION_FRAME_GROWTH_HEADER_OFFSET_TRACKS..][..2]
        .copy_from_slice(&2u16.to_le_bytes());
    packet.splice(track_offset..track_offset, child);
    let add_child = |wire: &mut Vec<u8>, clip: f32| {
        let row_count = u16::from_le_bytes(
            wire[CHROME_HEADER_OFFSET_SCENEREVEALCOUNT..][..2]
                .try_into()
                .unwrap(),
        );
        let second = CHROME_HEADER_SIZE + usize::from(row_count) * CHROME_SCENE_REVEAL_RECORD_SIZE;
        wire[CHROME_HEADER_OFFSET_SCENEREVEALCOUNT..][..2]
            .copy_from_slice(&(row_count + 1).to_le_bytes());
        let mut row = [0; CHROME_SCENE_REVEAL_RECORD_SIZE];
        row[CHROME_SCENE_REVEAL_OFFSET_ID..][..4].copy_from_slice(&3u32.to_le_bytes());
        row[CHROME_SCENE_REVEAL_OFFSET_CLIP..][..4].copy_from_slice(&clip.to_le_bytes());
        row[CHROME_SCENE_REVEAL_OFFSET_OPACITY..][..4].copy_from_slice(&0.57f32.to_le_bytes());
        wire.splice(second..second, row);
    };
    add_child(&mut packet, 1.);
    assert!(actual.set_chrome(&packet));
    let fraction = |age: f64| {
        (25.125 + (80.875 - 25.125) * (1. - (1. - (age / 300.).min(1.)).powi(3))) / 80.875
    };
    let mut first = None;
    let mut changed = false;
    for t in [0., 40., 115., 180., 246., 300., 390.] {
        let mut sampled = legacy(fraction(t));
        add_child(&mut sampled, fraction(t + 120.) as f32);
        assert_eq!(
            expected.set_chrome(&sampled),
            t <= 300.,
            "legacy change at {t}ms"
        );
        let pixels = frame(&mut actual, t);
        assert!(
            pixels == frame(&mut expected, t),
            "nested pose differs at {t}ms"
        );
        changed |= first.as_ref().is_some_and(|before| before != &pixels);
        first.get_or_insert(pixels);
    }
    assert!(changed);
    assert!(!actual.needs_animation_frame(390.));
}
