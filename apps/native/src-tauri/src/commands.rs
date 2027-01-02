//! The render-core command surface over Tauri IPC.
//!
//! One `#[tauri::command]` per STANDALONE COMMAND row of the COMMAND PROTOCOL
//! table documented in `apps/native/src/host/tauriRenderCoreHost.ts`. The
//! TS host (`createTauriRenderCoreHost`) SENDS these; we receive them and forward
//! into the render-core `RenderHost` living in [`crate::AppState`].
//!
//! There is deliberately NO command for a per-frame push. Camera, chrome,
//! background, modifiers and the scene delta are records inside `frame_commit`,
//! which is what makes one engine frame indivisible on this transport (see the
//! command below). A second way to push them would be a second way to be
//! observed half-applied, so the surface offers exactly one.
//!
//! ## Transport shapes (from the TS table)
//! - Binary payloads (`frame_commit`, `register_font` / `_asset` /
//!   `_asset_rgba`) arrive as the raw invoke BODY: read via
//!   `tauri::ipc::Request` / `InvokeBody::Raw`. The
//!   scalar companions that must ride WITH a binary body are packed as a
//!   little-endian `u32` HEADER prefixed to the bytes (font 16B, asset 4B, rgba
//!   12B): the pure [`parse_font_header`] / [`parse_asset_header`] /
//!   [`parse_rgba_header`] functions below split them (unit-tested).
//! - Scalar-only calls pass a plain JSON args object; Tauri's command macro
//!   maps the TS camelCase keys onto our snake_case params (default
//!   `rename_all = "camelCase"`), so `{ viewportX, backgroundRgb }` →
//!   `viewport_x, background_rgb`. Single-word keys (`id`, `on`, `x`, `scale`…)
//!   are unaffected.
//! - Buffer replies (frame acknowledgements, raster/PDF exports, text layout,
//!   metrics and pixel samples) use `tauri::ipc::Response::new(bytes)`.
//!
//! ## Liveness contract
//! Every host-forwarding command maps a missing host (`None`) or a dead render
//! thread (`Err(HostDead)`) to `Err("host dead")`. On the TS side ANY rejection
//! of a fire-and-forget void call latches the host DEAD once and surfaces a fatal
//! renderer state, so a rejection is the designed failure signal, not an error
//! to swallow. `frame_commit` is the one value call whose rejection the TS maps to
//! render-core's `-100` status (then idles); the void calls just latch.
//!
//! The exports, `sample_pixels` and `read_screen_still` are the exception: a failed
//! bake or pixel read resolves to null TS-side and never latches, because a one-shot user action
//! failing is not a render fault.

use std::sync::{Arc, Mutex};

use render_core::export::pdf::PdfTerminalStatus;
use render_core::native_api::{ExportTicket, HostDead, PdfExportOutcome, RenderHost};
use render_core::render::engine::{
    ExportOutcome, NodeExportRequest, RegionExportFormat, RegionExportRequest,
    SelectionExportRequest,
};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Manager, State};

#[cfg(debug_assertions)]
use render_core::trace::{NativeTraceControl, WatchdogError, WatchdogHeartbeat};
#[cfg(debug_assertions)]
use serde::Serialize;
#[cfg(debug_assertions)]
use tauri_plugin_crystal_dev_profile::{TraceLossSource, TraceLossSummary};

#[cfg(debug_assertions)]
use crate::native_profile_trace::{
    NativeProfileTraceAdapter, NativeProfileTraceError, TraceHeartbeatV2, TraceSessionContextV2,
};
use crate::request_order::RequestOrder;
use crate::AppState;

// ── integration-proof instrument (dev and release-derived E2E) ───────────────

/// Log the FIRST time each command name is invoked. In a headless native session,
/// a growing `[cmd] first …` stream on stderr is the evidence that the native
/// backend was selected TS-side and its command flow is reaching the Rust host
/// alive. Product release remains a no-op.
#[cfg(any(debug_assertions, feature = "e2e-runtime"))]
pub(crate) fn log_first_command(name: &'static str) {
    use std::collections::HashSet;
    use std::sync::OnceLock;
    static SEEN: OnceLock<Mutex<HashSet<&'static str>>> = OnceLock::new();
    let seen = SEEN.get_or_init(|| Mutex::new(HashSet::new()));
    let mut set = seen.lock().unwrap_or_else(|e| e.into_inner());
    if set.insert(name) {
        eprintln!("[cmd] first {name}");
    }
}

#[cfg(not(any(debug_assertions, feature = "e2e-runtime")))]
pub(crate) fn log_first_command(_name: &'static str) {}

// ── pure header parsers (unit-tested; TS packs each scalar as a FULL u32 LE) ──

/// Read a little-endian `u32` at byte offset `off` (caller guarantees room).
fn read_u32_le(buf: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

/// `(family_id, face_id, weight, style, flags, ttf_bytes)` of a `register_font` body.
type FontHeader<'a> = (u32, u32, u32, u8, u8, &'a [u8]);

/// Split a `register_font` body: a 20-byte header of five LE `u32`s
/// `[family_id, face_id, weight, style(italic?1:0), flags]` followed by the TTF bytes. `style`
/// and `flags` are packed as full `u32`s by the TS side but are narrow values, so
/// they are truncated to `u8` (`flags`: bit0 isFallback, bit1 isEmoji; `style`:
/// 0 upright / 1 italic). Returns `None` for a buffer shorter than the header.
fn parse_font_header(buf: &[u8]) -> Option<FontHeader<'_>> {
    if buf.len() < 20 {
        return None;
    }
    let family_id = read_u32_le(buf, 0);
    let face_id = read_u32_le(buf, 4);
    let weight = read_u32_le(buf, 8);
    let style = read_u32_le(buf, 12) as u8;
    let flags = read_u32_le(buf, 16) as u8;
    Some((family_id, face_id, weight, style, flags, &buf[20..]))
}

/// Split a `register_asset` body: a 4-byte LE `u32` `id` header followed by the
/// encoded (PNG/JPEG/…) asset bytes. Returns `None` for a short buffer.
fn parse_asset_header(buf: &[u8]) -> Option<(u32, &[u8])> {
    if buf.len() < 4 {
        return None;
    }
    Some((read_u32_le(buf, 0), &buf[4..]))
}

/// Split a `register_asset_rgba` body: a 12-byte header of three LE `u32`s
/// `[id, width, height]` followed by the raw RGBA bytes. Returns `None` for a
/// short buffer.
fn parse_rgba_header(buf: &[u8]) -> Option<(u32, u32, u32, &[u8])> {
    if buf.len() < 12 {
        return None;
    }
    let id = read_u32_le(buf, 0);
    let width = read_u32_le(buf, 4);
    let height = read_u32_le(buf, 8);
    Some((id, width, height, &buf[12..]))
}

/// Split a `register_resources` body: `[kind, length]` LE `u32`s ++ that many bytes,
/// repeated. `None` unless the parts are exactly the buffer.
fn parse_resource_batch(mut buf: &[u8]) -> Option<Vec<(u32, &[u8])>> {
    let mut parts = Vec::new();
    while !buf.is_empty() {
        let (header, rest) = buf.split_at_checked(8)?;
        let (part, rest) = rest.split_at_checked(read_u32_le(header, 4) as usize)?;
        parts.push((read_u32_le(header, 0), part));
        buf = rest;
    }
    Some(parts)
}

// ── shared forwarding helpers ────────────────────────────────────────────────

/// Extract the raw invoke BODY (the binary transport). A body that is present but
/// NOT `Raw` (a JSON body reaching a binary command) is a transport REGRESSION,
/// not a benign case, so it returns `Err("expected raw body")`, which the TS host
/// latches DEAD on (loud + correct: the wrong body shape blanks the canvas either
/// way, so failing loudly is strictly better than a silent empty no-op). A
/// Raw-but-EMPTY body stays a benign `Ok(empty)`: the render-core handlers treat
/// an empty buffer as a no-op (wasm parity).
fn raw_body(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        _ => Err("expected raw body".to_string()),
    }
}

/// Clone the current host out of install/teardown ownership. The AppState lock is
/// released before any channel call or ticket wait, so a long export cannot hold
/// back a frame commit or cancellation command.
#[cfg(all(test, target_os = "macos"))]
fn clone_host(state: &AppState) -> Result<Arc<RenderHost>, String> {
    state
        .host
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone()
        .ok_or_else(|| "host dead".to_string())
}

#[cfg(debug_assertions)]
fn clone_native_profile_trace(
    state: &AppState,
) -> Result<NativeProfileTraceAdapter, NativeProfileTraceError> {
    state
        .native_profile_trace
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone()
        .ok_or_else(|| NativeProfileTraceError {
            code: "native-trace-unavailable",
            message: "native profile trace adapter is unavailable".to_owned(),
            retryable: true,
        })
}

#[cfg(debug_assertions)]
fn clone_native_trace(state: &AppState) -> Result<NativeTraceControl, NativeProfileTraceError> {
    state
        .native_trace
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone()
        .ok_or_else(|| NativeProfileTraceError {
            code: "native-trace-unavailable",
            message: "native trace control is unavailable".to_owned(),
            retryable: true,
        })
}

#[cfg(debug_assertions)]
fn clone_native_trace_lifecycle(state: &AppState) -> Arc<Mutex<()>> {
    Arc::clone(&state.native_trace_lifecycle)
}

#[cfg(debug_assertions)]
fn watchdog_error(error: WatchdogError) -> NativeProfileTraceError {
    NativeProfileTraceError {
        code: match error {
            WatchdogError::InvalidSession => "native-watchdog-session",
            WatchdogError::InvalidHeartbeat => "invalid-trace-heartbeat",
            WatchdogError::StaleHeartbeat => "stale-trace-heartbeat",
            WatchdogError::Exhausted => "native-watchdog-exhausted",
            WatchdogError::SinkUnavailable => "native-watchdog-sink",
        },
        message: format!("native watchdog rejected the operation: {error:?}"),
        retryable: matches!(error, WatchdogError::SinkUnavailable),
    }
}

#[cfg(debug_assertions)]
fn watchdog_cleanup_pending(error: WatchdogError) -> NativeProfileTraceError {
    let error = watchdog_error(error);
    NativeProfileTraceError {
        code: "native-trace-cleanup-pending",
        message: format!("watchdog cleanup pending: {}", error.message),
        retryable: true,
    }
}

#[cfg(debug_assertions)]
fn watchdog_heartbeat(heartbeat: TraceHeartbeatV2) -> WatchdogHeartbeat {
    WatchdogHeartbeat {
        heartbeat_seq: heartbeat.heartbeat_seq,
        monotonic_ms: heartbeat.monotonic_ms,
        last_ts_ref: heartbeat
            .last_ts_ref
            .map(|trace_ref| render_core::trace::TraceRef {
                producer_id: trace_ref.producer_id,
                producer_seq: trace_ref.producer_seq,
            }),
        scene_revision: heartbeat.scene_revision,
        viewport_revision: heartbeat.viewport_revision,
        input_seq: heartbeat.input_seq,
        gesture_seq: heartbeat.gesture_seq,
        scenario_step_seq: heartbeat.scenario_step_seq,
    }
}

#[cfg(debug_assertions)]
fn profile_trace_task_error() -> NativeProfileTraceError {
    NativeProfileTraceError {
        code: "native-trace-task",
        message: "native profile trace task failed".to_owned(),
        retryable: true,
    }
}

#[cfg(debug_assertions)]
fn start_profile_trace_transaction(
    adapter: &NativeProfileTraceAdapter,
    control: &NativeTraceControl,
    session_id: &str,
    context: TraceSessionContextV2,
) -> Result<(), NativeProfileTraceError> {
    let existing_generation = match adapter.session_generation(session_id) {
        Ok(generation) => generation,
        Err(error) if error.code == "no-active-trace-session" => None,
        Err(error) => return Err(error),
    };
    control
        .prepare_watchdog_start(existing_generation)
        .map_err(watchdog_cleanup_pending)?;
    adapter.start(session_id, context)?;
    let generation =
        adapter
            .session_generation(session_id)?
            .ok_or_else(|| NativeProfileTraceError {
                code: "trace-session-closed",
                message: "native trace session has already stopped".to_owned(),
                retryable: false,
            })?;
    if let Err(error) = control.start_watchdog(generation, context.advertised_heartbeat_interval_ms)
    {
        let start_error = watchdog_error(error);
        return match adapter.stop(session_id) {
            Ok(()) => Err(start_error),
            Err(cleanup_error) => Err(NativeProfileTraceError {
                code: "native-trace-cleanup-pending",
                message: format!(
                    "{}; native cleanup pending: {}",
                    start_error.message, cleanup_error.message
                ),
                retryable: true,
            }),
        };
    }
    Ok(())
}

#[cfg(debug_assertions)]
fn stop_profile_trace_transaction(
    adapter: &NativeProfileTraceAdapter,
    control: &NativeTraceControl,
    session_id: &str,
) -> Result<Vec<(u16, u64, u64)>, NativeProfileTraceError> {
    adapter.reconcile_persistence(session_id)?;
    match adapter.session_generation(session_id)? {
        Some(generation) => control
            .stop_watchdog_with_terminal_loss_fallback(generation)
            .map_err(watchdog_error)?,
        None => control
            .prepare_watchdog_start(None)
            .map_err(watchdog_cleanup_pending)?,
    }
    let losses = control.losses_for_stop();
    adapter.stop(session_id)?;
    Ok(losses)
}

#[cfg(debug_assertions)]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeTraceStopResult {
    losses: Vec<TraceLossSummary>,
}

#[cfg(debug_assertions)]
fn trace_stop_result(losses: Vec<(u16, u64, u64)>) -> NativeTraceStopResult {
    use render_core::trace::generated_schema_v2::{
        TRACE_LOSS_SOURCE_CAUSAL_OVERFLOW, TRACE_LOSS_SOURCE_NATIVE_RECORDER,
        TRACE_LOSS_SOURCE_NATIVE_RUNTIME,
    };

    NativeTraceStopResult {
        losses: losses
            .into_iter()
            .filter_map(|(source_id, count, reported)| {
                let source = match source_id {
                    TRACE_LOSS_SOURCE_NATIVE_RECORDER => TraceLossSource::NativeRecorder,
                    TRACE_LOSS_SOURCE_NATIVE_RUNTIME => TraceLossSource::NativeRuntime,
                    TRACE_LOSS_SOURCE_CAUSAL_OVERFLOW => TraceLossSource::CausalOverflow,
                    _ => return None,
                };
                Some(TraceLossSummary {
                    source,
                    count,
                    reported: reported.min(count),
                })
            })
            .collect(),
    }
}

#[cfg(debug_assertions)]
#[tauri::command]
pub async fn profile_trace_start(
    state: State<'_, AppState>,
    session_id: String,
    context: TraceSessionContextV2,
) -> Result<(), NativeProfileTraceError> {
    let adapter = clone_native_profile_trace(state.inner())?;
    let control = clone_native_trace(state.inner())?;
    let lifecycle = clone_native_trace_lifecycle(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let _lifecycle = lifecycle
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        start_profile_trace_transaction(&adapter, &control, &session_id, context)
    })
    .await
    .map_err(|_| profile_trace_task_error())?
}

#[cfg(debug_assertions)]
#[tauri::command]
pub async fn profile_trace_heartbeat(
    state: State<'_, AppState>,
    session_id: String,
    heartbeat: TraceHeartbeatV2,
) -> Result<(), NativeProfileTraceError> {
    let adapter = clone_native_profile_trace(state.inner())?;
    let control = clone_native_trace(state.inner())?;
    let lifecycle = clone_native_trace_lifecycle(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let _lifecycle = lifecycle
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let heartbeat = heartbeat.validate()?;
        let generation =
            adapter
                .session_generation(&session_id)?
                .ok_or_else(|| NativeProfileTraceError {
                    code: "trace-session-closed",
                    message: "native trace session has already stopped".to_owned(),
                    retryable: false,
                })?;
        adapter.heartbeat(&session_id, heartbeat)?;
        control
            .watchdog_heartbeat(generation, watchdog_heartbeat(heartbeat))
            .map_err(watchdog_error)?;
        Ok(())
    })
    .await
    .map_err(|_| profile_trace_task_error())?
}

#[cfg(debug_assertions)]
#[tauri::command]
pub async fn profile_trace_stop(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<NativeTraceStopResult, NativeProfileTraceError> {
    let adapter = clone_native_profile_trace(state.inner())?;
    let control = clone_native_trace(state.inner())?;
    let lifecycle = clone_native_trace_lifecycle(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let _lifecycle = lifecycle
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        stop_profile_trace_transaction(&adapter, &control, &session_id).map(trace_stop_result)
    })
    .await
    .map_err(|_| profile_trace_task_error())?
}

/// Shared forwarding for short synchronous sends. It clones the current host
/// before invoking the closure.
/// Registrations wait for a render-thread acknowledgement. Keep that wait off
/// the UI thread, just like frame commits and renderer read-backs.
#[cfg(all(test, target_os = "macos"))]
async fn with_blocking_host<T: Send + 'static>(
    state: &AppState,
    f: impl FnOnce(&RenderHost) -> Result<T, HostDead> + Send + 'static,
) -> Result<T, String> {
    let host = clone_host(state)?;
    tauri::async_runtime::spawn_blocking(move || f(&host).map_err(|_| "host dead".to_string()))
        .await
        .map_err(|_| "host dead".to_string())?
}

fn clone_output_host(state: &AppState, request: &Request<'_>) -> Result<Arc<RenderHost>, String> {
    crate::canvas_outputs::host(state, crate::canvas_outputs::output_id(request)?)
}
async fn with_blocking_output<T: Send + 'static>(
    state: &AppState,
    request: &Request<'_>,
    f: impl FnOnce(&RenderHost) -> Result<T, HostDead> + Send + 'static,
) -> Result<T, String> {
    let host = clone_output_host(state, request)?;
    tauri::async_runtime::spawn_blocking(move || f(&host).map_err(|_| "host dead".to_string()))
        .await
        .map_err(|_| "host dead".to_string())?
}
/// Actual on-screen Full-frame completion, read without forcing or blocking a render.
#[tauri::command]
pub async fn read_presentation_state(
    request: Request<'_>,
    state: State<'_, AppState>,
    covered_until_ms: Option<u64>,
    order: State<'_, RequestOrder>,
) -> Result<serde_json::Value, String> {
    let _turn = order.turn(&request).await?;
    let host = clone_output_host(&state, &request)?;
    // A delayed IPC cannot extend the page's opening cover. The native
    // scheduler uses a monotonic deadline from here on.
    let covered_until = covered_until_ms.and_then(|end| {
        use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
        // Zero is the opening watcher's explicit release on cancellation
        // or error. Ordinary reads have no hint and leave the cover alone.
        if end == 0 {
            return Some(Instant::now());
        }
        let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?;
        let left = Duration::from_millis(end).checked_sub(now)?;
        (left <= Duration::from_secs(5)).then(|| Instant::now() + left)
    });
    tauri::async_runtime::spawn_blocking(move || {
        let receipt = host.read_presentation_with_cover(covered_until).map_err(|_| "host dead".to_string())?;
        Ok(serde_json::json!({
            "hostInstance": receipt.host_instance.to_string(),
            "sceneGeneration": receipt.scene_generation.to_string(),
            "presentedSceneGeneration": receipt.presented_scene_generation.map(|value| value.to_string()),
        }))
    }).await.map_err(|error| error.to_string())?
}

fn scene_lease(request: &Request<'_>) -> Option<u128> {
    let lease = request
        .headers()
        .get("x-crystal-scene-lease")?
        .to_str()
        .ok()?;
    if lease.len() != 32 {
        return None;
    }
    u128::from_str_radix(lease, 16).ok().filter(|id| *id != 0)
}

/// `frame_commit`: ONE engine frame's whole command log, applied indivisibly.
/// Raw body (the frame wire format; see `render_core::native_api::frame_commit`).
///
/// WHY IT IS ONE COMMAND. Every per-frame push used to be its own command, and
/// the render loop repaints as soon as its queue drains, which it does between
/// two commands of the same frame, since the webview sends the next only after
/// the previous reply. A half-applied frame was therefore observable: at the end
/// of a drag the committed transform had advanced to the drop position while the
/// gesture overlay still carried the full drag delta, so the node painted at
/// `target + delta` for one frame and snapped back.
///
/// BLOCKING: replies with the frame's delta status (the first rejecting code,
/// else 0), so the blocking round-trip runs on the blocking pool rather than
/// stalling Tauri's main thread.
#[tauri::command]
pub async fn frame_commit(
    state: State<'_, AppState>,
    request: Request<'_>,
    order: State<'_, RequestOrder>,
) -> Result<Response, String> {
    let work = async {
        log_first_command("frame_commit");
        let bytes = raw_body(&request)?;
        let host = clone_output_host(state.inner(), &request)?;
        let lease = scene_lease(&request);
        let camera_generation = request
            .headers()
            .get("x-crystal-camera-generation")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<u32>().ok())
            .unwrap_or_default();
        let bytes = tauri::async_runtime::spawn_blocking(move || {
            host.frame_commit_for_scene(bytes, camera_generation, lease)
                .map_err(|_| "host dead".to_string())
        })
        .await
        .map_err(|_| "host dead".to_string())??;
        Ok(Response::new(bytes))
    };
    order.run(&request, work).await
}

/// A disposable camera sample for presentation while the renderer is busy.
/// The ordered commit still owns the canonical camera and every scene change.
#[tauri::command]
pub fn offer_camera_presentation(
    request: Request<'_>,
    state: State<'_, AppState>,
    owner: &str,
    sequence: u64,
    camera_generation: u32,
    camera: [f32; 6],
) -> Result<(), String> {
    let host = clone_output_host(state.inner(), &request)?;
    host.set_camera_presentation_pose(canvas_owner(owner)?, sequence, camera_generation, camera);
    Ok(())
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn sync_camera_gesture(
    app: tauri::AppHandle,
    request: Request<'_>,
    state: State<'_, AppState>,
    owner: &str,
    camera_generation: u32,
    receipt: Option<crate::platform::macos::camera_gesture::Receipt>,
) -> Result<(), String> {
    use tauri::Manager;
    let host = clone_output_host(state.inner(), &request)?;
    let owner = canvas_owner(owner)?;
    if let Some(routes) = app.try_state::<crate::platform::macos::camera_gesture::GestureRoutes>() {
        routes.sync(&host, owner, camera_generation, receipt);
    }
    Ok(())
}

/// The same Mach host clock that timestamps displayed Metal drawables.
#[cfg(all(target_os = "macos", feature = "e2e-runtime"))]
#[tauri::command]
pub fn sample_display_clock() -> f64 {
    objc2_quartz_core::CACurrentMediaTime() * 1000.
}

/// `frame_presentation`: the presentation result of a `frame_commit` that
/// replied `Pending`. Issued OUTSIDE the ordered frame queue: waiting for a
/// frame to reach the display must never delay the next frame's commit.
#[tauri::command]
pub async fn frame_presentation(
    request: Request<'_>,
    state: State<'_, AppState>,
    ticket: u64,
) -> Result<Response, String> {
    let host = clone_output_host(state.inner(), &request)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        host.frame_presentation(ticket)
            .map_err(|_| "host dead".to_string())
    })
    .await
    .map_err(|_| "host dead".to_string())??;
    Ok(Response::new(bytes))
}

// ── scalar out-of-band commands (JSON args; camelCase→snake_case by macro default) ─

/// `resize_surface`: rebuild the drawable + screen surface at a new DEVICE-px
/// size. `{ width, height }` are `Math.round`ed integers on the TS side.
///
/// BLOCKING: the surface rebuild is a request/reply (the render thread rebuilds
/// the screen + drawable and replies), so it runs on the blocking pool.
#[tauri::command]
pub async fn resize_surface(
    request: Request<'_>,
    state: State<'_, AppState>,
    width: i32,
    height: i32,
    order: State<'_, RequestOrder>,
) -> Result<i32, String> {
    let work = async {
        log_first_command("resize_surface");
        let host = clone_output_host(state.inner(), &request)?;
        tauri::async_runtime::spawn_blocking(move || {
            host.resize_surface(width, height)
                .map_err(|_| "host dead".to_string())
        })
        .await
        .map_err(|_| "host dead".to_string())?
    };
    order.run(&request, work).await
}

/// `set_debug_tiles`: tile-boundary debug overlay toggle. `{ on }`.
#[tauri::command]
pub fn set_debug_tiles(
    request: Request<'_>,
    state: State<AppState>,
    on: bool,
) -> Result<(), String> {
    log_first_command("set_debug_tiles");
    clone_output_host(state.inner(), &request)?
        .set_debug_tiles(on)
        .map_err(|_| "host dead".to_string())
}

/// `set_programs_paused`: pause or resume program animation. `{ paused }`.
#[tauri::command]
pub fn set_programs_paused(
    request: Request<'_>,
    state: State<AppState>,
    paused: bool,
) -> Result<(), String> {
    log_first_command("set_programs_paused");
    clone_output_host(state.inner(), &request)?
        .set_programs_paused(paused)
        .map_err(|_| "host dead".to_string())
}

/// `set_phantom_check`: phantom-tile self-check toggle. `{ on }`.
#[tauri::command]
pub fn set_phantom_check(
    request: Request<'_>,
    state: State<AppState>,
    on: bool,
) -> Result<(), String> {
    log_first_command("set_phantom_check");
    clone_output_host(state.inner(), &request)?
        .set_phantom_check(on)
        .map_err(|_| "host dead".to_string())
}

// ── binary registrations (raw body: LE u32 header ++ bytes) ──────────────────

// A malformed (short-buffer) RAW registration is a benign no-op, NOT a rejection:
// the TS host latches DEAD on ANY rejection of a void call, so returning `Err`
// here would kill the ENTIRE native path over one malformed font/asset. Warn and
// return `Ok(())`: a missing glyph/image is a far smaller failure than dropping
// to WASM for the whole session. (A well-formed registration whose HOST is dead
// still surfaces `Err("host dead")`; that latch is intended.)
//
// A NON-raw body is different: it is a transport regression, not a content
// problem, so `raw_body(&request)?` propagates `Err` and latches dead (loud +
// correct). Only a short RAW buffer takes the benign warn-and-continue path.

/// `register_font`: 20-byte header `[family_id, face_id, weight, style, flags]` ++ TTF bytes.
#[tauri::command]
pub async fn register_font(
    state: State<'_, AppState>,
    request: Request<'_>,
    order: State<'_, RequestOrder>,
) -> Result<(), String> {
    let work = async {
        log_first_command("register_font");
        let body = raw_body(&request)?;
        let Some((family_id, face_id, weight, style, flags, rest)) = parse_font_header(&body)
        else {
            eprintln!("[crystal-native] register_font: short buffer (< 20B header); ignored");
            return Ok(());
        };
        let bytes = rest.to_vec();
        with_blocking_output(state.inner(), &request, move |host| {
            host.register_font(family_id, face_id, bytes, weight, style, flags)
        })
        .await
    };
    order.run(&request, work).await
}

/// `register_asset`: 4-byte header `[id]` ++ encoded (PNG/JPEG/…) bytes.
#[tauri::command]
pub async fn register_asset(
    state: State<'_, AppState>,
    request: Request<'_>,
    order: State<'_, RequestOrder>,
) -> Result<(), String> {
    let work = async {
        log_first_command("register_asset");
        let body = raw_body(&request)?;
        let Some((id, rest)) = parse_asset_header(&body) else {
            eprintln!("[crystal-native] register_asset: short buffer (< 4B header); ignored");
            return Ok(());
        };
        let bytes = rest.to_vec();
        with_blocking_output(state.inner(), &request, move |host| {
            host.register_asset(id, bytes)
        })
        .await
    };
    order.run(&request, work).await
}

/// `register_animation_clip`: 4-byte header `[id]` ++ encoded (PNG/JPEG/…) bytes.
#[tauri::command]
pub async fn register_animation_clip(
    state: State<'_, AppState>,
    request: Request<'_>,
    order: State<'_, RequestOrder>,
) -> Result<(), String> {
    let work = async {
        log_first_command("register_animation_clip");
        let body = raw_body(&request)?;
        let Some((id, rest)) = parse_asset_header(&body) else {
            eprintln!(
                "[crystal-native] register_animation_clip: short buffer (< 4B header); ignored"
            );
            return Ok(());
        };
        let bytes = rest.to_vec();
        with_blocking_output(state.inner(), &request, move |host| {
            host.register_animation_clip(id, bytes)
        })
        .await
    };
    order.run(&request, work).await
}

/// `register_program`: the raw program-definition registration payload (the
/// programs contract's byte layout) → a `REGISTER_PROGRAM_*` status.
#[tauri::command]
pub async fn register_program(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<i32, String> {
    log_first_command("register_program");
    let bytes = raw_body(&request)?;
    with_blocking_output(state.inner(), &request, move |host| {
        host.register_program(bytes)
    })
    .await
}

/// `unregister_program`: `{ id }` → drops the definition behind that wire id.
#[tauri::command]
pub async fn unregister_program(
    state: State<'_, AppState>,
    request: Request<'_>,
    id: u32,
) -> Result<(), String> {
    log_first_command("unregister_program");
    with_blocking_output(state.inner(), &request, move |host| {
        host.unregister_program(id)
    })
    .await
}

/// `register_asset_rgba`: 12-byte header `[id, w, h]` ++ raw RGBA bytes.
#[tauri::command]
pub async fn register_asset_rgba(
    state: State<'_, AppState>,
    request: Request<'_>,
    order: State<'_, RequestOrder>,
) -> Result<(), String> {
    let work = async {
        log_first_command("register_asset_rgba");
        let body = raw_body(&request)?;
        let Some((id, w, h, rest)) = parse_rgba_header(&body) else {
            eprintln!("[crystal-native] register_asset_rgba: short buffer (< 12B header); ignored");
            return Ok(());
        };
        let bytes = rest.to_vec();
        with_blocking_output(state.inner(), &request, move |host| {
            host.register_asset_rgba(id, bytes, w, h)
        })
        .await
    };
    order.run(&request, work).await
}

/// `register_resources`: registrations that waited side by side, applied in their order.
#[tauri::command]
pub async fn register_resources(
    state: State<'_, AppState>,
    request: Request<'_>,
    order: State<'_, RequestOrder>,
) -> Result<(), String> {
    let work = async {
        log_first_command("register_resources");
        let body = raw_body(&request)?;
        if parse_resource_batch(&body).is_none() {
            return Err("malformed resource batch".into());
        }
        with_blocking_output(state.inner(), &request, move |host| {
            for (kind, part) in parse_resource_batch(&body).unwrap_or_default() {
                register_resource(host, kind, part)?;
            }
            Ok(())
        })
        .await
    };
    order.run(&request, work).await
}

/// One part of a batch, as its own command registers it: a short one is ignored.
fn register_resource(host: &RenderHost, kind: u32, part: &[u8]) -> Result<(), HostDead> {
    let registered = match kind {
        0 => parse_font_header(part).map(|(family, face, weight, style, flags, bytes)| {
            host.register_font(family, face, bytes.to_vec(), weight, style, flags)
        }),
        1 => parse_asset_header(part).map(|(id, bytes)| host.register_asset(id, bytes.to_vec())),
        2 => parse_asset_header(part)
            .map(|(id, bytes)| host.register_animation_clip(id, bytes.to_vec())),
        3 => parse_rgba_header(part)
            .map(|(id, w, h, bytes)| host.register_asset_rgba(id, bytes.to_vec(), w, h)),
        _ => None,
    };
    registered.unwrap_or_else(|| {
        eprintln!("[crystal-native] register_resources: unreadable part of kind {kind}; ignored");
        Ok(())
    })
}

// ── value read-backs ─────────────────────────────────────────────────────────

// All four read-backs are request/reply round-trips that block until the render
// thread answers (a snapshot/metrics read renders until `Full` first), so each
// runs on the blocking pool via `spawn_blocking` rather than Tauri's main thread.

/// `text_layout_snapshot`: `{ id }` → the layout snapshot buffer.
#[tauri::command]
pub async fn text_layout_snapshot(
    request: Request<'_>,
    state: State<'_, AppState>,
    id: u32,
) -> Result<Response, String> {
    log_first_command("text_layout_snapshot");
    let host = clone_output_host(state.inner(), &request)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        host.text_layout_snapshot(id)
            .map_err(|_| "host dead".to_string())
    })
    .await
    .map_err(|_| "host dead".to_string())??;
    Ok(Response::new(bytes))
}

/// `read_frame_metrics`: no args → the packed frame-metrics buffer (HUD).
#[tauri::command]
pub async fn read_frame_metrics(
    request: Request<'_>,
    state: State<'_, AppState>,
) -> Result<Response, String> {
    log_first_command("read_frame_metrics");
    let host = clone_output_host(state.inner(), &request)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        host.read_frame_metrics()
            .map_err(|_| "host dead".to_string())
    })
    .await
    .map_err(|_| "host dead".to_string())??;
    Ok(Response::new(bytes))
}

/// `sample_pixels`: `{ x, y, w, h }` (eyedropper sends w=h=1) → RGBA bytes.
#[tauri::command]
pub async fn sample_pixels(
    request: Request<'_>,
    state: State<'_, AppState>,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
) -> Result<Response, String> {
    log_first_command("sample_pixels");
    let host = clone_output_host(state.inner(), &request)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        host.sample_pixels(x, y, w, h)
            .map_err(|_| "host dead".to_string())
    })
    .await
    .map_err(|_| "host dead".to_string())??;
    Ok(Response::new(bytes))
}

/// `read_screen_still`: `{ maxSide }` → `[u32 width, u32 height]` LE ++ RGBA bytes
/// of the settled screen, reduced to at most `maxSide` device pixels a side.
/// Empty when nothing was painted yet or the read failed.
#[tauri::command]
pub async fn read_screen_still(
    request: Request<'_>,
    state: State<'_, AppState>,
    max_side: i32,
) -> Result<Response, String> {
    log_first_command("read_screen_still");
    let host = clone_output_host(state.inner(), &request)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        host.screen_still(max_side)
            .map(|still| still.map_or_else(Vec::new, screen_still_body))
            .map_err(|_| "host dead".to_string())
    })
    .await
    .map_err(|_| "host dead".to_string())??;
    Ok(Response::new(bytes))
}

fn screen_still_body(still: render_core::render::ScreenStill) -> Vec<u8> {
    let mut body = Vec::with_capacity(8 + still.pixels.len());
    body.extend_from_slice(&still.width.to_le_bytes());
    body.extend_from_slice(&still.height.to_le_bytes());
    body.extend_from_slice(&still.pixels);
    body
}

trait StoredExportTicket {
    fn await_outcome(self) -> Result<ExportOutcome, String>;
}

impl StoredExportTicket for ExportTicket {
    fn await_outcome(self) -> Result<ExportOutcome, String> {
        self.wait().map_err(|_| "host dead".to_string())
    }
}

fn await_stored_export<T: StoredExportTicket>(
    tickets: &Mutex<std::collections::HashMap<u32, T>>,
    id: u32,
) -> Result<ExportOutcome, String> {
    let ticket = tickets
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .remove(&id)
        .ok_or_else(|| format!("unknown export request {id}"))?;
    ticket.await_outcome()
}

fn reclaim_stored_export<T>(tickets: &Mutex<std::collections::HashMap<u32, T>>, id: u32) -> bool {
    tickets
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .remove(&id)
        .is_some()
}

/// The command resolves its output owner; this helper only records that owner's receipt.
fn remember_export_ticket(
    tickets: &Mutex<std::collections::HashMap<u32, ExportTicket>>,
    ticket: ExportTicket,
) -> u32 {
    let id = ticket.id;
    tickets
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id, ticket);
    id
}

/// Accept a node raster export and return its stable request id before the bake
/// finishes. The short acceptance round-trip remains ordered with frame commits.
/// `format` 2 is raw straight RGBA8; `time_s` draws programs at that time.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn begin_export_node(
    request: Request<'_>,
    state: State<'_, AppState>,
    id: u32,
    scale: f32,
    format: u32,
    quality: u32,
    contents_only: bool,
    // Program time in seconds; an older frontend omits it, which is time 0.
    time_s: Option<f32>,
) -> Result<u32, String> {
    log_first_command("begin_export_node");
    let host = clone_output_host(state.inner(), &request)?;
    let ticket = tauri::async_runtime::spawn_blocking(move || {
        host.begin_node_export(NodeExportRequest {
            node_id: id,
            scale,
            format,
            quality,
            contents_only,
            time_s: time_s.unwrap_or(0.0),
        })
        .map_err(|_| "host dead".to_string())
    })
    .await
    .map_err(|_| "host dead".to_string())??;
    let tickets = crate::canvas_outputs::export_tickets(
        state.inner(),
        crate::canvas_outputs::output_id(&request)?,
    )?;
    Ok(remember_export_ticket(&tickets, ticket))
}

/// Accept one selected-subtree raster job with its retained scene and text framing.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn begin_export_selection(
    request: Request<'_>,
    state: State<'_, AppState>,
    node_ids: Vec<u32>,
    scale: f32,
    format: u32,
    quality: u32,
    contents_only: bool,
    preview_window: Option<[i32; 4]>,
) -> Result<u32, String> {
    if node_ids.is_empty()
        || node_ids.len() > render_core::render::engine::MAX_SELECTION_EXPORT_ROOTS
    {
        return Err("invalid selection export roots".to_owned());
    }
    let host = clone_output_host(state.inner(), &request)?;
    let ticket = tauri::async_runtime::spawn_blocking(move || {
        host.begin_selection_export(SelectionExportRequest {
            node_ids,
            scale,
            format,
            quality,
            contents_only,
            preview_window,
        })
        .map_err(|_| "host dead".to_string())
    })
    .await
    .map_err(|_| "host dead".to_string())??;
    let tickets = crate::canvas_outputs::export_tickets(
        state.inner(),
        crate::canvas_outputs::output_id(&request)?,
    )?;
    Ok(remember_export_ticket(&tickets, ticket))
}

/// Accept a region raster export using an explicit world-to-screen camera and
/// return its stable request id before the bake finishes.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn begin_export_region(
    request: Request<'_>,
    state: State<'_, AppState>,
    viewport_x: f32,
    viewport_y: f32,
    scale: f32,
    width: f32,
    height: f32,
    dpr: f32,
    background_rgb: u32,
    transparent: Option<bool>,
) -> Result<u32, String> {
    log_first_command("begin_export_region");
    let host = clone_output_host(state.inner(), &request)?;
    let ticket = tauri::async_runtime::spawn_blocking(move || {
        let format = if transparent.unwrap_or(false) {
            RegionExportFormat::TransparentPng
        } else {
            RegionExportFormat::Jpeg
        };
        host.begin_region_export_with_format(
            RegionExportRequest {
                viewport_x,
                viewport_y,
                scale,
                width,
                height,
                dpr,
                background_rgb,
            },
            format,
        )
        .map_err(|_| "host dead".to_string())
    })
    .await
    .map_err(|_| "host dead".to_string())??;
    let tickets = crate::canvas_outputs::export_tickets(
        state.inner(),
        crate::canvas_outputs::output_id(&request)?,
    )?;
    Ok(remember_export_ticket(&tickets, ticket))
}

/// Wait for one addressed export outside AppState locking and outside the
/// frontend's ordered invoke queue.
#[tauri::command]
pub async fn await_export(
    request: Request<'_>,
    state: State<'_, AppState>,
    id: u32,
) -> Result<Response, String> {
    log_first_command("await_export");
    let tickets = crate::canvas_outputs::export_tickets(
        state.inner(),
        crate::canvas_outputs::output_id(&request)?,
    )?;
    let outcome = tauri::async_runtime::spawn_blocking(move || await_stored_export(&tickets, id))
        .await
        .map_err(|_| "host dead".to_string())??;
    Ok(crate::raster_export_frame::raster_export_response(outcome))
}

#[tauri::command]
pub async fn cancel_export(
    request: Request<'_>,
    state: State<'_, AppState>,
    id: u32,
) -> Result<bool, String> {
    log_first_command("cancel_export");
    let tickets = crate::canvas_outputs::export_tickets(
        state.inner(),
        crate::canvas_outputs::output_id(&request)?,
    )?;
    let reclaimed = reclaim_stored_export(&tickets, id);
    let host = clone_output_host(state.inner(), &request)?;
    tauri::async_runtime::spawn_blocking(move || {
        host.cancel_export(id)
            .map(|cancelled| cancelled || reclaimed)
            .map_err(|_| "host dead".to_string())
    })
    .await
    .map_err(|_| "host dead".to_string())?
}

/// `export_node_pdf`: `{ id, contents_only }` → the VECTOR PDF and what emitting
/// it cost. Emits the node subtree as a resolution-independent PDF (a read-back:
/// renders-until-`Full` first) via the krilla emitter. The native twin of the
/// wasm `export_node_pdf` FFI.
///
/// FRAMED, because a Tauri `Response` is one byte run and this call has a typed
/// terminal state plus two success values:
/// `[status: u8][report_len: u32 LE][report JSON, utf-8][pdf bytes]`. The
/// report travels WITH the export it describes: a degradation the emitter
/// recorded and the caller never receives is a silent export, and the wasm side
/// keeps the same promise by publishing its report beside the bytes for the same
/// call. The first byte is the shared [`PdfTerminalStatus`] wire code, so no hard
/// `PdfExportError` collapses to empty bytes.
#[tauri::command]
pub async fn export_node_pdf(
    request: Request<'_>,
    state: State<'_, AppState>,
    id: u32,
    contents_only: bool,
) -> Result<Response, String> {
    log_first_command("export_node_pdf");
    let host = clone_output_host(state.inner(), &request)?;
    let export = tauri::async_runtime::spawn_blocking(move || {
        host.export_node_pdf(id, contents_only)
            .map_err(|_| "host dead".to_string())
    })
    .await
    .map_err(|_| "host dead".to_string())??;

    Ok(Response::new(frame_pdf_export(export)))
}

pub(crate) fn frame_pdf_export(outcome: PdfExportOutcome) -> Vec<u8> {
    let (status, report, bytes) = match outcome {
        PdfExportOutcome::Completed(export) => (
            PdfTerminalStatus::Completed.code(),
            export.report_json.into_bytes(),
            export.bytes,
        ),
        PdfExportOutcome::Failed(failure) => (
            PdfTerminalStatus::for_error(failure.error).code(),
            failure.report.to_json().into_bytes(),
            Vec::new(),
        ),
    };
    let mut framed = Vec::with_capacity(5 + report.len() + bytes.len());
    framed.push(status);
    framed.extend_from_slice(&(report.len() as u32).to_le_bytes());
    framed.extend_from_slice(&report);
    framed.extend_from_slice(&bytes);
    framed
}

// ── canvas geometry (layer frame only; main-thread hop) ──────────────────────

/// Tickets address both an output lifetime and one activation within it. The
/// main output has lifetime zero because its activity survives WebView reloads.
fn canvas_owner(owner: &str) -> Result<(u64, u64), String> {
    let (generation, activation) = owner.split_once(':').unwrap_or(("0", owner));
    Ok((
        generation
            .parse::<u64>()
            .map_err(|error| error.to_string())?,
        activation
            .parse::<u64>()
            .map_err(|error| error.to_string())?,
    ))
}

fn update_canvas_activity(
    activity: &mut crate::canvas_activity::CanvasActivity,
    generation: u64,
    active: bool,
    release_owner: Option<(u64, u64)>,
) -> Result<(Option<String>, bool), String> {
    if active {
        let activation = activity.activate()?;
        let ticket = if generation == 0 {
            activation.to_string()
        } else {
            format!("{generation}:{activation}")
        };
        Ok((Some(ticket), true))
    } else {
        let (owner_generation, activation) = release_owner.expect("validated canvas owner");
        Ok((
            None,
            owner_generation == generation && activity.release(activation),
        ))
    }
}

/// A file starts opening well before the first bulk or activation arrives.
/// This only queues a cancellation. The main thread never disposes the scene.
#[tauri::command]
pub fn cancel_canvas_cleanup(state: State<'_, AppState>) {
    if let Ok(render) = crate::canvas_outputs::host(state.inner(), "main-canvas") {
        let _ = render.cancel_scene_retirement();
    }
}

/// Show an independently addressed native canvas and return its ownership ticket
/// after the main-thread update. A delayed cleanup can only release the matching
/// output lifetime and activation, including after render-thread death.
#[tauri::command]
pub async fn set_canvas_active(
    app: tauri::AppHandle,
    request: Request<'_>,
    active: bool,
    owner: Option<String>,
    order: State<'_, RequestOrder>,
) -> Result<Option<String>, String> {
    let _turn = order.turn(&request).await?;
    let id = crate::canvas_outputs::output_id(&request)?.to_owned();
    log_first_command("set_canvas_active");
    let retired = if !active && id == "main-canvas" {
        scene_lease(&request)
    } else {
        None
    };
    let release_owner = if active {
        None
    } else {
        Some(canvas_owner(
            &owner.ok_or_else(|| "canvas owner required".to_string())?,
        )?)
    };
    let handle = app.clone();
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let result = (|| {
            let state = handle.state::<AppState>();
            let main_layer = state.main_layer.lock().unwrap_or_else(|e| e.into_inner());
            let mut outputs = state
                .canvas_outputs
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            let (ticket, update, layer, render) = if id == "main-canvas" {
                let mut activity = state
                    .canvas_activity
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                let (ticket, update) =
                    update_canvas_activity(&mut activity, 0, active, release_owner)?;
                let render = state.host.lock().unwrap_or_else(|e| e.into_inner()).clone();
                (ticket, update, main_layer.as_ref(), render)
            } else if let Some(output) = outputs.get_mut(&id) {
                let (ticket, update) = update_canvas_activity(
                    &mut output.activity,
                    output.generation,
                    active,
                    release_owner,
                )?;
                (
                    ticket,
                    update,
                    Some(&output.layer),
                    Some(Arc::clone(&output.host)),
                )
            } else if active {
                return Err("canvas output is closed".to_owned());
            } else {
                // A side output may be removed while its activation reply is
                // pending. Its delayed release has no remaining layer to hide.
                return Ok(None);
            };
            if update {
                // Admission follows the accepted owner transition. A stale
                // release must not suspend a replacement's render host either.
                if let Some(render) = render {
                    render.set_camera_presentation_owner(
                        ticket.as_deref().map(canvas_owner).transpose()?,
                    );
                    let _ = render.set_resource_activity(active, retired);
                }
                #[cfg(any(target_os = "macos", target_os = "ios"))]
                if let Some(layer) = layer {
                    // SAFETY: visibility is a main-role layer-tree mutation,
                    // executing only through run_on_main_thread.
                    let layer = unsafe { layer.as_raw_unchecked() };
                    crate::platform::apple::layer::set_layer_active(layer, active);
                }
                #[cfg(not(target_vendor = "apple"))]
                if let Some(layer) = layer {
                    layer.set_active(active);
                }
            }
            Ok::<_, String>(ticket)
        })();
        let _ = tx.send(result);
    })
    .map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv().map_err(|error| error.to_string())?)
        .await
        .map_err(|error| error.to_string())?
}

/// The OS this shell was BUILT for.
///
/// The frontend must never derive its own OS identity (no `navigator.platform`
/// / user-agent sniffing: iPadOS reports itself as a Mac). Compile-time `cfg`
/// is the only authority, so the webview asks for it instead of guessing.
#[tauri::command]
pub fn host_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "ios") {
        "ios"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "other"
    }
}

#[cfg(not(feature = "release-preview"))]
#[tauri::command]
pub fn app_update_preferences(app: tauri::AppHandle) -> Option<serde_json::Value> {
    #[cfg(target_os = "macos")]
    return crate::app_updates::preferences(&app);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        None
    }
}

#[cfg(not(feature = "release-preview"))]
#[tauri::command]
pub fn app_update_set_channel(
    app: tauri::AppHandle,
    channel: String,
) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "macos")]
    return crate::app_updates::set_channel(&app, &channel);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, channel);
        Err("Update channels unavailable".into())
    }
}

/// A read-only snapshot also covers updates completed before the webview subscribed.
#[cfg(not(feature = "release-preview"))]
#[tauri::command]
pub fn app_update_ready(app: tauri::AppHandle) -> Option<String> {
    #[cfg(desktop)]
    {
        crate::app_updates::ready(&app)
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        None
    }
}

#[cfg(not(feature = "release-preview"))]
#[tauri::command]
pub fn app_update_restart(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        crate::app_updates::restart(&app)
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Err("Desktop updates are not supported on this platform".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn visibility_owners_remain_independent_across_outputs() {
        let mut main = crate::canvas_activity::CanvasActivity::default();
        let mut side = crate::canvas_activity::CanvasActivity::default();
        let main_owner = update_canvas_activity(&mut main, 0, true, None)
            .unwrap()
            .0
            .unwrap();
        let side_owner = update_canvas_activity(&mut side, 1, true, None)
            .unwrap()
            .0
            .unwrap();
        assert!(
            update_canvas_activity(
                &mut main,
                0,
                false,
                Some(canvas_owner(&main_owner).unwrap())
            )
            .unwrap()
            .1
        );
        assert!(
            update_canvas_activity(
                &mut side,
                1,
                false,
                Some(canvas_owner(&side_owner).unwrap())
            )
            .unwrap()
            .1
        );
    }

    #[test]
    fn a_delayed_release_cannot_hide_a_recreated_output() {
        let mut old = crate::canvas_activity::CanvasActivity::default();
        let mut replacement = crate::canvas_activity::CanvasActivity::default();
        let old_owner = update_canvas_activity(&mut old, 1, true, None)
            .unwrap()
            .0
            .unwrap();
        let replacement_owner = update_canvas_activity(&mut replacement, 2, true, None)
            .unwrap()
            .0
            .unwrap();
        assert!(
            !update_canvas_activity(
                &mut replacement,
                2,
                false,
                Some(canvas_owner(&old_owner).unwrap())
            )
            .unwrap()
            .1
        );
        assert!(
            update_canvas_activity(
                &mut replacement,
                2,
                false,
                Some(canvas_owner(&replacement_owner).unwrap())
            )
            .unwrap()
            .1
        );
    }

    #[test]
    fn generation_mismatch_never_finalizes_adapter_and_fresh_start_reconciles_idle_watchdog() {
        use crate::native_profile_trace::NativeBatchAppender;

        struct NoopAppender;

        impl NativeBatchAppender for NoopAppender {
            fn active_session_id(&self) -> Option<String> {
                Some("profile-start-cleanup".to_owned())
            }

            fn append_native_ndjson(
                &self,
                _session_id: &str,
                _ndjson: Vec<u8>,
            ) -> Result<(), NativeProfileTraceError> {
                Ok(())
            }
        }

        let adapter = NativeProfileTraceAdapter::new(Arc::new(NoopAppender)).unwrap();
        let context = TraceSessionContextV2 {
            advertised_heartbeat_interval_ms: 250,
        };
        adapter.start("profile-start-cleanup", context).unwrap();
        let control = NativeTraceControl::default();
        control.start_watchdog(99, 250).unwrap();

        let mismatch = stop_profile_trace_transaction(&adapter, &control, "profile-start-cleanup")
            .unwrap_err();
        assert_eq!(mismatch.code, "native-watchdog-session");
        assert_eq!(
            adapter.session_generation("profile-start-cleanup").unwrap(),
            Some(1)
        );

        start_profile_trace_transaction(&adapter, &control, "profile-start-cleanup", context)
            .unwrap();
        assert_eq!(
            control.stop_watchdog(99),
            Err(WatchdogError::InvalidSession),
        );
        stop_profile_trace_transaction(&adapter, &control, "profile-start-cleanup").unwrap();
        assert_eq!(
            adapter.session_generation("profile-start-cleanup").unwrap(),
            None,
        );
    }

    #[test]
    fn unresolved_orphan_watchdog_blocks_adapter_start_without_discarding_evidence() {
        use std::sync::atomic::{AtomicU64, Ordering};

        use crate::native_profile_trace::NativeBatchAppender;
        use render_core::trace::{
            NativeTraceRuntime, TraceClock, TraceRecorderConfig, TraceSinkStatus,
            WatchdogTickOutcome,
        };

        struct NoopAppender;

        impl NativeBatchAppender for NoopAppender {
            fn active_session_id(&self) -> Option<String> {
                Some("profile-blocked-start".to_owned())
            }

            fn append_native_ndjson(
                &self,
                _session_id: &str,
                _ndjson: Vec<u8>,
            ) -> Result<(), NativeProfileTraceError> {
                Ok(())
            }
        }

        #[derive(Default)]
        struct ManualClock(AtomicU64);

        impl TraceClock for ManualClock {
            fn now_ms(&self) -> u64 {
                self.0.load(Ordering::Acquire)
            }
        }

        let adapter = NativeProfileTraceAdapter::new(Arc::new(NoopAppender)).unwrap();
        let clock = Arc::new(ManualClock::default());
        let runtime = NativeTraceRuntime::with_clock(
            TraceRecorderConfig::default(),
            Arc::new(adapter.sink()),
            clock.clone(),
        );
        let control = runtime.control();
        control.start_watchdog(99, 250).unwrap();
        clock.0.store(1_000, Ordering::Release);
        assert_eq!(
            control.watchdog_tick(),
            WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Closed),
        );

        let error = start_profile_trace_transaction(
            &adapter,
            &control,
            "profile-blocked-start",
            TraceSessionContextV2 {
                advertised_heartbeat_interval_ms: 250,
            },
        )
        .unwrap_err();
        assert_eq!(error.code, "native-trace-cleanup-pending");
        assert!(error.retryable);
        assert!(error.message.contains("watchdog cleanup pending"));
        assert_eq!(
            adapter
                .session_generation("profile-blocked-start")
                .unwrap_err()
                .code,
            "no-active-trace-session",
        );
        assert_eq!(
            control.stop_watchdog(99),
            Err(WatchdogError::SinkUnavailable),
        );
    }

    #[test]
    fn stop_reconciles_worker_failure_before_flushing_watchdog_evidence() {
        use std::sync::atomic::{AtomicU64, Ordering};
        use std::sync::Condvar;

        use crate::native_profile_trace::NativeBatchAppender;
        use render_core::trace::{
            NativeTraceRuntime, TraceBatch, TraceClock, TraceRecord, TraceRecorderConfig,
            TraceSink, TraceSinkStatus, WatchdogTickOutcome,
        };

        #[derive(Default)]
        struct AppenderState {
            recovered: bool,
            failure_observed: bool,
            attempts: Vec<Vec<u8>>,
            persisted: Vec<Vec<u8>>,
        }

        #[derive(Default)]
        struct RecoveringAppender {
            state: Mutex<AppenderState>,
            changed: Condvar,
        }

        impl RecoveringAppender {
            fn wait_until_failure(&self) {
                let mut state = self.state.lock().unwrap();
                while !state.failure_observed {
                    state = self.changed.wait(state).unwrap();
                }
            }

            fn recover(&self) {
                self.state.lock().unwrap().recovered = true;
            }
        }

        impl NativeBatchAppender for RecoveringAppender {
            fn active_session_id(&self) -> Option<String> {
                Some("profile-stop-reconcile".to_owned())
            }

            fn append_native_ndjson(
                &self,
                _session_id: &str,
                ndjson: Vec<u8>,
            ) -> Result<(), NativeProfileTraceError> {
                let mut state = self.state.lock().unwrap();
                state.attempts.push(ndjson.clone());
                if !state.recovered {
                    state.failure_observed = true;
                    self.changed.notify_all();
                    return Err(NativeProfileTraceError {
                        code: "profile-io",
                        message: "injected retained persistence failure".to_owned(),
                        retryable: true,
                    });
                }
                state.persisted.push(ndjson);
                Ok(())
            }
        }

        #[derive(Default)]
        struct ManualClock(AtomicU64);

        impl TraceClock for ManualClock {
            fn now_ms(&self) -> u64 {
                self.0.load(Ordering::Acquire)
            }
        }

        let appender = Arc::new(RecoveringAppender::default());
        let adapter = NativeProfileTraceAdapter::new(Arc::clone(&appender)).unwrap();
        let context = TraceSessionContextV2 {
            advertised_heartbeat_interval_ms: 250,
        };
        adapter.start("profile-stop-reconcile", context).unwrap();
        let generation = adapter
            .session_generation("profile-stop-reconcile")
            .unwrap()
            .unwrap();
        let clock = Arc::new(ManualClock::default());
        let runtime = NativeTraceRuntime::with_clock(
            TraceRecorderConfig::default(),
            Arc::new(adapter.sink()),
            clock.clone(),
        );
        let control = runtime.control();
        control.start_watchdog(generation, 250).unwrap();
        let mut frame = TraceRecord::new(
            render_core::trace::generated_schema_v2::TRACE_RECORD_KIND_FRAME_SUMMARY,
            render_core::trace::generated_schema_v2::TRACE_PRIORITY_PERFORMANCE,
            7,
        );
        frame.producer_seq = 1;
        assert_eq!(
            adapter
                .sink()
                .try_emit(TraceBatch::encode(&[frame]).unwrap()),
            TraceSinkStatus::Accepted,
        );
        appender.wait_until_failure();
        clock.0.store(1_000, Ordering::Release);
        assert_eq!(
            control.watchdog_tick(),
            WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Full),
        );

        appender.recover();
        stop_profile_trace_transaction(&adapter, &control, "profile-stop-reconcile").unwrap();

        let state = appender.state.lock().unwrap();
        assert!(state.attempts.len() >= 4);
        assert_eq!(state.attempts[0], state.attempts[1]);
        let kinds = state
            .persisted
            .iter()
            .flat_map(|bytes| std::str::from_utf8(bytes).unwrap().lines())
            .map(|line| {
                serde_json::from_str::<serde_json::Value>(line).unwrap()["kind"]
                    .as_str()
                    .unwrap()
                    .to_owned()
            })
            .collect::<Vec<_>>();
        assert_eq!(
            kinds
                .iter()
                .filter(|kind| kind.as_str() == "frame-summary")
                .count(),
            1,
        );
        assert_eq!(kinds.first().map(String::as_str), Some("frame-summary"));
        assert!(kinds.iter().any(|kind| kind == "incident-start"));
        assert!(kinds.iter().any(|kind| kind == "incident-stop"));
        assert_eq!(
            adapter
                .session_generation("profile-stop-reconcile")
                .unwrap(),
            None,
        );
    }

    #[test]
    fn stop_transaction_returns_the_runtime_terminal_loss_ledger() {
        use crate::native_profile_trace::NativeBatchAppender;
        use render_core::trace::{
            NativeTraceRuntime, TraceRecord, TraceRecorderConfig, TraceSinkStatus,
        };

        struct NoopAppender;

        impl NativeBatchAppender for NoopAppender {
            fn active_session_id(&self) -> Option<String> {
                Some("profile-terminal-ledger".to_owned())
            }

            fn append_native_ndjson(
                &self,
                _session_id: &str,
                _ndjson: Vec<u8>,
            ) -> Result<(), NativeProfileTraceError> {
                Ok(())
            }
        }

        let adapter = NativeProfileTraceAdapter::new(Arc::new(NoopAppender)).unwrap();
        adapter
            .start(
                "profile-terminal-ledger",
                TraceSessionContextV2 {
                    advertised_heartbeat_interval_ms: 250,
                },
            )
            .unwrap();
        let generation = adapter
            .session_generation("profile-terminal-ledger")
            .unwrap()
            .unwrap();
        let bytes = TraceRecord::native_bytes();
        let mut runtime = NativeTraceRuntime::new(
            TraceRecorderConfig {
                light_max_bytes: bytes,
                incident_max_bytes: bytes,
                ..TraceRecorderConfig::default()
            },
            Arc::new(adapter.sink()),
        );
        let control = runtime.control();
        control.start_watchdog(generation, 250).unwrap();
        assert!(runtime
            .record(TraceRecord::new(
                render_core::trace::generated_schema_v2::TRACE_RECORD_KIND_FRAME_SUMMARY,
                render_core::trace::generated_schema_v2::TRACE_PRIORITY_PERFORMANCE,
                71,
            ))
            .is_some());
        assert!(runtime
            .record(TraceRecord::new(
                render_core::trace::generated_schema_v2::TRACE_RECORD_KIND_FRAME_SUMMARY,
                render_core::trace::generated_schema_v2::TRACE_PRIORITY_PERFORMANCE,
                72,
            ))
            .is_none());
        assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);

        let losses =
            stop_profile_trace_transaction(&adapter, &control, "profile-terminal-ledger").unwrap();

        assert_eq!(
            losses,
            vec![(
                render_core::trace::generated_schema_v2::TRACE_LOSS_SOURCE_NATIVE_RECORDER,
                1,
                1,
            )],
        );
        assert_eq!(
            serde_json::to_value(trace_stop_result(losses)).unwrap(),
            serde_json::json!({
                "losses": [{
                    "source": "native-recorder",
                    "count": 1,
                    "reported": 1,
                }],
            }),
        );
    }

    #[test]
    fn stop_transaction_carries_unreported_runtime_loss_when_final_health_is_unavailable() {
        use std::collections::VecDeque;

        use crate::native_profile_trace::NativeBatchAppender;
        use render_core::trace::{
            NativeTraceRuntime, TraceBatch, TraceRecord, TraceRecorderConfig, TraceSink,
            TraceSinkStatus,
        };

        struct NoopAppender;

        impl NativeBatchAppender for NoopAppender {
            fn active_session_id(&self) -> Option<String> {
                Some("profile-unreported-terminal-ledger".to_owned())
            }

            fn append_native_ndjson(
                &self,
                _session_id: &str,
                _ndjson: Vec<u8>,
            ) -> Result<(), NativeProfileTraceError> {
                Ok(())
            }
        }

        struct ScriptedSink(Mutex<VecDeque<TraceSinkStatus>>);

        impl TraceSink for ScriptedSink {
            fn try_emit(&self, _batch: TraceBatch) -> TraceSinkStatus {
                self.0.lock().unwrap().pop_front().unwrap()
            }
        }

        let adapter = NativeProfileTraceAdapter::new(Arc::new(NoopAppender)).unwrap();
        adapter
            .start(
                "profile-unreported-terminal-ledger",
                TraceSessionContextV2 {
                    advertised_heartbeat_interval_ms: 250,
                },
            )
            .unwrap();
        let generation = adapter
            .session_generation("profile-unreported-terminal-ledger")
            .unwrap()
            .unwrap();
        let sink = Arc::new(ScriptedSink(Mutex::new(VecDeque::from([
            TraceSinkStatus::Full,
            TraceSinkStatus::Accepted,
            TraceSinkStatus::Closed,
        ]))));
        let mut runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink);
        let control = runtime.control();
        control.start_watchdog(generation, 250).unwrap();
        runtime.record(TraceRecord::new(
            render_core::trace::generated_schema_v2::TRACE_RECORD_KIND_FRAME_SUMMARY,
            render_core::trace::generated_schema_v2::TRACE_PRIORITY_PERFORMANCE,
            73,
        ));
        assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Full);
        assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
        assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Closed);

        let losses = stop_profile_trace_transaction(
            &adapter,
            &control,
            "profile-unreported-terminal-ledger",
        )
        .unwrap();

        assert_eq!(
            losses,
            vec![(
                render_core::trace::generated_schema_v2::TRACE_LOSS_SOURCE_NATIVE_RUNTIME,
                3,
                1,
            )],
        );
        assert_eq!(
            serde_json::to_value(trace_stop_result(losses)).unwrap(),
            serde_json::json!({
                "losses": [{
                    "source": "native-runtime",
                    "count": 3,
                    "reported": 1,
                }],
            }),
        );
    }

    #[cfg(target_os = "macos")]
    #[derive(Clone, Copy)]
    enum RegistrationCase {
        Font,
        EncodedAsset,
        Rgba,
    }

    /// Run one registration exactly the way its command does: through
    /// the command's async forwarding. Its first poll must yield on the calling
    /// thread while acknowledgement and host-death propagation remain intact.
    #[cfg(target_os = "macos")]
    fn spawn_gated_registration(
        kind: RegistrationCase,
        state: Arc<AppState>,
        id: u32,
    ) -> std::thread::JoinHandle<Result<(), String>> {
        use std::future::Future;
        let mut registration = Box::pin(async move {
            with_blocking_host(&state, move |host| match kind {
                RegistrationCase::Font => host.register_font(
                    id,
                    id,
                    include_bytes!(
                        "../../../../packages/render-core/src/text/text_fonts/Inter-Regular.ttf"
                    )
                    .to_vec(),
                    400,
                    0,
                    0,
                ),
                RegistrationCase::EncodedAsset => host.register_asset(id, vec![137, 80, 78, 71]),
                RegistrationCase::Rgba => host.register_asset_rgba(id, vec![255, 0, 0, 255], 1, 1),
            })
            .await
        });
        let mut context = std::task::Context::from_waker(std::task::Waker::noop());
        assert!(
            registration.as_mut().poll(&mut context).is_pending(),
            "registration must yield without waiting on the calling thread"
        );
        std::thread::spawn(move || tauri::async_runtime::block_on(registration))
    }

    #[cfg(target_os = "macos")]
    fn finishes_within<T>(
        handle: &std::thread::JoinHandle<T>,
        timeout: std::time::Duration,
    ) -> bool {
        let deadline = std::time::Instant::now() + timeout;
        while std::time::Instant::now() < deadline {
            if handle.is_finished() {
                return true;
            }
            std::thread::yield_now();
        }
        handle.is_finished()
    }

    #[cfg(target_os = "macos")]
    fn registration_command_waits_for_real_render_thread_ack_and_propagates_death(
        kind: RegistrationCase,
    ) {
        use render_core::native_api::{
            HostConfig, OffscreenTarget, RegistrationAckGate, RenderDrivePolicy,
        };
        use render_core::render::Viewport;
        use std::time::Duration;

        let gate = RegistrationAckGate::default();
        let host = RenderHost::spawn_with_registration_ack_gate(
            || OffscreenTarget::build_metal(1, 1),
            HostConfig {
                viewport: Viewport {
                    scale: 1.0,
                    dpr: 1.0,
                    surface_w: 1.0,
                    surface_h: 1.0,
                    ..Viewport::default()
                },
                budget: None,
                frame_budget_ms: 16.0,
                render_drive: RenderDrivePolicy::Explicit,
            },
            gate.clone(),
        )
        .expect("real Metal render host");
        let state = Arc::new(AppState {
            host: Mutex::new(Some(Arc::new(host))),
            canvas_outputs: Mutex::new(std::collections::HashMap::new()),
            detached_sessions: crate::production_detached_sessions(),
            export_tickets: Arc::new(Mutex::new(std::collections::HashMap::new())),
            main_layer: Mutex::new(None),
            canvas_activity: Mutex::new(crate::canvas_activity::CanvasActivity::default()),
            native_webview: Mutex::new(None),
            #[cfg(debug_assertions)]
            native_trace: Mutex::new(None),
            #[cfg(debug_assertions)]
            native_watchdog: Mutex::new(None),
            #[cfg(debug_assertions)]
            native_profile_trace: Mutex::new(None),
            #[cfg(debug_assertions)]
            native_trace_lifecycle: Arc::new(Mutex::new(())),
        });

        let acknowledged = spawn_gated_registration(kind, Arc::clone(&state), 1);
        assert!(gate.wait_until_entered(1, Duration::from_secs(5)));
        let acknowledged_early = finishes_within(&acknowledged, Duration::from_millis(100));
        gate.release_next();
        let acknowledged_result = acknowledged.join().unwrap();
        assert!(
            !acknowledged_early,
            "visible command returned before render-thread acknowledgement"
        );
        assert_eq!(acknowledged_result, Ok(()));

        let dead = spawn_gated_registration(kind, Arc::clone(&state), 2);
        assert!(gate.wait_until_entered(2, Duration::from_secs(5)));
        let dead_early = finishes_within(&dead, Duration::from_millis(100));
        gate.panic_next();
        let dead_result = dead.join().unwrap();
        assert!(!dead_early);
        assert_eq!(dead_result, Err("host dead".to_owned()));

        if let Some(host) = state
            .host
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .take()
        {
            if let Some(owned) = Arc::into_inner(host) {
                owned.shutdown();
            }
        };
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn register_font_waits_for_real_render_thread_ack_and_propagates_host_dead() {
        registration_command_waits_for_real_render_thread_ack_and_propagates_death(
            RegistrationCase::Font,
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn register_encoded_asset_waits_for_real_render_thread_ack_and_propagates_host_dead() {
        registration_command_waits_for_real_render_thread_ack_and_propagates_death(
            RegistrationCase::EncodedAsset,
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn register_rgba_waits_for_real_render_thread_ack_and_propagates_host_dead() {
        registration_command_waits_for_real_render_thread_ack_and_propagates_death(
            RegistrationCase::Rgba,
        );
    }

    #[test]
    fn parse_font_header_reads_five_u32s_then_body() {
        // [family=7, face=99, weight=700, style=1, flags=0b11] LE ++ [0xAA, 0xBB]
        let mut buf = Vec::new();
        buf.extend_from_slice(&7u32.to_le_bytes());
        buf.extend_from_slice(&99u32.to_le_bytes());
        buf.extend_from_slice(&700u32.to_le_bytes());
        buf.extend_from_slice(&1u32.to_le_bytes());
        buf.extend_from_slice(&0b11u32.to_le_bytes());
        buf.extend_from_slice(&[0xAA, 0xBB]);

        let (family_id, face_id, weight, style, flags, rest) =
            parse_font_header(&buf).expect("valid 20B header");
        assert_eq!(family_id, 7);
        assert_eq!(face_id, 99);
        assert_eq!(weight, 700);
        assert_eq!(style, 1);
        assert_eq!(flags, 0b11);
        assert_eq!(rest, &[0xAA, 0xBB]);
    }

    #[test]
    fn a_resource_batch_is_read_in_order_and_only_whole() {
        let part = |kind: u32, bytes: &[u8]| {
            let mut part = kind.to_le_bytes().to_vec();
            part.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
            part.extend_from_slice(bytes);
            part
        };
        let batch = [part(1, &[7, 0, 0, 0, 9]), part(0, &[]), part(3, &[1; 12])].concat();
        assert_eq!(
            parse_resource_batch(&batch),
            Some(vec![
                (1, &[7, 0, 0, 0, 9][..]),
                (0, &[][..]),
                (3, &[1; 12][..])
            ])
        );
        assert_eq!(parse_resource_batch(&[]), Some(vec![]));
        for cut in [1, 7, batch.len() - 1] {
            assert_eq!(parse_resource_batch(&batch[..cut]), None, "{cut}");
        }
    }

    #[test]
    fn parse_font_header_narrows_style_and_flags_to_u8() {
        // High bits set ABOVE the low byte must be truncated by the `as u8` cast:
        // 0x0000_0101 → 1 (not 0x101), 0x0000_FF02 → 2 (not 0xFF02). A value whose
        // low byte equals the whole value (e.g. 0x0000_0001) would NOT pin the
        // truncation, so both slots carry non-zero upper bits here.
        let mut buf = Vec::new();
        buf.extend_from_slice(&1u32.to_le_bytes());
        buf.extend_from_slice(&2u32.to_le_bytes());
        buf.extend_from_slice(&400u32.to_le_bytes());
        buf.extend_from_slice(&0x0000_0101u32.to_le_bytes());
        buf.extend_from_slice(&0x0000_FF02u32.to_le_bytes());
        let (_, _, _, style, flags, rest) = parse_font_header(&buf).expect("valid header");
        assert_eq!(style, 1, "0x0000_0101 truncates to low byte 0x01");
        assert_eq!(flags, 2, "0x0000_FF02 truncates to low byte 0x02");
        assert!(rest.is_empty(), "exactly-header buffer has empty body");
    }

    #[test]
    fn parse_font_header_rejects_short_buffer() {
        assert!(parse_font_header(&[0u8; 19]).is_none());
        assert!(parse_font_header(&[]).is_none());
    }

    #[test]
    fn parse_asset_header_reads_id_then_body() {
        let mut buf = Vec::new();
        buf.extend_from_slice(&42u32.to_le_bytes());
        buf.extend_from_slice(&[1, 2, 3, 4, 5]);
        let (id, rest) = parse_asset_header(&buf).expect("valid 4B header");
        assert_eq!(id, 42);
        assert_eq!(rest, &[1, 2, 3, 4, 5]);
    }

    #[test]
    fn parse_asset_header_rejects_short_buffer() {
        assert!(parse_asset_header(&[0u8; 3]).is_none());
    }

    #[test]
    fn parse_rgba_header_reads_id_w_h_then_body() {
        let mut buf = Vec::new();
        buf.extend_from_slice(&9u32.to_le_bytes());
        buf.extend_from_slice(&2u32.to_le_bytes());
        buf.extend_from_slice(&2u32.to_le_bytes());
        buf.extend_from_slice(&[0xFF; 16]); // 2x2 RGBA
        let (id, w, h, rest) = parse_rgba_header(&buf).expect("valid 12B header");
        assert_eq!(id, 9);
        assert_eq!(w, 2);
        assert_eq!(h, 2);
        assert_eq!(rest.len(), 16);
    }

    #[test]
    fn parse_rgba_header_rejects_short_buffer() {
        assert!(parse_rgba_header(&[0u8; 11]).is_none());
    }

    #[test]
    fn native_pdf_frame_preserves_wasm_terminal_status_vocabulary() {
        use render_core::export::pdf::{PdfExportError, PdfExportFailure};
        use render_core::native_api::{PdfExport, PdfExportOutcome};

        assert_eq!(
            frame_pdf_export(PdfExportOutcome::Completed(PdfExport {
                bytes: vec![1, 2],
                report_json: "[]".to_string(),
            })),
            vec![3, 2, 0, 0, 0, b'[', b']', 1, 2],
        );
        assert_eq!(
            frame_pdf_export(PdfExportOutcome::Failed(PdfExportFailure::from(
                PdfExportError::SceneWalkLimit,
            ))),
            vec![7, 2, 0, 0, 0, b'[', b']'],
        );
        assert_eq!(
            frame_pdf_export(PdfExportOutcome::Failed(PdfExportFailure::from(
                PdfExportError::SceneCycle,
            ))),
            vec![8, 2, 0, 0, 0, b'[', b']'],
        );
        assert_eq!(
            frame_pdf_export(PdfExportOutcome::Failed(PdfExportFailure::from(
                PdfExportError::ResourceBytes,
            ))),
            vec![9, 2, 0, 0, 0, b'[', b']'],
        );
        for error in [
            PdfExportError::UnknownNode,
            PdfExportError::HiddenRoot,
            PdfExportError::EmptyBounds,
            PdfExportError::Unsupported("font-bytes-unavailable"),
            PdfExportError::Serialization,
        ] {
            assert_eq!(
                frame_pdf_export(PdfExportOutcome::Failed(PdfExportFailure::from(error))),
                vec![6, 2, 0, 0, 0, b'[', b']'],
            );
        }
    }

    struct BlockingTicket {
        started: std::sync::mpsc::SyncSender<()>,
        release: std::sync::mpsc::Receiver<()>,
    }

    impl StoredExportTicket for BlockingTicket {
        fn await_outcome(self) -> Result<ExportOutcome, String> {
            self.started.send(()).expect("test observes wait start");
            self.release.recv().expect("test releases wait");
            Ok(ExportOutcome::Cancelled)
        }
    }

    #[test]
    fn awaiting_an_export_does_not_hold_the_ticket_registry_lock() {
        let (started_tx, started_rx) = std::sync::mpsc::sync_channel(1);
        let (release_tx, release_rx) = std::sync::mpsc::sync_channel(1);
        let id = 7;
        let tickets = Arc::new(Mutex::new(std::collections::HashMap::from([(
            id,
            BlockingTicket {
                started: started_tx,
                release: release_rx,
            },
        )])));
        let waiter_tickets = Arc::clone(&tickets);
        let waiter = std::thread::spawn(move || await_stored_export(&waiter_tickets, id));

        started_rx.recv().expect("wait started");
        let lock_released = tickets.try_lock().is_ok();
        release_tx.send(()).expect("release wait");
        let _ = waiter
            .join()
            .expect("waiter exits")
            .expect("terminal outcome");

        assert!(
            lock_released,
            "the ticket registry stays unlocked while the export waits"
        );
    }

    #[test]
    fn reclaiming_an_export_removes_its_stored_ticket() {
        let (started_tx, _started_rx) = std::sync::mpsc::sync_channel(1);
        let (_release_tx, release_rx) = std::sync::mpsc::sync_channel(1);
        let id = 11;
        let tickets = Mutex::new(std::collections::HashMap::from([(
            id,
            BlockingTicket {
                started: started_tx,
                release: release_rx,
            },
        )]));

        assert!(reclaim_stored_export(&tickets, id));
        assert!(!reclaim_stored_export(&tickets, id));
        let error = match await_stored_export(&tickets, id) {
            Ok(_) => panic!("a reclaimed ticket cannot be awaited"),
            Err(error) => error,
        };
        assert!(error.contains("unknown export request"));
    }
}
