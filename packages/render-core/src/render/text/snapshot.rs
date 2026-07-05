//! The wire layout snapshot (9b.8): a versioned little-endian buffer the TS
//! `decodeLayoutSnapshot` reads into a `LayoutResult` for the caret/selection
//! mappers (per-line geometry + per-run glyph advances + source text).

use skia_safe::textlayout::{RectHeightStyle, RectWidthStyle};

use crate::text::doc::TextData;

use super::textcase::run_source_to_painted_map;
use super::CachedText;

/// Wire version of the layout snapshot (9b.8). Bumped from the implicit v1
/// (header-less) format when the per-run GLYPH-COMPLETE fields landed —
/// `decodeLayoutSnapshot` reads this byte first and fails fast on a mismatch, so
/// the Rust serializer and the TS decoder can never silently drift.
pub const LAYOUT_SNAPSHOT_VERSION: u8 = 2;

/// Serialize a GLYPH-COMPLETE layout snapshot for the read-back (9b.8). The
/// format is a versioned little-endian binary buffer `decodeLayoutSnapshot`
/// decodes into a TS `LayoutResult` for the caret/selection mappers. Beyond the
/// per-line geometry + per-run PM spans of v1, each run now carries the
/// glyph-level fields the mappers index BETWEEN glyphs:
///   * `glyphAdvances`  — cumulative trailing-edge x of each SOURCE code unit,
///     RUN-LOCAL (relative to the run's own left edge), so
///     `mapPMPosToLayout`/`screenPosToPMPos` position the caret mid-word, not
///     just at run boundaries.
///   * `graphemeToSourceCodeUnit` — the source code-unit offset of each step
///     (one step per source code unit → `[0, 1, 2, …]` run-local), so the caret
///     math indexes advances by source offset.
///   * `sourceText` — the run's slice of the SOURCE PM text (pre-textCase), for
///     `expandSelectionToWord`'s word-boundary scan.
///
/// One STEP per SOURCE code unit (not per grapheme): the TS helpers only require
/// `graphemeToSourceCodeUnit[i]` paired with `glyphAdvances[i]`, and per-code-unit
/// steps give the same caret precision while sidestepping a Rust grapheme
/// segmenter (and any drift from the TS `Intl.Segmenter`-based boundaries). An
/// astral source char's interior code unit maps to the cluster's painted edge
/// (its rect == the whole cluster's), so the caret never lands mid-surrogate.
///
/// Layout (all values little-endian; f32 are IEEE-754; strings are UTF-8):
/// ```text
///   u8   version (= LAYOUT_SNAPSHOT_VERSION)
///   u32  line_count
///   repeat line_count:
///     f32  block_start   (paragraph top, node-local; v_offset NOT folded in)
///     f32  baseline      (paragraph-local first-line baseline + block_start)
///     f32  height        (paragraph block height)
///     f32  x_origin      (paragraph inline origin: indent + list gutter)
///     u32  pm_start      (PM position of the paragraph's first code unit)
///     u32  pm_end        (PM position one past the paragraph's last code unit)
///     u32  run_count
///     repeat run_count:
///       u32  run_pm_start  (PM position of the run's first source code unit)
///       u32  run_pm_end    (PM position one past the run's last source code unit)
///       f32  x_offset      (run inline offset within the line, paragraph-local)
///       f32  width         (run measured inline advance, painted)
///       u32  source_text_len (UTF-8 byte length of `source_text`)
///       u8[source_text_len]  source_text bytes (pre-textCase run slice)
///       u32  step_count    (= source code-unit count of the run)
///       repeat step_count:
///         u32  source_code_unit  (run-local source offset of this step: 0,1,2,…)
///         f32  advance           (cumulative trailing-edge x, RUN-LOCAL)
/// ```
///
/// v1 SIMPLIFICATION (unchanged): ONE "line" per cached PARAGRAPH (not per
/// wrapped visual line). Per-paragraph runs are taken from the SOURCE spans
/// (their PM spans + measured widths), so a run's `x_offset`/`width` are the
/// painted run extents from `get_rects_for_range` over its painted code-unit
/// span.
pub fn serialize_layout_snapshot(cached: &CachedText, source: &TextData) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.push(LAYOUT_SNAPSHOT_VERSION);
    let line_count = cached.paragraphs.len() as u32;
    buf.extend_from_slice(&line_count.to_le_bytes());
    for slot in 0..cached.paragraphs.len() {
        let paragraph = &cached.paragraphs[slot];
        let range = &cached.pm_ranges[slot];
        let block_start = cached.block_offsets[slot];
        let baseline_local = paragraph
            .get_line_metrics_at(0)
            .map(|m| m.baseline as f32)
            .unwrap_or(0.0);
        let height = paragraph.height();
        buf.extend_from_slice(&block_start.to_le_bytes());
        buf.extend_from_slice(&(block_start + baseline_local).to_le_bytes());
        buf.extend_from_slice(&height.to_le_bytes());
        buf.extend_from_slice(&cached.x_origins[slot].to_le_bytes());
        buf.extend_from_slice(&range.pm_start.to_le_bytes());
        buf.extend_from_slice(&(range.pm_start + range.code_unit_len).to_le_bytes());

        // Per-run PM spans + painted extents. The source paragraph aligned to
        // this slot is the cache-slot index (truncation only drops trailing
        // paragraphs, so slots line up 1:1 with the leading source paragraphs).
        let spans = source.paragraphs.get(slot).map(|p| &p.spans);
        let runs = spans.map(|s| s.as_slice()).unwrap_or(&[]);
        buf.extend_from_slice(&(runs.len() as u32).to_le_bytes());
        // Track the running painted code-unit cursor so each run's painted span
        // is measured against the laid-out paragraph.
        let mut painted_cursor = 0usize;
        for span in runs {
            let src_cu = span.text.encode_utf16().count();
            // The painted text + source→painted code-unit map for THIS run. The
            // map (`map[src_cu] = painted_cu`, length src_cu + 1) is run-local; it
            // lets us query the painted rect for any source-code-unit prefix even
            // when textCase changed length ('ß' → "SS").
            let (painted, run_map) = run_source_to_painted_map(&span.text, span.text_case);
            let painted_cu = painted.encode_utf16().count();
            let run_pm_start = span.pm_start;
            let run_pm_end = span.pm_start + src_cu as u32;
            // Painted extent of this run from the laid-out paragraph; `run_left`
            // anchors the RUN-LOCAL glyph advances.
            let (x_offset, width, run_left) = if painted_cu > 0 {
                let boxes = paragraph.get_rects_for_range(
                    painted_cursor..painted_cursor + painted_cu,
                    RectHeightStyle::Max,
                    RectWidthStyle::Tight,
                );
                match (boxes.first(), boxes.last()) {
                    (Some(first), Some(last)) => (
                        first.rect.left,
                        last.rect.right - first.rect.left,
                        first.rect.left,
                    ),
                    _ => (0.0, 0.0, 0.0),
                }
            } else {
                (0.0, 0.0, 0.0)
            };
            buf.extend_from_slice(&run_pm_start.to_le_bytes());
            buf.extend_from_slice(&run_pm_end.to_le_bytes());
            buf.extend_from_slice(&x_offset.to_le_bytes());
            buf.extend_from_slice(&width.to_le_bytes());

            // sourceText (pre-textCase) for the word-boundary scan.
            let src_bytes = span.text.as_bytes();
            buf.extend_from_slice(&(src_bytes.len() as u32).to_le_bytes());
            buf.extend_from_slice(src_bytes);

            // One step per SOURCE code unit: its run-local source offset + the
            // cumulative trailing-edge x of the painted glyphs it produced. The
            // step's painted prefix end is `run_map[src_cu + 1]`; query the rect
            // of `[painted_cursor, painted_cursor + that)` and take its right edge
            // minus `run_left` for a run-local advance.
            buf.extend_from_slice(&(src_cu as u32).to_le_bytes());
            for i in 0..src_cu {
                let painted_prefix = run_map.get(i + 1).copied().unwrap_or(painted_cu as u32) as usize;
                let advance = if painted_prefix > 0 {
                    let boxes = paragraph.get_rects_for_range(
                        painted_cursor..painted_cursor + painted_prefix,
                        RectHeightStyle::Max,
                        RectWidthStyle::Tight,
                    );
                    boxes.last().map(|b| b.rect.right - run_left).unwrap_or(0.0)
                } else {
                    0.0
                };
                buf.extend_from_slice(&(i as u32).to_le_bytes());
                buf.extend_from_slice(&advance.to_le_bytes());
            }

            painted_cursor += painted_cu;
        }
    }
    buf
}
