//! List markers: indent gutter, marker string (bullet / decimal / alpha / roman),
//! and the ordinal formatters.

use crate::scene::paint_data::ListStyle;
use crate::text::doc::TextParagraph;

/// Indent of a paragraph's body text past the node origin: 0 when it's not a
/// list, else a fixed gutter per nesting level (24px × (level + 1)) so deeper
/// list levels step further right. The marker sits inside this gutter.
#[inline]
pub(super) fn list_indent(para: &TextParagraph) -> f32 {
    if matches!(para.list_style, ListStyle::None) {
        0.0
    } else {
        24.0 * (para.list_level as f32 + 1.0)
    }
}

/// The marker string for a list paragraph, or `None` when it isn't a list.
/// `item_index` is the paragraph's 0-based position within its own consecutive
/// list run (see `compute_list_item_indices`): NOT the nesting level; `+ 1`
/// makes it 1-based for the user-facing numeral.
pub(super) fn list_prefix(para: &TextParagraph, item_index: u32) -> Option<String> {
    use ListStyle::*;
    match para.list_style {
        None => Option::None,
        Dot => Some("\u{2022}".into()),    // •
        Dash => Some("\u{2013}".into()),   // –
        Circle => Some("\u{25CB}".into()), // ○
        Decimal => Some(format!("{}.", item_index + 1)),
        LowerAlpha => Some(format!("{}.", to_alpha(item_index, false))),
        UpperAlpha => Some(format!("{}.", to_alpha(item_index, true))),
        LowerRoman => Some(format!("{}.", to_roman(item_index + 1, false))),
        UpperRoman => Some(format!("{}.", to_roman(item_index + 1, true))),
    }
}

/// P0 #11 fix: the per-paragraph 0-based ORDINAL within its own consecutive
/// list run, the TS `computeListInfo.itemIndex` equivalent (`siblings.
/// indexOf(parentListItem)`), reconstructed here from the FLAT wire paragraph
/// sequence (the wire has no list-node tree, only per-paragraph `list_style` +
/// `list_level`; document order is preserved 1:1 with the source PM doc, same
/// as `collectParagraphs` walks it TS-side).
///
/// A stack of "open list runs" (one per currently-nested level), each tracking
/// the next ordinal to hand out. Walking paragraphs in order:
///   * a NON-list paragraph closes every open run (a PM list can't skip over a
///     non-list sibling, so the next list-style paragraph is necessarily a
///     NEW, separately-numbered list: the "restart after interruption" case);
///   * a list paragraph whose level is DEEPER than the stack top opens a new
///     nested run (its own counter, starting at 0): the sub-list case;
///   * a list paragraph returning to a SHALLOWER (or equal) level closes every
///     deeper run first; if the run left on top is the SAME level AND SAME
///     `list_style`, it's a continuation (the outer list resumes counting:
///     the nested-then-return case); otherwise (empty stack, or a style change
///     at the same level: two PM list nodes can't share a level with
///     different styles) it starts a fresh run at 0.
///
/// Returned `Vec` is 1:1 with `paragraphs`; entries for non-list paragraphs
/// are unused placeholders (`list_prefix` returns `None` for them regardless).
#[cfg(not(feature = "blood"))]
pub(super) fn compute_list_item_indices(paragraphs: &[TextParagraph]) -> Vec<u32> {
    struct OpenRun {
        level: u16,
        style: ListStyle,
        next: u32,
    }
    let mut stack: Vec<OpenRun> = Vec::new();
    let mut out = Vec::with_capacity(paragraphs.len());

    for para in paragraphs {
        if matches!(para.list_style, ListStyle::None) {
            stack.clear();
            out.push(0);
            continue;
        }
        let level = para.list_level;
        let style = para.list_style;
        // Close every run deeper than `level`, and a same-level run whose
        // style no longer matches (a style change forces a new PM list node).
        while let Some(top) = stack.last() {
            if top.level > level || (top.level == level && top.style != style) {
                stack.pop();
            } else {
                break;
            }
        }
        let item_index = match stack.last_mut() {
            Some(top) if top.level == level => {
                let idx = top.next;
                top.next += 1;
                idx
            }
            _ => {
                stack.push(OpenRun {
                    level,
                    style,
                    next: 1,
                });
                0
            }
        };
        out.push(item_index);
    }
    out
}

#[cfg(feature = "blood")]
#[repr(C)]
struct ListParagraph {
    level: u16,
    style: u8,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_res_list_ordinals(
        paragraphs: *const ListParagraph,
        paragraphs_len: usize,
        ordinals: *mut u32,
        ordinals_len: usize,
    );
}

#[cfg(feature = "blood")]
pub(super) fn compute_list_item_indices(paragraphs: &[TextParagraph]) -> Vec<u32> {
    let inputs: Vec<_> = paragraphs
        .iter()
        .map(|para| ListParagraph {
            level: para.list_level,
            style: para.list_style.to_byte(),
        })
        .collect();
    let mut ordinals = vec![0; inputs.len()];
    crate::blood::checked(|| unsafe {
        crystal_res_list_ordinals(
            inputs.as_ptr(),
            inputs.len(),
            ordinals.as_mut_ptr(),
            ordinals.len(),
        )
    });
    ordinals
}

/// Spreadsheet-style alphabetic ordinal: 0→"a", 25→"z", 26→"aa", 27→"ab", …;
/// bijective base-26 (there is no "leading zero", so 26 rolls to "aa" not "ba").
/// `upper` selects the A–Z alphabet.
fn to_alpha(n: u32, upper: bool) -> String {
    let base = if upper { b'A' } else { b'a' };
    let mut n = n;
    let mut bytes = Vec::new();
    loop {
        bytes.push(base + (n % 26) as u8);
        if n < 26 {
            break;
        }
        n = n / 26 - 1;
    }
    bytes.reverse();
    String::from_utf8(bytes).expect("ascii alphabet")
}

/// Standard Roman numerals for `n >= 1` (subtractive form: 4→iv, 9→ix, 40→xl).
/// `n == 0` returns the empty string (no Roman zero). `upper` selects I/V/X/…
fn to_roman(n: u32, upper: bool) -> String {
    const TABLE: [(u32, &str); 13] = [
        (1000, "m"),
        (900, "cm"),
        (500, "d"),
        (400, "cd"),
        (100, "c"),
        (90, "xc"),
        (50, "l"),
        (40, "xl"),
        (10, "x"),
        (9, "ix"),
        (5, "v"),
        (4, "iv"),
        (1, "i"),
    ];
    let mut n = n;
    let mut out = String::new();
    for &(value, sym) in &TABLE {
        while n >= value {
            out.push_str(sym);
            n -= value;
        }
    }
    if upper {
        out.to_uppercase()
    } else {
        out
    }
}

// Unit tests for the file-private `to_alpha` / `to_roman` / `compute_list_item_indices`.
// Inline (child of `lists`) so `use super::*` reaches them; self-contained
// (pure TextParagraph → Vec<u32> / String, no fonts, no GPU).
#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::TextAlign;

    #[test]
    fn to_alpha_is_bijective_base26() {
        assert_eq!(to_alpha(0, false), "a");
        assert_eq!(to_alpha(1, false), "b");
        assert_eq!(to_alpha(25, false), "z");
        assert_eq!(to_alpha(26, false), "aa");
        assert_eq!(to_alpha(27, false), "ab");
        assert_eq!(to_alpha(0, true), "A");
        assert_eq!(to_alpha(26, true), "AA");
    }

    #[test]
    fn to_roman_uses_subtractive_form() {
        assert_eq!(to_roman(1, false), "i");
        assert_eq!(to_roman(4, false), "iv");
        assert_eq!(to_roman(9, false), "ix");
        assert_eq!(to_roman(40, false), "xl");
        assert_eq!(to_roman(49, false), "xlix");
        assert_eq!(to_roman(1994, false), "mcmxciv");
        assert_eq!(to_roman(4, true), "IV");
        assert_eq!(to_roman(0, false), "");
    }

    /// Minimal `TextParagraph` builder for the numbering tests: `spans` is
    /// irrelevant to `compute_list_item_indices` / `list_prefix`, so it's
    /// always empty.
    fn para(list_style: ListStyle, list_level: u16) -> TextParagraph {
        TextParagraph {
            align: TextAlign::default(),
            list_style,
            paragraph_spacing: 0.0,
            paragraph_indent: 0.0,
            list_level,
            wrap_strategy: Default::default(),
            spans: vec![],
        }
    }

    #[test]
    fn three_flat_ordered_items_number_sequentially() {
        // P0 #11: a flat 3-item ordered list must number "1. 2. 3.", not
        // "1. 1. 1." (the pre-fix bug: every item at the same nesting level
        // rendered the same ordinal because the ordinal source was
        // `list_level`, not a per-list item counter).
        let paragraphs = vec![
            para(ListStyle::Decimal, 0),
            para(ListStyle::Decimal, 0),
            para(ListStyle::Decimal, 0),
        ];
        let indices = compute_list_item_indices(&paragraphs);
        assert_eq!(indices, vec![0, 1, 2]);
        let prefixes: Vec<_> = paragraphs
            .iter()
            .zip(&indices)
            .map(|(p, &i)| list_prefix(p, i).unwrap())
            .collect();
        assert_eq!(prefixes, vec!["1.", "2.", "3."]);
    }

    #[test]
    fn nested_sublist_gets_its_own_counter_and_outer_list_resumes_after_it() {
        // Item 1, Item 2, [nested Sub A, Sub B at level 1], Item 3; mirrors
        // the TS `computeListInfo` tree semantics: Item 3 is a sibling of
        // Item 1/2 in the SAME outer list (the sub-list is nested INSIDE
        // Item 2's list_item, not a sibling), so it must continue as "3.",
        // and the nested sub-list starts its own counter at "1.".
        let paragraphs = vec![
            para(ListStyle::Decimal, 0), // Item 1
            para(ListStyle::Decimal, 0), // Item 2
            para(ListStyle::Decimal, 1), // Sub A (nested)
            para(ListStyle::Decimal, 1), // Sub B (nested)
            para(ListStyle::Decimal, 0), // Item 3 (back to outer level)
        ];
        let indices = compute_list_item_indices(&paragraphs);
        assert_eq!(indices, vec![0, 1, 0, 1, 2]);
        let prefix = |i: usize| list_prefix(&paragraphs[i], indices[i]).unwrap();
        assert_eq!(prefix(0), "1.");
        assert_eq!(prefix(1), "2.");
        assert_eq!(prefix(2), "1."); // Sub A: own counter
        assert_eq!(prefix(3), "2."); // Sub B
        assert_eq!(prefix(4), "3."); // Item 3: outer counter resumed, not restarted
    }

    #[test]
    fn non_list_paragraph_breaks_the_list_and_restarts_numbering() {
        // A plain paragraph between two ordered lists means two SEPARATE PM
        // list nodes (a PM list can't skip over a non-list sibling), so the
        // second list restarts at "1.", it does not continue "3.".
        let paragraphs = vec![
            para(ListStyle::Decimal, 0), // Item 1
            para(ListStyle::Decimal, 0), // Item 2
            para(ListStyle::None, 0),    // interrupting plain paragraph
            para(ListStyle::Decimal, 0), // Item 1 of a NEW list
        ];
        let indices = compute_list_item_indices(&paragraphs);
        assert_eq!(indices[0], 0);
        assert_eq!(indices[1], 1);
        assert_eq!(indices[3], 0); // restarted, not 2
        assert_eq!(list_prefix(&paragraphs[3], indices[3]).unwrap(), "1.");
    }
}
