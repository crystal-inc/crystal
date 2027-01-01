use render_core::export::pdf::PdfTerminalStatus;
use render_core::render::engine::{
    ExportOutcome, ExportStatus, NodeExportRequest, RasterExportStatus, RegionExportFormat,
    RegionExportRequest, SelectionExportRequest, MAX_SELECTION_EXPORT_ROOTS,
};
use render_core::render::FrameType;

use super::frame::MonotonicClock;
use super::state::{with_state_detached, with_state_mut};

const EXPORT_STEP_BUDGET_MS: f64 = 4.0;
static mut EXPORT_BUF: Vec<u8> = Vec::new();
static mut EXPORT_GEOMETRY: Option<[i32; 4]> = None;
static mut EXPORT_NODE_PDF_BUF: Vec<u8> = Vec::new();
// Shared immediate-take report buffer; the legacy PDF getter names remain ABI-compatible.
static mut EXPORT_REPORT_BUF: Vec<u8> = Vec::new();
static mut EXPORT_NODE_PDF_STATUS: i32 = 0;

#[no_mangle]
pub extern "C" fn export_node(
    id: u32,
    scale: f32,
    format: u32,
    quality: u32,
    contents_only: u32,
    text_working_bytes: u32,
) -> u32 {
    export_node_at(
        id,
        scale,
        format,
        quality,
        contents_only,
        text_working_bytes,
        0.0,
    )
}

/// [`export_node`] with every program drawn at `time_s` seconds (a video
/// frame). `format` 2 asks for raw straight RGBA8 (`w · h · 4` bytes, the
/// size in `export_take_geometry`) instead of an encoded image. A non-finite or
/// negative `time_s` is `Rejected`.
#[no_mangle]
pub extern "C" fn export_node_at(
    id: u32,
    scale: f32,
    format: u32,
    quality: u32,
    contents_only: u32,
    text_working_bytes: u32,
    time_s: f32,
) -> u32 {
    // `text_working_bytes`: 0 = the default export text budget; see
    // `export_text_working_bytes` for the clamp.
    with_state_mut(|state| {
        state.map_or(0, |state| {
            state.begin_node_export_with_text_budget(
                NodeExportRequest {
                    node_id: id,
                    scale,
                    format,
                    quality,
                    contents_only: contents_only != 0,
                    time_s,
                },
                text_working_bytes as usize,
            )
        })
    })
}

/// Copy the bounded selected IDs before the addressed job retains its scene revision.
#[no_mangle]
pub extern "C" fn export_selection(
    ids_ptr: *const u32,
    ids_len: u32,
    scale: f32,
    format: u32,
    quality: u32,
    contents_only: u32,
    text_working_bytes: u32,
    left: i32,
    top: i32,
    width: i32,
    height: i32,
) -> u32 {
    if ids_ptr.is_null()
        || ids_ptr.align_offset(std::mem::align_of::<u32>()) != 0
        || ids_len == 0
        || ids_len as usize > MAX_SELECTION_EXPORT_ROOTS
    {
        return 0;
    }
    // The synchronous FFI caller owns this bounded input for this call only.
    let node_ids = unsafe { std::slice::from_raw_parts(ids_ptr, ids_len as usize) }.to_vec();
    with_state_mut(|state| {
        state.map_or(0, |state| {
            state.begin_selection_export_with_text_budget(
                SelectionExportRequest {
                    node_ids,
                    scale,
                    format,
                    quality,
                    contents_only: contents_only != 0,
                    preview_window: (width != 0 || height != 0)
                        .then_some([left, top, width, height]),
                },
                text_working_bytes as usize,
            )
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
    text_working_bytes: u32,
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
    with_state_mut(|state| {
        state.map_or(0, |state| {
            state.begin_region_export_with_text_budget(
                request,
                RegionExportFormat::Jpeg,
                text_working_bytes as usize,
            )
        })
    })
}

#[no_mangle]
pub extern "C" fn export_region_png(
    viewport_x: f32,
    viewport_y: f32,
    scale: f32,
    width: f32,
    height: f32,
    dpr: f32,
    text_working_bytes: u32,
) -> u32 {
    let request = RegionExportRequest {
        viewport_x,
        viewport_y,
        scale,
        width,
        height,
        dpr,
        background_rgb: 0,
    };
    with_state_mut(|state| {
        state.map_or(0, |state| {
            state.begin_region_export_with_text_budget(
                request,
                RegionExportFormat::TransparentPng,
                text_working_bytes as usize,
            )
        })
    })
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
    with_state_mut(|state| {
        RasterExportStatus::from(
            state.map_or(ExportStatus::Unknown, |state| state.export_status(id)),
        )
        .code()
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
    let artifact =
        with_state_mut(
            |state| match state.and_then(|state| state.take_export_outcome(id)) {
                Some(ExportOutcome::Completed(artifact)) => Some(artifact),
                _ => None,
            },
        );
    let (bytes, geometry, report) = artifact.map_or((Vec::new(), None, Vec::new()), |artifact| {
        let report = artifact.report().to_json().into_bytes();
        (artifact.bytes, artifact.node_geometry, report)
    });
    unsafe {
        EXPORT_BUF = bytes;
        EXPORT_GEOMETRY = geometry;
        EXPORT_REPORT_BUF = report;
    };
    unsafe { (*(&raw const EXPORT_BUF)).as_ptr() }
}

/// Metadata belongs to the bytes from the immediately preceding addressed take.
#[no_mangle]
pub extern "C" fn export_take_geometry() -> *const i32 {
    unsafe {
        (*&raw const EXPORT_GEOMETRY)
            .as_ref()
            .map_or(std::ptr::null(), |geometry| geometry.as_ptr())
    }
}

#[no_mangle]
pub extern "C" fn export_take_len() -> usize {
    unsafe { (*&raw const EXPORT_BUF).len() }
}

#[no_mangle]
pub extern "C" fn export_node_pdf(id: u32, contents_only: u32) -> *const u8 {
    let (bytes, report, status) = with_state_detached(|state| {
        let Some(state) = state else {
            return (
                Vec::new(),
                String::from("[]"),
                i32::from(PdfTerminalStatus::Failed.code()),
            );
        };
        match state.export_node_pdf(id, contents_only != 0) {
            Ok((bytes, report)) => (
                bytes,
                report.to_json(),
                i32::from(PdfTerminalStatus::Completed.code()),
            ),
            Err(failure) => (
                Vec::new(),
                failure.report.to_json(),
                i32::from(PdfTerminalStatus::for_error(failure.error).code()),
            ),
        }
    });
    // The report is published beside the bytes, for the same call. A degradation
    // the emitter recorded and the host dropped is a silent export with extra
    // steps: the never-silent contract is only true if the record leaves here.
    unsafe { EXPORT_NODE_PDF_BUF = bytes };
    unsafe { EXPORT_REPORT_BUF = report.into_bytes() };
    unsafe { EXPORT_NODE_PDF_STATUS = status };
    unsafe { (*(&raw const EXPORT_NODE_PDF_BUF)).as_ptr() }
}

/// Begin the persistent PDF job used by the browser transport. The legacy
/// synchronous entry above remains ABI-compatible for embedders that have not
/// adopted the queue yet; product code uses this addressed lifecycle.
#[no_mangle]
pub extern "C" fn export_node_pdf_begin(id: u32, contents_only: u32) -> u32 {
    with_state_mut(|state| {
        state.map_or(0, |state| {
            state.begin_node_pdf_export(id, contents_only != 0)
        })
    })
}

#[no_mangle]
pub extern "C" fn export_node_pdf_job_status(id: u32) -> i32 {
    with_state_mut(|state| {
        let Some(state) = state else {
            return 0;
        };
        match state.pdf_export_status(id) {
            ExportStatus::Unknown => 0,
            ExportStatus::Queued => 1,
            ExportStatus::Active => 2,
            ExportStatus::Completed => i32::from(PdfTerminalStatus::Completed.code()),
            ExportStatus::ResourceLimit => i32::from(PdfTerminalStatus::SceneLimit.code()),
            ExportStatus::ResourceBytes | ExportStatus::FileTooLarge => {
                i32::from(PdfTerminalStatus::ByteLimit.code())
            }
            ExportStatus::SceneCycle => i32::from(PdfTerminalStatus::SceneCycle.code()),
            ExportStatus::Rejected | ExportStatus::Cancelled | ExportStatus::Failed => {
                i32::from(PdfTerminalStatus::Failed.code())
            }
        }
    })
}

#[no_mangle]
pub extern "C" fn export_node_pdf_take(id: u32) -> *const u8 {
    let outcome = with_state_mut(|state| state.and_then(|state| state.take_pdf_export_outcome(id)));
    let (bytes, report, status) = match outcome {
        Some(Ok((bytes, report))) => (
            bytes,
            report.to_json(),
            i32::from(PdfTerminalStatus::Completed.code()),
        ),
        Some(Err(failure)) => (
            Vec::new(),
            failure.report.to_json(),
            i32::from(PdfTerminalStatus::for_error(failure.error).code()),
        ),
        None => (Vec::new(), String::from("[]"), 0),
    };
    unsafe { EXPORT_NODE_PDF_BUF = bytes };
    unsafe { EXPORT_REPORT_BUF = report.into_bytes() };
    unsafe { EXPORT_NODE_PDF_STATUS = status };
    unsafe { (*(&raw const EXPORT_NODE_PDF_BUF)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn export_node_pdf_cancel(id: u32) {
    with_state_mut(|state| {
        if let Some(state) = state {
            state.cancel_pdf_export(id);
        }
    });
}

/// Terminal status for the LAST synchronous `export_node_pdf` call. Uses the
/// shared [`PdfTerminalStatus`] protocol (whose ordinary terminal codes align
/// with `export_status`, plus the PDF byte-limit code) so the JS adapter cannot
/// silently collapse a bounded failure into an empty-buffer error.
#[no_mangle]
pub extern "C" fn export_node_pdf_status() -> i32 {
    unsafe { EXPORT_NODE_PDF_STATUS }
}

/// The JSON report for the immediately preceding raster/PDF take or synchronous PDF export.
/// Legacy getter names are retained for the shipped WASM ABI.
#[no_mangle]
pub extern "C" fn export_node_pdf_report() -> *const u8 {
    unsafe { (*(&raw const EXPORT_REPORT_BUF)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn export_node_pdf_report_len() -> usize {
    unsafe { (*&raw const EXPORT_REPORT_BUF).len() }
}

#[no_mangle]
pub extern "C" fn export_node_pdf_len() -> usize {
    unsafe { (*&raw const EXPORT_NODE_PDF_BUF).len() }
}
