use super::player::{AnimationInstance, AnimationPlayer, Placement};
use super::*;
use std::collections::HashMap;
fn instance(id: u32, elapsed: f64) -> AnimationInstance {
    AnimationInstance {
        id,
        generation: 1,
        clip_id: 1,
        elapsed_ms: elapsed,
        placement: Placement::World([0., 0., 10., 0., 10., 10., 0., 10.]),
        placement_transition: None,
        tint_fade: None,
        tints: vec![0xffffffff],
        reduced_motion: false,
        labels: false,
        follow_node: None,
    }
}
fn clips(looping: bool) -> HashMap<u32, AnimationClip> {
    HashMap::from([(
        1,
        AnimationClip {
            duration_ms: 100.,
            intro_duration_ms: if looping { 20. } else { 0. },
            looping,
            screen_space: false,
            bounds: [0., 0., 10., 10.],
            clip: None,
            primitives: vec![],
            reduced_primitives: vec![],
        },
    )])
}
#[test]
fn relative_elapsed_anchors_once_and_generation_restarts() {
    let mut p = AnimationPlayer::default();
    p.replace(&[instance(1, 30.)], 1000.);
    assert_eq!(p.elapsed(1, 1010.), Some(40.));
    p.replace(&[instance(1, 900.)], 1020.);
    assert_eq!(p.elapsed(1, 1030.), Some(60.));
    let mut next = instance(1, 5.);
    next.generation = 2;
    p.replace(&[next], 1040.);
    assert_eq!(p.elapsed(1, 1050.), Some(15.));
}
#[test]
fn independent_instances_loop_after_intro_and_finite_fill() {
    let mut p = AnimationPlayer::default();
    p.replace(&[instance(1, 110.), instance(2, 5.)], 400.);
    assert_eq!(p.phase(1, &clips(true)[&1], 420.), Some(30.));
    assert_eq!(p.phase(2, &clips(true)[&1], 420.), Some(25.));
    assert_eq!(p.phase(1, &clips(false)[&1], 800.), Some(100.));
    p.replace(&[], 800.);
    assert_eq!(p.elapsed(1, 900.), None);
    assert!(!p.needs_frame(900.));
}

fn static_stroke() -> Primitive {
    Primitive {
        kind: 2,
        tint_slot: 0,
        bounds: [0., 0., 10., 10.],
        samples: vec![Sample {
            time_ms: 0.,
            transform: [1., 0., 0., 1., 0., 0.],
            opacity: 1.,
        }]
        .into(),
        variants: vec![],
        points: vec![[0., 0.], [10., 0.], [10., 10.], [0., 10.]],
        closed: true,
        width_css_px: 1.,
        radius: 0.,
    }
}
fn stroke() -> Primitive {
    let mut p = static_stroke();
    p.samples = [0.25, 1.]
        .into_iter()
        .enumerate()
        .map(|(i, opacity)| Sample {
            time_ms: i as f32 * 100.,
            transform: [1., 0., 0., 1., 0., 0.],
            opacity,
        })
        .collect::<Vec<_>>()
        .into();
    p
}

#[test]
fn opacity_only_clip_checks_one_geometry_when_offscreen() {
    let mut p = stroke();
    let transform = p.samples.frames[0].transform;
    p.samples = (0..264)
        .map(|i| Sample {
            time_ms: i as f32,
            transform,
            opacity: i as f32 / 263.,
        })
        .collect::<Vec<_>>()
        .into();
    let mut checks = 0;
    assert!(!p.samples.any_visible_pose(|_| {
        checks += 1;
        false
    }));
    assert_eq!(checks, 1);
}

#[test]
fn visibility_keeps_moving_poses_and_ignores_fully_transparent_tracks() {
    let frame = |x, opacity| Sample {
        time_ms: x,
        transform: [1., 0., 0., 1., x, 0.],
        opacity,
    };
    let moving = SampleTrack::from(vec![frame(0., 0.), frame(1., 0.5), frame(2., 1.)]);
    assert!(!moving.any_visible_pose(|m| m[4] == 0.));
    assert!(moving.any_visible_pose(|m| m[4] == 2.));
    let hidden = SampleTrack::from(vec![frame(0., 0.), frame(1., 0.)]);
    assert!(!hidden.any_visible_pose(|_| panic!("invisible track reached the geometry test")));
}

fn viewport() -> crate::render::Viewport {
    crate::render::Viewport {
        surface_w: 100.,
        surface_h: 100.,
        ..Default::default()
    }
}
#[test]
fn visible_finite_terminal_frame_reduced_motion_and_cancel_sleep() {
    use crate::render::images::EmptyImageProvider;
    let mut defs = clips(false);
    defs.get_mut(&1).unwrap().primitives.push(stroke());
    let mut p = AnimationPlayer::default();
    p.replace(&[instance(1, 0.)], 500.);
    let mut surface = skia_safe::surfaces::raster_n32_premul((100, 100)).unwrap();
    p.paint(
        surface.canvas(),
        &viewport(),
        &EmptyImageProvider,
        &defs,
        500.,
        true,
    );
    assert!(p.needs_frame(800.)); // terminal pose still must paint
    p.paint(
        surface.canvas(),
        &viewport(),
        &EmptyImageProvider,
        &defs,
        800.,
        true,
    );
    assert!(!p.needs_frame(800.));
    let mut i = instance(1, 0.);
    i.reduced_motion = true;
    i.generation = 2;
    p.replace(&[i], 900.);
    p.paint(
        surface.canvas(),
        &viewport(),
        &EmptyImageProvider,
        &defs,
        900.,
        true,
    );
    assert!(!p.needs_frame(900.));
    p.replace(&[], 1000.);
    assert!(!p.needs_frame(1000.));
}
#[test]
fn invisible_giant_outline_sleeps_but_camera_reentry_catches_up() {
    use crate::render::images::EmptyImageProvider;
    let mut defs = clips(true);
    defs.get_mut(&1).unwrap().primitives.push(stroke());
    let mut i = instance(1, 0.);
    i.placement = Placement::World([-100., -100., 200., -100., 200., 200., -100., 200.]);
    let mut p = AnimationPlayer::default();
    p.replace(&[i.clone()], 0.);
    let mut surface = skia_safe::surfaces::raster_n32_premul((100, 100)).unwrap();
    p.paint(
        surface.canvas(),
        &viewport(),
        &EmptyImageProvider,
        &defs,
        0.,
        true,
    );
    assert!(!p.needs_frame(100.));
    let mut vp = viewport();
    vp.tx = 110.;
    p.paint(
        surface.canvas(),
        &vp,
        &EmptyImageProvider,
        &defs,
        250.,
        true,
    );
    assert!(p.needs_frame(250.));
    assert_eq!(p.phase(1, &defs[&1], 250.), Some(50.));
    i.labels = true;
    p.replace(&[i], 260.);
    p.paint(
        surface.canvas(),
        &vp,
        &EmptyImageProvider,
        &defs,
        260.,
        false,
    );
    assert!(!p.needs_frame(260.));
}
#[test]
fn rotated_enclosing_outline_sleeps_and_camera_reentry_preserves_phase() {
    use crate::render::images::EmptyImageProvider;
    let mut defs = clips(true);
    defs.get_mut(&1).unwrap().primitives.push(stroke());
    let mut i = instance(1, 0.);
    i.placement = Placement::World([-150., 50., 50., -150., 250., 50., 50., 250.]);
    let mut player = AnimationPlayer::default();
    player.replace(&[i], 0.);
    let mut surface = skia_safe::surfaces::raster_n32_premul((100, 100)).unwrap();
    player.paint(
        surface.canvas(),
        &viewport(),
        &EmptyImageProvider,
        &defs,
        0.,
        true,
    );
    assert!(!player.needs_frame(100.));
    let mut camera = viewport();
    camera.tx = 150.;
    player.paint(
        surface.canvas(),
        &camera,
        &EmptyImageProvider,
        &defs,
        250.,
        true,
    );
    assert!(player.needs_frame(250.));
    assert_eq!(player.phase(1, &defs[&1], 250.), Some(50.));
}

#[test]
fn stroke_outside_effective_local_clip_does_not_request_frames() {
    use crate::render::images::EmptyImageProvider;
    let mut defs = clips(true);
    let clip = defs.get_mut(&1).unwrap();
    let mut line = stroke();
    line.points = vec![[0., 0.], [10., 10.]];
    line.closed = false;
    clip.primitives.push(line);
    clip.clip = Some([0., 8., 2., 2.]);
    let mut i = instance(1, 0.);
    i.placement = Placement::World([0., 0., 100., 0., 100., 100., 0., 100.]);
    let mut player = AnimationPlayer::default();
    player.replace(&[i], 0.);
    let mut surface = skia_safe::surfaces::raster_n32_premul((100, 100)).unwrap();
    player.paint(
        surface.canvas(),
        &viewport(),
        &EmptyImageProvider,
        &defs,
        0.,
        true,
    );
    assert!(!player.needs_frame(100.));
    defs.get_mut(&1).unwrap().clip = None;
    player.paint(
        surface.canvas(),
        &viewport(),
        &EmptyImageProvider,
        &defs,
        250.,
        true,
    );
    assert!(player.needs_frame(250.));
    assert_eq!(player.phase(1, &defs[&1], 250.), Some(50.));
}

struct Images(Option<skia_safe::Image>);
impl crate::render::images::ImageProvider for Images {
    fn image(&self, id: u32) -> Option<(&skia_safe::Image, bool, (u32, u32))> {
        if id != 2 {
            return None;
        }
        self.0
            .as_ref()
            .map(|i| (i, false, (i.width() as u32, i.height() as u32)))
    }
}
#[test]
fn late_image_keeps_elapsed_and_selected_atlas_uses_full_extent() {
    let mut primitive = static_stroke();
    primitive.kind = 1;
    primitive.variants = vec![
        ImageVariant {
            density: 1.,
            asset_id: 2,
            width: 64,
            height: 32,
            padding: 2,
            frames: vec![
                ImageFrame {
                    time_ms: 0.,
                    rect: [2., 2., 10., 10.],
                },
                ImageFrame {
                    time_ms: 50.,
                    rect: [16., 2., 10., 10.],
                },
            ],
        },
        ImageVariant {
            density: 2.,
            asset_id: 3,
            width: 128,
            height: 64,
            padding: 2,
            frames: vec![ImageFrame {
                time_ms: 0.,
                rect: [2., 2., 20., 20.],
            }],
        },
    ];
    let mut defs = clips(true);
    defs.get_mut(&1).unwrap().primitives.push(primitive);
    let mut p = AnimationPlayer::default();
    p.replace(&[instance(1, 15.)], 1000.);
    let mut surface = skia_safe::surfaces::raster_n32_premul((100, 100)).unwrap();
    p.paint(
        surface.canvas(),
        &viewport(),
        &Images(None),
        &defs,
        1000.,
        true,
    );
    assert!(!p.needs_frame(1000.));
    assert_eq!(
        p.image_needs(&defs, &viewport(), true, 0.),
        HashMap::from([(2, (64, 32))])
    );
    let mut vp = viewport();
    vp.dpr = 1.25;
    assert_eq!(
        p.image_needs(&defs, &vp, true, 0.),
        HashMap::from([(3, (128, 64))])
    );
    let mut image = skia_safe::surfaces::raster_n32_premul((64, 32)).unwrap();
    image.canvas().clear(skia_safe::Color::WHITE);
    p.paint(
        surface.canvas(),
        &viewport(),
        &Images(Some(image.image_snapshot())),
        &defs,
        1100.,
        true,
    );
    assert!(p.needs_frame(1100.));
    assert_eq!(p.phase(1, &defs[&1], 1100.), Some(115.));
    // An offscreen local clip suppresses both admission and autonomous demand.
    defs.get_mut(&1).unwrap().clip = Some([200., 200., 10., 10.]);
    assert!(p.image_needs(&defs, &viewport(), true, 0.).is_empty());
    p.paint(
        surface.canvas(),
        &viewport(),
        &Images(Some(image.image_snapshot())),
        &defs,
        1200.,
        true,
    );
    assert!(!p.needs_frame(1200.));
}

#[test]
fn edit_outlines_have_no_native_time_driven_pixels() {
    use crate::render::images::EmptyImageProvider;
    let mut defs = clips(false);
    let clip = defs.get_mut(&1).unwrap();
    clip.duration_ms = 2200.;
    clip.primitives.push(static_stroke());
    let mut player = AnimationPlayer::default();
    let mut instances: Vec<_> = (0..20)
        .map(|i| {
            let mut item = instance(i + 1, 0.);
            let x = 2. + (i % 5) as f32 * 19.;
            let y = 2. + (i / 5) as f32 * 24.;
            item.placement = Placement::World([x, y, x + 10., y, x + 10., y + 10., x, y + 10.]);
            item
        })
        .collect();
    player.replace(&instances, 0.);
    let mut surface = skia_safe::surfaces::raster_n32_premul((100, 100)).unwrap();
    let mut previous = None;
    let mut redundant = 0;
    for frame in 0..132 {
        let now = frame as f64 * 1000. / 60.;
        surface.canvas().clear(skia_safe::Color::TRANSPARENT);
        player.paint(
            surface.canvas(),
            &viewport(),
            &EmptyImageProvider,
            &defs,
            now,
            true,
        );
        let pixels = surface.peek_pixels().unwrap().bytes().unwrap().to_vec();
        assert!(pixels.iter().any(|&x| x != 0));
        if let Some(before) = &previous {
            assert_eq!(&pixels, before);
        }
        previous = Some(pixels);
        redundant += usize::from(player.needs_frame(now));
    }
    // A host-authored tint update still paints the new visible pose.
    instances[0].tints[0] = 0xff0000ff;
    player.replace(&instances, 2200.);
    surface.canvas().clear(skia_safe::Color::TRANSPARENT);
    player.paint(
        surface.canvas(),
        &viewport(),
        &EmptyImageProvider,
        &defs,
        2200.,
        true,
    );
    assert_ne!(
        surface.peek_pixels().unwrap().bytes().unwrap(),
        previous.unwrap()
    );
    assert_eq!(
        redundant, 0,
        "static outlines continued scheduling identical presentations"
    );
}

fn quad_at(x: f32) -> [f32; 8] {
    [x, 3., x + 10., 3., x + 10., 13., x, 13.]
}

fn painted_bytes(
    player: &mut AnimationPlayer,
    defs: &HashMap<u32, AnimationClip>,
    time: f64,
) -> Vec<u8> {
    let mut s = skia_safe::surfaces::raster_n32_premul((100, 100)).unwrap();
    s.canvas().clear(skia_safe::Color::TRANSPARENT);
    player.paint(
        s.canvas(),
        &viewport(),
        &crate::render::images::EmptyImageProvider,
        defs,
        time,
        true,
    );
    s.peek_pixels().unwrap().bytes().unwrap().to_vec()
}

#[test]
fn world_motion_and_tint_fade_match_host_sampled_pixels_at_every_millisecond() {
    use super::transition::{FadeCurve, TintFade, WorldPlacementTransition};
    let mut defs = clips(false);
    defs.get_mut(&1).unwrap().primitives.push(static_stroke());
    let mut animated = instance(1, 50.);
    animated.placement = Placement::World(quad_at(70.));
    animated.placement_transition = Some(WorldPlacementTransition {
        start_ms: 50.,
        duration_ms: 150.,
        from: quad_at(0.),
    });
    animated.tint_fade = Some(TintFade {
        start_ms: 50.,
        duration_ms: 150.,
        opacity: 1.,
        curve: FadeCurve::Linear,
    });
    let mut sampled = animated.clone();
    sampled.placement_transition = None;
    sampled.tint_fade = None;
    let mut native = AnimationPlayer::default();
    let mut reference = AnimationPlayer::default();
    native.replace(&[animated], 1000.);
    for t in 0..=151 {
        let u = (f64::from(t) / 150.).min(1.);
        let eased = 1. - (1. - u).powi(3);
        let from = quad_at(0.);
        let to = quad_at(70.);
        sampled.placement = Placement::World(std::array::from_fn(|i| {
            (f64::from(from[i]) + (f64::from(to[i]) - f64::from(from[i])) * eased) as f32
        }));
        let alpha = (255. * ((150. - f64::from(t)) / 150.).max(0.)).round() as u32;
        sampled.tints[0] = 0xffffff00 | alpha;
        let now = 1000. + f64::from(t);
        reference.replace(std::slice::from_ref(&sampled), now);
        assert_eq!(
            painted_bytes(&mut native, &defs, now),
            painted_bytes(&mut reference, &defs, now),
            "time {t}"
        );
    }
    assert!(!native.needs_frame(2000.));
}

#[test]
fn a_transition_crossing_the_view_enters_and_exits_but_a_remote_track_sleeps() {
    use super::transition::WorldPlacementTransition;
    let mut defs = clips(false);
    defs.get_mut(&1).unwrap().primitives.push(static_stroke());
    let mut i = instance(1, 0.);
    i.placement = Placement::World(quad_at(160.));
    i.placement_transition = Some(WorldPlacementTransition {
        start_ms: 0.,
        duration_ms: 100.,
        from: quad_at(-30.),
    });
    let mut player = AnimationPlayer::default();
    player.replace(std::slice::from_ref(&i), 0.);
    assert!(painted_bytes(&mut player, &defs, 0.)
        .iter()
        .all(|&v| v == 0));
    assert!(player.needs_frame(0.));
    assert!(painted_bytes(&mut player, &defs, 15.)
        .iter()
        .any(|&v| v != 0));
    assert!(painted_bytes(&mut player, &defs, 150.)
        .iter()
        .all(|&v| v == 0));
    assert!(!player.needs_frame(150.));
    i.placement_transition.as_mut().unwrap().from = quad_at(200.);
    i.generation += 1;
    player.replace(&[i], 200.);
    painted_bytes(&mut player, &defs, 200.);
    assert!(!player.needs_frame(200.));
}

#[test]
fn retarget_uses_the_existing_generation_clock_and_a_late_wake_paints_the_endpoint() {
    use super::transition::{FadeCurve, TintFade, WorldPlacementTransition};
    let mut defs = clips(false);
    defs.get_mut(&1).unwrap().primitives.push(static_stroke());
    let mut i = instance(1, 0.);
    i.placement = Placement::World(quad_at(70.));
    i.placement_transition = Some(WorldPlacementTransition {
        start_ms: 0.,
        duration_ms: 60.,
        from: quad_at(0.),
    });
    let mut player = AnimationPlayer::default();
    player.replace(std::slice::from_ref(&i), 100.);
    painted_bytes(&mut player, &defs, 100.);
    let prior = painted_bytes(&mut player, &defs, 130.);
    let Placement::World(sample) = *i
        .placement_transition
        .as_ref()
        .unwrap()
        .sample(&i.placement, 30.)
    else {
        unreachable!()
    };
    i.placement = Placement::World(quad_at(11.));
    i.placement_transition = Some(WorldPlacementTransition {
        start_ms: 30.,
        duration_ms: 60.,
        from: sample,
    });
    i.elapsed_ms = 30.;
    player.replace(std::slice::from_ref(&i), 130.);
    assert_eq!(painted_bytes(&mut player, &defs, 130.), prior);
    assert_eq!(player.elapsed(1, 130.), Some(30.));
    assert!(player.needs_frame(500.));
    let terminal = painted_bytes(&mut player, &defs, 500.);
    assert!(!player.needs_frame(500.));
    let mut direct = AnimationPlayer::default();
    i.placement_transition = None;
    direct.replace(std::slice::from_ref(&i), 500.);
    assert_eq!(terminal, painted_bytes(&mut direct, &defs, 500.));

    i.tint_fade = Some(TintFade {
        start_ms: 450.,
        duration_ms: 100.,
        opacity: 1.,
        curve: FadeCurve::CubicOut,
    });
    i.elapsed_ms = 400.;
    player.replace(std::slice::from_ref(&i), 500.);
    assert_eq!(painted_bytes(&mut player, &defs, 500.), terminal);
    assert!(player.needs_frame(500.));
    assert_eq!(i.sampled_tint(0, 500.) as u8, 32);
    assert!(painted_bytes(&mut player, &defs, 700.)
        .iter()
        .all(|&v| v == 0));
    assert!(!player.needs_frame(700.));
}

#[test]
fn an_enclosing_diamond_moving_outside_the_view_does_not_request_frames() {
    use super::transition::WorldPlacementTransition;
    let mut defs = clips(false);
    defs.get_mut(&1).unwrap().primitives.push(static_stroke());
    let from = [50., -250., 350., 50., 50., 350., -250., 50.];
    let to = std::array::from_fn(|i| from[i] + if i % 2 == 0 { 1. } else { 0. });
    let mut i = instance(1, 0.);
    i.placement = Placement::World(to);
    i.placement_transition = Some(WorldPlacementTransition {
        start_ms: 0.,
        duration_ms: 600.,
        from,
    });
    let mut player = AnimationPlayer::default();
    player.replace(&[i], 0.);
    assert!(painted_bytes(&mut player, &defs, 0.)
        .iter()
        .all(|&v| v == 0));
    assert!(!player.needs_frame(0.));
}

#[test]
fn delayed_clip_and_later_retarget_keep_visible_continuity_and_independent_clocks() {
    use super::transition::{FadeCurve, TintFade, WorldPlacementTransition};
    let mut defs = clips(false);
    defs.get_mut(&1).unwrap().primitives.push(static_stroke());
    let mut player = AnimationPlayer::default();
    let mut item = instance(1, 0.);
    item.placement = Placement::World(quad_at(80.));
    item.placement_transition = Some(WorldPlacementTransition {
        from: quad_at(0.),
        start_ms: 0.,
        duration_ms: 600.,
    });
    // The initial clip arrives 100 ms later than its sender's epoch.
    player.replace(std::slice::from_ref(&item), 100.);
    let outgoing = painted_bytes(&mut player, &defs, 300.);

    // At receipt the sender is 100 ms into a new 600 ms segment. Its
    // authored departure pose is ahead of the visible native outline.
    item.elapsed_ms = 400.;
    item.placement = Placement::World(quad_at(10.));
    item.placement_transition = Some(WorldPlacementTransition {
        from: quad_at(70.),
        start_ms: 300.,
        duration_ms: 600.,
    });
    player.replace(std::slice::from_ref(&item), 300.);
    assert_eq!(painted_bytes(&mut player, &defs, 300.), outgoing);
    assert_eq!(player.elapsed(1, 300.), Some(200.));
    let intermediate = painted_bytes(&mut player, &defs, 350.);
    assert_ne!(intermediate, outgoing, "retarget must advance immediately");

    // Five hundred milliseconds of authored motion remained when the new
    // segment arrived. Its deadline survives the asymmetric delivery.
    assert!(matches!(
        player.instances[0].sampled_placement(799.),
        std::borrow::Cow::Owned(_)
    ));
    assert!(matches!(
        player.instances[0].sampled_placement(800.),
        std::borrow::Cow::Borrowed(Placement::World(q)) if *q == quad_at(10.)
    ));

    // Adding a fade and repeating the placement definition cannot reset its
    // clock. A subsequent geometry retarget cannot change the running fade.
    item.elapsed_ms = 500.; // unchanged placement must keep its accepted anchor
    item.tint_fade = Some(TintFade {
        start_ms: 500.,
        duration_ms: 150.,
        opacity: 1.,
        curve: FadeCurve::Linear,
    });
    player.replace(std::slice::from_ref(&item), 350.);
    assert_eq!(painted_bytes(&mut player, &defs, 350.), intermediate);
    item.elapsed_ms = 750.; // delivered with different latency; same fade
    item.placement_transition = None;
    player.replace(std::slice::from_ref(&item), 425.);
    let mut reference = AnimationPlayer::default();
    let mut expected = item.clone();
    expected.tint_fade = None;
    expected.tints[0] = 0xffffff80;
    reference.replace(&[expected], 425.);
    assert_eq!(
        painted_bytes(&mut player, &defs, 425.),
        painted_bytes(&mut reference, &defs, 425.)
    );
    assert!(painted_bytes(&mut player, &defs, 501.)
        .iter()
        .all(|&v| v == 0));
    assert!(!player.needs_frame(501.));

    // A new player has no prior native pose; catch up from the authored
    // segment on late binding instead of replaying the beginning.
    item.elapsed_ms = 600.;
    item.tint_fade = None;
    item.placement_transition = Some(WorldPlacementTransition {
        from: quad_at(0.),
        start_ms: 300.,
        duration_ms: 600.,
    });
    let mut rebound = AnimationPlayer::default();
    rebound.replace(std::slice::from_ref(&item), 1000.);
    let mut explicit = item.clone();
    explicit.placement_transition = None;
    explicit.placement = Placement::World(quad_at(8.75));
    reference.replace(&[explicit], 1000.);
    assert_eq!(
        painted_bytes(&mut rebound, &defs, 1000.),
        painted_bytes(&mut reference, &defs, 1000.)
    );
}

#[test]
fn moved_overlay_uses_the_available_atlas_and_its_own_frame_rect() {
    use crate::render::overlay::{Overlay, OverlayImages, PlayingAnimations};
    use crate::render::{BackgroundPattern, BackgroundState, Viewport};
    use skia_safe::{surfaces, Color, Paint, Rect};
    use std::sync::Arc;

    let variant = |asset_id: u32, x| ImageVariant {
        density: asset_id as f32,
        asset_id,
        width: 32,
        height: 16,
        padding: 0,
        frames: vec![ImageFrame {
            time_ms: 0.,
            rect: [x, 0., 16., 16.],
        }],
    };
    let mut defs = clips(false);
    let clip = defs.get_mut(&1).unwrap();
    clip.primitives.push(Primitive {
        kind: 1,
        variants: vec![variant(1, 0.), variant(2, 16.)],
        ..static_stroke()
    });
    let mut player = AnimationPlayer::default();
    player.replace(&[instance(1, 0.)], 0.);
    let fonts = crate::text::fonts::FontStore::new();
    for (from, to, id, x) in [(1., 1.25, 1, 0.), (1.25, 1., 2, 16.)] {
        let mut atlas = surfaces::raster_n32_premul((32, 16)).unwrap();
        atlas
            .canvas()
            .draw_rect(Rect::from_xywh(x, 0., 16., 16.), &Paint::default());
        let overlay = Overlay {
            viewport: Viewport {
                scale: from,
                ..viewport()
            },
            background: BackgroundState {
                bg_color: 0,
                dot_color: 0,
                pattern: BackgroundPattern::Plain,
            },
            chrome: Default::default(),
            animations: Some(Arc::new(PlayingAnimations {
                player: player.clone(),
                clips: Arc::new(defs.clone()),
                images: OverlayImages(HashMap::from([(id, atlas.image_snapshot())])),
                now_ms: 0.,
            })),
            show_labels: true,
            budget: crate::budget::VramBudget::desktop(),
        };
        let draw = |overlay: &Overlay, scale| {
            let mut out = surfaces::raster_n32_premul((100, 100)).unwrap();
            overlay.paint(
                out.canvas(),
                &Viewport {
                    scale,
                    ..viewport()
                },
                &fonts,
                |_, _| {},
            );
            out.peek_pixels().unwrap().get_color((5, 5))
        };
        assert_eq!(draw(&overlay, from), Color::WHITE);
        assert_eq!(draw(&overlay, to), Color::WHITE, "{from} to {to}");
        let mut exact = overlay;
        exact.viewport.scale = to;
        assert_eq!(draw(&exact, to), Color::TRANSPARENT);
    }
}
