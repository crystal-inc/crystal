// Shared byte-by-byte v2 buffer + section builders for the apply_delta_v2 test
// suite, plus the per-area sub-test modules. The builders mirror the TS
// `encodeSections.ts` writer so a decode test drives real wire bytes; each
// sub-module below (`sections`, `component_props`, `validation`) consumes them
// via `use super::*`.

mod component_props;
mod instance_overrides;
mod position;
mod sections;
mod validation;

use super::component_props::{PROP_VALUE_BOOL, PROP_VALUE_REF, PROP_VALUE_TEXT};
use crate::delta::generated_layout_v2::{
    BLEND_MULTIPLY, BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION,
    EFFECT_DROP_SHADOW, HEADER_FLAG_BULK, HEADER_SIZE, KIND_ELLIPSE, KIND_FRAME, KIND_RECT,
    OFFSET_BLENDMODE, OFFSET_CORNERRADIUS, OFFSET_CORNERSMOOTHING, OFFSET_FLAGS, OFFSET_H,
    OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY, OFFSET_PARENT, OFFSET_ROTATION, OFFSET_SECTIONMASK,
    OFFSET_W, OFFSET_X, OFFSET_Y, OP_REMOVE, OP_REORDER, OP_UPSERT, PAINT_LINEAR, PAINT_SOLID,
    REMOVE_SIZE, SECTION_BIT_FILLS, STROKE_POSITION_INSIDE, UPSERT_CORE_SIZE,
};

// -- byte-by-byte v2 buffer builders ------------------------------------

/// Write a 12-byte v2 header. `bulk` sets the BULK flag.
fn write_header(buf: &mut Vec<u8>, count: u32, bulk: bool) {
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&count.to_le_bytes());
    let flags: u16 = if bulk { HEADER_FLAG_BULK } else { 0 };
    buf.extend_from_slice(&flags.to_le_bytes());
    debug_assert_eq!(buf.len(), HEADER_SIZE);
}

/// Append one 8-byte record tag (op u8 + pad u8×3 + bodyLen u32).
fn write_tag(buf: &mut Vec<u8>, op: u8, body_len: u32) {
    buf.push(op);
    buf.extend_from_slice(&[0u8; 3]);
    buf.extend_from_slice(&body_len.to_le_bytes());
}

/// Spec for one UPSERT CORE block. Geometry left settable; pads zero.
struct CoreSpec {
    id: u32,
    parent: u32,
    kind: u8,
    flags: u8,
    blend: u8,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rotation: f32,
    opacity: f32,
    corner_radius: [f32; 4],
    corner_smoothing: f32,
    section_mask: u16,
}

impl CoreSpec {
    fn new(id: u32, parent: u32, kind: u8) -> Self {
        Self {
            id,
            parent,
            kind,
            flags: CORE_FLAG_VISIBLE,
            blend: BLEND_NORMAL,
            x: 0.0,
            y: 0.0,
            w: 0.0,
            h: 0.0,
            rotation: 0.0,
            opacity: 1.0,
            corner_radius: [0.0; 4],
            corner_smoothing: 0.0,
            section_mask: 0,
        }
    }
}

/// Build the fixed `UPSERT_CORE_SIZE`-byte CORE block via generated offsets.
fn core_bytes(spec: &CoreSpec) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&spec.id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&spec.parent.to_le_bytes());
    core[OFFSET_KIND] = spec.kind;
    core[OFFSET_FLAGS] = spec.flags;
    core[OFFSET_BLENDMODE] = spec.blend;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&spec.x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&spec.y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&spec.w.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&spec.h.to_le_bytes());
    core[OFFSET_ROTATION..OFFSET_ROTATION + 4].copy_from_slice(&spec.rotation.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&spec.opacity.to_le_bytes());
    for (i, r) in spec.corner_radius.iter().enumerate() {
        let off = OFFSET_CORNERRADIUS + i * 4;
        core[off..off + 4].copy_from_slice(&r.to_le_bytes());
    }
    core[OFFSET_CORNERSMOOTHING..OFFSET_CORNERSMOOTHING + 4]
        .copy_from_slice(&spec.corner_smoothing.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
        .copy_from_slice(&spec.section_mask.to_le_bytes());
    core
}

/// Append a full UPSERT record (tag + CORE + raw section bytes).
fn write_upsert(buf: &mut Vec<u8>, spec: &CoreSpec, sections: &[u8]) {
    write_tag(buf, OP_UPSERT, (UPSERT_CORE_SIZE + sections.len()) as u32);
    buf.extend_from_slice(&core_bytes(spec));
    buf.extend_from_slice(sections);
}

fn write_remove(buf: &mut Vec<u8>, id: u32) {
    write_tag(buf, OP_REMOVE, REMOVE_SIZE as u32);
    buf.extend_from_slice(&id.to_le_bytes());
}

fn write_reorder(buf: &mut Vec<u8>, parent: u32, ids: &[u32]) {
    write_tag(buf, OP_REORDER, (8 + ids.len() * 4) as u32);
    buf.extend_from_slice(&parent.to_le_bytes());
    buf.extend_from_slice(&(ids.len() as u32).to_le_bytes());
    for id in ids {
        buf.extend_from_slice(&id.to_le_bytes());
    }
}

// -- section byte builders (mirror encodeSections.ts) --------------------

/// One FILL item with a solid paint (8 B header + 5 B paint).
fn fill_solid_bytes(visible: bool, blend: u8, opacity: f32, rgba: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.push(u8::from(visible));
    b.push(blend);
    b.extend_from_slice(&[0u8; 2]); // pad
    b.extend_from_slice(&opacity.to_le_bytes());
    b.push(PAINT_SOLID);
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

/// One FILL item with a linear-gradient paint.
fn fill_linear_bytes(opacity: f32, stops: &[(f32, u32)], angle: f32) -> Vec<u8> {
    let mut b = Vec::new();
    b.push(1); // visible
    b.push(BLEND_NORMAL);
    b.extend_from_slice(&[0u8; 2]); // pad
    b.extend_from_slice(&opacity.to_le_bytes());
    b.push(PAINT_LINEAR);
    b.extend_from_slice(&(stops.len() as u16).to_le_bytes());
    for (pos, rgba) in stops {
        b.extend_from_slice(&pos.to_le_bytes());
        b.extend_from_slice(&rgba.to_le_bytes());
    }
    b.extend_from_slice(&angle.to_le_bytes());
    b.push(0); // hasTransform = 0 (axis-aligned)
    b
}

/// One FILL item with an image paint (8 B header + kind + 8 B ImageRef).
fn fill_image_bytes(asset_id: u32, fit: u8) -> Vec<u8> {
    let mut b = Vec::new();
    b.push(1); // visible
    b.push(BLEND_NORMAL);
    b.extend_from_slice(&[0u8; 2]); // pad
    b.extend_from_slice(&1f32.to_le_bytes());
    b.push(6); // PAINT_IMAGE
    b.extend_from_slice(&image_section(asset_id, fit));
    b
}

/// A whole FILLS section: count u16 + items.
fn fills_section(items: &[Vec<u8>]) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&(items.len() as u16).to_le_bytes());
    for item in items {
        b.extend_from_slice(item);
    }
    b
}

/// A whole STROKES section with one inside-aligned solid stroke.
fn strokes_section_one_solid(width: f32, opacity: f32, rgba: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes());
    b.push(1); // visible
    b.push(BLEND_MULTIPLY);
    b.push(STROKE_POSITION_INSIDE);
    b.push(0); // cap (butt)
    b.extend_from_slice(&opacity.to_le_bytes());
    b.extend_from_slice(&width.to_le_bytes());
    b.extend_from_slice(&0f32.to_le_bytes()); // dash phase
    b.extend_from_slice(&0u16.to_le_bytes()); // dashCount 0 → solid
    b.extend_from_slice(&0u16.to_le_bytes()); // pad
    b.push(PAINT_SOLID);
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

/// A whole EFFECTS section with one drop shadow carrying `blend`.
fn effects_section_one_shadow(
    rgba: u32,
    ox: f32,
    oy: f32,
    radius: f32,
    spread: f32,
    blend: u8,
) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes());
    b.push(EFFECT_DROP_SHADOW);
    b.push(1); // visible
    b.push(blend); // blendMode @2
    b.push(0); // pad @3
    b.extend_from_slice(&rgba.to_le_bytes());
    b.extend_from_slice(&ox.to_le_bytes());
    b.extend_from_slice(&oy.to_le_bytes());
    b.extend_from_slice(&radius.to_le_bytes());
    b.extend_from_slice(&spread.to_le_bytes());
    b
}

/// A whole POINTS section.
fn points_section(points: &[(f32, f32)], start: u8, end: u8) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&(points.len() as u16).to_le_bytes());
    b.push(start);
    b.push(end);
    for (x, y) in points {
        b.extend_from_slice(&x.to_le_bytes());
        b.extend_from_slice(&y.to_le_bytes());
    }
    b
}

/// One 28-byte PATH vertex.
fn vertex_bytes(
    x: f32,
    y: f32,
    h_in: (f32, f32),
    h_out: (f32, f32),
    vertex_type: u8,
    handle_flags: u8,
) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&x.to_le_bytes());
    b.extend_from_slice(&y.to_le_bytes());
    b.extend_from_slice(&h_in.0.to_le_bytes());
    b.extend_from_slice(&h_in.1.to_le_bytes());
    b.extend_from_slice(&h_out.0.to_le_bytes());
    b.extend_from_slice(&h_out.1.to_le_bytes());
    b.push(vertex_type);
    b.push(handle_flags);
    b.extend_from_slice(&[0u8; 2]); // pad
    b
}

/// A whole PATH section with one sub-path.
fn path_section(fill_rule: u8, closed: bool, vertices: &[Vec<u8>]) -> Vec<u8> {
    let mut b = Vec::new();
    b.push(fill_rule);
    b.push(0); // pad
    b.extend_from_slice(&1u16.to_le_bytes()); // subPathCount
    b.push(u8::from(closed));
    b.push(0); // pad
    b.extend_from_slice(&(vertices.len() as u16).to_le_bytes());
    for v in vertices {
        b.extend_from_slice(v);
    }
    b
}

/// A whole IMAGE section (8 B).
fn image_section(asset_id: u32, fit: u8) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&asset_id.to_le_bytes());
    b.push(fit);
    b.extend_from_slice(&[0u8; 3]); // pad
    b
}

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
/// nested instance's `mainComponent` binding — `0,0,0` for an outer instance)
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

/// BULK buffer: ellipse id=1 at root with TWO solid fills.
fn buffer_ellipse_two_fills() -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(1, 0, KIND_ELLIPSE);
    spec.section_mask = SECTION_BIT_FILLS;
    // Fill 0: half-opacity red with a STRAIGHT 0x80 alpha byte; fill 1:
    // opaque green. Straight alpha must survive (no premultiplication).
    let sections = fills_section(&[
        fill_solid_bytes(true, BLEND_NORMAL, 0.5, 0xFF000080),
        fill_solid_bytes(true, BLEND_MULTIPLY, 1.0, 0x00FF00FF),
    ]);
    write_upsert(&mut buf, &spec, &sections);
    buf
}

/// BULK buffer: frame id=1 with three rect children 2, 3, 4 (in order).
fn buffer_frame_three_children() -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 4, true);
    write_upsert(&mut buf, &CoreSpec::new(1, 0, KIND_FRAME), &[]);
    for id in 2..=4 {
        write_upsert(&mut buf, &CoreSpec::new(id, 1, KIND_RECT), &[]);
    }
    buf
}
