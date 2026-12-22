//! Per-platform surface/context creation. The ONLY place platform code lives.
//! Everything behind it (RenderState, native_api) is platform-agnostic.

#[cfg(all(feature = "metal", any(target_os = "macos", target_os = "ios")))]
pub mod metal;

#[cfg(all(feature = "vulkan", any(target_os = "windows", target_os = "linux")))]
pub mod vulkan;
