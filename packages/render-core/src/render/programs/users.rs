//! Which nodes use which program: wire id → node ids. A definition can arrive
//! after its usages, or change while they stand, and those nodes must repaint
//! without a bulk delta; this index is how registration finds them.
//!
//! A node uses a program through a fill, through an effect, or, for an
//! instance, through an override record that carries either. The index follows
//! the scene mirror: it is updated for every upserted and removed node of an
//! incremental delta and rebuilt after a bulk.

use std::collections::{HashMap, HashSet};

use crate::scene::paint_data::{Effect, Fill, Paint};
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::ShapesPool;

#[derive(Default)]
pub struct ProgramUsers {
    by_program: HashMap<u32, HashSet<u32>>,
    by_node: HashMap<u32, Vec<u32>>,
    /// Nodes whose OWN effects run a program (not through an override record):
    /// the nodes whose subtree the renderer bakes into a node-local image.
    effect_hosts: HashSet<u32>,
}

/// One use of a program: its wire id and the usage's knobs.
type Usage<'a> = (u32, &'a [f32]);

fn fill_programs(fills: &[Fill]) -> impl Iterator<Item = Usage<'_>> + '_ {
    fills.iter().filter_map(|fill| match &fill.paint {
        Paint::Program { wire_id, knobs } => Some((*wire_id, knobs.as_slice())),
        _ => None,
    })
}

fn effect_programs(effects: &[Effect]) -> impl Iterator<Item = Usage<'_>> + '_ {
    effects
        .iter()
        .filter_map(|effect| effect.program.as_ref().map(|p| (p.wire_id, &p.knobs[..])))
}

/// The programs drawn INTO `shape`'s own effect content: its fills and
/// everything its override records carry (its own effects are its output).
pub fn content_usages(shape: &Shape) -> impl Iterator<Item = Usage<'_>> + '_ {
    let records = shape
        .instance_overrides
        .iter()
        .flat_map(|overrides| &overrides.records);
    fill_programs(&shape.fills)
        .chain(records.flat_map(|r| fill_programs(&r.fills).chain(effect_programs(&r.effects))))
}

/// Every use of a program `shape` paints with.
pub fn usages(shape: &Shape) -> impl Iterator<Item = Usage<'_>> + '_ {
    content_usages(shape).chain(effect_programs(&shape.effects))
}

/// Every program wire id `shape` paints with, deduplicated and sorted.
fn programs_of(shape: &Shape) -> Vec<u32> {
    let mut ids: Vec<u32> = usages(shape).map(|(wire_id, _)| wire_id).collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}

impl ProgramUsers {
    /// Re-read `shape`'s program usages, replacing what was indexed for it.
    pub fn index_node(&mut self, shape: &Shape) {
        self.remove_node(shape.id);
        if effect_programs(&shape.effects).next().is_some() {
            self.effect_hosts.insert(shape.id);
        }
        let programs = programs_of(shape);
        if programs.is_empty() {
            return;
        }
        for &wire_id in &programs {
            self.by_program.entry(wire_id).or_default().insert(shape.id);
        }
        self.by_node.insert(shape.id, programs);
    }

    /// Forget node `id` (removed from the scene). No-op for an unindexed id.
    pub fn remove_node(&mut self, id: u32) {
        self.effect_hosts.remove(&id);
        let Some(programs) = self.by_node.remove(&id) else {
            return;
        };
        for wire_id in programs {
            if let Some(users) = self.by_program.get_mut(&wire_id) {
                users.remove(&id);
                if users.is_empty() {
                    self.by_program.remove(&wire_id);
                }
            }
        }
    }

    /// Index every node of `pool` from scratch (a bulk, or a delta whose apply
    /// failed part-way and so cannot say which nodes it wrote).
    pub fn rebuild(&mut self, pool: &ShapesPool) {
        self.by_program.clear();
        self.by_node.clear();
        self.effect_hosts.clear();
        for id in pool.ids() {
            if let Some(shape) = pool.get(id) {
                self.index_node(shape);
            }
        }
    }

    /// The programs node `id` paints with (sorted; empty when none).
    pub fn programs_of(&self, id: u32) -> &[u32] {
        self.by_node.get(&id).map_or(&[], Vec::as_slice)
    }

    /// Every indexed node with the programs it paints with (sorted), in no
    /// particular order.
    pub fn nodes(&self) -> impl Iterator<Item = (u32, &[u32])> + '_ {
        self.by_node
            .iter()
            .map(|(&id, programs)| (id, programs.as_slice()))
    }

    /// Users of matching definitions, including override-only users. Each
    /// definition is classified once.
    pub fn nodes_using(&self, mut accepts: impl FnMut(u32) -> bool) -> HashSet<u32> {
        self.by_program
            .iter()
            .filter(|(wire, _)| accepts(**wire))
            .flat_map(|(_, users)| users.iter().copied())
            .collect()
    }

    /// Whether node `id`'s own effects run a program.
    pub fn is_effect_host(&self, id: u32) -> bool {
        self.effect_hosts.contains(&id)
    }

    /// Whether any node's own effects run a program.
    pub fn has_effect_hosts(&self) -> bool {
        !self.effect_hosts.is_empty()
    }

    /// Every node whose own effects run a program, in no particular order.
    pub fn effect_hosts(&self) -> &HashSet<u32> {
        &self.effect_hosts
    }

    /// The nodes using program `wire_id`, in ascending id order.
    pub fn users_of(&self, wire_id: u32) -> Vec<u32> {
        let mut users: Vec<u32> = self
            .by_program
            .get(&wire_id)
            .map(|set| set.iter().copied().collect())
            .unwrap_or_default();
        users.sort_unstable();
        users
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{BlendMode, EffectKind, ProgramUse};
    use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides};

    fn program_fill(wire_id: u32) -> Fill {
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: Paint::Program {
                wire_id,
                knobs: vec![],
            },
        }
    }

    fn solid_fill() -> Fill {
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: Paint::Solid { rgba: 0xff0000ff },
        }
    }

    fn program_effect(wire_id: u32) -> Effect {
        Effect {
            kind: EffectKind::Program,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0,
            offset: (0.0, 0.0),
            radius: 0.0,
            spread: 0.0,
            program: Some(ProgramUse {
                wire_id,
                knobs: Box::new([]),
                bleed: 0.0,
            }),
        }
    }

    fn shape(id: u32, fills: Vec<Fill>, effects: Vec<Effect>) -> Shape {
        Shape {
            id,
            fills,
            effects,
            ..Shape::default()
        }
    }

    #[test]
    fn indexes_fills_and_effects() {
        let mut users = ProgramUsers::default();
        users.index_node(&shape(1, vec![program_fill(7), solid_fill()], vec![]));
        users.index_node(&shape(2, vec![], vec![program_effect(7)]));
        users.index_node(&shape(3, vec![solid_fill()], vec![program_effect(9)]));
        assert_eq!(users.users_of(7), vec![1, 2]);
        assert_eq!(users.users_of(9), vec![3]);
        assert!(users.users_of(8).is_empty());
        let mut hosts: Vec<u32> = users.effect_hosts().iter().copied().collect();
        hosts.sort_unstable();
        assert_eq!(hosts, vec![2, 3], "only nodes whose own effects run one");
        users.remove_node(2);
        assert!(!users.is_effect_host(2));
    }

    #[test]
    fn indexes_instance_override_records() {
        let mut users = ProgramUsers::default();
        let instance = Shape {
            id: 4,
            instance_overrides: Some(InstanceOverrides {
                hash: 1,
                records: vec![
                    InstanceNodeOverride {
                        source_id: 10,
                        fills: vec![program_fill(5)],
                        ..InstanceNodeOverride::default()
                    },
                    InstanceNodeOverride {
                        source_id: 11,
                        effects: vec![program_effect(6)],
                        ..InstanceNodeOverride::default()
                    },
                ],
            }),
            ..Shape::default()
        };
        users.index_node(&instance);
        assert_eq!(users.users_of(5), vec![4]);
        assert_eq!(users.users_of(6), vec![4]);
        let mut definitions = Vec::new();
        let live = users.nodes_using(|id| {
            definitions.push(id);
            true
        });
        definitions.sort_unstable();
        assert_eq!(definitions, vec![5, 6]);
        assert_eq!(live, HashSet::from([4]));

        assert!(
            !users.is_effect_host(4),
            "an override record bakes no image of the instance"
        );
    }

    #[test]
    fn a_reindexed_node_drops_programs_it_no_longer_uses() {
        let mut users = ProgramUsers::default();
        users.index_node(&shape(1, vec![program_fill(7)], vec![program_effect(8)]));
        users.index_node(&shape(1, vec![program_fill(9)], vec![]));
        assert!(users.users_of(7).is_empty());
        assert!(users.users_of(8).is_empty());
        assert_eq!(users.users_of(9), vec![1]);
    }

    #[test]
    fn a_removed_node_leaves_the_index() {
        let mut users = ProgramUsers::default();
        users.index_node(&shape(1, vec![program_fill(7)], vec![]));
        users.index_node(&shape(2, vec![program_fill(7)], vec![]));
        users.remove_node(1);
        users.remove_node(99);
        assert_eq!(users.users_of(7), vec![2]);
    }

    #[test]
    fn rebuild_reads_the_whole_pool_and_forgets_the_rest() {
        let mut pool = ShapesPool::new();
        pool.upsert(shape(1, vec![program_fill(7)], vec![]));
        pool.upsert(shape(2, vec![], vec![program_effect(7)]));
        let mut users = ProgramUsers::default();
        users.index_node(&shape(50, vec![program_fill(3)], vec![]));
        users.rebuild(&pool);
        assert_eq!(users.users_of(7), vec![1, 2]);
        assert!(users.users_of(3).is_empty());
    }
}
