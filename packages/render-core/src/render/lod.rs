//! LEVEL-OF-DETAIL (LOD) flags with hysteresis — the Rust port of the live
//! PixiJS policy in `packages/renderer/src/core/lod.ts`.
//!
//! As the user zooms out, expensive per-node work (shadows, gradient/pattern
//! fills, text glyph layout, container labels) provides ever-diminishing visual
//! value. This module turns a continuous viewport `scale` into a small set of
//! boolean flags consumed by the paint walk (`paint_tile`) + the chrome pass
//! (`paint_chrome`'s container labels).
//!
//! Two design goals (identical to `lod.ts`):
//!   1. Far-zoom-out savings WITHOUT changing normal-zoom appearance — every
//!      threshold sits well below 0.5× so a user working at 0.5–2× sees the same
//!      pixels they always did.
//!   2. No flag thrashing at a threshold — a flag is held across a small
//!      hysteresis dead-band around its boundary, so panning/jittering exactly
//!      at a threshold keeps the prior state instead of flipping every frame.
//!
//! PARITY: the thresholds, the hysteresis fraction, and the `>=` / `<` direction
//! of each flag MUST match `lod.ts` so render-core and the live PixiJS renderer
//! agree on what is shown at every zoom (it matters at the flip). The thresholds
//! are the GENERATED constants (drift-guarded against the TS `config.ts` by
//! `deltaLayoutV2.test.ts`), so they can't drift; `HYSTERESIS` is mirrored here
//! by value (the dead-band test below pins it).

use crate::delta::generated_layout_v2::{
    LOD_HIDE_TEXT, LOD_MIN_LABEL, LOD_SHADOWS, LOD_SOLID_FILLS,
};

/// Fraction a scale must travel PAST a boundary before a flag is allowed to
/// flip. A small band (5%) is enough to stop per-frame oscillation when the user
/// hovers a threshold while panning/zooming, without making a deliberate zoom
/// feel sticky. Mirrors `HYSTERESIS` in `lod.ts`.
pub const HYSTERESIS: f32 = 0.05;

/// PATH GEOMETRY LOD (8c.3). The scale AT-OR-BELOW which Visvalingam-Whyatt path
/// simplification engages. ONLY a render-core-internal LOD knob (no TS twin — the
/// live PixiJS path renderer is untouched in phase 8), so it is NOT a generated
/// constant; it is pinned by the test below. Chosen well under 0.5× so normal
/// working zoom (and every golden, rendered at scale 1) drops ZERO vertices: at
/// `scale >= LOD_PATH_SIMPLIFY` the threshold is exactly 0 (identity filter).
/// 0.25× = the same band the shadows LOD uses — by the time the user is at
/// quarter zoom, a single path vertex's contribution is comfortably sub-pixel.
pub const LOD_PATH_SIMPLIFY: f32 = 0.25;

/// Target device-space area (in device px², doubled-area units to match the
/// stored VW weights, which are doubled triangle areas) below which a path
/// vertex's contribution is considered sub-pixel and dropped. 2.0 doubled = 1.0
/// real device px² — the standard "smaller than a pixel" cut, the same 1-px
/// reasoning as the 8c.2 sub-pixel leaf skip. The WORLD-space threshold handed to
/// the filter is this divided by `factor²` (`factor = scale·dpr`), because a
/// world triangle of doubled-area `A` projects to `A·factor²` device doubled-area
/// — so `world_threshold = DEVICE / factor²` keeps the cut at a fixed device-pixel
/// size across zoom.
pub const PATH_SIMPLIFY_DEVICE_AREA: f32 = 2.0;

/// The held LOD flags. Updated once per frame from the viewport scale (with
/// hysteresis) and read by the paint walk + chrome pass — the raw per-tile
/// threshold checks are replaced by these HELD flags so a flip is stable across
/// the dead-band (no glyphs↔bar / shadow on↔off / label show↔hide thrash).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LodFlags {
    /// Render text glyphs. The renderer no longer greeks or LOD-culls text — it
    /// always paints real glyphs at every zoom — so this flag is not read by the
    /// paint walk; it is kept only as a parity mirror of `lod.ts`'s `showText`.
    pub show_text: bool,
    /// Build shadow effect structures (drop / inner shadows). Blur is NOT gated.
    pub show_shadows: bool,
    /// Flatten gradient/pattern fills to a representative solid color.
    pub solid_fills: bool,
    /// Draw screen-space container labels above frames/sections/component-sets.
    pub show_labels: bool,
    /// PATH GEOMETRY LOD (8c.3): simplify high-vertex bezier paths' FILL geometry
    /// (Visvalingam-Whyatt vertex drop). ON below `LOD_PATH_SIMPLIFY` (`scale <`,
    /// hysteresis-held like the others). When ON, the paint walk derives the
    /// world-space area threshold from the live `factor` (`PATH_SIMPLIFY_DEVICE_
    /// AREA / factor²`) and drops sub-threshold path vertices; when OFF the
    /// threshold is 0 (identity — full path). The boolean (not the float) is what
    /// holds with hysteresis, so a scale at a band edge doesn't flicker the
    /// simplification on/off; the float varies continuously within the active
    /// band, which is fine (vertices fade as you keep zooming out, no thrash at a
    /// discrete boundary).
    pub simplify_paths: bool,
}

impl Default for LodFlags {
    /// The all-on flags (normal zoom). Used as the engine's initial value.
    fn default() -> Self {
        LodFlags {
            show_text: true,
            show_shadows: true,
            solid_fills: false,
            show_labels: true,
            simplify_paths: false,
        }
    }
}

/// One threshold flag with hysteresis (`nextGeFlag` in `lod.ts`). A flag that is
/// ON (scale was at-or-above the threshold) only turns OFF once the scale drops
/// below `threshold * (1 - H)`; an OFF flag only turns ON once the scale rises
/// above `threshold * (1 + H)`. In the dead-band `[T*(1-H), T*(1+H)]` the
/// previous state is held — so jittering exactly at the threshold never flips.
///
/// `ge` semantics: the flag means "scale >= threshold". For "scale < threshold"
/// semantics (`solid_fills`) the caller inverts (see `next_lod_flags`).
fn next_ge_flag(prev: bool, scale: f32, threshold: f32) -> bool {
    if prev {
        scale >= threshold * (1.0 - HYSTERESIS)
    } else {
        scale >= threshold * (1.0 + HYSTERESIS)
    }
}

/// Derive LOD flags from a viewport scale with NO hysteresis (the first read /
/// seed). Pure — the same scale always yields the same flags. Same thresholds +
/// directions as `lodFlagsFor` in `lod.ts`.
pub fn lod_flags_for(scale: f32) -> LodFlags {
    LodFlags {
        show_shadows: scale >= LOD_SHADOWS,
        show_text: scale >= LOD_HIDE_TEXT,
        solid_fills: scale < LOD_SOLID_FILLS,
        show_labels: scale >= LOD_MIN_LABEL,
        // Path simplification is ON BELOW the threshold (like `solid_fills`).
        simplify_paths: scale < LOD_PATH_SIMPLIFY,
    }
}

/// Compute the next LOD flags from a scale WITH per-threshold hysteresis
/// (`nextLodFlags` in `lod.ts`). Each flag is held across a small dead-band
/// around its threshold so a scale oscillating at a boundary keeps the prior
/// flag instead of flipping every frame. Flags are derived from the RAW scale
/// (not the coarse zoom ladder) so each threshold gets its own boundary — the
/// ladder is for effect-cache / re-tile resolution stepping, not flag thresholds.
pub fn next_lod_flags(prev: LodFlags, scale: f32) -> LodFlags {
    LodFlags {
        show_shadows: next_ge_flag(prev.show_shadows, scale, LOD_SHADOWS),
        show_text: next_ge_flag(prev.show_text, scale, LOD_HIDE_TEXT),
        show_labels: next_ge_flag(prev.show_labels, scale, LOD_MIN_LABEL),
        // `solid_fills` means "scale < LOD_SOLID_FILLS" → it is ON BELOW the
        // threshold. Express via the ge-flag of the inverse condition:
        // solid_fills = !(scale >= T). Mirrors lod.ts exactly.
        solid_fills: !next_ge_flag(!prev.solid_fills, scale, LOD_SOLID_FILLS),
        // `simplify_paths` is the SAME inverted-flag shape as `solid_fills`: ON
        // below `LOD_PATH_SIMPLIFY`, held across the dead-band so a scale at the
        // band edge doesn't flip path simplification on/off every frame (8c.3).
        simplify_paths: !next_ge_flag(!prev.simplify_paths, scale, LOD_PATH_SIMPLIFY),
    }
}

/// The WORLD-space doubled-area threshold the path-simplification filter uses
/// this frame (8c.3). When the held `simplify_paths` flag is OFF the threshold is
/// `0.0` — the IDENTITY filter (no vertex dropped), so normal/golden zoom paints
/// the full path. When ON, the device-pixel cut `PATH_SIMPLIFY_DEVICE_AREA` is
/// converted to world units by dividing by `factor²` (`factor = scale·dpr`): a
/// world triangle of doubled-area `A` projects to `A·factor²` device doubled-area,
/// so this keeps the drop cut at a FIXED device-pixel size at every zoom. A
/// non-positive factor (shouldn't occur with a real viewport) yields 0 (no-op).
pub fn path_simplify_threshold(flags: LodFlags, factor: f32) -> f32 {
    if !flags.simplify_paths || factor <= 0.0 {
        return 0.0;
    }
    PATH_SIMPLIFY_DEVICE_AREA / (factor * factor)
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
        // At-or-above the threshold the ge-flags are ON; the solid-fills flag is
        // strictly-below so it is OFF at-or-above the threshold. Path
        // simplification is OFF at scale 1 (normal/golden zoom — full path).
        let f = lod_flags_for(1.0);
        assert!(f.show_text && f.show_shadows && f.show_labels && !f.solid_fills);
        assert!(!f.simplify_paths, "no path simplification at normal zoom");
        // Far zoom out: every detail flag flips, INCLUDING path simplification.
        let f = lod_flags_for(0.05);
        assert!(!f.show_text && !f.show_shadows && !f.show_labels && f.solid_fills);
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
        // Same inverted-flag shape as `solid_fills`: ON below LOD_PATH_SIMPLIFY,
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
        assert!(!held.show_shadows, "OFF flag must hold inside the dead-band");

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

    // ── DEAD-BAND on the inverted flag (solid_fills, "scale < T") ────────────
    #[test]
    fn solid_fills_inverted_dead_band() {
        // solid_fills is ON below LOD_SOLID_FILLS (0.35). The dead-band is around
        // the same threshold; because it's the inverse ge-flag, an ON solid_fills
        // (scale was below) holds ON until scale rises above threshold*(1+H), and
        // an OFF solid_fills (scale was above) holds OFF until scale drops below
        // threshold*(1-H).
        let prev_on = LodFlags {
            solid_fills: true,
            ..LodFlags::default()
        };
        let upper_edge = LOD_SOLID_FILLS * (1.0 + HYSTERESIS); // 0.3675
        // Just above the threshold but inside the dead-band → HELD on.
        assert!(
            next_lod_flags(prev_on, 0.36).solid_fills,
            "ON solid_fills holds inside the dead-band"
        );
        // Above the upper edge → finally OFF (gradients paint live again).
        assert!(
            !next_lod_flags(prev_on, upper_edge + 0.001).solid_fills,
            "ON solid_fills clears only above threshold*(1+H)"
        );

        let prev_off = LodFlags {
            solid_fills: false,
            ..LodFlags::default()
        };
        let lower_edge = LOD_SOLID_FILLS * (1.0 - HYSTERESIS); // 0.3325
        // Just below the threshold but inside the dead-band → HELD off.
        assert!(
            !next_lod_flags(prev_off, 0.34).solid_fills,
            "OFF solid_fills holds inside the dead-band"
        );
        // Below the lower edge → finally ON (flatten gradients).
        assert!(
            next_lod_flags(prev_off, lower_edge - 0.001).solid_fills,
            "OFF solid_fills sets only below threshold*(1-H)"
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
