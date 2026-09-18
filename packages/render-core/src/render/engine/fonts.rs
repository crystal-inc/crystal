use super::delta::{stale_variants, invalidate_variants_and_repaint_instances};
use super::resources::pinned_fonts::{FontKey, FontRegistration};
use super::tiles::{drop_tile, update_subtree_tiles};
use super::RenderState;
use crate::render::effects::painted_outset;
use crate::scene::shape::Kind;
use crate::tiles::grid::{bounds_overlap, tile_baked_world_rect, Bounds, Tile};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// The canonical run→font alias. MUST match the TS `fontAlias` in registerFont.ts.
fn font_alias(id: u32, weight: u32, style: u8) -> String {
    let s = if style == 1 { "italic" } else { "normal" };
    format!("{id}-{weight}-{s}")
}

fn evict_text_layouts_for_nodes<T, U, K>(
    text_layout: &mut HashMap<u32, T>,
    override_layout: &mut HashMap<(u32, K), U>,
    affected: &HashSet<u32>,
) {
    text_layout.retain(|id, _| !affected.contains(id));
    override_layout.retain(|(id, _), _| !affected.contains(id));
}

fn invalidate_text_rendering(state: &mut RenderState, family_alias: &str, global_chain: bool) {
    // Collect world regions of every text node whose doc references this family.
    let mut regions: Vec<Bounds> = Vec::new();
    let mut affected: HashSet<u32> = HashSet::new();
    let ids: Vec<u32> = state.pool.ids().collect();
    for id in ids {
        let Some(shape) = state.pool.get(id) else {
            continue;
        };
        if !matches!(shape.kind, Kind::Text) {
            continue;
        }
        let uses = shape
            .text
            .as_ref()
            .map(|t| t.uses_family(family_alias))
            .unwrap_or(false);
        if !global_chain && !uses {
            continue;
        }
        affected.insert(id);
        let reach = state.pool.get(id).map(painted_outset).unwrap_or(0.0);
        if let Some(aabb) = state.pool.world_aabb(id, &state.modifiers) {
            let aabb = aabb.outset(reach);
            regions.push(Bounds {
                x: aabb.x,
                y: aabb.y,
                w: aabb.w,
                h: aabb.h,
            });
        }
    }

    // A cached SkParagraph owns the fallback typeface it shaped with. Dropping only
    // the tile texture would re-bake that same stale paragraph forever, so both base
    // and instance-override layouts must be rebuilt after the real face arrives.
    evict_text_layouts_for_nodes(
        &mut state.text_layout,
        &mut state.text_override_layout,
        &affected,
    );
    for &id in &affected {
        state.retained_text_layout.take(id);
        update_subtree_tiles(state, id);
    }
    // A temporary detach can leave an outer snapshot cached until the next
    // render. Follow retained roots too, without evicting structural facts.
    let applied = crate::scene::apply_delta_v2::AppliedDelta {
        upserted: affected.iter().copied().collect(),
        ..Default::default()
    };
    let dirty_variants = stale_variants(state, &applied);
    invalidate_variants_and_repaint_instances(state, dirty_variants);

    if regions.is_empty() {
        return;
    }
    // Drop every cached tile texture (any baked factor) overlapping a region,
    // so stale fallback-glyph pixels are gone (not just LRU-aged).
    let stale: Vec<Tile> = state
        .bake_factors
        .iter()
        .filter(|(&tile, &bf)| {
            let tile_world = tile_baked_world_rect(tile, bf);
            regions.iter().any(|r| bounds_overlap(&tile_world, r))
        })
        .map(|(&tile, _)| tile)
        .collect();
    for tile in stale {
        drop_tile(state, tile);
    }
}

impl RenderState {
    /// Register a font's TTF bytes under an interned `id`, aliased by
    /// `{id}-{weight}-{style}` so a run's `font_id` resolves to exactly this face.
    /// `style`: 0 = normal, 1 = italic. `flags` bit 0 = fallback, bit 1 = emoji.
    ///
    /// TRAP #1: a render that landed before this call baked fallback
    /// glyphs into the tile cache. After registering, every tile of every text node
    /// using this family is dirtied + its stale texture dropped, so the next frame
    /// re-bakes with the real font (see `invalidate_text_rendering`).
    pub fn register_font(
        &mut self,
        family_id: u32,
        face_id: u32,
        bytes: &[u8],
        weight: u32,
        style: u8,
        flags: u8,
    ) {
        let family_alias = font_alias(family_id, weight, style);
        let registration = Arc::new(FontRegistration::new(
            FontKey::for_face(family_id, face_id, weight, style),
            bytes.to_vec(),
            flags,
        ));
        // Fallback and emoji aliases are appended to EVERY run's family chain.
        // Replacing an existing global face also affects every paragraph, even
        // when this registration does not repeat its original flags.
        let global_chain = flags & 0b11 != 0
            || self
                .fonts
                .fallback_chain()
                .iter()
                .any(|alias| alias == registration.alias())
            || self.fonts.emoji_alias() == Some(registration.alias());
        let registered = self.fonts.register(registration);
        if registered {
            // Effective text can own normalized font/style inputs absent from the
            // base node. Font registration invalidates that cache explicitly;
            // unrelated scene edits no longer serve as an implicit eviction.
            self.text_override_layout.clear();
            invalidate_text_rendering(self, &family_alias, global_chain);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::evict_text_layouts_for_nodes;
    use std::collections::{HashMap, HashSet};

    #[test]
    fn late_font_registration_evicts_base_and_override_layouts_for_affected_nodes() {
        let mut base = HashMap::from([(1, "affected"), (2, "unrelated")]);
        let mut overrides = HashMap::from([
            ((1, 10), "affected-a"),
            ((1, 11), "affected-b"),
            ((2, 20), "unrelated"),
        ]);

        evict_text_layouts_for_nodes(&mut base, &mut overrides, &HashSet::from([1]));

        assert_eq!(base, HashMap::from([(2, "unrelated")]));
        assert_eq!(overrides, HashMap::from([((2, 20), "unrelated")]));
    }
}
