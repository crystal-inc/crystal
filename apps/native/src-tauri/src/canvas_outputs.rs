//! Visible output ownership. Every renderer borrows one independently addressed
//! RenderHost/layer. Canonical documents remain entirely in the product layer.
use crate::platform::host::CanvasLayer;
use crate::AppState;
use render_core::native_api::ExportTicket;
use render_core::native_api::RenderHost;
use render_core::render::Viewport;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::Manager;

// Zero is reserved for the application-owned main output. This generation is
// shared by all side outputs and is never reused after close/recreate.
static NEXT_OUTPUT_GENERATION: AtomicU64 = AtomicU64::new(1);

pub(crate) struct CanvasOutput {
    pub generation: u64,
    pub activity: crate::canvas_activity::CanvasActivity,
    pub host: Arc<RenderHost>,
    pub layer: CanvasLayer,
    pub export_tickets: Arc<Mutex<HashMap<u32, ExportTicket>>>,
}

pub(crate) fn output_id<'a>(request: &'a tauri::ipc::Request<'_>) -> Result<&'a str, String> {
    match request.headers().get("x-crystal-output") {
        None => Ok("main-canvas"),
        Some(value) => value
            .to_str()
            .ok()
            .filter(|id| {
                !id.is_empty()
                    && id.len() <= 128
                    && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            })
            .ok_or_else(|| "invalid canvas output identity".to_owned()),
    }
}

pub(crate) fn host(state: &AppState, id: &str) -> Result<Arc<RenderHost>, String> {
    if id == "main-canvas" {
        return state
            .host
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
            .ok_or_else(|| "host dead".to_owned());
    }
    state
        .canvas_outputs
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(id)
        .map(|output| Arc::clone(&output.host))
        .ok_or_else(|| "canvas output is closed".to_owned())
}

/// Every canvas there is, the main one first.
#[cfg(target_os = "macos")]
pub(crate) fn hosts(state: &AppState) -> Vec<Arc<RenderHost>> {
    let main = state.host.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let outputs = state
        .canvas_outputs
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    main.into_iter()
        .chain(outputs.values().map(|output| Arc::clone(&output.host)))
        .collect()
}

pub(crate) fn export_tickets(
    state: &AppState,
    id: &str,
) -> Result<Arc<Mutex<HashMap<u32, ExportTicket>>>, String> {
    if id == "main-canvas" {
        return Ok(Arc::clone(&state.export_tickets));
    }
    state
        .canvas_outputs
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(id)
        .map(|output| Arc::clone(&output.export_tickets))
        .ok_or_else(|| "canvas output is closed".to_owned())
}

#[tauri::command]
pub async fn create_canvas_output(app: tauri::AppHandle, id: String) -> Result<(), String> {
    if id == "main-canvas"
        || id.is_empty()
        || id.len() > 128
        || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err("invalid new canvas output identity".to_owned());
    }
    open(app, id).await
}

/// Serialize creation and teardown on workers. Never hold an AppState lock
/// across a UI dispatch or a driver call that may send native window messages.
#[derive(Default)]
pub(crate) struct Lifecycle {
    #[cfg(target_os = "macos")]
    pub(crate) main_publication: MainPublication,
    serial: Mutex<()>,
    #[cfg(not(target_vendor = "apple"))]
    closing: std::sync::atomic::AtomicBool,
}

// Exit can run while Metal is still starting. Serialize only publication
// with retirement, never driver setup, host shutdown or dispatch to the UI.
#[cfg(target_os = "macos")]
#[derive(Default)]
pub(crate) struct MainPublication(Mutex<bool>);

#[cfg(target_os = "macos")]
impl MainPublication {
    fn admit(&self) -> Result<std::sync::MutexGuard<'_, bool>, String> {
        let retired = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if *retired {
            return Err("main canvas retired".into());
        }
        Ok(retired)
    }

    pub(crate) fn retire(&self) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = true;
    }
}

#[cfg(all(test, target_os = "macos"))]
#[test]
fn exit_rejects_a_main_canvas_that_finished_starting_late() {
    let publication = MainPublication::default();
    drop(publication.admit().unwrap());
    publication.retire();
    assert!(publication.admit().is_err());
}

#[cfg(target_os = "macos")]
pub(crate) struct MainReady(pub tokio::sync::watch::Receiver<Option<Result<(), String>>>);

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn await_main_canvas(ready: tauri::State<'_, MainReady>) -> Result<(), String> {
    let mut rx = ready.0.clone();
    loop {
        if let Some(result) = rx.borrow_and_update().clone() {
            return result;
        }
        rx.changed()
            .await
            .map_err(|_| "main render host stopped".to_owned())?;
    }
}

pub(crate) struct Prepared {
    render: CanvasLayer,
    layer: CanvasLayer,
    drawable: (f64, f64),
    viewport: Viewport,
}

// Apple can create the layer before the window reports its backing scale.
// Keep the initial Metal viewport until the first surface sync corrects it.
#[cfg(target_vendor = "apple")]
fn initial_metal_dpr(scale: Option<f64>, main: bool) -> f32 {
    scale.unwrap_or(if main { 2.0 } else { 1.0 }) as f32
}

pub(crate) fn prepare(window: &tauri::WebviewWindow, main: bool) -> Result<Prepared, String> {
    let drawable = if main {
        let size = window.inner_size().map_err(|e| e.to_string())?;
        (f64::from(size.width.max(1)), f64::from(size.height.max(1)))
    } else {
        (1.0, 1.0)
    };
    let viewport = Viewport {
        scale: 1.0,
        #[cfg(target_vendor = "apple")]
        dpr: initial_metal_dpr(window.scale_factor().ok(), main),
        #[cfg(not(target_vendor = "apple"))]
        dpr: window.scale_factor().map_err(|e| e.to_string())? as f32,
        surface_w: drawable.0 as f32,
        surface_h: drawable.1 as f32,
        ..Default::default()
    };
    #[cfg(target_vendor = "apple")]
    let (render, layer) = crate::platform::apple::layer::install_canvas_layer(window, drawable);
    #[cfg(not(target_vendor = "apple"))]
    let (render, layer) = {
        let layer = CanvasLayer::install(window, drawable)?;
        (layer.clone(), layer)
    };
    Ok(Prepared {
        render,
        layer,
        drawable,
        viewport,
    })
}

fn release(app: &tauri::AppHandle, layer: CanvasLayer) -> Result<(), String> {
    #[cfg(target_vendor = "apple")]
    return app
        .run_on_main_thread(move || {
            // SAFETY: layer-tree mutations are confined to the UI thread.
            unsafe { layer.as_raw_unchecked() }.removeFromSuperlayer()
        })
        .map_err(|e| e.to_string());
    #[cfg(not(target_vendor = "apple"))]
    {
        let _ = app;
        drop(layer); // CanvasView schedules native destruction on the UI thread.
        Ok(())
    }
}

pub(crate) fn start(app: &tauri::AppHandle, id: String, prepared: Prepared) -> Result<(), String> {
    let Prepared {
        render,
        layer,
        drawable,
        viewport,
    } = prepared;
    let main = id == "main-canvas";
    let state = app.state::<AppState>();
    #[cfg(target_os = "macos")]
    let lifecycle = app.state::<Lifecycle>();
    #[cfg(target_os = "macos")]
    let mut publication = None;
    let result = (|| {
        let generation = if main {
            0
        } else {
            NEXT_OUTPUT_GENERATION
                .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |g| g.checked_add(1))
                .map_err(|_| "canvas output generation exhausted".to_owned())?
        };
        #[cfg(debug_assertions)]
        let (trace, runtime) = if main {
            use render_core::trace::{
                NativeTraceRuntime, NativeTraceWatchdog, TraceRecorderConfig,
            };
            let coordinator = tauri_plugin_crystal_dev_profile::coordinator(app);
            let adapter = crate::NativeProfileTraceAdapter::new(Arc::new(coordinator))
                .map_err(|e| e.to_string())?;
            let runtime =
                NativeTraceRuntime::new(TraceRecorderConfig::default(), Arc::new(adapter.sink()));
            let control = runtime.control();
            let watchdog =
                NativeTraceWatchdog::spawn(control.clone()).map_err(|e| e.to_string())?;
            (Some((adapter, control, watchdog)), Some(runtime))
        } else {
            (None, None)
        };
        let host = crate::platform::host::spawn_render_host(
            render,
            drawable,
            viewport,
            main.then(crate::platform::host::main_canvas_budget)
                .flatten(),
            #[cfg(debug_assertions)]
            runtime,
        )?;
        // A rejected host drops and joins on this worker. In particular,
        // never publish the debug trace after the exit hook drained it.
        #[cfg(target_os = "macos")]
        if main {
            publication = Some(lifecycle.main_publication.admit()?);
        }
        #[cfg(debug_assertions)]
        if let Some((adapter, control, watchdog)) = trace {
            *state.native_trace.lock().unwrap_or_else(|e| e.into_inner()) = Some(control);
            *state
                .native_watchdog
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(watchdog);
            *state
                .native_profile_trace
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(adapter);
        }
        Ok::<_, String>((generation, Arc::new(host)))
    })();
    let (generation, host) = match result {
        Ok(pair) => pair,
        Err(error) => {
            release(app, layer)?;
            return Err(error);
        }
    };
    #[cfg(target_os = "windows")]
    layer.attach(&host);
    if main {
        *state.main_layer.lock().unwrap_or_else(|e| e.into_inner()) = Some(layer);
        *state.host.lock().unwrap_or_else(|e| e.into_inner()) = Some(host);
        #[cfg(target_os = "macos")]
        crate::platform::macos::memory_pressure::watch(app.clone());
        #[cfg(target_os = "macos")]
        drop(publication);
        #[cfg(any(debug_assertions, feature = "e2e-runtime"))]
        eprintln!("[crystal-native] setup complete: render host spawned");
    } else {
        state
            .canvas_outputs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(
                id,
                CanvasOutput {
                    generation,
                    activity: Default::default(),
                    host,
                    layer,
                    export_tickets: Default::default(),
                },
            );
    }
    #[cfg(all(target_os = "macos", not(feature = "e2e-runtime")))]
    crate::platform::macos::window_visibility::watch(app);
    Ok(())
}

fn reuse_output(main: bool, host: &RenderHost) -> Result<(), String> {
    if !main {
        return Err("canvas output already exists".into());
    }
    // A terminal device failure stops the render thread but leaves the layer
    // and its host installed until shutdown. Reloading the webview cannot
    // rebuild the scene, assets and outstanding tickets on a fresh device.
    if !host.is_alive() {
        return Err("The native renderer stopped. Restart Crystal to restore the canvas.".into());
    }
    Ok(())
}

async fn open(app: tauri::AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let lifecycle = app.state::<Lifecycle>();
        let _guard = lifecycle.serial.lock().unwrap_or_else(|e| e.into_inner());
        #[cfg(not(target_vendor = "apple"))]
        if lifecycle.closing.load(Ordering::Acquire) {
            return Err("window closing".into());
        }
        let main = id == "main-canvas";
        if let Ok(existing) = host(&app.state::<AppState>(), &id) {
            return reuse_output(main, &existing);
        }
        let handle = app.clone();
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        app.run_on_main_thread(move || {
            let result = handle
                .get_webview_window("main")
                .ok_or_else(|| "main window unavailable".to_owned())
                .and_then(|window| prepare(&window, main));
            let _ = tx.send(result);
        })
        .map_err(|e| e.to_string())?;
        let prepared = rx.recv().map_err(|e| e.to_string())??;
        start(&app, id, prepared)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(not(target_vendor = "apple"))]
#[tauri::command]
pub async fn initialize_native_canvas(app: tauri::AppHandle) -> Result<(), String> {
    open(app, "main-canvas".into()).await
}

#[cfg(not(target_vendor = "apple"))]
pub(crate) fn shutdown(window: tauri::Window) {
    if window
        .state::<Lifecycle>()
        .closing
        .swap(true, Ordering::AcqRel)
    {
        return;
    }
    tauri::async_runtime::spawn_blocking(move || {
        let lifecycle = window.state::<Lifecycle>();
        let _guard = lifecycle.serial.lock().unwrap_or_else(|e| e.into_inner());
        let state = window.state::<AppState>();
        let outputs = std::mem::take(
            &mut *state
                .canvas_outputs
                .lock()
                .unwrap_or_else(|e| e.into_inner()),
        );
        for output in outputs.into_values() {
            output.host.shutdown();
        }
        let host = state.host.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(host) = host {
            host.shutdown();
        }
        state
            .main_layer
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        if let Err(error) = window.destroy() {
            lifecycle.closing.store(false, Ordering::Release);
            eprintln!("could not destroy the main window: {error}");
        }
    });
}

#[cfg(target_vendor = "apple")]
#[derive(Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
enum CanvasContentAnchor {
    #[default]
    Left,
    Right,
}

#[derive(serde::Deserialize)]
struct CanvasClipRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasOutputRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    dpr: f64,
    viewport_height: f64,
    viewport_width: f64,
    #[cfg(target_vendor = "apple")]
    #[serde(default)]
    content_anchor: CanvasContentAnchor,
    clip: Option<CanvasClipRect>,
}

#[tauri::command]
pub async fn set_canvas_output_rect(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
    rect: CanvasOutputRect,
    order: tauri::State<'_, crate::request_order::RequestOrder>,
) -> Result<(), String> {
    let turn = order.turn(&request).await?;
    crate::request_order::RequestOrder::run_in(turn, place_canvas_output(app, request, rect)).await
}

async fn place_canvas_output(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
    rect: CanvasOutputRect,
) -> Result<(), String> {
    if ![
        rect.x,
        rect.y,
        rect.width,
        rect.height,
        rect.dpr,
        rect.viewport_height,
        rect.viewport_width,
    ]
    .iter()
    .all(|n| n.is_finite())
        || rect.width <= 0.0
        || rect.height <= 0.0
        || rect.dpr <= 0.0
    {
        return Err("invalid canvas output geometry".to_owned());
    }
    if rect.clip.as_ref().is_some_and(|clip| {
        ![clip.x, clip.y, clip.width, clip.height]
            .iter()
            .all(|n| n.is_finite())
            || clip.width < 0.0
            || clip.height < 0.0
    }) {
        return Err("invalid canvas output clipping".to_owned());
    }
    let id = output_id(&request)?.to_owned();
    #[cfg(not(target_vendor = "apple"))]
    let (redraw_app, redraw_id) = (app.clone(), id.clone());
    let resized = with_layer(app, id, move |layer, _, _app, id| {
        let full_window = rect.x == 0.0
            && rect.y == 0.0
            && (rect.height - rect.viewport_height).abs() < 0.5
            && (rect.width - rect.viewport_width).abs() < 0.5
            && id == "main-canvas";
        #[cfg(not(target_vendor = "apple"))]
        {
            layer.set_rect(
                [rect.x, rect.y, rect.width, rect.height],
                rect.dpr,
                full_window,
                rect.clip.map(|c| [c.x, c.y, c.width, c.height]),
            )
        }
        #[cfg(target_vendor = "apple")]
        {
            let (window, webview) = apple_window(_app)?;
            // Main-role retained handle; closure is on the native main thread.
            let css = objc2_core_foundation::CGRect::new(
                objc2_core_foundation::CGPoint::new(rect.x, rect.y),
                objc2_core_foundation::CGSize::new(rect.width, rect.height),
            );
            let frame = crate::platform::apple::layer::canvas_native_frame(&window, webview, css);
            let clip_frame = rect.clip.as_ref().map(|clip| {
                let clip_css = objc2_core_foundation::CGRect::new(
                    objc2_core_foundation::CGPoint::new(clip.x, clip.y),
                    objc2_core_foundation::CGSize::new(clip.width, clip.height),
                );
                let clip_native =
                    crate::platform::apple::layer::canvas_native_frame(&window, webview, clip_css);
                // Mask geometry is layer-local; both rectangles underwent
                // the same AppKit / UIKit coordinate conversion.
                objc2_core_foundation::CGRect::new(
                    objc2_core_foundation::CGPoint::new(
                        clip_native.origin.x - frame.origin.x,
                        clip_native.origin.y - frame.origin.y,
                    ),
                    clip_native.size,
                )
            });
            crate::platform::apple::layer::set_canvas_output_rect(
                unsafe { layer.as_raw_unchecked() },
                frame,
                rect.dpr,
                full_window,
                matches!(rect.content_anchor, CanvasContentAnchor::Right),
                clip_frame,
            );
            Ok(())
        }
    })
    .await;
    // A resize_surface frame can reach the render thread before this native
    // child resize, leaving its swapchain at the old window extent. Repaint
    // once the child has its new bounds so the next acquire replaces that
    // swapchain even when the scene is idle. Do this after with_layer releases
    // the canvas-outputs lock that host() also takes for detached outputs.
    #[cfg(not(target_vendor = "apple"))]
    if resized.is_ok() {
        if let Ok(host) = host(redraw_app.state::<AppState>().inner(), &redraw_id) {
            let _ = host.request_redraw();
        }
    }
    resized
}

async fn with_layer<T: Send + 'static>(
    app: tauri::AppHandle,
    id: String,
    action: impl FnOnce(&CanvasLayer, usize, &tauri::AppHandle, &str) -> Result<T, String>
        + Send
        + 'static,
) -> Result<T, String> {
    let handle = app.clone();
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let state = handle.state::<AppState>();
        let main = state.main_layer.lock().unwrap_or_else(|e| e.into_inner());
        let outputs = state
            .canvas_outputs
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let layer = if id == "main-canvas" {
            main.as_ref()
        } else {
            outputs.get(&id).map(|o| &o.layer)
        };
        let result = layer
            .ok_or_else(|| "canvas output is closed".to_owned())
            .and_then(|layer| action(layer, outputs.len(), &handle, &id));
        let _ = tx.send(result);
    })
    .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv().map_err(|e| e.to_string())?)
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(target_vendor = "apple")]
fn apple_window(app: &tauri::AppHandle) -> Result<(tauri::WebviewWindow, usize), String> {
    let window = app
        .get_webview_window("main")
        .ok_or("main window unavailable")?;
    let webview = app
        .state::<AppState>()
        .native_webview
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .ok_or("native webview unavailable")?;
    Ok((window, webview))
}

#[tauri::command]
pub async fn close_canvas_output(app: tauri::AppHandle, id: String) -> Result<(), String> {
    if id == "main-canvas" {
        return Err("main output belongs to the application".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let lifecycle = app.state::<Lifecycle>();
        let _guard = lifecycle.serial.lock().unwrap_or_else(|e| e.into_inner());
        let output = app
            .state::<AppState>()
            .canvas_outputs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&id);
        app.state::<crate::request_order::RequestOrder>().close(&id);
        if let Some(output) = output {
            output.host.shutdown();
            release(&app, output.layer)?;
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Actual layer geometry for native diagnostics. Reads the retained main-role
/// handle on the main thread; DOM/IPC acknowledgements are not geometry proof.
#[tauri::command]
pub async fn read_canvas_output_geometry(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<serde_json::Value, String> {
    let id = output_id(&request)?.to_owned();
    with_layer(app,id,move |layer,additional,_app,id| {
        #[cfg(not(target_vendor="apple"))]
        { layer.geometry(id,additional) }
        #[cfg(target_vendor="apple")]
        {
            let (window,webview)=apple_window(_app)?;
            let layer = unsafe { layer.as_raw_unchecked() };
            let frame = layer.frame();
            let drawable = layer.drawableSize();
            let css = crate::platform::apple::layer::canvas_css_frame(&window, webview, frame);
            let (in_window, window_size) = crate::platform::apple::layer::canvas_window_frame(&window, frame);
            Ok(serde_json::json!({ "outputId": id, "x": frame.origin.x, "nativeY": frame.origin.y, "cssX": css.origin.x, "cssY": css.origin.y, "width": frame.size.width, "height": frame.size.height, "dpr": layer.contentsScale(), "deviceWidth": drawable.width, "deviceHeight": drawable.height, "windowX": in_window.origin.x, "windowTopY": in_window.origin.y, "windowWidth": window_size.width, "windowHeight": window_size.height, "masksToBounds": layer.masksToBounds(), "hidden": layer.isHidden(), "liveAdditionalOutputs": additional }))
        }
    }).await
}

/// Only release-derived E2E can request actual own-window compositor evidence.
#[tauri::command]
pub async fn capture_canvas_window(app: tauri::AppHandle) -> Result<tauri::ipc::Response, String> {
    #[cfg(all(target_os = "macos", feature = "e2e-runtime"))]
    {
        let handle = app.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        app.run_on_main_thread(move || {
            let result = handle
                .get_webview_window("main")
                .ok_or_else(|| "main window unavailable".to_owned())
                .and_then(|window| {
                    crate::platform::macos::own_window_capture::capture(&window, tx.clone())
                });
            if let Err(error) = result {
                let _ = tx.send(Err(error));
            }
        })
        .map_err(|e| e.to_string())?;
        tauri::async_runtime::spawn_blocking(move || {
            rx.recv_timeout(std::time::Duration::from_secs(15))
                .map_err(|e| e.to_string())?
                .map(tauri::ipc::Response::new)
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(all(target_os = "macos", feature = "e2e-runtime")))]
    {
        let _ = app;
        Err("own-window compositor observation is only available in macOS E2E".to_owned())
    }
}

fn budget_json(
    snapshot: render_core::resource_budget::ResourceBudgetSnapshot,
) -> Result<serde_json::Value, String> {
    let instance = snapshot
        .host_instance
        .ok_or_else(|| "native resource host identity unavailable".to_owned())?;
    Ok(serde_json::json!({
        "hostInstance": format!("{}:{}", instance, snapshot.owner_generation),
        "revision": snapshot.revision,
        "referenceTargetBytes": snapshot.reference_bytes,
        "representableMinimumBytes": render_core::resource_budget::MINIMUM_CAP_BYTES,
        "configuredTargetBytes": snapshot.cap_bytes,
        "cacheLimitBytes": snapshot.cache_limit_bytes,
        "tilePoolBytes": snapshot.tile_pool_bytes,
        "cpuDecodedLimitBytes": snapshot.cpu_decoded_limit_bytes,
        "retainedTextLimitBytes": snapshot.retained_text_limit_bytes,
        "contextBudgetedBytes": snapshot.context_budgeted_bytes,
        "contextPurgeableBytes": snapshot.context_purgeable_bytes,
        "externalEffectBytes": snapshot.external_effect_bytes,
        "cpuEncodedBytesEstimate": snapshot.cpu_encoded_bytes_estimate,
        "cpuRgbaBytesEstimate": snapshot.cpu_rgba_bytes_estimate,
        "deviceResidentBytes": null, "pinnedBytes": null, "inFlightBytes": null,
        "reclaimedBytes": null, "gpuCompleted": null,
        "auxiliaryDomains": [
            { "domain": "measurement-cpu", "sharing": "independent", "observedBytes": null },
            { "domain": "document-cpu", "sharing": "independent", "observedBytes": null },
            { "domain": "clipboard-cpu", "sharing": "independent", "observedBytes": null },
            { "domain": "native-drawable-gpu", "sharing": "independent", "observedBytes": null },
            { "domain": "export-pinned-gpu", "sharing": "context-subset", "observedBytes": null }
        ]
    }))
}
#[tauri::command]
pub async fn claim_canvas_resource_budget(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
    owner_generation: u64,
    order: tauri::State<'_, crate::request_order::RequestOrder>,
) -> Result<serde_json::Value, String> {
    let _turn = order.turn(&request).await?;
    let render = host(&app.state::<AppState>(), output_id(&request)?)?;
    tauri::async_runtime::spawn_blocking(move || {
        let snapshot = render
            .claim_resource_budget(owner_generation)
            .map_err(|e| format!("{e:?}"))?;
        budget_json(snapshot)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn set_canvas_resource_budget(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
    owner_generation: u64,
    revision: u64,
    target_bytes: usize,
    order: tauri::State<'_, crate::request_order::RequestOrder>,
) -> Result<serde_json::Value, String> {
    let _turn = order.turn(&request).await?;
    let render = host(&app.state::<AppState>(), output_id(&request)?)?;
    tauri::async_runtime::spawn_blocking(move || {
        let snapshot = render
            .set_resource_budget(owner_generation, revision, target_bytes)
            .map_err(|e| format!("{e:?}"))?;
        budget_json(snapshot)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn read_canvas_resource_budget(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
    owner_generation: u64,
    order: tauri::State<'_, crate::request_order::RequestOrder>,
) -> Result<serde_json::Value, String> {
    let _turn = order.turn(&request).await?;
    let render = host(&app.state::<AppState>(), output_id(&request)?)?;
    tauri::async_runtime::spawn_blocking(move || {
        let snapshot = render
            .read_resource_budget(owner_generation)
            .map_err(|e| format!("{e:?}"))?;
        budget_json(snapshot)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn discard_canvas_derived_resources(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
    owner_generation: u64,
) -> Result<serde_json::Value, String> {
    let render = host(&app.state::<AppState>(), output_id(&request)?)?;
    tauri::async_runtime::spawn_blocking(move || {
        let snapshot = render
            .discard_derived_resources(owner_generation)
            .map_err(|e| format!("{e:?}"))?;
        budget_json(snapshot)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_vendor = "apple")]
    #[test]
    fn metal_keeps_the_initial_scale_when_the_window_is_not_ready() {
        assert_eq!(initial_metal_dpr(None, true), 2.0);
        assert_eq!(initial_metal_dpr(None, false), 1.0);
        assert_eq!(initial_metal_dpr(Some(1.0), true), 1.0);
        assert_eq!(initial_metal_dpr(Some(2.0), false), 2.0);
    }

    #[test]
    #[ignore = "requires a native GPU device"]
    fn only_a_live_main_output_can_be_reused() {
        let host = crate::platform::host::spawn_offscreen_render_host().unwrap();
        assert!(reuse_output(true, &host).is_ok());
        assert!(reuse_output(false, &host).is_err());
        host.shutdown();
        assert!(reuse_output(true, &host).is_err());
    }
}
