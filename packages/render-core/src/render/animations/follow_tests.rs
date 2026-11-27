use super::follow::node_box;
use super::player::{AnimationInstance, AnimationPlayer, Placement};
use super::transition::WorldPlacementTransition;
use crate::scene::modifiers::Modifiers;
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};
use proptest::prelude::*;

const PARENT: u32 = 1;
const NODE: u32 = 2;

fn shape(id: u32, parent: u32, [x, y, w, h]: [f32; 4], rotation: f32) -> Shape {
    Shape {
        id,
        parent,
        x,
        y,
        w,
        h,
        rotation,
        ..Shape::default()
    }
}

/// A rotated parent frame holding the followed node.
fn pool() -> ShapesPool {
    let mut pool = ShapesPool::new();
    pool.upsert(shape(PARENT, ROOT_PARENT, [100., 50., 400., 300.], 20.));
    pool.upsert(shape(NODE, PARENT, [30., 40., 120., 80.], -10.));
    pool
}

/// The node's box corners in the world (tl, tr, br, bl), as the tiles place it.
fn corners(pool: &ShapesPool, modifiers: &Modifiers, id: u32) -> [f32; 8] {
    let shape = pool.get(id).unwrap();
    let local = modifiers.effective_local(shape);
    let world = pool
        .parent_world_affine(id, modifiers)
        .unwrap()
        .concat(&crate::scene::shapes_pool::local_affine(&local));
    let pts = [(0., 0.), (local.w, 0.), (local.w, local.h), (0., local.h)];
    let mut quad = [0.; 8];
    for (i, (x, y)) in pts.into_iter().enumerate() {
        let (wx, wy) = world.map_point(x, y);
        quad[i * 2] = wx;
        quad[i * 2 + 1] = wy;
    }
    quad
}

fn instance(quad: [f32; 8], follow_node: Option<u32>) -> AnimationInstance {
    AnimationInstance {
        id: 7,
        generation: 1,
        clip_id: 1,
        elapsed_ms: 0.,
        placement: Placement::World(quad),
        placement_transition: None,
        tint_fade: None,
        tints: vec![],
        reduced_motion: false,
        labels: false,
        follow_node,
    }
}

fn drawn(player: &AnimationPlayer, now: f64) -> [f32; 8] {
    match player.instances[0]
        .placed(&player.growth, now)
        .0
        .into_owned()
    {
        Placement::World(q) => q,
        other => panic!("expected a world placement, got {other:?}"),
    }
}

fn assert_close(actual: [f32; 8], expected: [f32; 8], tolerance: f32) {
    for (a, e) in actual.iter().zip(expected) {
        assert!((a - e).abs() <= tolerance, "{actual:?} != {expected:?}");
    }
}

/// Accept the committed box as the placement, then preview with `modifiers`.
fn follow_with(pool: &ShapesPool, modifiers: &Modifiers) -> [f32; 8] {
    let committed = corners(pool, &Modifiers::new(), NODE);
    let mut player = AnimationPlayer::default();
    player.replace(&[instance(committed, Some(NODE))], 0.);
    player.sync_follow(pool, &Modifiers::new());
    player.sync_follow(pool, modifiers);
    drawn(&player, 0.)
}

#[test]
fn without_modifiers_the_placement_is_drawn_exactly_as_sent() {
    let pool = pool();
    let quad = [1.5, 2., 9., 2., 9., 7., 1.5, 7.];
    let mut player = AnimationPlayer::default();
    player.replace(&[instance(quad, Some(NODE))], 0.);
    player.sync_follow(&pool, &Modifiers::new());
    assert!(player.instances[0].follow_delta.is_none());
    assert_eq!(drawn(&player, 0.), quad);
}

#[test]
fn a_dragged_node_carries_its_animation() {
    let pool = pool();
    let mut modifiers = Modifiers::new();
    modifiers.set_modifier(NODE, 35., -12.);
    assert_close(
        follow_with(&pool, &modifiers),
        corners(&pool, &modifiers, NODE),
        1e-3,
    );
}

#[test]
fn a_dragged_ancestor_carries_its_childs_animation() {
    let pool = pool();
    let mut modifiers = Modifiers::new();
    modifiers.set_modifier(PARENT, -80., 44.);
    let followed = follow_with(&pool, &modifiers);
    assert_close(followed, corners(&pool, &modifiers, NODE), 1e-3);
    assert!((followed[0] - corners(&pool, &Modifiers::new(), NODE)[0] + 80.).abs() < 1e-3);
}

#[test]
fn a_translation_group_moves_every_members_subtree() {
    let pool = pool();
    let mut modifiers = Modifiers::new();
    modifiers.set_translation_group(&[PARENT], 10., 10.);
    modifiers.update_translation_group(-250., 61.5);
    assert_close(
        follow_with(&pool, &modifiers),
        corners(&pool, &modifiers, NODE),
        1e-3,
    );
}

#[test]
fn a_resized_rotated_node_stretches_its_animation_onto_the_live_box() {
    let pool = pool();
    let mut modifiers = Modifiers::new();
    modifiers.set_box(NODE, 12., 70., 260., 33., 47., 15., true);
    assert_close(
        follow_with(&pool, &modifiers),
        corners(&pool, &modifiers, NODE),
        1e-2,
    );
}

#[test]
fn a_resized_ancestor_moves_but_does_not_stretch_a_child() {
    let pool = pool();
    let mut modifiers = Modifiers::new();
    modifiers.set_box(PARENT, 0., 0., 900., 20., 90., 0., false);
    assert_close(
        follow_with(&pool, &modifiers),
        corners(&pool, &modifiers, NODE),
        1e-2,
    );
}

#[test]
fn a_box_of_zero_height_follows_without_collapsing() {
    let mut pool = ShapesPool::new();
    pool.upsert(shape(NODE, ROOT_PARENT, [0., 0., 100., 0.], 0.));
    let mut modifiers = Modifiers::new();
    modifiers.set_box(NODE, 50., 20., 200., 0., 0., 0., false);
    let committed = [-4., -4., 104., -4., 104., 4., -4., 4.];
    let mut player = AnimationPlayer::default();
    player.replace(&[instance(committed, Some(NODE))], 0.);
    player.sync_follow(&pool, &modifiers);
    // x scales 2× about the line's start and moves by 50; y only translates.
    assert_close(
        drawn(&player, 0.),
        [42., 16., 258., 16., 258., 24., 42., 24.],
        1e-3,
    );
}

#[test]
fn a_committed_move_is_followed_until_a_new_placement_is_measured() {
    let mut pool = pool();
    let old = corners(&pool, &Modifiers::new(), NODE);
    let mut player = AnimationPlayer::default();
    player.replace(&[instance(old, Some(NODE))], 0.);
    player.sync_follow(&pool, &Modifiers::new());
    // The drop commits before the sender re-measures: no frame at the old box.
    pool.upsert(shape(NODE, PARENT, [200., -15., 120., 80.], -10.));
    let new = corners(&pool, &Modifiers::new(), NODE);
    player.sync_follow(&pool, &Modifiers::new());
    assert_close(drawn(&player, 0.), new, 1e-3);
    player.replace(&[instance(new, Some(NODE))], 1.);
    player.sync_follow(&pool, &Modifiers::new());
    assert!(player.instances[0].follow_delta.is_none());
    assert_eq!(drawn(&player, 1.), new);
}

#[test]
fn an_unfollowed_or_screen_placement_ignores_the_node() {
    let pool = pool();
    let mut modifiers = Modifiers::new();
    modifiers.set_modifier(NODE, 35., -12.);
    let quad = corners(&pool, &Modifiers::new(), NODE);
    let mut player = AnimationPlayer::default();
    player.replace(&[instance(quad, None)], 0.);
    player.sync_follow(&pool, &modifiers);
    assert_eq!(drawn(&player, 0.), quad);
    let screen = Placement::Screen {
        anchor: [1., 2.],
        offset: [3., 4.],
        size: [5., 6.],
        rotation: 0.,
    };
    assert_eq!(
        super::follow::followed(
            Some([1., 0., 0., 1., 9., 9.]),
            std::borrow::Cow::Borrowed(&screen)
        )
        .into_owned(),
        screen
    );
}

#[test]
fn a_missing_node_is_measured_once_it_arrives() {
    let mut pool = ShapesPool::new();
    let quad = [0., 0., 120., 0., 120., 80., 0., 80.];
    let mut player = AnimationPlayer::default();
    player.replace(&[instance(quad, Some(NODE))], 0.);
    player.sync_follow(&pool, &Modifiers::new());
    assert_eq!(drawn(&player, 0.), quad);
    pool.upsert(shape(NODE, ROOT_PARENT, [0., 0., 120., 80.], 0.));
    let mut modifiers = Modifiers::new();
    modifiers.set_modifier(NODE, 5., 6.);
    player.sync_follow(&pool, &modifiers);
    assert_close(drawn(&player, 0.), corners(&pool, &modifiers, NODE), 1e-4);
}

#[test]
fn a_placement_transition_is_sampled_in_committed_space_then_followed() {
    let pool = pool();
    let to = corners(&pool, &Modifiers::new(), NODE);
    let from = to.map(|v| v - 40.);
    let mut moving = instance(to, Some(NODE));
    moving.placement_transition = Some(WorldPlacementTransition {
        start_ms: 0.,
        duration_ms: 100.,
        from,
    });
    let mut modifiers = Modifiers::new();
    modifiers.set_modifier(PARENT, 17., 0.);
    let mut player = AnimationPlayer::default();
    player.replace(&[moving], 0.);
    player.sync_follow(&pool, &modifiers);
    let (placed, transitioning) = player.instances[0].placed(&player.growth, 50.);
    assert!(transitioning);
    let Placement::World(mid) = placed.into_owned() else {
        unreachable!()
    };
    // Halfway in time, eased: 1 - 0.5³ of the way, then shifted 17 by the drag.
    let eased = 1. - 0.5f32.powi(3);
    let expected: [f32; 8] = std::array::from_fn(|i| {
        from[i] + (to[i] - from[i]) * eased + if i % 2 == 0 { 17. } else { 0. }
    });
    assert_close(mid, expected, 1e-3);
    let Placement::World(end) = player.instances[0].target().into_owned() else {
        unreachable!()
    };
    assert_close(end, corners(&pool, &modifiers, NODE), 1e-3);
    // The follow itself never keeps the loop awake.
    assert!(!player.instances[0].placed(&player.growth, 100.).1);
}

#[test]
fn node_box_is_absent_for_unknown_nodes() {
    assert!(node_box(&ShapesPool::new(), &Modifiers::new(), NODE).is_none());
}

proptest! {
    #[test]
    fn a_followed_committed_box_is_the_live_box(
        parent in (-500f32..500., -500f32..500., 1f32..800., 1f32..800., -180f32..180.),
        child in (-300f32..300., -300f32..300., 1f32..400., 1f32..400., -180f32..180.),
        drag in prop::option::of((-400f32..400., -400f32..400.)),
        group in prop::option::of((-400f32..400., -400f32..400.)),
        resize in prop::option::of((-300f32..300., -300f32..300., 1f32..600., 1f32..600., -180f32..180., -60f32..60., any::<bool>())),
        parent_resize in prop::option::of((-300f32..300., -300f32..300., 1f32..600., 1f32..600., -180f32..180.)),
    ) {
        let mut pool = ShapesPool::new();
        pool.upsert(shape(PARENT, ROOT_PARENT, [parent.0, parent.1, parent.2, parent.3], parent.4));
        pool.upsert(shape(NODE, PARENT, [child.0, child.1, child.2, child.3], child.4));
        let mut modifiers = Modifiers::new();
        if let Some((x, y, w, h, r)) = parent_resize {
            modifiers.set_box(PARENT, x, y, w, h, r, 0., false);
        }
        if let Some((x, y, w, h, r, skew, flip)) = resize {
            modifiers.set_box(NODE, x, y, w, h, r, skew, flip);
        }
        if let Some((tx, ty)) = group {
            modifiers.set_translation_group(&[PARENT], tx, ty);
        }
        if let Some((tx, ty)) = drag {
            modifiers.set_modifier(NODE, tx, ty);
        }
        let followed = follow_with(&pool, &modifiers);
        let live = corners(&pool, &modifiers, NODE);
        let scale = live.iter().chain(&followed).fold(1f32, |m, v| m.max(v.abs()));
        assert_close(followed, live, scale * 2e-4);
    }
}

fn reshaping(to: [f32; 8], from: [f32; 8], start_ms: f64) -> AnimationInstance {
    let mut next = instance(to, Some(NODE));
    next.elapsed_ms = start_ms;
    next.placement_transition = Some(WorldPlacementTransition {
        start_ms,
        duration_ms: 320.,
        from,
    });
    next
}

#[test]
fn a_drop_the_sender_eases_to_departs_from_where_the_drag_left_it() {
    let mut pool = pool();
    let old = corners(&pool, &Modifiers::new(), NODE);
    let mut player = AnimationPlayer::default();
    player.replace(&[instance(old, Some(NODE))], 0.);
    player.sync_follow(&pool, &Modifiers::new());
    let mut modifiers = Modifiers::new();
    modifiers.set_modifier(NODE, 90., 0.);
    player.sync_follow(&pool, &modifiers);
    let dragged = drawn(&player, 10.);
    // The drop commits, the modifiers clean, and the sender re-measures with
    // its usual ease from the box it last measured.
    pool.upsert(shape(NODE, PARENT, [120., 40., 120., 80.], -10.));
    let new = corners(&pool, &Modifiers::new(), NODE);
    assert_close(dragged, new, 1e-3);
    player.sync_follow(&pool, &Modifiers::new());
    player.replace(&[reshaping(new, old, 20.)], 20.);
    player.sync_follow(&pool, &Modifiers::new());
    for now in [20., 100., 400.] {
        assert_close(drawn(&player, now), new, 1e-3);
    }
}

#[test]
fn a_reshape_nobody_previewed_still_eases_from_the_old_box() {
    let mut pool = pool();
    let old = corners(&pool, &Modifiers::new(), NODE);
    let mut player = AnimationPlayer::default();
    player.replace(&[instance(old, Some(NODE))], 0.);
    player.sync_follow(&pool, &Modifiers::new());
    pool.upsert(shape(NODE, PARENT, [30., 40., 400., 300.], -10.));
    let new = corners(&pool, &Modifiers::new(), NODE);
    // The delta and the re-measured quad arrive in the same frame.
    player.replace(&[reshaping(new, old, 20.)], 20.);
    player.sync_follow(&pool, &Modifiers::new());
    assert_close(drawn(&player, 20.), old, 1e-3);
    assert_close(drawn(&player, 400.), new, 1e-3);
}

#[test]
fn a_reshape_during_a_drag_eases_under_the_drag() {
    let mut pool = pool();
    let old = corners(&pool, &Modifiers::new(), NODE);
    let mut modifiers = Modifiers::new();
    modifiers.set_modifier(PARENT, 25., -40.);
    let mut player = AnimationPlayer::default();
    player.replace(&[instance(old, Some(NODE))], 0.);
    player.sync_follow(&pool, &modifiers);
    let before = drawn(&player, 10.);
    pool.upsert(shape(NODE, PARENT, [30., 40., 400., 300.], -10.));
    let new = corners(&pool, &Modifiers::new(), NODE);
    player.replace(&[reshaping(new, old, 20.)], 20.);
    player.sync_follow(&pool, &modifiers);
    assert_close(drawn(&player, 20.), before, 1e-3);
    assert_close(drawn(&player, 400.), corners(&pool, &modifiers, NODE), 1e-3);
}
