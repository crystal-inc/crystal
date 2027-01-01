use std::collections::BTreeMap;
use std::fs;

use render_core::render::engine::RasterExportArtifact;
use render_core::render::{ExportOutcome, ExportStatus, RasterExportStatus};

fn source(relative: &str) -> String {
    fs::read_to_string(format!("{}/{}", env!("CARGO_MANIFEST_DIR"), relative))
        .unwrap_or_else(|error| panic!("read {relative}: {error}"))
}
fn named_numeric_entries(source: &str, declaration: &str) -> BTreeMap<String, u8> {
    let start = source
        .find(declaration)
        .unwrap_or_else(|| panic!("missing `{declaration}`"));
    let body = &source[start + declaration.len()..];
    let end = body.find('}').expect("status declaration closing brace");
    body[..end]
        .lines()
        .filter_map(|line| {
            let line = line.trim().trim_end_matches(',');
            let (name, value) = line.split_once([':', '='])?;
            Some((
                name.trim().to_string(),
                value
                    .trim()
                    .parse::<u8>()
                    .unwrap_or_else(|error| panic!("numeric status `{line}`: {error}")),
            ))
        })
        .collect()
}

#[test]
fn raster_status_is_one_rust_protocol_pinned_to_typescript() {
    let rust = named_numeric_entries(
        &source("src/render/engine/export/queue.rs"),
        "pub enum RasterExportStatus {",
    );
    let typescript = named_numeric_entries(
        &source("../renderer/src/render-core/readback/export/rasterExportStatus.ts"),
        "export const RASTER_EXPORT_STATUS = {",
    );

    assert_eq!(
        rust,
        BTreeMap::from([
            ("Unknown".to_string(), 0),
            ("Queued".to_string(), 1),
            ("Active".to_string(), 2),
            ("Completed".to_string(), 3),
            ("Rejected".to_string(), 4),
            ("Cancelled".to_string(), 5),
            ("Failed".to_string(), 6),
            ("SceneLimit".to_string(), 7),
            ("SceneCycle".to_string(), 8),
            ("ByteLimit".to_string(), 9),
            ("FileLimit".to_string(), 10),
        ])
    );
    assert_eq!(
        typescript,
        BTreeMap::from([
            ("unknown".to_string(), rust["Unknown"]),
            ("queued".to_string(), rust["Queued"]),
            ("active".to_string(), rust["Active"]),
            ("completed".to_string(), rust["Completed"]),
            ("rejected".to_string(), rust["Rejected"]),
            ("cancelled".to_string(), rust["Cancelled"]),
            ("failed".to_string(), rust["Failed"]),
            ("sceneLimit".to_string(), rust["SceneLimit"]),
            ("sceneCycle".to_string(), rust["SceneCycle"]),
            ("byteLimit".to_string(), rust["ByteLimit"]),
            ("fileLimit".to_string(), rust["FileLimit"]),
        ])
    );

    let wasm = source("src/wasm_api/export.rs");
    assert!(wasm.contains("RasterExportStatus::from"));
    assert!(!wasm.contains("Some(ExportStatus::Queued) => 1"));

    let native = source("../../apps/native/src-tauri/src/raster_export_frame.rs");
    assert!(native.contains("RasterExportStatus::for_outcome"));
    let commands = source("../../apps/native/src-tauri/src/commands.rs");
    assert!(commands.contains("raster_export_response"));
}

#[test]
fn every_raster_state_and_outcome_has_one_status() {
    for (status, terminal) in [
        (ExportStatus::Unknown, RasterExportStatus::Unknown),
        (ExportStatus::Queued, RasterExportStatus::Queued),
        (ExportStatus::Active, RasterExportStatus::Active),
        (ExportStatus::Completed, RasterExportStatus::Completed),
        (ExportStatus::Rejected, RasterExportStatus::Rejected),
        (ExportStatus::Cancelled, RasterExportStatus::Cancelled),
        (ExportStatus::Failed, RasterExportStatus::Failed),
        (ExportStatus::ResourceLimit, RasterExportStatus::SceneLimit),
        (ExportStatus::SceneCycle, RasterExportStatus::SceneCycle),
        (ExportStatus::ResourceBytes, RasterExportStatus::ByteLimit),
        (ExportStatus::FileTooLarge, RasterExportStatus::FileLimit),
    ] {
        assert_eq!(RasterExportStatus::from(status), terminal);
    }

    for (outcome, terminal) in [
        (
            ExportOutcome::Completed(RasterExportArtifact {
                bytes: vec![1],
                node_geometry: None,
                effects_omitted: Vec::new(),
                images_omitted: Vec::new(),
            }),
            RasterExportStatus::Completed,
        ),
        (ExportOutcome::Rejected, RasterExportStatus::Rejected),
        (ExportOutcome::Cancelled, RasterExportStatus::Cancelled),
        (ExportOutcome::Failed, RasterExportStatus::Failed),
        (ExportOutcome::ResourceLimit, RasterExportStatus::SceneLimit),
        (ExportOutcome::SceneCycle, RasterExportStatus::SceneCycle),
        (ExportOutcome::ResourceBytes, RasterExportStatus::ByteLimit),
        (ExportOutcome::FileTooLarge, RasterExportStatus::FileLimit),
    ] {
        assert_eq!(RasterExportStatus::for_outcome(&outcome), terminal);
    }
}
