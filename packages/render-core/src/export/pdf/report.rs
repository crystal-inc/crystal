//! The vector-PDF emit's outcome vocabulary: the HARD `PdfExportError` (a failure
//! that aborts the whole export) and the never-silent degradation record
//! (`DegradationCode` + `DegradationStatus` + `Degradation` + `ExportReport`) that
//! logs every lossy-but-representable conversion in emit order.

/// A HARD, typed failure of a PDF export. The vector-PDF policy is never-silent:
/// content the emitter cannot faithfully vectorize surfaces here (or as an
/// `ExportReport` degradation for the lossy-but-representable cases), never a
/// blank page or a dropped node.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PdfExportError {
    /// The requested export root id is not in the scene mirror.
    UnknownNode,
    /// The export root is hidden (`visible == false`) — there is nothing to
    /// render; emitting a blank PDF would be a silent no-op.
    HiddenRoot,
    /// The export bounds are degenerate (≤ 0 in either axis) — no page to draw.
    EmptyBounds,
    /// The scene mirror contains a parent/child cycle. Emitting any bytes would
    /// risk a partial or repeated document, so the whole export is rejected.
    SceneCycle,
    /// The scene walk exceeded its cumulative work budget. The whole export is
    /// rejected rather than returning a silently truncated PDF.
    SceneWalkLimit,
    /// The PDF export's checked byte budget was exceeded. The whole export is
    /// rejected before publishing bytes rather than returning a partial document.
    ResourceBytes,
    /// The subtree carries content the vector policy cannot represent
    /// (reserved for future animated / dynamic / video / custom kinds — always a
    /// hard error, never a silent skip).
    Unsupported(&'static str),
    /// krilla failed to serialize the document.
    Serialization,
}

/// Stable terminal-status protocol shared by the native and WASM PDF adapters.
/// Keep the numeric representation pinned to the TypeScript decoder through
/// `pdf_terminal_status_consistency.rs`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum PdfTerminalStatus {
    Completed = 3,
    Failed = 6,
    SceneLimit = 7,
    SceneCycle = 8,
    ByteLimit = 9,
}

impl PdfTerminalStatus {
    pub const fn for_error(error: PdfExportError) -> Self {
        match error {
            PdfExportError::SceneWalkLimit => Self::SceneLimit,
            PdfExportError::SceneCycle => Self::SceneCycle,
            PdfExportError::ResourceBytes => Self::ByteLimit,
            PdfExportError::UnknownNode
            | PdfExportError::HiddenRoot
            | PdfExportError::EmptyBounds
            | PdfExportError::Unsupported(_)
            | PdfExportError::Serialization => Self::Failed,
        }
    }

    pub const fn code(self) -> u8 {
        self as u8
    }
}

/// A hard PDF failure together with every degradation observed before the
/// export aborted. Hosts publish this report even though no partial PDF bytes
/// are ever returned.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PdfExportFailure {
    pub error: PdfExportError,
    pub report: ExportReport,
}

impl PdfExportFailure {
    pub fn new(error: PdfExportError, report: ExportReport) -> Self {
        Self { error, report }
    }
}

impl From<PdfExportError> for PdfExportFailure {
    fn from(error: PdfExportError) -> Self {
        Self::new(error, ExportReport::default())
    }
}

/// A single lossy-but-representable degradation recorded during a PDF emit. Each
/// carries a stable kebab-case `code` (mirrored to the TS `ExportReport` in Task
/// 5.6) plus the offending node id.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DegradationCode {
    /// An angular (sweep) gradient fill/stroke was flattened to a representative
    /// solid — krilla has no sweep shading in this emitter's v1 policy.
    AngularGradientFlattened,
    /// A diamond gradient fill/stroke was flattened to a representative solid.
    DiamondGradientFlattened,
    /// A gradient carried an explicit authored 2×3 transform; the emit used the
    /// axis-aligned (angle/center/radius) geometry instead.
    GradientTransformApproximated,
    /// A stroke's inside/outside alignment was approximated by a centered stroke
    /// (PDF strokes are always centered on the path).
    StrokeAlignmentApproximated,
    /// A stroke used a gradient paint; it was flattened to a representative solid.
    StrokeGradientFlattened,
    /// An image node's asset bytes could not be resolved — the image was skipped.
    ImageAssetMissing,
    /// The asset exists, but its checked PDF working-set reservation was rejected.
    /// The image is omitted without falsely claiming that its bytes were missing.
    ImageBudgetRejected,
    /// A component instance was not vectorized (instance/variant expansion is a
    /// follow-up); its body was skipped.
    InstanceNotVectorized,
    /// A component instance was preserved as a successfully baked raster island.
    InstanceRasterized,
    /// A text node had no laid-out layout available, so its glyphs could not be
    /// embedded — the caller must provide the subtree's text layout. (Wire code
    /// kept stable across the 5.3 outline → 5.4 embedded-font upgrade.)
    TextOutlinesDeferred,
    /// Some glyphs in a run had no mapping/outline (a `.notdef`) and were skipped
    /// rather than embedded as a tofu box.
    UnconvertedGlyphs,
    /// A node carried a visible, non-vector-representable EFFECT (drop/inner
    /// shadow, layer blur), so its SMALLEST safe subtree was raster-isolated and
    /// embedded as a PDF image — resolution-dependent, but never dropped. The
    /// island includes the effect's painted reach; the subtree is emitted ONCE as
    /// that image (its descendants are NOT also vector-emitted). Status:
    /// `Rasterized`.
    EffectRasterized,
    /// A raster-required effect could not produce an island (missing rasterizer,
    /// degenerate/over-cap bounds, or allocation/readback failure). The node and
    /// descendants fall back to ordinary vector emission; only the unsupported
    /// effect is omitted. Status: `Omitted`.
    EffectRasterizationFailed,
    /// A node carried a visible `backgroundBlur` (backdrop) effect. A backdrop
    /// samples the composited screen content BENEATH the node, which a minimal
    /// subtree bake can't faithfully capture. The node's body IS emitted as
    /// ordinary vector content; only the frosting is lost, and it is reported
    /// here rather than faked or dropped in silence. Status: `Omitted`.
    BackdropUnsupported,
    /// PDF has no exact representation for the authored blend (currently the
    /// additive/subtractive linear modes), so ordinary source-over is used.
    BlendModeUnsupported,
}

/// What became of a lossy conversion — the disposition a consumer/UI reads to tell
/// "the content survived (as a raster or a vector approximation)" from "it was
/// dropped". Never-silent means every [`Degradation`] carries one of these; nothing
/// is dropped without a record.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DegradationStatus {
    /// Preserved, but re-expressed as an embedded RASTER image (resolution-
    /// dependent) instead of vector operators — the effect-isolation path.
    Rasterized,
    /// Preserved as a lossy-but-still-VECTOR approximation (a flattened gradient, a
    /// centered stroke standing in for inside/outside alignment, …).
    Approximated,
    /// Could not be represented and was OMITTED from the PDF — recorded here, never
    /// silently dropped.
    Omitted,
}

impl DegradationStatus {
    /// The stable wire form, so a consumer can tell a lossy-but-present
    /// conversion from a dropped one without a table of every code.
    pub fn code(self) -> &'static str {
        match self {
            DegradationStatus::Rasterized => "rasterized",
            DegradationStatus::Approximated => "approximated",
            DegradationStatus::Omitted => "omitted",
        }
    }
}

impl DegradationCode {
    /// The stable wire code, shared with the TS `ExportReport` shape (Task 5.6).
    pub fn code(self) -> &'static str {
        match self {
            DegradationCode::AngularGradientFlattened => "angular-gradient-flattened",
            DegradationCode::DiamondGradientFlattened => "diamond-gradient-flattened",
            DegradationCode::GradientTransformApproximated => "gradient-transform-approximated",
            DegradationCode::StrokeAlignmentApproximated => "stroke-alignment-approximated",
            DegradationCode::StrokeGradientFlattened => "stroke-gradient-flattened",
            DegradationCode::ImageAssetMissing => "image-asset-missing",
            DegradationCode::ImageBudgetRejected => "image-budget-rejected",
            DegradationCode::InstanceNotVectorized => "instance-not-vectorized",
            DegradationCode::InstanceRasterized => "instance-rasterized",
            DegradationCode::TextOutlinesDeferred => "text-outlines-deferred",
            DegradationCode::UnconvertedGlyphs => "unconverted-glyphs",
            DegradationCode::EffectRasterized => "effect-rasterized",
            DegradationCode::EffectRasterizationFailed => "effect-rasterization-failed",
            DegradationCode::BackdropUnsupported => "backdrop-unsupported",
            DegradationCode::BlendModeUnsupported => "blend-mode-unsupported",
        }
    }

    /// The disposition of this degradation — whether the content survived (as a
    /// raster or a vector approximation) or was omitted. Single-sourced here so the
    /// never-silent contract stays legible per code.
    pub fn status(self) -> DegradationStatus {
        match self {
            DegradationCode::EffectRasterized | DegradationCode::InstanceRasterized => {
                DegradationStatus::Rasterized
            }
            DegradationCode::AngularGradientFlattened
            | DegradationCode::DiamondGradientFlattened
            | DegradationCode::GradientTransformApproximated
            | DegradationCode::StrokeAlignmentApproximated
            | DegradationCode::StrokeGradientFlattened => DegradationStatus::Approximated,
            DegradationCode::BlendModeUnsupported => DegradationStatus::Approximated,
            DegradationCode::ImageAssetMissing
            | DegradationCode::ImageBudgetRejected
            | DegradationCode::EffectRasterizationFailed
            | DegradationCode::InstanceNotVectorized
            | DegradationCode::TextOutlinesDeferred
            | DegradationCode::UnconvertedGlyphs
            | DegradationCode::BackdropUnsupported => DegradationStatus::Omitted,
        }
    }
}

/// One recorded degradation: a stable code + the node it happened on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Degradation {
    pub code: DegradationCode,
    pub node: u32,
}

/// The non-fatal outcome of a PDF emit: every lossy conversion, in emit order.
/// An empty report is a lossless export.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ExportReport {
    pub degradations: Vec<Degradation>,
}

impl ExportReport {
    pub(super) fn note(&mut self, code: DegradationCode, node: u32) {
        self.degradations.push(Degradation { code, node });
    }

    /// Whether any recorded degradation carries `code` (test/UI convenience).
    pub fn has(&self, code: DegradationCode) -> bool {
        self.degradations.iter().any(|d| d.code == code)
    }

    /// The report as a JSON array, in emit order, for the hosts to hand back to
    /// the caller that asked for the export.
    ///
    /// JSON rather than a packed layout: an export is a rare, user-initiated
    /// action, so there is nothing to win by making the reader hold a copy of
    /// the code table — and a stable kebab-case string is the one thing both
    /// sides already agree on. Written by hand for the same reason the scene
    /// dump is: the crate carries no serializer, and this shape is four fields
    /// wide.
    ///
    /// Never-silent only means something if the record LEAVES the renderer. A
    /// degradation noted here and dropped at the host boundary is a silent
    /// export with extra steps.
    pub fn to_json(&self) -> String {
        let mut out = String::from("[");
        for (index, degradation) in self.degradations.iter().enumerate() {
            if index > 0 {
                out.push(',');
            }
            out.push_str("{\"code\":\"");
            out.push_str(degradation.code.code());
            out.push_str("\",\"status\":\"");
            out.push_str(degradation.code.status().code());
            out.push_str("\",\"node\":");
            out.push_str(&degradation.node.to_string());
            out.push('}');
        }
        out.push(']');
        out
    }
}
