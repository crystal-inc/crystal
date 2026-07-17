// Silhouette memo: the keyed cache over `rounded_rect_path` (the only
// parametric silhouette family worth caching — squircle tessellation is the
// expensive build) plus the per-render-thread `thread_local!` the dispatch
// reads through.

use std::collections::HashMap;

use skia_safe::Path;

use super::rounded_rect_path;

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

/// Safety-valve cap on the distinct silhouette keys retained (see `rounded_rect`).
const SILHOUETTE_CACHE_CAP: usize = 4096;

/// Keyed cache over `rounded_rect_path` (the only parametric silhouette
/// family worth caching — squircle tessellation is the expensive build).
/// Bounded by `SILHOUETTE_CACHE_CAP` (clear-on-overflow). The `build_*` functions
/// stay pure; callers opt into caching via the thread-local below.
#[derive(Default)]
pub struct SilhouetteCache {
    map: HashMap<SilhouetteKey, Path>,
}

impl SilhouetteCache {
    pub fn new() -> Self {
        Self::default()
    }

    /// The cached rounded-rect/squircle path for these parameters, building
    /// it on first request. Returns a clone (Skia paths are copy-on-write —
    /// the clone shares the immutable path data).
    pub fn rounded_rect(&mut self, w: f32, h: f32, radii: [f32; 4], smoothing: f32) -> Path {
        // Bound the memo. Keys are LOCAL-space geometries (scale-independent), so a
        // doc has at most a few thousand distinct ones — the cap is a safety valve,
        // almost never hit. Clear-on-overflow (vs a full LRU) keeps it simple; the
        // rebuild after a rare clear is cheap and self-heals on the next frame.
        if self.map.len() >= SILHOUETTE_CACHE_CAP {
            self.map.clear();
        }
        self.map
            .entry(SilhouetteKey::new(w, h, radii, smoothing))
            .or_insert_with(|| rounded_rect_path(w, h, radii, smoothing))
            .clone()
    }

    pub fn len(&self) -> usize {
        self.map.len()
    }

    pub fn is_empty(&self) -> bool {
        self.map.is_empty()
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

/// Test-only: clear the thread-local silhouette memo so a cache-sensitive test
/// (or a fresh measurement) starts from an empty cache.
#[cfg(test)]
pub fn clear_silhouette_cache_for_test() {
    SILHOUETTE_CACHE.with(|c| c.borrow_mut().map.clear());
}

#[cfg(test)]
mod tests {
    // These tests reach the PRIVATE thread-local `SILHOUETTE_CACHE` and the
    // private `SilhouetteCache.map` field, so they live here beside the cache
    // (not in the shared `geometry/tests.rs`).
    use super::*;
    use crate::render::geometry::silhouette_lod;
    use crate::scene::modifiers::EffectiveLocal;
    use crate::scene::shape::{Kind, Shape};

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
}
