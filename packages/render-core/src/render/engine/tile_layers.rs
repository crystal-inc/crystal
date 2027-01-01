//! Tiles of several bake factors on one screen. While a zoom re-bakes, a region
//! can be held by a fresh tile, by older live tiles and by retained generations
//! at once. Their paint is translucent wherever an effect fades out, so drawing
//! two of them composes a shadow twice and it flashes darker and wider until the
//! older tile goes. Layers are visited newest first, and each tile draws only
//! what no newer layer holds: every screen region composes exactly one source.

#[cfg(any(not(feature = "blood"), test))]
use skia_safe::{ISize, Rect};

#[cfg(all(feature = "blood", test))]
unsafe extern "C" {
    fn crystal_tiles_uncovered_parts(
        rect: &Rect,
        held: *const Rect,
        held_len: usize,
        result: *mut Rect,
        result_len: usize,
    ) -> u64;
    fn crystal_tiles_image_source(part: &Rect, whole: &Rect, width: i32, height: i32) -> Rect;
}

/// The regions newer layers already hold.
#[cfg(any(not(feature = "blood"), test))]
#[derive(Default)]
pub(super) struct TileLayers {
    held: Vec<Rect>,
    /// Start of the layer being visited. Tiles of one layer share a bake grid
    /// and never overlap, so a tile is only tested against `held[..layer]`.
    layer: usize,
}

#[cfg(any(not(feature = "blood"), test))]
impl TileLayers {
    /// Every tile visited so far is newer than the ones that follow.
    pub(super) fn next_layer(&mut self) {
        self.layer = self.held.len();
    }

    /// Take `rect` for the current layer. An empty tile is taken too: it knows
    /// that nothing is painted there. Returns the disjoint parts left to draw.
    #[cfg(all(feature = "blood", test))]
    pub(super) fn take(&mut self, rect: Rect) -> Vec<Rect> {
        let held = &self.held[..self.layer];
        let subtract = |out: &mut [Rect]| {
            crate::blood::checked(|| unsafe {
                crystal_tiles_uncovered_parts(
                    &rect,
                    held.as_ptr(),
                    held.len(),
                    out.as_mut_ptr(),
                    out.len(),
                )
            }) as usize
        };
        let mut parts = vec![Rect::default(); 4];
        let count = subtract(&mut parts);
        if count > parts.len() {
            parts.resize(count, Rect::default());
            assert_eq!(count, subtract(&mut parts));
        }
        parts.truncate(count);
        self.held.push(rect);
        parts
    }

    #[cfg(not(feature = "blood"))]
    pub(super) fn take(&mut self, rect: Rect) -> Vec<Rect> {
        let mut parts = vec![rect];
        for held in &self.held[..self.layer] {
            if parts.is_empty() {
                break;
            }
            if overlaps(&rect, held) {
                parts = parts
                    .into_iter()
                    .flat_map(|part| without(part, held))
                    .collect();
            }
        }
        self.held.push(rect);
        parts
    }
}

#[cfg(not(feature = "blood"))]
fn overlaps(a: &Rect, b: &Rect) -> bool {
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/// `part` minus `held`. The cuts reuse the exact edges of both rects, so a part
/// meets the tile that cut it without a seam or a shared pixel.
#[cfg(not(feature = "blood"))]
fn without(part: Rect, held: &Rect) -> impl Iterator<Item = Rect> {
    let pieces = if overlaps(&part, held) {
        let top = part.top.max(held.top);
        let bottom = part.bottom.min(held.bottom);
        [
            Rect::new(part.left, part.top, part.right, top),
            Rect::new(part.left, top, held.left, bottom),
            Rect::new(held.right, top, part.right, bottom),
            Rect::new(part.left, bottom, part.right, part.bottom),
        ]
    } else {
        [part, Rect::default(), Rect::default(), Rect::default()]
    };
    pieces
        .into_iter()
        .filter(|piece| piece.left < piece.right && piece.top < piece.bottom)
}

/// The part of `image`, drawn over all of `whole`, that lands on `part`.
#[cfg(all(feature = "blood", test))]
pub(super) fn source_of(part: Rect, whole: Rect, size: ISize) -> Rect {
    crate::blood::checked(|| unsafe {
        crystal_tiles_image_source(&part, &whole, size.width, size.height)
    })
}

#[cfg(not(feature = "blood"))]
pub(super) fn source_of(part: Rect, whole: Rect, size: ISize) -> Rect {
    let x = size.width as f32 / whole.width();
    let y = size.height as f32 / whole.height();
    Rect::new(
        (part.left - whole.left) * x,
        (part.top - whole.top) * y,
        (part.right - whole.left) * x,
        (part.bottom - whole.top) * y,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// How many of the drawn parts hold the point.
    fn sources(drawn: &[Rect], x: f32, y: f32) -> usize {
        drawn
            .iter()
            .filter(|r| x >= r.left && x < r.right && y >= r.top && y < r.bottom)
            .count()
    }

    fn grid(cell: f32, origin: f32, count: i32) -> Vec<Rect> {
        (0..count * count)
            .map(|i| {
                let (x, y) = ((i % count) as f32, (i / count) as f32);
                Rect::from_xywh(origin + x * cell, origin + y * cell, cell, cell)
            })
            .collect()
    }

    #[test]
    fn overlapping_layers_leave_one_source_everywhere() {
        // A partly baked fresh layer over two older ones on unrelated grids.
        let fresh: Vec<Rect> = grid(37.3, 11.7, 5).into_iter().step_by(2).collect();
        let layers = [fresh, grid(83.1, -20.4, 3), grid(19.9, -7.2, 13)];
        let mut held = TileLayers::default();
        let mut drawn = Vec::new();
        for layer in &layers {
            for &tile in layer {
                drawn.extend(held.take(tile));
            }
            held.next_layer();
        }
        for i in 0..240 {
            for j in 0..240 {
                let (x, y) = (i as f32 + 0.5, j as f32 + 0.5);
                let covered = layers
                    .iter()
                    .flatten()
                    .any(|r| x >= r.left && x < r.right && y >= r.top && y < r.bottom);
                assert_eq!(sources(&drawn, x, y), usize::from(covered), "at {x},{y}");
            }
        }
    }

    #[test]
    fn a_single_layer_draws_its_tiles_whole() {
        let mut held = TileLayers::default();
        for tile in grid(64., 0., 3) {
            assert_eq!(held.take(tile), [tile]);
        }
    }

    #[test]
    fn a_tile_held_by_a_newer_layer_is_not_drawn() {
        let mut held = TileLayers::default();
        let tile = Rect::from_xywh(3.3, 7.7, 101.1, 101.1);
        held.take(tile);
        held.next_layer();
        assert!(held.take(tile).is_empty());
    }

    #[test]
    fn a_part_samples_its_own_place_in_the_image() {
        let whole = Rect::from_xywh(10., 20., 200., 100.);
        let part = Rect::from_xywh(60., 45., 100., 25.);
        assert_eq!(
            source_of(part, whole, ISize::new(512, 512)),
            Rect::from_xywh(128., 128., 256., 128.)
        );
    }
}
