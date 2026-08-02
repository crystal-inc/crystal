//! The render-core command surface over Tauri IPC.
//!
//! One `#[tauri::command]` per row of the COMMAND PROTOCOL table documented in
//! `apps/native/src/host/tauriRenderCoreHost.ts`. The
//! TS host (`createTauriRenderCoreHost`) SENDS these; we receive them and forward
//! into the render-core `RenderHost` living in [`crate::AppState`].
//!
//! ## Transport shapes (from the TS table)
//! - Binary payloads (`apply_deltas`, `set_chrome`, `register_font` / `_asset` /
//!   `_asset_rgba`) arrive as the raw invoke BODY — read via
//!   `tauri::ipc::Request` / `InvokeBody::Raw`. The
//!   scalar companions that must ride WITH a binary body are packed as a
//!   little-endian `u32` HEADER prefixed to the bytes (font 16B, asset 4B, rgba
//!   12B) — the pure [`parse_font_header`] / [`parse_asset_header`] /
//!   [`parse_rgba_header`] functions below split them (unit-tested).
//! - Scalar-only calls pass a plain JSON args object; Tauri's command macro
//!   maps the TS camelCase keys onto our snake_case params (default
//!   `rename_all = "camelCase"`), so `{ bgColor, dotColor }` → `bg_color,
//!   dot_color`. Single-word keys (`x`, `w`, `dpr`, `id`, `r0`…) are unaffected.
//! - Buffer read-backs (`text_layout_snapshot`, `read_frame_metrics`,
//!   `sample_pixels`) reply with `tauri::ipc::Response::new(bytes)`;
//!   `text_extents` replies with a JSON `[w, h]` array.
//!
//! ## Liveness contract
//! Every host-forwarding command maps a missing host (`None`) or a dead render
//! thread (`Err(HostDead)`) to `Err("host dead")`. On the TS side ANY rejection
//! of a fire-and-forget void call latches the host DEAD once and surfaces a fatal
//! renderer state — so a rejection is the designed failure signal, not an error
//! to swallow. `apply_deltas` is the one value call whose rejection the TS maps to
//! render-core's `-100` status (then idles); the void calls just latch.

use std::sync::{Arc, Mutex};

use render_core::native_api::{HostDead, RenderHost};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Manager, State};

use crate::AppState;

// ── integration-proof instrument (debug builds only) ─────────────────────────

/// Log the FIRST time each command name is invoked. In a headless native session,
/// a growing `[cmd] first …` stream on stderr is the evidence that the native
/// backend was selected TS-side and its command flow is reaching the Rust host
/// alive. Only in debug builds; a no-op in release.
#[cfg(debug_assertions)]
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

#[cfg(not(debug_assertions))]
pub(crate) fn log_first_command(_name: &'static str) {}

// ── pure header parsers (unit-tested; TS packs each scalar as a FULL u32 LE) ──

/// Read a little-endian `u32` at byte offset `off` (caller guarantees room).
fn read_u32_le(buf: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

/// Split a `register_font` body: a 16-byte header of four LE `u32`s
/// `[id, weight, style(italic?1:0), flags]` followed by the TTF bytes. `style`
/// and `flags` are packed as full `u32`s by the TS side but are narrow values, so
/// they are truncated to `u8` (`flags`: bit0 isFallback, bit1 isEmoji; `style`:
/// 0 upright / 1 italic). Returns `None` for a buffer shorter than the header.
fn parse_font_header(buf: &[u8]) -> Option<(u32, u32, u8, u8, &[u8])> {
    if buf.len() < 16 {
        return None;
    }
    let id = read_u32_le(buf, 0);
    let weight = read_u32_le(buf, 4);
    let style = read_u32_le(buf, 8) as u8;
    let flags = read_u32_le(buf, 12) as u8;
    Some((id, weight, style, flags, &buf[16..]))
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

// ── shared forwarding helpers ────────────────────────────────────────────────

/// Extract the raw invoke BODY (the binary transport). A body that is present but
/// NOT `Raw` (a JSON body reaching a binary command) is a transport REGRESSION,
/// not a benign case — so it returns `Err("expected raw body")`, which the TS host
/// latches DEAD on (loud + correct: the wrong body shape blanks the canvas either
/// way, so failing loudly is strictly better than a silent empty no-op). A
/// Raw-but-EMPTY body stays a benign `Ok(empty)` — the render-core handlers treat
/// an empty buffer as a no-op (wasm parity).
fn raw_body(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        _ => Err("expected raw body".to_string()),
    }
}

/// Lock the host `Arc`, run `f` against it, and normalise both "no host
/// installed" (`None`) and "render thread gone" (`Err(HostDead)`) to
/// `Err("host dead")` — the single rejection the TS host latches on. A poisoned
/// lock is recovered (`into_inner`): a panic in one command must not brick the
/// whole native path (the host itself is untouched by an unrelated panic).
fn with_host_arc<T>(
    host: &Arc<Mutex<Option<RenderHost>>>,
    f: impl FnOnce(&RenderHost) -> Result<T, HostDead>,
) -> Result<T, String> {
    let guard = host.lock().unwrap_or_else(|e| e.into_inner());
    let host = guard.as_ref().ok_or_else(|| "host dead".to_string())?;
    f(host).map_err(|_| "host dead".to_string())
}

/// `with_host_arc` against the state's shared host handle — the sync path used by
/// the fire-and-forget (channel-`send`-only) commands. The `send` itself never
/// blocks, but acquiring the host mutex CAN wait briefly — up to ~a frame — when
/// a blocking command (`apply_deltas` or a read-back) is mid-round-trip holding
/// the lock (the mutex serialises all commands, one in-flight at a time in v1).
fn with_host<T>(
    state: &AppState,
    f: impl FnOnce(&RenderHost) -> Result<T, HostDead>,
) -> Result<T, String> {
    with_host_arc(&state.host, f)
}

// ── delta + chrome (raw body) ────────────────────────────────────────────────

/// `apply_deltas` — the scene delta channel. Raw body in; returns render-core's
/// i32 status as a JSON number (TS maps a rejection to `-100` + latch-dead).
///
/// BLOCKING: `apply_deltas` is a request/reply that blocks until the render
/// thread answers (up to ~a frame of render-until-`Full`). Running it on Tauri's
/// main thread would stall the UI, so the blocking round-trip is moved onto a
/// blocking-pool thread via `spawn_blocking`. The host mutex still serialises
/// commands (acceptable for v1 — one in-flight render command at a time).
#[tauri::command]
pub async fn apply_deltas(state: State<'_, AppState>, request: Request<'_>) -> Result<i32, String> {
    log_first_command("apply_deltas");
    let bytes = raw_body(&request)?;
    let host = state.host.clone();
    tauri::async_runtime::spawn_blocking(move || with_host_arc(&host, |h| h.apply_deltas(bytes)))
        .await
        .map_err(|_| "host dead".to_string())?
}

/// `set_chrome` — screen-space chrome bytes (selection plan, labels). Raw body.
/// Fire-and-forget (channel `send`), so it stays sync — no blocking round-trip.
#[tauri::command]
pub fn set_chrome(state: State<AppState>, request: Request<'_>) -> Result<(), String> {
    log_first_command("set_chrome");
    let bytes = raw_body(&request)?;
    with_host(state.inner(), |host| host.set_chrome(bytes))
}

// ── scalar fire-and-forget (JSON args; camelCase→snake_case by macro default) ─

/// `set_viewport` — camera. `{ x, y, scale, w, h, dpr }` (world x/y + CSS scale;
/// w/h device px; dpr device-pixel ratio). All single-word keys, no rename.
#[tauri::command]
pub fn set_viewport(
    state: State<AppState>,
    x: f32,
    y: f32,
    scale: f32,
    w: f32,
    h: f32,
    dpr: f32,
) -> Result<(), String> {
    log_first_command("set_viewport");
    with_host(state.inner(), |host| {
        host.set_viewport(x, y, scale, w, h, dpr)
    })
}

/// `resize_surface` — rebuild the drawable + screen surface at a new DEVICE-px
/// size. `{ width, height }` are `Math.round`ed integers on the TS side.
///
/// BLOCKING: the surface rebuild is a request/reply (the render thread rebuilds
/// the screen + drawable and replies), so it runs on the blocking pool.
#[tauri::command]
pub async fn resize_surface(
    state: State<'_, AppState>,
    width: i32,
    height: i32,
) -> Result<(), String> {
    log_first_command("resize_surface");
    let host = state.host.clone();
    tauri::async_runtime::spawn_blocking(move || {
        with_host_arc(&host, |h| h.resize_surface(width, height)).map(|_| ())
    })
    .await
    .map_err(|_| "host dead".to_string())?
}

/// `set_background` — pre/inter-scene canvas background. `{ bgColor, dotColor,
/// pattern }` → `bg_color, dot_color, pattern` (0xRRGGBB colours; pattern 0 dots
/// / 1 plain). The macro's default `rename_all = "camelCase"` maps the keys.
#[tauri::command]
pub fn set_background(
    state: State<AppState>,
    bg_color: u32,
    dot_color: u32,
    pattern: u32,
) -> Result<(), String> {
    log_first_command("set_background");
    with_host(state.inner(), |host| {
        host.set_background(bg_color, dot_color, pattern)
    })
}

/// `set_modifier` — per-node drag translation overlay. `{ id, tx, ty }`.
#[tauri::command]
pub fn set_modifier(state: State<AppState>, id: u32, tx: f32, ty: f32) -> Result<(), String> {
    log_first_command("set_modifier");
    with_host(state.inner(), |host| host.set_modifier(id, tx, ty))
}

/// `set_modifier_box` — per-node box overlay. `{ id, x, y, w, h, rotation }`.
#[tauri::command]
pub fn set_modifier_box(
    state: State<AppState>,
    id: u32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rotation: f32,
) -> Result<(), String> {
    log_first_command("set_modifier_box");
    with_host(state.inner(), |host| {
        host.set_modifier_box(id, x, y, w, h, rotation)
    })
}

/// `set_modifier_corner` — per-node corner-radius overlay. `{ id, r0, r1, r2,
/// r3 }` (single-word keys) → the `[f32; 4]` the host takes.
#[tauri::command]
pub fn set_modifier_corner(
    state: State<AppState>,
    id: u32,
    r0: f32,
    r1: f32,
    r2: f32,
    r3: f32,
) -> Result<(), String> {
    log_first_command("set_modifier_corner");
    with_host(state.inner(), |host| {
        host.set_modifier_corner(id, [r0, r1, r2, r3])
    })
}

/// `clean_modifiers` — drop every drag overlay (gesture end). No args.
#[tauri::command]
pub fn clean_modifiers(state: State<AppState>) -> Result<(), String> {
    log_first_command("clean_modifiers");
    with_host(state.inner(), |host| host.clean_modifiers())
}

/// `set_debug_tiles` — tile-boundary debug overlay toggle. `{ on }`.
#[tauri::command]
pub fn set_debug_tiles(state: State<AppState>, on: bool) -> Result<(), String> {
    log_first_command("set_debug_tiles");
    with_host(state.inner(), |host| host.set_debug_tiles(on))
}

/// `set_phantom_check` — phantom-tile self-check toggle. `{ on }`.
#[tauri::command]
pub fn set_phantom_check(state: State<AppState>, on: bool) -> Result<(), String> {
    log_first_command("set_phantom_check");
    with_host(state.inner(), |host| host.set_phantom_check(on))
}

// ── binary registrations (raw body: LE u32 header ++ bytes) ──────────────────

// A malformed (short-buffer) RAW registration is a benign no-op, NOT a rejection:
// the TS host latches DEAD on ANY rejection of a void call, so returning `Err`
// here would kill the ENTIRE native path over one malformed font/asset. Warn and
// return `Ok(())` — a missing glyph/image is a far smaller failure than dropping
// to WASM for the whole session. (A well-formed registration whose HOST is dead
// still surfaces `Err("host dead")` via `with_host` — that latch is intended.)
//
// A NON-raw body is different: it is a transport regression, not a content
// problem, so `raw_body(&request)?` propagates `Err` and latches dead (loud +
// correct). Only a short RAW buffer takes the benign warn-and-continue path.

async fn register_font_on_host(
    host: Arc<Mutex<Option<RenderHost>>>,
    id: u32,
    bytes: Vec<u8>,
    weight: u32,
    style: u8,
    flags: u8,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_host_arc(&host, |host| {
            host.register_font(id, bytes, weight, style, flags)
        })
    })
    .await
    .map_err(|_| "host dead".to_string())?
}

async fn register_asset_on_host(
    host: Arc<Mutex<Option<RenderHost>>>,
    id: u32,
    bytes: Vec<u8>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_host_arc(&host, |host| host.register_asset(id, bytes))
    })
    .await
    .map_err(|_| "host dead".to_string())?
}

async fn register_asset_rgba_on_host(
    host: Arc<Mutex<Option<RenderHost>>>,
    id: u32,
    bytes: Vec<u8>,
    width: u32,
    height: u32,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_host_arc(&host, |host| {
            host.register_asset_rgba(id, bytes, width, height)
        })
    })
    .await
    .map_err(|_| "host dead".to_string())?
}

/// `register_font` — 16-byte header `[id, weight, style, flags]` ++ TTF bytes.
#[tauri::command]
pub async fn register_font(state: State<'_, AppState>, request: Request<'_>) -> Result<(), String> {
    log_first_command("register_font");
    let body = raw_body(&request)?;
    let Some((id, weight, style, flags, rest)) = parse_font_header(&body) else {
        eprintln!("[glaze-native] register_font: short buffer (< 16B header); ignored");
        return Ok(());
    };
    let bytes = rest.to_vec();
    register_font_on_host(state.host.clone(), id, bytes, weight, style, flags).await
}

/// `register_asset` — 4-byte header `[id]` ++ encoded (PNG/JPEG/…) bytes.
#[tauri::command]
pub async fn register_asset(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), String> {
    log_first_command("register_asset");
    let body = raw_body(&request)?;
    let Some((id, rest)) = parse_asset_header(&body) else {
        eprintln!("[glaze-native] register_asset: short buffer (< 4B header); ignored");
        return Ok(());
    };
    let bytes = rest.to_vec();
    register_asset_on_host(state.host.clone(), id, bytes).await
}

/// `register_asset_rgba` — 12-byte header `[id, w, h]` ++ raw RGBA bytes.
#[tauri::command]
pub async fn register_asset_rgba(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), String> {
    log_first_command("register_asset_rgba");
    let body = raw_body(&request)?;
    let Some((id, w, h, rest)) = parse_rgba_header(&body) else {
        eprintln!("[glaze-native] register_asset_rgba: short buffer (< 12B header); ignored");
        return Ok(());
    };
    let bytes = rest.to_vec();
    register_asset_rgba_on_host(state.host.clone(), id, bytes, w, h).await
}

// ── value read-backs ─────────────────────────────────────────────────────────

// All four read-backs are request/reply round-trips that block until the render
// thread answers (a snapshot/metrics read renders until `Full` first), so each
// runs on the blocking pool via `spawn_blocking` rather than Tauri's main thread.

/// `text_extents` — `{ id }` → JSON `[w, h]`.
#[tauri::command]
pub async fn text_extents(state: State<'_, AppState>, id: u32) -> Result<[f32; 2], String> {
    log_first_command("text_extents");
    let host = state.host.clone();
    tauri::async_runtime::spawn_blocking(move || with_host_arc(&host, |h| h.text_extents(id)))
        .await
        .map_err(|_| "host dead".to_string())?
}

/// `text_layout_snapshot` — `{ id }` → the layout snapshot buffer.
#[tauri::command]
pub async fn text_layout_snapshot(state: State<'_, AppState>, id: u32) -> Result<Response, String> {
    log_first_command("text_layout_snapshot");
    let host = state.host.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        with_host_arc(&host, |h| h.text_layout_snapshot(id))
    })
    .await
    .map_err(|_| "host dead".to_string())??;
    Ok(Response::new(bytes))
}

/// `read_frame_metrics` — no args → the packed frame-metrics buffer (HUD).
#[tauri::command]
pub async fn read_frame_metrics(state: State<'_, AppState>) -> Result<Response, String> {
    log_first_command("read_frame_metrics");
    let host = state.host.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        with_host_arc(&host, |h| h.read_frame_metrics())
    })
    .await
    .map_err(|_| "host dead".to_string())??;
    Ok(Response::new(bytes))
}

/// `sample_pixels` — `{ x, y, w, h }` (eyedropper sends w=h=1) → RGBA bytes.
#[tauri::command]
pub async fn sample_pixels(
    state: State<'_, AppState>,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
) -> Result<Response, String> {
    log_first_command("sample_pixels");
    let host = state.host.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        with_host_arc(&host, |rh| rh.sample_pixels(x, y, w, h))
    })
    .await
    .map_err(|_| "host dead".to_string())??;
    Ok(Response::new(bytes))
}

/// `export_node` — `{ id, scale, format, quality }` → encoded PNG/JPEG bytes.
/// Renders the node subtree offscreen (a read-back: renders-until-`Full` first)
/// and returns the encoded image. The native twin of the wasm `export_node` FFI.
#[tauri::command]
pub async fn export_node(
    state: State<'_, AppState>,
    id: u32,
    scale: f32,
    format: u32,
    quality: u32,
    contents_only: bool,
) -> Result<Response, String> {
    log_first_command("export_node");
    let host = state.host.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        with_host_arc(&host, |rh| {
            rh.export_node(id, scale, format, quality, contents_only)
        })
    })
    .await
    .map_err(|_| "host dead".to_string())??;
    Ok(Response::new(bytes))
}

/// `export_node_pdf` — `{ id, contents_only }` → VECTOR PDF bytes. Emits the node
/// subtree as a resolution-independent PDF (a read-back: renders-until-`Full`
/// first) via the krilla emitter. The native twin of the wasm `export_node_pdf`
/// FFI. An empty response = a hard `PdfExportError` (unknown / hidden / degenerate).
#[tauri::command]
pub async fn export_node_pdf(
    state: State<'_, AppState>,
    id: u32,
    contents_only: bool,
) -> Result<Response, String> {
    log_first_command("export_node_pdf");
    let host = state.host.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        with_host_arc(&host, |rh| rh.export_node_pdf(id, contents_only))
    })
    .await
    .map_err(|_| "host dead".to_string())??;
    Ok(Response::new(bytes))
}

// ── canvas geometry (layer frame only; main-thread hop) ──────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ToolbarGlassRole {
    Bar,
    Selection,
    Auxiliary,
}

#[derive(Clone, Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ToolbarGlassRect {
    pub(crate) role: ToolbarGlassRole,
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) width: f64,
    pub(crate) height: f64,
    pub(crate) corner_radius: f64,
}

fn normalize_toolbar_glass_rects(rects: Vec<ToolbarGlassRect>) -> Vec<ToolbarGlassRect> {
    let mut bar = None;
    let mut selection = None;
    let mut auxiliary = None;

    for rect in rects {
        match rect.role {
            ToolbarGlassRole::Bar => bar = Some(rect),
            ToolbarGlassRole::Selection => selection = Some(rect),
            ToolbarGlassRole::Auxiliary => auxiliary = Some(rect),
        }
    }

    [bar, selection, auxiliary].into_iter().flatten().collect()
}

/// Keeps AppKit glass capsules aligned with their HTML controls. The response
/// waits for the main-thread update so CSS is cleared only after native glass
/// actually exists.
#[tauri::command]
pub async fn set_toolbar_glass_rects(
    app: tauri::AppHandle,
    rects: Vec<ToolbarGlassRect>,
    viewport_h: f64,
) -> Result<String, String> {
    log_first_command("set_toolbar_glass_rects");
    let rects = normalize_toolbar_glass_rects(rects);
    #[cfg(target_os = "macos")]
    {
        let handle = app.clone();
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        app.run_on_main_thread(move || {
            let result = (|| {
                let window = handle
                    .get_webview_window("main")
                    .ok_or_else(|| "main window unavailable".to_string())?;
                let app_state = handle.state::<AppState>();
                let mut state = app_state
                    .toolbar_glass
                    .lock()
                    .unwrap_or_else(|error| error.into_inner());
                Ok(crate::platform::macos::toolbar_glass::update(
                    &window, &mut state, &rects, viewport_h,
                )
                .as_str()
                .to_string())
            })();
            let _ = tx.send(result);
        })
        .map_err(|error| error.to_string())?;
        tauri::async_runtime::spawn_blocking(move || {
            rx.recv().map_err(|error| error.to_string())?
        })
        .await
        .map_err(|error| error.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, rects, viewport_h);
        Ok("unavailable".to_string())
    }
}

/// `set_canvas_active` — show or hide the `CAMetalLayer` under the webview.
///
/// Carries NO geometry: the layer is pinned to the webview by its autoresizing
/// mask, so the OS drives every size change and the webview — whose layout trails
/// a live resize — is out of that path. The product owns only lifecycle, so
/// nothing paints behind non-editor routes.
///
/// The layer is view-owned, so this hops to the main thread.
#[tauri::command]
pub fn set_canvas_active(app: tauri::AppHandle, active: bool) {
    log_first_command("set_canvas_active");
    let handle = app.clone();
    if let Err(e) = app.run_on_main_thread(move || {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        {
            let state = handle.state::<AppState>();
            let guard = state.main_layer.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(layer) = guard.as_ref() {
                crate::platform::apple::layer::set_layer_active(&layer.0, active);
            }
        }
        #[cfg(not(any(target_os = "macos", target_os = "ios")))]
        {
            let _ = (&handle, active);
        }
    }) {
        // Rare, but the canvas would stay hidden (or keep painting after the
        // editor left), so surface it rather than swallow it.
        eprintln!("[glaze-native] set_canvas_active: run_on_main_thread failed: {e}");
    }
}

/// The OS this shell was BUILT for.
///
/// The frontend must never derive its own OS identity (no `navigator.platform`
/// / user-agent sniffing — iPadOS reports itself as a Mac). Compile-time `cfg`
/// is the only authority, so the webview asks for it instead of guessing.
#[tauri::command]
pub fn host_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "ios") {
        "ios"
    } else {
        "other"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[derive(Clone, Copy)]
    enum RegistrationCase {
        Font,
        EncodedAsset,
        Rgba,
    }

    #[cfg(target_os = "macos")]
    fn spawn_gated_registration(
        kind: RegistrationCase,
        host: Arc<Mutex<Option<RenderHost>>>,
        id: u32,
    ) -> std::thread::JoinHandle<Result<(), String>> {
        std::thread::spawn(move || {
            tauri::async_runtime::block_on(async move {
                match kind {
                    RegistrationCase::Font => {
                        register_font_on_host(
                            host,
                            id,
                            include_bytes!(
                                "../../../../packages/render-core/src/text/text_fonts/Inter-Regular.ttf"
                            )
                            .to_vec(),
                            400,
                            0,
                            0,
                        )
                        .await
                    }
                    RegistrationCase::EncodedAsset => {
                        register_asset_on_host(host, id, vec![137, 80, 78, 71]).await
                    }
                    RegistrationCase::Rgba => {
                        register_asset_rgba_on_host(host, id, vec![255, 0, 0, 255], 1, 1).await
                    }
                }
            })
        })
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
        let host = Arc::new(Mutex::new(Some(host)));

        let acknowledged = spawn_gated_registration(kind, Arc::clone(&host), 1);
        assert!(gate.wait_until_entered(1, Duration::from_secs(5)));
        let acknowledged_early = finishes_within(&acknowledged, Duration::from_millis(100));
        gate.release_next();
        let acknowledged_result = acknowledged.join().unwrap();
        assert!(
            !acknowledged_early,
            "visible command returned before render-thread acknowledgement"
        );
        assert_eq!(acknowledged_result, Ok(()));

        let dead = spawn_gated_registration(kind, Arc::clone(&host), 2);
        assert!(gate.wait_until_entered(2, Duration::from_secs(5)));
        let dead_early = finishes_within(&dead, Duration::from_millis(100));
        gate.panic_next();
        let dead_result = dead.join().unwrap();
        assert!(!dead_early);
        assert_eq!(dead_result, Err("host dead".to_owned()));

        if let Some(mut host) = host.lock().unwrap_or_else(|error| error.into_inner()).take() {
            host.shutdown();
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

    fn toolbar_rect(role: ToolbarGlassRole, x: f64) -> ToolbarGlassRect {
        ToolbarGlassRect {
            role,
            x,
            y: 2.0,
            width: 3.0,
            height: 4.0,
            corner_radius: 5.0,
        }
    }

    #[test]
    fn toolbar_glass_rect_deserializes_camel_case_role_and_corner_radius() {
        let rect: ToolbarGlassRect = serde_json::from_str(
            r#"{"role":"selection","x":1,"y":2,"width":3,"height":4,"cornerRadius":5}"#,
        )
        .expect("valid toolbar glass rect");

        assert_eq!(rect.role, ToolbarGlassRole::Selection);
        assert_eq!(rect.corner_radius, 5.0);
    }

    #[test]
    fn normalize_toolbar_glass_rects_keeps_last_rect_per_role_in_stable_role_order() {
        let rects = vec![
            toolbar_rect(ToolbarGlassRole::Auxiliary, 10.0),
            toolbar_rect(ToolbarGlassRole::Bar, 20.0),
            toolbar_rect(ToolbarGlassRole::Selection, 30.0),
            toolbar_rect(ToolbarGlassRole::Bar, 40.0),
        ];

        let normalized = normalize_toolbar_glass_rects(rects);
        assert_eq!(
            normalized
                .iter()
                .map(|rect| (rect.role, rect.x))
                .collect::<Vec<_>>(),
            vec![
                (ToolbarGlassRole::Bar, 40.0),
                (ToolbarGlassRole::Selection, 30.0),
                (ToolbarGlassRole::Auxiliary, 10.0),
            ]
        );
    }

    #[test]
    fn parse_font_header_reads_four_u32s_then_body() {
        // [id=7, weight=700, style=1, flags=0b11] LE ++ [0xAA, 0xBB]
        let mut buf = Vec::new();
        buf.extend_from_slice(&7u32.to_le_bytes());
        buf.extend_from_slice(&700u32.to_le_bytes());
        buf.extend_from_slice(&1u32.to_le_bytes());
        buf.extend_from_slice(&0b11u32.to_le_bytes());
        buf.extend_from_slice(&[0xAA, 0xBB]);

        let (id, weight, style, flags, rest) = parse_font_header(&buf).expect("valid 16B header");
        assert_eq!(id, 7);
        assert_eq!(weight, 700);
        assert_eq!(style, 1);
        assert_eq!(flags, 0b11);
        assert_eq!(rest, &[0xAA, 0xBB]);
    }

    #[test]
    fn parse_font_header_narrows_style_and_flags_to_u8() {
        // High bits set ABOVE the low byte must be truncated by the `as u8` cast:
        // 0x0000_0101 → 1 (not 0x101), 0x0000_FF02 → 2 (not 0xFF02). A value whose
        // low byte equals the whole value (e.g. 0x0000_0001) would NOT pin the
        // truncation, so both slots carry non-zero upper bits here.
        let mut buf = Vec::new();
        buf.extend_from_slice(&1u32.to_le_bytes());
        buf.extend_from_slice(&400u32.to_le_bytes());
        buf.extend_from_slice(&0x0000_0101u32.to_le_bytes());
        buf.extend_from_slice(&0x0000_FF02u32.to_le_bytes());
        let (_, _, style, flags, rest) = parse_font_header(&buf).expect("valid header");
        assert_eq!(style, 1, "0x0000_0101 truncates to low byte 0x01");
        assert_eq!(flags, 2, "0x0000_FF02 truncates to low byte 0x02");
        assert!(rest.is_empty(), "exactly-header buffer has empty body");
    }

    #[test]
    fn parse_font_header_rejects_short_buffer() {
        assert!(parse_font_header(&[0u8; 15]).is_none());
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
}
