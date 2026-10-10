use skia_safe::{
    font_style::{Slant, Weight, Width},
    textlayout::{FontCollection, TypefaceFontProvider},
    Font, FontMgr, FontStyle, Typeface,
};
use std::collections::{HashMap, HashSet};

#[derive(Default)]
struct FamilyFaces {
    canonical: Option<String>,
    secondary: Vec<String>,
}

#[derive(Default)]
struct TextFallbackFamily {
    styles: std::collections::HashMap<(u32, bool), String>,
}

/// Per-font registration flags (is_emoji / is_fallback bits).
#[derive(Default, Clone, Copy)]
pub struct FontFlags {
    pub is_emoji: bool,
    pub is_fallback: bool,
}

#[derive(Clone, Copy)]
pub struct FontFaceStyle {
    pub weight: u32,
    pub italic: bool,
}

impl FontFaceStyle {
    pub const fn new(weight: u32, italic: bool) -> Self {
        Self { weight, italic }
    }
}

impl FontFlags {
    /// The registration channel's flag byte: bit 0 fallback, bit 1 emoji. The
    /// same byte on both host wires, decoded HERE so a second decoder cannot
    /// disagree about which bit means what.
    pub fn from_bits(flags: u8) -> Self {
        Self {
            is_fallback: flags & 0b01 != 0,
            is_emoji: flags & 0b10 != 0,
        }
    }
}

/// THE run→family alias. A text span on the wire carries only a numeric
/// `font_id`, and a face resolves for that span if — and only if — it was
/// registered under the alias this function derives. It is therefore not a
/// formatting detail but the join between the font channel and the scene: a
/// second spelling of it registers faces nothing will ever look up.
///
/// MUST match the TypeScript `fontAlias` in `registerFont.ts`.
pub fn font_family_alias(family_id: u32, weight: u32, style: u8) -> String {
    let slant = if style == 1 { "italic" } else { "normal" };
    format!("{family_id}-{weight}-{slant}")
}

/// The alias one PHYSICAL face is registered under. A logical family may be
/// implemented by several faces (unicode subsets); the canonical face keeps the
/// family's own alias and every other face is suffixed, so registrations never
/// replace each other.
pub fn font_face_alias(family_id: u32, face_id: u32, weight: u32, style: u8) -> String {
    let family = font_family_alias(family_id, weight, style);
    if face_id == family_id {
        family
    } else {
        format!("{family}@{face_id}")
    }
}

/// The font registry. EMSCRIPTEN-SAFE PATTERN:
/// `FontMgr::new()` is used ONLY to decode bytes into a `Typeface`
/// (`new_from_data` works for that even on wasm, where building a font manager
/// from system fonts is impossible and `set_asset_font_manager` is unreliable).
/// The typeface is registered into a `TypefaceFontProvider` under an explicit
/// alias, and the provider is wrapped as the collection's DEFAULT manager. Every
/// font — text, fallback chain, emoji — goes through here; OS family names are
/// never consulted.
pub struct FontStore {
    /// Decode-only manager. Never resolves families; just `new_from_data`.
    decoder: FontMgr,
    provider: TypefaceFontProvider,
    /// Last physical face for each wire alias; Skia providers append rather than replace.
    typefaces: HashMap<String, Typeface>,
    collection: FontCollection,
    /// The one logical text-fallback family, with one alias per registered
    /// weight/slant. Physical unicode-subset faces remain in `family_faces`.
    text_fallback: Option<TextFallbackFamily>,
    /// Every registered alias (drives `uses_family` + tile invalidation).
    aliases: HashSet<String>,
    /// Physical faces that jointly implement one logical family alias.
    family_faces: HashMap<String, FamilyFaces>,
    /// Exact reconstructed-sfnt bytes for each registered physical face. PDF
    /// export uses these sizes to admit text layout before shaping allocates.
    face_table_bytes: std::collections::HashMap<String, usize>,
    /// The single emoji alias, if registered (one emoji font, all platforms).
    emoji_alias: Option<String>,
    /// The bundled Inter regular `Typeface`, kept decoded so single-line label
    /// measurement (`measure_label`, C.2) can build an `SkFont` directly without
    /// re-resolving through the provider. `Some` after `with_bundled`. `Typeface`
    /// is ref-counted, so cloning it out is cheap.
    inter_typeface: Option<Typeface>,
}

impl FontStore {
    pub fn new() -> Self {
        let decoder = FontMgr::new();
        let provider = TypefaceFontProvider::new();
        let mut collection = FontCollection::new();
        collection.set_default_font_manager(FontMgr::from(provider.clone()), None);
        Self {
            decoder,
            provider,
            typefaces: HashMap::new(),
            collection,
            text_fallback: None,
            aliases: HashSet::new(),
            family_faces: HashMap::new(),
            face_table_bytes: HashMap::new(),
            emoji_alias: None,
            inter_typeface: None,
        }
    }

    /// Register a font's bytes under `alias`. Re-registering the same alias
    /// replaces it. Returns true if the typeface decoded.
    pub fn register(&mut self, bytes: &[u8], alias: &str, flags: FontFlags) -> bool {
        self.register_family_face_with_style(
            bytes,
            alias,
            alias,
            true,
            FontFaceStyle::new(400, false),
            flags,
        )
    }

    /// Register one physical face as part of a logical font family. A family may
    /// contain a canonical face plus multiple unicode-subset faces; every face
    /// has its own provider alias so registrations never replace each other.
    pub fn register_family_face(
        &mut self,
        bytes: &[u8],
        family_alias: &str,
        face_alias: &str,
        canonical: bool,
        flags: FontFlags,
    ) -> bool {
        self.register_family_face_with_style(
            bytes,
            family_alias,
            face_alias,
            canonical,
            FontFaceStyle::new(400, false),
            flags,
        )
    }

    /// Register a physical face together with the logical family/style tuple
    /// needed by text-fallback selection.
    pub fn register_family_face_with_style(
        &mut self,
        bytes: &[u8],
        family_alias: &str,
        face_alias: &str,
        canonical: bool,
        style: FontFaceStyle,
        flags: FontFlags,
    ) -> bool {
        let Some(typeface) = self.decoder.new_from_data(bytes, None) else {
            return false;
        };
        let table_bytes = typeface
            .read_table_tags()
            .and_then(|tags| {
                let directory = 12usize.checked_add(tags.len().checked_mul(16)?)?;
                tags.iter().try_fold(directory, |total, &tag| {
                    let size = typeface.get_table_size(tag)?;
                    total.checked_add(size.checked_add(3)? & !3)
                })
            })
            .unwrap_or(0);
        let previous = self
            .typefaces
            .insert(face_alias.to_string(), typeface.clone());
        if previous.is_some() {
            // A fresh document can reuse numeric wire ids for different source fonts.
            // Appending another same-style face lets Skia keep resolving the old one.
            let mut provider = TypefaceFontProvider::new();
            for (alias, face) in &self.typefaces {
                provider.register_typeface(face.clone(), Some(alias.as_str()));
            }
            self.collection
                .set_default_font_manager(FontMgr::from(provider.clone()), None);
            self.provider = provider;
        } else {
            self.provider.register_typeface(typeface, Some(face_alias));
        }
        self.face_table_bytes
            .insert(face_alias.to_string(), table_bytes);
        // SkParagraph caches family-resolution misses inside FontCollection. A
        // paragraph laid out before this face arrived may therefore keep resolving
        // the now-registered alias to Inter even after its own layout is rebuilt.
        // Registration changes the collection's lookup universe, so invalidate its
        // internal typeface/paragraph caches at the same boundary.
        self.collection.clear_caches();
        self.aliases.insert(family_alias.to_string());
        self.aliases.insert(face_alias.to_string());
        let family = self
            .family_faces
            .entry(family_alias.to_string())
            .or_default();
        if canonical {
            family.canonical = Some(face_alias.to_string());
        } else if !family.secondary.iter().any(|alias| alias == face_alias) {
            family.secondary.push(face_alias.to_string());
            family.secondary.sort_unstable();
        }
        if canonical && flags.is_fallback {
            let fallback = self.text_fallback.get_or_insert_with(Default::default);
            if fallback
                .styles
                .get(&(style.weight, style.italic))
                .is_some_and(|active| active != family_alias)
            {
                fallback.styles.clear();
            }
            fallback
                .styles
                .insert((style.weight, style.italic), family_alias.to_string());
        } else if canonical {
            if let Some(fallback) = self.text_fallback.as_mut() {
                if fallback
                    .styles
                    .get(&(style.weight, style.italic))
                    .is_some_and(|active| active == family_alias)
                {
                    fallback.styles.remove(&(style.weight, style.italic));
                }
                if fallback.styles.is_empty() {
                    self.text_fallback = None;
                }
            }
        }
        if flags.is_emoji {
            self.emoji_alias = Some(face_alias.to_string());
        }
        true
    }

    /// Append every additional physical face for `family_alias`. The caller
    /// already placed the logical alias first, which resolves the canonical
    /// face; this adds only non-duplicate subset aliases afterwards.
    pub fn append_secondary_family_faces<'a>(&'a self, family_alias: &str, out: &mut Vec<&'a str>) {
        let Some(family) = self.family_faces.get(family_alias) else {
            return;
        };
        if let Some(canonical) = family.canonical.as_deref() {
            if canonical != family_alias && !out.contains(&canonical) {
                out.push(canonical);
            }
        }
        for alias in &family.secondary {
            if !out.contains(&alias.as_str()) {
                out.push(alias);
            }
        }
    }

    pub fn uses_family(&self, alias: &str) -> bool {
        self.aliases.contains(alias)
    }

    /// Select exactly one logical fallback alias for a run: exact weight/slant,
    /// then regular upright. A family without either slot contributes no face.
    pub fn fallback_for(&self, weight: u32, italic: bool) -> Option<&str> {
        let fallback = self.text_fallback.as_ref()?;
        fallback
            .styles
            .get(&(weight, italic))
            .or_else(|| fallback.styles.get(&(400, false)))
            .map(String::as_str)
    }

    pub fn is_active_fallback_alias(&self, alias: &str) -> bool {
        self.text_fallback
            .as_ref()
            .is_some_and(|fallback| fallback.styles.values().any(|active| active == alias))
    }

    /// Append the selected logical fallback and all of its physical subset
    /// faces. Other styles in the fallback family are deliberately excluded.
    pub fn append_fallback_family_faces<'a>(
        &'a self,
        weight: u32,
        italic: bool,
        out: &mut Vec<&'a str>,
    ) {
        let Some(alias) = self.fallback_for(weight, italic) else {
            return;
        };
        if !out.contains(&alias) {
            out.push(alias);
        }
        self.append_secondary_family_faces(alias, out);
    }

    pub fn emoji_alias(&self) -> Option<&str> {
        self.emoji_alias.as_deref()
    }

    /// Exact sfnt-table bytes reachable by the supplied authored families,
    /// including registered subset faces and the global fallback chain. Each
    /// physical face is counted once per export.
    #[cfg(test)]
    pub(crate) fn layout_font_table_bytes<'a>(
        &'a self,
        aliases: impl IntoIterator<Item = &'a str>,
    ) -> Option<usize> {
        let mut physical = HashSet::new();
        for alias in aliases {
            physical.insert(alias);
            if let Some(family) = self.family_faces.get(alias) {
                if let Some(canonical) = family.canonical.as_deref() {
                    physical.insert(canonical);
                }
                physical.extend(family.secondary.iter().map(String::as_str));
            }
        }
        for alias in self
            .text_fallback
            .iter()
            .flat_map(|fallback| fallback.styles.values().map(String::as_str))
        {
            physical.insert(alias);
            if let Some(family) = self.family_faces.get(alias) {
                if let Some(canonical) = family.canonical.as_deref() {
                    physical.insert(canonical);
                }
                physical.extend(family.secondary.iter().map(String::as_str));
            }
        }
        if let Some(emoji) = self.emoji_alias.as_deref() {
            physical.insert(emoji);
        }
        physical.into_iter().try_fold(0usize, |total, alias| {
            total.checked_add(self.face_table_bytes.get(alias).copied().unwrap_or(0))
        })
    }

    pub(crate) fn layout_font_alias_slots(&self, alias: &str) -> Option<usize> {
        let family = self.family_faces.get(alias);
        1usize
            .checked_add(usize::from(
                family.and_then(|faces| faces.canonical.as_ref()).is_some(),
            ))?
            .checked_add(family.map(|faces| faces.secondary.len()).unwrap_or(0))
    }

    pub(crate) fn layout_global_font_alias_slots(&self) -> Option<usize> {
        let fallback_slots = match self.text_fallback.as_ref() {
            Some(fallback) => fallback.styles.values().try_fold(0usize, |total, alias| {
                total.checked_add(self.layout_font_alias_slots(alias).unwrap_or(1))
            })?,
            None => 0,
        };
        fallback_slots.checked_add(usize::from(self.emoji_alias.is_some()))
    }

    pub(crate) fn layout_font_table_bytes_bounded<'a>(
        &'a self,
        aliases: impl IntoIterator<Item = &'a str>,
        max_slots: usize,
    ) -> Option<usize> {
        let mut physical = HashSet::new();
        physical.try_reserve(max_slots).ok()?;
        for alias in aliases {
            physical.insert(alias);
            if let Some(family) = self.family_faces.get(alias) {
                if let Some(canonical) = family.canonical.as_deref() {
                    physical.insert(canonical);
                }
                physical.extend(family.secondary.iter().map(String::as_str));
            }
        }
        for alias in self
            .text_fallback
            .iter()
            .flat_map(|fallback| fallback.styles.values().map(String::as_str))
        {
            physical.insert(alias);
            if let Some(family) = self.family_faces.get(alias) {
                if let Some(canonical) = family.canonical.as_deref() {
                    physical.insert(canonical);
                }
                physical.extend(family.secondary.iter().map(String::as_str));
            }
        }
        if let Some(emoji) = self.emoji_alias.as_deref() {
            physical.insert(emoji);
        }
        physical.into_iter().try_fold(0usize, |total, alias| {
            total.checked_add(self.face_table_bytes.get(alias).copied().unwrap_or(0))
        })
    }

    /// The collection ParagraphBuilder is constructed against.
    pub fn collection(&self) -> &FontCollection {
        &self.collection
    }

    /// A store seeded with the bundled Inter slots — the first-paint guarantee:
    /// every doc paints real-script Latin on frame 1 with no JS-side font fetch.
    /// One VARIABLE Inter file backs all four weight/style aliases; B.2 applies
    /// the `wght` (and `ital`/`slnt`) axes via `set_font_arguments` at TextStyle
    /// time, so a single file covers regular/bold/italic/bold-italic.
    /// CJK / non-Inter families / emoji are NOT bundled (size — a full CJK Noto is
    /// ~5 MB each, would blow the D8 wasm budget); they load on demand via
    /// `register_font` with is_fallback/is_emoji flags; the web host fetches
    /// non-bundled subsets from its font providers on demand.
    pub fn with_bundled() -> Self {
        let mut store = Self::new();
        let inter = include_bytes!("text_fonts/Inter-Regular.ttf");
        store.register(inter, "inter-400-normal", FontFlags::default());
        store.register(inter, "inter-700-normal", FontFlags::default());
        store.register(inter, "inter-400-italic", FontFlags::default());
        store.register(inter, "inter-700-italic", FontFlags::default());
        // Keep a decoded handle to Inter regular for single-line label measuring
        // (C.2 `measure_label`) — avoids re-resolving the provider per call.
        store.inter_typeface = store.decoder.new_from_data(inter, None);
        store
    }

    /// The bundled Inter regular `Typeface`, if `with_bundled` seeded it. Used by
    /// `measure_label` to build a one-off `SkFont` for single-line width measuring.
    pub fn inter_typeface(&self) -> Option<&Typeface> {
        self.inter_typeface.as_ref()
    }
}

/// Pure single-line label width: the advance width of `text` rendered with
/// `typeface` at `font_size` device units. Backs the C.2 `measure_label`
/// read-back (container-label collision avoidance). Uses `SkFont::measure_str` —
/// one short line, no SkParagraph layout needed — so it's cheaper than a full
/// layout pass. Empty `text` is 0.0.
pub fn measure_label_width(typeface: &Typeface, text: &str, font_size: f32) -> f32 {
    if text.is_empty() || !font_size.is_finite() || font_size <= 0.0 {
        return 0.0;
    }
    let font = Font::from_typeface(typeface.clone(), font_size);
    font.measure_str(text, None).0
}

impl Default for FontStore {
    fn default() -> Self {
        Self::new()
    }
}

/// Map an engine `(weight, italic)` to a Skia `FontStyle` (used when a run's
/// alias isn't registered and we fall back to style-based matching).
pub fn font_style(weight: i32, italic: bool) -> FontStyle {
    FontStyle::new(
        Weight::from(weight),
        Width::NORMAL,
        if italic {
            Slant::Italic
        } else {
            Slant::Upright
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registers_and_resolves_by_alias() {
        let mut store = FontStore::new();
        let bytes = include_bytes!("text_fonts/Inter-Regular.ttf");
        assert!(store.register(bytes, "inter-400-normal", FontFlags::default()));
        assert!(store.uses_family("inter-400-normal"));
        assert!(!store.uses_family("nope-700-italic"));
    }

    #[test]
    fn reusing_a_wire_alias_replaces_the_previous_document_typeface() {
        let mut store = FontStore::new();
        let inter = include_bytes!("text_fonts/Inter-Regular.ttf");
        let arabic =
            include_bytes!("../../../client/product/src/assets/fonts/NotoSansArabic-Regular.ttf");
        let alias = "6-400-normal";
        assert!(store.register(inter, alias, FontFlags::default()));
        assert!(store.register(arabic, alias, FontFlags::default()));
        let resolved = FontMgr::from(store.provider.clone())
            .match_family_style(alias, font_style(400, false))
            .unwrap();
        let expected = store.decoder.new_from_data(arabic, None).unwrap();
        assert_eq!(resolved.family_name(), expected.family_name());
    }

    #[test]
    fn bundled_defaults_cover_inter_slots() {
        let store = FontStore::with_bundled();
        assert!(store.uses_family("inter-400-normal"));
        assert!(store.uses_family("inter-700-normal"));
        assert!(store.uses_family("inter-400-italic"));
        assert!(store.uses_family("inter-700-italic"));
        // CJK + emoji are NOT bundled (size) — they arrive via register_font (A.4).
    }

    #[test]
    fn bundled_store_exposes_inter_typeface() {
        let store = FontStore::with_bundled();
        assert!(store.inter_typeface().is_some());
        // A fresh, unseeded store has no bundled typeface handle.
        assert!(FontStore::new().inter_typeface().is_none());
    }

    #[test]
    fn text_fallback_selects_exact_style_then_regular_upright() {
        let mut store = FontStore::new();
        let bytes = include_bytes!("text_fonts/Inter-Regular.ttf");
        let fallback = FontFlags {
            is_fallback: true,
            is_emoji: false,
        };
        assert!(store.register_family_face_with_style(
            bytes,
            "101-400-normal",
            "101-400-normal",
            true,
            FontFaceStyle::new(400, false),
            fallback,
        ));
        assert!(store.register_family_face_with_style(
            bytes,
            "202-700-italic",
            "202-700-italic",
            true,
            FontFaceStyle::new(700, true),
            fallback,
        ));

        assert_eq!(store.fallback_for(700, true), Some("202-700-italic"));
        assert_eq!(store.fallback_for(500, true), Some("101-400-normal"));
    }

    #[test]
    fn registration_without_fallback_marker_clears_the_active_style() {
        let mut store = FontStore::new();
        let bytes = include_bytes!("text_fonts/Inter-Regular.ttf");
        assert!(store.register_family_face_with_style(
            bytes,
            "7-400-normal",
            "7-400-normal",
            true,
            FontFaceStyle::new(400, false),
            FontFlags {
                is_fallback: true,
                is_emoji: false,
            },
        ));
        assert!(store.is_active_fallback_alias("7-400-normal"));
        assert!(store.register_family_face_with_style(
            bytes,
            "7-400-normal",
            "7-400-normal",
            true,
            FontFaceStyle::new(400, false),
            FontFlags::default(),
        ));

        assert_eq!(store.fallback_for(400, false), None);
        assert!(!store.is_active_fallback_alias("7-400-normal"));
    }

    #[test]
    fn replacing_text_fallback_family_drops_the_previous_logical_choice() {
        let mut store = FontStore::new();
        let bytes = include_bytes!("text_fonts/Inter-Regular.ttf");
        let fallback = FontFlags {
            is_fallback: true,
            is_emoji: false,
        };
        assert!(store.register_family_face_with_style(
            bytes,
            "7-400-normal",
            "7-400-normal",
            true,
            FontFaceStyle::new(400, false),
            fallback,
        ));
        assert!(store.register_family_face_with_style(
            bytes,
            "8-700-italic",
            "8-700-italic",
            true,
            FontFaceStyle::new(700, true),
            fallback,
        ));
        assert!(store.register_family_face_with_style(
            bytes,
            "9-400-normal",
            "9-400-normal",
            true,
            FontFaceStyle::new(400, false),
            fallback,
        ));
        assert!(store.register_family_face_with_style(
            bytes,
            "10-700-italic",
            "10-700-italic",
            true,
            FontFaceStyle::new(700, true),
            fallback,
        ));

        assert_eq!(store.fallback_for(400, false), Some("9-400-normal"));
        assert_eq!(store.fallback_for(700, true), Some("10-700-italic"));
    }

    #[test]
    fn pdf_layout_admission_uses_exact_registered_sfnt_table_sizes() {
        let store = FontStore::with_bundled();
        let typeface = store.inter_typeface().expect("bundled face");
        let tags = typeface.read_table_tags().expect("sfnt table directory");
        let expected = tags.iter().fold(12 + tags.len() * 16, |total, &tag| {
            let size = typeface.get_table_size(tag).expect("registered table");
            total + ((size + 3) & !3)
        });

        assert_eq!(
            store.layout_font_table_bytes(["inter-400-normal"]),
            Some(expected)
        );
        assert_eq!(
            store.layout_font_table_bytes(["inter-400-normal", "inter-700-normal"]),
            Some(expected * 2),
            "the aliases are distinct registered physical faces"
        );
    }

    #[test]
    fn measure_label_width_scales_with_length_and_size() {
        let store = FontStore::with_bundled();
        let tf = store.inter_typeface().expect("bundled Inter typeface");

        // A longer string measures wider than a shorter one at the same size.
        let short = measure_label_width(tf, "Hi", 16.0);
        let long = measure_label_width(tf, "Hello there world", 16.0);
        assert!(short > 0.0);
        assert!(long > short);

        // A larger font size measures wider for the same string.
        let small = measure_label_width(tf, "Layer", 12.0);
        let big = measure_label_width(tf, "Layer", 24.0);
        assert!(big > small);

        // Empty / non-positive size → zero.
        assert_eq!(measure_label_width(tf, "", 16.0), 0.0);
        assert_eq!(measure_label_width(tf, "x", 0.0), 0.0);
    }
}
