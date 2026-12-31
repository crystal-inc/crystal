//! Keep the dynamically resolved entry points valid through instance teardown.

use std::{error::Error, ffi::CStr, path::Path};

use ash::{vk, Entry};
use libloading::Library;

pub(super) struct Loader {
    pub entry: Entry,
    _library: Library,
}

impl Loader {
    /// An override must point to a trusted Vulkan implementation.
    pub unsafe fn load(path: Option<&Path>) -> Result<Self, String> {
        if path.is_some_and(|p| !p.is_absolute()) {
            return Err("Vulkan diagnostic loader path must be absolute".into());
        }

        #[cfg(target_os = "windows")]
        let library = {
            use libloading::os::windows::{
                Library, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32,
            };
            // Do not search the current directory or PATH for the system loader.
            let (name, flags) = match path {
                None => (Path::new("vulkan-1.dll"), LOAD_LIBRARY_SEARCH_SYSTEM32),
                Some(name) => (
                    name,
                    LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR,
                ),
            };
            unsafe { Library::load_with_flags(name, flags) }.map(Into::<libloading::Library>::into)
        };
        #[cfg(target_os = "linux")]
        let library = unsafe { Library::new(path.unwrap_or(Path::new("libvulkan.so.1"))) };
        let library =
            library.map_err(|e| format!("Vulkan loader unavailable: {}", describe(&e)))?;

        let lookup = |symbol: &CStr| unsafe {
            library.get::<vk::PFN_vkGetInstanceProcAddr>(symbol.to_bytes_with_nul())
        };
        let get_instance_proc_addr = *lookup(c"vkGetInstanceProcAddr")
            .or_else(|e| match path {
                // A diagnostic ICD (e.g. SwiftShader) may export only the driver entry.
                Some(_) => lookup(c"vk_icdGetInstanceProcAddr"),
                None => Err(e),
            })
            .map_err(|e| format!("Vulkan loader entry point unavailable: {}", describe(&e)))?;
        let entry = unsafe {
            Entry::from_static_fn(ash::StaticFn {
                get_instance_proc_addr,
            })
        };
        Ok(Self {
            entry,
            _library: library,
        })
    }
}

/// The system's reason (e.g. which file is missing) is only in the error's source.
fn describe(error: &libloading::Error) -> String {
    match error.source() {
        Some(source) => format!("{error}: {source}"),
        None => error.to_string(),
    }
}
