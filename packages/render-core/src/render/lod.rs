//! LEVEL-OF-DETAIL (LOD) flags with hysteresis. The TS thresholds live in
//! `packages/renderer/src/core/lod.ts`.
//!
//! As the user zooms out, expensive per-node work (shadows, gradient/pattern
//! fills, text glyph layout, container labels) provides ever-diminishing visual
//! value. This module turns a continuous viewport `scale` into a small set of
//! boolean flags consumed by the paint walk (`paint_tile`) + the chrome pass
//! (`paint_chrome`'s container labels).
//!
//! Two design goals (identical to `lod.ts`):
//!   1. Far-zoom-out savings WITHOUT changing normal-zoom appearance: every
//!      threshold sits well below 0.5× so a user working at 0.5–2× sees the same
//!      pixels they always did.
//!   2. No flag thrashing at a threshold: a flag is held across a small
//!      hysteresis dead-band around its boundary, so panning/jittering exactly
//!      at a threshold keeps the prior state instead of flipping every frame.
//!
//! The thresholds, the hysteresis fraction, and the `>=` / `<` direction of each
//! flag MUST match `lod.ts` so projection and painting agree at every zoom. The thresholds
//! are the GENERATED constants (drift-guarded against the TS `config.ts` by
//! `deltaLayoutV2.test.ts`), so they can't drift; `HYSTERESIS` is mirrored here
//! by value (the dead-band test below pins it).

use crate::delta::generated_layout_v2::{LOD_HIDE_TEXT, LOD_MIN_LABEL, LOD_SHADOWS};

/// Fraction a scale must travel PAST a boundary before a flag is allowed to
/// flip. A small band (5%) is enough to stop per-frame oscillation when the user
/// hovers a threshold while panning/zooming, without making a deliberate zoom
/// feel sticky. Mirrors `HYSTERESIS` in `lod.ts`.
pub const HYSTERESIS: f32 = 0.05;

/// PATH GEOMETRY LOD (8c.3). The scale AT-OR-BELOW which Visvalingam-Whyatt path
/// simplification engages. It is a render-core-internal LOD knob with no TS twin,
/// so it is not a generated
/// constant; it is pinned by the test below. Chosen well under 0.5× so normal
/// working zoom (and every golden, rendered at scale 1) drops ZERO vertices: at
/// `scale >= LOD_PATH_SIMPLIFY` the threshold is exactly 0 (identity filter).
/// 0.25× = the same band the shadows LOD uses, by the time the user is at
/// quarter zoom, a single path vertex's contribution is comfortably sub-pixel.
pub const LOD_PATH_SIMPLIFY: f32 = 0.25;

/// Target device-space area (in device px², doubled-area units to match the
/// stored VW weights, which are doubled triangle areas) below which a path
/// vertex's contribution is considered sub-pixel and dropped. 2.0 doubled = 1.0
/// real device px²: the standard "smaller than a pixel" cut, the same 1-px
/// reasoning as the 8c.2 sub-pixel leaf skip. The WORLD-space threshold handed to
/// the filter is this divided by `factor²` (`factor = scale·dpr`), because a
/// world triangle of doubled-area `A` projects to `A·factor²` device doubled-area,
/// so `world_threshold = DEVICE / factor²` keeps the cut at a fixed device-pixel
/// size across zoom.
pub const PATH_SIMPLIFY_DEVICE_AREA: f32 = 2.0;

/// The held LOD flags. Updated once per frame from the viewport scale (with
/// hysteresis) and read by the paint walk + chrome pass: the raw per-tile
/// threshold checks are replaced by these HELD flags so a flip is stable across
/// the dead-band (no glyphs↔bar / shadow on↔off / label show↔hide thrash).
#[cfg_attr(feature = "blood", repr(C))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LodFlags {
    /// Render text glyphs. The renderer no longer greeks or LOD-culls text (it
    /// always paints real glyphs at every zoom) so this flag is not read by the
    /// paint walk; it is kept only as a parity mirror of `lod.ts`'s `showText`.
    pub show_text: bool,
    /// Build shadow effect structures (drop / inner shadows). Blur is NOT gated.
    pub show_shadows: bool,
    /// Draw screen-space container labels above frames/sections/component-sets.
    pub show_labels: bool,
    /// PATH GEOMETRY LOD (8c.3): simplify high-vertex bezier paths' FILL geometry
    /// (Visvalingam-Whyatt vertex drop). ON below `LOD_PATH_SIMPLIFY` (`scale <`,
    /// hysteresis-held like the others). When ON, the paint walk derives the
    /// world-space area threshold from the live `factor` (`PATH_SIMPLIFY_DEVICE_
    /// AREA / factor²`) and drops sub-threshold path vertices; when OFF the
    /// threshold is 0 (identity: full path). The boolean (not the float) is what
    /// holds with hysteresis, so a scale at a band edge doesn't flicker the
    /// simplification on/off; the float varies continuously within the active
    /// band, which is fine (vertices fade as you keep zooming out, no thrash at a
    /// discrete boundary).
    pub simplify_paths: bool,
}

/// Detail inputs baked into scene tiles. Screen-space labels and the legacy
/// text parity flag do not participate in tile-cache validity.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct TileLod {
    show_shadows: bool,
    simplify_paths: bool,
}

impl LodFlags {
    pub(crate) fn tile_content(self) -> TileLod {
        // Exhaustive destructuring forces a new flag to state its cache owner.
        let Self {
            show_shadows,
            simplify_paths,
            show_text: _,
            show_labels: _,
        } = self;
        TileLod {
            show_shadows,
            simplify_paths,
        }
    }
}

impl Default for LodFlags {
    /// The all-on flags (normal zoom). Used as the engine's initial value.
    fn default() -> Self {
        LodFlags {
            show_text: true,
            show_shadows: true,
            show_labels: true,
            simplify_paths: false,
        }
    }
}

/// One threshold flag with hysteresis (`nextGeFlag` in `lod.ts`). A flag that is
/// ON (scale was at-or-above the threshold) only turns OFF once the scale drops
/// below `threshold * (1 - H)`; an OFF flag only turns ON once the scale rises
/// above `threshold * (1 + H)`. In the dead-band `[T*(1-H), T*(1+H)]` the
/// previous state is held, so jittering exactly at the threshold never flips.
///
/// `ge` semantics: the flag means "scale >= threshold". For "scale < threshold"
/// semantics (`simplify_paths`) the caller inverts (see `next_lod_flags`).
#[cfg(not(feature = "blood"))]
fn next_ge_flag(prev: bool, scale: f32, threshold: f32) -> bool {
    if prev {
        scale >= threshold * (1.0 - HYSTERESIS)
    } else {
        scale >= threshold * (1.0 + HYSTERESIS)
    }
}

/// Derive LOD flags from a viewport scale with NO hysteresis (the first read /
/// seed). Pure: the same scale always yields the same flags. Same thresholds +
/// directions as `lodFlagsFor` in `lod.ts`.
#[cfg(not(feature = "blood"))]
pub fn lod_flags_for(scale: f32) -> LodFlags {
    LodFlags {
        show_shadows: scale >= LOD_SHADOWS,
        show_text: scale >= LOD_HIDE_TEXT,
        show_labels: scale >= LOD_MIN_LABEL,
        // Path simplification is ON BELOW the threshold (inverted flag).
        simplify_paths: scale < LOD_PATH_SIMPLIFY,
    }
}

/// Compute the next LOD flags from a scale WITH per-threshold hysteresis
/// (`nextLodFlags` in `lod.ts`). Each flag is held across a small dead-band
/// around its threshold so a scale oscillating at a boundary keeps the prior
/// flag instead of flipping every frame. Flags are derived from the RAW scale
/// (not the coarse zoom ladder) so each threshold gets its own boundary: the
/// ladder is for effect-cache / re-tile resolution stepping, not flag thresholds.
#[cfg(not(feature = "blood"))]
pub fn next_lod_flags(prev: LodFlags, scale: f32) -> LodFlags {
    LodFlags {
        show_shadows: next_ge_flag(prev.show_shadows, scale, LOD_SHADOWS),
        show_text: next_ge_flag(prev.show_text, scale, LOD_HIDE_TEXT),
        show_labels: next_ge_flag(prev.show_labels, scale, LOD_MIN_LABEL),
        // `simplify_paths` is an inverted-flag shape (ON BELOW the threshold): ON
        // below `LOD_PATH_SIMPLIFY`, held across the dead-band so a scale at the
        // band edge doesn't flip path simplification on/off every frame (8c.3).
        simplify_paths: !next_ge_flag(!prev.simplify_paths, scale, LOD_PATH_SIMPLIFY),
    }
}

/// The WORLD-space doubled-area threshold the path-simplification filter uses
/// this frame (8c.3). When the held `simplify_paths` flag is OFF the threshold is
/// `0.0`: the IDENTITY filter (no vertex dropped), so normal/golden zoom paints
/// the full path. When ON, the device-pixel cut `PATH_SIMPLIFY_DEVICE_AREA` is
/// converted to world units by dividing by `factor²` (`factor = scale·dpr`): a
/// world triangle of doubled-area `A` projects to `A·factor²` device doubled-area,
/// so this keeps the drop cut at a FIXED device-pixel size at every zoom. A
/// non-positive factor (shouldn't occur with a real viewport) yields 0 (no-op).
#[cfg(not(feature = "blood"))]
pub fn path_simplify_threshold(flags: LodFlags, factor: f32) -> f32 {
    if !flags.simplify_paths || factor <= 0.0 {
        return 0.0;
    }
    path_simplify_device_area() / (factor * factor)
}

// ── Edge anti-aliasing while moving (fast mode) ──────────────────────────────
// During a pan/zoom/drag the paint skips edge anti-aliasing to keep frames
// cheap. That only costs jagged edges on a feature several device pixels wide;
// a thinner one (a hairline stroke, the strokes and dots of an illustration)
// drawn aliased keeps only the pixels its centre crosses and breaks into
// fragments. So a feature thinner than `ALIASED_MIN_DEVICE_PX` keeps its AA.
const ALIASED_MIN_DEVICE_PX: f32 = 4.0;

/// Which edges a paint pass draws anti-aliased.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EdgeAntiAlias {
    /// Local thickness from which a feature may be drawn aliased.
    aliased_from: f32,
}

impl EdgeAntiAlias {
    /// Every edge anti-aliased: a settled bake, an export, a snapshot.
    pub const ALWAYS: Self = Self {
        aliased_from: f32::INFINITY,
    };

    /// The pass's rule at the world→device `factor`.
    #[cfg(not(feature = "blood"))]
    pub fn for_pass(fast_mode: bool, factor: f32) -> Self {
        if fast_mode && factor > 0.0 {
            Self {
                aliased_from: ALIASED_MIN_DEVICE_PX / factor,
            }
        } else {
            Self::ALWAYS
        }
    }

    /// Whether a feature `thickness` local units thick is drawn anti-aliased.
    #[cfg(not(feature = "blood"))]
    pub fn for_thickness(self, thickness: f32) -> bool {
        thickness.is_nan() || thickness < self.aliased_from
    }
}

#[cfg(test)]
thread_local! {
    /// Measurement-only override of `PATH_SIMPLIFY_DEVICE_AREA` (0 disables it).
    pub(crate) static PATH_SIMPLIFY_DEVICE_AREA_OVERRIDE: std::cell::Cell<Option<f32>> =
        const { std::cell::Cell::new(None) };
}

#[inline]
fn path_simplify_device_area() -> f32 {
    #[cfg(test)]
    if let Some(value) = PATH_SIMPLIFY_DEVICE_AREA_OVERRIDE.with(std::cell::Cell::get) {
        return value;
    }
    PATH_SIMPLIFY_DEVICE_AREA
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_lod_flags(
        scale: f32,
        text: f32,
        shadows: f32,
        labels: f32,
        simplify: f32,
        hysteresis: f32,
        prev: *const LodFlags,
        has_previous: bool,
    ) -> LodFlags;
    fn crystal_paint_lod_area(simplify: bool, factor: f32, device_area: f32) -> f32;
    fn crystal_paint_lod_edge_threshold(fast: bool, factor: f32, min_device: f32) -> f32;
    fn crystal_paint_lod_antialias(thickness: f32, aliased_from: f32) -> bool;
}

#[cfg(feature = "blood")]
fn blood_lod_flags(scale: f32, prev: Option<LodFlags>) -> LodFlags {
    // SAFETY: the previous value is initialized and lent read-only during the call.
    crate::blood::checked(|| unsafe {
        crystal_paint_lod_flags(
            scale,
            LOD_HIDE_TEXT,
            LOD_SHADOWS,
            LOD_MIN_LABEL,
            LOD_PATH_SIMPLIFY,
            HYSTERESIS,
            &prev.unwrap_or_default(),
            prev.is_some(),
        )
    })
}

#[cfg(feature = "blood")]
pub fn lod_flags_for(scale: f32) -> LodFlags {
    blood_lod_flags(scale, None)
}

#[cfg(feature = "blood")]
pub fn next_lod_flags(prev: LodFlags, scale: f32) -> LodFlags {
    blood_lod_flags(scale, Some(prev))
}

#[cfg(feature = "blood")]
pub fn path_simplify_threshold(flags: LodFlags, factor: f32) -> f32 {
    // SAFETY: this export accepts only scalar values.
    crate::blood::checked(|| unsafe {
        crystal_paint_lod_area(flags.simplify_paths, factor, path_simplify_device_area())
    })
}

#[cfg(feature = "blood")]
impl EdgeAntiAlias {
    pub fn for_pass(fast_mode: bool, factor: f32) -> Self {
        // SAFETY: this export accepts only scalar values.
        let aliased_from = crate::blood::checked(|| unsafe {
            crystal_paint_lod_edge_threshold(fast_mode, factor, ALIASED_MIN_DEVICE_PX)
        });
        Self { aliased_from }
    }

    pub fn for_thickness(self, thickness: f32) -> bool {
        // SAFETY: this export accepts only scalar values.
        crate::blood::checked(|| unsafe {
            crystal_paint_lod_antialias(thickness, self.aliased_from)
        })
    }
}

#[cfg(test)]
mod edge_tests {
    use super::EdgeAntiAlias;

    #[test]
    fn only_thin_features_keep_anti_aliasing_while_moving() {
        let moving = EdgeAntiAlias::for_pass(true, 0.5);
        assert!(
            moving.for_thickness(1.0),
            "half a device pixel stays smooth"
        );
        assert!(moving.for_thickness(7.9));
        assert!(
            !moving.for_thickness(8.0),
            "four device pixels may go aliased"
        );
        assert!(EdgeAntiAlias::for_pass(false, 0.5).for_thickness(1000.0));
        assert_eq!(EdgeAntiAlias::for_pass(true, 0.0), EdgeAntiAlias::ALWAYS);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hysteresis_constant_matches_ts() {
        // Pin the dead-band fraction to the TS value (lod.ts HYSTERESIS = 0.05).
        assert_eq!(HYSTERESIS, 0.05);
    }

    #[test]
    fn seed_flags_have_no_hysteresis() {
        // At-or-above the threshold the ge-flags are ON. Path simplification is OFF
        // at scale 1 (normal/golden zoom: full path).
        let f = lod_flags_for(1.0);
        assert!(f.show_text && f.show_shadows && f.show_labels);
        assert!(!f.simplify_paths, "no path simplification at normal zoom");
        // Far zoom out: every detail flag flips, INCLUDING path simplification.
        let f = lod_flags_for(0.05);
        assert!(!f.show_text && !f.show_shadows && !f.show_labels);
        assert!(f.simplify_paths, "path simplification on at far zoom-out");
    }

    // ── PATH SIMPLIFICATION (8c.3) ───────────────────────────────────────────
    #[test]
    fn path_simplify_threshold_pinned_and_off_at_normal_zoom() {
        // The render-core-internal band constant (no TS twin): pinned here.
        assert_eq!(LOD_PATH_SIMPLIFY, 0.25);
        // 1 device px² = 2.0 doubled-area units.
        assert_eq!(PATH_SIMPLIFY_DEVICE_AREA, 2.0);

        // OFF (normal zoom) → identity threshold 0, no matter the factor.
        let off = LodFlags {
            simplify_paths: false,
            ..LodFlags::default()
        };
        assert_eq!(path_simplify_threshold(off, 1.0), 0.0);
        assert_eq!(path_simplify_threshold(off, 0.1), 0.0);

        // ON → device cut converted to world units by /factor². At factor 0.1 a
        // world triangle must be 100× larger to clear the same device cut.
        let on = LodFlags {
            simplify_paths: true,
            ..LodFlags::default()
        };
        assert_eq!(path_simplify_threshold(on, 1.0), 2.0);
        assert!((path_simplify_threshold(on, 0.1) - 200.0).abs() < 1e-3);
        // A degenerate factor never divides by zero.
        assert_eq!(path_simplify_threshold(on, 0.0), 0.0);
    }

    #[test]
    fn simplify_paths_dead_band() {
        // Inverted-flag shape (ON below the threshold): ON below LOD_PATH_SIMPLIFY,
        // held across the dead-band around it.
        let prev_on = LodFlags {
            simplify_paths: true,
            ..LodFlags::default()
        };
        let upper_edge = LOD_PATH_SIMPLIFY * (1.0 + HYSTERESIS); // 0.2625
                                                                 // Just above the threshold but inside the band → HELD on.
        assert!(next_lod_flags(prev_on, 0.26).simplify_paths);
        // Above the upper edge → finally OFF (full path again).
        assert!(!next_lod_flags(prev_on, upper_edge + 0.001).simplify_paths);

        let prev_off = LodFlags {
            simplify_paths: false,
            ..LodFlags::default()
        };
        let lower_edge = LOD_PATH_SIMPLIFY * (1.0 - HYSTERESIS); // 0.2375
                                                                 // Just below the threshold but inside the band → HELD off.
        assert!(!next_lod_flags(prev_off, 0.24).simplify_paths);
        // Below the lower edge → finally ON (simplify).
        assert!(next_lod_flags(prev_off, lower_edge - 0.001).simplify_paths);
    }

    // ── DEAD-BAND: an ON ge-flag STAYS on until threshold*(1-H) ──────────────
    #[test]
    fn on_ge_flag_holds_until_lower_edge() {
        // show_shadows (LOD_SHADOWS = 0.25). Prev ON.
        let prev = LodFlags {
            show_shadows: true,
            ..LodFlags::default()
        };
        let lower_edge = LOD_SHADOWS * (1.0 - HYSTERESIS); // 0.2375

        // Just BELOW the threshold but ABOVE the lower edge → HELD on.
        let held = next_lod_flags(prev, 0.24);
        assert!(held.show_shadows, "ON flag must hold inside the dead-band");

        // AT the lower edge → still on (>= is inclusive).
        let at_edge = next_lod_flags(prev, lower_edge);
        assert!(at_edge.show_shadows, "ON flag stays on AT the lower edge");

        // Just BELOW the lower edge → finally OFF.
        let dropped = next_lod_flags(prev, lower_edge - 0.001);
        assert!(
            !dropped.show_shadows,
            "ON flag drops only below threshold*(1-H)"
        );
    }

    // ── DEAD-BAND: an OFF ge-flag STAYS off until threshold*(1+H) ────────────
    #[test]
    fn off_ge_flag_holds_until_upper_edge() {
        // show_shadows (LOD_SHADOWS = 0.25). Prev OFF.
        let prev = LodFlags {
            show_shadows: false,
            ..LodFlags::default()
        };
        let upper_edge = LOD_SHADOWS * (1.0 + HYSTERESIS); // 0.2625

        // Just ABOVE the threshold but BELOW the upper edge → HELD off.
        let held = next_lod_flags(prev, 0.26);
        assert!(
            !held.show_shadows,
            "OFF flag must hold inside the dead-band"
        );

        // AT the upper edge → on (>= is inclusive).
        let at_edge = next_lod_flags(prev, upper_edge);
        assert!(at_edge.show_shadows, "OFF flag turns on AT the upper edge");

        // Just below the upper edge → still off.
        let still_off = next_lod_flags(prev, upper_edge - 0.001);
        assert!(
            !still_off.show_shadows,
            "OFF flag rises only above threshold*(1+H)"
        );
    }

    // ── DEAD-BAND on the container-label flag (show_labels, LOD_MIN_LABEL) ───
    #[test]
    fn show_labels_dead_band() {
        let on = LodFlags {
            show_labels: true,
            ..LodFlags::default()
        };
        let lower = LOD_MIN_LABEL * (1.0 - HYSTERESIS); // 0.19
                                                        // Held on inside the band (just below the threshold).
        assert!(next_lod_flags(on, 0.195).show_labels);
        // Drops only below the lower edge.
        assert!(!next_lod_flags(on, lower - 0.001).show_labels);

        let off = LodFlags {
            show_labels: false,
            ..LodFlags::default()
        };
        let upper = LOD_MIN_LABEL * (1.0 + HYSTERESIS); // 0.21
                                                        // Held off inside the band (just above the threshold).
        assert!(!next_lod_flags(off, 0.205).show_labels);
        // Rises only above the upper edge.
        assert!(next_lod_flags(off, upper + 0.001).show_labels);
    }
}
