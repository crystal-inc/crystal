use std::collections::BTreeMap;
use std::fs;

use render_core::render::{ExportOutcome, ExportStatus, RasterTerminalStatus};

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
        "pub enum RasterTerminalStatus {",
    );
    let typescript = named_numeric_entries(
        &source("../renderer/src/render-core/readback/export/rasterTerminalStatus.ts"),
        "export const RASTER_TERMINAL_STATUS = {",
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
        ])
    );

    let wasm = source("src/wasm_api/export.rs");
    assert!(wasm.contains("RasterTerminalStatus::from"));
    assert!(!wasm.contains("Some(ExportStatus::Queued) => 1"));

    let native = source("../../apps/native/src-tauri/src/commands.rs");
    assert!(native.contains("RasterTerminalStatus::for_outcome"));
}

#[test]
fn every_raster_state_and_outcome_has_one_status() {
    for (status, terminal) in [
        (ExportStatus::Unknown, RasterTerminalStatus::Unknown),
        (ExportStatus::Queued, RasterTerminalStatus::Queued),
        (ExportStatus::Active, RasterTerminalStatus::Active),
        (ExportStatus::Completed, RasterTerminalStatus::Completed),
        (ExportStatus::Rejected, RasterTerminalStatus::Rejected),
        (ExportStatus::Cancelled, RasterTerminalStatus::Cancelled),
        (ExportStatus::Failed, RasterTerminalStatus::Failed),
        (
            ExportStatus::ResourceLimit,
            RasterTerminalStatus::SceneLimit,
        ),
        (ExportStatus::SceneCycle, RasterTerminalStatus::SceneCycle),
        (ExportStatus::ResourceBytes, RasterTerminalStatus::ByteLimit),
    ] {
        assert_eq!(RasterTerminalStatus::from(status), terminal);
    }

    for (outcome, terminal) in [
        (
            ExportOutcome::Completed(vec![1]),
            RasterTerminalStatus::Completed,
        ),
        (ExportOutcome::Rejected, RasterTerminalStatus::Rejected),
        (ExportOutcome::Cancelled, RasterTerminalStatus::Cancelled),
        (ExportOutcome::Failed, RasterTerminalStatus::Failed),
        (
            ExportOutcome::ResourceLimit,
            RasterTerminalStatus::SceneLimit,
        ),
        (ExportOutcome::SceneCycle, RasterTerminalStatus::SceneCycle),
        (
            ExportOutcome::ResourceBytes,
            RasterTerminalStatus::ByteLimit,
        ),
    ] {
        assert_eq!(RasterTerminalStatus::for_outcome(&outcome), terminal);
    }
}
