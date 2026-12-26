//! A Vulkan child of the same top-level HWND as Wry's WebView2 container.
//! Only the raw WSI identifiers leave the UI thread. The host owner keeps a
//! view alive until presentation has stopped, including during startup failure.

pub(crate) mod file_clipboard;

use super::desktop_geometry::Rect;
use raw_window_handle::{
    HasWindowHandle, RawDisplayHandle, RawWindowHandle, Win32WindowHandle, WindowsDisplayHandle,
};
use render_core::native_api::RenderHost;
use std::num::NonZeroIsize;
use std::ptr::{null, null_mut};
use std::{
    cell::RefCell,
    collections::HashMap,
    sync::{Arc, OnceLock, Weak},
};
use windows_sys::core::w;
use windows_sys::Win32::{
    Foundation::{
        GetLastError, ERROR_CLASS_ALREADY_EXISTS, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM,
    },
    Graphics::Gdi::{CreateRectRgn, DeleteObject, ScreenToClient, SetWindowRgn},
    System::LibraryLoader::GetModuleHandleW,
    UI::{HiDpi::GetDpiForWindow, WindowsAndMessaging::*},
};

#[derive(Clone)]
pub(crate) struct CanvasView(Arc<Child>);

struct Child {
    owner: tauri::WebviewWindow,
    window: WindowIdentity,
}

#[derive(Clone)]
struct WindowIdentity {
    handle: Win32WindowHandle,
    // Keep this identity alive through deferred teardown. Windows can reuse
    // an HWND after the parent has implicitly destroyed its children.
    identity: Arc<PaintOwner>,
}

type PaintOwner = OnceLock<Weak<RenderHost>>;

// The native window can outlive its CanvasView during deferred destruction.
// Keep registration and HWND reuse checks in the owning message loop.
thread_local! {
    static CANVASES: RefCell<HashMap<HWND, Arc<PaintOwner>>> = RefCell::default();
}

fn error(operation: &str) -> String {
    format!("{operation}: {}", std::io::Error::last_os_error())
}

unsafe extern "system" fn canvas_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match msg {
        // Only the owner may destroy this child, after the host has stopped.
        WM_CLOSE => 0,
        WM_NCHITTEST => HTTRANSPARENT as LRESULT,
        WM_ERASEBKGND => 1,
        WM_PAINT => {
            // Validate first. Windows can discard the previously presented
            // pixels on resize even after the last viewport commit.
            let result = unsafe { DefWindowProcW(hwnd, msg, w, l) };
            let host = CANVASES.with_borrow(|views| views.get(&hwnd)?.get()?.upgrade());
            if let Some(host) = host {
                let _ = host.request_redraw();
            }
            result
        }
        WM_NCDESTROY => {
            CANVASES.with_borrow_mut(|views| views.remove(&hwnd));
            unsafe { DefWindowProcW(hwnd, msg, w, l) }
        }
        // SAFETY: unhandled messages retain the arguments supplied by USER32.
        _ => unsafe { DefWindowProcW(hwnd, msg, w, l) },
    }
}

impl CanvasView {
    pub(crate) fn install(
        window: &tauri::WebviewWindow,
        initial: (f64, f64),
    ) -> Result<Self, String> {
        let RawWindowHandle::Win32(parent) =
            window.window_handle().map_err(|e| e.to_string())?.as_raw()
        else {
            return Err("Vulkan canvas requires a Win32 parent".into());
        };
        let size = Rect::from_css([0.0, 0.0, initial.0, initial.1], 1.0)?;
        let name = w!("CrystalVulkanCanvas");
        // SAFETY: called by Tauri on the thread that owns the parent window.
        // The class has process lifetime and no background brush. Wry keeps
        // its own sibling HWND at HWND_TOP, including when it resizes.
        unsafe {
            // Tao gives the top-level HWND WS_CLIPSIBLINGS but does not clip
            // children. Its background paint can erase a completed WSI frame
            // after maximize/restore. Exclude both the canvas and WebView2.
            let parent_hwnd = parent.hwnd.get() as HWND;
            let style = GetWindowLongW(parent_hwnd, GWL_STYLE) as u32;
            if style == 0 {
                return Err(error("read canvas parent style"));
            }
            if style & WS_CLIPCHILDREN == 0
                && SetWindowLongW(parent_hwnd, GWL_STYLE, (style | WS_CLIPCHILDREN) as i32) == 0
            {
                return Err(error("protect child canvas during parent repaint"));
            }
            let instance = GetModuleHandleW(null());
            if instance.is_null() {
                return Err(error("GetModuleHandleW"));
            }
            let class = WNDCLASSW {
                hInstance: instance,
                lpszClassName: name,
                lpfnWndProc: Some(canvas_proc),
                ..Default::default()
            };
            if RegisterClassW(&class) == 0 && GetLastError() != ERROR_CLASS_ALREADY_EXISTS {
                return Err(error("register Vulkan window class"));
            }
            let hwnd = CreateWindowExW(
                WS_EX_NOACTIVATE | WS_EX_NOPARENTNOTIFY,
                name,
                null(),
                WS_CHILD | WS_DISABLED,
                0,
                0,
                size.width,
                size.height,
                parent_hwnd,
                null_mut(),
                instance,
                null(),
            );
            let mut handle = Win32WindowHandle::new(
                NonZeroIsize::new(hwnd as isize).ok_or_else(|| error("create Vulkan child"))?,
            );
            handle.hinstance = NonZeroIsize::new(instance as isize);
            let child = WindowIdentity {
                handle,
                identity: Arc::new(OnceLock::new()),
            };
            CANVASES.with_borrow_mut(|views| views.insert(hwnd, child.identity.clone()));
            if SetWindowPos(
                hwnd,
                HWND_BOTTOM,
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
            ) == 0
            {
                let err = error("place Vulkan child below WebView2");
                DestroyWindow(hwnd);
                return Err(err);
            }
            Ok(Self(Arc::new(Child {
                owner: window.clone(),
                window: child,
            })))
        }
    }

    pub(crate) fn attach(&self, host: &Arc<RenderHost>) {
        let _ = self.0.window.identity.set(Arc::downgrade(host));
    }

    pub(crate) fn handles(&self) -> (RawDisplayHandle, RawWindowHandle) {
        (
            WindowsDisplayHandle::new().into(),
            self.0.window.handle.into(),
        )
    }

    pub(crate) fn set_active(&self, active: bool) {
        if let Some(hwnd) = self.0.window.live_hwnd() {
            // SAFETY: UI thread, no activation or change to sibling stacking.
            unsafe {
                let visibility = if active {
                    SWP_SHOWWINDOW
                } else {
                    SWP_HIDEWINDOW
                };
                SetWindowPos(
                    hwnd,
                    null_mut(),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOMOVE | SWP_NOSIZE | visibility,
                );
            }
        }
    }

    pub(crate) fn set_rect(
        &self,
        frame: [f64; 4],
        dpr: f64,
        full_window: bool,
        clip: Option<[f64; 4]>,
    ) -> Result<(), String> {
        let hwnd = self.0.window.live_hwnd().ok_or("Vulkan canvas closed")?;
        let mut frame = Rect::from_css(frame, dpr)?;
        // SAFETY: the live child and its parent belong to this UI thread.
        unsafe {
            if full_window {
                let (width, height) = client_size(hwnd)?;
                if width > 0 && height > 0 {
                    frame.width = width;
                    frame.height = height;
                }
            }
            if SetWindowPos(
                hwnd,
                null_mut(),
                frame.x,
                frame.y,
                frame.width,
                frame.height,
                SWP_NOACTIVATE | SWP_NOZORDER,
            ) == 0
            {
                return Err(error("resize Vulkan child"));
            }
            let region = if let Some(clip) = clip {
                let r = frame.local_clip(clip, dpr);
                let region = CreateRectRgn(r.x, r.y, r.x + r.width, r.y + r.height);
                if region.is_null() {
                    return Err(error("create canvas clip"));
                }
                region
            } else {
                null_mut()
            };
            // USER32 takes ownership on success. A null region clears an old
            // split-pane mask without resizing or replacing the swapchain.
            if SetWindowRgn(hwnd, region, 1) == 0 {
                let err = error("apply canvas clip");
                if !region.is_null() {
                    DeleteObject(region);
                }
                return Err(err);
            }
        }
        Ok(())
    }

    pub(crate) fn geometry(
        &self,
        id: &str,
        additional: usize,
    ) -> Result<serde_json::Value, String> {
        let hwnd = self.0.window.live_hwnd().ok_or("Vulkan canvas closed")?;
        // SAFETY: read back the actual child frame in parent client coordinates.
        unsafe {
            let mut bounds = RECT::default();
            if GetWindowRect(hwnd, &mut bounds) == 0 {
                return Err(error("read canvas bounds"));
            }
            let mut origin = POINT {
                x: bounds.left,
                y: bounds.top,
            };
            if ScreenToClient(GetParent(hwnd), &mut origin) == 0 {
                return Err(error("convert canvas bounds"));
            }
            let frame = Rect {
                x: origin.x,
                y: origin.y,
                width: bounds.right - bounds.left,
                height: bounds.bottom - bounds.top,
            };
            let dpi = GetDpiForWindow(hwnd);
            if dpi == 0 {
                return Err("canvas DPI unavailable".into());
            }
            let dpr = f64::from(dpi) / 96.0;
            Ok(frame.geometry(
                id,
                additional,
                client_size(hwnd)?,
                dpr,
                dpr,
                IsWindowVisible(hwnd) == 0,
            ))
        }
    }
}

fn client_size(hwnd: HWND) -> Result<(i32, i32), String> {
    let mut rect = RECT::default();
    // SAFETY: this is a live child and the output points to a writable RECT.
    if unsafe { GetClientRect(GetParent(hwnd), &mut rect) } == 0 {
        return Err(error("read Vulkan parent size"));
    }
    Ok((rect.right, rect.bottom))
}

impl WindowIdentity {
    fn live_hwnd(&self) -> Option<HWND> {
        let hwnd = self.handle.hwnd.get() as HWND;
        CANVASES.with_borrow(|views| Arc::ptr_eq(views.get(&hwnd)?, &self.identity).then_some(hwnd))
    }
}

impl Drop for Child {
    fn drop(&mut self) {
        let window = self.window.clone();
        let _ = self.owner.run_on_main_thread(move || {
            // SAFETY: the creating thread owns destruction. Avoid acting on
            // a recycled handle if the parent already took the child with it.
            if let Some(hwnd) = window.live_hwnd() {
                unsafe {
                    DestroyWindow(hwnd);
                }
            }
        });
    }
}
