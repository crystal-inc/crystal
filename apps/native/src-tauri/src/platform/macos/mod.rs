//! macOS-only glue.
//!
//! Today: the plugin sandbox adapter. The XPC host embedding (`macos-host`) is
//! macOS-only; iOS enables only the network broker, so the sandbox launcher
//! lives here rather than under the shared `apple` folder.
pub mod app_icon;
pub(crate) mod app_quit;
pub mod background_work;
pub(crate) mod camera_gesture;
pub mod color_sampler;
pub mod cursor;
pub(crate) mod file_clipboard;
pub mod file_picker;
pub mod html_clipboard;
pub(crate) mod memory_pressure;
pub(crate) mod relaunch;
pub mod sandbox;
#[cfg(not(feature = "e2e-runtime"))]
pub(crate) mod start_window;
pub mod traffic_lights;
pub mod window_geometry;

#[cfg(feature = "e2e-runtime")]
pub mod own_window_capture;

// The test runner's window works behind others, where it must keep animating.
#[cfg(not(feature = "e2e-runtime"))]
pub(crate) mod window_visibility;
