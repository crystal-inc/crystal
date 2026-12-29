use skia_safe::{
    font_style::{Slant, Weight, Width},
    textlayout::{FontCollection, TypefaceFontProvider},
    Font, FontMgr, FontStyle, Typeface,
};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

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
/// `font_id`, and a face resolves for that span if, and only if, it was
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

/// One current physical face. The store owns its exact source bytes and native
/// handle until replacement or Drop; repeated registration retains no old versions.
struct RegisteredFace {
    alias: String,
    bytes: Arc<[u8]>,
    typeface: Typeface,
    table_bytes: usize,
    /// This face's `opsz` axis range, `None` when it has no such axis.
    optical_size: Option<(f32, f32)>,
}

/// The font registry. EMSCRIPTEN-SAFE PATTERN:
/// `FontMgr::new()` is used ONLY to decode bytes into a `Typeface`
/// (`new_from_bytes` works for that even on wasm, where building a font manager
/// from system fonts is impossible and `set_asset_font_manager` is unreliable).
/// The typeface is registered into a `TypefaceFontProvider` under an explicit
/// alias, and the provider is wrapped as the collection's DEFAULT manager. Every
/// font (text, fallback chain, emoji) goes through here; OS family names are
/// never consulted.
pub struct FontStore {
    /// Decode-only manager. Never resolves families; just `new_from_bytes`.
    decoder: FontMgr,
    collection: FontCollection,
    /// The one logical text-fallback family, with one alias per registered
    /// weight/slant. Physical unicode-subset faces remain in `family_faces`.
    text_fallback: Option<TextFallbackFamily>,
    /// Every registered alias (drives `uses_family` + tile invalidation).
    aliases: HashSet<String>,
    /// Physical faces that jointly implement one logical family alias.
    family_faces: HashMap<String, FamilyFaces>,
    /// Latest faces in first-registration order, including the original default
    /// family. Indexes and source bytes belong to this FontStore, released by Drop.
    faces: Vec<RegisteredFace>,
    face_index: HashMap<String, usize>,
    /// Registration dirties the provider; one collection read installs the whole
    /// current batch. Clean reads and identical-byte registrations never rebuild it.
    provider_dirty: Cell<bool>,
    #[cfg(test)]
    provider_rebuilds: Cell<usize>,
    /// The single emoji alias, if registered (one emoji font, all platforms).
    emoji_alias: Option<String>,
    /// The bundled Inter regular `Typeface`, kept decoded so single-line label
    /// measurement (`measure_label`, C.2) can build an `SkFont` directly without
    /// re-resolving through the provider. `Some` after `with_bundled`. `Typeface`
    /// is ref-counted, so cloning it out is cheap.
    inter_typeface: Option<Typeface>,
    /// Chrome labels by `(text, font size bits)`, for the bundled Inter: their
    /// measurement and their glyph run. Both are pure functions of the key (Inter
    /// is set once, at construction), so an entry never goes stale; the map is
    /// cleared when it reaches `LABEL_METRICS_CAPACITY`. Labels are painted every
    /// frame, and measuring or shaping them re-runs character-to-glyph mapping
    /// through the platform text stack (CoreText on Apple) each time.
    label_metrics: RefCell<HashMap<(String, u32), LabelGlyphs>>,
    /// The union of every registered face's `opsz` axis range, `None` when no
    /// registered face has one. Kept with `faces` (registration is its only writer).
    optical_size_range: Option<(f32, f32)>,
}

/// Step an `opsz` coordinate is quantized to. SkParagraph's `FontCollection`
/// keeps one instanced typeface per distinct font-arguments value, for as long
/// as the collection, so an exact float per font size grows without bound:
/// MEASURED (native, release), 5000 distinct sizes laid out grew RSS by
/// ~250 MB (~50 KB each) and took 1.3 s, against ~17 MB and 0.25 s with one
/// value, and ~20 MB and 0.32 s quantized. A quarter unit keeps whole, half
/// and quarter px sizes exact, moves any other size's optical size by at most
/// 1/8 unit (Inter, MEASURED over 14–32 in 1/8 steps: at most 0.063% of a
/// line's width), and gives Inter's 14–32 axis 73 values per weight. The
/// TypeScript HarfBuzz twin (`fontTableMeasure.ts`) quantizes identically.
const OPTICAL_SIZE_STEP: f32 = 0.25;

/// A chrome label shaped once: its metrics and the glyph run that draws it
/// (`None` for text Skia cannot shape into a blob).
#[derive(Clone, Debug)]
pub struct LabelGlyphs {
    pub metrics: LabelMetrics,
    pub blob: Option<skia_safe::TextBlob>,
}

/// A chrome label's single-line metrics at one device font size.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LabelMetrics {
    /// Advance width of the whole string.
    pub advance: f32,
    /// Skia's ascent: NEGATIVE, up from the baseline.
    pub ascent: f32,
    /// Skia's descent: positive, down from the baseline.
    pub descent: f32,
}

/// Distinct label strings × sizes kept measured; a canvas shows far fewer.
const LABEL_METRICS_CAPACITY: usize = 4096;

impl FontStore {
    pub fn new() -> Self {
        let decoder = FontMgr::new();
        let provider = TypefaceFontProvider::new();
        let mut collection = FontCollection::new();
        collection.set_default_font_manager(FontMgr::from(provider), None);
        Self {
            decoder,
            collection,
            text_fallback: None,
            aliases: HashSet::new(),
            family_faces: HashMap::new(),
            faces: Vec::new(),
            face_index: HashMap::new(),
            provider_dirty: Cell::new(false),
            #[cfg(test)]
            provider_rebuilds: Cell::new(0),
            emoji_alias: None,
            inter_typeface: None,
            label_metrics: RefCell::new(HashMap::new()),
            optical_size_range: None,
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
        let previous = self.face_index.get(face_alias).copied();
        // Admission is byte-exact, not a family-name/style/hash comparison.
        // Metadata below still applies even when the physical face is unchanged.
        if previous.is_none_or(|index| self.faces[index].bytes.as_ref() != bytes) {
            let Some(typeface) = self.decoder.new_from_bytes(bytes, None) else {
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
            // Consecutive slots for one physical font (the bundled Inter styles)
            // share their byte witness. This checks one resource, never scans fonts.
            let bytes = self
                .faces
                .last()
                .filter(|face| face.bytes.as_ref() == bytes)
                .map(|face| Arc::clone(&face.bytes))
                .unwrap_or_else(|| Arc::from(bytes));
            let optical_size = optical_size_axis(&typeface);
            let face = RegisteredFace {
                alias: face_alias.to_string(),
                bytes,
                typeface,
                table_bytes,
                optical_size,
            };
            if let Some(index) = previous {
                self.faces[index] = face;
            } else {
                self.face_index
                    .insert(face_alias.to_string(), self.faces.len());
                self.faces.push(face);
            }
            self.optical_size_range = self
                .faces
                .iter()
                .filter_map(|face| face.optical_size)
                .reduce(|a, b| (a.0.min(b.0), a.1.max(b.1)));
            self.provider_dirty.set(true);
        }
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
        } else if self.emoji_alias.as_deref() == Some(face_alias) {
            self.emoji_alias = None;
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

    /// The `opsz` coordinate a run of `font_size` (document units, a CSS px at
    /// 100%) asks for: automatic optical sizing, `font-optical-sizing: auto` as
    /// browsers apply it. `None` when no registered face has the axis, so a
    /// store without one keeps its font arguments (and Skia's typeface cache
    /// keys) exactly as before. The size is quantized (`OPTICAL_SIZE_STEP`) and
    /// clamped to the union of the registered faces' ranges, which bounds the
    /// distinct values; Skia then pins it to each face's own range, so every
    /// face in a run's family list gets exactly its clamp of the size.
    pub fn optical_size_for(&self, font_size: f32) -> Option<f32> {
        let (min, max) = self.optical_size_range?;
        if !font_size.is_finite() {
            return None;
        }
        let quantized = (font_size / OPTICAL_SIZE_STEP).round() * OPTICAL_SIZE_STEP;
        Some(quantized.clamp(min, max))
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
            total.checked_add(self.registered_table_bytes(alias))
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
            total.checked_add(self.registered_table_bytes(alias))
        })
    }

    fn registered_table_bytes(&self, alias: &str) -> usize {
        self.face_index
            .get(alias)
            .map(|&index| self.faces[index].table_bytes)
            .unwrap_or(0)
    }

    /// The collection ParagraphBuilder is constructed against.
    pub fn collection(&self) -> &FontCollection {
        if self.provider_dirty.replace(false) {
            let mut provider = TypefaceFontProvider::new();
            for face in &self.faces {
                provider.register_typeface(face.typeface.clone(), Some(face.alias.as_str()));
            }
            // FontCollection is a ref-counted native handle. Updating its clone
            // replaces the same collection's manager and releases the old provider.
            let mut collection = self.collection.clone();
            collection.set_default_font_manager(FontMgr::from(provider), None);
            collection.clear_caches();
            #[cfg(test)]
            self.provider_rebuilds.set(self.provider_rebuilds.get() + 1);
        }
        &self.collection
    }

    /// A store seeded with the bundled Inter slots; the first-paint guarantee:
    /// every doc paints real-script Latin on frame 1 with no JS-side font fetch.
    /// One VARIABLE Inter file backs all four weight/style aliases; B.2 applies
    /// the `wght` (and `ital`/`slnt`) axes via `set_font_arguments` at TextStyle
    /// time, so a single file covers regular/bold/italic/bold-italic.
    /// CJK / non-Inter families / emoji are NOT bundled (size: a full CJK Noto is
    /// ~5 MB each, would blow the D8 wasm budget); they load on demand via
    /// `register_font` with is_fallback/is_emoji flags; the web host fetches
    /// non-bundled subsets from its font providers on demand.
    pub fn with_bundled() -> Self {
        let mut store = Self::new();
        let inter = BUNDLED_INTER;
        store.register(inter, "inter-400-normal", FontFlags::default());
        store.register(inter, "inter-700-normal", FontFlags::default());
        store.register(inter, "inter-400-italic", FontFlags::default());
        store.register(inter, "inter-700-italic", FontFlags::default());
        // Keep a decoded handle to Inter regular for single-line label measuring
        // (C.2 `measure_label`): avoids re-resolving the provider per call.
        store.inter_typeface = store.decoder.new_from_bytes(inter, None);
        store
    }

    /// The bundled Inter regular `Typeface`, if `with_bundled` seeded it. Used by
    /// `measure_label` to build a one-off `SkFont` for single-line width measuring.
    pub fn inter_typeface(&self) -> Option<&Typeface> {
        self.inter_typeface.as_ref()
    }

    /// The single-line metrics of a chrome label in the bundled Inter at
    /// `font_px` device units, measured once per `(text, size)`.
    pub fn label_metrics(&self, font: &skia_safe::Font, text: &str, font_px: f32) -> LabelMetrics {
        self.label_glyphs(font, text, font_px).metrics
    }

    /// A chrome label in the bundled Inter at `font_px` device units, its
    /// metrics and its glyph run, shaped once per `(text, size)`.
    pub fn label_glyphs(&self, font: &skia_safe::Font, text: &str, font_px: f32) -> LabelGlyphs {
        let key = (text.to_owned(), font_px.to_bits());
        if let Some(glyphs) = self.label_metrics.borrow().get(&key) {
            return glyphs.clone();
        }
        let (_, font_metrics) = font.metrics();
        let (advance, _) = font.measure_str(text, None);
        let glyphs = LabelGlyphs {
            metrics: LabelMetrics {
                advance,
                ascent: font_metrics.ascent,
                descent: font_metrics.descent,
            },
            blob: skia_safe::TextBlob::from_str(text, font),
        };
        let mut cache = self.label_metrics.borrow_mut();
        if cache.len() >= LABEL_METRICS_CAPACITY {
            cache.clear();
        }
        cache.insert(key, glyphs.clone());
        glyphs
    }

    #[cfg(test)]
    pub(crate) fn label_metrics_len(&self) -> usize {
        self.label_metrics.borrow().len()
    }
}

/// Pure single-line label width: the advance width of `text` rendered with
/// `typeface` at `font_size` device units. Backs the C.2 `measure_label`
/// read-back (container-label collision avoidance). Uses `SkFont::measure_str`
/// (one short line, no SkParagraph layout needed) so it's cheaper than a full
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

/// A face's `opsz` axis range, `None` when it has none (or a degenerate one).
fn optical_size_axis(typeface: &Typeface) -> Option<(f32, f32)> {
    let opsz = skia_safe::FourByteTag::from_chars('o', 'p', 's', 'z');
    typeface
        .variation_design_parameters()?
        .into_iter()
        .find(|axis| axis.tag == opsz)
        .filter(|axis| axis.min.is_finite() && axis.max.is_finite() && axis.min <= axis.max)
        .map(|axis| (axis.min, axis.max))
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

/// The bundled Inter regular face, shared by the font store and the idle
/// pipeline warm-up.
pub(crate) const BUNDLED_INTER: &[u8] = include_bytes!("text_fonts/Inter-Regular.ttf");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn label_metrics_match_a_direct_measurement_and_are_kept_per_text_and_size() {
        let store = FontStore::with_bundled();
        let typeface = store.inter_typeface().expect("bundled Inter").clone();
        let font = skia_safe::Font::from_typeface(typeface.clone(), 22.0);
        let first = store.label_metrics(&font, "Frame 12", 22.0);
        let (_, direct) = font.metrics();
        assert_eq!(
            first.advance,
            measure_label_width(&typeface, "Frame 12", 22.0)
        );
        assert_eq!(
            (first.ascent, first.descent),
            (direct.ascent, direct.descent)
        );
        assert_eq!(store.label_metrics(&font, "Frame 12", 22.0), first);
        assert_eq!(store.label_metrics_len(), 1);
        // The glyph run is shaped with the measurement and reused, not rebuilt.
        let shaped = store
            .label_glyphs(&font, "Frame 12", 22.0)
            .blob
            .expect("shaped run");
        let again = store
            .label_glyphs(&font, "Frame 12", 22.0)
            .blob
            .expect("shaped run");
        assert_eq!(shaped.unique_id(), again.unique_id());
        assert_eq!(store.label_metrics_len(), 1);
        let larger = skia_safe::Font::from_typeface(typeface, 33.0);
        assert!(store.label_metrics(&larger, "Frame 12", 33.0).advance > first.advance);
        assert_eq!(store.label_metrics_len(), 2);
    }

    #[test]
    fn registers_and_resolves_by_alias() {
        let mut store = FontStore::new();
        let bytes = include_bytes!("text_fonts/Inter-Regular.ttf");
        assert!(store.register(bytes, "inter-400-normal", FontFlags::default()));
        assert!(store.uses_family("inter-400-normal"));
        assert!(!store.uses_family("nope-700-italic"));
    }

    #[test]
    fn same_alias_registration_replaces_the_physical_face() {
        let alias = "1-400-normal";
        let inter = include_bytes!("text_fonts/Inter-Regular.ttf");
        let noto =
            include_bytes!("../../../client/product/src/assets/fonts/NotoSansArabic-Regular.ttf");
        let read_face = |store: &FontStore| {
            let mut collection = store.collection().clone();
            let face = collection
                .find_typefaces(&[alias], font_style(400, false))
                .into_iter()
                .next()
                .expect("registered physical face");
            (
                face.family_name(),
                measure_label_width(&face, "ABC", 40.0),
                measure_label_width(&face, "DEF", 18.0),
            )
        };
        let mut reference = FontStore::new();
        assert!(reference.register(inter, alias, FontFlags::default()));
        let expected = read_face(&reference);
        let mut store = FontStore::new();
        assert!(store.register(
            noto,
            alias,
            FontFlags {
                is_fallback: true,
                is_emoji: false
            }
        ));
        let before = read_face(&store);
        assert!(
            (before.1 - expected.1).abs() > 1.0,
            "the two real faces differ"
        );
        assert!(store.register(inter, alias, FontFlags::default()));
        let actual = read_face(&store);
        assert_eq!(
            actual.0, expected.0,
            "re-registration must select the new physical face"
        );
        assert!(
            (actual.1 - expected.1).abs() < 0.01,
            "ABC40 must use the replacement face"
        );
        assert!(
            (actual.2 - expected.2).abs() < 0.01,
            "DEF18 must use the replacement face"
        );
    }

    fn face_for(store: &FontStore, alias: &str) -> Typeface {
        store
            .collection()
            .clone()
            .find_typefaces(&[alias], font_style(400, false))
            .into_iter()
            .next()
            .expect("registered face")
    }

    fn shaped_width(store: &FontStore, alias: &str, text: &str) -> f32 {
        use crate::text::doc::{TextData, TextParagraph, TextSpan};
        let text = TextData {
            paragraphs: vec![TextParagraph {
                align: Default::default(),
                list_style: Default::default(),
                paragraph_spacing: 0.0,
                paragraph_indent: 0.0,
                list_level: 0,
                wrap_strategy: Default::default(),
                spans: vec![TextSpan {
                    font_id: 1,
                    font_alias: alias.to_string(),
                    pm_start: 1,
                    text: text.to_string(),
                    font_size: 40.0,
                    font_weight: 400,
                    fills: vec![crate::scene::paint_data::Fill {
                        visible: true,
                        opacity: 1.0,
                        blend_mode: crate::scene::paint_data::BlendMode::Normal,
                        paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000ff },
                    }],
                    letter_spacing: 0.0,
                    letter_spacing_unit: Default::default(),
                    line_height: 0.0,
                    line_height_unit: Default::default(),
                    italic: false,
                    text_case: Default::default(),
                    decoration: Default::default(),
                    decoration_style: 0,
                    decoration_color: 0,
                    decoration_thickness: 0.0,
                    decoration_offset: 0.0,
                }],
            }],
            ..Default::default()
        };
        crate::render::text::layout_text(store, &text, 1000.0, f32::MAX, 1, None).content_width
    }

    #[test]
    fn same_family_name_with_changed_bytes_replaces_glyph_metrics() {
        let alias = "1-400-normal";
        let regular = include_bytes!("text_fonts/Inter-Regular.ttf");
        let bold =
            include_bytes!("../../../client/product/src/assets/fonts/InterVariable-Bold.ttf");
        let mut store = FontStore::new();
        assert!(store.register(regular, alias, FontFlags::default()));
        let old = face_for(&store, alias);
        let mut reference = FontStore::new();
        assert!(reference.register(bold, alias, FontFlags::default()));
        let expected = face_for(&reference, alias);
        assert_eq!(old.family_name(), expected.family_name());
        let before = measure_label_width(&old, "ABCDEF", 40.0);
        let after = measure_label_width(&expected, "ABCDEF", 40.0);
        assert!(
            (before - after).abs() > 1.0,
            "same-name faces have different glyphs"
        );
        assert!(store.register(bold, alias, FontFlags::default()));
        assert!(
            (measure_label_width(&face_for(&store, alias), "ABCDEF", 40.0) - after).abs() < 0.01
        );
    }

    #[test]
    fn replacing_a_secondary_face_keeps_the_canonical_face() {
        let family = "1-400-normal";
        let secondary = "1-400-normal@2147483648";
        let inter = include_bytes!("text_fonts/Inter-Regular.ttf");
        let noto =
            include_bytes!("../../../client/product/src/assets/fonts/NotoSansArabic-Regular.ttf");
        let mut store = FontStore::new();
        assert!(store.register(inter, family, FontFlags::default()));
        let canonical_width = shaped_width(&store, family, "ABC");
        assert!(store.register_family_face(noto, family, secondary, false, FontFlags::default()));
        assert!(store.register_family_face(inter, family, secondary, false, FontFlags::default()));
        assert_eq!(
            face_for(&store, secondary).family_name(),
            face_for(&store, family).family_name()
        );
        assert!((shaped_width(&store, family, "ABC") - canonical_width).abs() < 0.01);
        assert_eq!(
            store
                .collection()
                .fallback_manager()
                .unwrap()
                .match_family(secondary)
                .count(),
            1
        );
    }

    #[test]
    fn face_batches_rebuild_once_and_identical_registrations_do_not_grow() {
        const FACES: usize = 64;
        let inter = include_bytes!("text_fonts/Inter-Regular.ttf");
        let noto =
            include_bytes!("../../../client/product/src/assets/fonts/NotoSansArabic-Regular.ttf");
        let mut store = FontStore::new();
        for index in 0..FACES {
            assert!(store.register(noto, &format!("{index}-400-normal"), FontFlags::default()));
        }
        assert_eq!(store.provider_rebuilds.get(), 0);
        assert_eq!(
            store
                .collection()
                .fallback_manager()
                .unwrap()
                .count_families(),
            FACES
        );
        assert_eq!(store.provider_rebuilds.get(), 1);
        for index in 0..FACES {
            assert!(store.register(inter, &format!("{index}-400-normal"), FontFlags::default()));
        }
        assert_eq!(store.provider_rebuilds.get(), 1);
        let manager = store.collection().fallback_manager().unwrap();
        assert_eq!(manager.count_families(), FACES);
        let inter_family_name = {
            let mut reference = FontStore::new();
            assert!(reference.register(inter, "reference-400-normal", FontFlags::default()));
            face_for(&reference, "reference-400-normal")
                .family_name()
                .to_owned()
        };
        for index in 0..FACES {
            let alias = format!("{index}-400-normal");
            assert_eq!(manager.match_family(&alias).count(), 1);
            assert_eq!(face_for(&store, &alias).family_name(), inter_family_name);
            assert!(store.register(inter, &alias, FontFlags::default()));
            store.collection();
        }
        assert_eq!(
            store.provider_rebuilds.get(),
            2,
            "one rebuild per actual batch, none for identical bytes/clean reads"
        );
    }

    #[test]
    fn rebuilding_preserves_the_original_default_family() {
        let noto =
            include_bytes!("../../../client/product/src/assets/fonts/NotoSansArabic-Regular.ttf");
        let mut store = FontStore::with_bundled();
        let expected = measure_label_width(&face_for(&store, "inter-400-normal"), "ABC", 40.0);
        assert!(store.register(noto, "1-400-normal", FontFlags::default()));
        let actual = measure_label_width(&face_for(&store, "not-registered"), "ABC", 40.0);
        assert!(
            (actual - expected).abs() < 0.01,
            "numeric aliases cannot reorder the bundled default"
        );
    }

    #[test]
    fn failed_replacement_decode_keeps_the_current_face() {
        let alias = "1-400-normal";
        let inter = include_bytes!("text_fonts/Inter-Regular.ttf");
        let mut store = FontStore::new();
        assert!(store.register(inter, alias, FontFlags::default()));
        let expected = measure_label_width(&face_for(&store, alias), "ABC", 40.0);
        assert!(!store.register(
            b"invalid-font",
            alias,
            FontFlags {
                is_fallback: true,
                is_emoji: true
            }
        ));
        assert_eq!(store.fallback_for(400, false), None);
        assert_eq!(store.emoji_alias(), None);
        assert_eq!(
            measure_label_width(&face_for(&store, alias), "ABC", 40.0),
            expected
        );
        assert_eq!(store.provider_rebuilds.get(), 1);
    }

    #[test]
    fn canonical_replacement_keeps_independently_registered_secondary_glyphs() {
        let family = "1-400-normal";
        let secondary = "1-400-normal@2147483648";
        let inter = include_bytes!("text_fonts/Inter-Regular.ttf");
        let noto =
            include_bytes!("../../../client/product/src/assets/fonts/NotoSansArabic-Regular.ttf");
        let mut store = FontStore::new();
        assert!(store.register(noto, family, FontFlags::default()));
        assert!(store.register_family_face(noto, family, secondary, false, FontFlags::default()));
        let before = shaped_width(&store, family, "سلام");
        let mut reference = FontStore::new();
        assert!(reference.register(inter, "reference-400-normal", FontFlags::default()));
        let inter_family_name = face_for(&reference, "reference-400-normal")
            .family_name()
            .to_owned();
        assert!(store.register(inter, family, FontFlags::default()));
        // Skia's platform font backends report different Inter family names
        // ("Inter Variable" on CoreText, "Inter Variable Text" on Windows).
        assert_eq!(face_for(&store, family).family_name(), inter_family_name);
        assert!(
            (shaped_width(&store, family, "سلام") - before).abs() < 0.01,
            "replacing one physical face keeps the independently registered subset"
        );
    }

    #[test]
    fn unmarking_the_current_emoji_registration_releases_the_role() {
        let alias = "1-400-normal";
        let inter = include_bytes!("text_fonts/Inter-Regular.ttf");
        let mut store = FontStore::new();
        assert!(store.register(
            inter,
            alias,
            FontFlags {
                is_fallback: false,
                is_emoji: true
            }
        ));
        assert_eq!(store.emoji_alias(), Some(alias));
        assert!(store.register(inter, alias, FontFlags::default()));
        assert_eq!(store.emoji_alias(), None);
        let other = "2-400-normal";
        let emoji = FontFlags {
            is_fallback: false,
            is_emoji: true,
        };
        assert!(store.register(inter, alias, emoji));
        assert!(store.register(inter, other, emoji));
        assert!(store.register(inter, alias, FontFlags::default()));
        assert_eq!(
            store.emoji_alias(),
            Some(other),
            "old role owner cannot release the current owner"
        );
        assert!(store.register(inter, other, FontFlags::default()));
        assert_eq!(store.emoji_alias(), None);
    }

    #[test]
    fn bundled_defaults_supply_the_inter_typeface_and_share_bytes_across_slots() {
        assert!(FontStore::new().inter_typeface().is_none());
        let store = FontStore::with_bundled();
        assert!(store.inter_typeface().is_some());
        assert!(store.uses_family("inter-400-normal"));
        assert!(store.uses_family("inter-700-normal"));
        assert!(store.uses_family("inter-400-italic"));
        assert!(store.uses_family("inter-700-italic"));
        let source = Arc::clone(&store.faces[0].bytes);
        assert!(
            store
                .faces
                .iter()
                .all(|face| Arc::ptr_eq(&source, &face.bytes)),
            "bundled slots share one exact-byte allocation"
        );
        drop(store);
        assert_eq!(
            Arc::strong_count(&source),
            1,
            "Drop releases every owned byte witness"
        );
        // CJK + emoji are NOT bundled (size). They arrive via register_font (A.4).
    }

    #[test]
    fn text_fallback_prefers_exact_styles_then_replaces_or_releases_them() {
        let mut store = FontStore::new();
        let bytes = include_bytes!("text_fonts/Inter-Regular.ttf");
        let fallback = FontFlags {
            is_fallback: true,
            is_emoji: false,
        };
        let register = |store: &mut FontStore, alias: &str, weight, italic, flags| {
            assert!(store.register_family_face_with_style(
                bytes,
                alias,
                alias,
                true,
                FontFaceStyle::new(weight, italic),
                flags,
            ));
        };

        register(&mut store, "7-400-normal", 400, false, fallback);
        register(&mut store, "8-700-italic", 700, true, fallback);
        assert!(store.is_active_fallback_alias("7-400-normal"));
        assert_eq!(store.fallback_for(700, true), Some("8-700-italic"));
        assert_eq!(store.fallback_for(500, true), Some("7-400-normal"));

        register(&mut store, "9-400-normal", 400, false, fallback);
        register(&mut store, "10-700-italic", 700, true, fallback);
        assert_eq!(store.fallback_for(400, false), Some("9-400-normal"));
        assert_eq!(store.fallback_for(700, true), Some("10-700-italic"));
        assert!(!store.is_active_fallback_alias("7-400-normal"));
        assert!(!store.is_active_fallback_alias("8-700-italic"));

        assert!(store.is_active_fallback_alias("9-400-normal"));
        register(&mut store, "9-400-normal", 400, false, FontFlags::default());
        assert_eq!(store.fallback_for(400, false), None);
        assert_eq!(store.fallback_for(500, true), None);
        assert_eq!(store.fallback_for(700, true), Some("10-700-italic"));
        assert!(!store.is_active_fallback_alias("9-400-normal"));

        // Clearing the last style also releases the fallback family.
        register(&mut store, "10-700-italic", 700, true, FontFlags::default());
        assert_eq!(store.fallback_for(400, false), None);
        assert_eq!(store.fallback_for(700, true), None);
        assert!(!store.is_active_fallback_alias("10-700-italic"));
        assert!(store.text_fallback.is_none());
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
    fn optical_size_is_quantized_within_the_registered_axis_range_and_absent_without_one() {
        let arabic =
            include_bytes!("../../../client/product/src/assets/fonts/NotoSansArabic-Regular.ttf");
        let mut store = FontStore::new();
        assert!(store.register(arabic, "arabic", FontFlags::default()));
        // No registered face has `opsz`: no coordinate, so font arguments (and
        // Skia's typeface cache keys) stay what they were before optical sizing.
        assert_eq!(store.optical_size_for(24.0), None);

        let store = FontStore::with_bundled();
        for (size, want) in [
            (12.0, 14.0),
            (14.0, 14.0),
            (20.0, 20.0),
            (20.5, 20.5),
            (20.1, 20.0),
            (20.2, 20.25),
            (32.0, 32.0),
            (48.0, 32.0),
        ] {
            assert_eq!(store.optical_size_for(size), Some(want), "{size}px");
        }
        assert_eq!(store.optical_size_for(f32::NAN), None);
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
