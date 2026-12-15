//! Byte-level v2 delta writers for tests: the one place test code spells out
//! the wire the TS `DeltaSerializerV2` / `encodeSections.ts` writer emits.
//!
//! Every reader test (`scene::apply_delta_v2`), the delta fuzzer and the Metal
//! integration tests build their buffers here, so a change to the record or
//! section layout is one edit. Field offsets come from the generated
//! `generated_layout_v2` constants; the section bodies mirror
//! `encodeSections.ts` and `scene/apply_delta_v2/sections.rs`.
use std::borrow::Cow;

use crate::delta::generated_layout_v2::{
    AUTO_RESIZE_FIXED, TEXT_ALIGN_LEFT, TEXT_CONTAINER_HEADER_SIZE,
    TEXT_CONTAINER_OFFSET_AUTORESIZE, TEXT_CONTAINER_OFFSET_MAXLINES,
    TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT, TEXT_CONTAINER_OFFSET_TEXTTRUNCATION,
    TEXT_CONTAINER_OFFSET_VERTICALALIGN, TEXT_PARAGRAPH_HEADER_SIZE,
    TEXT_PARAGRAPH_OFFSET_SPANCOUNT, TEXT_PARAGRAPH_OFFSET_TEXTALIGN, TEXT_SPAN_OFFSET_BYTELEN,
    TEXT_SPAN_OFFSET_FILLSBYTELENGTH, TEXT_SPAN_OFFSET_FONTID, TEXT_SPAN_OFFSET_FONTSIZE,
    TEXT_SPAN_OFFSET_FONTWEIGHT, TEXT_SPAN_RECORD_SIZE, TEXT_TRUNCATION_NONE, VERTICAL_ALIGN_TOP,
};
use crate::delta::generated_layout_v2::{
    BLEND_MULTIPLY, BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION,
    EFFECT_DROP_SHADOW, HEADER_FLAG_BULK, HEADER_SIZE, KIND_ELLIPSE, KIND_FRAME, KIND_RECT,
    OFFSET_BLENDMODE, OFFSET_CORNERRADIUS, OFFSET_CORNERSMOOTHING, OFFSET_FLAGS, OFFSET_H,
    OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY, OFFSET_PARENT, OFFSET_ROTATION, OFFSET_SECTIONMASK,
    OFFSET_W, OFFSET_X, OFFSET_Y, OFFSET__RESERVED, OP_REMOVE, OP_REORDER, OP_UPSERT, PAINT_LINEAR,
    PAINT_SOLID, REMOVE_SIZE, SECTION_BIT_FILLS, STROKE_POSITION_INSIDE, UPSERT_CORE_SIZE,
};

// -- header and record tags ---------------------------------------------------

/// A 12-byte v2 header: magic, version, record count, flags.
pub fn header(count: u32, flags: u16) -> Vec<u8> {
    let mut buf = Vec::with_capacity(HEADER_SIZE);
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&count.to_le_bytes());
    buf.extend_from_slice(&flags.to_le_bytes());
    buf
}

/// A header carrying the BULK flag (the buffer replaces the whole scene).
pub fn bulk_header(count: u32) -> Vec<u8> {
    header(count, HEADER_FLAG_BULK)
}

/// Append a header to `buf`. `bulk` sets the BULK flag.
pub fn write_header(buf: &mut Vec<u8>, count: u32, bulk: bool) {
    buf.extend_from_slice(&header(count, if bulk { HEADER_FLAG_BULK } else { 0 }));
}

/// Append one 8-byte record tag (op u8 + pad u8x3 + bodyLen u32).
pub fn write_tag(buf: &mut Vec<u8>, op: u8, body_len: u32) {
    buf.push(op);
    buf.extend_from_slice(&[0u8; 3]);
    buf.extend_from_slice(&body_len.to_le_bytes());
}

// -- UPSERT CORE block --------------------------------------------------------

/// One UPSERT CORE block. Every field is settable; anything not listed stays
/// zero, as the TS writer leaves it.
#[derive(Clone, Debug)]
pub struct CoreSpec {
    pub id: u32,
    pub parent: u32,
    pub kind: u8,
    pub flags: u8,
    pub blend: u8,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub rotation: f32,
    pub opacity: f32,
    pub corner_radius: [f32; 4],
    pub corner_smoothing: f32,
    pub section_mask: u16,
    pub reserved: u32,
}

impl CoreSpec {
    /// A visible, normal-blend, fully opaque node with an empty box.
    pub fn new(id: u32, parent: u32, kind: u8) -> Self {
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
            reserved: 0,
        }
    }

    /// [`CoreSpec::new`] placed at `(x, y)` with size `w x h`, carrying the
    /// sections in `mask`.
    #[allow(clippy::too_many_arguments)]
    pub fn boxed(
        id: u32,
        parent: u32,
        kind: u8,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        mask: u16,
    ) -> Self {
        Self {
            x,
            y,
            w,
            h,
            section_mask: mask,
            ..Self::new(id, parent, kind)
        }
    }

    /// The fixed `UPSERT_CORE_SIZE`-byte CORE block.
    pub fn bytes(&self) -> Vec<u8> {
        let mut core = vec![0u8; UPSERT_CORE_SIZE];
        let mut put = |at: usize, bytes: &[u8]| core[at..at + bytes.len()].copy_from_slice(bytes);
        put(OFFSET_ID, &self.id.to_le_bytes());
        put(OFFSET_PARENT, &self.parent.to_le_bytes());
        put(OFFSET_KIND, &[self.kind]);
        put(OFFSET_FLAGS, &[self.flags]);
        put(OFFSET_BLENDMODE, &[self.blend]);
        put(OFFSET_X, &self.x.to_le_bytes());
        put(OFFSET_Y, &self.y.to_le_bytes());
        put(OFFSET_W, &self.w.to_le_bytes());
        put(OFFSET_H, &self.h.to_le_bytes());
        put(OFFSET_ROTATION, &self.rotation.to_le_bytes());
        put(OFFSET_OPACITY, &self.opacity.to_le_bytes());
        for (i, r) in self.corner_radius.iter().enumerate() {
            put(OFFSET_CORNERRADIUS + i * 4, &r.to_le_bytes());
        }
        put(OFFSET_CORNERSMOOTHING, &self.corner_smoothing.to_le_bytes());
        put(OFFSET_SECTIONMASK, &self.section_mask.to_le_bytes());
        put(OFFSET__RESERVED, &self.reserved.to_le_bytes());
        core
    }
}

/// The CORE block of a visible, opaque, normal-blend node: the common case.
#[allow(clippy::too_many_arguments)]
pub fn core_bytes(
    id: u32,
    parent: u32,
    kind: u8,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    mask: u16,
) -> Vec<u8> {
    CoreSpec::boxed(id, parent, kind, x, y, w, h, mask).bytes()
}

/// Anything [`write_upsert`] can take as the CORE block: raw bytes or a spec.
pub trait CoreBlock {
    fn core_block(&self) -> Cow<'_, [u8]>;
}

impl CoreBlock for [u8] {
    fn core_block(&self) -> Cow<'_, [u8]> {
        Cow::Borrowed(self)
    }
}

impl CoreBlock for Vec<u8> {
    fn core_block(&self) -> Cow<'_, [u8]> {
        Cow::Borrowed(self)
    }
}

impl CoreBlock for CoreSpec {
    fn core_block(&self) -> Cow<'_, [u8]> {
        Cow::Owned(self.bytes())
    }
}

// -- records ------------------------------------------------------------------

/// Append a full UPSERT record (tag + CORE + raw section bytes).
pub fn write_upsert(buf: &mut Vec<u8>, core: &(impl CoreBlock + ?Sized), sections: &[u8]) {
    let core = core.core_block();
    write_tag(buf, OP_UPSERT, (core.len() + sections.len()) as u32);
    buf.extend_from_slice(&core);
    buf.extend_from_slice(sections);
}

/// One complete UPSERT record as its own buffer, for [`delta`].
pub fn upsert_record(core: &(impl CoreBlock + ?Sized), sections: &[u8]) -> Vec<u8> {
    let mut record = Vec::new();
    write_upsert(&mut record, core, sections);
    record
}

/// A whole delta: a header counting `records`, then each complete record.
pub fn delta(bulk: bool, records: &[Vec<u8>]) -> Vec<u8> {
    let mut buf = header(
        records.len() as u32,
        if bulk { HEADER_FLAG_BULK } else { 0 },
    );
    for record in records {
        buf.extend_from_slice(record);
    }
    buf
}

/// Append a REMOVE record.
pub fn write_remove(buf: &mut Vec<u8>, id: u32) {
    write_tag(buf, OP_REMOVE, REMOVE_SIZE as u32);
    buf.extend_from_slice(&id.to_le_bytes());
}

/// Append a REORDER record: `parent`'s complete child list, in paint order.
pub fn write_reorder(buf: &mut Vec<u8>, parent: u32, ids: &[u32]) {
    write_tag(buf, OP_REORDER, (8 + ids.len() * 4) as u32);
    buf.extend_from_slice(&parent.to_le_bytes());
    buf.extend_from_slice(&(ids.len() as u32).to_le_bytes());
    for id in ids {
        buf.extend_from_slice(&id.to_le_bytes());
    }
}

// -- sections -----------------------------------------------------------------

/// One FILL item with a solid paint (8 B header + 5 B paint).
pub fn fill_solid_bytes(visible: bool, blend: u8, opacity: f32, rgba: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.push(u8::from(visible));
    b.push(blend);
    b.extend_from_slice(&[0u8; 2]); // pad
    b.extend_from_slice(&opacity.to_le_bytes());
    b.push(PAINT_SOLID);
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

/// One FILL item with an axis-aligned linear-gradient paint.
pub fn fill_linear_bytes(opacity: f32, stops: &[(f32, u32)], angle: f32) -> Vec<u8> {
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
pub fn fill_image_bytes(asset_id: u32, fit: u8) -> Vec<u8> {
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
pub fn fills_section(items: &[Vec<u8>]) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&(items.len() as u16).to_le_bytes());
    for item in items {
        b.extend_from_slice(item);
    }
    b
}

/// A FILLS section with one visible, opaque, normal-blend solid fill.
pub fn solid_fills(rgba: u32) -> Vec<u8> {
    fills_section(&[fill_solid_bytes(true, BLEND_NORMAL, 1.0, rgba)])
}

/// A whole STROKES section with one inside-aligned, multiply-blend solid stroke.
pub fn strokes_section_one_solid(width: f32, opacity: f32, rgba: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes());
    b.push(1); // visible
    b.push(BLEND_MULTIPLY);
    b.push(STROKE_POSITION_INSIDE);
    b.push(0); // cap (butt)
    b.extend_from_slice(&opacity.to_le_bytes());
    b.extend_from_slice(&width.to_le_bytes());
    b.extend_from_slice(&0f32.to_le_bytes()); // dash phase
    b.extend_from_slice(&0u16.to_le_bytes()); // dashCount 0 means solid
    b.extend_from_slice(&0u16.to_le_bytes()); // pad
    b.push(PAINT_SOLID);
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

/// A whole EFFECTS section with one drop shadow carrying `blend`.
pub fn effects_section_one_shadow(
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
pub fn points_section(points: &[(f32, f32)], start: u8, end: u8) -> Vec<u8> {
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
pub fn vertex_bytes(
    x: f32,
    y: f32,
    h_in: (f32, f32),
    h_out: (f32, f32),
    vertex_type: u8,
    handle_flags: u8,
) -> Vec<u8> {
    let mut b = Vec::new();
    for v in [x, y, h_in.0, h_in.1, h_out.0, h_out.1] {
        b.extend_from_slice(&v.to_le_bytes());
    }
    b.push(vertex_type);
    b.push(handle_flags);
    b.extend_from_slice(&[0u8; 2]); // pad
    b
}

/// A whole PATH section with one sub-path.
pub fn path_section(fill_rule: u8, closed: bool, vertices: &[Vec<u8>]) -> Vec<u8> {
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

/// A whole IMAGE section (8 B): asset id + fit + pad.
pub fn image_section(asset_id: u32, fit: u8) -> Vec<u8> {
    let mut b = Vec::with_capacity(8);
    b.extend_from_slice(&asset_id.to_le_bytes());
    b.push(fit);
    b.extend_from_slice(&[0u8; 3]); // pad
    b
}

/// One span per paragraph. Fill records follow each span; UTF-8 is one trailing blob.
/// Byte input also supports deliberately malformed UTF-8 fixtures in decoder fuzz tests.
pub fn solid_text_section(
    text: impl AsRef<[u8]>,
    font_id: u32,
    font_size: f32,
    rgba: u32,
    paragraphs: u16,
) -> Vec<u8> {
    let text = text.as_ref();
    let mut out = vec![0; TEXT_CONTAINER_HEADER_SIZE];
    out[TEXT_CONTAINER_OFFSET_AUTORESIZE] = AUTO_RESIZE_FIXED;
    out[TEXT_CONTAINER_OFFSET_VERTICALALIGN] = VERTICAL_ALIGN_TOP;
    out[TEXT_CONTAINER_OFFSET_TEXTTRUNCATION] = TEXT_TRUNCATION_NONE;
    out[TEXT_CONTAINER_OFFSET_MAXLINES..TEXT_CONTAINER_OFFSET_MAXLINES + 4]
        .copy_from_slice(&(-1i32).to_le_bytes());
    out[TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT..TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT + 2]
        .copy_from_slice(&paragraphs.to_le_bytes());
    let fills = solid_fills(rgba);
    for _ in 0..paragraphs {
        let mut paragraph = vec![0; TEXT_PARAGRAPH_HEADER_SIZE];
        paragraph[TEXT_PARAGRAPH_OFFSET_SPANCOUNT..TEXT_PARAGRAPH_OFFSET_SPANCOUNT + 2]
            .copy_from_slice(&1u16.to_le_bytes());
        paragraph[TEXT_PARAGRAPH_OFFSET_TEXTALIGN] = TEXT_ALIGN_LEFT;
        out.extend_from_slice(&paragraph);
        let mut span = vec![0; TEXT_SPAN_RECORD_SIZE];
        span[TEXT_SPAN_OFFSET_FONTID..TEXT_SPAN_OFFSET_FONTID + 4]
            .copy_from_slice(&font_id.to_le_bytes());
        span[TEXT_SPAN_OFFSET_BYTELEN..TEXT_SPAN_OFFSET_BYTELEN + 4]
            .copy_from_slice(&(text.len() as u32).to_le_bytes());
        span[TEXT_SPAN_OFFSET_FONTSIZE..TEXT_SPAN_OFFSET_FONTSIZE + 4]
            .copy_from_slice(&font_size.to_le_bytes());
        span[TEXT_SPAN_OFFSET_FONTWEIGHT..TEXT_SPAN_OFFSET_FONTWEIGHT + 4]
            .copy_from_slice(&400i32.to_le_bytes());
        span[TEXT_SPAN_OFFSET_FILLSBYTELENGTH..TEXT_SPAN_OFFSET_FILLSBYTELENGTH + 4]
            .copy_from_slice(&(fills.len() as u32).to_le_bytes());
        out.extend_from_slice(&span);
        out.extend_from_slice(&fills);
    }
    for _ in 0..paragraphs {
        out.extend_from_slice(text);
    }
    out
}

// -- shared reader fixtures ---------------------------------------------------

/// BULK buffer: ellipse id=1 at root with TWO solid fills.
pub fn buffer_ellipse_two_fills() -> Vec<u8> {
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
pub fn buffer_frame_three_children() -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 4, true);
    write_upsert(&mut buf, &CoreSpec::new(1, 0, KIND_FRAME), &[]);
    for id in 2..=4 {
        write_upsert(&mut buf, &CoreSpec::new(id, 1, KIND_RECT), &[]);
    }
    buf
}
