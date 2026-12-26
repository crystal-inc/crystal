use std::{
    ffi::{c_void, CStr},
    fmt,
    path::Path,
    ptr,
    sync::Arc,
};

use ash::{
    ext, khr,
    vk::{self, Handle},
};
use raw_window_handle::{RawDisplayHandle, RawWindowHandle};
use skia_safe::{
    gpu::{self, vk as sk_vk, DirectContext},
    wrapper::NativeTransmutableWrapper,
};

use super::loader::Loader;

// Ganesh requires 1.1. Advertise the same ceiling to the loader and to Skia.
const API_VERSION: u32 = vk::API_VERSION_1_1;

#[derive(Clone, Debug)]
pub struct AdapterInfo {
    pub name: String,
    pub kind: vk::PhysicalDeviceType,
    pub vendor_id: u32,
    pub device_id: u32,
    pub driver_version: u32,
    pub api_version: u32,
    pub queue_family: u32,
    pub instance_extensions: Vec<&'static str>,
    pub device_extensions: Vec<&'static str>,
    pub rejected: Vec<String>,
}

impl fmt::Display for AdapterInfo {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} ({:?}, {:04x}:{:04x}, driver {}, Vulkan {}.{}.{}, queue {}, instance extensions {:?}, device extensions {:?})",
            self.name, self.kind, self.vendor_id, self.device_id, self.driver_version,
            vk::api_version_major(self.api_version), vk::api_version_minor(self.api_version),
            vk::api_version_patch(self.api_version), self.queue_family, self.instance_extensions, self.device_extensions)?;
        if !self.rejected.is_empty() {
            write!(f, " rejected: {}", self.rejected.join(", "))?;
        }
        Ok(())
    }
}

fn advertised(extensions: &[vk::ExtensionProperties], name: &CStr) -> bool {
    extensions
        .iter()
        .any(|e| e.extension_name_as_c_str() == Ok(name))
}

struct Instance {
    loader: Loader,
    raw: ash::Instance,
    extensions: Vec<&'static str>,
    surface_maintenance: bool,
}

impl Drop for Instance {
    fn drop(&mut self) {
        unsafe {
            self.raw.destroy_instance(None);
        }
    }
}

impl Instance {
    fn new(loader: Loader, display: Option<RawDisplayHandle>) -> Result<Self, String> {
        let mut names = match display {
            Some(display) => ash_window::enumerate_required_extensions(display)
                .map_err(|e| format!("Unsupported Vulkan display: {e:?}"))?,
            None => &[],
        }
        .to_vec();
        let dependencies = [
            khr::get_surface_capabilities2::NAME,
            ext::surface_maintenance1::NAME,
        ];
        let surface_maintenance = display.is_some()
            && unsafe { loader.entry.enumerate_instance_extension_properties(None) }.is_ok_and(
                |available| dependencies.iter().all(|name| advertised(&available, name)),
            );
        if surface_maintenance {
            names.extend(dependencies.map(CStr::as_ptr));
        }
        // ash-window returns static extension name constants.
        let extensions = names
            .iter()
            .map(|name| {
                unsafe { CStr::from_ptr(*name) }
                    .to_str()
                    .expect("Vulkan extension names are ASCII")
            })
            .collect::<Vec<_>>();
        let app = vk::ApplicationInfo::default()
            .application_name(c"Crystal")
            .api_version(API_VERSION);
        let create = vk::InstanceCreateInfo::default()
            .application_info(&app)
            .enabled_extension_names(&names);
        let raw = unsafe { loader.entry.create_instance(&create, None) }.map_err(|e| match e {
            vk::Result::ERROR_INCOMPATIBLE_DRIVER => {
                "No compatible Vulkan 1.1 driver (ERROR_INCOMPATIBLE_DRIVER)".into()
            }
            _ => format!("vkCreateInstance failed with {extensions:?}: {e:?}"),
        })?;
        Ok(Self {
            loader,
            raw,
            extensions,
            surface_maintenance,
        })
    }

    fn queue_family(
        &self,
        physical: vk::PhysicalDevice,
        surface: Option<&WindowSurface>,
    ) -> Result<(u32, u32), String> {
        let queues = unsafe {
            self.raw
                .get_physical_device_queue_family_properties(physical)
        };
        for (index, properties) in queues.iter().enumerate() {
            if properties.queue_count == 0
                || !properties.queue_flags.contains(vk::QueueFlags::GRAPHICS)
            {
                continue;
            }
            let index = index as u32;
            if let Some(surface) = surface {
                if !surface.supports(physical, index)? {
                    continue;
                }
            }
            return Ok((index, properties.timestamp_valid_bits));
        }
        Err(if surface.is_some() {
            "no queue supports both graphics and presentation to this window".into()
        } else {
            "no graphics queue".into()
        })
    }

    fn open(
        self: Arc<Self>,
        allow_cpu: bool,
        surface: Option<&WindowSurface>,
    ) -> Result<Arc<VulkanDevice>, String> {
        let mut adapters = unsafe { self.raw.enumerate_physical_devices() }
            .map_err(|e| format!("vkEnumeratePhysicalDevices failed: {e:?}"))?
            .into_iter()
            .map(|p| (p, unsafe { self.raw.get_physical_device_properties(p) }))
            .collect::<Vec<_>>();
        if adapters.is_empty() {
            return Err("Vulkan driver reported no physical devices".into());
        }
        // Preserve the loader's GPU preference, with software always last.
        adapters.sort_by_key(|(_, p)| p.device_type == vk::PhysicalDeviceType::CPU);
        let mut rejected = Vec::new();
        for (physical, props) in adapters {
            let name = props
                .device_name_as_c_str()
                .unwrap_or(c"unknown")
                .to_string_lossy()
                .into_owned();
            let (device, family, bits, extensions) = match self
                .create_device(physical, &props, surface, allow_cpu)
            {
                Ok(result) => result,
                Err(reason) => {
                    rejected.push(format!(
                        "{name} ({:?}, {:04x}:{:04x}, driver {}): {reason}",
                        props.device_type, props.vendor_id, props.device_id, props.driver_version
                    ));
                    continue;
                }
            };
            let queue = unsafe { device.get_device_queue(family, 0) };
            let info = AdapterInfo {
                name,
                kind: props.device_type,
                vendor_id: props.vendor_id,
                device_id: props.device_id,
                driver_version: props.driver_version,
                api_version: props.api_version,
                queue_family: family,
                instance_extensions: self.extensions.clone(),
                device_extensions: extensions
                    .iter()
                    .map(|name| name.to_str().expect("ASCII extension"))
                    .collect(),
                rejected,
            };
            return Ok(Arc::new(VulkanDevice {
                device,
                queue,
                family,
                physical,
                info,
                timestamp_scale: (bits > 0 && props.limits.timestamp_period > 0.0).then(|| {
                    (
                        u64::MAX >> (64 - bits),
                        f64::from(props.limits.timestamp_period) * 1e-9,
                    )
                }),
                present_fences: extensions.contains(&ext::swapchain_maintenance1::NAME),
                instance: self,
            }));
        }
        Err(format!(
            "No suitable Vulkan adapter: {}",
            rejected.join(", ")
        ))
    }

    fn create_device(
        &self,
        physical: vk::PhysicalDevice,
        props: &vk::PhysicalDeviceProperties,
        surface: Option<&WindowSurface>,
        allow_cpu: bool,
    ) -> Result<(ash::Device, u32, u32, Vec<&'static CStr>), String> {
        if props.device_type == vk::PhysicalDeviceType::CPU && !allow_cpu {
            return Err("CPU adapter requires an explicit diagnostic driver".into());
        }
        if props.api_version < API_VERSION {
            return Err("Ganesh requires Vulkan 1.1".into());
        }
        let (family, bits) = self.queue_family(physical, surface)?;
        let mut extensions = Vec::new();
        let mut maintenance = vk::PhysicalDeviceSwapchainMaintenance1FeaturesEXT::default();
        if surface.is_some() {
            extensions.push(khr::swapchain::NAME);
            if self.surface_maintenance
                && unsafe { self.raw.enumerate_device_extension_properties(physical) }.is_ok_and(
                    |available| advertised(&available, ext::swapchain_maintenance1::NAME),
                )
            {
                let mut features =
                    vk::PhysicalDeviceFeatures2::default().push_next(&mut maintenance);
                unsafe {
                    self.raw
                        .get_physical_device_features2(physical, &mut features)
                };
                if maintenance.swapchain_maintenance1 == vk::TRUE {
                    extensions.push(ext::swapchain_maintenance1::NAME);
                }
            }
        }
        let queues = [vk::DeviceQueueCreateInfo::default()
            .queue_family_index(family)
            .queue_priorities(&[1.0])];
        let names = extensions
            .iter()
            .map(|ext| ext.as_ptr())
            .collect::<Vec<_>>();
        let mut create = vk::DeviceCreateInfo::default()
            .queue_create_infos(&queues)
            .enabled_extension_names(&names);
        if maintenance.swapchain_maintenance1 == vk::TRUE {
            create = create.push_next(&mut maintenance);
        }
        let device = unsafe { self.raw.create_device(physical, &create, None) }
            .map_err(|e| format!("vkCreateDevice failed with {extensions:?}: {e:?}"))?;
        Ok((device, family, bits, extensions))
    }
}

pub(super) struct VulkanDevice {
    pub device: ash::Device,
    pub queue: vk::Queue,
    pub family: u32,
    pub physical: vk::PhysicalDevice,
    pub info: AdapterInfo,
    pub timestamp_scale: Option<(u64, f64)>,
    pub present_fences: bool,
    instance: Arc<Instance>,
}

impl Drop for VulkanDevice {
    fn drop(&mut self) {
        // Ganesh and any presentation resources have released their last refs.
        unsafe {
            let _ = self.device.device_wait_idle();
            self.device.destroy_device(None);
        }
    }
}

impl VulkanDevice {
    pub(super) unsafe fn offscreen(loader: Option<&Path>) -> Result<Arc<Self>, String> {
        Arc::new(Instance::new(unsafe { Loader::load(loader) }?, None)?)
            .open(loader.is_some(), None)
    }

    /// The caller keeps the window and display alive until teardown.
    pub(super) unsafe fn for_window(
        display: RawDisplayHandle,
        window: RawWindowHandle,
        loader: Option<&Path>,
    ) -> Result<(Arc<Self>, WindowSurface), String> {
        let instance = Arc::new(Instance::new(
            unsafe { Loader::load(loader) }?,
            Some(display),
        )?);
        let mut surface = WindowSurface {
            api: khr::surface::Instance::new(&instance.loader.entry, &instance.raw),
            handle: vk::SurfaceKHR::null(),
            display,
            window,
            instance: Arc::clone(&instance),
        };
        surface.create()?;
        let device = instance.open(loader.is_some(), Some(&surface))?;
        Ok((device, surface))
    }

    pub(super) fn instance(&self) -> &ash::Instance {
        &self.instance.raw
    }

    pub(super) fn make_context(self: &Arc<Self>) -> Result<DirectContext, String> {
        // Skia resolves the dispatch table synchronously during construction.
        // Instance lookups may use a null handle for global functions.
        let resolve = |proc| unsafe {
            match proc {
                sk_vk::GetProcOf::Instance(instance, name) => self
                    .instance
                    .loader
                    .entry
                    .get_instance_proc_addr(vk::Instance::from_raw(instance as _), name),
                sk_vk::GetProcOf::Device(device, name) => self
                    .instance()
                    .get_device_proc_addr(vk::Device::from_raw(device as _), name),
            }
            .map_or(ptr::null(), |f| f as *const c_void)
        };
        let backend = unsafe {
            sk_vk::BackendContext::new_builder(
                self.instance().handle().as_raw() as _,
                self.physical.as_raw() as _,
                self.device.handle().as_raw() as _,
                (self.queue.as_raw() as _, self.family as usize),
                &resolve,
                Some(API_VERSION.into()),
            )
            .with_extensions(&self.info.instance_extensions, &self.info.device_extensions)
            .build()
        };
        let mut options = crate::render::images::canvas_context_options();
        // GrDirectContext may be destroyed during a failed initialization, or
        // never constructed at all. The callback owns the box only after success.
        let owner = Box::into_raw(Box::new(None::<Arc<Self>>));
        let native = options.inner_mut();
        native.fContextDeleteProc = Some(release_device);
        native.fContextDeleteContext = owner.cast();
        let Some(context) = gpu::direct_contexts::make_vulkan(&backend, Some(&options)) else {
            // No surviving context can call release_device after a failed creation.
            drop(unsafe { Box::from_raw(owner) });
            return Err(format!(
                "Ganesh could not initialize Vulkan on {}",
                self.info
            ));
        };
        // Our returned context reference prevents the destructor from running
        // until after ownership has been transferred.
        unsafe { owner.write(Some(Arc::clone(self))) };
        Ok(context)
    }
}

/// Skia calls this once, after its final context reference (including those
/// retained by surfaces and images) is gone and the backend may be destroyed.
unsafe extern "C" fn release_device(data: *mut c_void) {
    let owner = data.cast::<Option<Arc<VulkanDevice>>>();
    if unsafe { (*owner).is_some() } {
        drop(unsafe { Box::from_raw(owner) });
    }
}

/// Recreate only WSI on surface loss. The window and display remain valid by
/// build_window's contract. The target drops all swapchains before this owner.
pub(super) struct WindowSurface {
    pub api: khr::surface::Instance,
    pub handle: vk::SurfaceKHR,
    display: RawDisplayHandle,
    window: RawWindowHandle,
    instance: Arc<Instance>,
}

impl WindowSurface {
    fn create(&mut self) -> Result<(), String> {
        self.handle = unsafe {
            ash_window::create_surface(
                &self.instance.loader.entry,
                &self.instance.raw,
                self.display,
                self.window,
                None,
            )
        }
        .map_err(|e| format!("Vulkan window surface creation failed: {e:?}"))?;
        Ok(())
    }

    fn supports(&self, physical: vk::PhysicalDevice, family: u32) -> Result<bool, String> {
        unsafe {
            self.api
                .get_physical_device_surface_support(physical, family, self.handle)
        }
        .map_err(|e| format!("querying presentation support failed: {e:?}"))
    }

    pub fn recreate(&mut self, device: &VulkanDevice) -> Result<(), String> {
        self.destroy();
        self.create()?;
        if !self.supports(device.physical, device.family)? {
            return Err("Vulkan queue cannot present to the replacement surface".into());
        }
        Ok(())
    }

    fn destroy(&mut self) {
        if self.handle != vk::SurfaceKHR::null() {
            unsafe { self.api.destroy_surface(self.handle, None) };
            self.handle = vk::SurfaceKHR::null();
        }
    }
}

impl Drop for WindowSurface {
    fn drop(&mut self) {
        self.destroy();
    }
}
