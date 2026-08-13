//! Shared export framing and guide-paintability policy.

use crate::scene::shape::Kind;

/// How an exported node frames the authored document.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ExportFraming {
    NodeSubtree,
    DocumentRegion,
}

/// Whether a scene kind owns authored pixels or only editor guidance.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ExportPaintability {
    Artwork,
    Guide,
}

pub(crate) fn export_paintability(kind: &Kind) -> ExportPaintability {
    match kind {
        Kind::Slice => ExportPaintability::Guide,
        _ => ExportPaintability::Artwork,
    }
}

impl ExportFraming {
    pub(crate) fn for_kind(kind: &Kind) -> Self {
        match kind {
            Kind::Slice => Self::DocumentRegion,
            _ => Self::NodeSubtree,
        }
    }

    pub(crate) fn paints(self, kind: &Kind) -> bool {
        self != Self::DocumentRegion || export_paintability(kind) == ExportPaintability::Artwork
    }

    pub(crate) fn preserves_scene_compositing(self) -> bool {
        self == Self::DocumentRegion
    }
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;

    use super::*;
    use crate::render::engine::export::{slice_raster_geometry, slice_region_base};
    use crate::scene::modifiers::Modifiers;
    use crate::scene::shape::Shape;
    use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Fixture {
        parent: FixtureTransform,
        slice: FixtureTransform,
        world_to_crop: FixtureAffine,
        raster_crop: FixtureSize,
        raster_scale: f32,
        exact_device_crop: FixtureSize,
        device_size: FixtureDeviceSize,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct FixtureTransform {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        rotation: f32,
        skew: f32,
        flip_horizontal: bool,
    }

    #[derive(Deserialize)]
    struct FixtureAffine { a: f32, b: f32, c: f32, d: f32, tx: f32, ty: f32 }
    #[derive(Deserialize)]
    struct FixtureSize { width: f32, height: f32 }
    #[derive(Deserialize)]
    struct FixtureDeviceSize { width: i32, height: i32 }

    #[test]
    fn slice_geometry_matches_the_svg_cross_language_fixture() {
        let fixture: Fixture = serde_json::from_str(include_str!(
            "../../tests/fixtures/slice_region_geometry.json"
        )).expect("Slice geometry fixture");
        let mut pool = ShapesPool::new();
        let shape = |id, parent, kind, t: &FixtureTransform| Shape {
            id, parent, kind, x: t.x, y: t.y, w: t.width, h: t.height,
            rotation: t.rotation, skew: t.skew, flip_horizontal: t.flip_horizontal,
            ..Shape::default()
        };
        pool.upsert(shape(1, ROOT_PARENT, Kind::Frame, &fixture.parent));
        pool.upsert(shape(2, 1, Kind::Slice, &fixture.slice));

        let matrix = slice_region_base(&pool, &Modifiers::new(), 2, 1.0)
            .expect("world-to-Slice matrix");
        let got = [matrix.scale_x(), matrix.skew_y(), matrix.skew_x(), matrix.scale_y(), matrix.translate_x(), matrix.translate_y()];
        let expected = [fixture.world_to_crop.a, fixture.world_to_crop.b, fixture.world_to_crop.c, fixture.world_to_crop.d, fixture.world_to_crop.tx, fixture.world_to_crop.ty];
        for (actual, expected) in got.into_iter().zip(expected) {
            assert!((actual - expected).abs() < 2.0e-4, "{actual} != {expected}");
        }

        let raster = slice_raster_geometry(fixture.raster_crop.width, fixture.raster_crop.height, fixture.raster_scale)
            .expect("fractional Slice raster geometry");
        assert_eq!(raster.device, (fixture.device_size.width, fixture.device_size.height));
        assert_eq!(raster.exact_clip, (fixture.exact_device_crop.width, fixture.exact_device_crop.height));
    }
}
