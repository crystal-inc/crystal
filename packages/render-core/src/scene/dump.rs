// Deterministic, cross-language pool dump. Emits the SAME canonical JSON string
// that the TS side produces from the same delta bytes: the equality of these
// two strings is the cross-language proof (TS writer ↔ Rust reader agree).
//
// Canonical form (must match `genFixturesV2.test.ts` byte-for-byte):
//   * top level `{"roots":[ordered root ids],"shapes":[…]}`: `roots` (and each
//     shape's `children`) carry the pool's ORDERED child lists, so a REORDER's
//     effect is part of the canonical state, not just parent links;
//   * `shapes` sorted ASCENDING by `id`, each object built by hand, keys in a
//     FIXED order, COMPACT (no spaces);
//   * every float is emitted as its f32 BITS reinterpreted as an unsigned u32
//     (`f32::to_bits`), never a decimal string: bits are exact and immune to
//     f32-vs-f64 decimal-formatting divergence;
//   * `kind` is the lowercase string; enum bytes dump as their wire values.

use crate::delta::generated_layout_v2::{
    PAINT_ANGULAR, PAINT_DIAMOND, PAINT_IMAGE, PAINT_LINEAR, PAINT_PROGRAM, PAINT_RADIAL,
    PAINT_SOLID,
};

use super::paint_data::{
    Effect, Fill, GradientStop, ImageRef, Paint, PathData, PointsData, Stroke,
};
use super::shape::{Kind, PropValue, RadialShapeData, Shape};
use super::shapes_pool::{ShapesPool, ROOT_PARENT};
use crate::text::doc::{TextData, TextParagraph, TextSpan};

/// Lowercase canonical kind string used in the dump.
fn kind_str(kind: &Kind) -> &'static str {
    match kind {
        Kind::Rect => "rect",
        Kind::Frame => "frame",
        Kind::Ellipse => "ellipse",
        Kind::Line => "line",
        Kind::Arrow => "arrow",
        Kind::Path => "path",
        Kind::Slice => "slice",
        Kind::Section => "section",
        Kind::Image => "image",
        Kind::Instance => "instance",
        Kind::Text => "text",
        Kind::Group => "group",
        Kind::Polygon => "polygon",
        Kind::Star => "star",
    }
}

fn push_bits(out: &mut String, v: f32) {
    out.push_str(&v.to_bits().to_string());
}

fn push_bool(out: &mut String, b: bool) {
    out.push_str(if b { "true" } else { "false" });
}

fn push_u32(out: &mut String, v: u32) {
    out.push_str(&v.to_string());
}

/// `[x_bits,y_bits]` for an (f32, f32) pair.
fn write_pair_bits(out: &mut String, pair: (f32, f32)) {
    out.push('[');
    push_bits(out, pair.0);
    out.push(',');
    push_bits(out, pair.1);
    out.push(']');
}

fn write_id_list(out: &mut String, ids: &[u32]) {
    out.push('[');
    for (i, id) in ids.iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        push_u32(out, *id);
    }
    out.push(']');
}

fn write_stops(out: &mut String, stops: &[GradientStop]) {
    out.push('[');
    for (i, stop) in stops.iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        out.push_str("{\"position_bits\":");
        push_bits(out, stop.position);
        out.push_str(",\"rgba\":");
        push_u32(out, stop.rgba);
        out.push('}');
    }
    out.push(']');
}

/// Emit `,"transform_bits":[b0,…,b5]` ONLY when the gradient carries a
/// transform. An absent transform emits nothing, so every existing
/// axis-aligned-gradient fixture dumps byte-identically to before.
fn write_gradient_transform(out: &mut String, transform: &Option<[f32; 6]>) {
    if let Some(t) = transform {
        out.push_str(",\"transform_bits\":[");
        for (i, v) in t.iter().enumerate() {
            if i != 0 {
                out.push(',');
            }
            push_bits(out, *v);
        }
        out.push(']');
    }
}

/// Paint object keyed by the wire `type` byte.
fn write_paint(out: &mut String, paint: &Paint) {
    out.push_str("{\"type\":");
    match paint {
        Paint::Solid { rgba } => {
            push_u32(out, PAINT_SOLID as u32);
            out.push_str(",\"rgba\":");
            push_u32(out, *rgba);
        }
        Paint::Image { image } => {
            push_u32(out, PAINT_IMAGE as u32);
            out.push_str(",\"image\":");
            write_image(out, image);
        }
        Paint::Program { wire_id, knobs } => {
            push_u32(out, PAINT_PROGRAM as u32);
            out.push_str(",\"program\":");
            write_program(out, *wire_id, knobs);
        }
        Paint::Linear {
            stops,
            angle,
            transform,
        } => {
            push_u32(out, PAINT_LINEAR as u32);
            out.push_str(",\"stops\":");
            write_stops(out, stops);
            out.push_str(",\"angle_bits\":");
            push_bits(out, *angle);
            write_gradient_transform(out, transform);
        }
        Paint::Radial {
            stops,
            center,
            radius,
            transform,
        } => {
            push_u32(out, PAINT_RADIAL as u32);
            out.push_str(",\"stops\":");
            write_stops(out, stops);
            out.push_str(",\"center_bits\":");
            write_pair_bits(out, *center);
            out.push_str(",\"radius_bits\":");
            write_pair_bits(out, *radius);
            write_gradient_transform(out, transform);
        }
        Paint::Angular {
            stops,
            center,
            angle,
            transform,
        } => {
            push_u32(out, PAINT_ANGULAR as u32);
            out.push_str(",\"stops\":");
            write_stops(out, stops);
            out.push_str(",\"center_bits\":");
            write_pair_bits(out, *center);
            out.push_str(",\"angle_bits\":");
            push_bits(out, *angle);
            write_gradient_transform(out, transform);
        }
        Paint::Diamond {
            stops,
            center,
            radius,
            transform,
        } => {
            push_u32(out, PAINT_DIAMOND as u32);
            out.push_str(",\"stops\":");
            write_stops(out, stops);
            out.push_str(",\"center_bits\":");
            write_pair_bits(out, *center);
            out.push_str(",\"radius_bits\":");
            write_pair_bits(out, *radius);
            write_gradient_transform(out, transform);
        }
    }
    out.push('}');
}

fn write_fill(out: &mut String, fill: &Fill) {
    out.push_str("{\"visible\":");
    push_bool(out, fill.visible);
    out.push_str(",\"blend_mode\":");
    push_u32(out, fill.blend_mode.to_byte() as u32);
    out.push_str(",\"opacity_bits\":");
    push_bits(out, fill.opacity);
    out.push_str(",\"paint\":");
    write_paint(out, &fill.paint);
    out.push('}');
}

fn write_stroke(out: &mut String, stroke: &Stroke) {
    out.push_str("{\"visible\":");
    push_bool(out, stroke.visible);
    out.push_str(",\"blend_mode\":");
    push_u32(out, stroke.blend_mode.to_byte() as u32);
    out.push_str(",\"position\":");
    push_u32(out, stroke.position.to_byte() as u32);
    out.push_str(",\"cap\":");
    push_u32(out, stroke.cap.to_byte() as u32);
    out.push_str(",\"opacity_bits\":");
    push_bits(out, stroke.opacity);
    out.push_str(",\"width_bits\":");
    push_bits(out, stroke.width);
    // Dash pattern: intervals as an f32-bits array (empty = solid), then the
    // phase; mirrors the TS `strokeJson` twin so the dumps agree on the NEW
    // bytes rather than passing by mutual omission.
    out.push_str(",\"dash_bits\":");
    write_f32_bits_array(out, &stroke.dash);
    out.push_str(",\"dash_phase_bits\":");
    push_bits(out, stroke.dash_phase);
    out.push_str(",\"paint\":");
    write_paint(out, &stroke.paint);
    out.push('}');
}

fn write_effect(out: &mut String, effect: &Effect) {
    out.push_str("{\"type\":");
    push_u32(out, effect.kind.to_byte() as u32);
    out.push_str(",\"visible\":");
    push_bool(out, effect.visible);
    // How the effect result composites (absent → normal, like fills/strokes):
    // dumped so the wire byte is under cross-language test, not mutually omitted.
    out.push_str(",\"blend_mode\":");
    push_u32(out, effect.blend_mode.to_byte() as u32);
    out.push_str(",\"rgba\":");
    push_u32(out, effect.rgba);
    out.push_str(",\"offset_bits\":");
    write_pair_bits(out, effect.offset);
    out.push_str(",\"radius_bits\":");
    push_bits(out, effect.radius);
    out.push_str(",\"spread_bits\":");
    push_bits(out, effect.spread);
    if let Some(program) = &effect.program {
        out.push_str(",\"program\":");
        write_program(out, program.wire_id, &program.knobs);
    }
    out.push('}');
}

/// A program use: its interned wire id and the knob floats (as bits).
fn write_program(out: &mut String, wire_id: u32, knobs: &[f32]) {
    out.push_str("{\"wire_id\":");
    push_u32(out, wire_id);
    out.push_str(",\"knob_bits\":[");
    for (i, knob) in knobs.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        push_bits(out, *knob);
    }
    out.push_str("]}");
}

fn write_points(out: &mut String, points: &PointsData) {
    out.push_str("{\"start_endpoint\":");
    push_u32(out, points.start_endpoint.to_byte() as u32);
    out.push_str(",\"end_endpoint\":");
    push_u32(out, points.end_endpoint.to_byte() as u32);
    out.push_str(",\"points_bits\":[");
    for (i, p) in points.points.iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        write_pair_bits(out, *p);
    }
    out.push_str("]}");
}

fn write_path(out: &mut String, path: &PathData) {
    out.push_str("{\"fill_rule\":");
    push_u32(out, path.fill_rule.to_byte() as u32);
    out.push_str(",\"sub_paths\":[");
    for (i, sub) in path.sub_paths.iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        out.push_str("{\"closed\":");
        push_bool(out, sub.closed);
        out.push_str(",\"vertices\":[");
        for (j, v) in sub.vertices.iter().enumerate() {
            if j != 0 {
                out.push(',');
            }
            out.push_str("{\"x_bits\":");
            push_bits(out, v.x);
            out.push_str(",\"y_bits\":");
            push_bits(out, v.y);
            out.push_str(",\"handle_in_bits\":");
            match v.handle_in {
                Some(h) => write_pair_bits(out, h),
                None => out.push_str("null"),
            }
            out.push_str(",\"handle_out_bits\":");
            match v.handle_out {
                Some(h) => write_pair_bits(out, h),
                None => out.push_str("null"),
            }
            out.push_str(",\"vertex_type\":");
            push_u32(out, v.vertex_type.to_byte() as u32);
            out.push('}');
        }
        out.push_str("]}");
    }
    out.push_str("]}");
}

fn write_radial(out: &mut String, radial: &RadialShapeData) {
    out.push_str("{\"point_count\":");
    out.push_str(&radial.point_count.to_string());
    out.push_str(",\"inner_ratio_bits\":");
    match radial.inner_ratio {
        Some(inner_ratio) => push_bits(out, inner_ratio),
        None => out.push_str("null"),
    }
    out.push('}');
}

fn write_image(out: &mut String, image: &ImageRef) {
    out.push_str("{\"asset_id\":");
    push_u32(out, image.asset_id);
    out.push_str(",\"fit\":");
    push_u32(out, image.fit.to_byte() as u32);
    // Optional tone / crop / tile blocks: floats dumped as their f32 bit
    // pattern (like every other float here), so the TS `imageJson` twin can
    // byte-match without float-formatting ambiguity. `null` when absent.
    out.push_str(",\"adjust_bits\":");
    match &image.adjust {
        Some(a) => write_f32_bits_array(out, a),
        None => out.push_str("null"),
    }
    out.push_str(",\"crop_bits\":");
    match &image.crop {
        Some(m) => write_f32_bits_array(out, m),
        None => out.push_str("null"),
    }
    out.push_str(",\"tile_scale_bits\":");
    match image.tile_scale {
        Some(s) => push_bits(out, s),
        None => out.push_str("null"),
    }
    if image.pixelated {
        out.push_str(",\"pixelated\":true");
    }
    out.push('}');
}

/// One componentProps VALUE (B.1a): `{"kind":<byte>,…}` keyed by the wire kind
/// byte (bool 0 / text 1 / ref 2), matching the TS `propValueJson` twin.
fn write_prop_value(out: &mut String, value: &PropValue) {
    out.push_str("{\"kind\":");
    match value {
        PropValue::Bool(b) => {
            push_u32(out, 0);
            out.push_str(",\"bool\":");
            push_bool(out, *b);
        }
        PropValue::Text(s) => {
            push_u32(out, 1);
            out.push_str(",\"text\":");
            push_json_string(out, s);
        }
        PropValue::Ref(r) => {
            push_u32(out, 2);
            out.push_str(",\"ref\":");
            push_u32(out, *r);
        }
    }
    out.push('}');
}

/// Append `[b0,b1,…]`: each element as its f32 bit pattern (`push_bits`).
fn write_f32_bits_array(out: &mut String, values: &[f32]) {
    out.push('[');
    for (i, v) in values.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        push_bits(out, *v);
    }
    out.push(']');
}

/// Append a JSON string literal (quotes + escapes): mirrors `JSON.stringify`
/// of a string so the span `text` dumps byte-identically to the TS side.
fn push_json_string(out: &mut String, s: &str) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0C}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn write_span(out: &mut String, span: &TextSpan) {
    out.push_str("{\"font_id\":");
    push_u32(out, span.font_id);
    out.push_str(",\"pm_start\":");
    push_u32(out, span.pm_start);
    out.push_str(",\"font_size_bits\":");
    push_bits(out, span.font_size);
    out.push_str(",\"font_weight\":");
    out.push_str(&span.font_weight.to_string());
    out.push_str(",\"fills\":[");
    for (index, fill) in span.fills.iter().enumerate() {
        if index > 0 {
            out.push(',');
        }
        write_fill(out, fill);
    }
    out.push(']');
    out.push_str(",\"letter_spacing_bits\":");
    push_bits(out, span.letter_spacing);
    out.push_str(",\"letter_spacing_unit\":");
    push_u32(out, span.letter_spacing_unit.to_byte() as u32);
    out.push_str(",\"line_height_bits\":");
    push_bits(out, span.line_height);
    out.push_str(",\"line_height_unit\":");
    push_u32(out, span.line_height_unit.to_byte() as u32);
    out.push_str(",\"font_style\":");
    push_u32(out, u32::from(span.italic));
    out.push_str(",\"text_case\":");
    push_u32(out, span.text_case.to_byte() as u32);
    out.push_str(",\"text_decoration\":");
    push_u32(out, span.decoration.to_byte() as u32);
    out.push_str(",\"decoration_style\":");
    push_u32(out, span.decoration_style as u32);
    out.push_str(",\"decoration_color\":");
    push_u32(out, span.decoration_color);
    out.push_str(",\"decoration_thickness_bits\":");
    push_bits(out, span.decoration_thickness);
    out.push_str(",\"decoration_offset_bits\":");
    push_bits(out, span.decoration_offset);
    out.push_str(",\"text\":");
    push_json_string(out, &span.text);
    out.push('}');
}

fn write_paragraph(out: &mut String, p: &TextParagraph) {
    out.push_str("{\"text_align\":");
    push_u32(out, p.align.to_byte() as u32);
    out.push_str(",\"list_style\":");
    push_u32(out, p.list_style.to_byte() as u32);
    out.push_str(",\"paragraph_spacing_bits\":");
    push_bits(out, p.paragraph_spacing);
    out.push_str(",\"paragraph_indent_bits\":");
    push_bits(out, p.paragraph_indent);
    out.push_str(",\"list_level\":");
    push_u32(out, p.list_level as u32);
    // Omitted zero preserves canonical dumps of pre-strategy fixtures.
    if !matches!(p.wrap_strategy, crate::text::doc::TextWrapStrategy::Wrap) {
        out.push_str(",\"wrap_strategy\":");
        push_u32(
            out,
            match p.wrap_strategy {
                crate::text::doc::TextWrapStrategy::Balance => 1,
                crate::text::doc::TextWrapStrategy::Pretty => 2,
                crate::text::doc::TextWrapStrategy::Wrap => 0,
            },
        );
    }
    out.push_str(",\"spans\":[");
    for (i, span) in p.spans.iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        write_span(out, span);
    }
    out.push_str("]}");
}

fn write_text(out: &mut String, text: &TextData) {
    out.push_str("{\"auto_resize\":");
    push_u32(out, text.auto_resize.to_byte() as u32);
    out.push_str(",\"vertical_align\":");
    push_u32(out, text.vertical_align.to_byte() as u32);
    out.push_str(",\"text_truncation\":");
    push_u32(out, text.truncation.to_byte() as u32);
    out.push_str(",\"max_lines\":");
    // `None` is the sentinel "no cap": dumped as the wire `-1` so it round-trips
    // the i32 the TS side emits.
    match text.max_lines {
        Some(n) => out.push_str(&n.to_string()),
        None => out.push_str("-1"),
    }
    out.push_str(",\"paragraphs\":[");
    for (i, p) in text.paragraphs.iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        write_paragraph(out, p);
    }
    out.push_str("]}");
}

/// Append the canonical compact v2 object for one shape. CORE fields first,
/// then the paint sections and the ordered child list.
fn write_shape_v2(out: &mut String, pool: &ShapesPool, s: &Shape) {
    out.push_str("{\"id\":");
    push_u32(out, s.id);
    out.push_str(",\"parent\":");
    push_u32(out, s.parent);
    out.push_str(",\"kind\":\"");
    out.push_str(kind_str(&s.kind));
    out.push_str("\",\"x_bits\":");
    push_bits(out, s.x);
    out.push_str(",\"y_bits\":");
    push_bits(out, s.y);
    out.push_str(",\"w_bits\":");
    push_bits(out, s.w);
    out.push_str(",\"h_bits\":");
    push_bits(out, s.h);
    out.push_str(",\"rotation_bits\":");
    push_bits(out, s.rotation);
    out.push_str(",\"skew_bits\":");
    push_bits(out, s.skew);
    out.push_str(",\"opacity_bits\":");
    push_bits(out, s.opacity);
    out.push_str(",\"visible\":");
    push_bool(out, s.visible);
    out.push_str(",\"clip_content\":");
    push_bool(out, s.clip_content);
    out.push_str(",\"corner_radius_bits\":[");
    for (i, r) in s.corner_radius.iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        push_bits(out, *r);
    }
    out.push(']');

    // v2 extensions.
    out.push_str(",\"flip_horizontal\":");
    push_bool(out, s.flip_horizontal);
    out.push_str(",\"blend_mode\":");
    push_u32(out, s.blend_mode.to_byte() as u32);
    out.push_str(",\"corner_smoothing_bits\":");
    push_bits(out, s.corner_smoothing);

    out.push_str(",\"fills\":[");
    for (i, fill) in s.fills.iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        write_fill(out, fill);
    }
    out.push_str("],\"strokes\":[");
    for (i, stroke) in s.strokes.iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        write_stroke(out, stroke);
    }
    out.push_str("],\"effects\":[");
    for (i, effect) in s.effects.iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        write_effect(out, effect);
    }
    out.push(']');

    out.push_str(",\"points\":");
    match &s.points {
        Some(points) => write_points(out, points),
        None => out.push_str("null"),
    }
    out.push_str(",\"path\":");
    match &s.path {
        Some(path) => write_path(out, path),
        None => out.push_str("null"),
    }
    if let Some(radial) = &s.radial {
        out.push_str(",\"radial\":");
        write_radial(out, radial);
    }
    out.push_str(",\"image\":");
    match &s.image {
        Some(image) => write_image(out, image),
        None => out.push_str("null"),
    }
    out.push_str(",\"text\":");
    match &s.text {
        Some(text) => write_text(out, text),
        None => out.push_str("null"),
    }

    // C.7: the interned variant id an instance snapshots (null for every other
    // kind, and for an instance whose variant isn't in the serializable scene).
    out.push_str(",\"instance_variant\":");
    match s.instance_variant {
        Some(variant) => push_u32(out, variant),
        None => out.push_str("null"),
    }

    // B.1a: the interned `[visible, characters, mainComponent]` def-ids this node
    // binds (null when the node carries no refs; each slot null when unbound).
    out.push_str(",\"component_prop_refs\":");
    match &s.component_prop_refs {
        None => out.push_str("null"),
        Some(refs) => {
            out.push('[');
            for (i, slot) in refs.iter().enumerate() {
                if i != 0 {
                    out.push(',');
                }
                match slot {
                    Some(id) => push_u32(out, *id),
                    None => out.push_str("null"),
                }
            }
            out.push(']');
        }
    }
    // B.1a: an instance's resolved componentProps VALUES ((def-id, value) pairs
    // in wire order); null for every non-instance node.
    out.push_str(",\"component_props\":");
    match &s.component_props {
        None => out.push_str("null"),
        Some(values) => {
            out.push('[');
            for (i, (def_id, value)) in values.iter().enumerate() {
                if i != 0 {
                    out.push(',');
                }
                out.push_str("{\"def_id\":");
                push_u32(out, *def_id);
                out.push_str(",\"value\":");
                write_prop_value(out, value);
                out.push('}');
            }
            out.push(']');
        }
    }

    out.push_str(",\"children\":");
    write_id_list(out, pool.children_of(s.id));
    out.push('}');
}

/// Produce the canonical v2 JSON dump of `pool`:
/// `{"roots":[ordered root ids],"shapes":[id-ascending shape objects]}`.
/// `roots` (and each shape's `children`) carry the pool's ORDERED child lists,
/// so a REORDER's effect is part of the canonical state.
///
/// NOT subject to the parent-link-cycle hang/stack-overflow class (P0 #13):
/// this walks `pool.ids()` (a flat, non-hierarchical iteration over every
/// live id exactly once) and `write_shape_v2` only LISTS each shape's
/// `children_of(id)` as raw numbers (`write_id_list`), it never recurses INTO
/// them. A self-parent or A→B→A cycle changes what numbers get printed, not
/// how many times this function visits a node, so no hop-cap/visited-set is
/// needed here (verified by reading the call graph: confirmed independently
/// of the audit note that originally flagged this function as a bonus item).
pub fn dump_json_v2(pool: &ShapesPool) -> String {
    let mut ids: Vec<u32> = pool.ids().collect();
    ids.sort_unstable();

    let mut out = String::from("{\"roots\":");
    write_id_list(&mut out, pool.children_of(ROOT_PARENT));
    out.push_str(",\"shapes\":[");
    for (i, id) in ids.iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        let shape = pool.get(*id).expect("id came from the pool");
        write_shape_v2(&mut out, pool, shape);
    }
    out.push_str("]}");
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shape::{Kind, Shape};

    fn shape(id: u32, parent: u32, kind: Kind) -> Shape {
        Shape {
            id,
            parent,
            kind,
            ..Shape::default()
        }
    }

    #[test]
    fn floats_emit_as_f32_bits() {
        let mut pool = ShapesPool::new();
        let mut s = shape(1, 0, Kind::Rect);
        s.x = 1.5;
        pool.upsert(s);
        // 1.5f32 bits = 0x3FC00000 = 1069547520.
        assert!(dump_json_v2(&pool).contains("\"x_bits\":1069547520"));
    }

    #[test]
    fn compact_no_whitespace() {
        let mut pool = ShapesPool::new();
        pool.upsert(shape(1, 0, Kind::Frame));
        let json = dump_json_v2(&pool);
        assert!(!json.contains(' '));
        assert!(!json.contains('\n'));
        assert!(json.contains("\"kind\":\"frame\""));
    }

    #[test]
    fn v2_empty_pool_dumps_empty_object() {
        let pool = ShapesPool::new();
        assert_eq!(dump_json_v2(&pool), "{\"roots\":[],\"shapes\":[]}");
    }

    #[test]
    fn v2_dump_carries_ordered_children_and_roots() {
        let mut pool = ShapesPool::new();
        pool.upsert(shape(2, 0, Kind::Frame));
        pool.upsert(shape(1, 0, Kind::Rect));
        pool.upsert(shape(3, 2, Kind::Rect));
        pool.upsert(shape(4, 2, Kind::Rect));
        assert!(pool.reorder_children(2, &[4, 3]).is_some());
        let json = dump_json_v2(&pool);
        // Roots keep INSERTION order (2 before 1), not id order.
        assert!(json.starts_with("{\"roots\":[2,1],\"shapes\":["));
        // The frame's children carry the REORDERed order.
        assert!(json.contains("\"children\":[4,3]"));
        // Shapes are still id-sorted.
        let p1 = json.find("\"id\":1").unwrap();
        let p2 = json.find("\"id\":2").unwrap();
        assert!(p1 < p2);
    }

    #[test]
    fn v2_dump_emits_sections_and_null_optionals() {
        use crate::scene::paint_data::{
            BlendMode, EndpointKind, Fill, GradientStop, Paint, PointsData,
        };
        let mut pool = ShapesPool::new();
        let mut s = shape(1, 0, Kind::Line);
        s.flip_horizontal = true;
        s.blend_mode = BlendMode::Multiply;
        s.corner_smoothing = 0.5;
        s.fills.push(Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: Paint::Linear {
                stops: vec![GradientStop {
                    position: 0.0,
                    rgba: 0xFF0000FF,
                }],
                angle: 45.0,
                transform: None,
            },
        });
        s.points = Some(PointsData {
            start_endpoint: EndpointKind::Circle,
            end_endpoint: EndpointKind::Arrow,
            points: vec![(0.0, 0.0), (1.5, 2.0)],
        });
        pool.upsert(s);
        let json = dump_json_v2(&pool);
        assert!(json.contains("\"flip_horizontal\":true"));
        assert!(json.contains("\"blend_mode\":2"));
        assert!(json.contains(
            "\"paint\":{\"type\":2,\"stops\":[{\"position_bits\":0,\"rgba\":4278190335}]"
        ));
        assert!(json.contains("\"start_endpoint\":2,\"end_endpoint\":1"));
        // Absent sections dump as empty arrays / nulls.
        assert!(json.contains("\"strokes\":[]"));
        assert!(json.contains("\"path\":null"));
        assert!(json.contains("\"image\":null"));
    }
}
