//! Text paint bounds in node-local space.
//!
//! Two different questions live here, and keeping them apart is the point of
//! the module:
//!
//!   * [`InkBounds`]: the box the node's own painted marks occupy. Glyph ink
//!     plus the decoration bands the node draws for authored underline/strike
//!     fields. Node-local, measured from the LAYOUT ORIGIN (before the
//!     vertical-align shift), and free to be negative or to exceed the logical
//!     box: legal overhang sits outside the node and stays there.
//!   * [`text_paint_extent`], the rect every consumer that can CLIP, CULL,
//!     INVALIDATE or EXPORT the node must cover: the logical box, the laid-out
//!     block, and the ink, unioned, in four directions.
//!
//! ## Why four directions, and why not a line-box extent
//!
//! A down-only line-box extent misses ink on the other three sides. Reference
//! measurements at 100 px, relative to the node's logical box:
//!
//! | payload | short by |
//! | --- | --- |
//! | Lobster `AV To fj Żółć` | left 1, top 1, **right 2.9**, bottom 1 |
//! | Inter, synthesized oblique | **right 15.9** |
//! | 100 px glyphs in a 50 px line box | **top 40**, bottom 34 |
//!
//! Every one of those is ink the node legitimately draws outside its logical
//! box, so tile indexing, culling, and export framing must include it. A
//! line-box extent cannot see a swash's tail, a slant, or a negative left side
//! bearing are all INK facts, and the top overflow is above an origin the
//! down-only rule never looked past.
//!
//! ## Decorations
//!
//! Glyph bounds are glyphs. An underline is not a glyph, so `paragraph_ink`
//! cannot see one, and `decoration_offset` / `decoration_thickness` are
//! authored per run with no ceiling, so no constant can stand in for them.
//! [`decoration_ink`] measures the band the node paints from those very fields,
//! against the same laid-out paragraph the overlay geometry is taken from.
//!
//! A run that authors NEITHER field is left to the line box: Skia then places
//! the line from the font's own metrics, inside the descent the line box
//! already covers; inventing a fallback reach would add padding unrelated to
//! what the node paints.
//!
//! ## What is deliberately NOT here
//!
//! The text STROKE. It widens every glyph uniformly and the caller already owns
//! it as a painted outset (`resolved_painted_outset_per_side`), applied on top
//! of this rect. Counting it twice would inflate every text node's tile range.

use skia_safe::textlayout::{Paragraph, RectHeightStyle, RectWidthStyle};
use skia_safe::Rect;

use crate::scene::paint_data::{AutoResize, TextDecoration as Deco, VerticalAlign};
use crate::text::doc::{TextData, TextParagraph, TextSpan};

use super::CachedText;

/// Where the marks land, in the node's own space. May be negative and may
/// exceed the logical size; see the module doc.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct InkBounds {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

impl InkBounds {
    /// From two opposite corners, in either order. `None` for a non-finite or
    /// empty box, so a degenerate measurement can never widen a union.
    pub(super) fn from_corners(x0: f32, y0: f32, x1: f32, y1: f32) -> Option<Self> {
        if !(x0.is_finite() && y0.is_finite() && x1.is_finite() && y1.is_finite()) {
            return None;
        }
        let (left, right) = (x0.min(x1), x0.max(x1));
        let (top, bottom) = (y0.min(y1), y0.max(y1));
        Some(Self {
            x: left,
            y: top,
            width: right - left,
            height: bottom - top,
        })
    }

    pub(super) fn translate(self, dx: f32, dy: f32) -> Self {
        Self {
            x: self.x + dx,
            y: self.y + dy,
            ..self
        }
    }

    pub(super) fn right(self) -> f32 {
        self.x + self.width
    }

    pub(super) fn bottom(self) -> f32 {
        self.y + self.height
    }
}

/// Union two ink boxes. `None` is "nothing painted", the identity.
pub(super) fn union_ink(a: Option<InkBounds>, b: Option<InkBounds>) -> Option<InkBounds> {
    match (a, b) {
        (None, other) | (other, None) => other,
        (Some(a), Some(b)) => InkBounds::from_corners(
            a.x.min(b.x),
            a.y.min(b.y),
            a.right().max(b.right()),
            a.bottom().max(b.bottom()),
        ),
    }
}

/// Union the positioned glyph bounds of ONE laid-out paragraph, in that
/// paragraph's own space. `None` when it draws no glyph with area.
///
/// Visit the positioned glyphs Skia paints. Its extended visitor narrows each
/// run length to a signed 16-bit count, which truncates long unwrapped lines.
/// The regular visitor retains the full count and the font that shaped the run.
pub(super) fn paragraph_ink(
    paragraph: &mut Paragraph,
    fractional: Option<&super::fractional::FractionalParagraph>,
) -> Option<InkBounds> {
    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;

    let mut glyph_bounds = [Rect::default(); 128];
    paragraph.visit(|line, info| {
        let Some(info) = info else {
            // `None` marks the end of a line; there is no run to measure.
            return;
        };
        let mut origin = info.origin();
        origin.y += fractional.map_or(0.0, |p| p.lines[line].translation);
        let batch_size = glyph_bounds.len();
        for (glyphs, positions) in info
            .glyphs()
            .chunks(batch_size)
            .zip(info.positions().chunks(batch_size))
        {
            let bounds = &mut glyph_bounds[..glyphs.len()];
            info.font().get_bounds(glyphs, bounds, None);
            for (bounds, position) in bounds.iter().zip(positions) {
                if bounds.is_empty() {
                    continue;
                }
                let x = origin.x + position.x;
                let y = origin.y + position.y;
                min_x = min_x.min(x + bounds.left);
                min_y = min_y.min(y + bounds.top);
                max_x = max_x.max(x + bounds.right);
                max_y = max_y.max(y + bounds.bottom);
            }
        }
    });

    InkBounds::from_corners(min_x, min_y, max_x, max_y)
}

/// The thickness the node actually paints this run's decoration at: the
/// authored px value when there is one, else the same font-size-relative
/// fallback `paint_text` draws the D5 overlay with.
pub(super) fn decoration_thickness_px(span: &TextSpan) -> f32 {
    if span.decoration_thickness > 0.0 {
        span.decoration_thickness
    } else {
        (span.font_size * 0.075).max(1.0)
    }
}

/// True when this run's decoration can reach outside its own line box, i.e. the
/// author moved it or thickened it. Everything else stays where the font's
/// metrics put it, inside the line box the block extent already covers.
fn decoration_is_authored(span: &TextSpan) -> bool {
    !matches!(span.decoration, Deco::None)
        && (span.decoration_offset != 0.0 || span.decoration_thickness > 0.0)
}

/// The band an authored decoration paints, for one paragraph, in that
/// paragraph's own space. `None` when no run authors one.
///
/// Measured against the SAME laid-out paragraph, through the same
/// `get_rects_for_range` the D5 overlay geometry comes from, so the rect
/// reported here and the rect painted there cannot drift. `RectHeightStyle::Max`
/// makes each box a LINE box, whose bottom is the reference the underline is
/// offset from: the convention `collect_decorations` already paints by.
pub(super) fn decoration_ink(paragraph: &Paragraph, para: &TextParagraph) -> Option<InkBounds> {
    let mut ink: Option<InkBounds> = None;
    let mut cursor = 0usize; // running UTF-16 code-unit offset within the paragraph
    for span in &para.spans {
        let len16 = span.text.encode_utf16().count();
        if len16 == 0 || !decoration_is_authored(span) {
            cursor += len16;
            continue;
        }
        let rects = paragraph.get_rects_for_range(
            cursor..cursor + len16,
            RectHeightStyle::Max,
            RectWidthStyle::Tight,
        );
        cursor += len16;
        let thickness = decoration_thickness_px(span);
        let offset = span.decoration_offset;
        let underlines = matches!(span.decoration, Deco::Underline | Deco::UnderlineStrike);
        let strikes = matches!(span.decoration, Deco::Strike | Deco::UnderlineStrike);

        // One band per LINE box the run occupies. For the single-line run (the
        // only shape the D5 offset overlay itself is defined for) this is
        // exactly the rect `paint_text` draws; for a wrapped run it is the
        // superset covering every line, which is the safe direction for a
        // region that must not clip.
        for box_ in rects.iter() {
            let (l, t, r, b) = (
                box_.rect.left,
                box_.rect.top,
                box_.rect.right,
                box_.rect.bottom,
            );
            if underlines {
                // The underline hangs off the line's bottom: down by the
                // authored offset, then by its own thickness. A NEGATIVE offset
                // lifts it, so the band opens upward from that bottom instead.
                ink = union_ink(
                    ink,
                    InkBounds::from_corners(l, b + offset.min(0.0), r, b + offset + thickness),
                );
            }
            if strikes {
                // Skia centres the strike in the line, so an authored thickness
                // grows it symmetrically about that middle. (The D5 offset is an
                // underline-only control; the strike stays where Skia puts it.)
                let middle = (t + b) / 2.0;
                let half = thickness / 2.0;
                ink = union_ink(
                    ink,
                    InkBounds::from_corners(l, middle - half, r, middle + half),
                );
            }
        }
    }
    ink
}

/// The vertical-align shift `paint_text` draws this node's block at.
///
/// Only a FIXED box has slack to distribute; the auto modes hug their content,
/// so the box height tracks the text and vertical-align is a no-op. Clamped to
/// `>= 0` so overflowing text never shifts UP out of its box.
///
/// Shared rather than restated: the paint walk positions the glyphs by it and
/// the extent below has to describe where those glyphs went.
pub fn text_vertical_offset(text: Option<&TextData>, box_h: f32, total_height: f32) -> f32 {
    let Some(text) = text else { return 0.0 };
    if !matches!(text.auto_resize, AutoResize::Fixed) {
        return 0.0;
    }
    match text.vertical_align {
        VerticalAlign::Top => 0.0,
        VerticalAlign::Middle => ((box_h - total_height) / 2.0).max(0.0),
        VerticalAlign::Bottom => (box_h - total_height).max(0.0),
    }
}

/// The node-local rect a text node paints into, as `[left, top, right, bottom]`.
///
/// Every consumer that can clip, cull, invalidate or export the node reads THIS
/// (the tile index, the per-tile cull, the PDF effect-island plan and the
/// export framing) so all four describe one region. The result is a LOCAL rect
/// on purpose: each caller maps it through that node's own world affine, which
/// is what makes rotation, skew and mirroring exact instead of a special case.
///
/// It never SHRINKS the node: the logical box is always part of the union, so a
/// node whose content is smaller than its box still owns its box.
///
/// `cached` is `None` on the frame before the pre-pass lays the node out; the
/// box alone is then the honest answer, and the pre-pass re-derives the node's
/// tile range the moment it has a layout.
pub fn text_paint_extent(
    text: Option<&TextData>,
    box_w: f32,
    box_h: f32,
    cached: Option<&CachedText>,
) -> [f32; 4] {
    let box_w = if box_w.is_finite() { box_w } else { 0.0 };
    let box_h = if box_h.is_finite() { box_h } else { 0.0 };
    let Some(cached) = cached else {
        return [0.0, 0.0, box_w, box_h];
    };
    let v_offset = text_vertical_offset(text, box_h, cached.total_height);

    let mut left = 0.0_f32;
    let mut top = 0.0_f32;
    let mut right = box_w;
    // The stacked LINE boxes, which can be taller than the box and can carry a
    // trailing empty line no glyph paints into.
    let mut bottom = box_h.max(v_offset + cached.total_height);

    if let Some(ink) = cached.paint_ink.map(|ink| ink.translate(0.0, v_offset)) {
        left = left.min(ink.x);
        top = top.min(ink.y);
        right = right.max(ink.right());
        bottom = bottom.max(ink.bottom());
    }
    [left, top, right, bottom]
}
