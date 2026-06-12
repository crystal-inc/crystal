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

use super::shape::{Kind, Shape};
use super::shapes_pool::ShapesPool;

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
}
