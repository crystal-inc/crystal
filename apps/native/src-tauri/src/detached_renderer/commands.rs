use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::State;

use super::registry::{DetachedRasterExport, ProgramRegistration, INVALID_PAYLOAD};
use super::wire::{
    parse_apply_deltas, parse_register_asset_rgba, parse_register_font, parse_register_program,
    parse_session_id,
};
use crate::AppState;

fn json_body<T: DeserializeOwned>(request: &Request<'_>) -> Result<T, String> {
    match request.body() {
        InvokeBody::Json(value) => {
            serde_json::from_value(value.clone()).map_err(|_| INVALID_PAYLOAD.to_owned())
        }
        InvokeBody::Raw(_) => Err(INVALID_PAYLOAD.to_owned()),
    }
}

fn raw_body<'a>(request: &'a Request<'_>) -> Result<&'a [u8], String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err(INVALID_PAYLOAD.to_owned()),
    }
}

fn session_id(value: &str) -> Result<u64, String> {
    parse_session_id(value).map_err(str::to_owned)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EmptyRequest {}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SessionRequest {
    session_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ResizeRequest {
    session_id: String,
    width: u32,
    height: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ViewportRequest {
    session_id: String,
    x: f32,
    y: f32,
    scale: f32,
    width: f32,
    height: f32,
    dpr: f32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BackgroundRequest {
    session_id: String,
    bg_color: u32,
    dot_color: u32,
    pattern: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct GeometryRequest {
    session_id: String,
    id: u32,
    scale: f32,
    contents_only: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WaitRequest {
    session_id: String,
    max_frames: u32,
    max_wall_time_ms: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ExportRequest {
    session_id: String,
    id: u32,
    scale: f32,
    format: u32,
    quality: u32,
    contents_only: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PdfExportRequest {
    session_id: String,
    id: u32,
    contents_only: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SelectionExportRequest {
    session_id: String,
    node_ids: Vec<u32>,
    scale: f32,
    format: u32,
    quality: u32,
    contents_only: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RendererIdentityResponse {
    renderer_id: &'static str,
    build_id: String,
    backend: &'static str,
    color_profile: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CreateSessionResponse {
    session_id: String,
    renderer: RendererIdentityResponse,
}

#[derive(Serialize)]
pub(crate) struct DestroySessionResponse {
    destroyed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GeometryResponse {
    device_left: i32,
    device_top: i32,
    device_width: i32,
    device_height: i32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WaitResponse {
    status: &'static str,
    frames: u32,
    elapsed_ms: f64,
}

#[tauri::command]
pub(crate) async fn detached_renderer_create_session(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<CreateSessionResponse, String> {
    let _: EmptyRequest = json_body(&request)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    let id = tauri::async_runtime::spawn_blocking(move || registry.create_session())
        .await
        .map_err(|_| "detached-renderer: host-dead".to_owned())??;
    let build_id = render_core::renderer_build_id();
    if build_id.len() != 64
        || !build_id
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        let _ = crate::detached_sessions_for_app_state(state.inner()).destroy_session(id);
        return Err("detached-renderer: host-dead".to_owned());
    }
    Ok(CreateSessionResponse {
        session_id: id.to_string(),
        renderer: RendererIdentityResponse {
            renderer_id: "render-core",
            build_id: format!("sha256:{build_id}"),
            backend: "metal-offscreen",
            color_profile: "srgb",
        },
    })
}

#[tauri::command]
pub(crate) async fn detached_renderer_destroy_session(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<DestroySessionResponse, String> {
    let body: SessionRequest = json_body(&request)?;
    let id = session_id(&body.session_id)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    let destroyed = tauri::async_runtime::spawn_blocking(move || registry.destroy_session(id))
        .await
        .map_err(|_| "detached-renderer: host-dead".to_owned())??;
    Ok(DestroySessionResponse { destroyed })
}

#[tauri::command]
pub(crate) async fn detached_renderer_register_font(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), String> {
    let body = raw_body(&request)?;
    let parsed = parse_register_font(body).map_err(str::to_owned)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    let (prepared, bytes) = registry.prepare_font_registration(
        parsed.session_id,
        parsed.family_id,
        parsed.face_id,
        parsed.bytes,
        parsed.weight,
        parsed.style,
        parsed.flags,
    )?;
    tauri::async_runtime::spawn_blocking(move || registry.finish_font_registration(prepared, bytes))
        .await
        .map_err(|_| "detached-renderer: host-dead".to_owned())?
}

#[tauri::command]
pub(crate) async fn detached_renderer_register_asset_rgba(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), String> {
    let body = raw_body(&request)?;
    let parsed = parse_register_asset_rgba(body).map_err(str::to_owned)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    let (prepared, rgba) = registry.prepare_asset_rgba_registration(
        parsed.session_id,
        parsed.id,
        parsed.rgba,
        parsed.width,
        parsed.height,
    )?;
    tauri::async_runtime::spawn_blocking(move || {
        registry.finish_asset_rgba_registration(prepared, rgba)
    })
    .await
    .map_err(|_| "detached-renderer: host-dead".to_owned())?
}

/// `{ status: "registered" | "refused", reason }` — `reason` says why
/// render-core refused the definition, `null` once it is registered.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProgramRegistrationResponse {
    status: &'static str,
    reason: Option<String>,
}

impl From<ProgramRegistration> for ProgramRegistrationResponse {
    fn from(registration: ProgramRegistration) -> Self {
        match registration {
            ProgramRegistration::Registered => Self {
                status: "registered",
                reason: None,
            },
            ProgramRegistration::Refused { reason } => Self {
                status: "refused",
                reason: Some(reason),
            },
        }
    }
}

#[tauri::command]
pub(crate) async fn detached_renderer_register_program(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<ProgramRegistrationResponse, String> {
    let body = raw_body(&request)?;
    let (session_id, definition) = parse_register_program(body).map_err(str::to_owned)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    let (prepared, bytes) = registry.prepare_program_registration(session_id, definition)?;
    tauri::async_runtime::spawn_blocking(move || {
        registry.finish_program_registration(prepared, bytes)
    })
    .await
    .map_err(|_| "detached-renderer: host-dead".to_owned())?
    .map(ProgramRegistrationResponse::from)
}

#[tauri::command]
pub(crate) fn detached_renderer_seal_resources(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), String> {
    let body: SessionRequest = json_body(&request)?;
    crate::detached_sessions_for_app_state(state.inner())
        .seal_resources(session_id(&body.session_id)?)
}

#[tauri::command]
pub(crate) async fn detached_renderer_resize_surface(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), String> {
    let body: ResizeRequest = json_body(&request)?;
    let id = session_id(&body.session_id)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        registry.resize_surface(id, body.width, body.height)
    })
    .await
    .map_err(|_| "detached-renderer: host-dead".to_owned())?
}

#[tauri::command]
pub(crate) async fn detached_renderer_set_viewport(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), String> {
    let body: ViewportRequest = json_body(&request)?;
    let id = session_id(&body.session_id)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        registry.set_viewport(
            id,
            body.x,
            body.y,
            body.scale,
            body.width,
            body.height,
            body.dpr,
        )
    })
    .await
    .map_err(|_| "detached-renderer: host-dead".to_owned())?
}

#[tauri::command]
pub(crate) async fn detached_renderer_set_background(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), String> {
    let body: BackgroundRequest = json_body(&request)?;
    let id = session_id(&body.session_id)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        registry.set_background(id, body.bg_color, body.dot_color, body.pattern)
    })
    .await
    .map_err(|_| "detached-renderer: host-dead".to_owned())?
}

#[tauri::command]
pub(crate) async fn detached_renderer_apply_deltas(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<i32, String> {
    let body = raw_body(&request)?;
    let (id, delta) = parse_apply_deltas(body).map_err(str::to_owned)?;
    super::wire::preflight_bulk_delta(delta).map_err(str::to_owned)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    let (prepared, delta) = registry.prepare_apply_deltas(id, delta)?;
    tauri::async_runtime::spawn_blocking(move || registry.finish_apply_deltas(prepared, delta))
        .await
        .map_err(|_| "detached-renderer: host-dead".to_owned())?
}

#[tauri::command]
pub(crate) async fn detached_renderer_node_export_geometry(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<Option<GeometryResponse>, String> {
    let body: GeometryRequest = json_body(&request)?;
    let id = session_id(&body.session_id)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    let geometry = tauri::async_runtime::spawn_blocking(move || {
        registry.geometry(id, body.id, body.scale, body.contents_only)
    })
    .await
    .map_err(|_| "detached-renderer: host-dead".to_owned())??;
    Ok(geometry.map(
        |[device_left, device_top, device_width, device_height]| GeometryResponse {
            device_left,
            device_top,
            device_width,
            device_height,
        },
    ))
}

#[tauri::command]
pub(crate) async fn detached_renderer_wait_until_full(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<WaitResponse, String> {
    let body: WaitRequest = json_body(&request)?;
    let id = session_id(&body.session_id)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    let evidence = tauri::async_runtime::spawn_blocking(move || {
        registry.wait_until_full(id, body.max_frames, body.max_wall_time_ms)
    })
    .await
    .map_err(|_| "detached-renderer: host-dead".to_owned())??;
    Ok(WaitResponse {
        status: match evidence.status {
            render_core::native_api::RenderSettleStatus::Full => "full",
            render_core::native_api::RenderSettleStatus::Exhausted => "exhausted",
        },
        frames: evidence.frames,
        elapsed_ms: evidence.elapsed_ms,
    })
}

#[tauri::command]
pub(crate) async fn detached_renderer_export_node(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<Response, String> {
    let body: ExportRequest = json_body(&request)?;
    let id = session_id(&body.session_id)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        registry.export_node(
            id,
            body.id,
            body.scale,
            body.format,
            body.quality,
            body.contents_only,
        )
    })
    .await
    .map_err(|_| "detached-renderer: host-dead".to_owned())??;
    frame_detached_raster_export(bytes)
}

/// A settled session's node as a vector PDF, framed exactly as the main canvas's
/// `export_node_pdf` answers: `[status u8][report_len u32 LE][report][pdf]`.
#[tauri::command]
pub(crate) async fn detached_renderer_export_node_pdf(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<Response, String> {
    let body: PdfExportRequest = json_body(&request)?;
    let id = session_id(&body.session_id)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        registry.export_node_pdf(id, body.id, body.contents_only)
    })
    .await
    .map_err(|_| "detached-renderer: host-dead".to_owned())??;
    Ok(Response::new(crate::commands::frame_pdf_export(outcome)))
}

#[tauri::command]
pub(crate) async fn detached_renderer_export_selection(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<Response, String> {
    let body: SelectionExportRequest = json_body(&request)?;
    let id = session_id(&body.session_id)?;
    let registry = crate::detached_sessions_for_app_state(state.inner());
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        registry.export_selection(
            id,
            body.node_ids,
            body.scale,
            body.format,
            body.quality,
            body.contents_only,
        )
    })
    .await
    .map_err(|_| "detached-renderer: host-dead".to_owned())??;
    frame_detached_raster_export(bytes)
}

/// The detached wire has no degradation report: refuse incomplete pixels explicitly.
fn frame_detached_raster_export(exported: DetachedRasterExport) -> Result<Response, String> {
    let DetachedRasterExport {
        artifact,
        program_diagnostics,
    } = exported;
    if !artifact.effects_omitted.is_empty() {
        return Err("detached-renderer: program-effects-omitted".to_owned());
    }
    if !artifact.images_omitted.is_empty() {
        return Err("detached-renderer: images-omitted".to_owned());
    }
    let geometry = artifact
        .node_geometry
        .ok_or_else(|| "detached-renderer: missing-export-geometry".to_owned())?;
    let mut framed = Vec::with_capacity(16 + artifact.bytes.len());
    for value in geometry {
        framed.extend_from_slice(&value.to_le_bytes());
    }
    if !program_diagnostics.is_empty() {
        let diagnostics =
            serde_json::to_vec(&program_diagnostics).map_err(|_| INVALID_PAYLOAD.to_owned())?;
        framed.extend_from_slice(b"PDIA");
        framed.extend_from_slice(&(diagnostics.len() as u32).to_le_bytes());
        framed.extend_from_slice(&diagnostics);
    }
    framed.extend_from_slice(&artifact.bytes);
    Ok(Response::new(framed))
}

#[cfg(test)]
mod tests {
    use super::*;

    const WIRE_FIXTURE: &str = include_str!("../../../fixtures/detached-renderer-wire-v2.json");

    #[test]
    fn detached_export_warning_metadata_matches_the_shared_fixture_and_keeps_legacy_pngs() {
        let fixture: serde_json::Value = serde_json::from_str(WIRE_FIXTURE).unwrap();
        for with_warning in [false, true] {
            let response = frame_detached_raster_export(DetachedRasterExport {
                artifact: render_core::render::engine::RasterExportArtifact {
                    bytes: vec![137, 80, 78, 71],
                    node_geometry: Some([-3, 7, 21, 9]),
                    effects_omitted: Vec::new(),
                    images_omitted: Vec::new(),
                },
                program_diagnostics: if with_warning {
                    vec![super::super::registry::ProgramRenderMessage {
                        wire_id: 1,
                        message: "content baked at a lower density".to_owned(),
                    }]
                } else {
                    Vec::new()
                },
            })
            .unwrap();
            let tauri::ipc::InvokeResponseBody::Raw(bytes) =
                tauri::ipc::IpcResponse::body(response).unwrap()
            else {
                panic!("expected raw export response");
            };
            let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
            let key = if with_warning {
                "exportNodeWithDiagnosticsHex"
            } else {
                "exportNodeHex"
            };
            assert_eq!(hex, fixture["json"]["responses"][key].as_str().unwrap());
        }
    }

    #[test]
    fn detached_raster_exports_refuse_pixels_with_omitted_program_effects() {
        let result = frame_detached_raster_export(DetachedRasterExport {
            artifact: render_core::render::engine::RasterExportArtifact {
                bytes: vec![3, 1, 4],
                node_geometry: Some([0, 0, 1, 1]),
                effects_omitted: vec![7],
                images_omitted: Vec::new(),
            },
            program_diagnostics: Vec::new(),
        });
        assert!(
            matches!(result, Err(detail) if detail == "detached-renderer: program-effects-omitted")
        );
    }

    #[test]
    fn detached_raster_exports_refuse_pixels_with_omitted_images() {
        let result = frame_detached_raster_export(DetachedRasterExport {
            artifact: render_core::render::engine::RasterExportArtifact {
                bytes: vec![3, 1, 4],
                node_geometry: Some([0, 0, 1, 1]),
                effects_omitted: Vec::new(),
                images_omitted: vec![9],
            },
            program_diagnostics: Vec::new(),
        });
        assert!(matches!(result, Err(detail) if detail == "detached-renderer: images-omitted"));
    }

    fn fixture_request(name: &str) -> serde_json::Value {
        serde_json::from_str::<serde_json::Value>(WIRE_FIXTURE).unwrap()["json"]["requests"][name]
            .clone()
    }

    fn assert_exact_request<T: DeserializeOwned>(name: &str) {
        let value = fixture_request(name);
        serde_json::from_value::<T>(value.clone()).expect("fixture request uses production schema");
        let mut extra = value.as_object().unwrap().clone();
        extra.insert("extra".to_owned(), serde_json::Value::Bool(true));
        assert!(serde_json::from_value::<T>(serde_json::Value::Object(extra)).is_err());
    }

    #[test]
    fn shared_fixture_exercises_every_production_json_request_and_response_shape() {
        assert_exact_request::<EmptyRequest>("createSession");
        assert_exact_request::<SessionRequest>("destroySession");
        assert_exact_request::<SessionRequest>("sealResources");
        assert_exact_request::<ResizeRequest>("resizeSurface");
        assert_exact_request::<ViewportRequest>("setViewport");
        assert_exact_request::<BackgroundRequest>("setBackground");
        assert_exact_request::<GeometryRequest>("nodeExportGeometry");
        assert_exact_request::<WaitRequest>("waitUntilFull");
        assert_exact_request::<ExportRequest>("exportNode");
        assert_exact_request::<SelectionExportRequest>("exportSelection");

        let fixture: serde_json::Value = serde_json::from_str(WIRE_FIXTURE).unwrap();
        let responses = &fixture["json"]["responses"];
        assert_eq!(
            serde_json::to_value(CreateSessionResponse {
                session_id: "72623859790382856".to_owned(),
                renderer: RendererIdentityResponse {
                    renderer_id: "render-core",
                    build_id: format!("sha256:{}", "a".repeat(64)),
                    backend: "metal-offscreen",
                    color_profile: "srgb",
                },
            })
            .unwrap(),
            responses["createSession"]
        );
        assert_eq!(
            serde_json::to_value(DestroySessionResponse { destroyed: true }).unwrap(),
            responses["destroySession"]
        );
        assert_eq!(serde_json::to_value(()).unwrap(), responses["unit"]);
        assert_eq!(
            serde_json::to_value(ProgramRegistrationResponse::from(
                ProgramRegistration::Registered
            ))
            .unwrap(),
            responses["programRegistered"]
        );
        assert_eq!(
            serde_json::to_value(ProgramRegistrationResponse::from(
                ProgramRegistration::Refused {
                    reason: "error: unknown identifier 'undefinedName'".to_owned(),
                }
            ))
            .unwrap(),
            responses["programRefused"]
        );
        assert_eq!(serde_json::json!(0), responses["applyDeltas"]);
        assert_eq!(
            serde_json::to_value(GeometryResponse {
                device_left: -2,
                device_top: 3,
                device_width: 40,
                device_height: 20,
            })
            .unwrap(),
            responses["geometry"]
        );
        assert!(responses["geometryMissing"].is_null());
        assert_eq!(
            serde_json::to_value(WaitResponse {
                status: "full",
                frames: 2,
                elapsed_ms: 4.5,
            })
            .unwrap(),
            responses["settleFull"]
        );
        assert_eq!(
            serde_json::to_value(WaitResponse {
                status: "exhausted",
                frames: 240,
                elapsed_ms: 30_000.0,
            })
            .unwrap(),
            responses["settleExhausted"]
        );
    }
}
