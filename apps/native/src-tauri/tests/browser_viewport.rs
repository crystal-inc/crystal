//! Live viewport capture with a real WKWebView. Requires a macOS GUI session.
#![allow(dead_code)] // Include the real guest modules; exercise only viewport capture here.
#[cfg(target_os = "macos")]
#[path = "../src/browser/types.rs"]
mod types;
#[cfg(target_os = "macos")]
use types::{
    BrowserEvent, BrowserHtmlDocument, BrowserRect, BrowserState, DocumentRect, PickedElement,
    PickerAction,
};
#[cfg(target_os = "macos")]
#[path = "../src/browser/asset_fetch.rs"]
mod asset_fetch;
#[cfg(target_os = "macos")]
#[path = "../src/browser/capture.rs"]
mod capture;
#[cfg(target_os = "macos")]
#[path = "../src/browser/capture_session.rs"]
mod capture_session;
#[cfg(target_os = "macos")]
#[path = "../src/browser/macos.rs"]
mod macos;
#[cfg(target_os = "macos")]
use macos as native;
#[cfg(target_os = "macos")]
struct AppState {
    native_webview: std::sync::Mutex<Option<usize>>,
}

#[cfg(target_os = "macos")]
#[path = "../src/browser/snapshot.rs"]
mod snapshot;

#[cfg(target_os = "macos")]
fn main() {
    use base64::Engine;
    use objc2::{rc::Retained, MainThreadMarker, Message};
    use objc2_app_kit::{
        NSApplication, NSApplicationActivationPolicy, NSBackingStoreType, NSBitmapImageRep,
        NSEventMask, NSWindow, NSWindowStyleMask,
    };
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_foundation::{NSData, NSDate, NSDefaultRunLoopMode, NSString};
    use objc2_web_kit::{WKWebView, WKWebViewConfiguration};
    use std::{
        sync::{Arc, Mutex},
        time::{Duration, Instant},
    };

    let mtm = MainThreadMarker::new().expect("AppKit requires the main thread");
    let application = NSApplication::sharedApplication(mtm);
    application.setActivationPolicy(NSApplicationActivationPolicy::Regular);
    application.finishLaunching();
    let pump = |until: &dyn Fn() -> bool| {
        let deadline = Instant::now() + Duration::from_secs(10);
        while !until() {
            assert!(Instant::now() < deadline, "live viewport timed out");
            let limit = NSDate::dateWithTimeIntervalSinceNow(0.02);
            if let Some(event) = unsafe {
                application.nextEventMatchingMask_untilDate_inMode_dequeue(
                    NSEventMask::Any,
                    Some(&limit),
                    NSDefaultRunLoopMode,
                    true,
                )
            } {
                application.sendEvent(&event);
            }
            application.updateWindows();
        }
    };
    let frame = CGRect::new(CGPoint::new(0., 0.), CGSize::new(800., 600.));
    let window = unsafe {
        NSWindow::initWithContentRect_styleMask_backing_defer(
            mtm.alloc(),
            frame,
            NSWindowStyleMask::Titled,
            NSBackingStoreType::Buffered,
            false,
        )
    };
    unsafe {
        window.setReleasedWhenClosed(false);
    }
    let config = unsafe { WKWebViewConfiguration::new(mtm) };
    let main = unsafe { WKWebView::initWithFrame_configuration(mtm.alloc(), frame, &config) };
    window.contentView().unwrap().addSubview(&main);
    window.makeKeyAndOrderFront(None);
    window.orderOut(None);
    let loaded = Arc::new(Mutex::new(false));
    let output = loaded.clone();
    native::create_on_view(
        main.clone(),
        "com.crystal.design.viewport-test",
        vec![],
        "live".into(),
        None,
        tauri::ipc::Channel::<BrowserEvent>::new(move |body| {
            if let tauri::ipc::InvokeResponseBody::Json(json) = body {
                let event: serde_json::Value = serde_json::from_str(&json).unwrap();
                if event["state"]["loading"] == false && event["state"]["title"] == "Live viewport"
                {
                    *output.lock().unwrap() = true;
                }
            }
            Ok(())
        }),
    )
    .unwrap();
    native::load_html("live", BrowserHtmlDocument {
        html: "<!doctype html><title>Live viewport</title><style>html,body{margin:0;background:rgb(255,0,0)}</style><script>window.captureState=1</script>".into(),
        title: "Live viewport".into(),
    }).unwrap();
    native::update_view(
        "live",
        BrowserRect {
            x: 0.,
            y: 0.,
            width: 800.,
            height: 600.,
            bottom_corner_radius: 0.,
        },
        true,
    )
    .unwrap();
    pump(&|| *loaded.lock().unwrap());
    let guest: Retained<WKWebView> = window
        .contentView()
        .unwrap()
        .subviews()
        .iter()
        .filter_map(|view| view.downcast_ref::<WKWebView>().map(|view| view.retain()))
        .find(|view| !std::ptr::eq(&**view, &*main))
        .unwrap();
    let capture = || {
        let result = Arc::new(Mutex::new(None));
        let output = result.clone();
        native::screenshot(
            "live",
            Box::new(move |value| *output.lock().unwrap() = Some(value)),
        )
        .unwrap();
        pump(&|| result.lock().unwrap().is_some());
        let url = result.lock().unwrap().take().unwrap().unwrap();
        let data = NSData::with_bytes(
            &base64::engine::general_purpose::STANDARD
                .decode(url.split_once(',').unwrap().1)
                .unwrap(),
        );
        let bitmap = NSBitmapImageRep::imageRepWithData(&data).unwrap();
        let color = bitmap
            .colorAtX_y(bitmap.pixelsWide() / 2, bitmap.pixelsHigh() / 2)
            .unwrap();
        [
            color.redComponent(),
            color.greenComponent(),
            color.blueComponent(),
        ]
    };
    assert_eq!(
        capture(),
        [1., 0., 0.],
        "a browser opened while its window is hidden"
    );
    for (index, hidden) in [false, true, false, true].into_iter().enumerate() {
        if hidden {
            window.orderOut(None);
        } else {
            window.makeKeyAndOrderFront(None);
        }
        let changed = Arc::new(Mutex::new(false));
        let output = changed.clone();
        let callback = block2::RcBlock::new(
            move |_: *mut objc2::runtime::AnyObject, error: *mut objc2_foundation::NSError| {
                assert!(error.is_null(), "live page mutation failed");
                *output.lock().unwrap() = true;
            },
        );
        // Mutate the same document after hiding. A cached foreground image or
        // a new page loaded from the URL cannot contain this state.
        let script = format!("if(window.captureState!=={})throw Error('page replaced');window.captureState++;document.documentElement.style.background=document.body.style.background='{}';", index + 1, if hidden { "rgb(0,0,255)" } else { "rgb(0,255,0)" });
        unsafe {
            guest.evaluateJavaScript_completionHandler(
                &NSString::from_str(&script),
                Some(&callback),
            );
        }
        pump(&|| *changed.lock().unwrap());
        assert_eq!(
            capture(),
            if hidden { [0., 0., 1.] } else { [0., 1., 0.] },
            "fresh pixels; hidden={hidden}"
        );
        println!("PASS same live viewport, fresh pixels, hidden={hidden}");
    }
    native::action("live", "close").unwrap();
    window.orderOut(None);
}
#[cfg(not(target_os = "macos"))]
fn main() {}
