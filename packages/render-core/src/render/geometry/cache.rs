// Silhouette memo: one shared-capacity keyed cache over rounded-rect/squircle
// and radial polygon/star paths, plus the per-render-thread `thread_local!`
// that silhouette dispatch reads through.

use std::collections::HashMap;

use skia_safe::Path;

use super::radial::normalize_radial_auxiliary;
use super::{radial_path, rounded_rect_path};
use crate::scene::shape::RadialShapeData;

/// Cache key for the rounded-rect/squircle silhouette family: the f32 bit
/// patterns of (w, h, radii[4], smoothing). Bit-exact keying — two calls with
/// byte-identical inputs share one path; any wobble rebuilds (cheap, correct).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct SilhouetteKey([u32; 7]);

impl SilhouetteKey {
    pub fn new(w: f32, h: f32, radii: [f32; 4], smoothing: f32) -> Self {
        Self([
            w.to_bits(),
            h.to_bits(),
            radii[0].to_bits(),
            radii[1].to_bits(),
            radii[2].to_bits(),
            radii[3].to_bits(),
            smoothing.to_bits(),
        ])
    }
}

/// Bit-exact key for a normalized radial silhouette and its LOD threshold.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
struct RadialSilhouetteKey {
    point_count: u16,
    inner_ratio: Option<u32>,
    width: u32,
    height: u32,
    radius: u32,
    smoothing: u32,
    path_area_threshold: u32,
}

impl RadialSilhouetteKey {
    fn new(
        radial: &RadialShapeData,
        w: f32,
        h: f32,
        radius: f32,
        smoothing: f32,
        path_area_threshold: f32,
    ) -> Self {
        Self {
            point_count: radial.point_count,
            inner_ratio: radial.inner_ratio.map(f32::to_bits),
            width: w.to_bits(),
            height: h.to_bits(),
            radius: radius.to_bits(),
            smoothing: smoothing.to_bits(),
            path_area_threshold: path_area_threshold.to_bits(),
        }
    }
}

/// Safety-valve cap on the distinct silhouette keys retained (see `rounded_rect`).
const SILHOUETTE_CACHE_CAP: usize = 4096;

/// Keyed cache over rounded-rect/squircle and radial silhouettes. Both maps
/// share `SILHOUETTE_CACHE_CAP` and clear together on a miss at capacity.
/// Geometry builders stay pure; callers opt into caching via the thread-local.
#[derive(Default)]
pub struct SilhouetteCache {
    rounded_rects: HashMap<SilhouetteKey, Path>,
    radials: HashMap<RadialSilhouetteKey, Path>,
    #[cfg(test)]
    radial_builds: usize,
}

impl SilhouetteCache {
    pub fn new() -> Self {
        Self::default()
    }

    fn clear_if_full(&mut self) {
        if self.len() >= SILHOUETTE_CACHE_CAP {
            self.rounded_rects.clear();
            self.radials.clear();
        }
    }

    /// The cached rounded-rect/squircle path for these parameters, building
    /// it on first request. Returns a clone (Skia paths are copy-on-write —
    /// the clone shares the immutable path data).
    pub fn rounded_rect(&mut self, w: f32, h: f32, radii: [f32; 4], smoothing: f32) -> Path {
        let key = SilhouetteKey::new(w, h, radii, smoothing);
        if let Some(path) = self.rounded_rects.get(&key) {
            return path.clone();
        }
        // Bound the memo. Keys are LOCAL-space geometries (scale-independent), so a
        // doc has at most a few thousand distinct ones — the cap is a safety valve,
        // almost never hit. Clear-on-overflow (vs a full LRU) keeps it simple; the
        // rebuild after a rare clear is cheap and self-heals on the next frame.
        self.clear_if_full();
        let path = rounded_rect_path(w, h, radii, smoothing);
        self.rounded_rects.insert(key, path.clone());
        path
    }

    /// Cached parametric polygon/star silhouette. Radius and smoothing are
    /// normalized before keying and building; every remaining input bit,
    /// including the LOD threshold and optional-ratio presence, is in the key.
    pub fn radial(
        &mut self,
        radial: &RadialShapeData,
        w: f32,
        h: f32,
        radius: f32,
        smoothing: f32,
        path_area_threshold: f32,
    ) -> Option<Path> {
        let (radius, smoothing) = normalize_radial_auxiliary(radius, smoothing);
        let key = RadialSilhouetteKey::new(radial, w, h, radius, smoothing, path_area_threshold);
        if let Some(path) = self.radials.get(&key) {
            return Some(path.clone());
        }
        self.clear_if_full();
        let path = radial_path(radial, w, h, radius, smoothing, path_area_threshold)?;
        #[cfg(test)]
        {
            self.radial_builds += 1;
        }
        self.radials.insert(key, path.clone());
        Some(path)
    }

    #[cfg(test)]
    pub(super) fn radial_build_count(&self) -> usize {
        self.radial_builds
    }

    pub fn len(&self) -> usize {
        self.rounded_rects.len() + self.radials.len()
    }

    pub fn is_empty(&self) -> bool {
        self.rounded_rects.is_empty() && self.radials.is_empty()
    }
}

thread_local! {
    /// Process-wide (per render thread) silhouette memo. Keys are LOCAL-space
    /// geometries — scale-INDEPENDENT — so an entry is correct forever (a path for
    /// 200×120 r8 is always that path) and, crucially, STABLE across a zoom: the
    /// fill/clip silhouette of a shape spanning N tiles is built ONCE and reused for
    /// every tile and every frame of the zoom, instead of rebuilt per-shape-per-tile
    /// (the dominant CPU cost in `tile_paint`). Render-core is single-threaded per
    /// surface (same pattern as `metrics`/`STATE`), so a thread-local + `RefCell` is
    /// safe and needs no signature threading through the paint walk.
    static SILHOUETTE_CACHE: std::cell::RefCell<SilhouetteCache> =
        std::cell::RefCell::new(SilhouetteCache::new());
}

/// The memoized rounded-rect/squircle silhouette (via the thread-local cache). The
/// build is a pure function of the params, so the cache only ever returns the
/// correct path; the win is skipping the squircle trig rebuild on a cache hit.
pub(super) fn cached_rounded_rect(w: f32, h: f32, radii: [f32; 4], smoothing: f32) -> Path {
    SILHOUETTE_CACHE.with(|c| c.borrow_mut().rounded_rect(w, h, radii, smoothing))
}

pub(super) fn cached_radial(
    radial: &RadialShapeData,
    w: f32,
    h: f32,
    radius: f32,
    smoothing: f32,
    path_area_threshold: f32,
) -> Option<Path> {
    SILHOUETTE_CACHE.with(|c| {
        c.borrow_mut()
            .radial(radial, w, h, radius, smoothing, path_area_threshold)
    })
}

/// Test-only: clear the thread-local silhouette memo so a cache-sensitive test
/// (or a fresh measurement) starts from an empty cache.
#[cfg(test)]
pub fn clear_silhouette_cache_for_test() {
    SILHOUETTE_CACHE.with(|c| {
        let mut cache = c.borrow_mut();
        cache.rounded_rects.clear();
        cache.radials.clear();
        cache.radial_builds = 0;
    });
}

#[cfg(test)]
mod tests {
    // These tests reach the PRIVATE thread-local `SILHOUETTE_CACHE` and the
    // private `SilhouetteCache.map` field, so they live here beside the cache
    // (not in the shared `geometry/tests.rs`).
    use super::*;
    use crate::render::geometry::silhouette_lod;
    use crate::scene::modifiers::EffectiveLocal;
    use crate::scene::shape::{Kind, RadialShapeData, Shape};

    fn shape_of(kind: Kind, w: f32, h: f32) -> Shape {
        Shape {
            id: 1,
            kind,
            w,
            h,
            ..Shape::default()
        }
    }

    #[test]
    fn silhouette_lod_memoizes_the_rounded_rect_family() {
        // The fill/clip silhouette of a rect-family shape is memoized by its
        // LOCAL-space key, so repeated calls (same shape across N tiles / N frames of
        // a zoom) reuse one built path instead of rebuilding the squircle each time.
        clear_silhouette_cache_for_test();
        let mut s = shape_of(Kind::Rect, 200.0, 120.0);
        s.corner_radius = [8.0; 4];
        let eff = EffectiveLocal::from_shape(&s);
        let _ = silhouette_lod(&s, &eff, 0.0).unwrap();
        let _ = silhouette_lod(&s, &eff, 0.0).unwrap(); // same key → cache HIT
        let mut other = shape_of(Kind::Rect, 100.0, 50.0);
        other.corner_radius = [4.0; 4];
        let eff2 = EffectiveLocal::from_shape(&other);
        let _ = silhouette_lod(&other, &eff2, 0.0).unwrap(); // distinct key
                                                             // Two repeated calls + one distinct geometry → exactly TWO retained entries.
        SILHOUETTE_CACHE.with(|c| assert_eq!(c.borrow().len(), 2));
    }

    #[test]
    fn cache_reuses_identical_parameters_and_splits_on_any_change() {
        let mut cache = SilhouetteCache::new();
        assert!(cache.is_empty());

        let a = cache.rounded_rect(100.0, 100.0, [20.0; 4], 0.6);
        let b = cache.rounded_rect(100.0, 100.0, [20.0; 4], 0.6);
        assert_eq!(cache.len(), 1);
        assert_eq!(a.bounds(), b.bounds());

        // Smoothing participates in the key.
        cache.rounded_rect(100.0, 100.0, [20.0; 4], 0.0);
        assert_eq!(cache.len(), 2);
        // So do radii and size.
        cache.rounded_rect(100.0, 100.0, [21.0, 20.0, 20.0, 20.0], 0.6);
        cache.rounded_rect(101.0, 100.0, [20.0; 4], 0.6);
        assert_eq!(cache.len(), 4);
    }

    #[test]
    fn radial_cache_builds_once_and_keys_every_geometry_and_lod_input() {
        let mut cache = SilhouetteCache::new();
        let star = RadialShapeData {
            point_count: 60,
            inner_ratio: Some(0.382),
        };
        for _ in 0..100 {
            let path = cache.radial(&star, 200.0, 120.0, 8.0, 0.6, 0.0).unwrap();
            let tangent_anchors = path
                .iter()
                .filter(|record| {
                    matches!(
                        record.verb(),
                        skia_safe::PathVerb::Line
                            | skia_safe::PathVerb::Quad
                            | skia_safe::PathVerb::Conic
                            | skia_safe::PathVerb::Cubic
                    )
                })
                .count();
            assert!(tangent_anchors <= 240);
        }
        assert_eq!(cache.radial_build_count(), 1);

        let cases = [
            (
                RadialShapeData {
                    point_count: 59,
                    ..star
                },
                200.0,
                120.0,
                8.0,
                0.6,
                0.0,
            ),
            (
                RadialShapeData {
                    inner_ratio: None,
                    ..star
                },
                200.0,
                120.0,
                8.0,
                0.6,
                0.0,
            ),
            (
                RadialShapeData {
                    inner_ratio: Some(0.5),
                    ..star
                },
                200.0,
                120.0,
                8.0,
                0.6,
                0.0,
            ),
            (star, 201.0, 120.0, 8.0, 0.6, 0.0),
            (star, 200.0, 121.0, 8.0, 0.6, 0.0),
            (star, 200.0, 120.0, 9.0, 0.6, 0.0),
            (star, 200.0, 120.0, 8.0, 0.7, 0.0),
            (star, 200.0, 120.0, 8.0, 0.6, 1.0),
        ];
        for (radial, w, h, radius, smoothing, threshold) in cases {
            cache
                .radial(&radial, w, h, radius, smoothing, threshold)
                .unwrap();
        }
        assert_eq!(cache.radial_build_count(), 9);
    }

    #[test]
    fn radial_cache_normalizes_radius_and_smoothing_before_keying() {
        let mut cache = SilhouetteCache::new();
        let radial = RadialShapeData {
            point_count: 5,
            inner_ratio: Some(0.4),
        };
        cache
            .radial(&radial, 100.0, 100.0, -1.0, f32::NAN, 0.0)
            .unwrap();
        cache.radial(&radial, 100.0, 100.0, 0.0, 0.0, 0.0).unwrap();
        assert_eq!(cache.radial_build_count(), 1);
    }

    #[test]
    fn radial_cache_canonicalizes_negative_zero_radius_and_smoothing() {
        let mut cache = SilhouetteCache::new();
        let radial = RadialShapeData {
            point_count: 5,
            inner_ratio: Some(0.4),
        };
        cache.radial(&radial, 100.0, 80.0, -0.0, -0.0, 0.0).unwrap();
        cache.radial(&radial, 100.0, 80.0, 0.0, 0.0, 0.0).unwrap();

        assert_eq!(cache.len(), 1);
        assert_eq!(cache.radial_build_count(), 1);
    }

    #[test]
    fn rounded_and_radial_entries_share_one_capacity_budget() {
        let mut cache = SilhouetteCache::new();
        for i in 0..SILHOUETTE_CACHE_CAP {
            cache.rounded_rect(i as f32, 10.0, [0.0; 4], 0.0);
        }
        assert_eq!(cache.len(), SILHOUETTE_CACHE_CAP);
        cache
            .radial(
                &RadialShapeData {
                    point_count: 3,
                    inner_ratio: None,
                },
                10.0,
                10.0,
                0.0,
                0.0,
                0.0,
            )
            .unwrap();
        assert_eq!(cache.len(), 1);
    }

    #[test]
    fn radial_hit_at_shared_capacity_does_not_clear_or_rebuild() {
        let mut cache = SilhouetteCache::new();
        let radial = RadialShapeData {
            point_count: 60,
            inner_ratio: Some(0.382),
        };
        cache.radial(&radial, 200.0, 120.0, 8.0, 0.6, 32.0).unwrap();
        for index in 0..SILHOUETTE_CACHE_CAP - 1 {
            cache.rounded_rect(index as f32, 10.0, [0.0; 4], 0.0);
        }
        assert_eq!(cache.len(), SILHOUETTE_CACHE_CAP);
        assert_eq!(cache.radial_build_count(), 1);

        cache.radial(&radial, 200.0, 120.0, 8.0, 0.6, 32.0).unwrap();

        assert_eq!(cache.len(), SILHOUETTE_CACHE_CAP);
        assert_eq!(cache.radial_build_count(), 1);
    }

    #[test]
    fn rounded_hit_at_shared_capacity_does_not_clear_or_rebuild() {
        let mut cache = SilhouetteCache::new();
        let radial = RadialShapeData {
            point_count: 5,
            inner_ratio: Some(0.4),
        };
        let radial_path = cache.radial(&radial, 200.0, 120.0, 8.0, 0.6, 0.0).unwrap();
        let rounded_path = cache.rounded_rect(200.0, 120.0, [8.0; 4], 0.6);
        for index in 0..SILHOUETTE_CACHE_CAP - 2 {
            cache.rounded_rect(index as f32, 10.0, [0.0; 4], 0.0);
        }
        assert_eq!(cache.len(), SILHOUETTE_CACHE_CAP);

        for _ in 0..3 {
            let hit = cache.rounded_rect(200.0, 120.0, [8.0; 4], 0.6);
            assert_eq!(cache.len(), SILHOUETTE_CACHE_CAP, "a hit admits no new key");
            assert_eq!(hit.generation_id(), rounded_path.generation_id());
            assert_eq!(hit, rounded_path);
            let radial_hit = cache.radial(&radial, 200.0, 120.0, 8.0, 0.6, 0.0).unwrap();
            assert_eq!(radial_hit.generation_id(), radial_path.generation_id());
            assert_eq!(cache.radial_build_count(), 1);
        }
    }

    #[test]
    fn rounded_miss_at_shared_capacity_preserves_clear_on_overflow_policy() {
        let mut cache = SilhouetteCache::new();
        cache
            .radial(
                &RadialShapeData {
                    point_count: 3,
                    inner_ratio: None,
                },
                20.0,
                20.0,
                0.0,
                0.0,
                0.0,
            )
            .unwrap();
        for index in 0..SILHOUETTE_CACHE_CAP - 1 {
            cache.rounded_rect(index as f32, 10.0, [0.0; 4], 0.0);
        }
        assert_eq!(cache.len(), SILHOUETTE_CACHE_CAP);

        let miss = cache.rounded_rect(200.0, 120.0, [8.0; 4], 0.6);
        assert_eq!(cache.len(), 1);
        assert!(cache.radials.is_empty());
        assert_eq!(miss, rounded_rect_path(200.0, 120.0, [8.0; 4], 0.6));
        assert_eq!(
            cache
                .rounded_rect(200.0, 120.0, [8.0; 4], 0.6)
                .generation_id(),
            miss.generation_id(),
        );
    }
}
