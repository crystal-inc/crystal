// Tile painting: rasterize one 512² tile's worth of the scene into a Skia
// canvas. This is the testable core of D.5 — given a `ShapesPool`, the tile
// grid, and the viewport, it paints the solid rect/frame fills that fall in a
// tile, in the correct world transform, with frame clipping.
//
// COORDINATE MODEL (load-bearing — matches `tiles/grid.rs`, NOT generic Skia):
//   A shape's tile assignment is `floor(world × scale × dpr / TILE_SIZE)` with
//   NO viewport pan (pan-invariance by construction — see grid.rs). Painting a
//   tile therefore maps WORLD content into the tile's own DEVICE cell:
//
//     device = world × scale × dpr           (the "factor" below)
//     tile cell origin = (col, row) × TILE_SIZE   (device space)
//
//   So a tile canvas is set up as:
//     translate(-col·TILE_SIZE, -row·TILE_SIZE) ∘ scale(factor)
//   and shapes are then drawn at their raw world (x, y, w, h). PAN is NOT
//   applied here — it only shifts WHERE a finished tile is blitted on screen
//   (the compose step in `wasm_api`), never a shape's position within a tile.
//   This keeps a cached tile texture valid across pans (Chrome-cc model).
//
// TRANSFORM (engine parity, matrix §1):
//   pivot = shape center (x + w/2, y + h/2); rotation is in DEGREES and is
//   additive through the hierarchy (ancestor rotations sum), but child OFFSETS
//   are NOT rotated by the parent (a pre-existing engine model). v1 paints each
//   shape at its world (x, y, w, h) and rotates around its OWN center by the
//   accumulated world rotation. Scale through ancestors is fixed at 1.
//
// DRAW ORDER:
//   Shapes are drawn PARENTS-BEFORE-CHILDREN via a roots→children DFS over the
//   pool, restricted to shapes whose device AABB intersects the tile. A frame
//   with `clip_content` pushes a clip (rect or rrect) that bounds the painting
//   of its subtree; the clip is popped when the DFS leaves the frame. This is
//   the simplest correct ordering: a child whose parent lives in another tile
//   still inherits the parent's clip because we walk the whole relevant subtree
//   per tile, gated by AABB intersection for the actual draw.
//
// V1 SCOPE: solid fills only (rect + frame), per-corner radius (rrect), frame
// clipping, node opacity. No gradients / strokes / effects / text.

use skia_safe::{Canvas, Color, Paint, RRect, Rect, Vector};

use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};
use crate::tiles::grid::{Tile, TileGrid, TILE_SIZE};

/// Viewport state the paint + compose steps read. Pan (`tx`, `ty`) is in WORLD
/// units; `scale` is the zoom factor; `dpr` the device-pixel ratio; `surface_w`
/// / `surface_h` the backing surface size in device pixels.
///
/// NOTE: `paint_tile` uses ONLY `scale` + `dpr` (the device factor) — pan is
/// deliberately absent from the per-tile transform so a cached tile stays valid
/// across pans. Pan is consumed by the compose/blit step in `wasm_api`.
#[derive(Clone, Copy, Debug)]
pub struct Viewport {
    /// Pan translation in WORLD units (applied at compose/blit time, not here).
    pub tx: f32,
    /// Pan translation in WORLD units.
    pub ty: f32,
    /// Zoom factor (world → screen scale before dpr).
    pub scale: f32,
    /// Device-pixel ratio.
    pub dpr: f32,
    /// Backing surface width in device pixels.
    pub surface_w: f32,
    /// Backing surface height in device pixels.
    pub surface_h: f32,
}

impl Viewport {
    /// The world→device scale factor (`scale × dpr`). Both the tile grid and the
    /// per-tile paint transform use this; pan is separate.
    pub fn factor(&self) -> f32 {
        self.scale * self.dpr
    }
}

impl Default for Viewport {
    fn default() -> Self {
        Self {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 0.0,
            surface_h: 0.0,
        }
    }
}

/// Unpack a `0xRRGGBBAA` fill (the TS packer's order — R in the high byte; the
/// alpha byte already carries the fill's own opacity) into a Skia `Color`.
/// Node-level opacity is applied SEPARATELY by the caller (`draw_shape`).
fn unpack_fill(fill_rgba: u32) -> Color {
    let r = ((fill_rgba >> 24) & 0xff) as u8;
    let g = ((fill_rgba >> 16) & 0xff) as u8;
    let b = ((fill_rgba >> 8) & 0xff) as u8;
    let a = (fill_rgba & 0xff) as u8;
    Color::from_argb(a, r, g, b)
}

/// A shape's world-space AABB as a Skia `Rect` (no transform applied). Used both
/// for the tile-intersection test and as the draw geometry.
fn world_rect(s: &Shape) -> Rect {
    Rect::from_xywh(s.x, s.y, s.w, s.h)
}

/// The tile (device) cell `tile` covers, in WORLD coordinates, given the device
/// factor. Used to AABB-cull shapes against the tile being painted.
fn tile_world_rect(tile: Tile, factor: f32) -> Rect {
    let (col, row) = tile;
    let inv = 1.0 / factor;
    let x0 = (col as f32 * TILE_SIZE) * inv;
    let y0 = (row as f32 * TILE_SIZE) * inv;
    let x1 = ((col + 1) as f32 * TILE_SIZE) * inv;
    let y1 = ((row + 1) as f32 * TILE_SIZE) * inv;
    Rect::new(x0, y0, x1, y1)
}

/// Build the per-corner `RRect` for a shape (corner order `[tl, tr, br, bl]`,
/// matching the engine). Returns `None` when all radii are ~0 (draw a plain
/// rect instead).
fn shape_rrect(s: &Shape) -> Option<RRect> {
    let [tl, tr, br, bl] = s.corner_radius;
    if tl <= 0.0 && tr <= 0.0 && br <= 0.0 && bl <= 0.0 {
        return None;
    }
    // Skia radii order is [top-left, top-right, bottom-right, bottom-left] as
    // (x, y) vectors — same corner order as the engine's tuple.
    let radii = [
        Vector::new(tl, tl),
        Vector::new(tr, tr),
        Vector::new(br, br),
        Vector::new(bl, bl),
    ];
    Some(RRect::new_rect_radii(world_rect(s), &radii))
}

/// Draw one shape's solid fill into `canvas` (already in world space via the
/// tile transform). `world_opacity` is the accumulated node opacity (this
/// shape's opacity × ancestors'); it multiplies the fill alpha.
fn draw_shape_fill(canvas: &Canvas, s: &Shape, world_opacity: f32) {
    let mut color = unpack_fill(s.fill_rgba);
    // Apply node-level opacity on top of the fill's own (already-packed) alpha.
    let a = (color.a() as f32 * world_opacity).round().clamp(0.0, 255.0) as u8;
    color = color.with_a(a);

    // Fully transparent → nothing to paint.
    if color.a() == 0 {
        return;
    }

    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_color(color);

    if let Some(rrect) = shape_rrect(s) {
        canvas.draw_rrect(rrect, &paint);
    } else {
        canvas.draw_rect(world_rect(s), &paint);
    }
}

/// Recursively paint a shape and its subtree into the tile canvas.
///
/// * `world_rotation` — accumulated ancestor rotation in degrees (additive).
/// * `world_opacity` — accumulated ancestor opacity (multiplicative).
/// * `tile_world` — the tile's world-space cell, for AABB culling.
///
/// A frame with `clip_content` saves the canvas, pushes its (r)rect clip, paints
/// its children, then restores — so the clip applies to the subtree only.
fn paint_subtree(
    canvas: &Canvas,
    pool: &ShapesPool,
    id: u32,
    world_rotation: f32,
    world_opacity: f32,
    tile_world: &Rect,
) {
    let Some(s) = pool.get(id) else {
        return;
    };

    // Skip invisible subtrees entirely (children inherit invisibility).
    if !s.visible {
        return;
    }

    let next_rotation = world_rotation + s.rotation;
    let next_opacity = world_opacity * s.opacity;

    // Rotation around the shape's own center (engine pivot). v1: a non-zero
    // accumulated rotation rotates this shape and its subtree around THIS
    // shape's center. Child offsets are NOT rotated by ancestors (engine model),
    // so we rotate per-shape rather than carrying a rotated coordinate frame.
    let rotates = next_rotation.abs() > f32::EPSILON;
    let cx = s.x + s.w * 0.5;
    let cy = s.y + s.h * 0.5;

    // Whether THIS node draws (AABB intersects the tile). A frame still recurses
    // even if its own body misses the tile — a child may land inside it.
    let aabb = world_rect(s);
    let intersects = aabb.intersects(*tile_world) || rotates;

    let saved = if rotates {
        let n = canvas.save();
        canvas.rotate(next_rotation, Some(skia_safe::Point::new(cx, cy)));
        Some(n)
    } else {
        None
    };

    if intersects {
        draw_shape_fill(canvas, s, next_opacity);
    }

    // Frame clip: push the shape's geometry as a clip for its children.
    let clip_pushed = if matches!(s.kind, Kind::Frame) && s.clip_content {
        let n = canvas.save();
        if let Some(rrect) = shape_rrect(s) {
            canvas.clip_rrect(rrect, None, Some(true));
        } else {
            canvas.clip_rect(world_rect(s), None, Some(true));
        }
        Some(n)
    } else {
        None
    };

    for &child in pool.children_of(id) {
        paint_subtree(
            canvas,
            pool,
            child,
            next_rotation,
            next_opacity,
            tile_world,
        );
    }

    if clip_pushed.is_some() {
        canvas.restore();
    }
    if saved.is_some() {
        canvas.restore();
    }
}

/// Paint one tile of the scene into `canvas`.
///
/// Clears the tile to transparent, sets up the world→tile-device transform
/// (`translate(-tile_origin) ∘ scale(scale·dpr)`, NO pan), then walks the pool
/// roots→children DFS painting solid fills, gated by AABB intersection with the
/// tile and honoring frame `clip_content`.
///
/// `grid` is accepted for parity with the consumer API (the caller picks tiles
/// off the grid's dirty/cached sets); the per-tile AABB culling here is derived
/// from the viewport factor directly, so the result is identical whether or not
/// the grid's `ids_in(tile)` is consulted. Walking the full subtree (not just
/// `ids_in`) is what makes cross-tile parent clips correct.
pub fn paint_tile(
    canvas: &Canvas,
    tile: Tile,
    pool: &ShapesPool,
    grid: &TileGrid,
    viewport: &Viewport,
) {
    let _ = grid; // see doc comment — culling is factor-derived, grid is the caller's tile source.

    let factor = viewport.factor();
    let (col, row) = tile;

    // A fresh tile cell starts fully transparent so the compose blit composites
    // it over whatever is already on screen.
    canvas.clear(Color::TRANSPARENT);

    canvas.save();
    // Map world → this tile's device cell. (No pan — see module note.)
    canvas.translate((-(col as f32) * TILE_SIZE, -(row as f32) * TILE_SIZE));
    canvas.scale((factor, factor));

    let tile_world = tile_world_rect(tile, factor);

    for &root in pool.children_of(ROOT_PARENT) {
        paint_subtree(canvas, pool, root, 0.0, 1.0, &tile_world);
    }

    canvas.restore();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shape::{Kind, Shape};
    use crate::testing::assert_image_close;
    use crate::tiles::grid::{world_to_tiles, Bounds, TileGrid};
    use skia_safe::{surfaces, EncodedImageFormat};
    use std::path::PathBuf;

    fn rect(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32, fill: u32) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Rect,
            x,
            y,
            w,
            h,
            rotation: 0.0,
            opacity: 1.0,
            visible: true,
            clip_content: false,
            fill_rgba: fill,
            corner_radius: [0.0; 4],
        }
    }

    fn frame(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32, fill: u32) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Frame,
            x,
            y,
            w,
            h,
            rotation: 0.0,
            opacity: 1.0,
            visible: true,
            clip_content: false,
            fill_rgba: fill,
            corner_radius: [0.0; 4],
        }
    }

    fn golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("tile_paint.png")
    }

    /// Build a small scene: a clipping frame with a colored body + 2 child rects
    /// (one of which has a per-corner radius), plus a free-standing rounded rect.
    /// All within tile (0,0) at scale 1, dpr 1. Deterministic → a stable golden.
    fn build_scene() -> (ShapesPool, TileGrid, Viewport) {
        let mut pool = ShapesPool::new();
        let mut grid = TileGrid::new();
        let vp = Viewport {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
        };

        // Clipping frame (light gray body) at (40,40) 200×200.
        let mut f = frame(1, 0, 40.0, 40.0, 200.0, 200.0, 0xE8E8E8FF);
        f.clip_content = true;
        pool.upsert(f);

        // Child rect (solid blue) partly outside the frame — clip trims it.
        pool.upsert(rect(2, 1, 120.0, 120.0, 200.0, 60.0, 0x0D99FFFF));

        // Child rect (solid green) fully inside the frame, rounded corners.
        let mut g = rect(3, 1, 60.0, 60.0, 80.0, 80.0, 0x33CC66FF);
        g.corner_radius = [20.0, 0.0, 20.0, 0.0];
        pool.upsert(g);

        // Free-standing rounded red rect, half-opacity (node opacity 0.5).
        let mut r = rect(4, 0, 300.0, 300.0, 150.0, 120.0, 0xFF3344FF);
        r.corner_radius = [30.0; 4];
        r.opacity = 0.5;
        pool.upsert(r);

        // Register every shape's tiles (the caller's normal flow).
        for id in [1u32, 2, 3, 4] {
            let s = pool.get(id).unwrap();
            let range = world_to_tiles(
                &Bounds {
                    x: s.x,
                    y: s.y,
                    w: s.w,
                    h: s.h,
                },
                vp.scale,
                vp.dpr,
            );
            grid.insert(id, range);
        }

        (pool, grid, vp)
    }

    fn render_to_png() -> Vec<u8> {
        let (pool, grid, vp) = build_scene();
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
        // `paint_tile` clears the tile to transparent itself; the golden is the
        // tile's own (transparent-background) raster — exactly what the compose
        // step blits over the screen.
        paint_tile(surface.canvas(), (0, 0), &pool, &grid, &vp);

        let image = surface.image_snapshot();
        let data = image
            .encode(None, EncodedImageFormat::PNG, None)
            .expect("png");
        data.as_bytes().to_vec()
    }

    #[test]
    fn paint_tile_matches_golden() {
        let png = render_to_png();
        let path = golden_path();
        let update = std::env::var("UPDATE_GOLDEN").is_ok();
        if update || !path.exists() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("paint_tile_matches_golden: wrote baseline to {}", path.display());
            return;
        }
        let expected = std::fs::read(&path).expect("read golden");
        // Raster (no GPU) → near-exact; allow a tiny AA tolerance.
        assert_image_close(&png, &expected, 2, 0.01);
    }

    #[test]
    fn unpack_fill_decodes_rrggbbaa() {
        // 0xFF0000FF → opaque red.
        let c = unpack_fill(0xFF0000FF);
        assert_eq!((c.r(), c.g(), c.b(), c.a()), (255, 0, 0, 255));
        // 0x00FF0080 → green at half alpha.
        let c = unpack_fill(0x00FF0080);
        assert_eq!((c.r(), c.g(), c.b(), c.a()), (0, 255, 0, 0x80));
    }

    #[test]
    fn invisible_shape_paints_nothing() {
        let mut pool = ShapesPool::new();
        let mut r = rect(1, 0, 0.0, 0.0, 100.0, 100.0, 0xFF0000FF);
        r.visible = false;
        pool.upsert(r);
        let grid = TileGrid::new();
        let vp = Viewport {
            surface_w: 512.0,
            surface_h: 512.0,
            ..Viewport::default()
        };

        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("surface");
        paint_tile(surface.canvas(), (0, 0), &pool, &grid, &vp);

        // `paint_tile` clears the tile to TRANSPARENT, and the invisible shape
        // contributes nothing → the pixel stays transparent black.
        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut px = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut px,
            4,
            (50, 50),
            skia_safe::image::CachingHint::Allow
        ));
        assert_eq!(px, [0, 0, 0, 0], "invisible shape must not paint (tile stays transparent)");
    }
}
