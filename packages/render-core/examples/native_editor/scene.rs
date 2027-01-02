use render_core::delta::generated_layout_v2::{
    KIND_ARROW, KIND_ELLIPSE, KIND_FRAME, KIND_GROUP, KIND_IMAGE, KIND_INSTANCE, KIND_LINE,
    KIND_PATH, KIND_POLYGON, KIND_RECT, KIND_SECTION, KIND_SLICE, KIND_STAR, KIND_TEXT,
};
use render_core::scene::{
    apply_delta_v2,
    modifiers::EffectiveLocal,
    shapes_pool::{local_affine, Affine},
    Kind, ShapesPool, ROOT_PARENT,
};

use super::EditorNode;

#[path = "scene/demo.rs"]
mod demo;
pub use demo::{demo, DEMO_FONT_BYTES, DEMO_FONT_ID};

/// Read a standalone v2 scene in back-to-front paint order. The caller can
/// submit the same byte slice to RenderHost for painting and resource lookup.
pub fn decode(bytes: &[u8]) -> Result<Vec<EditorNode>, String> {
    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, bytes).map_err(|error| format!("v2 scene: {error:?}"))?;
    if pool.get(ROOT_PARENT).is_some() {
        return Err("v2 scene: node uses the reserved root ID 0".into());
    }

    let mut nodes = Vec::with_capacity(pool.len());
    // Keep an iterator and the composed parent transform per nesting level.
    // Each child edge is visited once, with memory proportional to tree depth.
    let mut levels = vec![(pool.roots().iter(), Affine::IDENTITY)];
    while let Some(depth) = levels.len().checked_sub(1) {
        let (siblings, parent_world) = &mut levels[depth];
        let Some(&id) = siblings.next() else {
            levels.pop();
            continue;
        };
        let Some(shape) = pool.get(id).filter(|shape| shape.visible) else {
            continue;
        };

        let local = local_affine(&EffectiveLocal::from_shape(shape));
        let world = if depth == 0 {
            local
        } else {
            parent_world.concat(&local)
        };
        let bounds = world.map_rect_aabb(shape.w, shape.h);
        if ![bounds.x, bounds.y, bounds.w, bounds.h]
            .into_iter()
            .all(f32::is_finite)
        {
            return Err(format!("v2 scene: nonfinite world box for node {id}"));
        }

        nodes.push(EditorNode {
            id,
            parent: shape.parent,
            kind: wire_kind(&shape.kind),
            depth: depth as u32,
            x: bounds.x,
            y: bounds.y,
            w: bounds.w,
            h: bounds.h,
        });

        let children = pool.children_of(id);
        if !children.is_empty() {
            levels.push((children.iter(), world));
        }
    }

    Ok(nodes)
}

/// Convert an edited world box to a modifier box for translation-only nodes
/// and ancestors with nonnegative dimensions. The parent precedes its child
/// in the decoded order, and its position includes any subsequent edits.
///
/// The ABI carries only axis-aligned bounds. A rotated, skewed or mirrored
/// branch can be displayed, but editing it requires retaining its local pose
/// and inverting the parent's affine. This helper is for axis-aligned scenes.
pub fn local_box(nodes: &[EditorNode], id: u32) -> Option<[f32; 4]> {
    let index = nodes.iter().position(|node| node.id == id)?;
    let node = &nodes[index];
    if node.parent == ROOT_PARENT {
        return Some([node.x, node.y, node.w, node.h]);
    }

    let parent = nodes[..index]
        .iter()
        .rev()
        .find(|parent| parent.id == node.parent)?;
    Some([node.x - parent.x, node.y - parent.y, node.w, node.h])
}

fn wire_kind(kind: &Kind) -> u32 {
    u32::from(match kind {
        Kind::Rect => KIND_RECT,
        Kind::Frame => KIND_FRAME,
        Kind::Ellipse => KIND_ELLIPSE,
        Kind::Line => KIND_LINE,
        Kind::Arrow => KIND_ARROW,
        Kind::Path => KIND_PATH,
        Kind::Slice => KIND_SLICE,
        Kind::Section => KIND_SECTION,
        Kind::Image => KIND_IMAGE,
        Kind::Instance => KIND_INSTANCE,
        Kind::Text => KIND_TEXT,
        Kind::Group => KIND_GROUP,
        Kind::Polygon => KIND_POLYGON,
        Kind::Star => KIND_STAR,
    })
}
