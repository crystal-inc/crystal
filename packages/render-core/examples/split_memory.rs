//! Real RenderHost memory experiment; never launched by ordinary TS checks.
//! macOS only: cargo run --release --example split_memory --features metal,test-seams -- manifest.json
//! Manifest scenes/resources are public-product captures with immutable hashes.
//! Inputs arrive on an absolute clock, independent of host completion. Worker
//! queue time is explicitly separate from backend/display cadence and latency.
//! This OFFSCREEN recipe cannot prove display presentation or native UI input.

#[cfg(not(all(target_os = "macos", feature = "metal", feature = "test-seams")))]
fn main() {
    eprintln!("split_memory requires macOS and metal,test-seams; no experiment executed");
    std::process::exit(2);
}

#[cfg(all(target_os = "macos", feature = "metal", feature = "test-seams"))]
fn main() {
    if let Err(error) = experiment::run() {
        eprintln!("split_memory failed: {error}");
        std::process::exit(1);
    }
}

#[cfg(all(target_os = "macos", feature = "metal", feature = "test-seams"))]
mod experiment {
    use render_core::{
        budget::VramBudget,
        native_api::{
            HostConfig, MemoryExperimentControl, OffscreenTarget, RenderDrivePolicy, RenderHost,
        },
        render::Viewport,
    };
    use serde::Deserialize;
    use serde_json::json;
    use sha2::{Digest, Sha256};
    use std::{
        fs,
        path::Path,
        sync::mpsc,
        thread,
        time::{Duration, Instant},
    };

    const PHASES: &[&str] = &[
        "cold",
        "warm",
        "grow",
        "shrink",
        "reverse",
        "oscillation",
        "pan",
        "zoom",
        "settle",
        "upload",
        "maximize",
        "restore",
    ];

    #[derive(Clone, Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Blob {
        path: String,
        sha256: String,
    }

    #[derive(Clone, Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Asset {
        id: u32,
        data: Blob,
        rgba_size: Option<[u32; 2]>,
    }

    #[derive(Clone, Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Font {
        family: u32,
        face: u32,
        data: Blob,
        weight: u32,
        style: u8,
        flags: u8,
    }

    #[derive(Clone, Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Scene {
        document: String,
        page: String,
        capture_revision: String,
        deltas: Vec<Blob>,
        fonts: Vec<Font>,
        assets: Vec<Asset>,
        /// Expected last scene at final geometry, captured from qualified baseline.
        final_rgba: Blob,
    }

    #[derive(Clone, Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Geometry {
        width: i32,
        height: i32,
        x: f32,
        y: f32,
        scale: f32,
        visible: bool,
    }

    #[derive(Clone, Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Step {
        at_ms: u64,
        phase: String,
        geometry: Vec<Geometry>,
        /// Optional normal content update, in output order. None means no edit.
        deltas: Vec<Option<Blob>>,
        /// Resource registration during input (e.g. resize during upload).
        uploads: Vec<Vec<Asset>>,
        /// Whether to sample memory/metrics; instrument-off controls set false.
        observe: bool,
        /// Independently qualified demand observations for this geometry.
        qualified_demands: Option<Vec<usize>>,
    }

    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct FinalSettle {
        /// Caller-calibrated baseline bounds; this harness supplies no default.
        max_samples: usize,
        poll_interval_ms: u64,
        max_wall_ms: u64,
    }

    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Manifest {
        source_revision: String,
        build_profile: String,
        device: String,
        dpr: f32,
        case: String,
        baseline_id: String,
        acceptance: serde_json::Value,
        scene_kinds: Vec<String>,
        control: String,
        initial_caps: Vec<usize>,
        aggregate: Option<usize>,
        minima: Vec<usize>,
        demands: Vec<usize>,
        minima_evidence: Option<String>,
        /// Required for larger aggregate; evidence reference, not an inferred cap.
        aggregate_justification: Option<String>,
        scenes: Vec<Scene>,
        steps: Vec<Step>,
        final_settle: FinalSettle,
    }

    fn blob(root: &Path, input: &Blob) -> Result<Vec<u8>, String> {
        let bytes = fs::read(root.join(&input.path)).map_err(|e| e.to_string())?;
        let hash = format!("{:x}", Sha256::digest(&bytes));
        if hash != input.sha256 {
            return Err(format!("fixture hash mismatch: {}", input.path));
        }
        Ok(bytes)
    }

    fn upload(host: &RenderHost, root: &Path, asset: &Asset) -> Result<(), String> {
        let bytes = blob(root, &asset.data)?;
        match asset.rgba_size {
            Some([width, height]) => {
                if (width as u64) * (height as u64) * 4 != bytes.len() as u64 {
                    return Err("RGBA resource size mismatch".into());
                }
                host.register_asset_rgba(asset.id, bytes, width, height)
            }
            None => host.register_asset(asset.id, bytes),
        }
        .map_err(|e| format!("registration: {e:?}"))
    }

    fn areas(step: &Step) -> Vec<u64> {
        step.geometry
            .iter()
            .map(|g| {
                if g.visible {
                    g.width as u64 * g.height as u64
                } else {
                    0
                }
            })
            .collect()
    }

    fn control(m: &Manifest) -> Result<MemoryExperimentControl, String> {
        let aggregate = || m.aggregate.ok_or("explicit aggregate required".to_string());
        match m.control.as_str() {
            "independent" => Ok(MemoryExperimentControl::Independent {
                caps: m.initial_caps.clone(),
            }),
            "fixed-area" => {
                let area = MemoryExperimentControl::Area {
                    aggregate: aggregate()?,
                    minima: m.minima.clone(),
                };
                Ok(MemoryExperimentControl::Fixed {
                    caps: area.caps(&areas(&m.steps[0]))?.to_vec(),
                })
            }
            "runtime-area" => Ok(MemoryExperimentControl::Area {
                aggregate: aggregate()?,
                minima: m.minima.clone(),
            }),
            "demand-borrowing" => Ok(MemoryExperimentControl::DemandBorrowing {
                aggregate: aggregate()?,
                minima: m.minima.clone(),
                demands: m.demands.clone(),
            }),
            _ => Err("unknown control".into()),
        }
    }

    fn validate(m: &Manifest) -> Result<(), String> {
        if m.steps.is_empty() || m.steps.len() > 4096 || m.scenes.is_empty() || m.scenes.len() > 2 {
            return Err("bounded complete single/two-output workload required".into());
        }
        if m.final_settle.max_samples == 0
            || m.final_settle.max_samples > 4096
            || m.final_settle.poll_interval_ms == 0
            || m.final_settle.max_wall_ms == 0
        {
            return Err(
                "explicit bounded baseline-calibrated final observation parameters required".into(),
            );
        }
        if !m.dpr.is_finite()
            || m.dpr <= 0.0
            || m.baseline_id.is_empty()
            || m.acceptance.is_null()
            || m.source_revision.is_empty()
            || m.device.is_empty()
            || m.build_profile.is_empty()
        {
            return Err("baseline acceptance/build/device/DPR metadata required".into());
        }
        for kind in ["text", "bitmap", "effects"] {
            if !m.scene_kinds.iter().any(|v| v == kind) {
                return Err(format!("missing scene kind: {kind}"));
            }
        }
        for phase in PHASES {
            if !m.steps.iter().any(|s| s.phase == *phase) {
                return Err(format!("missing workload phase: {phase}"));
            }
        }
        if m.steps[0].phase != "cold" || m.steps.last().is_none_or(|s| s.phase != "restore") {
            return Err("cold must be first and restore must be final".into());
        }
        if m.control != "independent" && m.minima_evidence.as_ref().is_none_or(|s| s.is_empty()) {
            return Err("aggregate controls require explicit minimum-calibration evidence".into());
        }
        if m.steps.windows(2).any(|pair| pair[0].at_ms > pair[1].at_ms) {
            return Err("input due times must be monotonic".into());
        }
        for step in &m.steps {
            if step.geometry.len() != m.scenes.len()
                || step.deltas.len() != m.scenes.len()
                || step.uploads.len() != m.scenes.len()
                || step.geometry.iter().any(|g| {
                    g.width <= 0
                        || g.height <= 0
                        || !g.x.is_finite()
                        || !g.y.is_finite()
                        || !g.scale.is_finite()
                        || g.scale <= 0.0
                })
            {
                return Err(
                    "positive host geometry and addressed inputs required per output".into(),
                );
            }
        }
        for scene in &m.scenes {
            if scene.document.is_empty()
                || scene.page.is_empty()
                || scene.capture_revision.is_empty()
                || scene.deltas.is_empty()
            {
                return Err("canonical fixture identity/provenance required".into());
            }
        }
        let independent_total = m
            .initial_caps
            .iter()
            .try_fold(0usize, |sum, cap| sum.checked_add(*cap))
            .ok_or("independent control cap sum overflow")?;
        if m.aggregate.is_some_and(|a| a > independent_total)
            && m.aggregate_justification
                .as_ref()
                .is_none_or(|j| j.is_empty())
        {
            return Err("larger aggregate needs qualified device/baseline justification".into());
        }
        match m.case.as_str() {
            "single" if m.scenes.len() == 1 => {}
            "same-page"
                if m.scenes.len() == 2
                    && m.scenes[0].document == m.scenes[1].document
                    && m.scenes[0].page == m.scenes[1].page => {}
            "different-pages"
                if m.scenes.len() == 2
                    && m.scenes[0].document == m.scenes[1].document
                    && m.scenes[0].page != m.scenes[1].page => {}
            "different-documents"
                if m.scenes.len() == 2 && m.scenes[0].document != m.scenes[1].document => {}
            _ => return Err("document/Page relationship mismatch".into()),
        }
        Ok(())
    }

    fn emit(value: serde_json::Value) {
        println!("{value}");
    }

    fn completed_counter(bytes: &[u8]) -> Result<u32, String> {
        // Existing ReadFrameMetrics contract: the magic-checked NPM1 block is
        // LAST. Its +24 counter counts accepted end_frame cycles, not scanout.
        if bytes.len() < 32 {
            return Err("native cycle metric unavailable".into());
        }
        let tail = &bytes[bytes.len() - 32..];
        if &tail[..4] != b"NPM1" {
            return Err("native cycle metric unavailable".into());
        }
        Ok(u32::from_le_bytes(
            tail[24..28]
                .try_into()
                .map_err(|_| "invalid cycle counter")?,
        ))
    }

    pub fn run() -> Result<(), String> {
        let path = std::env::args().nth(1).ok_or("manifest path required")?;
        let path = Path::new(&path);
        let root = path.parent().unwrap_or(Path::new("."));
        let raw = fs::read(path).map_err(|e| e.to_string())?;
        let m: Manifest = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
        validate(&m)?;
        let mut policy = control(&m)?;
        let initial_caps = policy.caps(&areas(&m.steps[0]))?;
        emit(
            json!({"event":"configuration", "manifest_sha256":format!("{:x}", Sha256::digest(&raw)),
            "source_revision":m.source_revision, "linked_renderer_build_id":render_core::renderer_build_id(),
            "declared_build_profile":m.build_profile, "declared_device":m.device, "dpr":m.dpr,
            "case":m.case, "control":m.control, "baseline_id":m.baseline_id, "acceptance":m.acceptance,
            "display_present_ms":null, "native_input_latency_ms":null,
            "visibility_meaning":"quota input only; offscreen cannot qualify actual output visibility"}),
        );

        let clock = Instant::now();
        let mut senders = Vec::new();
        let mut workers = Vec::new();
        for (index, scene) in m.scenes.iter().cloned().enumerate() {
            let first = m.steps[0].geometry[index].clone();
            let cap = initial_caps[index];
            let host = RenderHost::spawn(
                move || OffscreenTarget::build_metal(first.width, first.height),
                HostConfig {
                    viewport: Viewport {
                        surface_w: m.steps[0].geometry[index].width as f32,
                        surface_h: m.steps[0].geometry[index].height as f32,
                        dpr: m.dpr,
                        ..Viewport::default()
                    },
                    budget: Some(VramBudget::with_cap_bytes(cap)),
                    frame_budget_ms: 16.0,
                    render_drive: RenderDrivePolicy::Autonomous,
                },
            )
            .map_err(|e| format!("host construction: {e:?}"))?;
            let root = root.to_path_buf();
            emit(
                json!({"event":"scene", "output":index, "document":scene.document,
                "page":scene.page,"capture_revision":scene.capture_revision,
                "delta_sha256":scene.deltas.iter().map(|delta| &delta.sha256).collect::<Vec<_>>()}),
            );
            let dpr = m.dpr;
            let settle_samples = m.final_settle.max_samples;
            let settle_interval = Duration::from_millis(m.final_settle.poll_interval_ms);
            let settle_wall = Duration::from_millis(m.final_settle.max_wall_ms);
            let (tx, rx) = mpsc::channel::<(usize, Step, usize, f64)>();
            senders.push(tx);
            workers.push(thread::spawn(move || -> Result<(), String> {
                let mut last = None;
                let mut last_requested_cap = cap;
                for (seq, step, cap, arrived_ms) in rx {
                    let begin = clock.elapsed().as_secs_f64() * 1000.0;
                    if seq == 0 {
                        // Seed at the timed cold event, never before its clock.
                        for font in &scene.fonts {
                            host.register_font(font.family, font.face, blob(&root, &font.data)?, font.weight, font.style, font.flags)
                                .map_err(|e| format!("font: {e:?}"))?;
                        }
                        for asset in &scene.assets { upload(&host, &root, asset)?; }
                        host.set_background(0xffffff, 0xe5e5e5, 1).map_err(|e| format!("background: {e:?}"))?;
                        for delta in &scene.deltas {
                            if host.apply_deltas(blob(&root, delta)?).map_err(|e| format!("scene: {e:?}"))? != 0 {
                                return Err("scene delta rejected".into());
                            }
                        }
                    }
                    let g = &step.geometry[index];
                    let quota_change_enqueued = cap != last_requested_cap;
                    if quota_change_enqueued {
                        host.set_memory_experiment_budget(VramBudget::with_cap_bytes(cap))
                            .map_err(|e| format!("quota: {e:?}"))?;
                        last_requested_cap = cap;
                    }
                    if host.resize_surface(g.width, g.height).map_err(|e| format!("resize: {e:?}"))? != 0 {
                        return Err("resize rejected".into());
                    }
                    for asset in &step.uploads[index] { upload(&host, &root, asset)?; }
                    if let Some(delta) = &step.deltas[index] {
                        if host.apply_deltas(blob(&root, delta)?).map_err(|e| format!("delta: {e:?}"))? != 0 {
                            return Err("incremental delta rejected".into());
                        }
                    }
                    host.set_viewport(g.x, g.y, g.scale, g.width as f32, g.height as f32, dpr)
                        .map_err(|e| format!("viewport: {e:?}"))?;
                    emit(json!({"event":"input", "seq":seq,"output":index,"phase":step.phase,
                        "script_due_ms":step.at_ms,"arrival_ms":arrived_ms,"worker_begin_ms":begin,
                        "worker_queue_ms":begin-arrived_ms,"configured_cap":cap,
                        "quota_change_enqueued":quota_change_enqueued,
                        "display_present_ms":null,"device_resident_bytes":null,"reclaimed_bytes":null}));
                    if step.observe {
                        let e = host.read_memory_experiment_evidence().map_err(|e| format!("memory: {e:?}"))?;
                        emit(json!({"event":"memory", "seq":seq,"output":index,
                            "context_cache_bytes":e.context.resource_bytes,"context_purgeable_bytes":e.context.purgeable_bytes,
                            "external_effect_bytes":e.external_effect_bytes,
                            "budgeted_cache_plus_external_bytes":e.context.resource_bytes.checked_add(e.external_effect_bytes),
                            "tile_subset_est":e.context.tile_est,"variant_subset_est":e.context.instance_est,
                            "image_subset_est":e.context.image_est,"retained_subset_upper_est":e.context.retained_est,
                            "cpu_encoded_raster_est":e.cpu_encoded_raster_est,"cpu_rgba_source_est":e.cpu_rgba_source_est,
                            "device_resident_bytes":e.device_resident_bytes,"pinned_bytes":e.pinned_bytes,
                            "in_flight_bytes":e.in_flight_bytes,"reclaimed_bytes":e.reclaimed_bytes,
                            "sample_ms":clock.elapsed().as_secs_f64()*1000.0,
                            "freshness":"current context read; no GPU completion or completed scene receipt"}));
                        let metrics = host.read_frame_metrics().map_err(|e| format!("metrics: {e:?}"))?;
                        emit(json!({"event":"frame_metrics_wire", "seq":seq,"output":index,"bytes":metrics,
                            "freshness":"last completed frame; input ACK does not join presentation"}));
                    }
                    last = Some((g.width, g.height));
                }
                let (width, height) = last.ok_or("no input applied")?;
                // The producer is closed and this worker owns the only host
                // handle. This ordered read follows ALL enqueued input updates.
                // Offscreen shown-generation and input causal receipt remain
                // unavailable. A counter advance alone is not their substitute.
                let applied = host.read_presentation_state().map_err(|e| format!("applied generation: {e:?}"))?;
                let initial = host.read_frame_metrics().map_err(|e| format!("initial final metrics: {e:?}"))?;
                let before = completed_counter(&initial)?;
                let started = Instant::now();
                let mut completed = None;
                for _ in 0..settle_samples {
                    if started.elapsed() >= settle_wall { break; }
                    thread::sleep(settle_interval.min(settle_wall.saturating_sub(started.elapsed())));
                    let metrics = host.read_frame_metrics().map_err(|e| format!("final metrics: {e:?}"))?;
                    let after = completed_counter(&metrics)?;
                    let current = host.read_presentation_state().map_err(|e| format!("final generation: {e:?}"))?;
                    if current.host_instance != applied.host_instance || current.scene_generation != applied.scene_generation {
                        return Err("unexpected input or host replacement during final observation".into());
                    }
                    let full = metrics.get(..4).is_some_and(|value| value == 0u32.to_le_bytes());
                    if after > before && full { completed = Some(after); break; }
                }
                let after = completed.ok_or("no fresh Full cycle observed within calibrated bounds; no pixel verdict")?;
                let rgba = host.sample_pixels(0, 0, width, height).map_err(|e| format!("pixels: {e:?}"))?;
                let expected = blob(&root, &scene.final_rgba)?;
                if rgba.len() as u64 != width as u64 * height as u64 * 4 || rgba != expected {
                    return Err(format!("output {index} final offscreen pixels differ from qualified baseline"));
                }
                emit(json!({"event":"final_offscreen_scene","output":index,"pass":true,
                    "rgba_sha256":format!("{:x}",Sha256::digest(&rgba)),
                    "applied_generation":applied.scene_generation,"cycles_before":before,"cycles_after":after,
                    "freshness":"no subsequent inputs; fresh accepted Full offscreen cycle plus canonical pixel comparison",
                    "input_causal_receipt":null,"display_correctness":null}));
                host.shutdown();
                Ok(())
            }));
        }
        // Construction is outside the script; resource/scene seeding is its cold event.
        let start_ms = clock.elapsed().as_secs_f64() * 1000.0;
        for (seq, step) in m.steps.into_iter().enumerate() {
            let due = Duration::from_secs_f64((start_ms + step.at_ms as f64) / 1000.0);
            if let Some(wait) = due.checked_sub(clock.elapsed()) {
                thread::sleep(wait);
            }
            let arrived = clock.elapsed().as_secs_f64() * 1000.0;
            if let MemoryExperimentControl::DemandBorrowing { demands, .. } = &mut policy {
                *demands = step
                    .qualified_demands
                    .clone()
                    .ok_or("qualified per-step demand observations required")?;
            }
            let caps = policy.caps(&areas(&step))?;
            for (index, tx) in senders.iter().enumerate() {
                tx.send((seq, step.clone(), caps[index], arrived))
                    .map_err(|e| e.to_string())?;
            }
            emit(
                json!({"event":"scheduled", "seq":seq,"due_ms":start_ms+step.at_ms as f64,
                "arrival_ms":arrived,"late_ms":arrived-(start_ms+step.at_ms as f64)}),
            );
        }
        drop(senders);
        let results: Vec<_> = workers.into_iter().map(|worker| worker.join()).collect();
        for result in results {
            result.map_err(|_| "worker panicked")??;
        }
        Ok(())
    }
}
