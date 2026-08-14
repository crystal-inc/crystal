use render_core::export::pdf::PdfExportError;
use render_core::render::engine::{
    ExportOutcome, ExportStatus, NodeExportRequest, RegionExportRequest,
};
use render_core::render::FrameType;

use super::frame::MonotonicClock;
use super::state::{with_state_detached, with_state_mut};

const EXPORT_STEP_BUDGET_MS: f64 = 4.0;
static mut EXPORT_BUF: Vec<u8> = Vec::new();
static mut EXPORT_NODE_PDF_BUF: Vec<u8> = Vec::new();
static mut EXPORT_NODE_PDF_REPORT_BUF: Vec<u8> = Vec::new();
static mut EXPORT_NODE_PDF_STATUS: i32 = 0;

const PDF_STATUS_COMPLETED: i32 = 3;
const PDF_STATUS_FAILED: i32 = 6;
const PDF_STATUS_RESOURCE_LIMIT: i32 = 7;
const PDF_STATUS_SCENE_CYCLE: i32 = 8;
const PDF_STATUS_RESOURCE_BYTES: i32 = 9;

#[no_mangle]
pub extern "C" fn export_node(
    id: u32,
    scale: f32,
    format: u32,
    quality: u32,
    contents_only: u32,
) -> u32 {
    with_state_mut(|state| {
        state.map_or(0, |state| {
            state.begin_node_export(NodeExportRequest {
                node_id: id,
                scale,
                format,
                quality,
                contents_only: contents_only != 0,
            })
        })
    })
}

#[no_mangle]
pub extern "C" fn export_region(
    viewport_x: f32,
    viewport_y: f32,
    scale: f32,
    width: f32,
    height: f32,
    dpr: f32,
    background: u32,
) -> u32 {
    let request = RegionExportRequest {
        viewport_x,
        viewport_y,
        scale,
        width,
        height,
        dpr,
        background_rgb: background,
    };
    with_state_mut(|state| state.map_or(0, |state| state.begin_region_export(request)))
}

#[no_mangle]
pub extern "C" fn export_step() -> i32 {
    with_state_mut(|state| match state {
        Some(state) => match state.export_step(EXPORT_STEP_BUDGET_MS, &MonotonicClock) {
            FrameType::Full => 0,
            FrameType::Partial => 1,
        },
        None => -1,
    })
}

#[no_mangle]
pub extern "C" fn export_status(id: u32) -> i32 {
    with_state_mut(|state| match state.map(|state| state.export_status(id)) {
        Some(ExportStatus::Queued) => 1,
        Some(ExportStatus::Active) => 2,
        Some(ExportStatus::Completed) => 3,
        Some(ExportStatus::Rejected) => 4,
        Some(ExportStatus::Cancelled) => 5,
        Some(ExportStatus::Failed) => 6,
        Some(ExportStatus::ResourceLimit) => 7,
        Some(ExportStatus::SceneCycle) => 8,
        Some(ExportStatus::Unknown) | None => 0,
    })
}

#[no_mangle]
pub extern "C" fn export_cancel(id: u32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.cancel_export(id);
        }
    });
}

#[no_mangle]
pub extern "C" fn export_take(id: u32) -> *const u8 {
    let value =
        with_state_mut(
            |state| match state.and_then(|state| state.take_export_outcome(id)) {
                Some(ExportOutcome::Completed(bytes)) => bytes,
                _ => Vec::new(),
            },
        );
    unsafe { EXPORT_BUF = value };
    unsafe { (*(&raw const EXPORT_BUF)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn export_take_len() -> usize {
    unsafe { (*&raw const EXPORT_BUF).len() }
}

#[no_mangle]
pub extern "C" fn export_node_pdf(id: u32, contents_only: u32) -> *const u8 {
    let (bytes, report, status) = with_state_detached(|state| {
        let Some(state) = state else {
            return (Vec::new(), String::from("[]"), PDF_STATUS_FAILED);
        };
        match state.export_node_pdf(id, contents_only != 0) {
            Ok((bytes, report)) => (bytes, report.to_json(), PDF_STATUS_COMPLETED),
            Err(PdfExportError::SceneWalkLimit) => {
                (Vec::new(), String::from("[]"), PDF_STATUS_RESOURCE_LIMIT)
            }
            Err(PdfExportError::SceneCycle) => {
                (Vec::new(), String::from("[]"), PDF_STATUS_SCENE_CYCLE)
            }
            Err(PdfExportError::ResourceBytes) => {
                (Vec::new(), String::from("[]"), PDF_STATUS_RESOURCE_BYTES)
            }
            Err(_) => (Vec::new(), String::from("[]"), PDF_STATUS_FAILED),
        }
    });
    // The report is published beside the bytes, for the same call. A degradation
    // the emitter recorded and the host dropped is a silent export with extra
    // steps — the never-silent contract is only true if the record leaves here.
    unsafe { EXPORT_NODE_PDF_BUF = bytes };
    unsafe { EXPORT_NODE_PDF_REPORT_BUF = report.into_bytes() };
    unsafe { EXPORT_NODE_PDF_STATUS = status };
    unsafe { (*(&raw const EXPORT_NODE_PDF_BUF)).as_ptr() }
}

/// Terminal status for the LAST synchronous `export_node_pdf` call. Uses the
/// same numeric terminal vocabulary as `export_status` so the JS adapter cannot
/// silently collapse a bounded scene failure into an empty-buffer error.
#[no_mangle]
pub extern "C" fn export_node_pdf_status() -> i32 {
    unsafe { EXPORT_NODE_PDF_STATUS }
}

/// The JSON degradation report for the PDF the LAST `export_node_pdf` produced.
#[no_mangle]
pub extern "C" fn export_node_pdf_report() -> *const u8 {
    unsafe { (*(&raw const EXPORT_NODE_PDF_REPORT_BUF)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn export_node_pdf_report_len() -> usize {
    unsafe { (*&raw const EXPORT_NODE_PDF_REPORT_BUF).len() }
}

#[no_mangle]
pub extern "C" fn export_node_pdf_len() -> usize {
    unsafe { (*&raw const EXPORT_NODE_PDF_BUF).len() }
}
