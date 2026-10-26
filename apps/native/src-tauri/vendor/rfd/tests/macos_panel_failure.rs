#[cfg(not(target_os = "macos"))]
fn main() {}

#[cfg(target_os = "macos")]
fn main() {
    use objc2::runtime::{AnyClass, AnyObject, Imp, Method, Sel};
    use objc2::{sel, ClassType};
    use objc2_app_kit::{NSOpenPanel, NSSavePanel};
    use rfd::{AsyncFileDialog, FileDialog};

    // Only this isolated test process replaces AppKit factories. It never opens a panel.
    struct FactoryOverride {
        method: &'static Method,
        original: Imp,
    }
    impl FactoryOverride {
        fn install(class: &'static AnyClass, selector: Sel, factory: Factory) -> Self {
            let method = class.class_method(selector).expect("AppKit panel factory");
            // SAFETY: openPanel and savePanel both take (class, selector) and return an object.
            let replacement = unsafe {
                std::mem::transmute::<
                    unsafe extern "C-unwind" fn(&AnyClass, Sel) -> *mut AnyObject,
                    Imp,
                >(factory)
            };
            let original = unsafe { method.set_implementation(replacement) };
            Self { method, original }
        }
    }
    impl Drop for FactoryOverride {
        fn drop(&mut self) {
            // SAFETY: Restore the exact original implementation before leaving this scope.
            unsafe { self.method.set_implementation(self.original) };
        }
    }

    type Factory = unsafe extern "C-unwind" fn(&AnyClass, Sel) -> *mut AnyObject;
    unsafe extern "C-unwind" fn unavailable(_: &AnyClass, _: Sel) -> *mut AnyObject {
        std::ptr::null_mut()
    }
    unsafe extern "C-unwind" fn throws(_: &AnyClass, _: Sel) -> *mut AnyObject {
        let reason = objc2_foundation::NSString::from_str("file panel service unavailable");
        // SAFETY: Objective-C permits throwing any object, including NSString.
        objc2::exception::throw(unsafe { objc2::rc::Retained::cast_unchecked(reason) })
    }
    fn cancelled<T>(future: impl std::future::Future<Output = Option<T>>) {
        use std::task::{Context, Poll, Waker};
        let mut context = Context::from_waker(Waker::noop());
        assert!(
            matches!(
                std::pin::pin!(future).as_mut().poll(&mut context),
                Poll::Ready(None)
            ),
            "a failed panel must complete, not leave its caller waiting"
        );
    }

    fn check_all_panels() {
        for factory in [unavailable as Factory, throws as Factory] {
            let _open = FactoryOverride::install(NSOpenPanel::class(), sel!(openPanel), factory);
            let _save = FactoryOverride::install(NSSavePanel::class(), sel!(savePanel), factory);
            for _ in 0..2 {
                assert!(FileDialog::new().pick_file().is_none());
                assert!(FileDialog::new().pick_files().is_none());
                assert!(FileDialog::new().pick_folder().is_none());
                assert!(FileDialog::new().pick_folders().is_none());
                assert!(FileDialog::new().save_file().is_none());
                cancelled(AsyncFileDialog::new().pick_file());
                cancelled(AsyncFileDialog::new().pick_files());
                cancelled(AsyncFileDialog::new().pick_folder());
                cancelled(AsyncFileDialog::new().pick_folders());
                cancelled(AsyncFileDialog::new().save_file());
            }
        }
    }

    check_all_panels();

    // Exercise the actual async sheet branch as well as the non-windowed fallback.
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSWindow};
    let mtm = MainThreadMarker::new().expect("AppKit requires the main thread");
    let app = NSApplication::sharedApplication(mtm);
    app.finishLaunching();
    let _window = unsafe { NSWindow::new(mtm) };
    dispatch2::DispatchQueue::main().exec_async(|| {
        let mtm = MainThreadMarker::new().unwrap();
        let app = NSApplication::sharedApplication(mtm);
        assert!(app.isRunning());
        assert!(app.windows().count() > 0);
        check_all_panels();
        println!("macOS file panels: NULL and Objective-C exceptions cancel all 10 public APIs, including repeated calls and running-window sheets");
        // End this isolated AppKit process without waiting for another GUI event.
        std::process::exit(0);
    });
    app.run();
    panic!("AppKit exited before the panel tests ran");
}
