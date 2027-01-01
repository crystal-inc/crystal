// VRAM budget (phase 8b.1): the absolute GPU-memory byte ceiling the renderer
// holds itself to, the Skia-LRU backstop that enforces it, and the tile-pool
// SUB-budget derived from it.
//
// GROUND TRUTH. The single VRAM number is Skia's
// `DirectContext::resource_cache_usage().resource_bytes`. It already counts
// EVERY GPU texture this context allocated (tile surfaces, instance snapshots,
// decoded images, Skia text resources, and internal buffers). The benchmark
// proved tiles are inside it (the `text_residual` identity only holds with
// tiles counted), so the budget caps `resource_bytes` DIRECTLY, never
// `resource_bytes + tile_pool_bytes` (that double-counts the tiles).
//
// THREE PIECES (this module owns the pure config; `RenderState` wires it):
//   1. `VramBudget`: the absolute cap, per target (desktop 512 MiB / iPad
//      256 MiB). A constructor parameter on `RenderState`, defaulting to the web
//      target; the native bench overrides it to gate against a chosen cap.
//   2. `skia_cache_limit_bytes()`: the cap minus a headroom margin, fed to
//      `ctx.set_resource_cache_limit(...)`. This is the BACKSTOP that prevents
//      OOM: Skia's own LRU purges the textures IT owns once over the limit, so
//      we never blow the absolute ceiling. It is NOT the policy: Skia's LRU
//      does NOT honor app cross-pool priority (text > image > instance > tile);
//      explicit cross-pool priority eviction is 8b.2's job. The headroom makes
//      Skia start purging BEFORE the hard cap, so a frame's fresh allocations
//      have room under the ceiling.
//
//      SCOPE OF "HOLDS THE LINE". The app cross-pool eviction (8b.2) holds total
//      VRAM under the cap down to each scene's irreducible WARM working set: the
//      textures the VISIBLE content needs THIS frame (visible tiles, on-screen
//      effect-leaf / variant snapshots, the visible images' textures, the text
//      atlas). It sheds only COLD off-screen pools, so it CANNOT drive VRAM below
//      that warm floor: effects-2k's visible shadowed leaves, for instance, hold
//      ~36 MB of effect-leaf snapshots that no app eviction can free while they're
//      on screen. The Skia LRU backstop (3, above) is the LAST resort below that
//      floor. It can purge a warm texture under genuine OOM pressure (then it
//      re-bakes next frame). So the guarantee is: app eviction holds an arbitrary
//      cap down to the warm working set; the backstop guards anything tighter.
//   3. `tile_pool_bytes()`: the tile pool's byte sub-budget, bounded to ≤50%
//      of the global cap (and ≤ the historical 128 MiB default). On iPad
//      (256 MiB global) this drops to 128 MiB → but capped further by the 64
//      MiB iPad tile cap so tiles can't crowd out text/image/instance textures.
//      The tile pool keeps its existing farthest-from-view eviction WITHIN this
//      sub-budget.

use crate::tiles::pool::{TILE_BYTES, TILE_POOL_BYTES};

/// Maximum retained CPU command ownership for a renderer paint recording.
pub(crate) const MAX_RECORDED_PAINT_BYTES: usize = 64 * 1024 * 1024;

/// Absolute desktop VRAM ceiling: 512 MiB. A roomy laptop/desktop GPU budget,
/// at this cap the 8a/8d bench peaks well under it (the heaviest, effects-2k,
/// peaks ~80 MB; the lighter scenes far less), so this leaves wide margin while
/// still being a hard backstop against a pathological scene.
pub const DESKTOP_VRAM_BYTES: usize = 512 * 1024 * 1024;

/// Absolute iPad/mobile VRAM ceiling: 256 MiB. Half the desktop cap: mobile
/// GPUs share memory with the system and tolerate far less resident texture.
pub const IPAD_VRAM_BYTES: usize = 256 * 1024 * 1024;

/// The web/wasm default the emscripten shim passes at `init_gl`. The browser
/// target is desktop-class today (the iPad PWA path picks `IPAD_VRAM_BYTES`
/// explicitly once it exists).
pub const DEFAULT_VRAM_BYTES: usize = DESKTOP_VRAM_BYTES;

/// Headroom fraction reserved below the absolute cap for the Skia-LRU backstop.
/// `set_resource_cache_limit` is set to `cap × (1 − HEADROOM)` so Skia begins
/// purging BEFORE the hard ceiling: a frame's in-flight fresh allocations
/// (a few tiles + a snapshot) then fit under the absolute cap. 12% of 512 MiB ≈
/// 61 MiB of slack, comfortably more than one frame's worst-case new textures.
pub const SKIA_LIMIT_HEADROOM: f32 = 0.12;

/// SOFT-TARGET fraction (phase 8b.2): the cap × 0.8, the level the APP-driven
/// cross-pool priority eviction (`render::eviction`) drives total VRAM back
/// under after each frame. It sits BELOW the Skia-LRU backstop
/// (`skia_cache_limit_bytes` = cap × 0.88), so the app eviction runs FIRST,
/// shedding the lowest-value pools in priority order (cold tiles → cold instance
/// snapshots → cold image textures → …) before Skia's age-based LRU (which does
/// NOT honor our priority) ever has to fire. 0.8 leaves an 8-percentage-point
/// gap below the backstop so the app policy owns the steady-state pressure
/// response and the backstop stays a pure OOM last resort.
pub const SOFT_TARGET_FRACTION: f32 = 0.8;

/// The MOST of the global cap the tile pool may claim: 50%. Tiles are the
/// largest single pool but must leave room for text resources + decoded images +
/// instance snapshots, so they never take more than half the ceiling. The
/// derived sub-budget is `min(global × 0.5, TILE_POOL_BYTES, per-target cap)`.
pub const TILE_POOL_GLOBAL_FRACTION: f32 = 0.5;

/// The MOST of the global cap ONE cached variant snapshot may claim: 1/16.
///
/// The snapshot exists to make a component drawn many times cheap: paint once,
/// blit per instance. A variant whose surface rivals the whole tile pool has
/// inverted that trade: it evicts everything else to serve a handful of nodes,
/// while the inline walk renders it correctly for free. The surface can grow far
/// beyond the variant's box, because it must also cover what the variant's
/// effects paint outside it: a 100x100 variant carrying a 1000-radius blur pads
/// to 3100x3100, which is 38 MiB the texture cap alone does not refuse.
///
/// 1/16 is 32 MiB on desktop and 16 MiB on the iPad target: comfortably above
/// any ordinary component (a 320x200 card with a shadow bakes 1.7 MiB at a 2x
/// step) and below the pathological ones.
pub const SNAPSHOT_VARIANT_MAX_CAP_FRACTION: f32 = 0.0625;

/// Hard cap on the tile-pool sub-budget for the iPad/mobile target: 64 MiB ⇒ 64
/// resident tile slots. On a 256 MiB global cap the 50% fraction would allow
/// 128 MiB, but tiles crowding out text/image/instance textures on a
/// memory-tight device is the failure we guard against, so the mobile tile
/// pool is pinned to 64 MiB regardless of the fraction.
pub const IPAD_TILE_POOL_BYTES: usize = 64 * 1024 * 1024;

/// The share of the device's recommended working set one canvas may claim
/// (`VramBudget::for_device`). On Apple silicon the GPU draws from the same
/// memory as everything else, so a canvas takes a quarter of what the system
/// says the GPU can use without slowing down, and leaves the rest.
pub const DEVICE_WORKING_SET_FRACTION: f64 = 0.25;

/// The most a device-derived budget claims, however much the device has.
pub const MAX_DEVICE_VRAM_BYTES: u64 = 4 * 1024 * 1024 * 1024;

/// The VRAM budget for one `RenderState`: the absolute byte ceiling plus the
/// derived Skia-limit + tile-pool sub-budget. Constructed per target; the
/// absolute `cap_bytes` is the number the budget GATE asserts `resource_bytes`
/// stays under.
///
/// DPI NOTE: the cap is the ABSOLUTE byte ceiling regardless of devicePixelRatio;
/// a high-DPR device fits FEWER logical tiles under the same byte cap (each
/// tile texture is a fixed 512² RGBA8 = 1 MiB irrespective of DPR), which is
/// correct: VRAM is bytes, not logical area.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct VramBudget {
    /// The absolute VRAM byte ceiling: the GATE number `resource_bytes` must
    /// stay at or below.
    cap_bytes: usize,
    /// `true` for the iPad/mobile target: pins the tile-pool sub-budget to the
    /// tighter `IPAD_TILE_POOL_BYTES` so tiles can't starve other pools.
    mobile: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_device_budget(working_set: u64, fraction: f64, minimum: u64, maximum: u64) -> usize;
    fn crystal_pool_budget(cap: usize, fraction: f32, minimum: usize, maximum: usize) -> usize;
    fn crystal_admits_gpu_allocation(
        resident: usize,
        purgeable: usize,
        additional: usize,
        limit: usize,
    ) -> bool;
}

impl VramBudget {
    /// The desktop budget sized to a device whose recommended GPU working set
    /// is `working_set_bytes`: `DEVICE_WORKING_SET_FRACTION` of it, never below
    /// the fixed desktop budget nor above `MAX_DEVICE_VRAM_BYTES`. Only the cap
    /// grows; the tile pool keeps its own ceiling (`TILE_POOL_BYTES`), so the
    /// room goes to image textures and instance snapshots.
    pub fn for_device(working_set_bytes: u64) -> Self {
        #[cfg(feature = "blood")]
        {
            // SAFETY: scalar C ABI, with 64-bit sizes on the supported target.
            Self::with_cap_bytes(crate::blood::checked(|| unsafe {
                crystal_device_budget(
                    working_set_bytes,
                    DEVICE_WORKING_SET_FRACTION,
                    DESKTOP_VRAM_BYTES as u64,
                    MAX_DEVICE_VRAM_BYTES,
                )
            }))
        }
        #[cfg(not(feature = "blood"))]
        {
            let share = (working_set_bytes as f64 * DEVICE_WORKING_SET_FRACTION) as u64;
            let cap = share.clamp(DESKTOP_VRAM_BYTES as u64, MAX_DEVICE_VRAM_BYTES);
            Self::with_cap_bytes(usize::try_from(cap).unwrap_or(usize::MAX))
        }
    }

    /// What another context leaves of this budget when it holds `used` bytes.
    pub fn beside(&self, used: usize) -> Self {
        Self {
            cap_bytes: self.cap_bytes.saturating_sub(used),
            ..*self
        }
    }

    /// This budget while the system is short of memory: no more than the fixed
    /// desktop budget.
    pub fn under_memory_pressure(&self) -> Self {
        self.with_runtime_cap(self.cap_bytes.min(DESKTOP_VRAM_BYTES))
    }

    /// The desktop budget (512 MiB cap, desktop tile-pool sizing).
    pub const fn desktop() -> Self {
        Self {
            cap_bytes: DESKTOP_VRAM_BYTES,
            mobile: false,
        }
    }

    /// The iPad/mobile budget (256 MiB cap, 64 MiB tile-pool sub-budget).
    pub const fn ipad() -> Self {
        Self {
            cap_bytes: IPAD_VRAM_BYTES,
            mobile: true,
        }
    }

    /// A budget with an EXPLICIT absolute cap (desktop tile-pool sizing). Used by
    /// the native bench to gate against a chosen ceiling without picking a target
    /// preset.
    pub const fn with_cap_bytes(cap_bytes: usize) -> Self {
        Self {
            cap_bytes,
            mobile: false,
        }
    }

    /// Retarget while preserving platform-specific pool sizing.
    pub const fn with_runtime_cap(&self, cap_bytes: usize) -> Self {
        Self {
            cap_bytes,
            mobile: self.mobile,
        }
    }

    /// Separate CPU derived caches retain their historical maxima. They are
    /// not charged as GPU residency or described as a whole-process cap.
    pub fn cpu_decoded_limit_bytes(&self) -> usize {
        self.cap_bytes.min(128 * 1024 * 1024)
    }
    pub fn retained_text_limit_bytes(&self) -> usize {
        self.cap_bytes.min(256 * 1024 * 1024)
    }

    /// The absolute VRAM byte ceiling: the budget-GATE number.
    pub const fn cap_bytes(&self) -> usize {
        self.cap_bytes
    }

    /// Admit transient GPU work against the same context-wide cap as eviction.
    /// Reclaimable Skia scratch is excluded; in-flight and externally retained
    /// resources remain charged. Preserve the existing headroom for buffers and
    /// backend allocation rounding. Unlike the cache limit, tiny caps are NOT
    /// floored to a tile: an optional allocation may simply be refused.
    pub(crate) fn admits_gpu_allocation(
        &self,
        resident: usize,
        purgeable: usize,
        additional: usize,
    ) -> bool {
        #[cfg(feature = "blood")]
        {
            // SAFETY: scalar C ABI, with 64-bit sizes on the supported target.
            let limit = self.skia_cache_limit_bytes().min(self.cap_bytes);
            crate::blood::checked(|| unsafe {
                crystal_admits_gpu_allocation(resident, purgeable, additional, limit)
            })
        }
        #[cfg(not(feature = "blood"))]
        {
            let pinned = resident.saturating_sub(purgeable);
            pinned
                .checked_add(additional)
                .is_some_and(|total| total <= self.skia_cache_limit_bytes().min(self.cap_bytes))
        }
    }

    /// The Skia resource-cache limit (`set_resource_cache_limit`): the cap minus
    /// the headroom margin, so Skia's LRU purges BEFORE the hard ceiling. Floored
    /// at one tile so a pathological tiny cap never yields a zero limit.
    pub fn skia_cache_limit_bytes(&self) -> usize {
        #[cfg(feature = "blood")]
        {
            // SAFETY: scalar C ABI, with 64-bit sizes on the supported target.
            crate::blood::checked(|| unsafe {
                crystal_pool_budget(
                    self.cap_bytes,
                    1.0 - SKIA_LIMIT_HEADROOM,
                    TILE_BYTES,
                    usize::MAX,
                )
            })
        }
        #[cfg(not(feature = "blood"))]
        {
            let limit = (self.cap_bytes as f32 * (1.0 - SKIA_LIMIT_HEADROOM)) as usize;
            limit.max(TILE_BYTES)
        }
    }

    /// The SOFT TARGET (phase 8b.2): `cap × SOFT_TARGET_FRACTION` (0.8). The
    /// APP-driven cross-pool eviction (`render::eviction::run_priority_eviction`)
    /// runs after each frame's VRAM read and, if `resource_bytes` is over this
    /// target, sheds the lowest-value pools in priority order until back under it.
    /// STRICTLY below `skia_cache_limit_bytes` (0.8 < 0.88) so the app policy
    /// fires before Skia's age-based backstop. Floored at one tile so a
    /// pathological tiny cap never yields a zero target.
    pub fn soft_target_bytes(&self) -> usize {
        #[cfg(feature = "blood")]
        {
            // SAFETY: scalar C ABI, with 64-bit sizes on the supported target.
            crate::blood::checked(|| unsafe {
                crystal_pool_budget(self.cap_bytes, SOFT_TARGET_FRACTION, TILE_BYTES, usize::MAX)
            })
        }
        #[cfg(not(feature = "blood"))]
        {
            let target = (self.cap_bytes as f32 * SOFT_TARGET_FRACTION) as usize;
            target.max(TILE_BYTES)
        }
    }

    /// The tile-pool byte sub-budget, derived from the global cap: the MIN of
    /// (a) `global × TILE_POOL_GLOBAL_FRACTION`, (b) the historical
    /// `TILE_POOL_BYTES` default (so a huge cap never inflates the tile pool past
    /// its tuned size), and, on the mobile target, (c) `IPAD_TILE_POOL_BYTES`.
    /// Floored at one tile so the pool always holds at least the tile being
    /// acquired. Always ≤ the global cap by construction (the 50% fraction).
    pub fn tile_pool_bytes(&self) -> usize {
        #[cfg(feature = "blood")]
        {
            // SAFETY: scalar C ABI, with 64-bit sizes on the supported target.
            let max = if self.mobile {
                TILE_POOL_BYTES.min(IPAD_TILE_POOL_BYTES)
            } else {
                TILE_POOL_BYTES
            };
            crate::blood::checked(|| unsafe {
                crystal_pool_budget(self.cap_bytes, TILE_POOL_GLOBAL_FRACTION, TILE_BYTES, max)
            })
        }
        #[cfg(not(feature = "blood"))]
        {
            let from_fraction = (self.cap_bytes as f32 * TILE_POOL_GLOBAL_FRACTION) as usize;
            let mut budget = from_fraction.min(TILE_POOL_BYTES);
            if self.mobile {
                budget = budget.min(IPAD_TILE_POOL_BYTES);
            }
            budget.max(TILE_BYTES)
        }
    }
}

impl Default for VramBudget {
    /// The web/wasm default: the desktop-class browser ceiling.
    fn default() -> Self {
        Self::with_cap_bytes(DEFAULT_VRAM_BYTES)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_device_budget_is_a_quarter_of_its_working_set_within_bounds() {
        const GIB: u64 = 1024 * 1024 * 1024;
        for (working_set, cap) in [
            (GIB, DESKTOP_VRAM_BYTES),
            (12 * GIB, 3 * GIB as usize),
            (64 * GIB, MAX_DEVICE_VRAM_BYTES as usize),
            (0, DESKTOP_VRAM_BYTES),
        ] {
            let budget = VramBudget::for_device(working_set);
            assert_eq!(budget.cap_bytes(), cap, "working set {working_set}");
            assert_eq!(
                budget.tile_pool_bytes(),
                TILE_POOL_BYTES,
                "tiles keep their ceiling"
            );
            assert_eq!(
                budget.under_memory_pressure().cap_bytes(),
                DESKTOP_VRAM_BYTES,
                "under pressure a device budget falls back to the fixed one"
            );
        }
        let small = VramBudget::with_cap_bytes(64 * 1024 * 1024);
        assert_eq!(
            small.under_memory_pressure(),
            small,
            "pressure never raises a budget"
        );
    }

    #[test]
    fn desktop_cap_is_512_mib() {
        assert_eq!(VramBudget::desktop().cap_bytes(), 512 * 1024 * 1024);
    }

    #[test]
    fn ipad_cap_is_256_mib() {
        assert_eq!(VramBudget::ipad().cap_bytes(), 256 * 1024 * 1024);
    }

    #[test]
    fn default_is_the_desktop_web_cap() {
        assert_eq!(VramBudget::default().cap_bytes(), DEFAULT_VRAM_BYTES);
        assert_eq!(DEFAULT_VRAM_BYTES, DESKTOP_VRAM_BYTES);
    }

    #[test]
    fn skia_limit_is_cap_minus_headroom_and_below_cap() {
        let b = VramBudget::desktop();
        let limit = b.skia_cache_limit_bytes();
        // The limit is the cap minus ~12%, so Skia purges before the hard ceiling.
        let expected = (b.cap_bytes() as f32 * (1.0 - SKIA_LIMIT_HEADROOM)) as usize;
        assert_eq!(limit, expected);
        // CRITICAL backstop invariant: the Skia limit is STRICTLY below the cap.
        assert!(
            limit < b.cap_bytes(),
            "skia limit {limit} must be below the cap {}",
            b.cap_bytes()
        );
    }

    #[test]
    fn soft_target_is_below_the_skia_limit_and_the_cap() {
        // The app eviction soft target (0.8) must sit strictly below the Skia
        // backstop (0.88) so the app policy fires first, and below the cap.
        let b = VramBudget::desktop();
        let soft = b.soft_target_bytes();
        let skia = b.skia_cache_limit_bytes();
        let expected = (b.cap_bytes() as f32 * SOFT_TARGET_FRACTION) as usize;
        assert_eq!(soft, expected);
        assert!(
            soft < skia,
            "soft target {soft} must be below the Skia limit {skia} (app evicts first)"
        );
        assert!(
            soft < b.cap_bytes(),
            "soft target {soft} must be below the cap"
        );
    }

    #[test]
    fn soft_target_floored_at_one_tile_for_a_tiny_cap() {
        let b = VramBudget::with_cap_bytes(1);
        assert_eq!(b.soft_target_bytes(), TILE_BYTES);
    }

    #[test]
    fn skia_limit_floored_at_one_tile_for_a_tiny_cap() {
        // A pathological sub-tile cap must never yield a zero Skia limit.
        let b = VramBudget::with_cap_bytes(1);
        assert_eq!(b.skia_cache_limit_bytes(), TILE_BYTES);
    }

    #[test]
    fn desktop_tile_pool_is_256_mib() {
        // Desktop: 50% of 512 MiB = 256 MiB, and TILE_POOL_BYTES is now 256 MiB, so
        // the min is 256 MiB ⇒ 256 resident tile slots. Raised from the old 128 MiB
        // clamp, which throttled the tile cache below a retina screen's working set
        // (visible ∪ interest) → eviction thrash.
        let b = VramBudget::desktop();
        assert_eq!(b.tile_pool_bytes(), TILE_POOL_BYTES);
        assert_eq!(b.tile_pool_bytes(), 256 * 1024 * 1024);
        assert_eq!(b.tile_pool_bytes() / TILE_BYTES, 256);
    }

    #[test]
    fn ipad_tile_pool_drops_to_64_mib() {
        // iPad: 50% of 256 MiB = 128 MiB, clamped under TILE_POOL_BYTES (256 MiB),
        // then pinned to the 64 MiB mobile tile cap so tiles can't starve other
        // pools; 64 resident slots.
        let b = VramBudget::ipad();
        assert_eq!(b.tile_pool_bytes(), IPAD_TILE_POOL_BYTES);
        assert_eq!(b.tile_pool_bytes(), 64 * 1024 * 1024);
        assert_eq!(b.tile_pool_bytes() / TILE_BYTES, 64);
    }

    #[test]
    fn tile_pool_never_exceeds_half_the_global_cap() {
        // The sub-budget is ≤ 50% of the global cap for EVERY target/cap.
        for b in [
            VramBudget::desktop(),
            VramBudget::ipad(),
            VramBudget::with_cap_bytes(64 * 1024 * 1024),
            VramBudget::with_cap_bytes(1024 * 1024 * 1024),
        ] {
            let half = (b.cap_bytes() as f32 * TILE_POOL_GLOBAL_FRACTION) as usize;
            assert!(
                b.tile_pool_bytes() <= half,
                "tile pool {} must be ≤ half the cap {half} (cap {})",
                b.tile_pool_bytes(),
                b.cap_bytes()
            );
        }
    }

    #[test]
    fn small_cap_tile_pool_follows_the_fraction() {
        // A 64 MiB cap: 50% = 32 MiB, below both TILE_POOL_BYTES and the iPad
        // cap, so the fraction wins; 32 resident slots.
        let b = VramBudget::with_cap_bytes(64 * 1024 * 1024);
        assert_eq!(b.tile_pool_bytes(), 32 * 1024 * 1024);
        assert_eq!(b.tile_pool_bytes() / TILE_BYTES, 32);
    }

    #[test]
    fn tile_pool_floored_at_one_tile_for_a_tiny_cap() {
        // Even a sub-tile cap holds at least the one tile being acquired.
        let b = VramBudget::with_cap_bytes(1);
        assert_eq!(b.tile_pool_bytes(), TILE_BYTES);
    }
}

#[cfg(test)]
mod gpu_admission_tests {
    use super::*;

    #[test]
    fn transient_work_counts_pinned_bytes_and_preserves_headroom() {
        let budget = VramBudget::with_cap_bytes(16 * 1024 * 1024);
        let limit = budget.skia_cache_limit_bytes();
        assert!(budget.admits_gpu_allocation(limit, 1024, 1024));
        assert!(!budget.admits_gpu_allocation(limit, 1024, 1025));
        assert!(!budget.admits_gpu_allocation(limit, 0, 1));
        assert!(!budget.admits_gpu_allocation(usize::MAX, 0, 1));
        assert!(!VramBudget::with_cap_bytes(1).admits_gpu_allocation(0, 0, 2));
    }
}
