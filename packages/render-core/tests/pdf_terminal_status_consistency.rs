use std::collections::BTreeMap;
use std::fs;

use render_core::export::pdf::{PdfExportError, PdfTerminalStatus};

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
fn pdf_terminal_status_is_one_rust_protocol_pinned_to_typescript() {
    let rust = named_numeric_entries(
        &source("src/export/pdf/report.rs"),
        "pub enum PdfTerminalStatus {",
    );
    let typescript = named_numeric_entries(
        &source("../renderer/src/render-core/readback/export/pdfTerminalStatus.ts"),
        "export const PDF_TERMINAL_STATUS = {",
    );

    assert_eq!(
        rust,
        BTreeMap::from([
            ("Completed".to_string(), 3),
            ("Failed".to_string(), 6),
            ("SceneLimit".to_string(), 7),
            ("SceneCycle".to_string(), 8),
            ("ByteLimit".to_string(), 9),
        ])
    );
    assert_eq!(
        typescript,
        BTreeMap::from([
            ("completed".to_string(), rust["Completed"]),
            ("failed".to_string(), rust["Failed"]),
            ("sceneLimit".to_string(), rust["SceneLimit"]),
            ("sceneCycle".to_string(), rust["SceneCycle"]),
            ("byteLimit".to_string(), rust["ByteLimit"]),
        ])
    );

    let wasm = source("src/wasm_api/export.rs");
    assert!(wasm.contains("PdfTerminalStatus::"));
    assert!(!wasm.contains("const PDF_STATUS_"));

    let native = source("../../apps/native/src-tauri/src/commands.rs");
    assert!(native.contains("PdfTerminalStatus::"));
    assert!(!native.contains("const COMPLETED: u8"));
}

#[test]
fn every_pdf_error_has_one_terminal_status() {
    assert_eq!(
        PdfTerminalStatus::for_error(PdfExportError::SceneWalkLimit),
        PdfTerminalStatus::SceneLimit,
    );
    assert_eq!(
        PdfTerminalStatus::for_error(PdfExportError::SceneCycle),
        PdfTerminalStatus::SceneCycle,
    );
    assert_eq!(
        PdfTerminalStatus::for_error(PdfExportError::ResourceBytes),
        PdfTerminalStatus::ByteLimit,
    );
    for error in [
        PdfExportError::UnknownNode,
        PdfExportError::HiddenRoot,
        PdfExportError::EmptyBounds,
        PdfExportError::Unsupported("fixture"),
        PdfExportError::Serialization,
    ] {
        assert_eq!(
            PdfTerminalStatus::for_error(error),
            PdfTerminalStatus::Failed,
        );
    }
}
