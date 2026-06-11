// Tile grid: bidirectional tile↔shape mapping + invalidation. The core of the
// renderer-v2 perf hypothesis — a changed shape only invalidates the tiles it
// overlaps, never the whole screen. Pure spatial logic; no GPU, no Skia.
//
// Model: Penpot `render-wasm/src/tiles.rs` (`TileHashMap`).

pub mod grid;
pub mod pending;
pub mod pool;

pub use grid::{Bounds, Tile, TileGrid, TileRange, TILE_SIZE};
pub use pending::{spiral_from, PendingTiles, TilePriority, TileSpiral};
pub use pool::{TexturePool, TILE_BYTES, TILE_POOL_BYTES};
