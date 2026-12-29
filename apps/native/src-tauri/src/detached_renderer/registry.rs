use std::collections::{HashMap, HashSet};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, Weak};

use render_core::native_api::{
    PdfExportOutcome, RenderHost, RenderHostCancellation, RenderSettleError, RenderSettleEvidence,
    RenderSettleStatus,
};

pub(crate) const MAX_DETACHED_RENDER_SESSIONS: usize = 4;
/// render-core's raster export format codes a detached node export accepts.
const RASTER_FORMAT_PNG: u32 = 0;
const RASTER_FORMAT_JPG: u32 = 1;
/// A viewport's WORLD size, which is not a surface: the surface it is drawn on
/// is `ceil(world * scale)` device pixels, held to the surface limits by
/// `validate_resize`. A tall page is drawn at a smaller scale, not refused.
/// Mirrors `viewportWorldDimension` in the shared wire fixture.
const MAX_VIEWPORT_WORLD_DIMENSION: f32 = 1_048_576.0;
/// One program definition's registration payload. Generous over what
/// render-core's store accepts (two 16 KiB sources and 16 named knobs), so the
/// store stays the one place a definition's CONTENT is refused; this only
/// bounds what a session may copy before reaching it.
pub(crate) const MAX_PROGRAM_DEFINITION_BYTES: usize = 64 * 1024;
/// The longest refusal reason a session reports for one program, in chars.
pub(crate) const MAX_PROGRAM_REFUSAL_REASON_CHARS: usize = 500;

/// What render-core did with one program definition. A refused definition is
/// not a session failure: its usages draw nothing, and the reason is reported
/// so the look can say why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ProgramRegistration {
    Registered,
    Refused { reason: String },
}

#[derive(Debug, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ProgramRenderMessage {
    pub wire_id: u32,
    pub message: String,
}

#[derive(Debug)]
pub(crate) struct DetachedRasterExport {
    pub artifact: render_core::render::engine::RasterExportArtifact,
    pub program_diagnostics: Vec<ProgramRenderMessage>,
}

fn export_with_diagnostics(
    artifact: render_core::render::engine::RasterExportArtifact,
    bytes: &[u8],
) -> Result<DetachedRasterExport, String> {
    if bytes.len() > 64 * 1024 {
        return Err(INVALID_PAYLOAD.to_owned());
    }
    let mut messages: Vec<ProgramRenderMessage> =
        serde_json::from_slice(bytes).map_err(|_| INVALID_PAYLOAD.to_owned())?;
    if messages.len() > 64 {
        return Err(INVALID_PAYLOAD.to_owned());
    }
    for entry in &mut messages {
        entry.message = entry
            .message
            .chars()
            .take(MAX_PROGRAM_REFUSAL_REASON_CHARS)
            .collect();
    }
    Ok(DetachedRasterExport {
        artifact,
        program_diagnostics: messages,
    })
}

#[cfg(test)]
mod program_diagnostic_tests {
    use super::*;

    fn artifact() -> render_core::render::engine::RasterExportArtifact {
        render_core::render::engine::RasterExportArtifact {
            bytes: vec![1],
            node_geometry: Some([0, 0, 1, 1]),
            effects_omitted: Vec::new(),
            images_omitted: Vec::new(),
        }
    }

    #[test]
    fn painter_messages_are_bounded_before_crossing_the_detached_wire() {
        let payload = serde_json::to_vec(&vec![ProgramRenderMessage {
            wire_id: 7,
            message: "x".repeat(1_000),
        }])
        .unwrap();
        let result = export_with_diagnostics(artifact(), &payload).unwrap();
        assert_eq!(result.program_diagnostics[0].message.len(), 500);
        let payload = serde_json::to_vec(
            &(0..65)
                .map(|wire_id| ProgramRenderMessage {
                    wire_id,
                    message: "warning".to_owned(),
                })
                .collect::<Vec<_>>(),
        )
        .unwrap();
        assert!(export_with_diagnostics(artifact(), &payload).is_err());
        assert!(export_with_diagnostics(artifact(), b"invalid JSON").is_err());
    }
}

/// The reason render-core's store recorded for `wire_id`, from its diagnostics
/// JSON (`[{"wireId":n,"message":"…"}]`): the latest entry for that wire id,
/// bounded, or a generic reason when the store recorded none.
pub(crate) fn program_refusal_reason(diagnostics: &[u8], wire_id: Option<u32>) -> String {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Diagnostic {
        wire_id: u32,
        message: String,
    }
    let message = serde_json::from_slice::<Vec<Diagnostic>>(diagnostics)
        .ok()
        .and_then(|entries| {
            entries
                .into_iter()
                .rev()
                .find(|entry| Some(entry.wire_id) == wire_id)
                .map(|entry| entry.message)
        })
        .filter(|message| !message.trim().is_empty())
        .unwrap_or_else(|| "render-core refused the definition".to_owned());
    message
        .chars()
        .take(MAX_PROGRAM_REFUSAL_REASON_CHARS)
        .collect()
}

pub(crate) const SESSION_CAP: &str = "detached-renderer: session-cap";
pub(crate) const SHUTDOWN: &str = "detached-renderer: shutdown";
pub(crate) const UNKNOWN_SESSION: &str = "detached-renderer: unknown-session";
pub(crate) const INVALID_PAYLOAD: &str = "detached-renderer: invalid-payload";
pub(crate) const HOST_DEAD: &str = "detached-renderer: host-dead";
pub(crate) const CANCELLED: &str = "detached-renderer: cancelled";
pub(crate) const BACKGROUND_UNREADY: &str = "detached-renderer: background-unready";
pub(crate) const INVALID_DRIVE_POLICY: &str = "detached-renderer: invalid-drive-policy";
pub(crate) const RESOURCE_BUSY: &str = "detached-renderer: resource-busy";
pub(crate) const LIMIT: &str = "detached-renderer: limit";
pub(crate) const LOCAL_ALLOCATION: &str = "detached-renderer: local-allocation";

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub(crate) trait DetachedHostCancellation: Clone + Send + Sync + 'static {
    fn request_cancel(&self);
    fn wait_until_quiescent(&self);
}

pub(crate) trait DetachedHost: Send + 'static {
    type Cancellation: DetachedHostCancellation;

    fn cancellation_handle(&self) -> Self::Cancellation;
    fn register_font(
        &self,
        family_id: u32,
        face_id: u32,
        bytes: Vec<u8>,
        weight: u32,
        style: u8,
        flags: u8,
    ) -> Result<(), String>;
    fn register_asset_rgba(
        &self,
        id: u32,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
    ) -> Result<(), String>;
    /// Register one program definition (already decoded by admission). A
    /// definition the store refuses is not an error: it answers `Refused`.
    fn register_program(&self, bytes: Vec<u8>) -> Result<ProgramRegistration, String>;
    fn take_program_diagnostics(&self) -> Result<Vec<u8>, String>;
    fn resize_surface(&self, width: i32, height: i32) -> Result<i32, String>;
    #[allow(clippy::too_many_arguments)]
    fn set_viewport(
        &self,
        x: f32,
        y: f32,
        scale: f32,
        width: f32,
        height: f32,
        dpr: f32,
    ) -> Result<(), String>;
    fn set_background(&self, bg_color: u32, dot_color: u32, pattern: u32) -> Result<(), String>;
    fn apply_deltas(&self, bytes: Vec<u8>) -> Result<i32, String>;
    fn geometry(
        &self,
        id: u32,
        scale: f32,
        contents_only: bool,
    ) -> Result<Option<[i32; 4]>, String>;
    fn wait_until_full(
        &self,
        max_frames: u32,
        max_wall_time_ms: f64,
    ) -> Result<RenderSettleEvidence, String>;
    fn export_node(
        &self,
        id: u32,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
    ) -> Result<render_core::render::engine::RasterExportArtifact, String>;
    fn export_selection(
        &self,
        node_ids: Vec<u32>,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
        preview_window: Option<[i32; 4]>,
    ) -> Result<render_core::render::engine::RasterExportArtifact, String>;
    /// The node's vector PDF, or the renderer's typed terminal failure.
    fn export_node_pdf(&self, id: u32, contents_only: bool) -> Result<PdfExportOutcome, String>;
    fn shutdown(&mut self);
}

impl DetachedHostCancellation for RenderHostCancellation {
    fn request_cancel(&self) {
        RenderHostCancellation::request_cancel(self);
    }

    fn wait_until_quiescent(&self) {
        RenderHostCancellation::wait_until_quiescent(self);
    }
}

fn host_dead<T>(result: Result<T, render_core::native_api::HostDead>) -> Result<T, String> {
    result.map_err(|_| HOST_DEAD.to_owned())
}

fn settle_error(error: RenderSettleError) -> String {
    match error {
        RenderSettleError::InvalidBudget => INVALID_PAYLOAD,
        RenderSettleError::BackgroundUnready => BACKGROUND_UNREADY,
        RenderSettleError::Cancelled => CANCELLED,
        RenderSettleError::HostDead => HOST_DEAD,
        RenderSettleError::WrongDrivePolicy => INVALID_DRIVE_POLICY,
    }
    .to_owned()
}

impl DetachedHost for RenderHost {
    type Cancellation = RenderHostCancellation;

    fn cancellation_handle(&self) -> Self::Cancellation {
        RenderHost::cancellation_handle(self)
    }

    fn take_program_diagnostics(&self) -> Result<Vec<u8>, String> {
        host_dead(RenderHost::take_program_diagnostics(self))
    }

    fn register_font(
        &self,
        family_id: u32,
        face_id: u32,
        bytes: Vec<u8>,
        weight: u32,
        style: u8,
        flags: u8,
    ) -> Result<(), String> {
        host_dead(RenderHost::register_font(
            self, family_id, face_id, bytes, weight, style, flags,
        ))
    }

    fn register_asset_rgba(
        &self,
        id: u32,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
    ) -> Result<(), String> {
        host_dead(RenderHost::register_asset_rgba(
            self, id, rgba, width, height,
        ))
    }

    fn register_program(&self, bytes: Vec<u8>) -> Result<ProgramRegistration, String> {
        let wire_id = render_core::render::programs::program_definition_wire_id(&bytes);
        let status = host_dead(RenderHost::register_program(self, bytes))?;
        if status == render_core::render::programs::REGISTER_PROGRAM_OK {
            return Ok(ProgramRegistration::Registered);
        }
        // The store recorded why; this session's host is its own, so draining
        // its diagnostics takes nothing from another reader.
        let diagnostics = host_dead(RenderHost::take_program_diagnostics(self))?;
        Ok(ProgramRegistration::Refused {
            reason: program_refusal_reason(&diagnostics, wire_id),
        })
    }

    fn resize_surface(&self, width: i32, height: i32) -> Result<i32, String> {
        host_dead(RenderHost::resize_surface(self, width, height))
    }

    fn set_viewport(
        &self,
        x: f32,
        y: f32,
        scale: f32,
        width: f32,
        height: f32,
        dpr: f32,
    ) -> Result<(), String> {
        host_dead(RenderHost::set_viewport(
            self, x, y, scale, width, height, dpr,
        ))
    }

    fn set_background(&self, bg_color: u32, dot_color: u32, pattern: u32) -> Result<(), String> {
        host_dead(RenderHost::set_background(
            self, bg_color, dot_color, pattern,
        ))
    }

    fn apply_deltas(&self, bytes: Vec<u8>) -> Result<i32, String> {
        host_dead(RenderHost::apply_deltas(self, bytes))
    }

    fn geometry(
        &self,
        id: u32,
        scale: f32,
        contents_only: bool,
    ) -> Result<Option<[i32; 4]>, String> {
        host_dead(RenderHost::node_export_geometry(
            self,
            id,
            scale,
            contents_only,
        ))
    }

    fn wait_until_full(
        &self,
        max_frames: u32,
        max_wall_time_ms: f64,
    ) -> Result<RenderSettleEvidence, String> {
        RenderHost::wait_until_full(self, max_frames, max_wall_time_ms).map_err(settle_error)
    }

    fn export_node(
        &self,
        id: u32,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
    ) -> Result<render_core::render::engine::RasterExportArtifact, String> {
        host_dead(RenderHost::export_node_artifact(
            self,
            render_core::render::engine::NodeExportRequest {
                node_id: id,
                scale,
                format,
                quality,
                contents_only,
                time_s: 0.0,
            },
        ))?
        .ok_or_else(|| "detached-renderer: export-failed".to_owned())
    }

    fn export_selection(
        &self,
        node_ids: Vec<u32>,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
        preview_window: Option<[i32; 4]>,
    ) -> Result<render_core::render::engine::RasterExportArtifact, String> {
        host_dead(RenderHost::export_selection_artifact(
            self,
            render_core::render::engine::SelectionExportRequest {
                node_ids,
                scale,
                format,
                quality,
                contents_only,
                preview_window,
            },
        ))?
        .ok_or_else(|| "detached-renderer: export-failed".to_owned())
    }

    fn export_node_pdf(&self, id: u32, contents_only: bool) -> Result<PdfExportOutcome, String> {
        host_dead(RenderHost::export_node_pdf(self, id, contents_only))
    }

    fn shutdown(&mut self) {
        RenderHost::shutdown(self);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SessionPhase {
    Created,
    ResourcesSealed,
    Applied,
    Full,
    Exhausted,
    Closing,
}

#[derive(Debug, Clone)]
enum PendingResource {
    Font { id: u32, bytes: usize },
    Asset { id: u32, pixels: u64 },
    Program { id: u32, bytes: usize },
}

#[derive(Debug, Clone, Copy)]
struct ViewportState {
    scale: f32,
    contents_only: Option<bool>,
}

#[derive(Debug)]
pub(crate) struct SessionState {
    pub phase: SessionPhase,
    next_operation_token: u64,
    active_operation: Option<u64>,
    provisional_resources: HashMap<u64, PendingResource>,
    pub entry_count: usize,
    pub font_bytes: usize,
    pub decoded_pixels: u64,
    font_ids: HashSet<u32>,
    asset_ids: HashSet<u32>,
    program_ids: HashSet<u32>,
    pub resized_device_size: Option<(u32, u32)>,
    viewport: Option<ViewportState>,
    pub background_set: bool,
}

impl Default for SessionState {
    fn default() -> Self {
        Self {
            phase: SessionPhase::Created,
            next_operation_token: 1,
            active_operation: None,
            provisional_resources: HashMap::new(),
            entry_count: 0,
            font_bytes: 0,
            decoded_pixels: 0,
            font_ids: HashSet::new(),
            asset_ids: HashSet::new(),
            program_ids: HashSet::new(),
            resized_device_size: None,
            viewport: None,
            background_set: false,
        }
    }
}

pub(crate) struct DetachedSession<H: DetachedHost> {
    pub state: Mutex<SessionState>,
    host: Mutex<Option<H>>,
    cancellation: H::Cancellation,
}

pub(crate) struct PreparedResourceRegistration<H: DetachedHost> {
    session: Arc<DetachedSession<H>>,
    token: u64,
    metadata: PreparedResourceMetadata,
    armed: bool,
    host_attempted: bool,
}

pub(crate) struct PreparedApply<H: DetachedHost> {
    session: Arc<DetachedSession<H>>,
    token: u64,
    armed: bool,
    host_attempted: bool,
}

#[derive(Clone, Copy)]
enum PreparedResourceMetadata {
    Font {
        family_id: u32,
        face_id: u32,
        weight: u32,
        style: u8,
        flags: u8,
    },
    Asset {
        id: u32,
        width: u32,
        height: u32,
    },
    Program,
}

impl<H: DetachedHost> PreparedResourceRegistration<H> {
    fn mark_host_attempted(&mut self) {
        self.host_attempted = true;
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl<H: DetachedHost> Drop for PreparedResourceRegistration<H> {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        {
            let mut state = lock(&self.session.state);
            DetachedRenderSessionRegistry::<H>::rollback_resource(&mut state, self.token);
            if self.host_attempted {
                state.phase = SessionPhase::Closing;
                state.active_operation = None;
            }
        }
        if self.host_attempted {
            let _ = catch_unwind(AssertUnwindSafe(|| {
                self.session.cancellation.request_cancel()
            }));
        }
        self.armed = false;
    }
}

impl<H: DetachedHost> PreparedApply<H> {
    fn mark_host_attempted(&mut self) {
        self.host_attempted = true;
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl<H: DetachedHost> Drop for PreparedApply<H> {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        {
            let mut state = lock(&self.session.state);
            if state.active_operation == Some(self.token) {
                state.active_operation = None;
            }
            if self.host_attempted {
                state.phase = SessionPhase::Closing;
            }
        }
        if self.host_attempted {
            let _ = catch_unwind(AssertUnwindSafe(|| {
                self.session.cancellation.request_cancel()
            }));
        }
        self.armed = false;
    }
}

struct RegistryState<H: DetachedHost> {
    next_id: u64,
    creating: usize,
    destroying: usize,
    closing: bool,
    shutdown_coordinator_active: bool,
    sessions: HashMap<u64, Arc<DetachedSession<H>>>,
    late_shutdown: Vec<CleanupItem<H>>,
}

pub(crate) struct DetachedRenderSessionRegistry<H: DetachedHost> {
    state: Mutex<RegistryState<H>>,
    drained: Condvar,
    factory: Arc<dyn Fn() -> Result<H, String> + Send + Sync>,
    #[cfg(test)]
    shutdown_unwind: Mutex<Option<ShutdownCoordinatorPhase>>,
}

#[cfg(test)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ShutdownCoordinatorPhase {
    BeforeBarriers,
    BetweenBarriers,
    DuringJoin,
}

struct CreatingReservation<H: DetachedHost> {
    registry: Weak<DetachedRenderSessionRegistry<H>>,
    armed: bool,
}

impl<H: DetachedHost> CreatingReservation<H> {
    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl<H: DetachedHost> Drop for CreatingReservation<H> {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        if let Some(registry) = self.registry.upgrade() {
            let mut state = lock(&registry.state);
            state.creating = state.creating.saturating_sub(1);
            self.armed = false;
            registry.drained.notify_all();
        }
    }
}

struct DestroyingPermit<H: DetachedHost> {
    registry: Weak<DetachedRenderSessionRegistry<H>>,
    armed: bool,
}

impl<H: DetachedHost> Drop for DestroyingPermit<H> {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        if let Some(registry) = self.registry.upgrade() {
            let mut state = lock(&registry.state);
            state.destroying = state.destroying.saturating_sub(1);
            self.armed = false;
            registry.drained.notify_all();
        }
    }
}

struct CleanupItem<H: DetachedHost> {
    session: Option<Arc<DetachedSession<H>>>,
    host: Option<H>,
    permit: Option<DestroyingPermit<H>>,
    close_marked: bool,
    cancel_requested: bool,
    barrier_passed: bool,
}

impl<H: DetachedHost> CleanupItem<H> {
    fn close_mark(&mut self) {
        if self.close_marked {
            return;
        }
        if let Some(session) = &self.session {
            let mut state = lock(&session.state);
            state.phase = SessionPhase::Closing;
            state.active_operation = None;
        }
        self.close_marked = true;
    }

    fn request_cancel(&mut self) {
        if self.cancel_requested {
            return;
        }
        if let Some(session) = &self.session {
            let _ = catch_unwind(AssertUnwindSafe(|| session.cancellation.request_cancel()));
        }
        self.cancel_requested = true;
    }

    fn wait_until_quiescent(&mut self) {
        if self.barrier_passed {
            return;
        }
        if let Some(session) = &self.session {
            let _ = catch_unwind(AssertUnwindSafe(|| {
                session.cancellation.wait_until_quiescent();
            }));
        }
        self.barrier_passed = true;
    }

    fn take_host(&mut self) {
        if self.host.is_none() {
            if let Some(session) = &self.session {
                self.host = lock(&session.host).take();
            }
        }
    }

    fn join_host(&mut self) {
        self.take_host();
        if let Some(mut host) = self.host.take() {
            let _ = catch_unwind(AssertUnwindSafe(|| host.shutdown()));
        }
        self.session.take();
        self.permit.take();
    }

    fn cleanup(mut self) {
        self.close_mark();
        self.request_cancel();
        self.wait_until_quiescent();
        self.join_host();
    }
}

impl<H: DetachedHost> Drop for CleanupItem<H> {
    fn drop(&mut self) {
        self.close_mark();
        self.request_cancel();
        self.wait_until_quiescent();
        self.join_host();
    }
}

struct ShutdownCoordinator<'a, H: DetachedHost> {
    registry: &'a Arc<DetachedRenderSessionRegistry<H>>,
    items: Vec<CleanupItem<H>>,
}

impl<H: DetachedHost> Drop for ShutdownCoordinator<'_, H> {
    fn drop(&mut self) {
        for item in &mut self.items {
            item.close_mark();
        }
        for item in &mut self.items {
            item.request_cancel();
        }
        for item in &mut self.items {
            item.wait_until_quiescent();
        }
        for item in &mut self.items {
            item.join_host();
        }
        self.items.clear();
        let mut state = lock(&self.registry.state);
        state.shutdown_coordinator_active = false;
        self.registry.drained.notify_all();
    }
}

fn cleanup_item<H: DetachedHost>(
    registry: &Arc<DetachedRenderSessionRegistry<H>>,
    state: &mut RegistryState<H>,
    session: Arc<DetachedSession<H>>,
) -> CleanupItem<H> {
    let permit = DestroyingPermit {
        registry: Arc::downgrade(registry),
        armed: true,
    };
    state.destroying += 1;
    CleanupItem {
        session: Some(session),
        host: None,
        permit: Some(permit),
        close_marked: false,
        cancel_requested: false,
        barrier_passed: false,
    }
}

impl<H: DetachedHost> DetachedRenderSessionRegistry<H> {
    pub(crate) fn new(factory: impl Fn() -> Result<H, String> + Send + Sync + 'static) -> Self {
        Self {
            state: Mutex::new(RegistryState {
                next_id: 1,
                creating: 0,
                destroying: 0,
                closing: false,
                shutdown_coordinator_active: false,
                sessions: HashMap::new(),
                late_shutdown: Vec::new(),
            }),
            drained: Condvar::new(),
            factory: Arc::new(factory),
            #[cfg(test)]
            shutdown_unwind: Mutex::new(None),
        }
    }

    #[cfg(test)]
    pub(crate) fn is_closing(&self) -> bool {
        lock(&self.state).closing
    }

    #[cfg(test)]
    pub(crate) fn test_accounting(&self) -> (usize, usize, usize, u64, bool, bool, usize) {
        let state = lock(&self.state);
        (
            state.sessions.len(),
            state.creating,
            state.destroying,
            state.next_id,
            state.closing,
            state.shutdown_coordinator_active,
            state.late_shutdown.len(),
        )
    }

    #[cfg(test)]
    pub(crate) fn test_set_next_id(&self, next_id: u64) {
        lock(&self.state).next_id = next_id;
    }

    #[cfg(test)]
    pub(crate) fn test_registry_lock_available(&self) -> bool {
        self.state.try_lock().is_ok()
    }

    #[cfg(test)]
    pub(crate) fn test_poison_registry_lock(&self) {
        let _guard = lock(&self.state);
        panic!("injected registry lock poison");
    }

    #[cfg(test)]
    pub(crate) fn test_poison_session_lock(&self, id: u64) {
        let session = self.session(id).expect("session for poison test");
        let _guard = lock(&session.state);
        panic!("injected session lock poison");
    }

    #[cfg(test)]
    pub(crate) fn test_poison_host_lock(&self, id: u64) {
        let session = self.session(id).expect("session for poison test");
        let _guard = lock(&session.host);
        panic!("injected host lock poison");
    }

    #[cfg(test)]
    fn test_maybe_unwind_shutdown(&self, phase: ShutdownCoordinatorPhase) {
        let should_unwind = {
            let mut injection = lock(&self.shutdown_unwind);
            if *injection == Some(phase) {
                injection.take();
                true
            } else {
                false
            }
        };
        if should_unwind {
            panic!("injected shutdown coordinator unwind at {phase:?}");
        }
    }

    #[cfg(test)]
    pub(crate) fn test_shutdown_with_injected_unwind(
        self: &Arc<Self>,
        phase: ShutdownCoordinatorPhase,
    ) {
        *lock(&self.shutdown_unwind) = Some(phase);
        self.shutdown_all();
    }

    pub(crate) fn create_session(self: &Arc<Self>) -> Result<u64, String> {
        let (id, mut reservation) = {
            let mut state = lock(&self.state);
            if state.closing {
                return Err(SHUTDOWN.to_owned());
            }
            if state.sessions.len() + state.creating + state.destroying
                >= MAX_DETACHED_RENDER_SESSIONS
            {
                return Err(SESSION_CAP.to_owned());
            }
            let id = state.next_id;
            if id == 0 {
                return Err(SESSION_CAP.to_owned());
            }
            state.next_id = state.next_id.checked_add(1).unwrap_or(0);
            state.creating += 1;
            (
                id,
                CreatingReservation {
                    registry: Arc::downgrade(self),
                    armed: true,
                },
            )
        };

        let mut host = match catch_unwind(AssertUnwindSafe(|| (self.factory)())) {
            Ok(Ok(host)) => host,
            Ok(Err(error)) => return Err(error),
            Err(_) => return Err(HOST_DEAD.to_owned()),
        };
        let cancellation = match catch_unwind(AssertUnwindSafe(|| host.cancellation_handle())) {
            Ok(cancellation) => cancellation,
            Err(_) => {
                let _ = catch_unwind(AssertUnwindSafe(|| host.shutdown()));
                return Err(HOST_DEAD.to_owned());
            }
        };
        let session = Arc::new(DetachedSession {
            state: Mutex::new(SessionState::default()),
            host: Mutex::new(Some(host)),
            cancellation,
        });

        let mut state = lock(&self.state);
        if !state.closing {
            state.sessions.insert(id, session);
            state.creating = state.creating.saturating_sub(1);
            reservation.disarm();
            self.drained.notify_all();
            return Ok(id);
        }
        drop(state);

        {
            let mut session_state = lock(&session.state);
            session_state.phase = SessionPhase::Closing;
            session_state.active_operation = None;
        }
        let _ = catch_unwind(AssertUnwindSafe(|| session.cancellation.request_cancel()));

        let mut state = lock(&self.state);
        let mut item = cleanup_item(self, &mut state, session);
        item.close_marked = true;
        item.cancel_requested = true;
        state.late_shutdown.push(item);
        state.creating = state.creating.saturating_sub(1);
        reservation.disarm();
        self.drained.notify_all();
        Err(SHUTDOWN.to_owned())
    }

    pub(crate) fn session(&self, id: u64) -> Result<Arc<DetachedSession<H>>, String> {
        let state = lock(&self.state);
        if state.closing {
            return Err(SHUTDOWN.to_owned());
        }
        state
            .sessions
            .get(&id)
            .cloned()
            .ok_or_else(|| UNKNOWN_SESSION.to_owned())
    }

    pub(crate) fn destroy_session(self: &Arc<Self>, id: u64) -> Result<bool, String> {
        let item = {
            let mut state = lock(&self.state);
            let Some(session) = state.sessions.remove(&id) else {
                return Ok(false);
            };
            cleanup_item(self, &mut state, session)
        };
        item.cleanup();
        Ok(true)
    }

    pub(crate) fn shutdown_all(self: &Arc<Self>) {
        let items = {
            let mut state = lock(&self.state);
            state.closing = true;
            if state.shutdown_coordinator_active {
                while state.shutdown_coordinator_active
                    || state.creating != 0
                    || state.destroying != 0
                    || !state.sessions.is_empty()
                    || !state.late_shutdown.is_empty()
                {
                    state = self
                        .drained
                        .wait(state)
                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                }
                return;
            }
            state.shutdown_coordinator_active = true;
            let sessions = state
                .sessions
                .drain()
                .map(|(_, session)| session)
                .collect::<Vec<_>>();
            sessions
                .into_iter()
                .map(|session| cleanup_item(self, &mut state, session))
                .collect::<Vec<_>>()
        };
        let mut coordinator = ShutdownCoordinator {
            registry: self,
            items,
        };

        for item in &mut coordinator.items {
            item.close_mark();
        }
        for item in &mut coordinator.items {
            item.request_cancel();
        }

        let mut state = lock(&self.state);
        loop {
            coordinator.items.append(&mut state.late_shutdown);
            if state.creating == 0 {
                break;
            }
            state = self
                .drained
                .wait(state)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
        drop(state);

        #[cfg(test)]
        self.test_maybe_unwind_shutdown(ShutdownCoordinatorPhase::BeforeBarriers);
        for item in &mut coordinator.items {
            item.wait_until_quiescent();
            #[cfg(test)]
            self.test_maybe_unwind_shutdown(ShutdownCoordinatorPhase::BetweenBarriers);
        }
        while let Some(mut item) = coordinator.items.pop() {
            #[cfg(test)]
            self.test_maybe_unwind_shutdown(ShutdownCoordinatorPhase::DuringJoin);
            item.join_host();
        }

        let mut state = lock(&self.state);
        while state.creating != 0 || state.destroying != 0 {
            state = self
                .drained
                .wait(state)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
        drop(state);
    }

    fn with_host<T>(
        session: &DetachedSession<H>,
        operation: impl FnOnce(&H) -> Result<T, String>,
    ) -> Result<T, String> {
        let host = lock(&session.host);
        let host = host.as_ref().ok_or_else(|| HOST_DEAD.to_owned())?;
        operation(host)
    }

    fn next_token(state: &mut SessionState) -> Result<u64, String> {
        let token = state.next_operation_token;
        if token == 0 {
            return Err(LIMIT.to_owned());
        }
        state.next_operation_token = state.next_operation_token.checked_add(1).unwrap_or(0);
        Ok(token)
    }

    fn prepare_operation(
        session: &DetachedSession<H>,
        allowed: impl FnOnce(SessionPhase) -> bool,
        validate: impl FnOnce(&SessionState) -> bool,
    ) -> Result<u64, String> {
        let mut state = lock(&session.state);
        if !allowed(state.phase) || state.active_operation.is_some() || !validate(&state) {
            return Err(INVALID_PAYLOAD.to_owned());
        }
        let token = Self::next_token(&mut state)?;
        state.active_operation = Some(token);
        Ok(token)
    }

    fn terminalize(session: &DetachedSession<H>, token: Option<u64>) {
        {
            let mut state = lock(&session.state);
            if token.is_none() || state.active_operation == token {
                state.active_operation = None;
            }
            state.phase = SessionPhase::Closing;
        }
        let _ = catch_unwind(AssertUnwindSafe(|| session.cancellation.request_cancel()));
    }

    fn commit_operation(
        session: &DetachedSession<H>,
        token: u64,
        expected: impl FnOnce(SessionPhase) -> bool,
        commit: impl FnOnce(&mut SessionState),
    ) -> Result<(), String> {
        let mut state = lock(&session.state);
        if state.active_operation != Some(token) || !expected(state.phase) {
            if state.active_operation == Some(token) {
                state.active_operation = None;
            }
            return Err(CANCELLED.to_owned());
        }
        state.active_operation = None;
        commit(&mut state);
        Ok(())
    }

    fn rollback_resource(state: &mut SessionState, token: u64) {
        let Some(resource) = state.provisional_resources.remove(&token) else {
            return;
        };
        state.entry_count = state.entry_count.saturating_sub(1);
        match resource {
            PendingResource::Font { id, bytes } => {
                state.font_bytes = state.font_bytes.saturating_sub(bytes);
                state.font_ids.remove(&id);
            }
            PendingResource::Asset { id, pixels } => {
                state.decoded_pixels = state.decoded_pixels.saturating_sub(pixels);
                state.asset_ids.remove(&id);
            }
            PendingResource::Program { id, .. } => {
                state.program_ids.remove(&id);
            }
        }
    }

    fn rollback_prepared_resource(prepared: &PreparedResourceRegistration<H>) {
        Self::rollback_resource(&mut lock(&prepared.session.state), prepared.token);
    }

    fn rollback_prepared_operation(prepared: &PreparedApply<H>) {
        let mut state = lock(&prepared.session.state);
        if state.active_operation == Some(prepared.token) {
            state.active_operation = None;
        }
    }

    fn reserve_resource(
        session: &DetachedSession<H>,
        resource: PendingResource,
    ) -> Result<u64, String> {
        let mut state = lock(&session.state);
        if state.phase != SessionPhase::Created {
            return Err(INVALID_PAYLOAD.to_owned());
        }
        if state.entry_count >= 512 {
            return Err(LIMIT.to_owned());
        }
        match resource {
            PendingResource::Font { id, bytes } => {
                if state.font_ids.contains(&id)
                    || state.font_bytes.checked_add(bytes).is_none()
                    || state.font_bytes + bytes > 64 * 1024 * 1024
                {
                    return Err(LIMIT.to_owned());
                }
            }
            PendingResource::Asset { id, pixels } => {
                if state.asset_ids.contains(&id)
                    || state.decoded_pixels.checked_add(pixels).is_none()
                    || state.decoded_pixels + pixels > 64_000_000
                {
                    return Err(LIMIT.to_owned());
                }
            }
            PendingResource::Program { id, bytes } => {
                if state.program_ids.contains(&id) || bytes > MAX_PROGRAM_DEFINITION_BYTES {
                    return Err(LIMIT.to_owned());
                }
            }
        }
        let token = Self::next_token(&mut state)?;
        state.entry_count += 1;
        match resource {
            PendingResource::Font { id, bytes } => {
                state.font_bytes += bytes;
                state.font_ids.insert(id);
            }
            PendingResource::Asset { id, pixels } => {
                state.decoded_pixels += pixels;
                state.asset_ids.insert(id);
            }
            PendingResource::Program { id, .. } => {
                state.program_ids.insert(id);
            }
        }
        state.provisional_resources.insert(token, resource);
        Ok(token)
    }

    fn finish_resource(
        session: &DetachedSession<H>,
        token: u64,
        result: Result<(), String>,
    ) -> Result<(), String> {
        let mut state = lock(&session.state);
        match result {
            Ok(()) if state.phase == SessionPhase::Created => {
                state.provisional_resources.remove(&token);
                Ok(())
            }
            Ok(()) => {
                Self::rollback_resource(&mut state, token);
                Err(CANCELLED.to_owned())
            }
            Err(error) => {
                Self::rollback_resource(&mut state, token);
                state.phase = SessionPhase::Closing;
                state.active_operation = None;
                drop(state);
                let _ = catch_unwind(AssertUnwindSafe(|| session.cancellation.request_cancel()));
                Err(error)
            }
        }
    }

    fn try_clone_payload(bytes: &[u8]) -> Result<Vec<u8>, String> {
        let mut owned = Vec::new();
        owned
            .try_reserve_exact(bytes.len())
            .map_err(|_| LOCAL_ALLOCATION.to_owned())?;
        owned.extend_from_slice(bytes);
        Ok(owned)
    }

    #[allow(clippy::too_many_arguments)]
    fn admit_font(
        &self,
        session_id: u64,
        family_id: u32,
        face_id: u32,
        byte_len: usize,
        weight: u32,
        style: u8,
        flags: u8,
    ) -> Result<PreparedResourceRegistration<H>, String> {
        if byte_len == 0 || !(1..=1_000).contains(&weight) || style > 1 || flags > 3 {
            return Err(INVALID_PAYLOAD.to_owned());
        }
        let session = self.session(session_id)?;
        let token = Self::reserve_resource(
            &session,
            PendingResource::Font {
                id: face_id,
                bytes: byte_len,
            },
        )?;
        Ok(PreparedResourceRegistration {
            session,
            token,
            metadata: PreparedResourceMetadata::Font {
                family_id,
                face_id,
                weight,
                style,
                flags,
            },
            armed: true,
            host_attempted: false,
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn prepare_font_with(
        &self,
        session_id: u64,
        family_id: u32,
        face_id: u32,
        bytes: &[u8],
        weight: u32,
        style: u8,
        flags: u8,
        prepare: impl FnOnce(&[u8]) -> Result<Vec<u8>, String>,
    ) -> Result<(PreparedResourceRegistration<H>, Vec<u8>), String> {
        let prepared = self.admit_font(
            session_id,
            family_id,
            face_id,
            bytes.len(),
            weight,
            style,
            flags,
        )?;
        let bytes = match prepare(bytes) {
            Ok(bytes) => bytes,
            Err(error) => {
                Self::rollback_prepared_resource(&prepared);
                return Err(error);
            }
        };
        Ok((prepared, bytes))
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn prepare_font_registration(
        &self,
        session_id: u64,
        family_id: u32,
        face_id: u32,
        bytes: &[u8],
        weight: u32,
        style: u8,
        flags: u8,
    ) -> Result<(PreparedResourceRegistration<H>, Vec<u8>), String> {
        self.prepare_font_with(
            session_id,
            family_id,
            face_id,
            bytes,
            weight,
            style,
            flags,
            Self::try_clone_payload,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn finish_font_registration(
        &self,
        mut prepared: PreparedResourceRegistration<H>,
        bytes: Vec<u8>,
    ) -> Result<(), String> {
        let PreparedResourceMetadata::Font {
            family_id,
            face_id,
            weight,
            style,
            flags,
        } = prepared.metadata
        else {
            return Err(INVALID_PAYLOAD.to_owned());
        };
        prepared.mark_host_attempted();
        let result = Self::with_host(&prepared.session, |host| {
            host.register_font(family_id, face_id, bytes, weight, style, flags)
        });
        let result = Self::finish_resource(&prepared.session, prepared.token, result);
        prepared.disarm();
        result
    }

    #[cfg(test)]
    pub(crate) fn register_font(
        &self,
        session_id: u64,
        id: u32,
        bytes: Vec<u8>,
        weight: u32,
        style: u8,
        flags: u8,
    ) -> Result<(), String> {
        let prepared = self.admit_font(session_id, id, id, bytes.len(), weight, style, flags)?;
        self.finish_font_registration(prepared, bytes)
    }

    #[cfg(test)]
    pub(crate) fn register_font_with_prepare_failure(
        &self,
        session_id: u64,
        id: u32,
        bytes: Vec<u8>,
    ) -> Result<(), String> {
        self.register_font_borrowed_with_prepare(session_id, id, &bytes, 400, 0, 0, |_| {
            Err(LOCAL_ALLOCATION.to_owned())
        })
    }

    #[cfg(test)]
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn register_font_borrowed_with_prepare(
        &self,
        session_id: u64,
        id: u32,
        bytes: &[u8],
        weight: u32,
        style: u8,
        flags: u8,
        prepare: impl FnOnce(&[u8]) -> Result<Vec<u8>, String>,
    ) -> Result<(), String> {
        let (prepared, bytes) =
            self.prepare_font_with(session_id, id, id, bytes, weight, style, flags, prepare)?;
        self.finish_font_registration(prepared, bytes)
    }

    fn admit_asset_rgba(
        &self,
        session_id: u64,
        id: u32,
        rgba_len: usize,
        width: u32,
        height: u32,
    ) -> Result<PreparedResourceRegistration<H>, String> {
        super::wire::validate_resize(width, height).map_err(str::to_owned)?;
        let pixels = u64::from(width)
            .checked_mul(u64::from(height))
            .ok_or_else(|| LIMIT.to_owned())?;
        let expected = usize::try_from(pixels.checked_mul(4).ok_or_else(|| LIMIT.to_owned())?)
            .map_err(|_| LIMIT.to_owned())?;
        if rgba_len != expected {
            return Err(INVALID_PAYLOAD.to_owned());
        }
        let session = self.session(session_id)?;
        let token = Self::reserve_resource(&session, PendingResource::Asset { id, pixels })?;
        Ok(PreparedResourceRegistration {
            session,
            token,
            metadata: PreparedResourceMetadata::Asset { id, width, height },
            armed: true,
            host_attempted: false,
        })
    }

    fn prepare_asset_rgba_with(
        &self,
        session_id: u64,
        id: u32,
        rgba: &[u8],
        width: u32,
        height: u32,
        prepare: impl FnOnce(&[u8]) -> Result<Vec<u8>, String>,
    ) -> Result<(PreparedResourceRegistration<H>, Vec<u8>), String> {
        let prepared = self.admit_asset_rgba(session_id, id, rgba.len(), width, height)?;
        let rgba = match prepare(rgba) {
            Ok(rgba) => rgba,
            Err(error) => {
                Self::rollback_prepared_resource(&prepared);
                return Err(error);
            }
        };
        Ok((prepared, rgba))
    }

    pub(crate) fn prepare_asset_rgba_registration(
        &self,
        session_id: u64,
        id: u32,
        rgba: &[u8],
        width: u32,
        height: u32,
    ) -> Result<(PreparedResourceRegistration<H>, Vec<u8>), String> {
        self.prepare_asset_rgba_with(session_id, id, rgba, width, height, Self::try_clone_payload)
    }

    pub(crate) fn finish_asset_rgba_registration(
        &self,
        mut prepared: PreparedResourceRegistration<H>,
        rgba: Vec<u8>,
    ) -> Result<(), String> {
        let PreparedResourceMetadata::Asset { id, width, height } = prepared.metadata else {
            return Err(INVALID_PAYLOAD.to_owned());
        };
        prepared.mark_host_attempted();
        let result = Self::with_host(&prepared.session, |host| {
            host.register_asset_rgba(id, rgba, width, height)
        });
        let result = Self::finish_resource(&prepared.session, prepared.token, result);
        prepared.disarm();
        result
    }

    #[cfg(test)]
    pub(crate) fn register_asset_rgba(
        &self,
        session_id: u64,
        id: u32,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
    ) -> Result<(), String> {
        let prepared = self.admit_asset_rgba(session_id, id, rgba.len(), width, height)?;
        self.finish_asset_rgba_registration(prepared, rgba)
    }

    #[cfg(test)]
    pub(crate) fn register_asset_rgba_borrowed_with_prepare(
        &self,
        session_id: u64,
        id: u32,
        rgba: &[u8],
        width: u32,
        height: u32,
        prepare: impl FnOnce(&[u8]) -> Result<Vec<u8>, String>,
    ) -> Result<(), String> {
        let (prepared, rgba) =
            self.prepare_asset_rgba_with(session_id, id, rgba, width, height, prepare)?;
        self.finish_asset_rgba_registration(prepared, rgba)
    }

    fn admit_program(
        &self,
        session_id: u64,
        bytes: &[u8],
    ) -> Result<PreparedResourceRegistration<H>, String> {
        if bytes.len() > MAX_PROGRAM_DEFINITION_BYTES {
            return Err(LIMIT.to_owned());
        }
        // The contract's shape (lengths, UTF-8, role, flags, nothing trailing):
        // a payload render-core could not decode never reaches the host.
        let (id, _) = render_core::render::programs::decode_program_definition(bytes)
            .map_err(|_| INVALID_PAYLOAD.to_owned())?;
        let session = self.session(session_id)?;
        let token = Self::reserve_resource(
            &session,
            PendingResource::Program {
                id,
                bytes: bytes.len(),
            },
        )?;
        Ok(PreparedResourceRegistration {
            session,
            token,
            metadata: PreparedResourceMetadata::Program,
            armed: true,
            host_attempted: false,
        })
    }

    pub(crate) fn prepare_program_registration(
        &self,
        session_id: u64,
        bytes: &[u8],
    ) -> Result<(PreparedResourceRegistration<H>, Vec<u8>), String> {
        let prepared = self.admit_program(session_id, bytes)?;
        let bytes = match Self::try_clone_payload(bytes) {
            Ok(bytes) => bytes,
            Err(error) => {
                Self::rollback_prepared_resource(&prepared);
                return Err(error);
            }
        };
        Ok((prepared, bytes))
    }

    pub(crate) fn finish_program_registration(
        &self,
        mut prepared: PreparedResourceRegistration<H>,
        bytes: Vec<u8>,
    ) -> Result<ProgramRegistration, String> {
        let PreparedResourceMetadata::Program = prepared.metadata else {
            return Err(INVALID_PAYLOAD.to_owned());
        };
        prepared.mark_host_attempted();
        let mut outcome = None;
        let result = Self::with_host(&prepared.session, |host| {
            host.register_program(bytes)
                .map(|registration| outcome = Some(registration))
        });
        let result = Self::finish_resource(&prepared.session, prepared.token, result);
        prepared.disarm();
        result.map(|()| outcome.unwrap_or(ProgramRegistration::Registered))
    }

    #[cfg(test)]
    pub(crate) fn register_program(
        &self,
        session_id: u64,
        bytes: &[u8],
    ) -> Result<ProgramRegistration, String> {
        let (prepared, bytes) = self.prepare_program_registration(session_id, bytes)?;
        self.finish_program_registration(prepared, bytes)
    }

    pub(crate) fn seal_resources(&self, session_id: u64) -> Result<(), String> {
        let session = self.session(session_id)?;
        let mut state = lock(&session.state);
        if state.phase != SessionPhase::Created {
            return Err(INVALID_PAYLOAD.to_owned());
        }
        if !state.provisional_resources.is_empty() {
            return Err(RESOURCE_BUSY.to_owned());
        }
        if state.active_operation.is_some() {
            return Err(RESOURCE_BUSY.to_owned());
        }
        state.phase = SessionPhase::ResourcesSealed;
        Ok(())
    }

    pub(crate) fn resize_surface(
        &self,
        session_id: u64,
        width: u32,
        height: u32,
    ) -> Result<(), String> {
        super::wire::validate_resize(width, height).map_err(str::to_owned)?;
        let session = self.session(session_id)?;
        let token = Self::prepare_operation(
            &session,
            |phase| phase == SessionPhase::ResourcesSealed,
            |state| state.resized_device_size.is_none(),
        )?;
        let result = Self::with_host(&session, |host| {
            host.resize_surface(width as i32, height as i32)
        });
        match result {
            Ok(0) => Self::commit_operation(
                &session,
                token,
                |phase| phase == SessionPhase::ResourcesSealed,
                |state| state.resized_device_size = Some((width, height)),
            ),
            Ok(_) => {
                Self::terminalize(&session, Some(token));
                Err(HOST_DEAD.to_owned())
            }
            Err(error) => {
                Self::terminalize(&session, Some(token));
                Err(error)
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn set_viewport(
        &self,
        session_id: u64,
        x: f32,
        y: f32,
        scale: f32,
        width: f32,
        height: f32,
        dpr: f32,
    ) -> Result<(), String> {
        if ![x, y, scale, width, height, dpr]
            .iter()
            .all(|value| value.is_finite())
            || x != 0.0
            || y != 0.0
            || !(0.0 < scale && scale <= 8.0)
            || !(0.0 < width && width <= MAX_VIEWPORT_WORLD_DIMENSION)
            || !(0.0 < height && height <= MAX_VIEWPORT_WORLD_DIMENSION)
            || dpr != 1.0
        {
            return Err(INVALID_PAYLOAD.to_owned());
        }
        let device_width = (width * scale).ceil();
        let device_height = (height * scale).ceil();
        if !device_width.is_finite() || !device_height.is_finite() {
            return Err(INVALID_PAYLOAD.to_owned());
        }
        super::wire::validate_resize(device_width as u32, device_height as u32)
            .map_err(str::to_owned)?;
        let session = self.session(session_id)?;
        let token = Self::prepare_operation(
            &session,
            |phase| phase == SessionPhase::ResourcesSealed,
            |state| {
                state.resized_device_size == Some((device_width as u32, device_height as u32))
                    && state.viewport.is_none()
            },
        )?;
        let result = Self::with_host(&session, |host| {
            host.set_viewport(x, y, scale, width, height, dpr)
        });
        match result {
            Ok(()) => Self::commit_operation(
                &session,
                token,
                |phase| phase == SessionPhase::ResourcesSealed,
                |state| {
                    state.viewport = Some(ViewportState {
                        scale,
                        contents_only: None,
                    });
                },
            ),
            Err(error) => {
                Self::terminalize(&session, Some(token));
                Err(error)
            }
        }
    }

    pub(crate) fn set_background(
        &self,
        session_id: u64,
        bg_color: u32,
        dot_color: u32,
        pattern: u32,
    ) -> Result<(), String> {
        if (bg_color, dot_color, pattern) != (0, 0, 1) {
            return Err(INVALID_PAYLOAD.to_owned());
        }
        let session = self.session(session_id)?;
        let token = Self::prepare_operation(
            &session,
            |phase| phase == SessionPhase::ResourcesSealed,
            |state| {
                state.resized_device_size.is_some()
                    && state.viewport.is_some()
                    && !state.background_set
            },
        )?;
        let result = Self::with_host(&session, |host| {
            host.set_background(bg_color, dot_color, pattern)
        });
        match result {
            Ok(()) => Self::commit_operation(
                &session,
                token,
                |phase| phase == SessionPhase::ResourcesSealed,
                |state| state.background_set = true,
            ),
            Err(error) => {
                Self::terminalize(&session, Some(token));
                Err(error)
            }
        }
    }

    fn admit_apply_deltas(
        &self,
        session_id: u64,
        bytes: &[u8],
    ) -> Result<PreparedApply<H>, String> {
        super::wire::preflight_bulk_delta(bytes).map_err(str::to_owned)?;
        let session = self.session(session_id)?;
        let token = Self::prepare_operation(
            &session,
            |phase| phase == SessionPhase::ResourcesSealed,
            |state| {
                state.resized_device_size.is_some()
                    && state.viewport.is_some()
                    && state.background_set
            },
        )?;
        Ok(PreparedApply {
            session,
            token,
            armed: true,
            host_attempted: false,
        })
    }

    fn prepare_apply_deltas_with(
        &self,
        session_id: u64,
        bytes: &[u8],
        prepare: impl FnOnce(&[u8]) -> Result<Vec<u8>, String>,
    ) -> Result<(PreparedApply<H>, Vec<u8>), String> {
        let prepared = self.admit_apply_deltas(session_id, bytes)?;
        let bytes = match prepare(bytes) {
            Ok(bytes) => bytes,
            Err(error) => {
                Self::rollback_prepared_operation(&prepared);
                return Err(error);
            }
        };
        Ok((prepared, bytes))
    }

    pub(crate) fn prepare_apply_deltas(
        &self,
        session_id: u64,
        bytes: &[u8],
    ) -> Result<(PreparedApply<H>, Vec<u8>), String> {
        self.prepare_apply_deltas_with(session_id, bytes, Self::try_clone_payload)
    }

    pub(crate) fn finish_apply_deltas(
        &self,
        mut prepared: PreparedApply<H>,
        bytes: Vec<u8>,
    ) -> Result<i32, String> {
        prepared.mark_host_attempted();
        let result = Self::with_host(&prepared.session, |host| host.apply_deltas(bytes));
        let result = match result {
            Ok(0) => {
                Self::commit_operation(
                    &prepared.session,
                    prepared.token,
                    |phase| phase == SessionPhase::ResourcesSealed,
                    |state| state.phase = SessionPhase::Applied,
                )?;
                Ok(0)
            }
            Ok(_) => {
                Self::terminalize(&prepared.session, Some(prepared.token));
                Err(INVALID_PAYLOAD.to_owned())
            }
            Err(error) => {
                Self::terminalize(&prepared.session, Some(prepared.token));
                Err(error)
            }
        };
        prepared.disarm();
        result
    }

    #[cfg(test)]
    pub(crate) fn apply_deltas(&self, session_id: u64, bytes: Vec<u8>) -> Result<i32, String> {
        let prepared = self.admit_apply_deltas(session_id, &bytes)?;
        self.finish_apply_deltas(prepared, bytes)
    }

    #[cfg(test)]
    pub(crate) fn apply_deltas_borrowed_with_prepare(
        &self,
        session_id: u64,
        bytes: &[u8],
        prepare: impl FnOnce(&[u8]) -> Result<Vec<u8>, String>,
    ) -> Result<i32, String> {
        let (prepared, bytes) = self.prepare_apply_deltas_with(session_id, bytes, prepare)?;
        self.finish_apply_deltas(prepared, bytes)
    }

    pub(crate) fn geometry(
        &self,
        session_id: u64,
        id: u32,
        scale: f32,
        contents_only: bool,
    ) -> Result<Option<[i32; 4]>, String> {
        if !(scale.is_finite() && 0.0 < scale && scale <= 8.0) {
            return Err(INVALID_PAYLOAD.to_owned());
        }
        let session = self.session(session_id)?;
        let token = Self::prepare_operation(
            &session,
            |phase| matches!(phase, SessionPhase::Applied | SessionPhase::Full),
            |state| {
                state.viewport.is_some_and(|viewport| {
                    viewport.scale == scale
                        && viewport
                            .contents_only
                            .is_none_or(|recorded| recorded == contents_only)
                })
            },
        )?;
        let result = Self::with_host(&session, |host| host.geometry(id, scale, contents_only));
        match result {
            Ok(geometry) => {
                if geometry.is_some_and(|value| !Self::returned_geometry_is_valid(value)) {
                    Self::terminalize(&session, Some(token));
                    return Err(INVALID_PAYLOAD.to_owned());
                }
                Self::commit_operation(
                    &session,
                    token,
                    |phase| matches!(phase, SessionPhase::Applied | SessionPhase::Full),
                    |state| {
                        if let Some(viewport) = &mut state.viewport {
                            viewport.contents_only = Some(contents_only);
                        }
                    },
                )?;
                Ok(geometry)
            }
            Err(error) => {
                Self::terminalize(&session, Some(token));
                Err(error)
            }
        }
    }

    fn returned_geometry_is_valid([left, top, width, height]: [i32; 4]) -> bool {
        if width <= 0 || height <= 0 {
            return false;
        }
        if left.checked_add(width).is_none() || top.checked_add(height).is_none() {
            return false;
        }
        super::wire::validate_resize(width as u32, height as u32).is_ok()
    }

    pub(crate) fn wait_until_full(
        &self,
        session_id: u64,
        max_frames: u32,
        max_wall_time_ms: f64,
    ) -> Result<RenderSettleEvidence, String> {
        super::wire::validate_settle_budget(max_frames, max_wall_time_ms).map_err(str::to_owned)?;
        let session = self.session(session_id)?;
        let token =
            Self::prepare_operation(&session, |phase| phase == SessionPhase::Applied, |_| true)?;
        let result = Self::with_host(&session, |host| {
            host.wait_until_full(max_frames, max_wall_time_ms)
        });
        match result {
            Ok(evidence) => {
                let phase = match evidence.status {
                    RenderSettleStatus::Full => SessionPhase::Full,
                    RenderSettleStatus::Exhausted => SessionPhase::Exhausted,
                };
                Self::commit_operation(
                    &session,
                    token,
                    |current| current == SessionPhase::Applied,
                    |state| state.phase = phase,
                )?;
                Ok(evidence)
            }
            Err(error) => {
                Self::terminalize(&session, Some(token));
                Err(error)
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn export_node(
        &self,
        session_id: u64,
        id: u32,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
    ) -> Result<DetachedRasterExport, String> {
        if !(scale.is_finite()
            && 0.0 < scale
            && scale <= 8.0
            && (format == RASTER_FORMAT_PNG || format == RASTER_FORMAT_JPG)
            && (1..=100).contains(&quality))
        {
            return Err(INVALID_PAYLOAD.to_owned());
        }
        let session = self.session(session_id)?;
        let token = Self::prepare_operation(
            &session,
            |phase| phase == SessionPhase::Full,
            |state| {
                state.viewport.is_some_and(|viewport| {
                    viewport.scale == scale && viewport.contents_only == Some(contents_only)
                })
            },
        )?;
        let result = Self::with_host(&session, |host| {
            let artifact = host.export_node(id, scale, format, quality, contents_only)?;
            export_with_diagnostics(artifact, &host.take_program_diagnostics()?)
        });
        match result {
            Ok(bytes) => {
                Self::commit_operation(
                    &session,
                    token,
                    |phase| phase == SessionPhase::Full,
                    |_| {},
                )?;
                Ok(bytes)
            }
            Err(error) => {
                Self::terminalize(&session, Some(token));
                Err(error)
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    /// One node of a settled session as a vector PDF. Resolution independent, so only the
    /// applied viewport's `contents_only` must match; the scale does not apply.
    pub(crate) fn export_node_pdf(
        &self,
        session_id: u64,
        id: u32,
        contents_only: bool,
    ) -> Result<PdfExportOutcome, String> {
        let session = self.session(session_id)?;
        let token = Self::prepare_operation(
            &session,
            |phase| phase == SessionPhase::Full,
            |state| {
                state
                    .viewport
                    .is_some_and(|viewport| viewport.contents_only == Some(contents_only))
            },
        )?;
        match Self::with_host(&session, |host| host.export_node_pdf(id, contents_only)) {
            Ok(outcome) => {
                Self::commit_operation(
                    &session,
                    token,
                    |phase| phase == SessionPhase::Full,
                    |_| {},
                )?;
                Ok(outcome)
            }
            Err(error) => {
                Self::terminalize(&session, Some(token));
                Err(error)
            }
        }
    }

    pub(crate) fn export_selection(
        &self,
        session_id: u64,
        node_ids: Vec<u32>,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
    ) -> Result<DetachedRasterExport, String> {
        if node_ids.is_empty()
            || node_ids.len() > render_core::render::engine::MAX_SELECTION_EXPORT_ROOTS
            || node_ids.iter().copied().collect::<HashSet<_>>().len() != node_ids.len()
        {
            return Err(INVALID_PAYLOAD.to_owned());
        }
        if !(scale.is_finite()
            && 0.0 < scale
            && scale <= 8.0
            && format == 0
            && (1..=100).contains(&quality))
        {
            return Err(INVALID_PAYLOAD.to_owned());
        }
        let session = self.session(session_id)?;
        // This detached command always composes into the validated zero-origin
        // viewport. Keep its wire contract unchanged, even for an older caller.
        let mut preview_window = None;
        let token = Self::prepare_operation(
            &session,
            |phase| phase == SessionPhase::Full,
            |state| {
                if !contents_only {
                    preview_window = state
                        .resized_device_size
                        .map(|(w, h)| [0, 0, w as i32, h as i32]);
                }
                state.viewport.is_some_and(|viewport| {
                    viewport.scale == scale && viewport.contents_only == Some(contents_only)
                })
            },
        )?;
        let result = Self::with_host(&session, |host| {
            let artifact = host.export_selection(
                node_ids,
                scale,
                format,
                quality,
                contents_only,
                preview_window,
            )?;
            export_with_diagnostics(artifact, &host.take_program_diagnostics()?)
        });
        match result {
            Ok(bytes) => {
                Self::commit_operation(
                    &session,
                    token,
                    |phase| phase == SessionPhase::Full,
                    |_| {},
                )?;
                Ok(bytes)
            }
            Err(error) => {
                Self::terminalize(&session, Some(token));
                Err(error)
            }
        }
    }
}
