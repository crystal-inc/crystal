//! Source dependencies stay fixed across camera and pointer updates. Their
//! visible occurrences and repaint decisions are resolved afresh each frame.
use std::collections::HashSet;
use std::rc::Rc;

use super::RenderState;
use crate::render::programs::users::usages;
use crate::scene::shapes_pool::ShapeSource;

#[derive(Clone, Copy)]
pub(super) enum ProgramInput {
    Clock,
    Pointer,
}

#[derive(Default)]
pub(super) struct LiveDrawers {
    pub ids: HashSet<u32>,
    pub roots: HashSet<u32>,
    pub content: HashSet<u32>,
}

#[derive(Default)]
pub(super) struct LiveDrawerPlans {
    revision: Option<(u64, u64)>,
    clock: Option<Rc<LiveDrawers>>,
    pointer: Option<Rc<LiveDrawers>>,
}

pub(super) fn live_drawers(state: &mut RenderState, source: ProgramInput) -> Rc<LiveDrawers> {
    let revision = (
        state.pool.scene_revision(),
        state.programs.definition_revision(),
    );
    let plans = &mut state.live_drawer_plans;
    if plans.revision != Some(revision) {
        *plans = LiveDrawerPlans {
            revision: Some(revision),
            ..Default::default()
        };
    }
    let cached = match source {
        ProgramInput::Clock => &plans.clock,
        ProgramInput::Pointer => &plans.pointer,
    };
    if let Some(plan) = cached {
        return plan.clone();
    }
    let programs = &state.programs;
    let is_live = |wire: u32, knobs: &[f32]| match source {
        ProgramInput::Clock => programs.animates_with(wire, knobs),
        ProgramInput::Pointer => programs.reads_pointer(wire),
    };
    let mut users = state.program_users.nodes_using(|wire| match source {
        ProgramInput::Clock => programs.animates(wire),
        ProgramInput::Pointer => programs.reads_pointer(wire),
    });
    // A usage can hold its program still: a speed of zero.
    users.retain(|&id| {
        state
            .pool
            .get(id)
            .is_some_and(|shape| usages(shape).any(|(wire, knobs)| is_live(wire, knobs)))
    });
    // A program effect samples its whole subtree, so a live program anywhere
    // under it changes the effect's entire output: the effect's node is live
    // too; its bake is redone this frame and all of its tiles repaint.
    // A host's CONTENT is live only when a live program is drawn inside it: a
    // descendant, the host's own fills, or an override record. A host live
    // through its own effect alone re-runs that effect over its cached content
    // (its tiles still repaint below) and is not baked again.
    let mut live_hosts = HashSet::new();
    for &user in &users {
        for host in super::program_effects::effect_hosts_at_or_above(state, user) {
            if host != user
                || super::program_effects::content_draws_live_program(state, host, is_live)
            {
                live_hosts.insert(host);
            }
        }
    }
    users.extend(live_hosts.iter().copied());
    let roots = crate::scene::shapes_pool::dependent_variant_roots(
        &state.pool,
        users.iter().copied(),
        std::iter::empty(),
        |_| false,
    );
    let mut drawers = users;
    for &root in &roots {
        drawers.extend(state.pool.instances_of(root));
    }
    let plan = Rc::new(LiveDrawers {
        ids: drawers,
        roots,
        content: live_hosts,
    });
    match source {
        ProgramInput::Clock => state.live_drawer_plans.clock = Some(plan.clone()),
        ProgramInput::Pointer => state.live_drawer_plans.pointer = Some(plan.clone()),
    }
    plan
}
