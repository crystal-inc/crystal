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
//   A shape's stored (x, y) is LOCAL — parent-relative. Its WORLD position is
//   the sum of its own and every ancestor's (x, y), accumulated down the DFS
//   (the engine's getWorldTransform model). Pivot = shape center; rotation is
//   in DEGREES and is additive through the hierarchy (ancestor rotations sum),
//   but child OFFSETS are NOT rotated by the parent — each shape paints at its
//   accumulated world (x, y) and rotates around its OWN center by the
//   accumulated world rotation, scoped to its own body. Scale through
//   ancestors is fixed at 1.
//
// PRESENCE OVERLAY (modifiers):
//   A drag-in-flight is a per-id translation overlay (`Modifiers`). It shifts
//   the shape it's set on AND is inherited by the shape's descendants via the
//   accumulated origin — dragging a frame visually carries its children.
//
// DRAW ORDER:
//   Shapes are drawn PARENTS-BEFORE-CHILDREN via a roots→children DFS over the
//   pool, restricted to shapes whose device AABB intersects the tile. A frame
//   with `clip_content` pushes a clip (rect or rrect, rotated with the frame)
//   that bounds the painting of its subtree; the clip is popped when the DFS
//   leaves the frame. This is the simplest correct ordering: a child whose
//   parent lives in another tile still inherits the parent's clip because we
//   walk the whole relevant subtree per tile, gated by AABB intersection for
//   the actual draw.
//
//   The walk is O(pool) per tile (AABB-culled), NOT O(shapes-in-tile) — an
//   accepted v1 simplification: cross-tile parent clips + world accumulation
//   need the ancestor chain, which `grid.ids_in(tile)` alone doesn't give.
//   TODO(phase4): switch to `ids_in(tile)` + an ancestor walk (Penpot model)
//   so per-tile cost stops scaling with total scene size.
//
// V1 SCOPE: solid fills only (rect + frame), per-corner radius (rrect), frame
// clipping, node opacity. No gradients / strokes / effects / text.

use skia_safe::{Canvas, Color, Paint, RRect, Rect, Vector};

use crate::scene::modifiers::Modifiers;
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};
use crate::tiles::grid::{Tile, TILE_SIZE};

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

/// A shape's world-space AABB as a Skia `Rect`, at the caller-resolved WORLD
/// top-left (local offsets accumulated through ancestors + drag overlay). Used
/// both for the tile-intersection test and as the draw geometry.
fn shape_rect(s: &Shape, x: f32, y: f32) -> Rect {
    Rect::from_xywh(x, y, s.w, s.h)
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

/// Build the per-corner `RRect` for a shape at its resolved WORLD top-left
/// (corner order `[tl, tr, br, bl]`, matching the engine). Returns `None` when
/// all radii are ~0 (draw a plain rect instead).
fn shape_rrect(s: &Shape, x: f32, y: f32) -> Option<RRect> {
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
    Some(RRect::new_rect_radii(shape_rect(s, x, y), &radii))
}

/// Draw one shape's solid fill into `canvas` (already in world space via the
/// tile transform) at its resolved WORLD top-left. `world_opacity` is the
/// accumulated node opacity (this shape's opacity × ancestors'); it multiplies
/// the fill alpha.
fn draw_shape_fill(canvas: &Canvas, s: &Shape, x: f32, y: f32, world_opacity: f32) {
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

    if let Some(rrect) = shape_rrect(s, x, y) {
        canvas.draw_rrect(rrect, &paint);
    } else {
        canvas.draw_rect(shape_rect(s, x, y), &paint);
    }
}

/// Recursively paint a shape and its subtree into the tile canvas.
///
/// * `origin_x` / `origin_y` — the parent's accumulated WORLD origin (sum of
///   ancestor local offsets + any dragged ancestor's overlay translation).
/// * `world_rotation` — accumulated ancestor rotation in degrees (additive).
/// * `world_opacity` — accumulated ancestor opacity (multiplicative).
/// * `tile_world` — the tile's world-space cell, for AABB culling.
///
/// A frame with `clip_content` pushes its (r)rect clip for the subtree, paints
/// its children, then restores — so the clip applies to the subtree only.
#[allow(clippy::too_many_arguments)] // a flat hot-path walk; a ctx struct would just re-bundle these
fn paint_subtree(
    canvas: &Canvas,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    id: u32,
    origin_x: f32,
    origin_y: f32,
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

    // Effective WORLD top-left: the parent's accumulated origin (which already
    // carries any dragged ancestor's overlay) + this shape's LOCAL offset + its
    // own drag overlay. Children inherit all of it via the origin they receive.
    let (drag_dx, drag_dy) = modifiers.translation(id);
    let ex = origin_x + s.x + drag_dx;
    let ey = origin_y + s.y + drag_dy;

    let next_rotation = world_rotation + s.rotation;
    let next_opacity = world_opacity * s.opacity;

    // Rotation pivot = the shape's own world center (engine model).
    let rotates = next_rotation.abs() > f32::EPSILON;
    let cx = ex + s.w * 0.5;
    let cy = ey + s.h * 0.5;

    // Whether THIS node draws (AABB intersects the tile). A rotated shape skips
    // the cull (its painted extent exceeds the unrotated AABB); a frame still
    // recurses even if its own body misses the tile — a child may land inside.
    let aabb = shape_rect(s, ex, ey);
    let intersects = aabb.intersects(*tile_world) || rotates;

    // Own body, rotated around its OWN center by the ACCUMULATED rotation. The
    // rotation is scoped to THIS draw only: child offsets are NOT rotated by
    // ancestors (engine model, parity matrix §1), so the matrix is restored
    // before recursing — a child applies its own accumulated rotation around
    // its own center instead of inheriting a rotated coordinate frame.
    if intersects {
        if rotates {
            canvas.save();
            canvas.rotate(next_rotation, Some(skia_safe::Point::new(cx, cy)));
        }
        draw_shape_fill(canvas, s, ex, ey, next_opacity);
        if rotates {
            canvas.restore();
        }
    }

    // Frame clip: the frame's painted silhouette bounds its subtree, so the
    // clip region rotates WITH the frame. Push the clip inside the frame's
    // rotation, then counter-rotate: the clip is recorded in device space, so
    // it survives the matrix restore while children paint with the identity
    // matrix again (their offsets must not inherit the rotation).
    let clip_pushed = if matches!(s.kind, Kind::Frame) && s.clip_content {
        canvas.save();
        if rotates {
            canvas.rotate(next_rotation, Some(skia_safe::Point::new(cx, cy)));
        }
        if let Some(rrect) = shape_rrect(s, ex, ey) {
            canvas.clip_rrect(rrect, None, Some(true));
        } else {
            canvas.clip_rect(shape_rect(s, ex, ey), None, Some(true));
        }
        if rotates {
            canvas.rotate(-next_rotation, Some(skia_safe::Point::new(cx, cy)));
        }
        true
    } else {
        false
    };

    for &child in pool.children_of(id) {
        paint_subtree(
            canvas,
            pool,
            modifiers,
            child,
            ex,
            ey,
            next_rotation,
            next_opacity,
            tile_world,
        );
    }

    if clip_pushed {
        canvas.restore();
    }
}

/// Paint one tile of the scene into `canvas`.
///
/// Clears the tile to transparent, sets up the world→tile-device transform
/// (`translate(-tile_origin) ∘ scale(scale·dpr)`, NO pan), then walks the pool
/// roots→children DFS painting solid fills — accumulating each shape's WORLD
/// position from its ancestors' local offsets + the `modifiers` drag overlay —
/// gated by AABB intersection with the tile and honoring frame `clip_content`.
///
/// The walk is O(pool) per tile (see the module DRAW ORDER note): correctness
/// of cross-tile parent clips + world accumulation needs the ancestor chain, so
/// v1 walks everything and AABB-culls. TODO(phase4): `ids_in(tile)` + ancestor
/// walk.
pub fn paint_tile(
    canvas: &Canvas,
    tile: Tile,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
) {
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
        paint_subtree(
            canvas, pool, modifiers, root, 0.0, 0.0, 0.0, 1.0, &tile_world,
        );
    }

    canvas.restore();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shape::{Kind, Shape};
    use crate::testing::{assert_image_close, golden_update_requested};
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

    /// The default 512² tile-(0,0) viewport used by every test here.
    fn test_viewport() -> Viewport {
        Viewport {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
        }
    }

    /// Build a small scene: a clipping frame with a colored body + 2 child rects
    /// (one of which has a per-corner radius), plus a free-standing rounded red
    /// rect. Child coordinates are LOCAL (parent-relative) — their WORLD
    /// positions (frame origin + local) are identical to the original golden
    /// scene, so the committed golden image is unchanged by the local→world
    /// accumulation. All within tile (0,0) at scale 1, dpr 1.
    fn build_scene() -> (ShapesPool, Viewport) {
        let mut pool = ShapesPool::new();
        let vp = test_viewport();

        // Clipping frame (light gray body) at (40,40) 200×200.
        let mut f = frame(1, 0, 40.0, 40.0, 200.0, 200.0, 0xE8E8E8FF);
        f.clip_content = true;
        pool.upsert(f);

        // Child rect (solid blue), LOCAL (80,80) → WORLD (120,120); partly
        // outside the frame — clip trims it.
        pool.upsert(rect(2, 1, 80.0, 80.0, 200.0, 60.0, 0x0D99FFFF));

        // Child rect (solid green), LOCAL (20,20) → WORLD (60,60); fully inside
        // the frame, rounded corners.
        let mut g = rect(3, 1, 20.0, 20.0, 80.0, 80.0, 0x33CC66FF);
        g.corner_radius = [20.0, 0.0, 20.0, 0.0];
        pool.upsert(g);

        // Free-standing rounded red rect, half-opacity (node opacity 0.5).
        let mut r = rect(4, 0, 300.0, 300.0, 150.0, 120.0, 0xFF3344FF);
        r.corner_radius = [30.0; 4];
        r.opacity = 0.5;
        pool.upsert(r);

        (pool, vp)
    }

    use skia_safe::Surface;

    /// Rasterize tile (0,0) of `pool` into a fresh 512² surface and return it.
    fn paint_to_surface(pool: &ShapesPool, modifiers: &Modifiers, vp: &Viewport) -> Surface {
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
        paint_tile(surface.canvas(), (0, 0), pool, modifiers, vp);
        surface
    }

    /// Read one RGBA pixel (unpremultiplied) from the surface.
    fn read_px(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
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
            (x, y),
            skia_safe::image::CachingHint::Allow
        ));
        px
    }

    fn render_to_png() -> Vec<u8> {
        let (pool, vp) = build_scene();
        // `paint_tile` clears the tile to transparent itself; the golden is the
        // tile's own (transparent-background) raster — exactly what the compose
        // step blits over the screen.
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &vp);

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
        if golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("paint_tile_matches_golden: wrote baseline to {}", path.display());
            return;
        }
        // A missing golden FAILS (it is committed); regenerate explicitly with
        // UPDATE_GOLDEN=1 — never silently, so a deleted baseline can't pass.
        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        // Raster (no GPU) → near-exact; allow a tiny AA tolerance.
        assert_image_close(&png, &expected, 2, 0.01);
    }

    #[test]
    fn nested_child_paints_at_accumulated_world_position() {
        // Frame at (100,100) (no clip, no fill), child rect LOCAL (10,10) 50×50
        // → painted at WORLD (110,110)-(160,160), NOT at its raw local coords.
        let mut pool = ShapesPool::new();
        pool.upsert(frame(1, 0, 100.0, 100.0, 200.0, 200.0, 0));
        pool.upsert(rect(2, 1, 10.0, 10.0, 50.0, 50.0, 0xFF0000FF));

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(read_px(&mut surface, 130, 130), [255, 0, 0, 255]);
        // The raw local position must be empty (the pre-fix behavior painted here).
        assert_eq!(read_px(&mut surface, 30, 30), [0, 0, 0, 0]);
    }

    #[test]
    fn rotated_parent_does_not_rotate_child_offsets_but_rotation_accumulates() {
        // Parent frame at (0,0) 100×100 rotated 90° (transparent fill, no clip);
        // child rect LOCAL (150,0) 80×20, rotation 0. Engine model: the child's
        // OFFSET is not rotated by the parent (world stays (150,0)), but the
        // accumulated 90° applies around the CHILD's own center (190,10) — so
        // the painted child occupies x∈[180,200], y∈[-30,50].
        let mut pool = ShapesPool::new();
        let mut f = frame(1, 0, 0.0, 0.0, 100.0, 100.0, 0);
        f.rotation = 90.0;
        pool.upsert(f);
        pool.upsert(rect(2, 1, 150.0, 0.0, 80.0, 20.0, 0x0000FFFF));

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        // Inside the rotated child.
        assert_eq!(read_px(&mut surface, 190, 40), [0, 0, 255, 255]);
        // Inside the UNROTATED child rect but outside the rotated one — must be
        // empty. (The pre-fix double-rotation painted the child in the parent's
        // rotated frame entirely elsewhere, failing the assert above.)
        assert_eq!(read_px(&mut surface, 160, 10), [0, 0, 0, 0]);
    }

    #[test]
    fn modifier_translation_shifts_painted_shape() {
        // Rect at (10,10) 50×50 with an active drag overlay of (+100, 0) must
        // paint at (110,10)-(160,60) — the presence drag is render-visible.
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 10.0, 10.0, 50.0, 50.0, 0xFF0000FF));
        let mut mods = Modifiers::new();
        mods.set_modifier(1, 100.0, 0.0);

        let mut surface = paint_to_surface(&pool, &mods, &test_viewport());
        assert_eq!(read_px(&mut surface, 120, 20), [255, 0, 0, 255]);
        // The committed (pre-drag) position must be empty during the gesture.
        assert_eq!(read_px(&mut surface, 20, 20), [0, 0, 0, 0]);
    }

    #[test]
    fn modifier_on_parent_carries_children() {
        // Dragging a frame visually carries its children: frame at (0,0) with a
        // (+200, 0) overlay, child rect LOCAL (10,10) 30×30 → painted at (210,10).
        let mut pool = ShapesPool::new();
        pool.upsert(frame(1, 0, 0.0, 0.0, 100.0, 100.0, 0));
        pool.upsert(rect(2, 1, 10.0, 10.0, 30.0, 30.0, 0x00FF00FF));
        let mut mods = Modifiers::new();
        mods.set_modifier(1, 200.0, 0.0);

        let mut surface = paint_to_surface(&pool, &mods, &test_viewport());
        assert_eq!(read_px(&mut surface, 225, 25), [0, 255, 0, 255]);
        assert_eq!(read_px(&mut surface, 25, 25), [0, 0, 0, 0]);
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

        // `paint_tile` clears the tile to TRANSPARENT, and the invisible shape
        // contributes nothing → the pixel stays transparent black.
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(
            read_px(&mut surface, 50, 50),
            [0, 0, 0, 0],
            "invisible shape must not paint (tile stays transparent)"
        );
    }
}
