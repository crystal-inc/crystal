// The COMPONENT-PROPS section (bit 128), dispatched on the node's `kind`: an
// instance carries its `componentProperties` values, a variant-child carries
// its 3 `componentPropertyReferences` def-ids. Hand-walked like TEXT: its
// value-kind bytes never appear in the shared schema.

#[cfg(feature = "blood")]
use super::blood_sections::read_record;
use super::error::DeltaError;
use super::reader::Cursor;
use crate::scene::shape::{Kind, PropValue};

/// Wire byte for a componentProps VALUE's kind (INSTANCE side). `Bool` is the
/// only one the paint walk resolves in B.1a; `Text` / `Ref` round-trip for
/// CP-D / CP-E. Kept local: these never appear in the shared schema (the
/// section is hand-walked like TEXT). `pub(crate)` so the folder's test module
/// builds these value payloads by hand.
pub(crate) const PROP_VALUE_BOOL: u8 = 0;
pub(crate) const PROP_VALUE_TEXT: u8 = 1;
pub(crate) const PROP_VALUE_REF: u8 = 2;

/// Parse the COMPONENT-PROPS section (B.1a + CP-E), dispatched on the node's `kind`.
///
/// Both roles LEAD with three interned ref def-ids `[visible, characters,
/// mainComponent] u32×3` (`0` = unbound): a node's `componentPropertyReferences`.
/// CP-E: the `mainComponent` ref is what a nested instance binds to an outer's
/// INSTANCE_SWAP def; a top-level/outer instance carries `0, 0, 0`.
///
/// * `Kind::Instance` → the refs prefix THEN its `componentProperties` VALUES
///   (`count u16`, then per value `defId u32 + kind u8 + payload`; bool → `u8`,
///   text → `len u32 + UTF-8`, ref → `target u32`). An instance may be BOTH a
///   nested instance controlled by an outer swap AND an outer instance holding its
///   own values, so it carries both: refs on `component_prop_refs`, values on
///   `component_props`.
/// * any other kind (a variant-CHILD) → the refs prefix ONLY, on
///   `component_prop_refs`.
///
/// Refs decode to `None` when all three are unbound.
///
/// Unknown value-kind bytes are `UnknownKind` (fail-fast, like every section);
/// every read is bounds-checked via the `Cursor`, so a malformed section is
/// `Truncated`, never a panic.
#[cfg(not(feature = "blood"))]
#[allow(clippy::type_complexity)]
pub(super) fn parse_component_props(
    c: &mut Cursor,
    kind: &Kind,
) -> Result<(Option<[Option<u32>; 3]>, Option<Vec<(u32, PropValue)>>), DeltaError> {
    // Both roles lead with the three ref def-ids; an instance additionally
    // carries its values after them (a variant-child carries only the refs).
    let visible = c.u32()?;
    let characters = c.u32()?;
    let main_component = c.u32()?;
    let refs = [
        (visible != 0).then_some(visible),
        (characters != 0).then_some(characters),
        (main_component != 0).then_some(main_component),
    ];
    // All-zero → the node carries no refs: decode to None (a top-level instance
    // with only values lands here; a variant-child would not have emitted the
    // section at all if fully unbound, but tolerate it).
    let refs = refs.iter().any(|r| r.is_some()).then_some(refs);

    if matches!(kind, Kind::Instance) {
        let count = c.u16()? as usize;
        // Each value is at least defId(4) + kind(1) = 5 B; cap the reserve.
        let mut values = Vec::with_capacity(count.min(c.remaining() / 5));
        for _ in 0..count {
            let def_id = c.u32()?;
            let kind_byte = c.u8()?;
            let value = match kind_byte {
                PROP_VALUE_BOOL => PropValue::Bool(c.u8()? != 0),
                PROP_VALUE_REF => PropValue::Ref(c.u32()?),
                PROP_VALUE_TEXT => {
                    let len = c.u32()? as usize;
                    let bytes = c.take(len)?;
                    let text = std::str::from_utf8(bytes).map_err(|_| DeltaError::Truncated)?;
                    PropValue::Text(text.to_owned())
                }
                other => return Err(DeltaError::UnknownKind(other)),
            };
            values.push((def_id, value));
        }
        Ok((refs, Some(values)))
    } else {
        Ok((refs, None))
    }
}

#[cfg(feature = "blood")]
#[derive(Default)]
#[repr(C)]
struct WireProps {
    refs: [u32; 3],
    count: u16,
    header_len: u8,
}

#[cfg(feature = "blood")]
#[derive(Default)]
#[repr(C)]
struct WireProp {
    def_id: u32,
    ref_id: u32,
    text_len: u32,
    kind: u8,
    boolean: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_component_props(
        bytes: *const u8,
        len: usize,
        instance: bool,
        out: *mut WireProps,
    ) -> u32;
    fn crystal_scene_component_value(bytes: *const u8, len: usize, out: *mut WireProp) -> u32;
}

#[cfg(feature = "blood")]
#[allow(clippy::type_complexity)]
pub(super) fn parse_component_props(
    c: &mut Cursor,
    kind: &Kind,
) -> Result<(Option<[Option<u32>; 3]>, Option<Vec<(u32, PropValue)>>), DeltaError> {
    let is_instance = matches!(kind, Kind::Instance);
    let bytes = &c.buf[c.pos..c.end];
    let mut header = WireProps::default();
    // SAFETY: bytes is borrowed for this call and header is initialized and disjoint.
    let status = crate::blood::checked(|| unsafe {
        crystal_scene_component_props(bytes.as_ptr(), bytes.len(), is_instance, &mut header)
    });
    DeltaError::from_blood_status(status)?;
    c.skip(header.header_len as usize)?;
    let refs = header.refs.map(|id| (id != 0).then_some(id));
    let refs = refs.iter().any(Option::is_some).then_some(refs);
    if !is_instance {
        return Ok((refs, None));
    }

    let mut values = Vec::with_capacity((header.count as usize).min(c.remaining() / 5));
    for _ in 0..header.count {
        let wire = read_record(c, crystal_scene_component_value)?;
        let value = match wire.kind {
            PROP_VALUE_BOOL => {
                c.skip(6)?;
                PropValue::Bool(wire.boolean)
            }
            PROP_VALUE_REF => {
                c.skip(9)?;
                PropValue::Ref(wire.ref_id)
            }
            PROP_VALUE_TEXT => {
                c.skip(9)?;
                let text = c.take(wire.text_len as usize)?;
                // SAFETY: Blood validated the exact property text as UTF-8.
                PropValue::Text(unsafe { std::str::from_utf8_unchecked(text) }.to_owned())
            }
            kind => unreachable!("validated component property kind {kind}"),
        };
        values.push((wire.def_id, value));
    }
    Ok((refs, Some(values)))
}
