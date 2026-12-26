//! Platform-specific UI and presentation adapters. The shared host builder
//! selects the native target without changing the editor command protocol.
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub mod apple;
#[cfg(target_os = "macos")]
pub mod macos;

#[cfg(any(target_os = "windows", target_os = "linux"))]
pub(crate) mod desktop_geometry;
#[cfg(desktop)]
pub(crate) mod file_entries;
pub(crate) mod host;
#[cfg(target_os = "linux")]
pub(crate) mod linux;
#[cfg(target_os = "windows")]
pub(crate) mod windows;
