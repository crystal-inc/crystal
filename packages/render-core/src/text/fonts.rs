use skia_safe::{
    font_style::{Slant, Weight, Width},
    textlayout::{FontCollection, TypefaceFontProvider},
    FontMgr, FontStyle,
};
use std::collections::HashSet;

/// Per-font registration flags (mirrors Penpot's is_emoji/is_fallback bits).
#[derive(Default, Clone, Copy)]
pub struct FontFlags {
    pub is_emoji: bool,
    pub is_fallback: bool,
}

/// The font registry. EMSCRIPTEN-SAFE PATTERN (Penpot render-wasm, PR #6050):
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
    /// The single emoji alias, if registered (Penpot: one emoji font, all platforms).
    emoji_alias: Option<String>,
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
            emoji_alias: None,
        }
    }

    /// Register a font's bytes under `alias`. Re-registering the same alias
    /// replaces it. Returns true if the typeface decoded.
    pub fn register(&mut self, bytes: &[u8], alias: &str, flags: FontFlags) -> bool {
        let Some(typeface) = self.decoder.new_from_data(bytes, None) else {
            return false;
        };
        self.provider.register_typeface(typeface, Some(alias));
        self.aliases.insert(alias.to_string());
        if flags.is_fallback && !self.fallback_aliases.iter().any(|a| a == alias) {
            self.fallback_aliases.push(alias.to_string());
        }
        if flags.is_emoji {
            self.emoji_alias = Some(alias.to_string());
        }
        true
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
        if italic { Slant::Italic } else { Slant::Upright },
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
}
