// Emscripten-only WASM API. Exported to JS via #[no_mangle] extern "C" (Penpot
// pattern; no wasm-bindgen). The WebGL context is created and registered on the JS
// side (Module.GL.registerContext) — Rust does NOT create it.
#![cfg(target_os = "emscripten")]
use skia_safe::{gpu, Color, Paint, Rect, Surface};
use std::cell::RefCell;

thread_local! {
    static STATE: RefCell<Option<(gpu::DirectContext, Surface)>> = const { RefCell::new(None) };
}

extern "C" {
    fn emscripten_GetProcAddress(name: *const std::os::raw::c_char) -> *const std::os::raw::c_void;
}

#[no_mangle]
pub extern "C" fn init_gl(width: i32, height: i32) -> i32 {
    // The WebGL context must already exist (created JS-side via Module.canvas / EGL).
    let interface = gpu::gl::Interface::new_load_with(|name| {
        let c = std::ffi::CString::new(name).unwrap();
        unsafe { emscripten_GetProcAddress(c.as_ptr()) as *const _ }
    });
    let Some(interface) = interface else {
        return 1;
    };
    let Some(mut ctx) = gpu::direct_contexts::make_gl(interface, None) else {
        return 2;
    };
    let fb_info = gpu::gl::FramebufferInfo {
        fboid: 0,
        format: gpu::gl::Format::RGBA8.into(),
        ..Default::default()
    };
    let target = gpu::backend_render_targets::make_gl((width, height), 0, 8, fb_info);
    let Some(surface) = gpu::surfaces::wrap_backend_render_target(
        &mut ctx,
        &target,
        gpu::SurfaceOrigin::BottomLeft,
        skia_safe::ColorType::RGBA8888,
        None,
        None,
    ) else {
        return 3;
    };
    STATE.with(|s| *s.borrow_mut() = Some((ctx, surface)));
    0
}

#[no_mangle]
pub extern "C" fn draw_frame(x: f32, y: f32) {
    STATE.with(|s| {
        if let Some((ctx, surface)) = s.borrow_mut().as_mut() {
            let canvas = surface.canvas();
            canvas.clear(Color::from_rgb(246, 247, 248));
            let mut paint = Paint::default();
            paint.set_color(Color::from_rgb(13, 153, 255));
            paint.set_anti_alias(true);
            canvas.draw_rect(Rect::from_xywh(x, y, 120.0, 120.0), &paint);
            ctx.flush_and_submit();
        }
    });
}
