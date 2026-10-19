//! Geometry READ-BACK (C.1): pure `pos ↔ rect` queries off a `&CachedText` for
//! the editor caret / selection overlay + IME. Reads only (no relayout).

use skia_safe::textlayout::{RectHeightStyle, RectWidthStyle};

use super::CachedText;

// ───────────────────────────── GEOMETRY READ-BACK (C.1) ────────────────────
//
// Three pure queries off a `&CachedText` — the `pos↔rect` primitive the editor
// caret/selection overlay + the native OS IME position the caret from. They are
// READS only (no relayout — the layout/paint split holds): each maps a node-level
// PM position to (paragraph, painted code-unit offset) via `pm_ranges`, queries
// the already-laid-out `Paragraph` with `get_rects_for_range` /
// `get_glyph_position_at_coordinate`, then offsets by the paragraph's
// `x_origin` + `block_offset`. Coordinates are NODE-LOCAL PAINT space — the same
// space `paint_text` draws in at origin (0,0) — WITHOUT the vertical-align shift
// (`v_offset`), which is a node-box property the caller folds in (it's computed
// from the node's box/auto-resize, identical to the paint walk).

/// Map a node-level PM position to `(slot, painted_code_unit_offset)`. Picks the
/// paragraph whose PM range contains `pm_pos` (`pm_start <= pm_pos <= pm_start +
/// code_unit_len`), preferring the LATER paragraph at a shared boundary so the
/// trailing edge of one paragraph yields to the leading edge of the next (the
/// caret sits at the start of the following line). Returns `None` when there are
/// no paragraphs. The painted offset goes through the per-paragraph
/// source→painted map for textCase length changes; identity otherwise. Clamps
/// `pm_pos` into the node's range so an out-of-range position resolves to the
/// nearest edge rather than panicking.
fn locate_pm_pos(cached: &CachedText, pm_pos: u32) -> Option<(usize, usize)> {
    if cached.pm_ranges.is_empty() {
        return None;
    }
    // Find the LAST paragraph whose start is <= pm_pos and which still contains
    // it; falling back to the first / last when out of range.
    let mut chosen = 0usize;
    for (slot, range) in cached.pm_ranges.iter().enumerate() {
        let end = range.pm_start + range.code_unit_len;
        if pm_pos >= range.pm_start && pm_pos <= end {
            chosen = slot;
            // Prefer the later paragraph at a shared boundary: keep scanning so a
            // pos equal to the next paragraph's start lands there.
        } else if pm_pos > end {
            chosen = slot; // past this paragraph — remember it as the floor
        }
    }
    let range = &cached.pm_ranges[chosen];
    let end = range.pm_start + range.code_unit_len;
    let clamped = pm_pos.clamp(range.pm_start, end);
    let src_offset = (clamped - range.pm_start) as usize;
    let mut painted_offset = match &range.source_to_painted {
        Some(map) => *map.get(src_offset).unwrap_or(&(range.code_unit_len)) as usize,
        None => src_offset,
    };
    // 9b.8 truncated-tail clamp: a PM pos inside an ellipsized paragraph's hidden
    // tail maps past the painted glyphs — cap it at the painted last-visible-line
    // end so the caret lands on the visible trailing edge (never past / NaN).
    if let Some(cap) = range.painted_code_unit_len {
        painted_offset = painted_offset.min(cap as usize);
    }
    Some((chosen, painted_offset))
}

/// pos (node-level PM code unit) → caret rect `(x, y, height)` in node-local
/// PAINT coords (the space `paint_text` draws in; the caller adds `v_offset`).
///
/// Mirrors the spike's `caret_rect_for_pos` generalized to the production
/// multi-paragraph cache: locate the paragraph + painted offset, query the
/// leading edge of the glyph at `offset` (`offset..offset+1`, left edge), and on
/// end-of-paragraph fall back to the trailing edge of the preceding cluster
/// (`offset-1..offset`, right edge). The paragraph's `x_origin` + `block_offset`
/// shift the rect into node-local space. An empty cache returns the origin with a
/// nominal line height.
pub fn caret_rect_for(cached: &CachedText, pm_pos: u32) -> (f32, f32, f32) {
    let Some((slot, offset)) = locate_pm_pos(cached, pm_pos) else {
        return (0.0, 0.0, 0.0);
    };
    let paragraph = &cached.paragraphs[slot];
    let dx = cached.x_origins[slot];
    let fractional = cached.fractional_paragraphs[slot].as_ref();
    let line = fractional.map(|p| p.line_at_offset(offset));
    let dy = cached.block_offsets[slot] + line.map_or(0.0, |line| line.translation);
    // Skia returns a rounded synthetic rect even for an empty paragraph.
    if cached.pm_ranges[slot].code_unit_len == 0 {
        if let Some(line) = line {
            return (dx, cached.block_offsets[slot] + line.top, line.height);
        }
    }

    let leading = paragraph.get_rects_for_range(
        offset..offset + 1,
        RectHeightStyle::Max,
        RectWidthStyle::Tight,
    );
    if let Some(tb) = leading.first() {
        let r = tb.rect;
        return (r.left + dx, r.top + dy, r.height());
    }

    if offset > 0 {
        let trailing = paragraph.get_rects_for_range(
            offset - 1..offset,
            RectHeightStyle::Max,
            RectWidthStyle::Tight,
        );
        if let Some(tb) = trailing.first() {
            let r = tb.rect;
            return (r.right + dx, r.top + dy, r.height());
        }
    }

    // Empty paragraph (no glyphs): caret at the paragraph origin with the line's
    // nominal height (font metrics), falling back to the paragraph's own height.
    let h = paragraph
        .get_line_metrics_at(0)
        .map(|m| m.height as f32)
        .unwrap_or_else(|| paragraph.height());
    match line {
        Some(line) => (dx, cached.block_offsets[slot] + line.top, line.height),
        None => (dx, dy, h),
    }
}

/// range (node-level PM `from..to`) → selection rects, one per visible line
/// touched, node-local PAINT coords (`(x, y, w, h)`; the caller adds `v_offset`).
///
/// Normalizes `from`/`to`, then for each paragraph the range overlaps, intersects
/// the range with the paragraph's PM span, maps both ends to painted offsets, and
/// asks Skia for the per-line boxes (`RectHeightStyle::Max` → full line-box
/// height, so adjacent lines' selection bands meet). Each box is shifted by the
/// paragraph's `x_origin` + `block_offset`. A collapsed range (`from == to`)
/// returns no rects.
pub fn selection_rects_for(cached: &CachedText, from: u32, to: u32) -> Vec<(f32, f32, f32, f32)> {
    let (lo, hi) = if from <= to { (from, to) } else { (to, from) };
    let mut rects = Vec::new();
    if lo == hi {
        return rects;
    }
    for (slot, range) in cached.pm_ranges.iter().enumerate() {
        let para_start = range.pm_start;
        let para_end = range.pm_start + range.code_unit_len;
        // Intersect [lo, hi) with this paragraph's [para_start, para_end].
        let sel_lo = lo.max(para_start);
        let sel_hi = hi.min(para_end);
        if sel_lo >= sel_hi {
            continue;
        }
        let mut off_lo = match &range.source_to_painted {
            Some(map) => *map.get((sel_lo - para_start) as usize).unwrap_or(&0) as usize,
            None => (sel_lo - para_start) as usize,
        };
        let mut off_hi = match &range.source_to_painted {
            Some(map) => *map
                .get((sel_hi - para_start) as usize)
                .unwrap_or(&range.code_unit_len) as usize,
            None => (sel_hi - para_start) as usize,
        };
        // 9b.8 truncated-tail clamp: an ellipsized paragraph's painted text stops
        // at the last visible line — clamp both ends so a selection reaching into
        // the hidden tail bands to the visible trailing edge, not past the glyphs.
        if let Some(cap) = range.painted_code_unit_len {
            off_lo = off_lo.min(cap as usize);
            off_hi = off_hi.min(cap as usize);
        }
        if off_hi <= off_lo {
            continue;
        }
        let paragraph = &cached.paragraphs[slot];
        let dx = cached.x_origins[slot];
        let dy = cached.block_offsets[slot];
        if let Some(precise) = &cached.fractional_paragraphs[slot] {
            for line in &precise.lines {
                let lo = off_lo.max(line.start);
                let hi = off_hi.min(line.end);
                if hi <= lo {
                    continue;
                }
                for tb in paragraph.get_rects_for_range(
                    lo..hi,
                    RectHeightStyle::Max,
                    RectWidthStyle::Tight,
                ) {
                    let r = tb.rect;
                    rects.push((
                        r.left + dx,
                        r.top + dy + line.translation,
                        r.width(),
                        r.height(),
                    ));
                }
            }
        } else {
            let boxes = paragraph.get_rects_for_range(
                off_lo..off_hi,
                RectHeightStyle::Max,
                RectWidthStyle::Tight,
            );
            for tb in boxes {
                let r = tb.rect;
                rects.push((r.left + dx, r.top + dy, r.width(), r.height()));
            }
        }
    }
    rects
}

/// node-local PAINT point `(x, y)` → nearest node-level PM position. Inverse of
/// `caret_rect_for`: the caller passes a point in the SAME node-local space
/// `caret_rect_for` returns (so it must subtract `v_offset` before calling).
///
/// Picks the paragraph whose block band the y falls in (clamped to the first /
/// last paragraph above / below the stack), subtracts the paragraph's
/// `x_origin` / `block_offset`, asks Skia for the glyph position at that local
/// coordinate (`get_glyph_position_at_coordinate`), then maps the painted offset
/// back to a SOURCE PM position via the inverse of the per-paragraph map (a
/// search, since the source→painted map isn't generally invertible 1:1 for
/// length changes — we pick the source offset whose painted offset is closest at
/// or below the hit). Identity when no transform.
pub fn pm_pos_at_point(cached: &CachedText, x: f32, y: f32) -> u32 {
    if cached.pm_ranges.is_empty() {
        return 0;
    }
    // Choose the paragraph whose [block_offset, block_offset + height) band
    // contains y; clamp to the first if above, the last if below.
    let mut slot = 0usize;
    for i in 0..cached.paragraphs.len() {
        let top = cached.block_offsets[i];
        if y >= top {
            slot = i;
        }
    }
    let paragraph = &cached.paragraphs[slot];
    let local_x = x - cached.x_origins[slot];
    let mut local_y = y - cached.block_offsets[slot];
    if let Some(precise) = &cached.fractional_paragraphs[slot] {
        local_y = precise.original_y(local_y);
    }
    let pos = paragraph.get_glyph_position_at_coordinate(skia_safe::Point::new(local_x, local_y));
    let painted_offset = pos.position.max(0) as usize;
    let range = &cached.pm_ranges[slot];
    let src_offset = match &range.source_to_painted {
        None => painted_offset.min(range.code_unit_len as usize),
        Some(map) => {
            // Find the largest source offset whose painted offset is <= the hit.
            let mut best = 0usize;
            for (src, &painted) in map.iter().enumerate() {
                if (painted as usize) <= painted_offset {
                    best = src;
                } else {
                    break;
                }
            }
            best
        }
    };
    range.pm_start + src_offset as u32
}
