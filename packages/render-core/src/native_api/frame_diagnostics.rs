//! DEV-only frame-owner snapshots. No polling, strings, heap allocations or
//! changes to frame scheduling. Numeric IDs are versioned in the trace schema.
use super::present_metrics::NativePresentMetrics;
use crate::diagnostics::TextDiagnosticsSnapshot;
use crate::metrics::FrameMetrics;
use crate::trace::NumericSample;

pub const SITE_ID: u16 = 19;
pub const SCOPE_ID: u16 = 20;
const BASE_METRIC_COUNT: usize = 110;
// Wire IDs are stable identities, independent of compact sample positions.
const FIRST_FUNCTION_METRIC_ID: u64 = 115;
// Published ID 179 remains dropped_scopes; new function metrics append after it.
const DROPPED_SCOPES_INDEX: usize = BASE_METRIC_COUNT + 16 * 4;
fn function_offset(index: usize) -> usize {
    BASE_METRIC_COUNT + index * 4 + usize::from(index >= 16)
}
/// The function metrics' wire ids: `FIRST_FUNCTION_METRIC_ID` up to this one
/// (including the published `dropped_scopes` id 179 inside it). A function added
/// later takes the next ids, so no other metric may sit right after the block.
const LAST_FUNCTION_METRIC_ID: u64 =
    FIRST_FUNCTION_METRIC_ID + (crate::diagnostics::functions::COUNT * 4) as u64;
/// A block reserved for program metrics, far past the function block so that
/// block can keep growing: ids from `FIRST_FUNCTION_METRIC_ID` up to this one
/// belong to functions.
const FIRST_PROGRAM_METRIC_ID: u64 = 1001;
const _: () = assert!(LAST_FUNCTION_METRIC_ID < FIRST_PROGRAM_METRIC_ID);
pub const METRIC_COUNT: usize = BASE_METRIC_COUNT + crate::diagnostics::functions::COUNT * 4 + 1;

pub fn frame_diagnostic_samples(
    metrics: &FrameMetrics,
    text: &TextDiagnosticsSnapshot,
    present: &NativePresentMetrics,
    duration_us: u32,
) -> [NumericSample; METRIC_COUNT] {
    let base = [
        sample(1, metrics.frame_type as u64),    // frame_type (count)
        sample(2, metrics.tiles_painted as u64), // tiles_painted (count)
        sample(3, metrics.tiles_pending_remaining as u64), // tiles_pending_remaining (count)
        sample(4, metrics.cache_hits as u64),    // cache_hits (count)
        sample(5, metrics.cache_misses as u64),  // cache_misses (count)
        sample(6, metrics.tiles_rerastered as u64), // tiles_rerastered (count)
        sample(7, metrics.evictions as u64),     // evictions (count)
        sample(8, metrics.save_layers as u64),   // save_layers (count)
        sample(9, metrics.effect_rebakes as u64), // effect_rebakes (count)
        sample(10, metrics.instance_rebakes as u64), // instance_rebakes (count)
        sample(11, metrics.paint_walk_nodes as u64), // paint_walk_nodes (count)
        sample(12, metrics.reindex_active as u64), // reindex_active (count)
        sample(13, metrics.image_decodes as u64), // image_decodes (count)
        sample(14, metrics.image_uploads as u64), // image_uploads (count)
        sample(15, metrics.blank_visible_tiles as u64), // blank_visible_tiles (count)
        sample(16, metrics.blit_stretch_milli as u64), // blit_stretch_milli (milli)
        sample(17, metrics.tiles_blitted as u64), // tiles_blitted (count)
        sample(18, metrics.stale_tiles_blitted as u64), // stale_tiles_blitted (count)
        sample(19, metrics.ghosts_pruned as u64), // ghosts_pruned (count)
        sample(20, metrics.bake_scale_milli as u64), // bake_scale_milli (milli)
        sample(21, metrics.live_scale_milli as u64), // live_scale_milli (milli)
        sample(22, metrics.stale_content_tiles as u64), // stale_content_tiles (count)
        sample(23, metrics.visible_cached_tiles as u64), // visible_cached_tiles (count)
        sample(24, metrics.phantom_pixels as u64), // phantom_pixels (count)
        sample(25, metrics.phantom_checked as u64), // phantom_checked (count)
        sample(26, metrics.phantom_us as u64),   // phantom_us (us)
        sample(27, metrics.delta_apply_us as u64), // delta_apply_us (us)
        sample(28, metrics.reindex_us as u64),   // reindex_us (us)
        sample(29, metrics.decode_us as u64),    // decode_us (us)
        sample(30, metrics.instance_snapshot_us as u64), // instance_snapshot_us (us)
        sample(31, metrics.text_layout_us as u64), // text_layout_us (us)
        sample(32, metrics.override_text_us as u64), // override_text_us (us)
        sample(33, metrics.tile_paint_us as u64), // tile_paint_us (us)
        sample(34, metrics.blit_visible_us as u64), // blit_visible_us (us)
        sample(35, metrics.blit_chrome_us as u64), // blit_chrome_us (us)
        sample(36, metrics.flush_submit_us as u64), // flush_submit_us (us)
        sample(37, metrics.asset_upgrade_us as u64), // asset_upgrade_us (us)
        sample(38, metrics.housekeeping_us as u64), // housekeeping_us (us)
        sample(39, metrics.eviction_us as u64),  // eviction_us (us)
        sample(40, metrics.staleness_us as u64), // staleness_us (us)
        sample(41, metrics.total_frame_us as u64), // total_frame_us (us)
        sample(42, metrics.unattributed_frame_us as u64), // unattributed_frame_us (us)
        sample(43, metrics.text_nodes_scanned as u64), // text_nodes_scanned (count)
        sample(44, metrics.text_nodes_laid_out as u64), // text_nodes_laid_out (count)
        sample(45, metrics.retained_tiles as u64), // retained_tiles (count)
        sample(46, metrics.paint.rect as u64),   // paint.rect (count)
        sample(47, metrics.paint.frame as u64),  // paint.frame (count)
        sample(48, metrics.paint.ellipse as u64), // paint.ellipse (count)
        sample(49, metrics.paint.line as u64),   // paint.line (count)
        sample(50, metrics.paint.arrow as u64),  // paint.arrow (count)
        sample(51, metrics.paint.path as u64),   // paint.path (count)
        sample(52, metrics.paint.slice as u64),  // paint.slice (count)
        sample(53, metrics.paint.section as u64), // paint.section (count)
        sample(54, metrics.paint.image as u64),  // paint.image (count)
        sample(55, metrics.paint.instance as u64), // paint.instance (count)
        sample(56, metrics.paint.text as u64),   // paint.text (count)
        sample(57, metrics.paint.group as u64),  // paint.group (count)
        sample(58, metrics.paint.solid_fills as u64), // paint.solid_fills (count)
        sample(59, metrics.paint.gradient_fills as u64), // paint.gradient_fills (count)
        sample(60, metrics.paint.strokes as u64), // paint.strokes (count)
        sample(61, metrics.paint.glyph_runs as u64), // paint.glyph_runs (count)
        sample(62, metrics.paint.image_draws as u64), // paint.image_draws (count)
        sample(63, metrics.paint.clips as u64),  // paint.clips (count)
        sample(64, metrics.paint.drop_shadows as u64), // paint.drop_shadows (count)
        sample(65, metrics.paint.inner_shadows as u64), // paint.inner_shadows (count)
        sample(66, metrics.paint.blur_layers as u64), // paint.blur_layers (count)
        sample(67, text.base.source_nodes_visited), // text.base.source_nodes_visited (count)
        sample(68, text.base.instances_visited), // text.base.instances_visited (count)
        sample(71, text.base.candidates),        // text.base.candidates (count)
        sample(72, text.base.cache_checked),     // text.base.cache_checked (count)
        sample(73, text.base.cache_hits),        // text.base.cache_hits (count)
        sample(74, text.base.cache_miss_absent), // text.base.cache_miss_absent (count)
        sample(75, text.base.cache_miss_version), // text.base.cache_miss_version (count)
        sample(76, text.base.cache_miss_box),    // text.base.cache_miss_box (count)
        sample(77, text.base.layouts),           // text.base.layouts (count)
        sample(78, text.base.deferred),          // text.base.deferred (count)
        sample(79, text.base.cache_removed),     // text.base.cache_removed (count)
        sample(80, text.base.reindexed),         // text.base.reindexed (count)
        sample(81, text.base.invalidated_owners), // text.base.invalidated_owners (count)
        sample(82, micros(text.base.traversal_ms)), // text.base.traversal_us (us)
        sample(83, micros(text.base.prepare_ms)), // text.base.prepare_us (us)
        sample(84, micros(text.base.retain_ms)), // text.base.retain_us (us)
        sample(85, micros(text.base.layout_ms)), // text.base.layout_us (us)
        sample(86, micros(text.base.reindex_ms)), // text.base.reindex_us (us)
        sample(97, text.overrides.layouts),      // text.overrides.layouts (count)
        sample(105, micros(text.overrides.layout_ms)), // text.overrides.layout_us (us)
        sample(107, present.present_to_present_us as u64), // native.present_to_present_us (us)
        sample(108, present.between_frames_us as u64), // native.between_frames_us (us)
        sample(109, present.next_drawable_us as u64), // native.next_drawable_us (us)
        sample(110, present.render_us as u64),   // native.render_us (us)
        sample(111, present.present_us as u64),  // native.present_us (us)
        sample(112, present.presented_frames as u64), // native.presented_frames (count)
        sample(113, present.missed_drawables as u64), // native.missed_drawables (count)
        sample(114, duration_us as u64),         // native.cycle_us (us)
        sample(FIRST_PROGRAM_METRIC_ID, metrics.program_live_visible as u64), // program_live_visible (count)
        sample(FIRST_PROGRAM_METRIC_ID + 1, metrics.program_compiles as u64), // program_compiles (count)
        sample(
            FIRST_PROGRAM_METRIC_ID + 2,
            metrics.program_effect_bakes as u64,
        ), // program_effect_bakes (count)
        sample(
            FIRST_PROGRAM_METRIC_ID + 3,
            metrics.program_effect_density_reductions as u64,
        ), // program_effect_density_reductions (count)
        sample(
            FIRST_PROGRAM_METRIC_ID + 4,
            metrics.program_pointer_live_visible as u64,
        ), // program_pointer_live_visible (count)
        sample(1101, text.longest_tile_flush.start_mach_ticks),
        sample(1102, text.longest_tile_flush.elapsed_mach_ticks),
        sample(1103, text.longest_tile_flush.thread_cpu_us.unwrap_or(0)),
        sample(1104, text.longest_tile_flush.thread_cpu_us.is_some() as u64),
        sample(1105, text.longest_tile_flush.batch_ordinal as u64),
        sample(1106, text.longest_tile_flush.tiles as u64),
        sample(1107, text.longest_tile_flush.continuation as u64),
        sample(1111, text.compose_submit.start_mach_ticks),
        sample(1112, text.compose_submit.elapsed_mach_ticks),
        sample(1113, text.compose_submit.thread_cpu_us.unwrap_or(0)),
        sample(1114, text.compose_submit.thread_cpu_us.is_some() as u64),
    ];
    let mut out = [sample(0, 0); METRIC_COUNT];
    out[..BASE_METRIC_COUNT].copy_from_slice(&base);
    for (index, measured) in text.functions.functions.iter().enumerate() {
        let offset = function_offset(index);
        for (field, value) in [
            measured.calls,
            measured.inclusive_ns / 1000,
            measured.self_ns / 1000,
            measured.max_ns / 1000,
        ]
        .into_iter()
        .enumerate()
        {
            let id =
                FIRST_FUNCTION_METRIC_ID + (index * 4 + usize::from(index >= 16) + field) as u64;
            out[offset + field] = sample(id, value);
        }
    }
    out[DROPPED_SCOPES_INDEX] = sample(179, text.functions.dropped_scopes);
    out
}

fn sample(id: u64, value: u64) -> NumericSample {
    NumericSample {
        subject_id: id,
        score: value.min(9_007_199_254_740_991) as i64,
    }
}
fn micros(ms: f64) -> u64 {
    (ms.max(0.0) * 1_000.0) as u64
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retired_measurements_are_absent_without_renumbering_live_metrics() {
        let samples = frame_diagnostic_samples(
            &FrameMetrics::default(),
            &TextDiagnosticsSnapshot::default(),
            &NativePresentMetrics::default(),
            42,
        );
        let retired = [
            69, 70, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 98, 99, 100, 101, 102, 103, 104, 106,
        ];
        assert!(samples
            .iter()
            .all(|sample| !retired.contains(&sample.subject_id)));
        assert_eq!(
            samples.iter().find(|sample| sample.subject_id == 114),
            Some(&sample(114, 42))
        );
        for id in [68, 71, 86, 97, 105, 107, 115, 178, 179, 180, 243] {
            assert!(samples.iter().any(|sample| sample.subject_id == id));
        }
    }

    #[test]
    fn base_and_function_metric_ids_are_disjoint() {
        let samples = frame_diagnostic_samples(
            &FrameMetrics::default(),
            &TextDiagnosticsSnapshot::default(),
            &NativePresentMetrics::default(),
            0,
        );
        let ids: std::collections::HashSet<u64> =
            samples.iter().map(|sample| sample.subject_id).collect();
        assert_eq!(ids.len(), samples.len(), "every metric id is unique");
        // The function block owns every id up to the program block, so it can
        // grow without renumbering anything.
        let functions = FIRST_FUNCTION_METRIC_ID..FIRST_PROGRAM_METRIC_ID;
        for sample in &samples[..BASE_METRIC_COUNT] {
            assert!(
                !functions.contains(&sample.subject_id),
                "base metric id {} sits in the function block",
                sample.subject_id
            );
        }
        for sample in &samples[BASE_METRIC_COUNT..] {
            assert!(functions.contains(&sample.subject_id));
        }
    }

    #[test]
    fn numeric_catalog_matches_schema_and_preserves_explicit_zeros() {
        let schema: serde_json::Value =
            serde_json::from_str(include_str!("../../schema/profiler-trace-v2.json")).unwrap();
        let catalog = schema["diagnosticMetrics"]["rust.render.diagnostics"]
            .as_array()
            .unwrap();
        let samples = frame_diagnostic_samples(
            &FrameMetrics::default(),
            &TextDiagnosticsSnapshot::default(),
            &NativePresentMetrics::default(),
            0,
        );
        assert_eq!(catalog.len(), samples.len());
        for (entry, value) in catalog.iter().zip(samples) {
            assert_eq!(entry["id"].as_u64(), Some(value.subject_id));
            assert_eq!(value.score, 0);
        }
        for (index, name) in crate::diagnostics::functions::NAMES.iter().enumerate() {
            for (field, suffix) in ["calls", "inclusive_us", "self_us", "max_us"]
                .iter()
                .enumerate()
            {
                assert_eq!(
                    catalog[function_offset(index) + field]["name"],
                    format!("function.{name}.{suffix}")
                );
            }
        }
    }
    #[test]
    fn duration_units_and_large_counters_are_lossless_until_json_safe_limit() {
        let mut text = TextDiagnosticsSnapshot::default();
        text.overrides.layout_ms = 1.125;
        text.overrides.layouts = u64::MAX;
        text.compose_submit = crate::diagnostics::native_interval::NativeInterval {
            start_mach_ticks: 4_510_021_342,
            elapsed_mach_ticks: 3_442_200,
            thread_cpu_us: Some(0),
        };
        text.functions.functions[crate::diagnostics::functions::Function::GridQuery as usize] =
            crate::diagnostics::functions::Measurement {
                calls: 7,
                inclusive_ns: 3_250_000,
                self_ns: 1_125_000,
                max_ns: 2_000_000,
            };
        text.functions.dropped_scopes = 17;
        text.functions.functions[crate::diagnostics::functions::Function::TileEviction as usize] =
            crate::diagnostics::functions::Measurement {
                calls: 3,
                inclusive_ns: 8000,
                self_ns: 5000,
                max_ns: 4000,
            };
        let values = frame_diagnostic_samples(
            &FrameMetrics::default(),
            &text,
            &NativePresentMetrics::default(),
            42000,
        );
        assert_eq!(values[DROPPED_SCOPES_INDEX], sample(179, 17));
        let schema: serde_json::Value =
            serde_json::from_str(include_str!("../../schema/profiler-trace-v2.json")).unwrap();
        let catalog = schema["diagnosticMetrics"]["rust.render.diagnostics"]
            .as_array()
            .unwrap();
        for (name, expected) in [
            ("text.overrides.layout_us", 1125),
            ("text.overrides.layouts", 9_007_199_254_740_991),
            ("native.cycle_us", 42000),
            ("function.dropped_scopes", 17),
            ("compose_submit.start_mach_ticks", 4_510_021_342),
            ("compose_submit.elapsed_mach_ticks", 3_442_200),
            ("compose_submit.thread_cpu_us", 0),
            ("compose_submit.thread_cpu_observed", 1),
            ("function.tile_eviction.calls", 3),
            ("function.tile_eviction.inclusive_us", 8),
            ("function.tile_eviction.self_us", 5),
            ("function.tile_eviction.max_us", 4),
            ("function.grid_query.calls", 7),
            ("function.grid_query.inclusive_us", 3250),
            ("function.grid_query.self_us", 1125),
            ("function.grid_query.max_us", 2000),
        ] {
            let index = catalog
                .iter()
                .position(|entry| entry["name"] == name)
                .unwrap();
            assert_eq!(values[index].score, expected);
        }
    }
}
