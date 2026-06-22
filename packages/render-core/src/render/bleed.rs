// Margin-bleed scratch surface geometry (stage A1, infra).
//
// Node effects (blur / drop & inner shadow) are about to bake INTO the tile via
// a shared scratch surface instead of a per-element snapshot cache. A blur that
// touches a tile EDGE must sample real neighbor content past that edge — if it
// sampled blank, the blurred fringe would stop dead at the tile boundary and a
// visible seam would appear where two tiles meet. To avoid that, we paint the
// tile PLUS a margin of surrounding content into an oversized scratch surface,
// run the effect filter over the whole thing so the blur reads real pixels on
// every side, then copy back only the central tile-sized region. The margin is
// the "bleed": extra content drawn around the tile purely so edge-touching
// effects sample correctly.
//
// `EFFECT_BLEED_PX` is that per-side margin; `BLEED_SURFACE_PX` is the single
// reused scratch dimension — one tile plus a bleed margin on each of the two
// opposing sides (so `tile + 2 × bleed`).

use crate::tiles::grid::TILE_SIZE;

/// Per-side bleed margin, in device pixels: how far past a tile's edge the
/// scratch surface reaches so an edge-touching blur/shadow samples real
/// neighbor content rather than blank space (no tile-seam fringe).
pub const EFFECT_BLEED_PX: i32 = 128;

/// Edge length of the reused square scratch surface, in device pixels: one tile
/// (`TILE_SIZE`) plus an `EFFECT_BLEED_PX` margin on each of the two opposing
/// sides → 512 + 2 × 128 = 768.
pub const BLEED_SURFACE_PX: i32 = TILE_SIZE as i32 + 2 * EFFECT_BLEED_PX;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bleed_surface_is_tile_plus_two_margins() {
        assert_eq!(EFFECT_BLEED_PX, 128);
        assert_eq!(BLEED_SURFACE_PX, 768); // 512 tile + 2×128 margin
    }
}
