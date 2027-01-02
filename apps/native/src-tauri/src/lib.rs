//! crystal native shell: the Tauri entry point.
//!
//! A transparent webview hosts the editor. Each canvas has a render-core
//! RenderHost behind it, using Metal on Apple or Vulkan on Windows and Linux.
//! The command protocol and output identities are shared across platforms.

#[cfg(all(desktop, not(feature = "release-preview")))]
mod app_updates;
mod browser;
#[cfg(desktop)]
mod native_crash;
#[cfg(desktop)]
mod native_crash_delivery;
#[cfg(desktop)]
mod native_crash_host;
#[cfg(desktop)]
mod web_content;
#[cfg(target_os = "macos")]
pub fn initialize_native_crash() -> Option<impl std::any::Any> {
    native_crash_host::initialize()
}

#[cfg(desktop)]
mod tls_provider;

mod build_identity;
mod canvas_activity;
mod canvas_outputs;
mod commands;
#[cfg(desktop)]
mod deep_link;
#[cfg(desktop)]
mod desktop_auth;
#[cfg(target_os = "windows")]
mod desktop_http;
#[cfg(target_os = "windows")]
mod desktop_realtime;
mod detached_renderer;
#[cfg(desktop)]
mod local_ai;
#[cfg(desktop)]
pub mod local_close;
#[cfg(desktop)]
pub mod local_library;
#[cfg(desktop)]
mod local_mcp;
#[cfg(desktop)]
mod managed_downloads;
#[cfg(debug_assertions)]
pub mod native_profile_trace;
#[cfg(desktop)]
mod node_helper;
mod platform;
mod plugin_artifact_store;
#[cfg(target_vendor = "apple")]
mod plugin_network;
#[cfg(desktop)]
mod preview_runtimes;
mod raster_export_frame;
mod request_order;
#[cfg(desktop)]
mod startup;
#[cfg(test)]
mod test_support;

use std::collections::HashMap;
#[cfg(any(test, all(target_os = "macos", feature = "e2e-runtime")))]
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use tauri::Manager;

use platform::host::CanvasLayer;
use render_core::native_api::{ExportTicket, RenderHost};
#[cfg(debug_assertions)]
use render_core::trace::NativeTraceControl;
#[cfg(debug_assertions)]
use render_core::trace::NativeTraceWatchdog;

#[cfg(debug_assertions)]
use native_profile_trace::NativeProfileTraceAdapter;

/// Shared app state: the render host + the main-thread layer handle.
pub(crate) struct AppState {
    /// The render-core host. Kept alive here so its render thread outlives setup;
    /// the command surface (`commands.rs`) forwards into it. Wrapped in `Arc` so
    /// the blocking read-back/`apply_deltas` commands can clone the handle into a
    /// `spawn_blocking` closure (off Tauri's main thread) without moving the
    /// non-`'static` `State` borrow.
    pub(crate) host: Mutex<Option<Arc<RenderHost>>>,
    pub(crate) canvas_outputs: Mutex<HashMap<String, canvas_outputs::CanvasOutput>>,
    pub(crate) detached_sessions: Arc<detached_renderer::DetachedRenderSessionRegistry<RenderHost>>,
    /// Tickets accepted by the render thread and awaiting an explicit
    /// `await_export` call from the webview.
    pub(crate) export_tickets: Arc<Mutex<HashMap<u32, ExportTicket>>>,
    /// Main-thread-only layer handle for `set_layer_frame` updates (used by
    /// `set_canvas_rect`). Held so the injected layer outlives setup.
    pub(crate) main_layer: Mutex<Option<CanvasLayer>>,
    pub(crate) canvas_activity: Mutex<canvas_activity::CanvasActivity>,
    pub(crate) native_webview: Mutex<Option<usize>>,
    #[cfg(debug_assertions)]
    pub(crate) native_trace: Mutex<Option<NativeTraceControl>>,
    #[cfg(debug_assertions)]
    pub(crate) native_watchdog: Mutex<Option<NativeTraceWatchdog>>,
    #[cfg(debug_assertions)]
    pub(crate) native_profile_trace: Mutex<Option<NativeProfileTraceAdapter>>,
    #[cfg(debug_assertions)]
    pub(crate) native_trace_lifecycle: Arc<Mutex<()>>,
}

pub(crate) trait DetachedRegistryState<H: detached_renderer::registry::DetachedHost> {
    fn detached_sessions(&self) -> &Arc<detached_renderer::DetachedRenderSessionRegistry<H>>;
}

impl DetachedRegistryState<RenderHost> for AppState {
    fn detached_sessions(
        &self,
    ) -> &Arc<detached_renderer::DetachedRenderSessionRegistry<RenderHost>> {
        &self.detached_sessions
    }
}

#[cfg(test)]
pub(crate) fn detached_sessions_for_boundary<H, S>(
    state: &S,
) -> Arc<detached_renderer::DetachedRenderSessionRegistry<H>>
where
    H: detached_renderer::registry::DetachedHost,
    S: DetachedRegistryState<H>,
{
    Arc::clone(state.detached_sessions())
}

pub(crate) fn production_detached_sessions(
) -> Arc<detached_renderer::DetachedRenderSessionRegistry<RenderHost>> {
    Arc::new(detached_renderer::DetachedRenderSessionRegistry::new(
        || {
            platform::host::spawn_offscreen_render_host()
                .map_err(|_| "detached-renderer: host-dead".to_owned())
        },
    ))
}

pub(crate) fn detached_sessions_for_app_state(
    state: &AppState,
) -> Arc<detached_renderer::DetachedRenderSessionRegistry<RenderHost>> {
    Arc::clone(&state.detached_sessions)
}

fn should_shutdown_detached_sessions(label: &str, event: &tauri::WindowEvent) -> bool {
    label == "main" && matches!(event, tauri::WindowEvent::Destroyed)
}

pub(crate) fn handle_detached_window_event<H, S>(state: &S, label: &str, event: &tauri::WindowEvent)
where
    H: detached_renderer::registry::DetachedHost,
    S: DetachedRegistryState<H>,
{
    if should_shutdown_detached_sessions(label, event) {
        state.detached_sessions().shutdown_all();
    }
}

#[cfg(any(test, all(desktop, any(debug_assertions, feature = "e2e-runtime"))))]
fn validate_runtime_identifier(actual_identifier: &str, e2e: bool) -> Result<(), String> {
    let canonical = build_identity::CANONICAL_APP_BUNDLE_ID;
    // E2E builds belong to their worktree; a dev build belongs to its dev-stack slot.
    let accepted = if e2e {
        actual_identifier == format!("{canonical}.dev.w{}", build_identity::WORKSPACE_DIGEST)
    } else {
        actual_identifier
            .strip_prefix(&format!("{canonical}.dev.s"))
            .is_some_and(|slot| !slot.is_empty() && slot.bytes().all(|byte| byte.is_ascii_digit()))
    };
    if accepted {
        return Ok(());
    }
    let expected = if e2e {
        format!("{canonical}.dev.w{}", build_identity::WORKSPACE_DIGEST)
    } else {
        format!("{canonical}.dev.s<slot>")
    };
    Err(format!(
        "Native {} runtime requires the isolated identifier {expected:?}, got \
         {actual_identifier:?}. Use the package.json native lifecycle command instead of Cargo/Tauri directly.",
        if e2e { "E2E" } else { "development" }
    ))
}

#[cfg(any(test, all(target_os = "macos", feature = "e2e-runtime")))]
fn bundled_resource_dir(executable: &Path) -> Result<PathBuf, String> {
    let macos_dir = executable
        .parent()
        .filter(|path| path.file_name().is_some_and(|name| name == "MacOS"))
        .ok_or_else(|| {
            format!(
                "native E2E executable is not inside a macOS app bundle: {}",
                executable.display()
            )
        })?;
    let contents_dir = macos_dir
        .parent()
        .filter(|path| path.file_name().is_some_and(|name| name == "Contents"))
        .ok_or_else(|| {
            format!(
                "native E2E executable has no Contents directory: {}",
                executable.display()
            )
        })?;
    let app_bundle = contents_dir.parent().filter(|path| {
        path.extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("app"))
    });
    if app_bundle.is_none() {
        return Err(format!(
            "native E2E executable has no .app bundle parent: {}",
            executable.display()
        ));
    }
    Ok(contents_dir.join("Resources"))
}

#[cfg(test)]
mod native_bundle_profile_tests {
    use std::path::{Path, PathBuf};

    use super::{bundled_resource_dir, validate_runtime_identifier};

    fn canonical() -> &'static str {
        crate::build_identity::CANONICAL_APP_BUNDLE_ID
    }

    #[test]
    fn accepts_a_dev_stack_slot_identifier_for_development() {
        for slot in ["0", "1", "19"] {
            let identifier = format!("{}.dev.s{slot}", canonical());
            assert_eq!(validate_runtime_identifier(&identifier, false), Ok(()));
        }
    }

    #[test]
    fn accepts_only_this_worktree_identifier_for_e2e() {
        let expected = format!(
            "{}.dev.w{}",
            canonical(),
            crate::build_identity::WORKSPACE_DIGEST
        );
        assert_eq!(validate_runtime_identifier(&expected, true), Ok(()));
        let other = format!("{}.dev.w000000000000", canonical());
        assert!(validate_runtime_identifier(&other, true).is_err());
        let slot = format!("{}.dev.s0", canonical());
        assert!(validate_runtime_identifier(&slot, true).is_err());
    }

    #[test]
    fn rejects_the_canonical_product_identifier() {
        for e2e in [false, true] {
            let error = validate_runtime_identifier(canonical(), e2e).unwrap_err();
            assert!(error.contains("package.json native lifecycle"));
        }
    }

    #[test]
    fn rejects_a_malformed_slot_identifier_for_development() {
        for suffix in ["s", "sx", "s1a", "w0123456789ab"] {
            let identifier = format!("{}.dev.{suffix}", canonical());
            assert!(validate_runtime_identifier(&identifier, false).is_err());
        }
    }

    #[test]
    fn resolves_resources_from_a_directly_spawned_macos_bundle_executable() {
        assert_eq!(
            bundled_resource_dir(Path::new("/tmp/Crystal.app/Contents/MacOS/Crystal")),
            Ok(PathBuf::from("/tmp/Crystal.app/Contents/Resources")),
        );
    }

    #[test]
    fn rejects_an_executable_outside_a_macos_bundle() {
        assert!(bundled_resource_dir(Path::new("/tmp/Crystal")).is_err());
    }
}

/// Rebuild the render-core surface to the canvas layer's current size.
///
/// Runs on the MAIN thread. `resize_surface` is a request/reply that rebuilds the
/// drawable plus the screen surface and renders; the blocking hop is deliberate,
/// since a native app draws synchronously with its own resize.
///
/// Locks are taken one at a time so a resize never contends with a command
/// holding the other.
#[cfg(any(target_os = "macos", target_os = "ios"))]
fn sync_canvas_surface(app: &tauri::AppHandle, scale: Option<f64>) {
    let state = app.state::<AppState>();

    let size = {
        let guard = state.main_layer.lock().unwrap_or_else(|e| e.into_inner());
        guard.as_ref().and_then(|layer| {
            // SAFETY: `sync_canvas_surface` is dispatched from the native main
            // thread. This is the main-role handle; scale updates and bounds/
            // scale reads are exactly its audited layer-tree operations.
            let layer = unsafe { layer.as_raw_unchecked() };
            // Keep density current: the device size below is `bounds ×
            // contentsScale`, and the web side derives the same size from
            // `devicePixelRatio`. A stale scale (window moved to a display of
            // another density) makes the two disagree, and both push
            // `resize_surface`.
            if let Some(scale) = scale {
                platform::apple::layer::set_layer_scale(layer, scale);
            }
            platform::apple::layer::canvas_device_size(layer)
        })
    };
    let Some((width, height)) = size else { return };

    let host = state.host.lock().unwrap_or_else(|e| e.into_inner()).clone();
    if let Some(host) = host {
        let _ = host.resize_surface(width, height);
    }
}

/// Desktop / mobile entry point invoked by `main.rs`.
///
/// ## iOS lifecycle (backgrounding)
///
/// iOS kills an app that touches the GPU while backgrounded, so a naive
/// always-on render loop would be a crash risk. This shell is safe by
/// construction WITHOUT an explicit pause hook: the render-core `RenderHost`
/// loop is render-on-demand. It parks on its channel `recv` when idle and only
/// wakes on a command that implies a visual change. When iOS resigns-active the
/// WKWebView suspends its JS, so no `apply_deltas`/`set_viewport`/… commands are
/// dispatched and the render thread naturally parks (zero frames) until the app
/// returns to foreground. The only unguarded window is an in-flight present at
/// the exact instant of suspension.
///
/// `RenderHost` (`render_core::native_api`) exposes NO pause/resume primitive
/// today (methods: `apply_deltas`, `set_viewport`, `set_fast_mode`, read-backs,
/// `shutdown`), and adding one is out of scope for this shell. If the in-flight
/// window ever proves to matter on a physical device, the fix is a pause
/// `AtomicBool` on the render loop in render-core, wired here from a Tauri
/// `RunEvent`: recorded as a follow-up, not built for the simulator-verified v1.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    node_helper::windows_job::run_if_supervisor();
    #[cfg(target_os = "linux")]
    platform::linux::init_display_threads();
    // Desktop background policy and isolated E2E storage are applied before
    // building windows, consistently across development and release configs.
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    build_identity::validate_preview(context.config(), cfg!(feature = "release-preview"))
        .expect("Crystal Preview requires an isolated macOS bundle without updates");
    #[cfg(target_os = "macos")]
    if let Some(window) = context
        .config_mut()
        .app
        .windows
        .iter_mut()
        .find(|window| window.label == "main")
    {
        // Keep the sole JS session-refresh owner schedulable in a hidden window.
        // macOS may still delay timers; the session catches up before I/O.
        // While an agent works the page lifts this itself (`background_work`).
        // iOS retains suspension so background JS cannot dispatch GPU work.
        window.background_throttling =
            Some(tauri::utils::config::BackgroundThrottlingPolicy::Throttle);
    }
    #[cfg(all(desktop, any(debug_assertions, feature = "e2e-runtime")))]
    validate_runtime_identifier(&context.config().identifier, cfg!(feature = "e2e-runtime"))
        .unwrap_or_else(|message| panic!("{message}"));
    #[cfg(feature = "e2e-runtime")]
    for window in &mut context.config_mut().app.windows {
        // Test processes must read assets from this exact release-derived
        // binary instead of a previous WKWebView cache.
        window.incognito = true;
        #[cfg(target_os = "macos")]
        if tauri_plugin_crystal_e2e_runtime::background_input() {
            window.focus = false;
            window.background_throttling =
                Some(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
        }
    }

    // A reporter re-exec must enter the crash service before single-instance routing.
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let _native_crash = native_crash_host::initialize(&context.config().identifier);
    let builder = tauri::Builder::default();
    // Detect a second process before initializing any other plugin.
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let builder = builder.plugin(deep_link::single_instance());
    #[cfg(all(target_os = "macos", feature = "e2e-runtime"))]
    let builder =
        builder.activate_ignoring_other_apps(!tauri_plugin_crystal_e2e_runtime::background_input());
    // Advertise the decoder in this binary before a dev WebView loads newer JS.
    let builder = builder.append_invoke_initialization_script(
        "Object.defineProperties(window, {
            __CRYSTAL_ANIMATION_INSTANCE_TRANSITIONS__: { value: true },
            __CRYSTAL_FRAME_GROWTH__: { value: true },
            __CRYSTAL_ANIMATION_FOLLOW__: { value: true },
            __CRYSTAL_ORDERED_CAMERA__: { value: true },
            __CRYSTAL_RESOURCE_BATCHES__: { value: true },
            __CRYSTAL_REQUEST_ORDER__: { value: true }
        });",
    );
    #[cfg(desktop)]
    let builder = local_ai::file_previews::register(builder);
    #[cfg(all(target_os = "macos", not(feature = "e2e-runtime")))]
    let builder = builder
        .manage(platform::macos::start_window::Reveal::default())
        .append_invoke_initialization_script(
            "Object.defineProperty(window,'__CRYSTAL_REVEAL_THEME__',{value:true});",
        );
    // macOS window movement belongs to the shell, including before the product
    // mounts and when loading/auth/failure screens replace the editor chrome.
    #[cfg(target_os = "macos")]
    let builder =
        builder.append_invoke_initialization_script(include_str!("platform/macos/windowDrag.js"));
    #[cfg(feature = "e2e-runtime")]
    let builder = builder
        .plugin(tauri_plugin_wdio::init())
        .plugin(tauri_plugin_wdio_webdriver::init());
    #[cfg(feature = "e2e-runtime")]
    let builder = builder.plugin(tauri_plugin_crystal_e2e_runtime::init());
    #[cfg(debug_assertions)]
    let builder = builder.plugin(tauri_plugin_crystal_dev_profile::init());

    #[cfg(all(desktop, not(feature = "release-preview")))]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(app_updates::UpdateState::default());

    #[cfg(desktop)]
    let builder = builder
        .manage(local_close::CloseGate::default())
        .manage(web_content::Recovery::default());
    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(web_content::on_termination);

    #[cfg(target_os = "macos")]
    let mut restarting = false;
    builder
        // Native file export (save dialog + fs write) for the native ClientHost.
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // The session refresh token, kept in the Keychain under this build's
        // bundle identifier.
        .plugin(tauri_plugin_crystal_credentials::init())
        // Provider sign-in: the provider's pages open in the system browser,
        // where the user's own password manager and passkeys work and the app
        // never sees the provider credential; the server then hands the result
        // back through a `crystal-auth://callback` deep link.
        .plugin(tauri_plugin_opener::init())
        // TODO(macOS): Consider registering Crystal as an HTTP(S) URL handler.
        // Route incoming links to the built-in browser at launch and while running.
        // Decide where to open links when no document is active.
        .plugin(tauri_plugin_deep_link::init())
        .manage(canvas_outputs::Lifecycle::default())
        .manage(request_order::RequestOrder::default())
        .manage(AppState {
            host: Mutex::new(None),
            canvas_outputs: Mutex::new(HashMap::new()),
            detached_sessions: production_detached_sessions(),
            export_tickets: Arc::new(Mutex::new(HashMap::new())),
            main_layer: Mutex::new(None),
            canvas_activity: Mutex::new(canvas_activity::CanvasActivity::default()),
            native_webview: Mutex::new(None),
            #[cfg(debug_assertions)]
            native_trace: Mutex::new(None),
            #[cfg(debug_assertions)]
            native_watchdog: Mutex::new(None),
            #[cfg(debug_assertions)]
            native_profile_trace: Mutex::new(None),
            #[cfg(debug_assertions)]
            native_trace_lifecycle: Arc::new(Mutex::new(())),
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                let owner = app.handle().clone();
                if let Err(error) = platform::macos::app_quit::install(move || {
                    local_close::try_emit(&owner, local_close::CloseKind::AppKitQuit)
                }) {
                    eprintln!("[crystal-native] could not install the macOS quit handler: {error}");
                }
            }
            let app_data_dir = app.path().app_data_dir().map_err(|error| {
                std::io::Error::other(format!(
                    "failed to resolve application data directory: {error}"
                ))
            })?;
            #[cfg(desktop)]
            {
                let production_root = app_data_dir
                    .parent()
                    .ok_or_else(|| std::io::Error::other("invalid app data root"))?
                    .join(build_identity::CANONICAL_APP_BUNDLE_ID);
                #[cfg(feature = "e2e-runtime")]
                let test_run = Some(
                    app.state::<tauri_plugin_crystal_e2e_runtime::RuntimeState>()
                        .local_library_namespace()
                        .to_owned(),
                );
                #[cfg(not(feature = "e2e-runtime"))]
                let test_run = None;
                let profile = local_library::commands::LibraryProfile::new(
                    app_data_dir.clone(),
                    production_root,
                    test_run,
                )?;
                let backend = option_env!("CRYSTAL_LOCAL_LIBRARY_API_URL")
                    .unwrap_or("https://api.crystal.design")
                    .to_owned();
                let library = local_library::commands::LibraryCommandState::new(profile, backend)?;
                let library = library.with_identity_store(
                    tauri_plugin_crystal_credentials::library_identity_store(
                        app.config().identifier.clone(),
                        app.path().app_local_data_dir()?,
                    ),
                );
                app.manage(Arc::new(library));
                #[cfg(target_os = "windows")]
                app.manage(desktop_http::HttpState::default());
                #[cfg(feature = "e2e-runtime")]
                app.add_capability(
                    tauri::ipc::CapabilityBuilder::new("local-library-e2e")
                        .webview("main")
                        .permission("allow-local-library-test-environment")
                        .permission("allow-local-library-test-cleanup")
                        .permission("allow-local-library-test-configure")
                        .permission("allow-local-library-test-clear-faults")
                        .permission("allow-local-library-test-crash-now")
                        .permission("allow-local-library-test-cleanup-run"),
                )?;
            }
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            {
                let data = app.path().local_data_dir()?;
                let admission = std::sync::Arc::default();
                app.manage(preview_runtimes::PreviewRuntimes::new(
                    preview_runtimes::root(data.clone()),
                    std::sync::Arc::clone(&admission),
                ));
                app.manage(local_ai::acp_agents::AcpAgents::new(
                    (data, app.path().cache_dir()?),
                    admission,
                ));
            }
            let plugin_artifact_store_root = app_data_dir.join("plugins");
            let plugin_artifact_store =
                plugin_artifact_store::FileSystemPluginArtifactStore::open_or_create(
                    plugin_artifact_store_root,
                )
                .map_err(|error| std::io::Error::other(error.to_string()))?;
            app.manage(plugin_artifact_store::PluginArtifactStoreState::new(
                plugin_artifact_store,
            ));

            #[cfg(target_os = "macos")]
            {
                #[cfg(feature = "e2e-runtime")]
                let resource_dir =
                    bundled_resource_dir(&std::env::current_exe().map_err(|error| {
                        std::io::Error::other(format!(
                            "failed to resolve native E2E executable: {error}"
                        ))
                    })?)
                    .map_err(std::io::Error::other)?;
                #[cfg(not(feature = "e2e-runtime"))]
                let resource_dir = app.path().resource_dir().map_err(|error| {
                    std::io::Error::other(format!(
                        "failed to resolve application resource directory: {error}"
                    ))
                })?;
                app.manage(platform::macos::sandbox::PlatformSandboxState::new(
                    &resource_dir,
                ));
                let (provider_data, provider_cache) = local_ai::provider_tools::shared_store::roots(
                    app.path().data_dir()?,
                    app.path().cache_dir()?,
                );
                let provider_tools =
                    local_ai::provider_tools::ProviderTools::new(provider_data, provider_cache);
                app.manage(provider_tools.clone());
                // The document previews' parsers, downloaded when a preview first needs one.
                app.manage(preview_runtimes::PreviewRuntimes::new(
                    preview_runtimes::root(app.path().data_dir()?),
                    provider_tools.admission(),
                ));
                // The helpers' Node runtime is installed on demand, not shipped in the bundle.
                // It shares disk admission with the provider CLIs it downloads beside.
                let (node_data, node_cache) =
                    local_ai::node_runtime::roots(app.path().data_dir()?, app.path().cache_dir()?);
                let node_runtime = local_ai::node_runtime::NodeRuntime::new(
                    node_data,
                    node_cache,
                    provider_tools.admission(),
                    local_ai::downloads::retention::AppKind::of(&app.config().identifier),
                );
                app.manage(node_runtime.clone());
                // ACP agents are installed on demand beside the provider CLIs and share their
                // disk admission. Nothing is downloaded until an agent is chosen; only versions
                // nothing uses are removed, once, off the main thread.
                let acp_agents = local_ai::acp_agents::AcpAgents::new(
                    (app.path().data_dir()?, app.path().cache_dir()?),
                    provider_tools.admission(),
                );
                let installed_agents = acp_agents.installed_bindings();
                app.manage(acp_agents);
                let sweeper = app.handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let swept =
                        local_ai::downloads::retention::Running::now().and_then(|running| {
                            sweeper
                                .state::<local_ai::acp_agents::AcpAgents>()
                                .sweep(&running, std::time::SystemTime::now())
                        });
                    if let Err(error) = swept {
                        eprintln!("[crystal-native] ACP agent cleanup skipped: {error}");
                    }
                });
                app.manage(local_ai::setup::SetupIssues::default());
                let bundle = local_ai::LocalAiBundle::of(&resource_dir.join("local-ai"));
                // Prepare Node and the provider CLIs at launch, before anyone signs in.
                if bundle.0 {
                    local_ai::setup::start(app.handle());
                }
                app.manage(bundle);
                let local_ai = local_ai::LocalAiProcessState::new(
                    resource_dir.join("local-ai"),
                    app_data_dir.join("local-ai"),
                    provider_tools,
                    node_runtime.clone(),
                );
                local_ai.restore_installed_agents(installed_agents);
                app.manage(local_ai);
                app.manage(local_mcp::LocalMcpState::new(
                    resource_dir.join("local-ai"),
                    app_data_dir.join("mcp"),
                    app.config().identifier.clone(),
                    app.config().main_binary_name.clone(),
                    node_runtime,
                ));
            }
            #[cfg(desktop)]
            app.manage(startup::DeviceStartupState::default());
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            {
                let resources = app.path().resource_dir()?;
                let data = app.path().app_local_data_dir()?;
                // Tauri may return a verbatim Windows path. Our local protocol
                // accepts drive paths, never device namespaces or network shares.
                #[cfg(windows)]
                let (resources, data) = (dunce::simplified(&resources), dunce::simplified(&data));
                let root = resources.join("local-ai");
                let relay = resources.join("local-mcp");
                let relay_data = data.join("mcp");
                app.manage(local_ai::LocalAiBundle::of(&root));
                let providers = local_ai::provider_tools::ProviderTools::new(root.clone());
                app.manage(providers.clone());
                app.manage(local_ai::LocalAiProcessState::new(
                    root,
                    data.join("local-ai"),
                    providers,
                    local_ai::node_runtime::NodeRuntime::new(relay.clone(), relay_data.clone()),
                ));
                app.manage(local_mcp::LocalMcpState::new(
                    relay,
                    relay_data,
                    app.config().identifier.clone(),
                    app.config().main_binary_name.clone(),
                ));
            }

            #[cfg(any(target_os = "macos", target_os = "ios"))]
            {
                let window = app.get_webview_window("main").expect("main window");
                #[cfg(target_os = "macos")]
                platform::macos::window_geometry::initialize(
                    &<tauri::WebviewWindow as AsRef<tauri::Webview>>::as_ref(&window).window(),
                );
                #[cfg(target_os = "macos")]
                // Keep the WebView transparent for the Metal canvas, but give the native
                // window an opaque fallback. A failed top-level navigation can replace
                // the app document with unstyled JSON before React can draw a background.
                <tauri::WebviewWindow as AsRef<tauri::Webview>>::as_ref(&window)
                    .window()
                    .set_background_color(Some(tauri::utils::config::Color(248, 249, 251, 255)))?;
                #[cfg(all(target_os = "macos", not(feature = "e2e-runtime")))]
                platform::macos::start_window::arm_fallback(app.handle());
                #[cfg(target_os = "macos")]
                platform::macos::camera_gesture::install(&window)?;
                let webview_owner = app.handle().clone();
                window.with_webview(move |webview| {
                    *webview_owner
                        .state::<AppState>()
                        .native_webview
                        .lock()
                        .unwrap_or_else(|e| e.into_inner()) = Some(webview.inner() as usize);
                })?;
                let prepared = canvas_outputs::prepare(&window, true)?;
                #[cfg(target_os = "macos")]
                {
                    let owner = app.handle().clone();
                    let (send, ready) = tokio::sync::watch::channel(None);
                    app.manage(canvas_outputs::MainReady(ready));
                    tauri::async_runtime::spawn_blocking(move || {
                        let outcome = canvas_outputs::start(&owner, "main-canvas".into(), prepared);
                        if let Err(ref error) = outcome {
                            eprintln!("[crystal-native] render host spawn failed: {error}");
                        }
                        let main = owner.clone();
                        // Replay any size/scale notifications that ran during construction.
                        let _ = owner.run_on_main_thread(move || {
                            let scale = main
                                .get_webview_window("main")
                                .and_then(|w| w.scale_factor().ok());
                            sync_canvas_surface(&main, scale);
                            send.send_replace(Some(outcome));
                        });
                    });
                }
                #[cfg(target_os = "ios")]
                if let Err(error) =
                    canvas_outputs::start(app.handle(), "main-canvas".into(), prepared)
                {
                    eprintln!("[crystal-native] render host spawn failed: {error}");
                }
            }
            #[cfg(not(all(target_os = "macos", not(feature = "e2e-runtime"))))]
            let main = app.get_webview_window("main").expect("main window");
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            web_content::install(&main)?;
            #[cfg(target_os = "macos")]
            web_content::install(app.handle());
            #[cfg(all(target_os = "macos", feature = "e2e-runtime"))]
            if tauri_plugin_crystal_e2e_runtime::background_input() {
                // Tauri show() calls makeKeyAndOrderFront. Keep the window in
                // the compositor without raising it over the user's work.
                // Keep the runner out of the Dock and the app switcher.
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
                tauri_plugin_crystal_e2e_runtime::order_in_behind(&main)?;
                platform::macos::traffic_lights::reapply(&main.as_ref().window());
                return Ok(());
            }
            #[cfg(not(all(target_os = "macos", not(feature = "e2e-runtime"))))]
            main.show()?;
            #[cfg(desktop)]
            deep_link::focus_main_window_on_open(app);
            #[cfg(all(debug_assertions, any(target_os = "windows", target_os = "linux")))]
            deep_link::register_development_schemes(app);
            #[cfg(all(target_os = "macos", feature = "e2e-runtime"))]
            platform::macos::traffic_lights::reapply(&main.as_ref().window());
            Ok(())
        })
        .on_page_load(|_webview, _payload| {
            #[cfg(desktop)]
            web_content::on_page_load(_webview, _payload.event());
            #[cfg(target_os = "windows")]
            if matches!(_payload.event(), tauri::webview::PageLoadEvent::Started) {
                desktop_http::close_for_navigation(_webview);
                desktop_realtime::close_for_navigation(_webview);
            }
            #[cfg(target_os = "macos")]
            platform::macos::camera_gesture::on_page_load(_webview, _payload.event());
            #[cfg(target_os = "macos")]
            platform::macos::background_work::on_page_load(_webview, _payload.event());
            browser::on_page_load(_webview, _payload.event());
        })
        .on_window_event(|_window, _event| {
            #[cfg(target_os = "macos")]
            platform::macos::window_geometry::on_window_event(_window, _event);
            #[cfg(target_os = "macos")]
            platform::macos::traffic_lights::on_window_event(_window, _event);
            #[cfg(target_os = "macos")]
            platform::macos::camera_gesture::on_window_event(_window, _event);
            #[cfg(not(target_os = "ios"))]
            if _window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = _event {
                    #[cfg(desktop)]
                    if local_close::emit(_window.app_handle(), local_close::CloseKind::Window) {
                        api.prevent_close();
                        return;
                    }
                    #[cfg(not(target_vendor = "apple"))]
                    {
                        api.prevent_close();
                        canvas_outputs::shutdown(_window.clone());
                    }
                }
            }
            if should_shutdown_detached_sessions(_window.label(), _event) {
                browser::shutdown(_window.app_handle());
                let state = _window.app_handle().state::<AppState>();
                let outputs: Vec<_> = state
                    .canvas_outputs
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .drain()
                    .map(|(_, output)| output)
                    .collect();
                for output in outputs {
                    output.host.shutdown();
                }
                *state
                    .native_webview
                    .lock()
                    .unwrap_or_else(|e| e.into_inner()) = None;
            }
            handle_detached_window_event(
                _window.app_handle().state::<AppState>().inner(),
                _window.label(),
                _event,
            );

            // Development and pre-macOS 26 releases use flattened fallbacks.
            // macOS 26+ release bundles leave the layered asset untouched.
            #[cfg(target_os = "macos")]
            if let Some(theme) = platform::macos::app_icon::theme_change(_event) {
                if let Err(error) = platform::macos::app_icon::apply(theme) {
                    eprintln!("[crystal-native] application icon update failed: {error}");
                }
            }
            // Drive the surface from the OS resize, not the webview: WKWebView
            // withholds `resize` from page JS until the gesture ends, so a
            // JS-driven rebuild leaves the whole drag on a stale drawable.
            // `windowDidResize:` fires DURING it, by which point the autoresizing
            // mask has already grown the layer.
            //
            // `ScaleFactorChanged` rides along: a density change resizes the
            // framebuffer without moving a single point coordinate.
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if matches!(
                _event,
                tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }
            ) {
                sync_canvas_surface(_window.app_handle(), _window.scale_factor().ok());
            }
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(all(target_os = "macos", not(feature = "e2e-runtime")))]
            platform::macos::start_window::reveal_start_window,
            #[cfg(target_os = "windows")]
            desktop_auth::windows::native_auth_request,
            #[cfg(target_os = "windows")]
            desktop_http::native_http_open,
            #[cfg(target_os = "windows")]
            desktop_http::native_http_write,
            #[cfg(target_os = "windows")]
            desktop_http::native_http_send,
            #[cfg(target_os = "windows")]
            desktop_http::native_http_read,
            #[cfg(target_os = "windows")]
            desktop_http::native_http_cancel,
            #[cfg(target_os = "windows")]
            desktop_realtime::native_realtime_open,
            #[cfg(target_os = "windows")]
            desktop_realtime::native_realtime_receive,
            #[cfg(target_os = "windows")]
            desktop_realtime::native_realtime_send,
            #[cfg(target_os = "windows")]
            desktop_realtime::native_realtime_close,
            #[cfg(desktop)]
            preview_runtimes::preview_runtime_load,
            #[cfg(desktop)]
            local_close::local_close_arm,
            #[cfg(desktop)]
            local_close::local_close_disarm,
            #[cfg(desktop)]
            local_close::local_close_progress,
            #[cfg(desktop)]
            local_close::local_close_cancel,
            #[cfg(desktop)]
            local_close::local_close_complete,
            #[cfg(desktop)]
            local_close::local_close_abandon,
            browser::external_apps::browser_list_external_apps,
            browser::external_apps::browser_open_external_app,
            browser::browser_create,
            browser::browser_update_view,
            browser::browser_navigate,
            browser::browser_back,
            browser::browser_forward,
            browser::browser_reload,
            browser::browser_stop,
            browser::browser_focus,
            browser::browser_close,
            browser::browser_resolve_host,
            browser::capture_session_open,
            browser::capture_session_evaluate,
            browser::capture_session_snapshot,
            browser::capture_session_fetch,
            browser::capture_session_close,
            #[cfg(desktop)]
            local_library::commands::local_library_verify_account,
            #[cfg(desktop)]
            local_library::commands::local_library_read_identity,
            #[cfg(desktop)]
            local_library::commands::local_library_recovery_copies,
            #[cfg(desktop)]
            local_library::commands::local_library_restore_copy,
            #[cfg(desktop)]
            local_library::commands::local_library_recovery_reveal,
            #[cfg(desktop)]
            local_library::commands::local_library_remember_identity,
            #[cfg(desktop)]
            local_library::commands::local_library_forget_identity,
            #[cfg(desktop)]
            local_library::commands::local_library_open,
            #[cfg(desktop)]
            local_library::commands::local_library_close,
            #[cfg(desktop)]
            local_library::commands::local_library_io,
            #[cfg(desktop)]
            local_library::commands::local_library_reveal,
            #[cfg(all(target_os = "macos", feature = "e2e-runtime"))]
            local_library::commands::local_library_test_environment,
            #[cfg(all(target_os = "macos", feature = "e2e-runtime"))]
            local_library::commands::local_library_test_configure,
            #[cfg(all(target_os = "macos", feature = "e2e-runtime"))]
            local_library::commands::local_library_test_clear_faults,
            #[cfg(all(target_os = "macos", feature = "e2e-runtime"))]
            local_library::commands::local_library_test_crash_now,
            #[cfg(all(target_os = "macos", feature = "e2e-runtime"))]
            local_library::commands::local_library_test_cleanup,
            #[cfg(all(target_os = "macos", feature = "e2e-runtime"))]
            local_library::commands::local_library_test_cleanup_run,
            #[cfg(not(feature = "release-preview"))]
            commands::app_update_preferences,
            #[cfg(not(feature = "release-preview"))]
            commands::app_update_set_channel,
            #[cfg(not(feature = "release-preview"))]
            commands::app_update_ready,
            #[cfg(not(feature = "release-preview"))]
            commands::app_update_restart,
            commands::frame_commit,
            commands::frame_presentation,
            commands::offer_camera_presentation,
            #[cfg(target_os = "macos")]
            commands::sync_camera_gesture,
            #[cfg(all(target_os = "macos", feature = "e2e-runtime"))]
            commands::sample_display_clock,
            commands::read_presentation_state,
            commands::resize_surface,
            canvas_outputs::claim_canvas_resource_budget,
            canvas_outputs::set_canvas_resource_budget,
            canvas_outputs::read_canvas_resource_budget,
            canvas_outputs::discard_canvas_derived_resources,
            #[cfg(target_os = "macos")]
            canvas_outputs::await_main_canvas,
            #[cfg(not(target_vendor = "apple"))]
            canvas_outputs::initialize_native_canvas,
            canvas_outputs::create_canvas_output,
            canvas_outputs::set_canvas_output_rect,
            canvas_outputs::close_canvas_output,
            canvas_outputs::read_canvas_output_geometry,
            canvas_outputs::capture_canvas_window,
            commands::set_debug_tiles,
            commands::set_programs_paused,
            commands::set_phantom_check,
            commands::register_font,
            commands::register_asset,
            commands::register_animation_clip,
            commands::register_asset_rgba,
            commands::register_resources,
            commands::register_program,
            commands::unregister_program,
            commands::text_layout_snapshot,
            commands::read_frame_metrics,
            commands::sample_pixels,
            commands::read_screen_still,
            commands::begin_export_node,
            commands::begin_export_selection,
            commands::begin_export_region,
            commands::await_export,
            commands::cancel_export,
            commands::export_node_pdf,
            commands::set_canvas_active,
            commands::cancel_canvas_cleanup,
            commands::host_platform,
            #[cfg(desktop)]
            native_crash_host::native_crash_set_identity,
            #[cfg(desktop)]
            native_crash_host::native_crash_set_privacy_policy,
            #[cfg(desktop)]
            web_content::sync_web_content_diagnostic,
            #[cfg(desktop)]
            web_content::report_page_state,
            #[cfg(desktop)]
            native_crash_host::native_crash_pending,
            #[cfg(desktop)]
            native_crash_host::native_crash_health,
            #[cfg(desktop)]
            native_crash_host::native_crash_upload,
            #[cfg(target_os = "macos")]
            platform::macos::background_work::hold_background_work,
            #[cfg(target_os = "macos")]
            platform::macos::background_work::release_background_work,
            #[cfg(target_os = "macos")]
            platform::macos::color_sampler::sample_screen_color,
            #[cfg(target_os = "macos")]
            platform::macos::file_picker::pick_file_entries,
            #[cfg(desktop)]
            platform::file_entries::read_clipboard_file_entries,
            #[cfg(desktop)]
            platform::file_entries::describe_dropped_file_entries,
            #[cfg(target_os = "macos")]
            platform::macos::cursor::restore_canvas_cursor,
            #[cfg(target_os = "macos")]
            platform::macos::cursor::set_canvas_cursor,
            #[cfg(desktop)]
            local_ai::local_ai_bundled,
            #[cfg(desktop)]
            local_ai::local_ai_bind_principal,
            #[cfg(desktop)]
            local_ai::local_ai_device_id,
            #[cfg(desktop)]
            local_ai::local_ai_public_key,
            #[cfg(desktop)]
            local_ai::local_ai_sign_challenge,
            #[cfg(desktop)]
            local_ai::local_ai_discover,
            #[cfg(desktop)]
            local_ai::local_ai_agent_catalog,
            #[cfg(desktop)]
            local_ai::local_ai_user_mcp_servers,
            #[cfg(desktop)]
            local_ai::local_ai_user_mcp_preferences,
            #[cfg(desktop)]
            local_ai::local_ai_connect_provider,
            #[cfg(desktop)]
            local_ai::local_ai_connect_agent,
            #[cfg(desktop)]
            local_ai::local_ai_connect_user_mcp,
            #[cfg(desktop)]
            local_ai::provider_tools::local_ai_prepare_provider,
            #[cfg(desktop)]
            local_ai::acp_agents::local_ai_prepare_agent,
            #[cfg(target_os = "macos")]
            local_ai::setup::local_ai_setup_issues,
            #[cfg(target_os = "macos")]
            local_ai::setup::local_ai_retry_setup,
            #[cfg(target_os = "macos")]
            local_ai::setup::local_ai_resume_setup,
            #[cfg(desktop)]
            local_ai::local_ai_execute,
            #[cfg(desktop)]
            local_ai::local_agent_rpc,
            #[cfg(desktop)]
            local_ai::local_agent_rpc_cancel,
            #[cfg(desktop)]
            local_ai::local_agent_document,
            #[cfg(desktop)]
            local_ai::local_agent_document_open,
            #[cfg(desktop)]
            local_ai::local_agent_document_subscribe,
            #[cfg(desktop)]
            local_ai::local_agent_editor_response,
            #[cfg(desktop)]
            local_ai::local_agent_editor_diagnostic,
            #[cfg(desktop)]
            local_ai::local_ai_browser_response,
            #[cfg(desktop)]
            local_ai::local_ai_cancel,
            #[cfg(desktop)]
            local_ai::local_ai_acknowledge,
            #[cfg(desktop)]
            local_ai::local_ai_status,
            #[cfg(desktop)]
            local_ai::local_project_create,
            #[cfg(desktop)]
            local_ai::local_code_project,
            #[cfg(desktop)]
            local_ai::local_ai_file,
            #[cfg(desktop)]
            local_ai::local_ai_dispose,
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            local_mcp::local_mcp_bundled,
            #[cfg(desktop)]
            local_mcp::local_mcp_start,
            #[cfg(desktop)]
            local_mcp::local_mcp_authorize_host,
            #[cfg(desktop)]
            local_mcp::local_mcp_stop,
            #[cfg(desktop)]
            local_mcp::local_mcp_setup_state,
            #[cfg(desktop)]
            local_mcp::local_mcp_inspect_clients,
            #[cfg(desktop)]
            local_mcp::local_mcp_observed_clients,
            #[cfg(desktop)]
            local_mcp::local_mcp_apply_setup,
            #[cfg(desktop)]
            local_mcp::local_mcp_disconnect_client,
            #[cfg(debug_assertions)]
            commands::profile_trace_start,
            #[cfg(debug_assertions)]
            commands::profile_trace_heartbeat,
            #[cfg(debug_assertions)]
            commands::profile_trace_stop,
            plugin_artifact_store::plugin_artifact_store_list,
            plugin_artifact_store::plugin_artifact_store_read,
            plugin_artifact_store::plugin_artifact_store_activate,
            plugin_artifact_store::plugin_artifact_store_update_grants,
            plugin_artifact_store::plugin_artifact_store_remove,
            #[cfg(target_os = "macos")]
            platform::macos::sandbox::plugin_sandbox_execute,
            #[cfg(target_vendor = "apple")]
            plugin_network::plugin_network_request,
            detached_renderer::detached_renderer_create_session,
            detached_renderer::detached_renderer_destroy_session,
            detached_renderer::detached_renderer_register_font,
            detached_renderer::detached_renderer_register_asset_rgba,
            detached_renderer::detached_renderer_register_program,
            detached_renderer::detached_renderer_seal_resources,
            detached_renderer::detached_renderer_resize_surface,
            detached_renderer::detached_renderer_set_viewport,
            detached_renderer::detached_renderer_set_background,
            detached_renderer::detached_renderer_apply_deltas,
            detached_renderer::detached_renderer_node_export_geometry,
            detached_renderer::detached_renderer_wait_until_full,
            detached_renderer::detached_renderer_export_node,
            detached_renderer::detached_renderer_export_node_pdf,
            detached_renderer::detached_renderer_export_selection,
        ])
        .build(context)
        .expect("error while building tauri application")
        .run(move |app_handle, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::ExitRequested { ref api, code, .. } = event {
                // Like Tauri, which cannot take a requested restart back.
                restarting |= code == Some(tauri::RESTART_EXIT_CODE);
                if local_close::emit(app_handle, local_close::CloseKind::Quit) {
                    api.prevent_exit();
                }
            }
            #[cfg(all(desktop, not(feature = "release-preview")))]
            if matches!(event, tauri::RunEvent::Ready) {
                app_updates::start(app_handle);
            }
            // Tauri applies its configured development icon during its own
            // Ready handling. Reapply the appearance-aware fallback afterward
            // in development and pre-macOS 26 releases. Newer release bundles
            // use Assets.car and are left untouched.
            #[cfg(target_os = "macos")]
            if platform::macos::app_icon::initial_update(&event) {
                if let Some(window) = app_handle.get_webview_window("main") {
                    match window.theme() {
                        Ok(theme) => {
                            if let Err(error) = platform::macos::app_icon::apply(theme) {
                                eprintln!(
                                    "[crystal-native] application icon update failed: {error}"
                                );
                            }
                        }
                        Err(error) => {
                            eprintln!("[crystal-native] failed to read system theme: {error}");
                        }
                    }
                } else {
                    eprintln!("[crystal-native] main window missing during icon setup");
                }
            }

            // Explicit shutdown on process exit: take the host out of state and
            // stop + join its render thread. `shutdown()` is idempotent and Drop
            // remains the backstop, but draining here guarantees the render thread
            // is joined before the event loop tears the process down.
            if let tauri::RunEvent::Exit = event {
                #[cfg(target_os = "macos")]
                platform::macos::window_geometry::save(app_handle);
                #[cfg(desktop)]
                app_handle.state::<local_mcp::LocalMcpState>().shutdown();
                #[cfg(target_os = "macos")]
                app_handle
                    .state::<local_ai::provider_tools::ProviderTools>()
                    .shutdown();
                #[cfg(target_os = "macos")]
                app_handle
                    .state::<local_ai::node_runtime::NodeRuntime>()
                    .shutdown();
                #[cfg(desktop)]
                app_handle
                    .state::<local_ai::acp_agents::AcpAgents>()
                    .shutdown();
                #[cfg(desktop)]
                app_handle
                    .state::<local_ai::LocalAiProcessState>()
                    .shutdown();
                let state = app_handle.state::<AppState>();
                #[cfg(target_os = "macos")]
                app_handle
                    .state::<canvas_outputs::Lifecycle>()
                    .main_publication
                    .retire();
                state.detached_sessions.shutdown_all();
                let host = state.host.lock().unwrap_or_else(|e| e.into_inner()).take();
                if let Some(host) = host {
                    host.shutdown();
                }
                #[cfg(debug_assertions)]
                {
                    let native_watchdog = state
                        .native_watchdog
                        .lock()
                        .unwrap_or_else(|error| error.into_inner())
                        .take();
                    if let Some(watchdog) = native_watchdog {
                        watchdog.shutdown();
                    }
                    state
                        .native_trace
                        .lock()
                        .unwrap_or_else(|error| error.into_inner())
                        .take();
                    let native_profile_trace = state
                        .native_profile_trace
                        .lock()
                        .unwrap_or_else(|error| error.into_inner())
                        .take();
                    drop(native_profile_trace);
                }
                state
                    .export_tickets
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .clear();
                #[cfg(all(any(windows, target_os = "macos"), not(feature = "release-preview")))]
                app_updates::install_on_exit(app_handle);
                #[cfg(target_os = "macos")]
                if restarting {
                    platform::macos::relaunch::exit_and_relaunch(app_handle);
                }
            }
        });
}

#[cfg(test)]
mod detached_window_lifecycle_tests {
    use super::*;

    #[test]
    fn only_destroying_the_main_window_requests_detached_shutdown() {
        assert!(should_shutdown_detached_sessions(
            "main",
            &tauri::WindowEvent::Destroyed,
        ));
        assert!(!should_shutdown_detached_sessions(
            "preferences",
            &tauri::WindowEvent::Destroyed,
        ));
        assert!(!should_shutdown_detached_sessions(
            "main",
            &tauri::WindowEvent::Focused(false),
        ));
    }
}
