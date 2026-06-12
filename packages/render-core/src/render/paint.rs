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
// TRANSFORM (parity matrix §1 / D10 — hierarchical composition):
//   Transforms compose HIERARCHICALLY, Figma / PixiJS nested-container
//   semantics (`absoluteTransform = parent × relative`). A shape's stored
//   (x, y) is LOCAL — parent-relative, the UNROTATED top-left. Its node-local
//   matrix is
//
//     T(x + w/2, y + h/2) · R(rotation°) · F(flipH: scale(-1,1)) · T(-w/2, -h/2)
//
//   — pivot at the shape's own center (exactly today's PixiJS
//   `pivot.set(w/2,h/2); position.set(x+w/2, y+h/2)`), rotation in DEGREES.
//   World matrix = product down the ancestor chain (parent_world · local), so
//   a child of a rotated frame ORBITS and rotates with it — its POSITION
//   rotates too, not just its body. Scale through ancestors stays 1 (no scale
//   on the wire yet).
//
// PRESENCE OVERLAY (modifiers):
//   A gesture-in-flight is a per-id overlay (`Modifiers`): translation (drag),
//   box (resize/rotate/scale — replaces x/y/w/h/rotation) and corner radii.
//   `Modifiers::effective_local` merges them onto the base shape (box first,
//   translation added on top); the local matrix + body geometry read those
//   effective values, shifting the node's whole coordinate system —
//   descendants ride along, as before D10.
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
// PAINT SCOPE (part B paints the full fill list): ONE fallback fill per shape
// (see `fallback_fill_color` — last visible fill; solid color or flattened
// first gradient stop), per-corner radius (rrect), frame clipping, node
// opacity. No multi-fill compositing / strokes / effects / text yet.

use skia_safe::{Canvas, Color, Matrix, Paint, RRect, Rect, Vector};

use crate::scene::modifiers::{EffectiveLocal, Modifiers};
use crate::scene::paint_data::{Fill, Paint as PaintData};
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

/// TEMPORARY fallback fill rule (full multi-fill painting is part B): pick the
/// LAST visible fill in the list — the engine paints fills bottom-to-top, so
/// the last one is painted topmost and is the visually representative pick.
/// A solid paint contributes its straight-alpha `0xRRGGBBAA` color; a gradient
/// flattens to its FIRST stop's color. Returns the color with the fill's own
/// `opacity` already folded into the alpha byte (round + clamp — the same
/// premultiply the old single-fill wire applied), or `None` when no visible
/// fill yields a color.
fn fallback_fill_color(fills: &[Fill]) -> Option<Color> {
    let fill = fills.iter().rev().find(|f| f.visible)?;
    let rgba = match &fill.paint {
        PaintData::Solid { rgba } => *rgba,
        PaintData::Linear { stops, .. }
        | PaintData::Radial { stops, .. }
        | PaintData::Angular { stops, .. }
        | PaintData::Diamond { stops, .. } => stops.first()?.rgba,
    };
    let r = ((rgba >> 24) & 0xff) as u8;
    let g = ((rgba >> 16) & 0xff) as u8;
    let b = ((rgba >> 8) & 0xff) as u8;
    let a = ((rgba & 0xff) as f32 * fill.opacity).round().clamp(0.0, 255.0) as u8;
    Some(Color::from_argb(a, r, g, b))
}

/// A shape's body rect in LOCAL space — `(0, 0, w, h)` of the gesture-effective
/// size. D10 paints in local coordinates; the shape's world matrix lives on
/// the canvas.
fn shape_rect(eff: &EffectiveLocal) -> Rect {
    Rect::from_wh(eff.w, eff.h)
}

/// The node-local transform per D10 (parity matrix §1):
/// `T(x + w/2, y + h/2) · R(rotation°) · F(flipH) · T(-w/2, -h/2)`
/// — pivot at the shape's center, position stored as unrotated top-left.
/// Geometry comes from the gesture-effective values (`Modifiers::
/// effective_local`): a box override replaces x/y/w/h/rotation, a drag
/// translation is already folded into `eff.x`/`eff.y` — composing BEFORE the
/// local matrix, so descendants ride along. Flip stays the shape's own (no
/// flip overlay exists). Skia `a * b` = `Matrix::concat(a, b)` applies `b`
/// FIRST — rightmost factor innermost, matching the formula left-to-right.
/// TWIN: `scene/shapes_pool.rs::local_affine` is the tile-indexing twin of
/// this function — the two MUST stay in lockstep (pinned by the
/// `world_aabb_matches_skia_*` parity test) or dirty tiles desync from pixels.
fn local_matrix(s: &Shape, eff: &EffectiveLocal) -> Matrix {
    let flip_x = if s.flip_horizontal { -1.0 } else { 1.0 };
    Matrix::translate((eff.x + eff.w * 0.5, eff.y + eff.h * 0.5))
        * Matrix::rotate_deg(eff.rotation)
        * Matrix::scale((flip_x, 1.0))
        * Matrix::translate((-eff.w * 0.5, -eff.h * 0.5))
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

/// Build the per-corner `RRect` for a shape's LOCAL body rect (corner order
/// `[tl, tr, br, bl]`, matching the engine), from the gesture-effective
/// values. Returns `None` when all radii are ~0 (draw a plain rect instead).
fn shape_rrect(eff: &EffectiveLocal) -> Option<RRect> {
    let [tl, tr, br, bl] = eff.corner_radius;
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
    Some(RRect::new_rect_radii(shape_rect(eff), &radii))
}

/// Draw one shape's fallback fill into `canvas` (whose matrix already carries
/// the tile transform AND the shape's world matrix) in LOCAL space — geometry
/// from the gesture-effective values, paint data from the shape's fill list
/// (see `fallback_fill_color`; part B paints the full list).
/// `world_opacity` is the accumulated node opacity (this shape's opacity ×
/// ancestors'); it multiplies the fill alpha.
fn draw_shape_fill(canvas: &Canvas, s: &Shape, eff: &EffectiveLocal, world_opacity: f32) {
    let Some(mut color) = fallback_fill_color(&s.fills) else {
        return;
    };
    // Apply node-level opacity on top of the fill's own (already-folded) alpha.
    let a = (color.a() as f32 * world_opacity).round().clamp(0.0, 255.0) as u8;
    color = color.with_a(a);

    // Fully transparent → nothing to paint.
    if color.a() == 0 {
        return;
    }

    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_color(color);

    if let Some(rrect) = shape_rrect(eff) {
        canvas.draw_rrect(rrect, &paint);
    } else {
        canvas.draw_rect(shape_rect(eff), &paint);
    }
}

/// Recursively paint a shape and its subtree into the tile canvas.
///
/// * `parent_matrix` — the parent's accumulated WORLD matrix (D10: matrices
///   compose hierarchically; includes any dragged ancestor's overlay).
/// * `world_opacity` — accumulated ancestor opacity (multiplicative).
/// * `tile_world` — the tile's world-space cell, for AABB culling.
///
/// The node's WHOLE scope — body, clip, children — runs under one
/// `save()` + `concat(local)`, so a frame's clip naturally rotates with the
/// frame and bounds its subtree; `restore()` pops both matrix and clip when
/// the DFS leaves the node. Geometry is drawn in LOCAL space (0, 0, w, h) —
/// the canvas matrix carries placement.
fn paint_subtree(
    canvas: &Canvas,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    id: u32,
    parent_matrix: &Matrix,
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

    let eff = modifiers.effective_local(s);
    let local = local_matrix(s, &eff);
    let world_matrix = *parent_matrix * local;
    let next_opacity = world_opacity * s.opacity;

    // Whether THIS node's body draws: its world AABB (the local rect mapped
    // through the composed matrix — rotation-exact) must intersect the tile.
    // A NON-clipping frame still recurses even if its own body misses the
    // tile — a child may land inside.
    let aabb = world_matrix.map_rect(shape_rect(&eff)).0;
    let intersects = aabb.intersects(*tile_world);

    let clips = matches!(s.kind, Kind::Frame) && s.clip_content;

    // EARLY-OUT: a clipping frame whose mapped AABB misses the tile bounds its
    // ENTIRE subtree (the clip region is a subset of that AABB), so nothing
    // inside can paint into this tile — skip the recursion.
    if clips && !intersects {
        return;
    }

    // Enter the node's coordinate space. The canvas already carries the tile
    // transform (and the ancestors' matrices, concat'd by the recursion), so
    // CONCAT — never set_matrix — preserves it.
    canvas.save();
    canvas.concat(&local);

    if intersects {
        draw_shape_fill(canvas, s, &eff, next_opacity);
    }

    // Frame clip: pushed inside this node's matrix scope, so it rotates WITH
    // the frame and bounds the subtree (popped by the restore below).
    if clips {
        if let Some(rrect) = shape_rrect(&eff) {
            canvas.clip_rrect(rrect, None, Some(true));
        } else {
            canvas.clip_rect(shape_rect(&eff), None, Some(true));
        }
    }

    for &child in pool.children_of(id) {
        paint_subtree(
            canvas,
            pool,
            modifiers,
            child,
            &world_matrix,
            next_opacity,
            tile_world,
        );
    }

    canvas.restore();
}

/// Paint one tile of the scene into `canvas`.
///
/// Clears the tile to transparent, sets up the world→tile-device transform
/// (`translate(-tile_origin) ∘ scale(scale·dpr)`, NO pan), then walks the pool
/// roots→children DFS painting solid fills — composing each shape's WORLD
/// matrix hierarchically (D10) from its ancestors' local matrices + the
/// `modifiers` drag overlay — gated by mapped-AABB intersection with the tile
/// and honoring frame `clip_content`.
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

    let identity = Matrix::new_identity();
    for &root in pool.children_of(ROOT_PARENT) {
        paint_subtree(canvas, pool, modifiers, root, &identity, 1.0, &tile_world);
    }

    canvas.restore();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{BlendMode, GradientStop};
    use crate::scene::shape::{Kind, Shape};
    use crate::testing::{assert_image_close, golden_update_requested};
    use skia_safe::{surfaces, EncodedImageFormat};
    use std::path::PathBuf;

    /// One full-opacity solid fill, or no fill at all when `rgba == 0`
    /// (the test scenes use 0 to mean "unfilled").
    fn solid_fills(rgba: u32) -> Vec<Fill> {
        if rgba == 0 {
            return Vec::new();
        }
        vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba },
        }]
    }

    fn rect(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32, fill: u32) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Rect,
            x,
            y,
            w,
            h,
            fills: solid_fills(fill),
            ..Shape::default()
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
            fills: solid_fills(fill),
            ..Shape::default()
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
    fn child_under_rotated_parent_composes_hierarchically_d10() {
        // Parent frame at (0,0) 100×100 rotated 90° (pivot = its center (50,50));
        // child rect LOCAL (150,0) 80×20, rotation 0. D10 (Figma semantics): the
        // child's POSITION rotates with the parent. Local center of child = (190,10) ->
        // rotate 90° CW around (50,50) -> world (90, 190). The child also
        // RENDERS rotated 90°. So pixels at world (90,190)±(10,40) are blue.
        let mut pool = ShapesPool::new();
        let mut f = frame(1, 0, 0.0, 0.0, 100.0, 100.0, 0);
        f.rotation = 90.0;
        pool.upsert(f);
        pool.upsert(rect(2, 1, 150.0, 0.0, 80.0, 20.0, 0x0000FFFF));
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(read_px(&mut surface, 90, 190), [0, 0, 255, 255]);
        // The OLD engine-math location (child at unrotated (150..230, 0..20),
        // rotated only around its own center) must now be EMPTY:
        assert_eq!(read_px(&mut surface, 190, 40), [0, 0, 0, 0]);
    }

    #[test]
    fn flip_horizontal_mirrors_geometry_about_shape_center() {
        // Rect at (100,100) 80×80 with ONLY the top-left corner rounded (r=40).
        // flip_horizontal mirrors about the vertical center line x=140, so the
        // rounded cut moves to the TOP-RIGHT: the original tl-cut pixel
        // (102,102) becomes painted, and its mirror (178,102) becomes empty.
        let mut pool = ShapesPool::new();
        let mut r = rect(1, 0, 100.0, 100.0, 80.0, 80.0, 0xFF0000FF);
        r.corner_radius = [40.0, 0.0, 0.0, 0.0];
        r.flip_horizontal = true;
        pool.upsert(r);

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(read_px(&mut surface, 102, 102), [255, 0, 0, 255]);
        assert_eq!(read_px(&mut surface, 178, 102), [0, 0, 0, 0]);
    }

    #[test]
    fn rotation_and_flip_compose_on_same_shape() {
        // BOTH rotation and flip on one shape: rect at (100,100) 80×80,
        // rotation 90°, flip_horizontal, ONLY the top-left corner rounded
        // (r=40). Local matrix (center c = (40,40)):
        //   T(140,140) · R(90°) · F(-1,1) · T(-40,-40)
        // A local point (px,py) maps step by step:
        //   T(-40,-40): (px-40, py-40)
        //   F(-1,1):    (40-px, py-40)
        //   R(90°), (u,v)→(-v,u): (40-py, 40-px)
        //   T(140,140): (180-py, 180-px)
        // So the rounded LOCAL top-left corner (0,0) lands at WORLD (180,180):
        // the cut shows at the world BOTTOM-RIGHT. Pixel (178,178) samples
        // local ≈ (1.5,1.5) — outside the r=40 arc (distance from (40,40) ≈
        // 54 > 40) → EMPTY. With rotation ONLY (no flip) the same pixel maps
        // to local ≈ (78.5,1.5) — painted — so this pins the flip×rotation
        // COMPOSITION, not either transform alone. The world bottom-left
        // (102,178) maps to local ≈ (1.5,77.5) — an unrounded corner —
        // painted; the center stays painted.
        let mut pool = ShapesPool::new();
        let mut r = rect(1, 0, 100.0, 100.0, 80.0, 80.0, 0xFF0000FF);
        r.rotation = 90.0;
        r.flip_horizontal = true;
        r.corner_radius = [40.0, 0.0, 0.0, 0.0];
        pool.upsert(r);

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(read_px(&mut surface, 178, 178), [0, 0, 0, 0]);
        assert_eq!(read_px(&mut surface, 102, 178), [255, 0, 0, 255]);
        assert_eq!(read_px(&mut surface, 140, 140), [255, 0, 0, 255]);
    }

    #[test]
    fn world_aabb_matches_skia_matrix_map_rect_parity() {
        // Structural parity: the pool's hand-rolled Affine chain
        // (`ShapesPool::world_aabb`, the tile-indexing side) must equal Skia's
        // `Matrix::map_rect` over the SAME local-matrix chain (the paint
        // side) — same-code-output parity instead of hand-pinned numbers.
        // Both sides run f32 in the same order, so drift is identical and a
        // 1e-3 tolerance holds. Combos: rot 0/37/90 × flip on/off on the
        // parent, one nesting level, with the child itself also cycling
        // rot × flip.
        let rots = [0.0f32, 37.0, 90.0];
        let flips = [false, true];
        for &p_rot in &rots {
            for &p_flip in &flips {
                for &c_rot in &rots {
                    for &c_flip in &flips {
                        let mut parent = frame(1, 0, 12.5, 30.0, 200.0, 120.0, 0);
                        parent.rotation = p_rot;
                        parent.flip_horizontal = p_flip;
                        let mut child = rect(2, 1, 25.0, 10.0, 80.0, 40.0, 0);
                        child.rotation = c_rot;
                        child.flip_horizontal = c_flip;

                        // Skia side: parent_local · child_local, map the
                        // child's local rect.
                        let no_mods = Modifiers::new();
                        let skia_world = local_matrix(&parent, &no_mods.effective_local(&parent))
                            * local_matrix(&child, &no_mods.effective_local(&child));
                        let expected = skia_world.map_rect(Rect::from_wh(child.w, child.h)).0;

                        // Pool side: the same chain through the hand-rolled
                        // Affine composition.
                        let (cw, ch) = (child.w, child.h);
                        let mut pool = ShapesPool::new();
                        pool.upsert(parent);
                        pool.upsert(child);
                        let got = pool.world_aabb(2, &no_mods).unwrap();

                        let eps = 1e-3;
                        assert!(
                            (got.x - expected.left).abs() < eps
                                && (got.y - expected.top).abs() < eps
                                && (got.w - expected.width()).abs() < eps
                                && (got.h - expected.height()).abs() < eps,
                            "rot ({p_rot}, {c_rot}) flip ({p_flip}, {c_flip}) size ({cw}, {ch}): \
                             expected {expected:?}, got {got:?}"
                        );
                    }
                }
            }
        }

        // Box-override case: a rotated box + translation overlay on the child
        // must produce the SAME AABB on the indexing (Affine) side as on the
        // painting (Skia) side — the paint↔indexing twin for gesture overlays.
        let mut parent = frame(1, 0, 12.5, 30.0, 200.0, 120.0, 0);
        parent.rotation = 20.0;
        let mut child = rect(2, 1, 25.0, 10.0, 80.0, 40.0, 0);
        child.flip_horizontal = true;

        let mut mods = Modifiers::new();
        mods.set_box(2, 40.0, -5.0, 160.0, 90.0, 33.0);
        mods.set_modifier(2, 7.0, -3.0); // translation composes ON TOP of the box

        let eff_child = mods.effective_local(&child);
        let skia_world = local_matrix(&parent, &mods.effective_local(&parent))
            * local_matrix(&child, &eff_child);
        let expected = skia_world
            .map_rect(Rect::from_wh(eff_child.w, eff_child.h))
            .0;

        let mut pool = ShapesPool::new();
        pool.upsert(parent);
        pool.upsert(child);
        let got = pool.world_aabb(2, &mods).unwrap();

        let eps = 1e-3;
        assert!(
            (got.x - expected.left).abs() < eps
                && (got.y - expected.top).abs() < eps
                && (got.w - expected.width()).abs() < eps
                && (got.h - expected.height()).abs() < eps,
            "box-override parity: expected {expected:?}, got {got:?}"
        );
    }

    #[test]
    fn clipping_frame_outside_tile_skips_its_subtree() {
        // A clip_content frame fully outside tile (0,0) bounds everything it
        // contains — even a child whose raw geometry would land in the tile
        // (the clip trims it to nothing here, and the walk early-outs).
        let mut pool = ShapesPool::new();
        let mut f = frame(1, 0, 600.0, 600.0, 100.0, 100.0, 0xE8E8E8FF);
        f.clip_content = true;
        pool.upsert(f);
        // Child at LOCAL (-550,-550) → WORLD (50,50): inside tile (0,0) but
        // entirely clipped away by the parent frame.
        pool.upsert(rect(2, 1, -550.0, -550.0, 40.0, 40.0, 0xFF0000FF));

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(read_px(&mut surface, 60, 60), [0, 0, 0, 0]);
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
    fn box_modifier_changes_painted_size() {
        // A 50×50 rect at (10,10) with a 100×100 box override at the same
        // origin must paint the FULL 100×100 — a live resize gesture is
        // render-visible. Pixel (95,95) is inside the override but outside
        // the committed box.
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 10.0, 10.0, 50.0, 50.0, 0xFF0000FF));
        let mut mods = Modifiers::new();
        mods.set_box(1, 10.0, 10.0, 100.0, 100.0, 0.0);

        let mut surface = paint_to_surface(&pool, &mods, &test_viewport());
        assert_eq!(read_px(&mut surface, 95, 95), [255, 0, 0, 255]);
        assert_eq!(read_px(&mut surface, 50, 50), [255, 0, 0, 255]);
        // Outside the override box → empty.
        assert_eq!(read_px(&mut surface, 120, 120), [0, 0, 0, 0]);
    }

    #[test]
    fn corner_modifier_paints_rounded_corners() {
        // A square rect with a live corner-radius override paints an rrect:
        // the corner pixel is cut away, the center stays painted.
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 100.0, 100.0, 80.0, 80.0, 0xFF0000FF));
        let mut mods = Modifiers::new();
        mods.set_corner(1, [40.0, 0.0, 0.0, 0.0]);

        let mut surface = paint_to_surface(&pool, &mods, &test_viewport());
        // Top-left corner pixel: local ≈ (2,2), distance from arc center
        // (40,40) ≈ 54 > 40 → cut away by the override.
        assert_eq!(read_px(&mut surface, 102, 102), [0, 0, 0, 0]);
        // Unrounded corner + center stay painted.
        assert_eq!(read_px(&mut surface, 178, 102), [255, 0, 0, 255]);
        assert_eq!(read_px(&mut surface, 140, 140), [255, 0, 0, 255]);
    }

    #[test]
    fn box_modifier_with_rotation_paints_rotated() {
        // Rotate/scale gesture (matrix §9a): a wide rect with a 90°-rotated
        // box override paints VERTICAL. Box (100,100) 100×20 rotated 90°
        // about its center (150,110): the painted body spans
        // x ∈ [140,160], y ∈ [60,160].
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 100.0, 100.0, 100.0, 20.0, 0xFF0000FF));
        let mut mods = Modifiers::new();
        mods.set_box(1, 100.0, 100.0, 100.0, 20.0, 90.0);

        let mut surface = paint_to_surface(&pool, &mods, &test_viewport());
        // Inside the rotated body, outside the unrotated one.
        assert_eq!(read_px(&mut surface, 150, 70), [255, 0, 0, 255]);
        assert_eq!(read_px(&mut surface, 150, 150), [255, 0, 0, 255]);
        // Inside the unrotated body, outside the rotated one → empty.
        assert_eq!(read_px(&mut surface, 110, 110), [0, 0, 0, 0]);
    }

    #[test]
    fn fallback_fill_picks_last_visible_fill() {
        // Bottom solid red, top solid green → the LAST (topmost-painted) wins.
        let fills = vec![
            Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: PaintData::Solid { rgba: 0xFF0000FF },
            },
            Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: PaintData::Solid { rgba: 0x00FF00FF },
            },
        ];
        let c = fallback_fill_color(&fills).unwrap();
        assert_eq!((c.r(), c.g(), c.b(), c.a()), (0, 255, 0, 255));

        // An INVISIBLE topmost fill is skipped — the red below it wins.
        let mut fills = fills;
        fills[1].visible = false;
        let c = fallback_fill_color(&fills).unwrap();
        assert_eq!((c.r(), c.g(), c.b(), c.a()), (255, 0, 0, 255));
    }

    #[test]
    fn fallback_fill_flattens_gradient_to_first_stop_and_folds_opacity() {
        // Half-opacity linear gradient: first stop 0x00FF0080 (green, straight
        // alpha 0x80) × fill opacity 0.5 → alpha round(0x80 × 0.5) = 0x40.
        let fills = vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 0.5,
            paint: PaintData::Linear {
                stops: vec![
                    GradientStop { position: 0.0, rgba: 0x00FF0080 },
                    GradientStop { position: 1.0, rgba: 0x0000FFFF },
                ],
                angle: 90.0,
            },
        }];
        let c = fallback_fill_color(&fills).unwrap();
        assert_eq!((c.r(), c.g(), c.b(), c.a()), (0, 255, 0, 0x40));

        // No visible fill (or a stop-less gradient) → nothing to paint.
        assert!(fallback_fill_color(&[]).is_none());
        let stopless = vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Linear { stops: vec![], angle: 0.0 },
        }];
        assert!(fallback_fill_color(&stopless).is_none());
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
