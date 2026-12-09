use std::cell::RefCell;

use render_core::render::engine::RenderState;
use render_core::render::Viewport;
use skia_safe::gpu;

extern "C" {
    fn emscripten_GetProcAddress(name: *const std::os::raw::c_char) -> *const std::os::raw::c_void;
}

const SCREEN_STENCIL_BITS: usize = 8;

thread_local! {
    static STATE: RefCell<Option<RenderState>> = const { RefCell::new(None) };
}

pub(super) fn with_state<R>(read: impl FnOnce(Option<&RenderState>) -> R) -> R {
    STATE.with(|slot| read(slot.borrow().as_ref()))
}

pub(super) fn with_state_mut<R>(write: impl FnOnce(Option<&mut RenderState>) -> R) -> R {
    STATE.with(|slot| write(slot.borrow_mut().as_mut()))
}

struct DetachedState {
    state: Option<RenderState>,
}

impl Drop for DetachedState {
    fn drop(&mut self) {
        STATE.with(|slot| {
            let reentrant_state = slot.replace(self.state.take());
            debug_assert!(
                reentrant_state.is_none(),
                "renderer state was replaced while a synchronous operation was detached"
            );
        });
    }
}

/// Runs a synchronous operation without holding the thread-local `RefCell`
/// borrow. Browser graphics work may synchronously re-enter exported WASM
/// functions; those calls must observe an unavailable renderer instead of
/// panicking on a second mutable borrow. The guard restores the state on every
/// normal or unwinding exit.
pub(super) fn with_state_detached<R>(write: impl FnOnce(Option<&mut RenderState>) -> R) -> R {
    let state = STATE.with(|slot| slot.borrow_mut().take());
    let mut detached = DetachedState { state };
    write(detached.state.as_mut())
}

fn replace_state(next: Option<RenderState>) {
    STATE.with(|slot| *slot.borrow_mut() = next);
}

fn wrap_screen(
    ctx: &mut gpu::DirectContext,
    width: i32,
    height: i32,
) -> Option<skia_safe::Surface> {
    let framebuffer = gpu::gl::FramebufferInfo {
        fboid: 0,
        format: gpu::gl::Format::RGBA8.into(),
        ..Default::default()
    };
    let target =
        gpu::backend_render_targets::make_gl((width, height), 0, SCREEN_STENCIL_BITS, framebuffer);
    gpu::surfaces::wrap_backend_render_target(
        ctx,
        &target,
        gpu::SurfaceOrigin::BottomLeft,
        skia_safe::ColorType::RGBA8888,
        None,
        None,
    )
}

fn build_state(width: i32, height: i32) -> i32 {
    let interface = gpu::gl::Interface::new_load_with(|name| {
        let name = std::ffi::CString::new(name).expect("GL symbol contains no NUL");
        unsafe { emscripten_GetProcAddress(name.as_ptr()) as *const _ }
    });
    let Some(interface) = interface else {
        return 1;
    };
    let options = render_core::render::images::canvas_context_options();
    let Some(mut ctx) = gpu::direct_contexts::make_gl(interface, Some(&options)) else {
        return 2;
    };
    let Some(screen) = wrap_screen(&mut ctx, width, height) else {
        return 3;
    };
    let viewport = Viewport {
        surface_w: width as f32,
        surface_h: height as f32,
        ..Viewport::default()
    };
    replace_state(Some(RenderState::new(ctx, screen, viewport)));
    0
}

#[no_mangle]
pub extern "C" fn init_gl(width: i32, height: i32) -> i32 {
    build_state(width, height)
}

#[no_mangle]
pub extern "C" fn reinit_gl(width: i32, height: i32) -> i32 {
    replace_state(None);
    build_state(width, height)
}

#[no_mangle]
pub extern "C" fn resize_surface(width: i32, height: i32) -> i32 {
    with_state_mut(|state| {
        let Some(state) = state else {
            return -1;
        };
        if state.resize_screen(width as f32, height as f32, |ctx| {
            wrap_screen(ctx, width, height)
        }) {
            0
        } else {
            3
        }
    })
}
