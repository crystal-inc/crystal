//! A hold keeps a page's process in the foreground through an empty page in the
//! same process, and gives it back only once WebKit let go of that page. Both
//! are WebKit's to show, on the main thread, hence `harness = false`.
#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("background_work_probe requires macOS");
}

// `harness = false` compiles out the unit tests, leaving their import unused.
#[cfg(target_os = "macos")]
#[allow(dead_code, unused_imports)]
#[path = "../src/platform/macos/background_work.rs"]
mod background_work;

#[cfg(target_os = "macos")]
use std::time::{Duration, Instant};

#[cfg(target_os = "macos")]
use objc2::rc::{autoreleasepool, Weak};
#[cfg(target_os = "macos")]
use objc2::{msg_send, MainThreadMarker};
#[cfg(target_os = "macos")]
use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy, NSEventMask};
#[cfg(target_os = "macos")]
use objc2_foundation::{NSDate, NSDefaultRunLoopMode, NSRect, NSString};
#[cfg(target_os = "macos")]
use objc2_web_kit::{WKWebView, WKWebViewConfiguration};

/// Runs the main run loop until `done`, for at most `limit`.
#[cfg(target_os = "macos")]
fn pump(application: &NSApplication, limit: Duration, done: impl Fn() -> bool) -> bool {
    let deadline = Instant::now() + limit;
    while Instant::now() < deadline {
        // A pool per turn, so nothing asked here outlives the question.
        let finished = autoreleasepool(|_| {
            let turn = NSDate::dateWithTimeIntervalSinceNow(0.02);
            // SAFETY: the main thread; the mode is AppKit's own constant.
            let event = unsafe {
                application.nextEventMatchingMask_untilDate_inMode_dequeue(
                    NSEventMask::Any,
                    Some(&turn),
                    NSDefaultRunLoopMode,
                    true,
                )
            };
            if let Some(event) = event {
                application.sendEvent(&event);
            }
            done()
        });
        if finished {
            return true;
        }
    }
    false
}

#[cfg(target_os = "macos")]
fn process_id(view: &WKWebView) -> i32 {
    // SAFETY: a live view on the main thread; answers a pid.
    unsafe { msg_send![view, _webProcessIdentifier] }
}

#[cfg(target_os = "macos")]
fn main() {
    let mtm = MainThreadMarker::new().unwrap();
    let application = NSApplication::sharedApplication(mtm);
    // No window, no Dock icon: it never takes the focus.
    application.setActivationPolicy(NSApplicationActivationPolicy::Prohibited);

    // SAFETY: the main thread, with arguments WebKit accepts.
    let view = unsafe {
        let configuration = WKWebViewConfiguration::new(mtm);
        let view =
            WKWebView::initWithFrame_configuration(mtm.alloc(), NSRect::ZERO, &configuration);
        view.loadHTMLString_baseURL(&NSString::from_str("<p>Page"), None);
        view
    };
    assert!(
        pump(&application, Duration::from_secs(20), || {
            process_id(&view) > 0 && !unsafe { view.isLoading() }
        }),
        "the page did not load"
    );

    // Two pools, as in the app, where a hold and its release are two turns of
    // the run loop: what only the first keeps alive is gone by the second.
    let (page, helper) = autoreleasepool(|_| {
        let page = background_work::foreground_page(&view).expect("no page to hold with");
        page.hold(1);
        let helper = Weak::from_retained(&page.view);
        (page, helper)
    });
    assert_eq!(
        process_id(&page.view),
        process_id(&view),
        "the empty page is not in the page's process"
    );
    let held = !pump(&application, Duration::from_secs(1), || false) && helper.load().is_some();
    assert!(held, "the hold ended by itself");

    autoreleasepool(|_| {
        page.release();
        drop(page);
    });
    assert!(
        pump(&application, Duration::from_secs(5), || helper
            .load()
            .is_none()),
        "a released hold kept its page, and with it the foreground"
    );
    println!("background work: a released hold gave its page back");
}
