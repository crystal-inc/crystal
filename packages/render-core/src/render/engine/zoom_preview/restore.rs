use super::super::{tile_space::visible_interest_rects, tiles::drop_tile, RenderState};
use super::{same_scene, transient_pixels};

/// Return original full-quality surfaces to the scheduler before it decides
/// which cells to paint. A preview is otherwise only evidence of coverage.
/// Leave all dirty work intact, including a gesture's final quality pass.
pub(in crate::render::engine) fn restore(state: &mut RenderState) {
    if state.zoom_preview.tiles.is_empty() || !same_scene(state) || transient_pixels(state) {
        return;
    }
    let view = state.bake_viewport();
    let factor = view.factor();
    let (_, interest) = visible_interest_rects(&view);
    for i in (0..state.zoom_preview.tiles.len()).rev() {
        let entry = &state.zoom_preview.tiles[i];
        let Some(bake) = &entry.exact else { continue };
        let tile = entry.tile;
        if entry.factor != factor
            || bake.dpr != view.dpr
            || bake.lod != state.lod_flags.tile_content()
            || !interest.contains(tile)
            || state.bake_factors.get(&tile) == Some(&factor)
        {
            continue;
        }

        // Moving a surface returns one slot to the live pool. Transparent
        // coverage costs no bytes, but needs a spare map slot. Never evict
        // a live cell to perform an optional restore.
        let occupied = state.textures.len() - usize::from(state.textures.contains(tile));
        if occupied >= state.textures.capacity() + usize::from(entry.surface.is_some()) {
            continue;
        }
        let version = bake.content_version;
        let entry = state.zoom_preview.tiles.remove(i);
        drop_tile(state, tile);
        if let Some(surface) = entry.surface {
            state.sync_tile_pool_target();
            state.textures.insert_directly(tile, surface);
        } else {
            state.textures.mark_transparent(tile);
        }
        state.bake_factors.insert(tile, factor);
        state.tile_content_versions.insert(tile, version);
    }
}
