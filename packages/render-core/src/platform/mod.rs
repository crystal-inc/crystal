//! Per-platform surface/context creation. The ONLY place platform code lives.
//! Everything behind it (RenderState, native_api) is platform-agnostic.

#[cfg(all(feature = "metal", any(target_os = "macos", target_os = "ios")))]
pub mod metal;

#[cfg(all(feature = "vulkan", any(target_os = "windows", target_os = "linux")))]
pub mod vulkan;

/// Ganesh's rounded-rectangle mask has different edge coverage on Vulkan.
/// Apply the same workaround to its recorded tiles and detached exports,
/// where the drawing canvas itself need not have a GPU context.
pub(crate) const RRECT_BLUR_NEEDS_IMAGE_FILTER: bool = cfg!(all(
    feature = "vulkan",
    any(target_os = "windows", target_os = "linux")
));
