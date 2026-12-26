//! Exercise the real Win32 swapchain on an interactive desktop. An optional
//! first argument selects a trusted diagnostic Vulkan library by absolute path.
//! Set CRYSTAL_PROBE_TIMING=1 to exercise repeated resizes, pan and zoom.
//! Success confirms queue acceptance. The probe does not measure scanout.

#[cfg(windows)]
mod vulkan_probe;

#[cfg(windows)]
fn main() -> Result<(), String> {
    window::run()
}

#[cfg(not(windows))]
fn main() -> Result<(), String> {
    Err("the Win32 presentation diagnostic requires Windows".into())
}

#[cfg(windows)]
mod window {
    use std::{
        io,
        num::NonZeroIsize,
        os::windows::io::AsRawHandle,
        path::PathBuf,
        ptr, thread,
        time::{Duration, Instant},
    };

    use raw_window_handle::{Win32WindowHandle, WindowsDisplayHandle};
    use render_core::{
        native_api::{
            HostConfig, RenderHost, RenderSettleStatus, GPU_TIMING_MEASURED,
            GPU_TIMING_UNSUPPORTED, GPU_TIMING_WARMING_UP, NATIVE_GPU_METRICS_BYTES,
            NATIVE_GPU_METRICS_MAGIC, NATIVE_PRESENT_METRICS_BYTES, NATIVE_PRESENT_METRICS_MAGIC,
        },
        platform::vulkan,
        render::engine::FRAME_METRICS_BYTES,
    };
    use windows_sys::{
        core::w,
        Win32::{
            Foundation::{HWND, LPARAM, LRESULT, WAIT_FAILED, WAIT_OBJECT_0, WPARAM},
            System::LibraryLoader::GetModuleHandleW,
            UI::WindowsAndMessaging::*,
        },
    };

    use super::vulkan_probe;

    // The host can still be using the HWND when the user requests closure.
    // The probe is self-terminating and destroys it only after joining.
    unsafe extern "system" fn window_proc(
        hwnd: HWND,
        message: u32,
        w: WPARAM,
        l: LPARAM,
    ) -> LRESULT {
        if message == WM_CLOSE {
            return 0;
        }
        unsafe { DefWindowProcW(hwnd, message, w, l) }
    }

    pub fn run() -> Result<(), String> {
        let loader = std::env::args_os().nth(1).map(PathBuf::from);
        if loader.as_ref().is_some_and(|p| !p.is_absolute()) {
            return Err("an explicit Vulkan library must be an absolute path".into());
        }
        let config = vulkan_probe::host_config();
        let instance = unsafe { GetModuleHandleW(ptr::null()) };
        let class = WNDCLASSW {
            hInstance: instance,
            lpfnWndProc: Some(window_proc),
            lpszClassName: w!("CrystalVulkanProbe"),
            ..Default::default()
        };
        if instance.is_null() || unsafe { RegisterClassW(&class) } == 0 {
            return Err(format!(
                "registering Win32 class: {}",
                io::Error::last_os_error()
            ));
        }
        // A borderless window keeps the client area equal to the screen size.
        let hwnd = unsafe {
            CreateWindowExW(
                0,
                class.lpszClassName,
                w!("Crystal Vulkan"),
                WS_POPUP | WS_VISIBLE,
                64,
                64,
                config.viewport.surface_w as i32,
                config.viewport.surface_h as i32,
                ptr::null_mut(),
                ptr::null_mut(),
                instance,
                ptr::null(),
            )
        };
        let handle = NonZeroIsize::new(hwnd as isize)
            .ok_or_else(|| format!("creating Win32 window: {}", io::Error::last_os_error()))?;
        let instance = instance as isize;
        let worker = thread::spawn(move || probe(handle, instance, config, loader));
        // WSI can synchronously message this thread even during creation and
        // teardown. Wait on both the worker handle and the Windows message queue.
        let signal = worker.as_raw_handle();
        loop {
            let wake = unsafe {
                MsgWaitForMultipleObjectsEx(1, &signal, u32::MAX, QS_ALLINPUT, MWMO_INPUTAVAILABLE)
            };
            if wake == WAIT_OBJECT_0 {
                break;
            }
            if wake == WAIT_FAILED {
                return Err(format!(
                    "waiting for the WSI worker: {}",
                    io::Error::last_os_error()
                ));
            }
            let mut msg = MSG::default();
            unsafe {
                while PeekMessageW(&mut msg, ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
        }
        let result = worker.join();
        if unsafe { DestroyWindow(hwnd) } == 0 {
            return Err(format!(
                "destroying Win32 window: {}",
                io::Error::last_os_error()
            ));
        }
        result.map_err(|_| "Vulkan diagnostic worker panicked".to_owned())?
    }

    fn probe(
        hwnd: NonZeroIsize,
        instance: isize,
        config: HostConfig,
        loader: Option<PathBuf>,
    ) -> Result<(), String> {
        let width = config.viewport.surface_w as i32;
        let height = config.viewport.surface_h as i32;
        let host = RenderHost::spawn(
            move || {
                let mut window = Win32WindowHandle::new(hwnd);
                window.hinstance = NonZeroIsize::new(instance);
                // SAFETY: the owner pumps messages and keeps the window alive
                // until this worker drops RenderHost, including on failure.
                let result = unsafe {
                    vulkan::build_window(
                        WindowsDisplayHandle::new().into(),
                        window.into(),
                        width,
                        height,
                        loader.as_deref(),
                    )
                };
                result
                    .map_err(|error| eprintln!("Vulkan WSI: {error}"))
                    .ok()
            },
            config,
        )
        .map_err(|e| format!("starting Vulkan window host: {e:?}"))?;
        vulkan_probe::render_scene(&host)?;
        println!("WSI submitted {width}x{height}");

        resize(&host, hwnd, 640, 480)?;
        let frames = present_view(&host, (640, 480), 0., 1., 30_000.)?;
        println!("WSI submitted 640x480 in {frames} frame(s)");
        if std::env::var("CRYSTAL_PROBE_TIMING").as_deref() == Ok("1") {
            timing_burst(&host, hwnd)?;
        }
        host.shutdown();
        Ok(())
    }

    fn resize(
        host: &RenderHost,
        hwnd: NonZeroIsize,
        width: i32,
        height: i32,
    ) -> Result<(), String> {
        let resized = unsafe {
            SetWindowPos(
                hwnd.get() as HWND,
                ptr::null_mut(),
                0,
                0,
                width,
                height,
                SWP_NOZORDER | SWP_NOMOVE | SWP_NOACTIVATE,
            )
        };
        if resized == 0 {
            return Err(format!(
                "resizing Win32 window: {}",
                io::Error::last_os_error()
            ));
        }
        let code = host
            .resize_surface(width, height)
            .map_err(|e| format!("resizing Vulkan screen: {e:?}"))?;
        if code != 0 {
            return Err(format!("resize rejected: {code}"));
        }
        Ok(())
    }

    fn present_view(
        host: &RenderHost,
        (width, height): (i32, i32),
        pan: f32,
        zoom: f32,
        budget_ms: f64,
    ) -> Result<u32, String> {
        host.set_viewport(pan, pan * 0.5, zoom, width as f32, height as f32, 1.)
            .map_err(|e| format!("setting viewport: {e:?}"))?;
        let evidence = host
            .wait_until_full(240, budget_ms)
            .map_err(|e| format!("presenting canvas: {e:?}"))?;
        if evidence.status != RenderSettleStatus::Full || evidence.frames == 0 {
            return Err(format!("incomplete presentation: {evidence:?}"));
        }
        Ok(evidence.frames)
    }

    // Exercise replacement before reacquisition, then hold the size long
    // enough to reuse images. Explicit settling measures no input latency.
    fn timing_burst(host: &RenderHost, hwnd: NonZeroIsize) -> Result<(), String> {
        let deadline = Instant::now() + Duration::from_secs(30);
        let mut previous = report_metrics(host)?;
        for size in [(512, 384), (608, 416), (576, 432), (640, 480)] {
            resize(host, hwnd, size.0, size.1)?;
            let views = [
                (0., 1.),
                (12., 1.25),
                (24., 1.5),
                (18., 1.125),
                (8., 0.75),
                (4., 0.875),
                (0., 1.),
            ];
            let count = if size == (640, 480) || size == (576, 432) {
                views.len()
            } else {
                1
            };
            for &(pan, zoom) in &views[..count] {
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return Err("WSI timing burst exceeded 30 seconds".into());
                }
                let frames = present_view(host, size, pan, zoom, left.as_secs_f64() * 1000.)?;
                print!(
                    "{}x{} pan={pan} zoom={zoom} frames={frames} ",
                    size.0, size.1
                );
                let accepted = report_metrics(host)?;
                if accepted.checked_sub(previous) != Some(frames) {
                    return Err(format!(
                        "expected {frames} submissions, got {previous} -> {accepted}"
                    ));
                }
                previous = accepted;
            }
        }
        Ok(())
    }

    fn words<const N: usize>(bytes: &[u8], magic: u32) -> Result<[u32; N], String> {
        if bytes.len() != 4 * N || !bytes.starts_with(&magic.to_le_bytes()) {
            return Err(format!("invalid native metrics block {magic:#x}"));
        }
        Ok(std::array::from_fn(|i| {
            u32::from_le_bytes(bytes[4 * i..4 * i + 4].try_into().unwrap())
        }))
    }

    fn report_metrics(host: &RenderHost) -> Result<u32, String> {
        // Reading also arms the existing native GPU metrics lease.
        let bytes = host
            .read_frame_metrics()
            .map_err(|e| format!("reading WSI metrics: {e:?}"))?;
        if bytes.len()
            < FRAME_METRICS_BYTES + NATIVE_GPU_METRICS_BYTES + NATIVE_PRESENT_METRICS_BYTES
        {
            return Err("truncated native metrics".into());
        }
        let [_, state, gpu_us, frame, lag, samples, dropped] = words(
            &bytes[FRAME_METRICS_BYTES..FRAME_METRICS_BYTES + NATIVE_GPU_METRICS_BYTES],
            NATIVE_GPU_METRICS_MAGIC,
        )?;
        let [_, interval, between, acquire, render, present, accepted, missed] = words(
            &bytes[bytes.len() - NATIVE_PRESENT_METRICS_BYTES..],
            NATIVE_PRESENT_METRICS_MAGIC,
        )?;
        let gpu = match state {
            GPU_TIMING_UNSUPPORTED => "unsupported".into(),
            GPU_TIMING_WARMING_UP => "warming".into(),
            GPU_TIMING_MEASURED if frame > 0 && frame <= accepted => {
                format!("{gpu_us}us frame={frame} lag={lag}")
            }
            _ => {
                return Err(format!(
                    "invalid NGP1 state={state} frame={frame} accepted={accepted}"
                ))
            }
        };
        println!("WSI accepted={accepted} missed={missed} interval_us={interval} between_us={between} render_us={render} acquire_us={acquire} copy_present_us={present} NGP1 scene_submit={gpu} samples={samples} dropped={dropped}");
        Ok(accepted)
    }
}
