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
/// Ordered lists (decimal / alpha / roman) use `list_level` as the ordinal in
/// v1 — a real per-list sequence counter is a later refinement (FLAGGED): every
/// item at the same nesting level renders the SAME ordinal, so a flat ordered
/// list shows "1." on every row rather than "1." "2." "3.". `+ 1` makes it
/// 1-based for the user-facing numeral.
pub(super) fn list_prefix(para: &TextParagraph) -> Option<String> {
    use ListStyle::*;
    match para.list_style {
        None => Option::None,
        Dot => Some("\u{2022}".into()),    // •
        Dash => Some("\u{2013}".into()),   // –
        Circle => Some("\u{25CB}".into()), // ○
        Decimal => Some(format!("{}.", para.list_level as u32 + 1)),
        LowerAlpha => Some(format!("{}.", to_alpha(para.list_level as u32, false))),
        UpperAlpha => Some(format!("{}.", to_alpha(para.list_level as u32, true))),
        LowerRoman => Some(format!("{}.", to_roman(para.list_level as u32 + 1, false))),
        UpperRoman => Some(format!("{}.", to_roman(para.list_level as u32 + 1, true))),
    }
}

/// Spreadsheet-style alphabetic ordinal: 0→"a", 25→"z", 26→"aa", 27→"ab", … —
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

// Unit tests for the file-private `to_alpha` / `to_roman`. Inline (child of
// `lists`) so `use super::*` reaches them; self-contained (u32 → String, no fonts).
#[cfg(test)]
mod tests {
    use super::*;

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
}
