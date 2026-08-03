use crate::render::effects::painted_outset;
use crate::scene::shape::Kind;
use std::sync::Arc;
use crate::tiles::grid::{Bounds, Tile, bounds_overlap, tile_baked_world_rect};
use super::RenderState;
use super::resources::pinned_fonts::{FontKey, FontRegistration};
use super::tiles::{drop_tile, update_subtree_tiles};

/// The canonical run→font alias. MUST match the TS `fontAlias` in registerFont.ts.
fn font_alias(id: u32, weight: u32, style: u8) -> String {
    let s = if style == 1 { "italic" } else { "normal" };
    format!("{id}-{weight}-{s}")
}


fn invalidate_text_tiles_for_family(state: &mut RenderState, family_alias: &str) {
    // Collect world regions of every text node whose doc references this family.
    let mut regions: Vec<Bounds> = Vec::new();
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
        if !uses {
            continue;
        }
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
        update_subtree_tiles(state, id); // dirty the grid tiles so they re-schedule
    }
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
    /// re-bakes with the real font (see `invalidate_text_tiles_for_family`).
    pub fn register_font(&mut self, id: u32, bytes: &[u8], weight: u32, style: u8, flags: u8) {
        let alias = font_alias(id, weight, style);
        let registration = Arc::new(FontRegistration::new(
            FontKey::new(id, weight, style),
            bytes.to_vec(),
            flags,
        ));
        let registered = self.fonts.register(registration);
        if registered {
            invalidate_text_tiles_for_family(self, &alias);
            // AN IN-FLIGHT EXPORT IS CANCELLED BY A NEW FACE. The export lays its
            // text out in budgeted batches spread over several frames, all shaping
            // against THIS store — so a face registered mid-job would leave batch 1
            // shaped with the fallback and batch 40 with the real font, in one
            // image. The web host registers fonts as they load, so this is a live
            // race, not a theoretical one. Gated on `registered` for the same
            // reason the tile invalidation above is: nothing changed otherwise.
            self.pending_export = None;
        }
    }

}
