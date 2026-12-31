//! The patched `wry` hears from WebKit why a page's process ended, once per
//! loss, and the page can be reloaded from there. Only a real WebKit shows
//! this, on the main thread, hence `harness = false`.
#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("web_content_probe requires macOS");
}

#[cfg(target_os = "macos")]
fn main() {
    use objc2::{msg_send, rc::Retained, MainThreadMarker};
    use objc2_app_kit::{
        NSApplication, NSApplicationActivationPolicy, NSBackingStoreType, NSEventMask, NSView,
        NSWindow, NSWindowStyleMask,
    };
    use objc2_foundation::{NSDate, NSDefaultRunLoopMode, NSRect};
    use raw_window_handle::{
        AppKitWindowHandle, HandleError, HasWindowHandle, RawWindowHandle, WindowHandle,
    };
    use std::cell::{Cell, RefCell};
    use std::rc::Rc;
    use std::time::{Duration, Instant};
    use wry::{PageLoadEvent, WebViewBuilder, WebViewBuilderExtDarwin, WebViewExtMacOS};

    struct Host(Retained<NSView>);
    impl HasWindowHandle for Host {
        fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
            let view = std::ptr::NonNull::from(&*self.0).cast();
            // SAFETY: the view lives as long as this borrow.
            Ok(unsafe {
                WindowHandle::borrow_raw(RawWindowHandle::AppKit(AppKitWindowHandle::new(view)))
            })
        }
    }

    let mtm = MainThreadMarker::new().unwrap();
    let application = NSApplication::sharedApplication(mtm);
    // No Dock icon: it never takes the focus.
    application.setActivationPolicy(NSApplicationActivationPolicy::Prohibited);
    let pump = |done: &dyn Fn() -> bool| {
        let deadline = Instant::now() + Duration::from_secs(20);
        while Instant::now() < deadline && !done() {
            let turn = NSDate::dateWithTimeIntervalSinceNow(0.02);
            // SAFETY: the main thread; the mode is AppKit's own constant.
            if let Some(event) = unsafe {
                application.nextEventMatchingMask_untilDate_inMode_dequeue(
                    NSEventMask::Any,
                    Some(&turn),
                    NSDefaultRunLoopMode,
                    true,
                )
            } {
                application.sendEvent(&event);
            }
        }
        done()
    };

    // Never ordered in, so it never appears.
    // SAFETY: the main thread; the Rust reference owns the window.
    let window = unsafe {
        let window = NSWindow::initWithContentRect_styleMask_backing_defer(
            mtm.alloc(),
            NSRect::ZERO,
            NSWindowStyleMask::Borderless,
            NSBackingStoreType::Buffered,
            false,
        );
        window.setReleasedWhenClosed(false);
        window
    };
    let host = Host(window.contentView().unwrap());
    let loads = Rc::new(Cell::new(0));
    let reasons = Rc::new(RefCell::new(Vec::new()));
    let (loaded, ended) = (loads.clone(), reasons.clone());
    let page = WebViewBuilder::new()
        .with_url("data:text/html,page")
        .with_on_page_load_handler(move |event, _| {
            if matches!(event, PageLoadEvent::Finished) {
                loaded.set(loaded.get() + 1);
            }
        })
        .with_on_web_content_process_terminate_handler(move || {
            ended
                .borrow_mut()
                .push(wry::web_content_process_termination_reason());
        })
        .build_as_child(&host)
        .unwrap();
    assert!(pump(&|| loads.get() == 1), "the page did not load");

    let view = page.webview();
    // SAFETY: a live view on the main thread; answers a pid.
    let process: i32 = unsafe { msg_send![&*view, _webProcessIdentifier] };
    assert!(process > 0);
    // SAFETY: ends only the page process started above, as a crash would.
    unsafe { libc::kill(process, libc::SIGKILL) };
    assert!(
        pump(&|| !reasons.borrow().is_empty()),
        "the loss went unheard"
    );
    assert_eq!(wry::web_content_process_termination_reason(), None);

    page.reload().unwrap();
    assert!(pump(&|| loads.get() == 2), "the page did not come back");
    // `_WKProcessTerminationReasonCrash`, heard once.
    assert_eq!(*reasons.borrow(), [Some(3)]);
    println!("web_content_probe: ok");
}
