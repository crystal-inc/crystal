use std::collections::{HashMap, HashSet};

use super::relevant_ids_for_tile;
use crate::scene::chrome_state::ChromeSceneReveal;
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};

/// Dependencies of one screen-only presentation. The compositor and the
/// painter must agree on which cached outputs can show the animation.
pub(crate) struct SceneRevealPlan {
    pub(super) nodes: HashMap<u32, ChromeSceneReveal>,
    pub(super) variants: HashSet<u32>,
    pub(super) changed_inputs: HashSet<u32>,
    outputs: HashSet<u32>,
}

impl SceneRevealPlan {
    pub(crate) fn new(pool: &ShapesPool, reveals: &[ChromeSceneReveal]) -> Self {
        let mut nodes = HashMap::with_capacity(reveals.len());
        for reveal in reveals {
            nodes.entry(reveal.id).or_insert_with(|| reveal.clone());
        }
        let variants = pool.revealed_variants(nodes.keys().copied());
        let mut outputs: HashSet<_> = variants
            .iter()
            .flat_map(|&id| pool.instances_of(id))
            .collect();
        // A fade applies after the node's filters, and inside its ancestors'
        // filter inputs. A growing body changes its own input as well.
        let roots = outputs
            .iter()
            .copied()
            .chain(nodes.values().filter_map(|node| {
                if node.clip < 1. {
                    Some(node.id)
                } else {
                    pool.get(node.id).map(|s| s.parent)
                }
            }))
            .filter(|&id| id != ROOT_PARENT)
            .collect();
        let changed_inputs = relevant_ids_for_tile(&roots, pool);
        outputs.extend(nodes.keys().copied());
        outputs.extend(changed_inputs.iter().copied().filter(|&id| {
            pool.get(id).is_some_and(|shape| {
                shape.effects.iter().any(|effect| {
                    effect.visible && crate::render::effects::reads_node_image(effect)
                })
            })
        }));
        Self {
            nodes,
            variants,
            changed_inputs,
            outputs,
        }
    }

    pub(crate) fn affects(&self, visible: impl FnMut(u32) -> bool) -> bool {
        self.outputs.iter().copied().any(visible)
    }
}
