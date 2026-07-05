//! Text-case transforms (upper/lower/title) + the source↔painted code-unit maps
//! the caret read-back needs when a transform changes length ('ß' → "SS"), plus
//! the per-paragraph PM range.

use crate::scene::paint_data::TextCase;
use crate::text::doc::TextParagraph;

use super::ParagraphPmRange;

/// Build the PM range + (when textCase changes length) the source→painted
/// code-unit map for one paragraph (C.1). The paragraph's PM start is its first
/// span's `pm_start`; its source length is the sum of its spans' UTF-16 lengths
/// (the wire `pmStart` accumulates `text.length`, which is JS UTF-16 code units).
///
/// The painted text that `get_rects_for_range` indexes over is each span's text
/// run through `apply_text_case`. When EVERY span is length-preserving (no
/// transform, or LOWER/SmallCaps which never change length here), the source and
/// painted code-unit spaces coincide → `source_to_painted = None` (identity). If
/// ANY span transforms length, we accumulate a per-source-code-unit map: for each
/// span we walk its char→source-char map (from `apply_text_case`), converting to
/// code-unit granularity by counting the painted UTF-16 units each output char
/// contributes, and recording the painted offset at each source code-unit
/// boundary. The map has `code_unit_len + 1` entries so the trailing caret
/// position (one past the last code unit) maps to the painted end.
pub(super) fn build_pm_range(para: &TextParagraph) -> ParagraphPmRange {
    let pm_start = para.spans.first().map(|s| s.pm_start).unwrap_or(0);
    let code_unit_len: u32 = para
        .spans
        .iter()
        .map(|s| s.text.encode_utf16().count() as u32)
        .sum();

    // Fast path: no span changes length → identity mapping.
    let any_length_change = para.spans.iter().any(|s| {
        let (painted, _) = apply_text_case(&s.text, s.text_case);
        painted.encode_utf16().count() != s.text.encode_utf16().count()
    });
    if !any_length_change {
        return ParagraphPmRange {
            pm_start,
            code_unit_len,
            source_to_painted: None,
            painted_code_unit_len: None,
        };
    }

    // Slow path: build a code-unit-granular source→painted map across all spans.
    // `map[src_cu] = painted_cu`. We append per span, carrying running source +
    // painted code-unit cursors so the per-span offsets compose into the
    // paragraph-wide coordinate the read-back uses.
    let mut map: Vec<u32> = Vec::with_capacity(code_unit_len as usize + 1);
    let mut src_base = 0u32; // source code units consumed by earlier spans
    let mut painted_base = 0u32; // painted code units produced by earlier spans
    for span in &para.spans {
        let (painted, char_map) = apply_text_case(&span.text, span.text_case);
        // Painted code units contributed by each painted CHAR (1 or 2 for an
        // astral char), paired with the source CHAR index it derived from.
        let mut painted_cu_for_src_char: Vec<(usize, u32)> = Vec::new();
        for (out_char_idx, ch) in painted.chars().enumerate() {
            let src_char = char_map[out_char_idx];
            painted_cu_for_src_char.push((src_char as usize, ch.len_utf16() as u32));
        }
        // For each SOURCE code-unit boundary in this span, the painted offset is
        // painted_base + (painted code units of all painted chars whose source
        // char index lies strictly before the source char this code unit starts).
        // We walk source chars, emitting one map entry per source CODE UNIT.
        let mut painted_cursor = painted_base;
        for (src_char_idx, src_ch) in span.text.chars().enumerate() {
            // Source code-unit boundary at the START of this source char.
            map.push(painted_cursor);
            // A 2-code-unit source char (astral) needs an interior boundary too;
            // map it to the same painted cursor (the transform operates per char,
            // so an astral source char's interior code unit has no distinct
            // painted position — caret lands at the char start).
            for _extra in 1..src_ch.len_utf16() {
                map.push(painted_cursor);
            }
            // Advance the painted cursor past every painted char derived from
            // THIS source char.
            for &(s, cu) in &painted_cu_for_src_char {
                if s == src_char_idx {
                    painted_cursor += cu;
                }
            }
        }
        let span_src_cu = span.text.encode_utf16().count() as u32;
        let span_painted_cu = painted.encode_utf16().count() as u32;
        src_base += span_src_cu;
        painted_base += span_painted_cu;
        let _ = src_base; // kept for clarity; map indexing is positional
    }
    // Trailing caret position (one past the last source code unit) → painted end.
    map.push(painted_base);
    debug_assert_eq!(map.len(), code_unit_len as usize + 1);

    ParagraphPmRange {
        pm_start,
        code_unit_len,
        source_to_painted: Some(map),
        painted_code_unit_len: None,
    }
}
/// Transform a run's source text per `text_case`, returning the transformed
/// string AND a glyph→source-code-unit map (each output char → its source char
/// index), so the caret read-back (C.1) can map painted positions back to PM
/// source positions even when the transform changes length (e.g. 'ß' → "SS"
/// under UPPER). SmallCaps does NOT transform the string (it's an OpenType
/// `smcp` font feature) → identity. Title/Upper/Lower are our own logic.
pub fn apply_text_case(src: &str, case: TextCase) -> (String, Vec<u32>) {
    match case {
        TextCase::None | TextCase::SmallCaps => {
            (src.to_string(), (0..src.chars().count() as u32).collect())
        }
        TextCase::Upper => map_transform(src, |c| c.to_uppercase().collect::<String>()),
        TextCase::Lower => map_transform(src, |c| c.to_lowercase().collect::<String>()),
        TextCase::Title => title_case_with_map(src),
    }
}

/// Build a RUN-LOCAL source-code-unit → painted-code-unit map for one span's
/// text under `case` (9b.8 snapshot enrichment). Returns the painted string plus
/// `map` where `map[src_cu] = painted_cu` (length `src_code_units + 1`, so the
/// trailing offset one past the last source code unit maps to the painted end).
/// Identity when the transform preserves length. Mirrors `build_pm_range`'s
/// per-span accumulation but scoped to a single run (paragraph base offsets are
/// the caller's running `painted_cursor`).
pub(super) fn run_source_to_painted_map(src: &str, case: TextCase) -> (String, Vec<u32>) {
    let (painted, char_map) = apply_text_case(src, case);
    // Painted code units contributed by each painted CHAR, paired with the
    // source CHAR index it derived from.
    let mut painted_cu_for_src_char: Vec<(usize, u32)> = Vec::new();
    for (out_char_idx, ch) in painted.chars().enumerate() {
        let src_char = char_map[out_char_idx];
        painted_cu_for_src_char.push((src_char as usize, ch.len_utf16() as u32));
    }
    let src_cu = src.encode_utf16().count();
    let mut map: Vec<u32> = Vec::with_capacity(src_cu + 1);
    let mut painted_cursor = 0u32;
    for (src_char_idx, src_ch) in src.chars().enumerate() {
        // Source code-unit boundary at the START of this source char.
        map.push(painted_cursor);
        // An astral source char's interior code unit maps to the same painted
        // cursor (the transform operates per char — no distinct painted position).
        for _extra in 1..src_ch.len_utf16() {
            map.push(painted_cursor);
        }
        for &(s, cu) in &painted_cu_for_src_char {
            if s == src_char_idx {
                painted_cursor += cu;
            }
        }
    }
    map.push(painted_cursor); // trailing (one past the last source code unit)
    (painted, map)
}

/// Apply a per-char transform `f` (whose output may be 0+ chars, e.g. 'ß' →
/// "SS") and build the parallel source-index map: every output char records the
/// source char index it derived from.
fn map_transform(src: &str, f: impl Fn(char) -> String) -> (String, Vec<u32>) {
    let mut out = String::new();
    let mut map = Vec::new();
    for (i, ch) in src.chars().enumerate() {
        let t = f(ch);
        for _ in t.chars() {
            map.push(i as u32);
        }
        out.push_str(&t);
    }
    (out, map)
}

/// Title case: uppercase the first letter of each whitespace-delimited word,
/// lowercase the rest — same source-index map mechanics as `map_transform`
/// (one map entry per output char). Word boundary resets on any whitespace.
fn title_case_with_map(src: &str) -> (String, Vec<u32>) {
    let mut out = String::new();
    let mut map = Vec::new();
    let mut at_word_start = true;
    for (i, ch) in src.chars().enumerate() {
        let t = if ch.is_whitespace() {
            at_word_start = true;
            ch.to_string()
        } else if at_word_start {
            at_word_start = false;
            ch.to_uppercase().collect::<String>()
        } else {
            ch.to_lowercase().collect::<String>()
        };
        for _ in t.chars() {
            map.push(i as u32);
        }
        out.push_str(&t);
    }
    (out, map)
}
