//! The shape of one effect kind's definition.
//!
//! Mirrors `@repo/engine`'s `nodes/typeConfig`: behaviour is stated ONCE per
//! kind as data, and callers read it through accessors instead of branching on
//! the kind themselves. The house rule is the same — never `match` on
//! `EffectKind` in a caller; add a field here and give it an accessor.
//!
//! Every field answers a question that used to live in a different file, where
//! each site knew about some kinds and not others. A kind omitted from such a
//! site compiled and silently did nothing there, which is how a frosted
//! instance came to render as an empty hole while its model, bounds and
//! inspector all stayed correct.

/// Where in a node's paint sequence an effect acts.
///
/// Named after the position in the sequence, not after any one effect, so the
/// vocabulary stays true when a kind is added. Three of the four positions are
/// exactly the CSS painting order — an outer shadow sits below the background, a
/// backdrop filter reads what is behind the element and lets its body paint over
/// the result, and `filter` wraps the element together with its descendants as
/// one group.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EffectScope {
    /// Drawn before the body, so the body paints over it.
    UnderBody,
    /// A layer seeded with what is already beneath the node; the body paints
    /// into it, so the effect shows through wherever the body is translucent.
    BehindBody,
    /// A layer wrapping the body AND the node's descendants, composited as one
    /// unit when it is popped.
    AroundSubtree,
    /// Drawn after the body but BEFORE the descendants — the CSS position for an
    /// inset shadow, which sits above the background and below the content.
    OverBody,
    /// Drawn after the body AND after the descendants.
    ///
    /// Kept distinct from `OverBody` because our inner shadow currently lands
    /// here, and that is an inherited artifact rather than a product decision:
    /// it follows the display-list order of the TypeScript renderer being
    /// retired, where the shadow container was appended after the child
    /// container. Moving it to the CSS position is a one-word change in this
    /// registry once someone decides to make it.
    OverSubtree,
}

/// How far an effect's paint extends OUTSIDE the node's transform box, which is
/// what decides the tiles it must schedule.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReachContribution {
    /// Confined to the silhouette — clipped to it, or drawn only inside it.
    None,
    /// The blur's write extent on every side.
    UniformBlurTail,
    /// The blur's write extent plus spread, displaced per side by the effect's
    /// local offset.
    OffsetShadowTail,
    /// The bleed its program definition declares, uniform on every side: the
    /// output is drawn over the box grown by it, and nowhere else.
    DeclaredBleed,
}

/// Whether an effect samples the pixels a tile bake renders around the tile, so
/// the bake must carry a bleed margin wide enough to hold real content.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BleedContribution {
    /// Needs no margin: a geometric filter Skia evaluates from the path lands
    /// correctly however far outside the scratch it sits.
    None,
    /// Reads or writes up to the blur's extent past the tile edge. Both blur
    /// kinds claim it, for mirrored reasons — a layer blur WRITES into the
    /// margin, a backdrop filter READS from it — and either way the margin has
    /// to hold real neighbouring content or the two sides of a tile boundary
    /// resolve the same blur differently and it seams.
    BlurExtent,
}

/// Whether an effect is dropped by the shadow level-of-detail gate when the
/// viewport is zoomed far enough out for it to stop reading as detail.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LodGate {
    /// Always painted: it changes the shape's own appearance materially.
    Always,
    /// Painted only while shadows are shown.
    WithShadows,
}

/// What the vector PDF emitter does with a node carrying this effect.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PdfEmission {
    /// Raster-isolated into an island and embedded as one image, because the
    /// effect cannot be expressed as vector but CAN be baked from the node.
    Rasterize,
    /// The node emits as ordinary vector content and the effect is lost. Chosen
    /// only where raster isolation could not reproduce it either, so rasterizing
    /// would trade the node's vector fidelity for nothing. The emitter reports
    /// the loss as a structured degradation rather than exporting silently.
    VectorWithoutEffect,
}

/// How an effect is applied to the canvas — the two mechanics differ enough that
/// the paint walk drives them separately: a drawn effect is painted and done, a
/// layered one opens canvas saves the walk must restore at a defined point.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EffectApplication {
    /// Painted directly at its scope.
    Draw,
    /// Opens a layer at its scope; the walk restores it when the scope closes.
    Layer,
}

/// Whether an effect still means the same thing when its node is baked into an
/// isolated offscreen surface — the component-instance snapshot, which paints a
/// variant subtree once and blits it per instance.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SnapshotFidelity {
    /// Bakes faithfully, provided the surface covers the effect's reach. The
    /// effect is a function of the node itself, so an offscreen surface has
    /// everything it needs.
    Bakeable,
    /// Reads the composited content BEHIND the node, which an isolated surface
    /// does not have — it would sample transparency and produce nothing.
    ///
    /// CSS names the same trap: `backdrop-filter` samples up to the nearest
    /// *backdrop root*, and isolating a group creates one. A snapshot is an
    /// accidental backdrop root — correct for content someone asked to isolate,
    /// wrong for an instance, because nobody asked. Such a variant is kept off
    /// the snapshot path entirely and painted inline.
    RequiresLiveBackdrop,
    /// Changes from frame to frame on its own (a program reads the clock or the
    /// pointer), so a cached bake would freeze it. Such a variant is painted
    /// inline, where every frame draws it again.
    RequiresLiveFrame,
}

/// What an effect reads as its input.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EffectInput {
    /// The canvas it is drawn on: the node's own geometry, or a layer the walk
    /// opens around the node's paint.
    Canvas,
    /// An offscreen image of the node's subtree in node-local units, baked once
    /// for every tile, so an effect that samples it anywhere sees the whole
    /// node — a per-tile layer would hand it one tile's pixels in the tile's
    /// coordinates. The walk draws the effect from that image and does not
    /// paint the subtree again.
    NodeImage,
}

/// Everything the renderer needs to know about one effect kind.
#[derive(Clone, Copy, Debug)]
pub struct EffectDefinition {
    pub scope: EffectScope,
    pub application: EffectApplication,
    pub reach: ReachContribution,
    pub bleed: BleedContribution,
    pub lod: LodGate,
    /// Whether the presence of this effect forces the layered blur route
    /// instead of the fused-fill shortcut, which rides a single layer blur's σ
    /// on the fill paint and can therefore only carry the fill.
    pub blocks_blur_fusion: bool,
    /// Whether a text node's glyphs cast this effect. Glyph shadows are cast
    /// from the laid-out runs rather than from the node's silhouette.
    pub shadows_text_glyphs: bool,
    pub snapshot: SnapshotFidelity,
    pub pdf: PdfEmission,
    pub input: EffectInput,
}
