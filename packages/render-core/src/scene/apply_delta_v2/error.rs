// Reader error + its stable FFI status-code table. Split out of the driver so
// the enum + its `code()` / `name()` mapping (the wire contract with the TS
// side) live in one small, obvious place.

/// Reader error: every way a delta buffer can fail validation.
///
/// FFI STATUS-CODE CONTRACT (render-core-audit P0 #19): `RenderState::apply_deltas`
/// (and the `apply_deltas` wasm export it backs) surfaces this enum across the FFI
/// boundary as a plain `i32`; `0` on success, a NEGATIVE code identifying the
/// variant on failure. The mapping is FIXED (never renumber an existing variant;
/// append new variants at the end with the next negative number) because the TS
/// side (`packages/renderer/src/render-core/`) hand-mirrors it for logging:
///
/// | Variant                | Code |
/// |-------------------------|------|
/// | `Magic`                 |  -1  |
/// | `Version(u16)`          |  -2  |
/// | `UnknownOp(u8)`         |  -3  |
/// | `UnknownKind(u8)`       |  -4  |
/// | `Truncated`             |  -5  |
/// | `BadReorder`            |  -6  |
/// | `BodyLenMismatch`       |  -7  |
/// | `ParentCycle`           |  -8  |
/// | `InvalidGeometry`       | -10  |
/// | `MissingPositionNode`   | -11  |
///
/// See `DeltaError::code()` below for the canonical (only) place this mapping is
/// materialized in Rust, and `wasm_api::apply_deltas`'s doc comment for the wire
/// contract (incl. the reserved uninitialized-core sentinel).
///
/// PARTIAL-APPLY CONTRACT: a body-level failure (any variant except `Magic` /
/// `Version`, which fail before touching the pool) can leave the buffer's
/// records BEFORE the failing one already applied to the `ShapesPool`; see
/// `apply_delta_v2`'s doc comment. `RenderState::apply_scene_edit` does NOT
/// re-index the tile grid in that case (the early-return keeps the grid at its
/// pre-call state), so the pool and the grid can disagree. **The only legal next
/// delta after a negative status is a BULK buffer** (`serializeBulk` on the TS
/// side). It unconditionally clears + rebuilds both the pool and the grid from
/// scratch, so a partial apply is never something callers need to reconcile
/// field-by-field. This crate does not attempt transactional (all-or-nothing)
/// apply; see the audit doc's reframe for why a resync-on-error protocol was
/// chosen instead.
#[derive(Debug, PartialEq)]
pub enum DeltaError {
    /// Magic bytes did not match `DELTA_MAGIC_LE`.
    Magic,
    /// Version field did not match `DELTA_V2_VERSION`: a stale or foreign
    /// buffer fails fast instead of being misparsed.
    Version(u16),
    /// Record tag carried an op byte outside {UPSERT, REMOVE, REORDER, POSITION}.
    UnknownOp(u8),
    /// A body carried an enum byte outside the known set (node kind, paint
    /// type, effect type, blend mode, stroke position, arrowhead, vertex
    /// type, fill rule, image fit, or any TEXT sub-enum): fail-fast on drift.
    UnknownKind(u8),
    /// The buffer was shorter than the header, a record's declared body, or a
    /// section claimed more bytes than its record body has left.
    Truncated,
    /// A REORDER's id list was not set-equal to the parent's current children.
    BadReorder,
    /// A record's declared `bodyLen` disagreed with the actually-parsed length.
    BodyLenMismatch,
    /// An UPSERT's `parent` would close a parent-link cycle (self-parent, or a
    /// multi-hop loop back to the shape's own id) against the pool's CURRENT
    /// state: checked at the wire boundary (P0 #13) so a malformed/adversarial
    /// buffer can never construct a cycle in the first place. The tree-walking
    /// consumers downstream (`ShapesPool::remove`, the tile re-indexer, the
    /// paint walk, …) keep their own hop-cap/visited-set guards as
    /// defense-in-depth, but THIS check is the primary line of defense.
    ParentCycle,
    /// A RADIAL record or its kind/section combination was invalid. `-9` is
    /// reserved by the wasm export, so this append-only variant uses `-10`.
    InvalidGeometry,
    /// A POSITION references no live receiver node. Recovery must reseed in bulk.
    MissingPositionNode,
}

impl DeltaError {
    #[cfg(feature = "blood")]
    pub(super) fn from_blood_status(status: u32) -> Result<(), Self> {
        let detail = status as u16;
        Err(match status >> 16 {
            0 => return Ok(()),
            1 => Self::Magic,
            2 => Self::Version(detail),
            3 => Self::UnknownOp(detail as u8),
            4 => Self::UnknownKind(detail as u8),
            5 => Self::Truncated,
            7 => Self::BodyLenMismatch,
            10 => Self::InvalidGeometry,
            code => unreachable!("unknown Blood delta status {code}"),
        })
    }

    /// The stable negative FFI status code for this variant; see the mapping
    /// table on the enum's doc comment. `0` is reserved for success (never
    /// returned here); every variant maps to a NEGATIVE `i32`, one-to-one, and
    /// the mapping never changes for an existing variant once shipped (the wasm
    /// ABI + the TS mirror both pin these numbers).
    pub fn code(&self) -> i32 {
        match self {
            DeltaError::Magic => -1,
            DeltaError::Version(_) => -2,
            DeltaError::UnknownOp(_) => -3,
            DeltaError::UnknownKind(_) => -4,
            DeltaError::Truncated => -5,
            DeltaError::BadReorder => -6,
            DeltaError::BodyLenMismatch => -7,
            DeltaError::ParentCycle => -8,
            DeltaError::InvalidGeometry => -10,
            DeltaError::MissingPositionNode => -11,
        }
    }

    /// Stable lowercase-free variant name for the one-shot Rust-side diagnostic
    /// log (`RenderState::apply_deltas`): mirrors `Debug` for the no-payload
    /// variants and folds in the payload for the two that carry one, so the log
    /// line is self-contained without needing `{:?}` on the whole enum.
    pub fn name(&self) -> String {
        match self {
            DeltaError::Magic => "Magic".to_string(),
            DeltaError::Version(v) => format!("Version({v})"),
            DeltaError::UnknownOp(b) => format!("UnknownOp({b})"),
            DeltaError::UnknownKind(b) => format!("UnknownKind({b})"),
            DeltaError::Truncated => "Truncated".to_string(),
            DeltaError::BadReorder => "BadReorder".to_string(),
            DeltaError::BodyLenMismatch => "BodyLenMismatch".to_string(),
            DeltaError::ParentCycle => "ParentCycle".to_string(),
            DeltaError::InvalidGeometry => "InvalidGeometry".to_string(),
            DeltaError::MissingPositionNode => "MissingPositionNode".to_string(),
        }
    }
}
