//! AppKit's terminate: (menu, Dock and Apple events) does not issue Tauri's
//! ExitRequested. Tao 0.38 maps applicationWillTerminate: directly to Exit.
//! Ask the same close owner before AppKit reaches that irrevocable notification.
use objc2::runtime::{AnyObject, Imp, Sel};
use objc2::{ffi, sel, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSApplicationTerminateReply as Reply};
use std::cell::OnceCell;

type Request = Box<dyn Fn() -> Result<bool, String>>;
thread_local! {
    static REQUEST: OnceCell<Request> = const { OnceCell::new() };
}

extern "C-unwind" fn should_terminate(_: &AnyObject, _: Sel, _: &NSApplication) -> Reply {
    REQUEST.with(|request| match request.get().map(|request| request()) {
        Some(Ok(true)) => Reply::TerminateLater,
        Some(Ok(false)) => Reply::TerminateNow,
        Some(Err(error)) => {
            eprintln!("[crystal-native] could not request quit: {error}");
            Reply::TerminateCancel
        }
        None => Reply::TerminateCancel,
    })
}

pub(crate) fn install(
    request: impl Fn() -> Result<bool, String> + 'static,
) -> Result<(), &'static str> {
    let mtm = MainThreadMarker::new().ok_or("Quit registration needs the main thread")?;
    let app = NSApplication::sharedApplication(mtm);
    let delegate = app.delegate().ok_or("Missing application delegate")?;
    let object: &AnyObject = (*delegate).as_ref();
    let class = object.class();
    let selector = sel!(applicationShouldTerminate:);
    // Keep Tao's delegate and all its callbacks intact. Never replace an
    // existing implementation, including one inherited after a Tao upgrade.
    if class.instance_method(selector).is_some() {
        return Err("Application delegate already handles quit");
    }
    type Method = extern "C-unwind" fn(&AnyObject, Sel, &NSApplication) -> Reply;
    // SAFETY: this is NSApplicationDelegate's optional applicationShouldTerminate:
    // signature (NSUInteger, id, SEL, NSApplication *) on 64-bit macOS. AppKit
    // calls it on the main thread. Both the IMP and the delegate class are static.
    let added = unsafe {
        ffi::class_addMethod(
            std::ptr::from_ref(class).cast_mut(),
            selector,
            std::mem::transmute::<Method, Imp>(should_terminate),
            c"Q@:@".as_ptr(),
        )
    };
    if !added.as_bool() {
        return Err("Could not register the application quit handler");
    }
    REQUEST.with(|slot| {
        slot.set(Box::new(request))
            .map_err(|_| "Duplicate quit handler")
    })
}

pub(crate) fn reply(allow: bool) {
    // Let the IPC handler unwind before AppKit can run applicationWillTerminate:.
    dispatch2::DispatchQueue::main().exec_async(move || {
        let mtm = MainThreadMarker::new().expect("main queue");
        NSApplication::sharedApplication(mtm).replyToApplicationShouldTerminate(allow);
    });
}
