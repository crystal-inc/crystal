//! Live viewport capture with a real WKWebView. Requires a macOS GUI session.
// Include the real guest modules; exercise only viewport capture here. With
// `harness = false` their own unit tests are compiled out, leaving those
// tests' imports unused.
#![allow(dead_code, unused_imports)]
#[cfg(target_os = "macos")]
#[path = "../src/browser/types.rs"]
mod types;
#[cfg(target_os = "macos")]
use types::{
    BrowserEvent, BrowserHtmlDocument, BrowserOcclusion, BrowserOcclusionKind, BrowserRect, BrowserScreenshotOptions, BrowserState,
    DocumentRect, PickedElement, PickerAction, ScreenshotViewport, UserViewport,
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
    pump(&|| *loaded.lock().unwrap());
    let guest: Retained<WKWebView> = window
        .contentView()
        .unwrap()
        .subviews()
        .iter()
        .flat_map(|view| view.subviews().to_vec())
        .filter_map(|view| view.downcast_ref::<WKWebView>().map(|view| view.retain()))
        .find(|view| !std::ptr::eq(&**view, &*main))
        .unwrap();
    let capture_raw = |options: BrowserScreenshotOptions| {
        let result = Arc::new(Mutex::new(None));
        let output = result.clone();
        native::screenshot(
            "live",
            "test-shot".into(),
            options,
            Box::new(move |value| *output.lock().unwrap() = Some(value)),
        )?;
        pump(&|| result.lock().unwrap().is_some());
        let value = result.lock().unwrap().take().unwrap();
        value
    };
    let decode = |url: String| {
        let data = NSData::with_bytes(
            &base64::engine::general_purpose::STANDARD
                .decode(url.split_once(',').unwrap().1)
                .unwrap(),
        );
        
        NSBitmapImageRep::imageRepWithData(&data).unwrap()
    };
    let capture = || {
        let bitmap = decode(capture_raw(BrowserScreenshotOptions::default()).unwrap());
        assert_eq!(
            bitmap.size(),
            CGSize::new(1440., 900.),
            "default agent viewport is independent of the user pane"
        );
        let color = bitmap
            .colorAtX_y(bitmap.pixelsWide() / 2, bitmap.pixelsHigh() / 2)
            .unwrap();
        [
            color.redComponent(),
            color.greenComponent(),
            color.blueComponent(),
        ]
    };
    let unplaced_container = unsafe { guest.superview() }.unwrap();
    assert!(unplaced_container.isHidden());
    let user_viewport = BrowserScreenshotOptions {
        viewport: Some(ScreenshotViewport::Named(UserViewport::User)),
        ..Default::default()
    };
    assert!(capture_raw(user_viewport.clone())
        .unwrap_err()
        .contains("the tab has no pane bounds"));
    assert_eq!(
        capture(),
        [1., 0., 0.],
        "a cold hidden tab paints at the default viewport without having a pane"
    );
    assert!(unplaced_container.isHidden());
    assert_eq!(
        unplaced_container.bounds().size,
        CGSize::new(1., 1.),
        "the capture does not assign the tab a pane"
    );
    assert!(std::ptr::eq(
        &*unsafe { guest.superview() }.unwrap(),
        &*unplaced_container
    ));
    let pane = BrowserRect {
        x: 0.,
        y: 0.,
        width: 800.,
        height: 600.,
        bottom_corner_radius: 0.,
    };
    native::update_view("live", pane, false).unwrap();
    assert_eq!(
        decode(capture_raw(user_viewport.clone()).unwrap()).size(),
        CGSize::new(800., 600.),
        "the user viewport is available in a hidden tab with pane bounds"
    );
    assert!(unplaced_container.isHidden());
    native::update_view("live", pane, true).unwrap();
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

    let evaluate = |source: &str| {
        let result = Arc::new(Mutex::new(None));
        let output = result.clone();
        let callback = block2::RcBlock::new(
            move |value: *mut objc2::runtime::AnyObject, error: *mut objc2_foundation::NSError| {
                assert!(error.is_null(), "page inspection failed");
                let value = unsafe { value.as_ref() }
                    .unwrap()
                    .downcast_ref::<NSString>()
                    .unwrap()
                    .to_string();
                *output.lock().unwrap() =
                    Some(serde_json::from_str::<serde_json::Value>(&value).unwrap());
            },
        );
        unsafe {
            guest.evaluateJavaScript_completionHandler(
                &NSString::from_str(&format!("JSON.stringify((()=>{{{source}}})())")),
                Some(&callback),
            );
        }
        pump(&|| result.lock().unwrap().is_some());
        let value = result.lock().unwrap().take().unwrap();
        value
    };
    let miniature = BrowserRect {
        x: 10.,
        y: 10.,
        width: 200.,
        height: 150.,
        bottom_corner_radius: 0.,
    };
    native::update_view_with_occlusions("live", miniature, true, &[], 0.25).unwrap();
    assert_eq!(
        evaluate("return [innerWidth,innerHeight,matchMedia('(min-width: 700px)').matches]"),
        serde_json::json!([800, 600, true]),
        "a scaled Space browser keeps its full-size viewport and media queries"
    );
    assert_eq!(
        decode(capture_raw(user_viewport).unwrap()).size(),
        CGSize::new(800., 600.),
        "the user screenshot viewport uses the pane's unscaled CSS size"
    );
    assert_eq!(unsafe { guest.pageZoom() }, 0.25);
    native::update_view(
        "live",
        BrowserRect { width: 800., height: 600., ..miniature },
        true,
    ).unwrap();
    evaluate(
        r#"document.body.innerHTML='<div id=unique></div><i class=match></i><i class=match></i>';document.head.insertAdjacentHTML('beforeend','<style>html,body{margin:0;height:2400px;background:blue}#unique{position:absolute;top:1000px;left:0;width:100%;height:600px;background:lime}</style>');window.captureState=89;scrollTo({top:860,behavior:"instant"});return true;"#,
    );
    let assert_restored = || {
        assert_eq!(
            evaluate(
                "return {width:innerWidth,height:innerHeight,y:scrollY,state:window.captureState}"
            ),
            serde_json::json!({"width":800,"height":600,"y":860,"state":89})
        );
        assert_eq!(
            unsafe { guest.superview() }.unwrap().subviews().len(),
            1,
            "input/image shield is removed"
        );
    };
    let options = |value| serde_json::from_value::<BrowserScreenshotOptions>(value).unwrap();
    let page = decode(
        capture_raw(options(
            serde_json::json!({"viewport":{"width":390,"height":844},"target":"page"}),
        ))
        .unwrap(),
    );
    assert_eq!(
        page.size(),
        CGSize::new(390., 2400.),
        "one full page at custom width"
    );
    assert_restored();
    let element = decode(capture_raw(options(serde_json::json!({"viewport":{"width":390,"height":844},"target":{"selector":"#unique"}}))).unwrap());
    assert_eq!(element.size(), CGSize::new(390., 600.));
    let color = element
        .colorAtX_y(element.pixelsWide() / 2, element.pixelsHigh() / 2)
        .unwrap();
    assert_eq!(
        [
            color.redComponent(),
            color.greenComponent(),
            color.blueComponent()
        ],
        [0., 1., 0.],
        "the selected element contains its real pixels"
    );
    assert_restored();
    let user = decode(capture_raw(options(serde_json::json!({"viewport":"user"}))).unwrap());
    assert_eq!(user.size(), CGSize::new(800., 600.));
    assert_restored();
    let container = unsafe { guest.superview() }.unwrap();
    let pane = BrowserRect {
        x: 0.,
        y: 0.,
        width: 800.,
        height: 600.,
        bottom_corner_radius: 0.,
    };
    window.makeKeyAndOrderFront(None);
    window.makeFirstResponder(Some(&main));
    let responder = window.firstResponder().unwrap();
    let was_key = window.isKeyWindow();
    native::update_view("live", pane, false).unwrap();
    let assert_tucked = || {
        assert!(container.isHidden());
        assert!(std::ptr::eq(
            &*unsafe { guest.superview() }.unwrap(),
            &*container
        ));
        assert!(std::ptr::eq(
            &*window.firstResponder().unwrap(),
            &*responder
        ));
        assert_eq!(window.isKeyWindow(), was_key);
        assert_restored();
    };
    evaluate("document.getElementById('unique').style.background='red';return true;");
    for (options, size) in [
        (BrowserScreenshotOptions::default(), CGSize::new(1440., 900.)),
        (
            options(serde_json::json!({"viewport":"user"})),
            CGSize::new(800., 600.),
        ),
    ] {
        let tucked = decode(capture_raw(options).unwrap());
        assert_eq!(tucked.size(), size);
        let color = tucked
            .colorAtX_y(tucked.pixelsWide() / 2, tucked.pixelsHigh() / 2)
            .unwrap();
        assert_eq!(
            [color.redComponent(), color.greenComponent(), color.blueComponent()],
            [1., 0., 0.],
            "a hidden pane captures fresh pixels from its scrolled live document"
        );
        assert_tucked();
    }
    assert!(capture_raw(options(serde_json::json!({"target":{"selector":".missing"}})))
        .unwrap_err()
        .contains("found 0"));
    assert_tucked();
    let hidden_cancelled = Arc::new(Mutex::new(None));
    let output = hidden_cancelled.clone();
    native::screenshot(
        "live",
        "cancel-hidden".into(),
        BrowserScreenshotOptions::default(),
        Box::new(move |value| *output.lock().unwrap() = Some(value)),
    ).unwrap();
    pump(&|| guest.frame().size.width == 1440.);
    assert!(container.isHidden());
    native::cancel_screenshot("live", "cancel-hidden");
    pump(&|| hidden_cancelled.lock().unwrap().is_some());
    assert!(hidden_cancelled.lock().unwrap().take().unwrap().unwrap_err().contains("cancelled"));
    assert_tucked();
    evaluate("document.getElementById('unique').style.background='';return true;");
    native::update_view("live", pane, true).unwrap();
    window.orderOut(None);
    for (selector, error) in [
        (".match", "found 2"),
        (".missing", "found 0"),
        ("[", "selector-invalid"),
    ] {
        assert!(
            capture_raw(options(serde_json::json!({"target":{"selector":selector}})))
                .unwrap_err()
                .contains(error)
        );
        assert_restored();
    }
    evaluate("document.body.insertAdjacentHTML('beforeend','<div id=viewport-relative style=\"position:absolute;top:100vh;left:0;width:100px;height:100px;background:lime\"></div>');return true;");
    let relative = decode(capture_raw(options(serde_json::json!({"viewport":{"width":390,"height":844},"target":{"selector":"#viewport-relative"}}))).unwrap());
    let color = relative.colorAtX_y(relative.pixelsWide() / 2, relative.pixelsHigh() / 2).unwrap();
    assert_eq!(
        [color.redComponent(), color.greenComponent(), color.blueComponent()],
        [0., 1., 0.],
        "selector bounds and pixels use the requested CSS viewport"
    );
    assert_restored();
    evaluate("document.getElementById('viewport-relative').remove();return true;");
    evaluate("document.body.insertAdjacentHTML('beforeend','<div id=width-relative style=\"position:absolute;top:0;left:100vw;width:100vw;height:100px;background:lime\"></div>');return true;");
    let wide = decode(capture_raw(options(serde_json::json!({"viewport":{"width":390,"height":844},"target":{"selector":"#width-relative"}}))).unwrap());
    assert_eq!(wide.size(), CGSize::new(390., 100.));
    let color = wide.colorAtX_y(wide.pixelsWide() / 2, wide.pixelsHigh() / 2).unwrap();
    assert_eq!(
        [color.redComponent(), color.greenComponent(), color.blueComponent()],
        [0., 1., 0.],
        "offscreen horizontal capture keeps vw and percentage layout fixed"
    );
    assert_restored();
    evaluate("document.getElementById('width-relative').remove();return true;");
    let original_html = evaluate("return document.body.innerHTML;");
    evaluate("document.body.innerHTML='<div id=viewport-hero></div><div id=viewport-tail></div>';document.head.insertAdjacentHTML('beforeend','<style id=viewport-test>html,body{height:auto!important;min-height:0}#viewport-hero{height:100vh;background:lime}#viewport-tail{height:1000px;background:red}@media(min-height:900px){#viewport-hero{background:blue}}@media(min-width:400px){#viewport-hero{background:yellow}}</style>');scrollTo({top:860,behavior:'instant'});return true;");
    let full = decode(capture_raw(options(serde_json::json!({"viewport":{"width":390,"height":844},"target":"page"}))).unwrap());
    assert_eq!(full.size(), CGSize::new(390., 1844.));
    for (y, expected) in [(422, [0., 1., 0.]), (1344, [1., 0., 0.])] {
        let color = full.colorAtX_y(full.pixelsWide() / 2, y * full.pixelsHigh() / 1844).unwrap();
        assert_eq!(
            [color.redComponent(), color.greenComponent(), color.blueComponent()],
            expected,
            "full page retains vh/media-query layout and includes content below the hero"
        );
    }
    assert_restored();
    evaluate(&format!("document.body.innerHTML={original_html};document.getElementById('viewport-test').remove();scrollTo({{top:860,behavior:'instant'}});return true;"));
    let begin = |id: &str| {
        let result = Arc::new(Mutex::new(None));
        let output = result.clone();
        native::screenshot(
            "live",
            id.into(),
            BrowserScreenshotOptions::default(),
            Box::new(move |value| *output.lock().unwrap() = Some(value)),
        )
        .unwrap();
        pump(&|| guest.frame().size.width == 1440.);
        result
    };
    let cancelled = begin("cancel-me");
    native::action("live", "focus").unwrap();
    assert!(
        !window
            .firstResponder()
            .is_some_and(|responder| std::ptr::eq(
                &*responder,
                &*guest as &objc2_app_kit::NSResponder
            )),
        "focus during capture stays on the input shield"
    );
    native::cancel_screenshot("live", "cancel-me");
    pump(&|| cancelled.lock().unwrap().is_some());
    assert!(cancelled
        .lock()
        .unwrap()
        .take()
        .unwrap()
        .unwrap_err()
        .contains("cancelled"));
    assert_restored();
    let resized = begin("resize-me");
    native::update_view(
        "live",
        BrowserRect {
            x: 0.,
            y: 0.,
            width: 900.,
            height: 700.,
            bottom_corner_radius: 0.,
        },
        true,
    )
    .unwrap();
    pump(&|| resized.lock().unwrap().is_some());
    assert!(resized.lock().unwrap().take().unwrap().is_err());
    assert_eq!(
        evaluate("return [innerWidth,innerHeight,scrollY]"),
        serde_json::json!([900, 700, 860]),
        "restore uses latest pane geometry"
    );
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
    assert_restored();
    let navigating = begin("navigate-me");
    native::load_html(
        "live",
        BrowserHtmlDocument {
            html: "<!doctype html><title>Navigated</title><script>window.captureState=99</script>"
                .into(),
            title: "Navigated".into(),
        },
    )
    .unwrap();
    pump(&|| navigating.lock().unwrap().is_some());
    assert!(navigating
        .lock()
        .unwrap()
        .take()
        .unwrap()
        .unwrap_err()
        .contains("page-changed"));
    pump(&|| unsafe {
        !guest.isLoading()
            && guest
                .title()
                .is_some_and(|title| title.to_string() == "Navigated")
    });
    assert_eq!(
        evaluate("return [innerWidth,innerHeight,scrollY,window.captureState]"),
        serde_json::json!([800, 600, 0, 99]),
        "navigation must not receive the previous document scroll"
    );
    let closing = begin("close-me");
    native::action("live", "close").unwrap();
    pump(&|| closing.lock().unwrap().is_some());
    assert!(closing
        .lock()
        .unwrap()
        .take()
        .unwrap()
        .unwrap_err()
        .contains("closed"));
    println!("PASS custom/user viewport, full page, unique selector, scroll restoration, cancellation, pane resize, close");

    window.orderOut(None);
}
#[cfg(not(target_os = "macos"))]
fn main() {}
