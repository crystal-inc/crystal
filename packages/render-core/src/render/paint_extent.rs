//! The LOCAL rect a node's own body paints in: the one answer every consumer
//! that clips, culls, indexes, invalidates or frames a node reads, so the
//! canvas tiles, the per-tile cull, the retained body picture and the export
//! framing can never disagree about where a node draws.
//!
//! A node's box is not that rect. Text paints its ink past the box
//! ([`text_paint_extent`]); an authored path or line paints its contour
//! wherever its vertices lie ([`contour_paint_extent`]). Both are unions with
//! the box, so a node whose paint fits its box keeps exactly its box. Strokes
//! and effects are an outset on top, owned by `render::effects`.
//!
//! The rect is local on purpose: each caller maps it through the node's own
//! affine, so rotation, skew and mirroring stay exact.

use crate::render::geometry::contour_paint_extent;
use crate::render::text::{text_paint_extent, CachedText};
use crate::scene::shape::{Kind, Shape};

/// `[left, top, right, bottom]` of `shape`'s body at the effective size
/// `w × h`. `layout` is asked only for a text node (resolving an occurrence's
/// paragraph is not free); `None` there degrades text to its box until it is
/// laid out, exactly as `text_paint_extent` documents.
pub(crate) fn body_paint_extent<'a>(
    shape: &Shape,
    w: f32,
    h: f32,
    layout: impl FnOnce() -> Option<&'a CachedText>,
) -> [f32; 4] {
    if matches!(shape.kind, Kind::Text) {
        text_paint_extent(shape.text.as_ref(), w, h, layout())
    } else {
        contour_paint_extent(shape, w, h)
    }
}
