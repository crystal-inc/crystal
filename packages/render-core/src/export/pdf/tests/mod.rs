//! Emitter unit tests, split by concern (`paint` / `text` / `effects`). This module
//! holds the shared scene + assertion helpers; each concern file owns its own
//! fixtures + the tests that exercise it.

use std::collections::HashMap;

use skia_safe::Matrix;

use super::{emit_pdf, ExportReport, NoEffects, NoImages, PdfExportError, SkiaTypefaceEmbedder};
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::{BlendMode, Fill, Paint as ScenePaint};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};

mod effects;
mod paint;
#[path = "../../../../tests/support/pdf_oracle.rs"]
pub(crate) mod pdf_oracle;
mod region;
mod text;
mod walk;

const RED: u32 = 0xFF0000FF;
const BLUE: u32 = 0x0000FFFF;

fn solid_fill(rgba: u32) -> Fill {
    Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: ScenePaint::Solid { rgba },
    }
}

fn base_shape(id: u32, kind: Kind, x: f32, y: f32, w: f32, h: f32) -> Shape {
    Shape {
        id,
        parent: ROOT_PARENT,
        kind,
        x,
        y,
        w,
        h,
        ..Shape::default()
    }
}

/// Compute the export page size + world→page base for a root-level node, the
/// same way `RenderState::export_node_pdf` does (via `world_aabb`), so the
/// pure emitter tests need no `RenderState`/GPU. Root-level → parent_world is
/// identity, so base = T(-origin).
fn page_and_base(pool: &ShapesPool, id: u32) -> (f32, f32, Matrix) {
    let m = Modifiers::new();
    let aabb = pool.world_aabb(id, &m).expect("aabb");
    let base = Matrix::translate((-aabb.x, -aabb.y));
    (aabb.w, aabb.h, base)
}

fn emit(pool: &ShapesPool, id: u32) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
    let m = Modifiers::new();
    let (w, h, base) = page_and_base(pool, id);
    emit_pdf(
        pool,
        &m,
        id,
        w,
        h,
        &base,
        &NoImages,
        &NoEffects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
    )
}

/// Extract the 4 numbers of the FIRST `/MediaBox [l t r b]` in a (plain,
/// uncompressed) PDF. Robust to integer-vs-decimal number formatting.
fn media_box(bytes: &[u8]) -> Option<[f32; 4]> {
    let s = String::from_utf8_lossy(bytes);
    let idx = s.find("MediaBox")?;
    let open = s[idx..].find('[')? + idx + 1;
    let close = s[open..].find(']')? + open;
    let nums: Vec<f32> = s[open..close]
        .split_whitespace()
        .filter_map(|t| t.parse::<f32>().ok())
        .collect();
    if nums.len() == 4 {
        Some([nums[0], nums[1], nums[2], nums[3]])
    } else {
        None
    }
}

fn is_pdf(bytes: &[u8]) -> bool {
    bytes.starts_with(b"%PDF-") && bytes.windows(5).any(|w| w == b"%%EOF")
}

fn contains(bytes: &[u8], needle: &[u8]) -> bool {
    bytes.windows(needle.len()).any(|w| w == needle)
}
