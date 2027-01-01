use crate::scene::modifiers::Modifiers;
use crate::scene::versioned::ScenePin;

pub type ExportRequestId = u32;

/// Text-layout working memory one raster export admits unless its caller asks
/// for another budget: every constructed paragraph is charged a conservative
/// allowance (see `text_layout_working_bytes`), so this admits ~500
/// paragraphs; sized for the editor's interactive exports.
pub const DEFAULT_EXPORT_TEXT_WORKING_BYTES: usize = 32 * 1024 * 1024;
/// The most text-layout working memory any caller may ask one export to admit.
pub const MAX_EXPORT_TEXT_WORKING_BYTES: usize = 512 * 1024 * 1024;

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_export_text_budget(requested: u64, fallback: u64, minimum: u64, maximum: u64)
        -> u64;
}

/// The text budget an export runs with: `0` asks for the default; anything
/// else is clamped to `1 MiB ..= MAX_EXPORT_TEXT_WORKING_BYTES`.
#[cfg(feature = "blood")]
pub fn export_text_working_bytes(requested: usize) -> usize {
    crate::blood::checked(|| unsafe {
        crystal_export_text_budget(
            requested as u64,
            DEFAULT_EXPORT_TEXT_WORKING_BYTES as u64,
            1024 * 1024,
            MAX_EXPORT_TEXT_WORKING_BYTES as u64,
        )
    }) as usize
}

#[cfg(not(feature = "blood"))]
pub fn export_text_working_bytes(requested: usize) -> usize {
    if requested == 0 {
        DEFAULT_EXPORT_TEXT_WORKING_BYTES
    } else {
        requested.clamp(1024 * 1024, MAX_EXPORT_TEXT_WORKING_BYTES)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct NodeExportRequest {
    pub node_id: u32,
    pub scale: f32,
    pub format: u32,
    pub quality: u32,
    pub contents_only: bool,
    /// The program time, in seconds, every program of the export draws at
    /// (`0.0` = the ordinary still export; a video frame names its own). It
    /// must be finite and non-negative, else the request is `Rejected`.
    pub time_s: f32,
}

/// One raster job paints these non-nested subtrees in the supplied back-to-front order.
#[derive(Clone, Debug, PartialEq)]
pub struct SelectionExportRequest {
    pub node_ids: Vec<u32>,
    pub scale: f32,
    pub format: u32,
    pub quality: u32,
    pub contents_only: bool,
    /// Optional final device window for a fitted preview. File exports never supply it.
    pub preview_window: Option<[i32; 4]>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ExportRequest {
    Node(NodeExportRequest),
    Selection(SelectionExportRequest),
    Region(super::RegionExportRequest, super::RegionExportFormat),
}

impl From<NodeExportRequest> for ExportRequest {
    fn from(request: NodeExportRequest) -> Self {
        Self::Node(request)
    }
}

pub(super) struct AcceptedExport {
    pub id: ExportRequestId,
    pub request: ExportRequest,
    pub pin: ScenePin,
    pub modifiers: Modifiers,
    /// Text-layout working memory the job may admit (`export_text_working_bytes`).
    pub text_working_bytes: usize,
    /// The program definitions registered when the export was accepted: what
    /// it draws however long it waits or runs (`ProgramStore::pinned`).
    pub programs: crate::render::programs::ProgramStore,
}

impl AcceptedExport {
    pub(super) fn new(request: ExportRequest, pin: ScenePin, modifiers: Modifiers) -> Self {
        Self {
            id: 0,
            request,
            pin,
            modifiers,
            text_working_bytes: DEFAULT_EXPORT_TEXT_WORKING_BYTES,
            programs: crate::render::programs::ProgramStore::default(),
        }
    }
}
