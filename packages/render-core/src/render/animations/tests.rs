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
        tints: vec![0xffffffff],
        reduced_motion: false,
        labels: false,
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

fn stroke() -> Primitive {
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
    let mut primitive = stroke();
    primitive.kind = 1;
    primitive.variants = vec![
        ImageVariant {
            density: 1.,
            asset_id: 2,
            width: 64,
            height: 32,
            padding: 2,
            frames: vec![ImageFrame {
                time_ms: 0.,
                rect: [2., 2., 10., 10.],
            }],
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
        p.image_needs(&defs, &viewport(), true),
        HashMap::from([(2, (64, 32))])
    );
    let mut vp = viewport();
    vp.dpr = 1.25;
    assert_eq!(
        p.image_needs(&defs, &vp, true),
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
    assert!(p.image_needs(&defs, &viewport(), true).is_empty());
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
