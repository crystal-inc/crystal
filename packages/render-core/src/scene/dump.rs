// Deterministic, cross-language pool dump. Emits the SAME canonical JSON string
// that the TS side produces from the same delta bytes — the equality of these
// two strings is the cross-language proof (TS writer ↔ Rust reader agree).
//
// Canonical form (must match `genFixtures.test.ts` byte-for-byte):
//   * a JSON array, elements sorted ASCENDING by `id`;
//   * each object built by hand, keys in a FIXED order, COMPACT (no spaces);
//   * every float is emitted as its f32 BITS reinterpreted as an unsigned u32
//     (`f32::to_bits`), never a decimal string — bits are exact and immune to
//     f32-vs-f64 decimal-formatting divergence;
//   * `fill_rgba` is the raw packed u32; `kind` is the lowercase string.

use crate::delta::generated_layout_v2::{
    PAINT_ANGULAR, PAINT_DIAMOND, PAINT_LINEAR, PAINT_RADIAL, PAINT_SOLID,
};

use super::paint_data::{Effect, Fill, GradientStop, ImageRef, Paint, PathData, PointsData, Stroke};
use super::shape::{Kind, Shape};
use super::shapes_pool::{ShapesPool, ROOT_PARENT};

/// Lowercase canonical kind string used in the dump.
fn kind_str(kind: &Kind) -> &'static str {
    match kind {
        Kind::Rect => "rect",
        Kind::Frame => "frame",
        // v2 kinds — never emitted by the v1 fixtures, named for completeness.
        Kind::Ellipse => "ellipse",
        Kind::Line => "line",
        Kind::Arrow => "arrow",
        Kind::Path => "path",
        Kind::Slice => "slice",
        Kind::Section => "section",
        Kind::Image => "image",
    }
}

/// Append the canonical compact object for one shape to `out`.
fn write_shape(out: &mut String, s: &Shape) {
    out.push_str("{\"id\":");
    out.push_str(&s.id.to_string());
    out.push_str(",\"parent\":");
    out.push_str(&s.parent.to_string());
    out.push_str(",\"kind\":\"");
    out.push_str(kind_str(&s.kind));
    out.push_str("\",\"x_bits\":");
    out.push_str(&s.x.to_bits().to_string());
    out.push_str(",\"y_bits\":");
    out.push_str(&s.y.to_bits().to_string());
    out.push_str(",\"w_bits\":");
    out.push_str(&s.w.to_bits().to_string());
    out.push_str(",\"h_bits\":");
    out.push_str(&s.h.to_bits().to_string());
    out.push_str(",\"rotation_bits\":");
    out.push_str(&s.rotation.to_bits().to_string());
    out.push_str(",\"opacity_bits\":");
    out.push_str(&s.opacity.to_bits().to_string());
    out.push_str(",\"fill_rgba\":");
    out.push_str(&s.fill_rgba.to_string());
    out.push_str(",\"visible\":");
    out.push_str(if s.visible { "true" } else { "false" });
    out.push_str(",\"clip_content\":");
    out.push_str(if s.clip_content { "true" } else { "false" });
    out.push_str(",\"corner_radius_bits\":[");
    out.push_str(&s.corner_radius[0].to_bits().to_string());
    out.push(',');
    out.push_str(&s.corner_radius[1].to_bits().to_string());
    out.push(',');
    out.push_str(&s.corner_radius[2].to_bits().to_string());
    out.push(',');
    out.push_str(&s.corner_radius[3].to_bits().to_string());
    out.push_str("]}");
}

/// Produce the canonical JSON dump of `pool`. The array is sorted ascending by
/// shape id so the output is deterministic regardless of insertion order.
pub fn dump_json(pool: &ShapesPool) -> String {
    let mut ids: Vec<u32> = pool.ids().collect();
    ids.sort_unstable();

    let mut out = String::from("[");
    for (i, id) in ids.iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        let shape = pool.get(*id).expect("id came from the pool");
        write_shape(&mut out, shape);
    }
    out.push(']');
    out
}

// ---------------------------------------------------------------------------
// v2 canonical dump
// ---------------------------------------------------------------------------
//
// `dump_json_v2` is the v2 twin of `dump_json`, covering EVERY Shape v2 field:
// the v1 core fields (same keys, same order — incl. the LEGACY `fill_rgba`
// bridge, pinned cross-language until A.8), plus flip_horizontal, the blend
// byte, corner smoothing, the paint sections (fills/strokes/effects/points/
// path/image) and the ordered child list. The top level is an object
// `{"roots":[…],"shapes":[…]}` so the REORDER op is observable (child ORDER is
// part of the canonical state, not just parent links).
//
// v1's `dump_json` stays byte-frozen until A.8 (the committed v1 fixtures pin
// it); it dies together with the v1 reader in A.8 and `dump_json_v2` becomes
// the only dump. Same conventions: compact, id-sorted, floats as f32 BITS.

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

/// Paint object keyed by the wire `type` byte.
fn write_paint(out: &mut String, paint: &Paint) {
    out.push_str("{\"type\":");
    match paint {
        Paint::Solid { rgba } => {
            push_u32(out, PAINT_SOLID as u32);
            out.push_str(",\"rgba\":");
            push_u32(out, *rgba);
        }
        Paint::Linear { stops, angle } => {
            push_u32(out, PAINT_LINEAR as u32);
            out.push_str(",\"stops\":");
            write_stops(out, stops);
            out.push_str(",\"angle_bits\":");
            push_bits(out, *angle);
        }
        Paint::Radial { stops, center, radius } => {
            push_u32(out, PAINT_RADIAL as u32);
            out.push_str(",\"stops\":");
            write_stops(out, stops);
            out.push_str(",\"center_bits\":");
            write_pair_bits(out, *center);
            out.push_str(",\"radius_bits\":");
            write_pair_bits(out, *radius);
        }
        Paint::Angular { stops, center, angle } => {
            push_u32(out, PAINT_ANGULAR as u32);
            out.push_str(",\"stops\":");
            write_stops(out, stops);
            out.push_str(",\"center_bits\":");
            write_pair_bits(out, *center);
            out.push_str(",\"angle_bits\":");
            push_bits(out, *angle);
        }
        Paint::Diamond { stops, center, radius } => {
            push_u32(out, PAINT_DIAMOND as u32);
            out.push_str(",\"stops\":");
            write_stops(out, stops);
            out.push_str(",\"center_bits\":");
            write_pair_bits(out, *center);
            out.push_str(",\"radius_bits\":");
            write_pair_bits(out, *radius);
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
    out.push_str(",\"opacity_bits\":");
    push_bits(out, stroke.opacity);
    out.push_str(",\"width_bits\":");
    push_bits(out, stroke.width);
    out.push_str(",\"paint\":");
    write_paint(out, &stroke.paint);
    out.push('}');
}

fn write_effect(out: &mut String, effect: &Effect) {
    out.push_str("{\"type\":");
    push_u32(out, effect.kind.to_byte() as u32);
    out.push_str(",\"visible\":");
    push_bool(out, effect.visible);
    out.push_str(",\"rgba\":");
    push_u32(out, effect.rgba);
    out.push_str(",\"offset_bits\":");
    write_pair_bits(out, effect.offset);
    out.push_str(",\"radius_bits\":");
    push_bits(out, effect.radius);
    out.push_str(",\"spread_bits\":");
    push_bits(out, effect.spread);
    out.push('}');
}

fn write_points(out: &mut String, points: &PointsData) {
    out.push_str("{\"start_arrowhead\":");
    push_u32(out, points.start_arrowhead.to_byte() as u32);
    out.push_str(",\"end_arrowhead\":");
    push_u32(out, points.end_arrowhead.to_byte() as u32);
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

fn write_image(out: &mut String, image: &ImageRef) {
    out.push_str("{\"asset_id\":");
    push_u32(out, image.asset_id);
    out.push_str(",\"fit\":");
    push_u32(out, image.fit.to_byte() as u32);
    out.push('}');
}

/// Append the canonical compact v2 object for one shape. The v1 core fields
/// come first with the SAME keys/order as `write_shape`; the v2 fields follow.
fn write_shape_v2(out: &mut String, pool: &ShapesPool, s: &Shape) {
    // v1 core prefix (incl. the legacy fill_rgba bridge — pinned until A.8).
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
    out.push_str(",\"opacity_bits\":");
    push_bits(out, s.opacity);
    out.push_str(",\"fill_rgba\":");
    push_u32(out, s.fill_rgba);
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
    out.push_str(",\"image\":");
    match &s.image {
        Some(image) => write_image(out, image),
        None => out.push_str("null"),
    }

    out.push_str(",\"children\":");
    write_id_list(out, pool.children_of(s.id));
    out.push('}');
}

/// Produce the canonical v2 JSON dump of `pool`:
/// `{"roots":[ordered root ids],"shapes":[id-ascending shape objects]}`.
/// `roots` (and each shape's `children`) carry the pool's ORDERED child lists,
/// so a REORDER's effect is part of the canonical state.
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
    fn empty_pool_dumps_empty_array() {
        let pool = ShapesPool::new();
        assert_eq!(dump_json(&pool), "[]");
    }

    #[test]
    fn dump_is_sorted_ascending_by_id_regardless_of_insertion_order() {
        let mut pool = ShapesPool::new();
        pool.upsert(shape(3, 0, Kind::Rect));
        pool.upsert(shape(1, 0, Kind::Frame));
        pool.upsert(shape(2, 1, Kind::Rect));
        let json = dump_json(&pool);
        // The three ids appear in ascending order.
        let p1 = json.find("\"id\":1").unwrap();
        let p2 = json.find("\"id\":2").unwrap();
        let p3 = json.find("\"id\":3").unwrap();
        assert!(p1 < p2 && p2 < p3);
    }

    #[test]
    fn floats_emit_as_f32_bits() {
        let mut pool = ShapesPool::new();
        let mut s = shape(1, 0, Kind::Rect);
        s.x = 1.5;
        pool.upsert(s);
        // 1.5f32 bits = 0x3FC00000 = 1069547520.
        assert!(dump_json(&pool).contains("\"x_bits\":1069547520"));
    }

    #[test]
    fn compact_no_whitespace() {
        let mut pool = ShapesPool::new();
        pool.upsert(shape(1, 0, Kind::Frame));
        let json = dump_json(&pool);
        assert!(!json.contains(' '));
        assert!(!json.contains('\n'));
        assert!(json.contains("\"kind\":\"frame\""));
    }

    // -- v2 dump --------------------------------------------------------------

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
        assert!(pool.reorder_children(2, &[4, 3]));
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
            ArrowheadKind, BlendMode, Fill, GradientStop, Paint, PointsData,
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
                stops: vec![GradientStop { position: 0.0, rgba: 0xFF0000FF }],
                angle: 45.0,
            },
        });
        s.points = Some(PointsData {
            start_arrowhead: ArrowheadKind::Circle,
            end_arrowhead: ArrowheadKind::Arrow,
            points: vec![(0.0, 0.0), (1.5, 2.0)],
        });
        pool.upsert(s);
        let json = dump_json_v2(&pool);
        assert!(json.contains("\"flip_horizontal\":true"));
        assert!(json.contains("\"blend_mode\":2"));
        assert!(json.contains("\"paint\":{\"type\":2,\"stops\":[{\"position_bits\":0,\"rgba\":4278190335}]"));
        assert!(json.contains("\"start_arrowhead\":2,\"end_arrowhead\":1"));
        // Absent sections dump as empty arrays / nulls.
        assert!(json.contains("\"strokes\":[]"));
        assert!(json.contains("\"path\":null"));
        assert!(json.contains("\"image\":null"));
    }
}
