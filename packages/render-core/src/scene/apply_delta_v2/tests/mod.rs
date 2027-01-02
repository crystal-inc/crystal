// Shared byte-by-byte v2 buffer + section builders for the apply_delta_v2 test
// suite, plus the per-area sub-test modules. The builders mirror the TS
// `encodeSections.ts` writer so a decode test drives real wire bytes; each
// sub-module below (`sections`, `component_props`, `validation`) consumes them
// via `use super::*`.

mod component_props;
mod fills;
mod instance_overrides;
mod long_counts;
mod position;
mod sections;
mod validation;

use super::component_props::{PROP_VALUE_BOOL, PROP_VALUE_REF, PROP_VALUE_TEXT};

use crate::testing::delta::*;

// -- COMPONENT PROPS section builders (mirror encodeSections.ts) ---------

/// The VALUES portion of an INSTANCE componentProps section: count u16 + per
/// value `defId u32 + kind u8 + payload`. On the wire it follows the refs
/// prefix (see `instance_component_props`). `values` are pre-flattened `(defId,
/// kind, payload-bytes)` tuples so a test can drive bool / text / ref directly.
fn component_props_values(values: &[(u32, u8, Vec<u8>)]) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&(values.len() as u16).to_le_bytes());
    for (def_id, kind, payload) in values {
        b.extend_from_slice(&def_id.to_le_bytes());
        b.push(*kind);
        b.extend_from_slice(payload);
    }
    b
}

/// A componentPropertyRefs block: visible / characters / mainComponent
/// interned def-ids (u32×3, 0 = unbound). This is the WHOLE section for a
/// variant-CHILD, and the PREFIX of an instance's section.
fn component_prop_refs(visible: u32, characters: u32, main_component: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&visible.to_le_bytes());
    b.extend_from_slice(&characters.to_le_bytes());
    b.extend_from_slice(&main_component.to_le_bytes());
    b
}

/// A full INSTANCE componentProps section (CP-E): the refs prefix (u32×3, a
/// nested instance's `mainComponent` binding: `0,0,0` for an outer instance)
/// followed by the values portion.
fn instance_component_props(refs: (u32, u32, u32), values: &[(u32, u8, Vec<u8>)]) -> Vec<u8> {
    let mut b = component_prop_refs(refs.0, refs.1, refs.2);
    b.extend_from_slice(&component_props_values(values));
    b
}

/// A bool value payload (1 B).
fn prop_bool(v: bool) -> (u8, Vec<u8>) {
    (PROP_VALUE_BOOL, vec![u8::from(v)])
}
/// A text value payload (len u32 + UTF-8 bytes).
fn prop_text(s: &str) -> (u8, Vec<u8>) {
    let mut p = Vec::new();
    p.extend_from_slice(&(s.len() as u32).to_le_bytes());
    p.extend_from_slice(s.as_bytes());
    (PROP_VALUE_TEXT, p)
}
/// A ref value payload (target u32).
fn prop_ref(target: u32) -> (u8, Vec<u8>) {
    (PROP_VALUE_REF, target.to_le_bytes().to_vec())
}
