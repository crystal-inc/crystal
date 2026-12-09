//! Font embedding for the vector-PDF emitter (Phase-5 Task 5.4). Turns a
//! laid-out run's Skia `Typeface` into a krilla `Font` whose glyph program is
//! SUBSET-EMBEDDED into the PDF — the upgrade from Task 5.3's filled glyph
//! OUTLINES (smaller output + selectable/searchable text).
//!
//! Where the bytes come from: the run's OWN typeface. Skia exposes every sfnt
//! table of the exact face that shaped the run (`read_table_tags` +
//! `copy_table_data`), so we reassemble a valid sfnt from them. This is robust
//! across the whole fallback chain — Inter, Noto CJK, the emoji face — because
//! the glyph ids the layout produced index into precisely those tables. For the
//! bundled VARIABLE Inter (one file instanced per weight via the `wght` axis at
//! layout time), the reassembled sfnt is the variable font AND we read back the
//! run's applied variation position (`variation_design_position`) so krilla
//! instances the correct weight — a bold run embeds bold outlines, not the
//! default-master regular.
//!
//! Every face is embedded whatever its OS/2 `fsType` says: honouring a font's
//! license, embedding restrictions included, is up to the user who exports with
//! it, as in other design tools.
//!
//! HONEST failure (never a silent outline substitution while claiming an
//! embedded font): a face whose sfnt tables can't be read or krilla can't parse
//! is a typed hard error, which the emitter maps to a `PdfExportError` that
//! aborts the export rather than falling back to outlines behind the user's back.

use std::collections::HashMap;

use krilla::text::{Font as KFont, Tag};
use krilla::Data;

use skia_safe::typeface::{FontTableTag, TypefaceId};
use skia_safe::Typeface;

/// Why a face could not be embedded. Each maps to a stable, honest hard-error
/// reason — the export fails loudly rather than substituting outlines.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FontEmbedError {
    /// The typeface's raw sfnt bytes could not be reconstructed (no readable
    /// tables — e.g. a synthetic / system face with no outline program).
    BytesUnavailable,
    /// krilla could not parse the reconstructed sfnt into an embeddable font.
    FontParseFailed,
}

impl FontEmbedError {
    /// A stable `&'static str` reason, carried into the emitter's typed hard
    /// error so the failure is descriptive and never silent.
    pub fn reason(self) -> &'static str {
        match self {
            FontEmbedError::BytesUnavailable => "font-bytes-unavailable",
            FontEmbedError::FontParseFailed => "font-parse-failed",
        }
    }
}

/// Resolve the krilla `Font` to embed for a laid-out run's `typeface`, or a typed
/// reason the face cannot be embedded. A seam (mirrors `PdfImageResolver`) so the
/// emitter never hard-codes the byte source AND the hard-error paths are testable
/// without needing a real restricted / broken font on disk.
pub trait PdfFontEmbedder {
    fn embed(&mut self, typeface: &Typeface) -> Result<KFont, FontEmbedError>;
}

/// Production embedder: reconstructs the sfnt from the run's own Skia typeface
/// and hands krilla the bytes + the run's variation position. Caches per
/// `TypefaceId` so a face recurring across runs / nodes is reassembled once (the
/// krilla `Font` is `Arc`-backed, so a cache hit is a cheap clone).
#[derive(Default)]
pub struct SkiaTypefaceEmbedder {
    cache: HashMap<TypefaceId, Result<KFont, FontEmbedError>>,
}

impl SkiaTypefaceEmbedder {
    pub fn new() -> Self {
        Self::default()
    }
}

impl PdfFontEmbedder for SkiaTypefaceEmbedder {
    fn embed(&mut self, typeface: &Typeface) -> Result<KFont, FontEmbedError> {
        let key = typeface.unique_id();
        if let Some(cached) = self.cache.get(&key) {
            return cached.clone();
        }
        let result = build_krilla_font(typeface);
        self.cache.insert(key, result.clone());
        result
    }
}

/// Build an embeddable krilla `Font` from a Skia typeface: reassemble the sfnt,
/// then instance it at the run's variation position. Every failure is a typed
/// `FontEmbedError`.
fn build_krilla_font(tf: &Typeface) -> Result<KFont, FontEmbedError> {
    let sfnt = reconstruct_sfnt(tf).ok_or(FontEmbedError::BytesUnavailable)?;
    let coords = variation_coords(tf);
    let data = Data::from(sfnt);
    KFont::new_variable(data, 0, &coords).ok_or(FontEmbedError::FontParseFailed)
}

/// The `wght` (and any other) variation axis position the layout instanced this
/// typeface at, mapped to krilla `(Tag, value)` pairs. Empty for a non-variable
/// face (krilla then embeds it as-is). This is what makes a bold Inter run embed
/// bold outlines off the single bundled variable file.
fn variation_coords(tf: &Typeface) -> Vec<(Tag, f32)> {
    tf.variation_design_position()
        .unwrap_or_default()
        .into_iter()
        .map(|c| (Tag::new(&(*c.axis).to_be_bytes()), c.value))
        .collect()
}

/// Reassemble a valid sfnt (`Vec<u8>`) from every table of `tf`. Writes the offset
/// table, then a tag-sorted directory, then 4-byte-aligned table data, per the
/// OpenType spec, so krilla's parser (skrifa `FontRef`) reads it back. `None` when
/// the typeface exposes no tables (nothing to embed).
pub fn reconstruct_sfnt(tf: &Typeface) -> Option<Vec<u8>> {
    let tags = tf.read_table_tags()?;
    if tags.is_empty() {
        return None;
    }
    let mut tables: Vec<(FontTableTag, Vec<u8>)> = Vec::with_capacity(tags.len());
    for &tag in &tags {
        let data = tf.copy_table_data(tag)?;
        tables.push((tag, data.as_bytes().to_vec()));
    }
    // Directory MUST be ascending by tag — skrifa binary-searches it.
    tables.sort_by_key(|(tag, _)| *tag);

    let num = tables.len() as u16;
    // `CFF `-outline fonts wear the 'OTTO' sfnt version; TrueType/variable ('glyf')
    // wear 0x00010000.
    let cff_tag = u32::from_be_bytes(*b"CFF ");
    let sfnt_version: u32 = if tables.iter().any(|(t, _)| *t == cff_tag) {
        0x4F54_544F // 'OTTO'
    } else {
        0x0001_0000
    };

    // Binary-search hint fields (searchRange / entrySelector / rangeShift).
    let mut entry_selector = 0u16;
    let mut max_pow2 = 1u16;
    while max_pow2.saturating_mul(2) <= num {
        max_pow2 *= 2;
        entry_selector += 1;
    }
    let search_range = max_pow2 * 16;
    let range_shift = num * 16 - search_range;

    let dir_size = 12 + 16 * tables.len();
    let mut directory = Vec::with_capacity(16 * tables.len());
    let mut blob: Vec<u8> = Vec::new();
    for (tag, data) in &tables {
        let offset = (dir_size + blob.len()) as u32;
        directory.extend_from_slice(&tag.to_be_bytes());
        directory.extend_from_slice(&table_checksum(data).to_be_bytes());
        directory.extend_from_slice(&offset.to_be_bytes());
        directory.extend_from_slice(&(data.len() as u32).to_be_bytes());
        blob.extend_from_slice(data);
        while !blob.len().is_multiple_of(4) {
            blob.push(0);
        }
    }

    let mut out = Vec::with_capacity(dir_size + blob.len());
    out.extend_from_slice(&sfnt_version.to_be_bytes());
    out.extend_from_slice(&num.to_be_bytes());
    out.extend_from_slice(&search_range.to_be_bytes());
    out.extend_from_slice(&entry_selector.to_be_bytes());
    out.extend_from_slice(&range_shift.to_be_bytes());
    out.extend_from_slice(&directory);
    out.extend_from_slice(&blob);
    Some(out)
}

/// The standard sfnt table checksum: the wrapping sum of the table's big-endian
/// u32 words, zero-padded to a 4-byte boundary. (Parsers that don't validate
/// checksums ignore this, but a correct value keeps the sfnt well-formed.)
fn table_checksum(data: &[u8]) -> u32 {
    let mut sum: u32 = 0;
    let mut chunks = data.chunks_exact(4);
    for c in &mut chunks {
        sum = sum.wrapping_add(u32::from_be_bytes([c[0], c[1], c[2], c[3]]));
    }
    let rem = chunks.remainder();
    if !rem.is_empty() {
        let mut last = [0u8; 4];
        last[..rem.len()].copy_from_slice(rem);
        sum = sum.wrapping_add(u32::from_be_bytes(last));
    }
    sum
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::fonts::FontStore;

    /// Bundled Inter reassembles into a parseable sfnt, and krilla accepts it — the
    /// end-to-end proof that the run's own typeface yields embeddable bytes.
    #[test]
    fn bundled_inter_reconstructs_into_an_embeddable_font() {
        let store = FontStore::with_bundled();
        let tf = store.inter_typeface().expect("bundled Inter typeface");

        let sfnt = reconstruct_sfnt(tf).expect("reconstruct sfnt");
        // A real sfnt: version 0x00010000 (TrueType) + a plausible table count.
        assert!(sfnt.len() > 4);
        assert_eq!(
            &sfnt[0..4],
            &0x0001_0000u32.to_be_bytes(),
            "TrueType sfnt version"
        );
        let num_tables = u16::from_be_bytes([sfnt[4], sfnt[5]]);
        assert!(num_tables > 4, "Inter has many tables, got {num_tables}");

        // krilla parses it back (the whole point — bytes → embeddable Font).
        assert!(
            KFont::new(Data::from(sfnt), 0).is_some(),
            "krilla must parse the reconstructed Inter sfnt"
        );
    }

    /// The production embedder returns an embeddable font for Inter AND caches it.
    #[test]
    fn embedder_embeds_inter_and_caches() {
        let store = FontStore::with_bundled();
        let tf = store.inter_typeface().expect("bundled Inter typeface");
        let mut embedder = SkiaTypefaceEmbedder::new();

        assert!(embedder.embed(tf).is_ok(), "Inter embeds");
        // Second call hits the cache (same TypefaceId) and stays Ok.
        assert!(embedder.embed(tf).is_ok(), "cached embed still ok");
        assert_eq!(
            embedder.cache.len(),
            1,
            "one face cached, not re-reassembled"
        );
    }

    /// A face whose OS/2 `fsType` is "Restricted License embedding" (0x0002)
    /// still embeds: the export does not refuse it.
    #[test]
    fn restricted_license_face_still_embeds() {
        let mut bytes = crate::text::fonts::BUNDLED_INTER.to_vec();
        let os2 = table_offset(&bytes, b"OS/2").expect("Inter has an OS/2 table");
        bytes[os2 + 8..os2 + 10].copy_from_slice(&0x0002u16.to_be_bytes());
        let tf = skia_safe::FontMgr::new()
            .new_from_data(&bytes, None)
            .expect("restricted Inter decodes");

        assert!(SkiaTypefaceEmbedder::new().embed(&tf).is_ok());
    }

    /// The byte offset of `tag`'s table in an sfnt.
    fn table_offset(sfnt: &[u8], tag: &[u8; 4]) -> Option<usize> {
        let tables = u16::from_be_bytes([sfnt[4], sfnt[5]]) as usize;
        (0..tables).find_map(|i| {
            let record = 12 + i * 16;
            (&sfnt[record..record + 4] == tag).then(|| {
                u32::from_be_bytes(sfnt[record + 8..record + 12].try_into().unwrap()) as usize
            })
        })
    }
}
