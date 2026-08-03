use skia_safe::{
    Font, FontMgr, FontStyle, Typeface,
    font_style::{Slant, Weight, Width},
    textlayout::{FontCollection, TypefaceFontProvider},
};
use std::collections::HashSet;

#[derive(Default)]
struct FamilyFaces {
    canonical: Option<String>,
    secondary: Vec<String>,
}

/// Per-font registration flags (is_emoji / is_fallback bits).
#[derive(Default, Clone, Copy)]
pub struct FontFlags {
    pub is_emoji: bool,
    pub is_fallback: bool,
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
    collection: FontCollection,
    /// Aliases registered as fallbacks (appended to each run's family chain).
    fallback_aliases: Vec<String>,
    /// Every registered alias (drives `uses_family` + tile invalidation).
    aliases: HashSet<String>,
    /// Physical faces that jointly implement one logical family alias.
    family_faces: std::collections::HashMap<String, FamilyFaces>,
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
            collection,
            fallback_aliases: Vec::new(),
            aliases: HashSet::new(),
            family_faces: std::collections::HashMap::new(),
            emoji_alias: None,
            inter_typeface: None,
        }
    }

    /// Register a font's bytes under `alias`. Re-registering the same alias
    /// replaces it. Returns true if the typeface decoded.
    pub fn register(&mut self, bytes: &[u8], alias: &str, flags: FontFlags) -> bool {
        self.register_family_face(bytes, alias, alias, true, flags)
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
        let Some(typeface) = self.decoder.new_from_data(bytes, None) else {
            return false;
        };
        self.provider.register_typeface(typeface, Some(face_alias));
        // SkParagraph caches family-resolution misses inside FontCollection. A
        // paragraph laid out before this face arrived may therefore keep resolving
        // the now-registered alias to Inter even after its own layout is rebuilt.
        // Registration changes the collection's lookup universe, so invalidate its
        // internal typeface/paragraph caches at the same boundary.
        self.collection.clear_caches();
        self.aliases.insert(family_alias.to_string());
        self.aliases.insert(face_alias.to_string());
        let family = self.family_faces.entry(family_alias.to_string()).or_default();
        if canonical {
            family.canonical = Some(face_alias.to_string());
        } else if !family.secondary.iter().any(|alias| alias == face_alias) {
            family.secondary.push(face_alias.to_string());
            family.secondary.sort_unstable();
        }
        if flags.is_fallback && !self.fallback_aliases.iter().any(|a| a == face_alias) {
            self.fallback_aliases.push(face_alias.to_string());
        }
        if flags.is_emoji {
            self.emoji_alias = Some(face_alias.to_string());
        }
        true
    }

    /// Append every additional physical face for `family_alias`. The caller
    /// already placed the logical alias first, which resolves the canonical
    /// face; this adds only non-duplicate subset aliases afterwards.
    pub fn append_secondary_family_faces<'a>(
        &'a self,
        family_alias: &str,
        out: &mut Vec<&'a str>,
    ) {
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

    /// The fallback alias chain (Noto families + emoji), appended to a run's
    /// own family so SkParagraph resolves missing glyphs per-grapheme.
    pub fn fallback_chain(&self) -> &[String] {
        &self.fallback_aliases
    }

    pub fn emoji_alias(&self) -> Option<&str> {
        self.emoji_alias.as_deref()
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
