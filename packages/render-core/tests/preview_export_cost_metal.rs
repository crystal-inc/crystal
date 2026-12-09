//! Release-only measurement harness for the detached workspace-preview host.
//!
//! Production creates a dedicated renderer after the preview-host lease has
//! gone idle, registers document resources, applies one complete page snapshot,
//! and starts a region export without first painting an editor frame. Every
//! measured sample below follows that COLD lifecycle with a fresh `RenderState`.
//! This deliberately does not claim to model a warm editor or a second preview
//! that happens to reuse an unexpired host lease.
//!
//! Two equivalent labels are interleaved in alternating order. Their spread is
//! the A/A noise floor for this machine and run. Timings are observations, never
//! correctness thresholds or production constants.
//!
//! Run (release is mandatory):
//! `cargo test --release --features metal --test preview_export_cost_metal -- --ignored --nocapture`
//!
//! Optional controls:
//! - `PREVIEW_EXPORT_BENCH_LABEL` identifies the binary/candidate in output;
//! - `PREVIEW_EXPORT_BENCH_SAMPLES` sets measured samples per A/A label;
//! - `PREVIEW_EXPORT_BENCH_WARMUPS` sets discarded cold-host warmups per scene;
//! - `PREVIEW_EXPORT_BENCH_SCENE` restricts the run to one scene name.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::{Duration, Instant};

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    IMAGE_FIT_FILL, KIND_IMAGE, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
    OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT,
    SECTION_BIT_IMAGE, UPSERT_CORE_SIZE,
};
use render_core::render::engine::{ExportOutcome, RegionExportRequest, RenderState};
use render_core::render::{FrameType, InstantClock, Viewport};
use skia_safe::{image::CachingHint, AlphaType, ColorType, Data, Image, ImageInfo};

const CARD_W: f32 = 960.0;
const CARD_H: f32 = 600.0;
const SURFACE_W: i32 = 960;
const SURFACE_H: i32 = 600;
const BUDGET_MS: f64 = 8.0;
const DEFAULT_SAMPLES: usize = 7;
const DEFAULT_WARMUPS: usize = 2;
const IMAGE_ASSET_ID: u32 = 73;
const EXPORT_TARGET_BYTES: usize = SURFACE_W as usize * SURFACE_H as usize * 4;
const REAL_IMAGE_BYTES: &[u8] = include_bytes!("../golden/image_fit.png");

#[derive(Clone, Copy)]
struct SceneFixture {
    name: &'static str,
    category: &'static str,
    source: SceneSource,
}

#[derive(Clone, Copy)]
enum SceneSource {
    Committed(&'static str),
    RealImage,
}

const SCENES: &[SceneFixture] = &[
    SceneFixture {
        name: "light",
        category: "light",
        source: SceneSource::Committed("mixed-1k"),
    },
    SceneFixture {
        name: "text-heavy",
        category: "text",
        source: SceneSource::Committed("text-5k"),
    },
    SceneFixture {
        name: "nested",
        category: "deep/nested",
        source: SceneSource::Committed("real-file"),
    },
    SceneFixture {
        name: "wide-flat",
        category: "wide/flat",
        source: SceneSource::Committed("flat-100k"),
    },
    SceneFixture {
        name: "effects-heavy",
        category: "effects",
        source: SceneSource::Committed("heavy-mixed"),
    },
    SceneFixture {
        name: "real-image",
        category: "encoded-image",
        source: SceneSource::RealImage,
    },
];

#[derive(Default)]
struct Sample {
    host_ms: f64,
    load_ms: f64,
    accept_ms: f64,
    export_busy_ms: f64,
    wall_ms: f64,
    worst_step_ms: f64,
    worst_yield_ms: Option<f64>,
    steps: usize,
    resource_before: usize,
    resource_active: usize,
    resource_after: usize,
    encoded_bytes: usize,
}

fn load_committed_scene(name: &str) -> Option<Vec<u8>> {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/scenes")
        .join(format!("{name}.delta.bin"));
    std::fs::read(path).ok()
}

fn image_scene() -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&1u32.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&0u32.to_le_bytes());
    core[OFFSET_KIND] = KIND_IMAGE;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    for (offset, value) in [
        (OFFSET_X, -1920.0f32),
        (OFFSET_Y, -1200.0f32),
        (OFFSET_W, 3840.0f32),
        (OFFSET_H, 2400.0f32),
        (OFFSET_OPACITY, 1.0f32),
    ] {
        core[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
    }
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
        .copy_from_slice(&SECTION_BIT_IMAGE.to_le_bytes());

    let mut image = Vec::with_capacity(8);
    image.extend_from_slice(&IMAGE_ASSET_ID.to_le_bytes());
    image.push(IMAGE_FIT_FILL);
    image.extend_from_slice(&[0; 3]);

    let mut delta = Vec::new();
    delta.extend_from_slice(&DELTA_MAGIC_BYTES);
    delta.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    delta.extend_from_slice(&1u32.to_le_bytes());
    delta.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    delta.push(OP_UPSERT);
    delta.extend_from_slice(&[0; 3]);
    delta.extend_from_slice(&((core.len() + image.len()) as u32).to_le_bytes());
    delta.extend_from_slice(&core);
    delta.extend_from_slice(&image);
    delta
}

fn scene_bytes(scene: SceneFixture) -> Option<Vec<u8>> {
    match scene.source {
        SceneSource::Committed(name) => load_committed_scene(name),
        SceneSource::RealImage => Some(image_scene()),
    }
}

fn env_count(name: &str, default: usize) -> usize {
    std::env::var(name)
        .ok()
        .and_then(|value| value.parse().ok())
        .filter(|value| *value > 0)
        .unwrap_or(default)
}

fn measure(scene: SceneFixture, bytes: &[u8], validate_image: bool) -> Option<Sample> {
    let wall_started = Instant::now();
    let mut probe_time = Duration::ZERO;
    let host_started = Instant::now();
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)?;
    let viewport = Viewport {
        surface_w: SURFACE_W as f32,
        surface_h: SURFACE_H as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    state.set_background(0x00fa_fafa, 0x00e0_e0e0, 0);
    let host_ms = elapsed_ms(host_started.elapsed());
    let probe_started = Instant::now();
    let resource_before = state.vram_report().resource_bytes;
    probe_time += probe_started.elapsed();

    let load_started = Instant::now();
    if matches!(scene.source, SceneSource::RealImage) {
        state.register_asset(IMAGE_ASSET_ID, REAL_IMAGE_BYTES.to_vec());
    }
    let code = state.apply_deltas(bytes);
    assert_eq!(code, 0, "{}: bulk delta rejected ({code})", scene.name);
    let load_ms = elapsed_ms(load_started.elapsed());

    let request = RegionExportRequest {
        viewport_x: CARD_W / 2.0,
        viewport_y: CARD_H / 2.0,
        scale: 0.25,
        width: CARD_W,
        height: CARD_H,
        dpr: 1.0,
        background_rgb: 0x00fa_fafa,
    };
    let clock = InstantClock::default();
    let accept_started = Instant::now();
    let request_id = state.begin_region_export(request);
    let accept_ms = elapsed_ms(accept_started.elapsed());
    let probe_started = Instant::now();
    let resource_active = state.vram_report().resource_bytes;
    probe_time += probe_started.elapsed();
    let mut sample = Sample {
        host_ms,
        load_ms,
        accept_ms,
        resource_before,
        resource_active,
        ..Sample::default()
    };
    loop {
        let step_started = Instant::now();
        let frame_type = state.export_step(BUDGET_MS, &clock);
        let step_ms = elapsed_ms(step_started.elapsed());
        sample.steps += 1;
        sample.export_busy_ms += step_ms;
        sample.worst_step_ms = sample.worst_step_ms.max(step_ms);
        if frame_type == FrameType::Full {
            break;
        }
        sample.worst_yield_ms = Some(sample.worst_yield_ms.unwrap_or(0.0).max(step_ms));
    }
    let encoded = match state.take_export_outcome(request_id) {
        Some(ExportOutcome::Completed(artifact)) => artifact.bytes,
        other => panic!("{}: unexpected export outcome {other:?}", scene.name),
    };
    let probe_started = Instant::now();
    sample.resource_after = state.vram_report().resource_bytes;
    probe_time += probe_started.elapsed();
    sample.encoded_bytes = encoded.len();
    sample.wall_ms = elapsed_ms(wall_started.elapsed().saturating_sub(probe_time));
    assert!(sample.encoded_bytes > 0, "{}: empty export", scene.name);
    if validate_image {
        assert_visible_image(&encoded);
    }
    Some(sample)
}

fn assert_visible_image(encoded: &[u8]) {
    let image = Image::from_encoded(Data::new_copy(encoded)).expect("decode real-image preview");
    assert_eq!((image.width(), image.height()), (SURFACE_W, SURFACE_H));
    let info = ImageInfo::new(
        (SURFACE_W, SURFACE_H),
        ColorType::RGBA8888,
        AlphaType::Unpremul,
        None,
    );
    let mut pixels = vec![0u8; EXPORT_TARGET_BYTES];
    assert!(image.read_pixels(
        &info,
        &mut pixels,
        SURFACE_W as usize * 4,
        (0, 0),
        CachingHint::Disallow,
    ));
    let background = [0xfau8, 0xfa, 0xfa];
    let visibly_different = pixels
        .chunks_exact(4)
        .step_by(97)
        .filter(|pixel| {
            pixel[..3]
                .iter()
                .zip(background)
                .any(|(actual, expected)| actual.abs_diff(expected) > 12)
        })
        .count();
    assert!(
        visibly_different > 100,
        "registered encoded image was not visibly painted"
    );
}

fn elapsed_ms(duration: Duration) -> f64 {
    duration.as_secs_f64() * 1000.0
}

fn percentile(values: &[f64], percentile: f64) -> f64 {
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let index = ((sorted.len() as f64 * percentile).ceil() as usize).saturating_sub(1);
    sorted[index.min(sorted.len() - 1)]
}

fn field(samples: &[Sample], get: impl Fn(&Sample) -> f64) -> Vec<f64> {
    samples.iter().map(get).collect()
}

fn report(build: &str, label: &str, scene: SceneFixture, samples: &[Sample]) {
    let yield_values: Vec<f64> = samples
        .iter()
        .filter_map(|sample| sample.worst_yield_ms)
        .collect();
    let yield_p95 = if yield_values.is_empty() {
        "-".to_string()
    } else {
        format!("{:.3}", percentile(&yield_values, 0.95))
    };
    let max_resource = samples
        .iter()
        .map(|sample| {
            sample
                .resource_before
                .max(sample.resource_active)
                .max(sample.resource_after)
        })
        .max()
        .unwrap_or(0);
    let encoded = samples.last().map_or(0, |sample| sample.encoded_bytes);
    println!(
        "{build},{label},{},{},{},{:.3},{:.3},{:.3},{:.3},{:.3},{:.3},{:.3},{:.3},{},{},{},{},{:.1}",
        scene.name,
        scene.category,
        samples.len(),
        percentile(&field(samples, |sample| sample.host_ms), 0.50),
        percentile(&field(samples, |sample| sample.load_ms), 0.50),
        percentile(&field(samples, |sample| sample.accept_ms), 0.50),
        percentile(&field(samples, |sample| sample.export_busy_ms), 0.50),
        percentile(&field(samples, |sample| sample.export_busy_ms), 0.95),
        percentile(&field(samples, |sample| sample.wall_ms), 0.50),
        percentile(&field(samples, |sample| sample.wall_ms), 0.95),
        percentile(&field(samples, |sample| sample.worst_step_ms), 0.95),
        yield_p95,
        percentile(&field(samples, |sample| sample.steps as f64), 0.50) as usize,
        max_resource,
        encoded,
        EXPORT_TARGET_BYTES as f64 / (1024.0 * 1024.0),
    );
}

#[test]
#[ignore = "manual release-only export measurement; requires generated benchmark fixtures"]
fn preview_export_cost_on_a_cold_detached_host() {
    if cfg!(debug_assertions) {
        panic!("run this measurement with --release -- --ignored --nocapture");
    }
    let samples_per_label = env_count("PREVIEW_EXPORT_BENCH_SAMPLES", DEFAULT_SAMPLES);
    let warmups = env_count("PREVIEW_EXPORT_BENCH_WARMUPS", DEFAULT_WARMUPS);
    let build = std::env::var("PREVIEW_EXPORT_BENCH_LABEL").unwrap_or_else(|_| "baseline".into());
    let scene_filter = std::env::var("PREVIEW_EXPORT_BENCH_SCENE").ok();

    println!("# profile=release cohort=cold-detached budget_ms={BUDGET_MS:.1} warmups={warmups} samples_per_label={samples_per_label}");
    println!(
        "# fixture_image_bytes={} target_bytes={EXPORT_TARGET_BYTES}",
        REAL_IMAGE_BYTES.len()
    );
    println!("build,label,scene,category,samples,host_p50_ms,load_p50_ms,accept_p50_ms,busy_p50_ms,busy_p95_ms,wall_p50_ms,wall_p95_ms,worst_step_p95_ms,worst_yield_p95_ms,steps_p50,peak_resource_bytes,encoded_bytes,target_mib");

    for scene in SCENES.iter().copied().filter(|scene| {
        scene_filter
            .as_ref()
            .is_none_or(|filter| filter == scene.name)
    }) {
        let Some(bytes) = scene_bytes(scene) else {
            eprintln!("[skip] missing fixture: {}", scene.name);
            continue;
        };
        for warmup in 0..warmups {
            let Some(_) = measure(
                scene,
                &bytes,
                matches!(scene.source, SceneSource::RealImage) && warmup == 0,
            ) else {
                eprintln!("[skip] no system-default Metal device");
                return;
            };
        }
        let mut labels = [
            Vec::with_capacity(samples_per_label),
            Vec::with_capacity(samples_per_label),
        ];
        for round in 0..samples_per_label {
            let order = if round % 2 == 0 { [0, 1] } else { [1, 0] };
            for label in order {
                let Some(sample) = measure(scene, &bytes, false) else {
                    eprintln!("[skip] no system-default Metal device");
                    return;
                };
                labels[label].push(sample);
            }
        }
        report(&build, "aa-a", scene, &labels[0]);
        report(&build, "aa-b", scene, &labels[1]);
    }
}

/// Fixtures are generated and byte-checked by the actual TypeScript LocalScene
/// and DeltaSerializerV2 test. The REVIEW fixture is an incremental overlay, not
/// a fabricated replacement canonical scene. No desktop screenshot is involved.
#[test]
fn checkpoint_observation_exports_review_overlay_and_scoped_live_pixels() {
    use render_core::render::engine::NodeExportRequest;
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(100, 80)
        .expect("checkpoint observation proof requires a Metal device; must not silently skip");
    let mut state = RenderState::new(ctx, screen, Viewport::default());
    state.register_font(
        1,
        1,
        include_bytes!("../src/text/text_fonts/Inter-Regular.ttf"),
        400,
        0,
        0,
    );
    let canonical = include_bytes!("fixtures/checkpoint-observation-canonical.bin");
    let review = include_bytes!("fixtures/checkpoint-observation-review.bin");
    let live = include_bytes!("fixtures/checkpoint-observation-live.bin");
    let request = NodeExportRequest {
        node_id: 1,
        scale: 1.0,
        format: 0,
        quality: 100,
        contents_only: true,
        time_s: 0.0,
    };

    fn complete(state: &mut RenderState, id: u32) -> Vec<u8> {
        let clock = InstantClock::default();
        for _ in 0..1_000 {
            state.export_step(8.0, &clock);
            if let Some(outcome) = state.take_export_outcome(id) {
                return match outcome {
                    ExportOutcome::Completed(artifact) => artifact.bytes,
                    other => panic!("capture failed: {other:?}"),
                };
            }
        }
        panic!("capture did not complete within bounded steps");
    }
    fn pixels(bytes: &[u8]) -> Vec<u8> {
        let image = Image::from_encoded(Data::new_copy(bytes)).expect("valid PNG");
        assert_eq!(
            (image.width(), image.height()),
            (100, 80),
            "crop must exclude the neighbouring 200px rectangle"
        );
        let info = ImageInfo::new((100, 80), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut data = vec![0; 100 * 80 * 4];
        assert!(image.read_pixels(&info, &mut data, 400, (0, 0), CachingHint::Disallow));
        data
    }
    assert_eq!(state.apply_deltas(canonical), 0);
    let id = state.begin_node_export(request);
    let red = pixels(&complete(&mut state, id));
    assert_eq!(&red[(5 * 100 + 5) * 4..][..4], &[255, 0, 0, 255]);

    assert_eq!(state.apply_deltas(review), 0);
    let id = state.begin_node_export(request);
    // A newer scene after acceptance must not change pixels of the pinned job.
    assert_eq!(state.apply_deltas(canonical), 0);
    let review_bytes = complete(&mut state, id);
    if let Ok(path) = std::env::var("CHECKPOINT_OBSERVATION_PNG") {
        std::fs::write(path, &review_bytes).expect("write bounded proof artifact");
    }
    let blue = pixels(&review_bytes);
    assert_eq!(&blue[(5 * 100 + 5) * 4..][..4], &[0, 0, 255, 255]);
    // Unmarked text inherits the fixture Text node's explicit white Fill.
    let text_pixels = blue
        .chunks_exact(4)
        .filter(|p| p[0] > 240 && p[1] > 240 && p[2] > 240 && p[3] == 255)
        .count();
    assert!(
        text_pixels > 20,
        "overlay text must be painted, not only its blue background"
    );
    assert!(
        !blue
            .chunks_exact(4)
            .any(|p| p[1] > 240 && p[0] < 10 && p[2] < 10),
        "sibling outside authorized root leaked into capture"
    );

    assert_eq!(state.apply_deltas(live), 0);
    let id = state.begin_node_export(request);
    let live_bytes = complete(&mut state, id);
    assert_eq!(
        pixels(&live_bytes),
        blue,
        "LIVE and REVIEW must depict the same scoped work"
    );
    println!("checkpoint-observation: Metal rendered canonical red, REVIEW blue + text, exact scoped LIVE, and acceptance-time snapshot (100x80)");
}
