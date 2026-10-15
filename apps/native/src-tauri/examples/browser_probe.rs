//! Real system WKWebView integration probe. No mock engine or UI snapshots.
//! Run with `cargo run --example browser_probe` on macOS with a GUI session.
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
fn main() {
    use objc2::{rc::Retained, MainThreadMarker};
    use objc2_app_kit::{
        NSApplication, NSApplicationActivationPolicy, NSBackingStoreType, NSEvent, NSEventMask,
        NSEventModifierFlags, NSEventType, NSView, NSWindow, NSWindowStyleMask,
    };
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_foundation::{NSDate, NSDefaultRunLoopMode, NSString, NSURLRequest, NSURL};
    use objc2_web_kit::{WKWebView, WKWebViewConfiguration, WKWebsiteDataStore};
    use std::{
        io::{Read, Write},
        net::TcpListener,
        sync::{Arc, Mutex},
        time::{Duration, Instant},
    };
    use tauri::ipc::{Channel, InvokeResponseBody};
    let events = Arc::new(Mutex::new(Vec::<serde_json::Value>::new()));
    let channel = |events: Arc<Mutex<Vec<serde_json::Value>>>| {
        Channel::<BrowserEvent>::new(move |body| {
            if let InvokeResponseBody::Json(body) = body {
                events
                    .lock()
                    .unwrap()
                    .push(serde_json::from_str(&body).unwrap());
            }
            Ok(())
        })
    };
    // The capture origin: its pages, its login cookie (no SameSite attribute,
    // so Lax), and a same-origin image the page's own fetch is refused (the
    // server answers only an `Accept: image/*` request, standing in for any
    // reason a page cannot read an asset). The main probe origin serves a
    // cross-origin image to the same pages.
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let page_address = listener.local_addr().unwrap();
    let base = format!("http://{page_address}");
    let cross_origin = base.clone();
    let assets = TcpListener::bind("127.0.0.1:0").unwrap();
    let asset_address = assets.local_addr().unwrap();
    let asset_origin = format!("http://{asset_address}");
    let asset_requests = Arc::new(Mutex::new(Vec::<String>::new()));
    const GIF: &str = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    {
        let asset_requests = asset_requests.clone();
        std::thread::spawn(move || {
            for request in assets.incoming() {
                let mut socket = request.unwrap();
                let asset_requests = asset_requests.clone();
                let cross_origin = cross_origin.clone();
                std::thread::spawn(move || {
                    use base64::Engine;
                    let mut bytes = [0u8; 4096];
                    let count = socket.read(&mut bytes).unwrap_or(0);
                    let request = String::from_utf8_lossy(&bytes[..count]).into_owned();
                    asset_requests.lock().unwrap().push(request.clone());
                    let lower = request.to_ascii_lowercase();
                    let signed_in = lower
                        .lines()
                        .any(|line| line.starts_with("cookie:") && line.contains("session=1"));
                    let image_only = lower.contains("\r\naccept: image/*\r\n");
                    let gif = base64::engine::general_purpose::STANDARD
                        .decode(GIF)
                        .unwrap();
                    let page = |images: &str| {
                        format!("<!doctype html><title>Capture probe</title><style>body{{margin:0}}canvas{{display:block}}</style><canvas id='c' width='60' height='40'></canvas><h1>Probe</h1>{images}<script>const x=document.getElementById('c').getContext('2d');x.fillStyle='rgb(255,0,0)';x.fillRect(0,0,60,20);x.fillStyle='rgb(0,0,255)';x.fillRect(0,20,60,20)</script>").into_bytes()
                    };
                    let (head, body): (String, Vec<u8>) = if request.starts_with("GET /login ") {
                        ("200 OK\r\nSet-Cookie: session=1; Path=/; HttpOnly\r\nContent-Type: text/html".into(), b"<title>Signed in</title>".to_vec())
                    } else if request.starts_with("GET /capture ") {
                        let images = format!("<img src='/same.gif' width='20' height='20'><img src='{cross_origin}/cross.gif' width='20' height='20'>");
                        ("200 OK\r\nContent-Type: text/html".into(), page(&images))
                    } else if request.starts_with("GET /slow-capture ") {
                        (
                            "200 OK\r\nContent-Type: text/html".into(),
                            page("<img src='/slow.gif' width='20' height='20'>"),
                        )
                    } else if request.starts_with("GET /slow.gif ") {
                        std::thread::sleep(Duration::from_secs(2));
                        (
                            "403 Forbidden\r\nContent-Type: text/plain".into(),
                            b"slow".to_vec(),
                        )
                    } else if request.starts_with("GET /session-page ") {
                        // A webfont, a cookie-gated image, a red block at the top
                        // and a section the page reveals only once it is scrolled
                        // into view (IntersectionObserver: rendering must run).
                        ("200 OK\r\nContent-Type: text/html".into(), b"<!doctype html><title>Session page</title><style>@font-face{font-family:Probe;src:url(/probe.woff2) format('woff2')}body{margin:0;font-family:Probe}#block{width:200px;height:100px;background:rgb(255,0,0)}#lazy{margin-top:2600px;width:300px;height:100px;background:rgb(0,0,255)}</style><div id='block'></div><img src='/gated.gif' width='20' height='20'><section id='lazy'></section><script>window.pageSecret=1;new IntersectionObserver(e=>{if(e[0].isIntersecting){const l=document.getElementById('lazy');l.textContent='revealed';l.style.background='rgb(0,160,0)'}}).observe(document.getElementById('lazy'))</script>".to_vec())
                    } else if request.starts_with("GET /probe.woff2 ") {
                        ("200 OK\r\nContent-Type: font/woff2".into(), b"wOF2probe-font-bytes".to_vec())
                    } else if request.starts_with("GET /probe.css ") {
                        ("200 OK\r\nContent-Type: text/css; charset=utf-8".into(), b"body{color:red}".to_vec())
                    } else if request.starts_with("GET /gated.gif ") && signed_in {
                        ("200 OK\r\nContent-Type: image/gif".into(), gif)
                    } else if request.starts_with("GET /missing ") {
                        ("404 Not Found\r\nContent-Type: text/html".into(), b"<title>Missing</title>".to_vec())
                    } else if request.starts_with("GET /same.gif ") && signed_in && image_only {
                        ("200 OK\r\nContent-Type: image/gif".into(), gif)
                    } else {
                        (
                            "403 Forbidden\r\nContent-Type: text/plain".into(),
                            b"no session".to_vec(),
                        )
                    };
                    let mut response = format!(
                        "HTTP/1.1 {head}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    )
                    .into_bytes();
                    response.extend_from_slice(&body);
                    let _ = socket.write_all(&response);
                });
            }
        });
    }
    let cross_requests = Arc::new(Mutex::new(Vec::<String>::new()));
    let cross_log = cross_requests.clone();
    std::thread::spawn(move || {
        for request in listener.incoming() {
            let mut socket = request.unwrap();
            let mut bytes = [0u8; 4096];
            let count = socket.read(&mut bytes).unwrap_or(0);
            let request = String::from_utf8_lossy(&bytes[..count]);
            let (status, headers, body) = if request.starts_with("GET /redirect ") {
                (
                    "302 Found",
                    "Location: tauri://localhost/\r\n",
                    "blocked redirect",
                )
            } else if request.starts_with("GET /cross.gif ") {
                use base64::Engine;
                cross_log.lock().unwrap().push(request.clone().into_owned());
                let gif = base64::engine::general_purpose::STANDARD
                    .decode(GIF)
                    .unwrap();
                let mut response = format!("HTTP/1.1 200 OK\r\nContent-Type: image/gif\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", gif.len()).into_bytes();
                response.extend_from_slice(&gif);
                let _ = socket.write_all(&response);
                continue;
            } else if request.starts_with("GET /download ") {
                (
                    "200 OK",
                    "Content-Disposition: attachment; filename=probe.txt\r\n",
                    "must not download",
                )
            } else {
                ("200 OK", "", "<!doctype html><title>Probe page</title><h1>Probe heading</h1><input id='field'><input id='file' type='file'><a id='popup' href='/popup' target='_blank'>popup</a><a id='download' href='/download' download>download</a><script>window.probeCounter=0;setInterval(()=>window.probeCounter++,100)</script>")
            };
            let response = format!("HTTP/1.1 {status}\r\nContent-Type: text/html\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            let _ = socket.write_all(response.as_bytes());
        }
    });
    let state_has =
        |events: &Arc<Mutex<Vec<serde_json::Value>>>, key: &str, expected: serde_json::Value| {
            events
                .lock()
                .unwrap()
                .last()
                .is_some_and(|event| event["state"][key] == expected)
        };
    let last_state = |events: &Arc<Mutex<Vec<serde_json::Value>>>| {
        events
            .lock()
            .unwrap()
            .iter()
            .rev()
            .find(|event| event["type"] == "state")
            .map(|event| event["state"].clone())
    };
    let selections = |events: &Arc<Mutex<Vec<serde_json::Value>>>| {
        events
            .lock()
            .unwrap()
            .iter()
            .filter(|event| event["type"] == "selection")
            .cloned()
            .collect::<Vec<_>>()
    };
    let mtm = MainThreadMarker::new().unwrap();
    let application = NSApplication::sharedApplication(mtm);
    application.setActivationPolicy(NSApplicationActivationPolicy::Regular);
    application.finishLaunching();
    // Drive the real AppKit event loop, not only CFRunLoop timers: activation,
    // native focus and window-update notifications arrive as NSEvents.
    let pump = |until: &dyn Fn() -> bool| {
        let deadline = Instant::now() + Duration::from_secs(15);
        while !until() {
            assert!(
                Instant::now() < deadline,
                "native probe timeout; latest event: {:?}",
                events.lock().unwrap().last()
            );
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
            NSWindowStyleMask::Titled | NSWindowStyleMask::Resizable,
            NSBackingStoreType::Buffered,
            false,
        )
    };
    unsafe {
        window.setReleasedWhenClosed(false);
    }
    let config = unsafe { WKWebViewConfiguration::new(mtm) };
    unsafe {
        config.setWebsiteDataStore(&WKWebsiteDataStore::nonPersistentDataStore(mtm));
    }
    let main = unsafe { WKWebView::initWithFrame_configuration(mtm.alloc(), frame, &config) };
    window.contentView().unwrap().addSubview(&main);
    window.makeKeyAndOrderFront(None);
    application.activateIgnoringOtherApps(true);
    let eval = |view: &WKWebView, script: &str| unsafe {
        view.evaluateJavaScript_completionHandler(&NSString::from_str(script), None);
    };
    let read_js = |view: &WKWebView, script: &str| {
        let result = Arc::new(Mutex::new(None::<serde_json::Value>));
        let output = result.clone();
        let callback = block2::RcBlock::new(
            move |value: *mut objc2::runtime::AnyObject, error: *mut objc2_foundation::NSError| {
                assert!(error.is_null(), "native evaluation failed");
                let value = unsafe {
                    value
                        .as_ref()
                        .unwrap()
                        .downcast_ref::<NSString>()
                        .unwrap()
                        .to_string()
                };
                *output.lock().unwrap() = Some(serde_json::from_str(&value).unwrap());
            },
        );
        unsafe {
            view.evaluateJavaScript_completionHandler(
                &NSString::from_str(&format!("JSON.stringify({script})")),
                Some(&callback),
            );
        }
        pump(&|| result.lock().unwrap().is_some());
        let value = result.lock().unwrap().take().unwrap();
        value
    };
    let html_events = Arc::new(Mutex::new(Vec::<serde_json::Value>::new()));
    native::create_on_view(
        main.clone(),
        "com.crystal.design.browser-probe",
        vec![],
        native::CaptureConfig::default(),
        "html-preview".into(),
        None,
        channel(html_events.clone()),
    )
    .unwrap();
    let html = std::env::var("CRYSTAL_BROWSER_PREVIEW_HTML_FILE")
        .map(|path| std::fs::read_to_string(path).unwrap())
        .unwrap_or_else(|_| "<!doctype html><title>Frame preview</title><main style='width:320px;height:180px'>Frame from Crystal</main>".to_owned());
    native::load_html(
        "html-preview",
        BrowserHtmlDocument {
            html,
            title: "Frame preview".into(),
        },
    )
    .unwrap();
    native::update_view(
        "html-preview",
        BrowserRect {
            x: 400.,
            y: 40.,
            width: 400.,
            height: 560.,
            bottom_corner_radius: 0.,
        },
        true,
    )
    .unwrap();
    pump(&|| {
        state_has(&html_events, "previewTitle", "Frame preview".into())
            && state_has(&html_events, "loading", false.into())
            && html_events.lock().unwrap().last().is_some_and(|event| {
                event["state"]["title"]
                    .as_str()
                    .is_some_and(|title| !title.is_empty())
            })
    });
    let html_guest = {
        window
            .contentView()
            .unwrap()
            .subviews()
            .lastObject()
            .unwrap()
            .downcast::<WKWebView>()
            .unwrap()
    };
    assert_eq!(
        read_js(&html_guest, "typeof window.__TAURI_INTERNALS__"),
        "undefined"
    );
    assert_eq!(
        read_js(
            &html_guest,
            "Object.keys(window.webkit?.messageHandlers ?? {})"
        ),
        serde_json::json!([])
    );
    let content = read_js(&html_guest, "document.querySelector('main').textContent");
    assert!(!content.as_str().unwrap().is_empty());
    assert!(state_has(&html_events, "url", serde_json::Value::Null));
    native::action("html-preview", "reload").unwrap();
    pump(&|| {
        state_has(&html_events, "loading", false.into())
            && read_js(
                &html_guest,
                "document.querySelector('main')?.textContent ?? ''",
            ) == content
    });
    assert_eq!(
        read_js(&html_guest, "document.querySelector('main').textContent"),
        content
    );
    println!("PASS generated frame HTML renders and reloads in isolated split browser; no app IPC or external URL");
    eval(&html_guest, "location.href='tauri://localhost/'");
    pump(&|| {
        html_events.lock().unwrap().last().is_some_and(|event| {
            event["state"]["notice"]
                .as_str()
                .is_some_and(|value| value.contains("blocked"))
        })
    });
    assert_eq!(
        read_js(&html_guest, "document.querySelector('main').textContent"),
        content
    );
    println!("PASS generated frame keeps app URL navigation blocked");
    native::action("html-preview", "close").unwrap();
    if std::env::var_os("CRYSTAL_BROWSER_PROBE_HTML_ONLY").is_some() {
        native::shutdown();
        window.close();
        println!("PASS browser HTML probe complete");
        return;
    }
    unsafe {
        main.loadRequest(&NSURLRequest::requestWithURL(
            &NSURL::URLWithString(&NSString::from_str(&base)).unwrap(),
        ));
    }
    pump(&|| unsafe { !main.isLoading() && main.title().is_some() });
    eval(&main, "document.cookie='main_only=secret;path=/'");
    native::create_on_view(
        main.clone(),
        "com.crystal.design.browser-probe",
        vec![],
        // The asset origin is the probe's own loopback fixture; nothing else non-public.
        native::CaptureConfig {
            assets: asset_fetch::AssetPolicy::exempting(vec![asset_address, page_address]),
            ..Default::default()
        },
        "probe".into(),
        Some(base.clone()),
        channel(events.clone()),
    )
    .unwrap();
    native::update_view(
        "probe",
        BrowserRect {
            x: 400.,
            y: 40.,
            width: 400.,
            height: 560.,
            bottom_corner_radius: 0.,
        },
        true,
    )
    .unwrap();
    pump(&|| {
        state_has(&events, "title", "Probe page".into())
            && state_has(&events, "loading", false.into())
    });
    let guest = unsafe {
        window
            .contentView()
            .unwrap()
            .subviews()
            .lastObject()
            .unwrap()
            .downcast::<WKWebView>()
            .unwrap()
    };
    assert!(!read_js(&guest, "document.cookie")
        .as_str()
        .unwrap()
        .contains("main_only"));
    assert_eq!(
        read_js(&guest, "typeof window.__TAURI_INTERNALS__"),
        "undefined"
    );
    assert_eq!(
        read_js(&guest, "Object.keys(window.webkit?.messageHandlers ?? {})"),
        serde_json::json!([])
    );
    assert_ne!(
        Retained::as_ptr(&unsafe { guest.configuration().websiteDataStore() }),
        Retained::as_ptr(&unsafe { main.configuration().websiteDataStore() })
    );
    println!("PASS guest profile and no app IPC");
    // Capture bridge: the page world sees neither the bundle nor its handler.
    assert_eq!(
        read_js(&guest, "typeof window.__crystalWebCapture"),
        "undefined"
    );
    assert_eq!(
        read_js(
            &guest,
            "typeof window.webkit?.messageHandlers?.crystalCapture"
        ),
        "undefined"
    );
    let first_document = last_state(&events).unwrap()["documentId"].as_u64().unwrap();
    assert!(first_document > 0);
    assert_eq!(last_state(&events).unwrap()["picking"], false);
    native::set_picking("probe", true).unwrap();
    pump(&|| last_state(&events).is_some_and(|state| state["picking"] == true));
    // A page-world click crosses into the picker's capture-world listeners.
    eval(&guest, "document.querySelector('h1').click()");
    pump(&|| !selections(&events).is_empty());
    let picked = selections(&events);
    assert_eq!(picked.len(), 1, "one injected bundle reports one selection");
    assert_eq!(picked[0]["documentId"], first_document);
    let element: PickedElement = serde_json::from_value(picked[0]["selection"].clone()).unwrap();
    assert_eq!(element.tag, "h1");
    assert!(element.rect.width > 0. && element.rect.height > 0.);
    native::clear_selection("probe").unwrap();
    pump(&|| selections(&events).len() == 2);
    assert!(selections(&events)[1]["selection"].is_null());
    println!("PASS isolated capture world: picker selection reaches native with its document id");
    // The picker pill's actions: only the capture world can post them, and a
    // Copy empties the system pasteboard before the editor hears of it. The
    // pill sits in a closed shadow root no probe can click, so this posts the
    // exact message the pill posts, from the world the pill runs in.
    {
        use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};
        let actions = |events: &Arc<Mutex<Vec<serde_json::Value>>>| {
            events
                .lock()
                .unwrap()
                .iter()
                .filter(|event| event["type"] == "action")
                .cloned()
                .collect::<Vec<_>>()
        };
        let post_in_capture_world = |action: &str| unsafe {
            guest.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(&format!(
                    "window.webkit.messageHandlers.crystalCapture.postMessage({{type:'action',action:'{action}'}})"
                )),
                None,
                &capture::world(mtm),
                None,
            );
        };
        // The page world has no handler; trying to post from it must reach nobody.
        eval(
            &guest,
            "try { window.webkit?.messageHandlers?.crystalCapture?.postMessage({type:'action',action:'copy'}) } catch {}",
        );
        let pasteboard = NSPasteboard::generalPasteboard();
        // This writes the developer's real pasteboard. Only a plain-text string
        // is put back afterwards — other types on it (images, files, rich text)
        // are lost — and the guard restores it even if an assertion panics.
        struct RestorePasteboard(Option<Retained<NSString>>);
        impl Drop for RestorePasteboard {
            fn drop(&mut self) {
                let pasteboard = NSPasteboard::generalPasteboard();
                pasteboard.clearContents();
                if let Some(kept) = &self.0 {
                    unsafe { pasteboard.setString_forType(kept, NSPasteboardTypeString) };
                }
            }
        }
        let _restore = RestorePasteboard(unsafe { pasteboard.stringForType(NSPasteboardTypeString) });
        pasteboard.clearContents();
        assert!(unsafe {
            pasteboard.setString_forType(
                &NSString::from_str("probe: older external copy"),
                NSPasteboardTypeString,
            )
        });
        post_in_capture_world("insert");
        pump(&|| actions(&events).len() == 1);
        assert_eq!(
            actions(&events)[0],
            serde_json::json!({"type": "action", "documentId": first_document, "action": "insert"})
        );
        assert!(
            unsafe { pasteboard.stringForType(NSPasteboardTypeString) }.is_some(),
            "insert leaves the pasteboard alone"
        );
        post_in_capture_world("copy");
        pump(&|| actions(&events).len() == 2);
        assert_eq!(
            actions(&events)[1],
            serde_json::json!({"type": "action", "documentId": first_document, "action": "copy"})
        );
        assert!(
            unsafe { pasteboard.stringForType(NSPasteboardTypeString) }.is_none(),
            "copy empties the system pasteboard"
        );
        // A malformed action is refused; nothing more crosses.
        post_in_capture_world("clear");
        let settle = Instant::now() + Duration::from_millis(200);
        pump(&|| Instant::now() > settle);
        assert_eq!(
            actions(&events).len(),
            2,
            "the page world and `clear` post nothing"
        );
        // While the editor reports a capture running, a Copy that still reaches
        // native neither crosses nor touches the pasteboard.
        assert!(unsafe {
            pasteboard.setString_forType(
                &NSString::from_str("probe: older external copy"),
                NSPasteboardTypeString,
            )
        });
        native::set_picker_busy("probe", true).unwrap();
        post_in_capture_world("copy");
        let settle = Instant::now() + Duration::from_millis(200);
        pump(&|| Instant::now() > settle);
        assert_eq!(actions(&events).len(), 2, "no action crosses while busy");
        assert_eq!(
            unsafe { pasteboard.stringForType(NSPasteboardTypeString) }
                .map(|text| text.to_string())
                .as_deref(),
            Some("probe: older external copy"),
            "a busy copy leaves the pasteboard alone"
        );
        native::set_picker_busy("probe", false).unwrap();
        post_in_capture_world("copy");
        pump(&|| actions(&events).len() == 3);
    }
    println!(
        "PASS picker actions cross only from the capture world, and copy clears the pasteboard"
    );
    native::navigate("probe", &format!("{base}/second")).unwrap();
    pump(&|| {
        last_state(&events).is_some_and(|state| {
            state["documentId"].as_u64() == Some(first_document + 1)
                && state["picking"] == false
                && state["loading"] == false
        })
    });
    // The new document has its own, single bundle.
    native::set_picking("probe", true).unwrap();
    pump(&|| last_state(&events).is_some_and(|state| state["picking"] == true));
    eval(&guest, "document.querySelector('h1').click()");
    pump(&|| selections(&events).len() == 3);
    let settle = Instant::now() + Duration::from_millis(200);
    pump(&|| Instant::now() > settle);
    assert_eq!(selections(&events).len(), 3);
    assert_eq!(selections(&events)[2]["documentId"], first_document + 1);
    // Leave this document picking and come back to it: a page-cached restore
    // must not resurrect a picker native state reports as off.
    eval(&guest, "window.probeCachedDocument = true");
    native::navigate("probe", &base).unwrap();
    pump(&|| {
        last_state(&events).is_some_and(|state| {
            state["documentId"].as_u64() == Some(first_document + 2)
                && state["loading"] == false
                && state["title"] == "Probe page"
        })
    });
    native::action("probe", "back").unwrap();
    pump(&|| {
        last_state(&events).is_some_and(|state| {
            state["documentId"].as_u64() == Some(first_document + 3)
                && state["loading"] == false
                && state["url"] == format!("{base}/second")
        })
    });
    let restored = read_js(&guest, "window.probeCachedDocument === true") == true;
    eval(&guest, "document.querySelector('h1').click()");
    let settle = Instant::now() + Duration::from_millis(300);
    pump(&|| Instant::now() > settle);
    assert_eq!(last_state(&events).unwrap()["picking"], false);
    assert_eq!(
        selections(&events).len(),
        3,
        "a restored document's picker must be stopped"
    );
    println!("PASS back navigation leaves the picker off (page cache restore: {restored})");
    native::navigate("probe", &base).unwrap();
    pump(&|| {
        last_state(&events).is_some_and(|state| {
            state["documentId"].as_u64() == Some(first_document + 4)
                && state["loading"] == false
                && state["title"] == "Probe page"
        })
    });
    println!("PASS navigation commits a new document id and resets picking");
    // Capture: the bundle's own JSON comes back; an image the page cannot read
    // (cross-origin, no CORS) is fetched natively with the guest's cookie, and a
    // canvas is snapshotted from the visible viewport.
    let capture_now = |document_id: u64| {
        let result = std::rc::Rc::new(std::cell::RefCell::new(None::<Result<String, String>>));
        let output = result.clone();
        native::start_capture("probe", "page", document_id, move |value| {
            *output.borrow_mut() = Some(value);
        })
        .map(|()| result)
    };
    let await_capture =
        |result: std::rc::Rc<std::cell::RefCell<Option<Result<String, String>>>>| {
            pump(&|| result.borrow().is_some());
            let value = result.borrow_mut().take().unwrap();
            value
        };
    native::navigate("probe", &format!("{asset_origin}/login")).unwrap();
    pump(&|| {
        state_has(&events, "title", "Signed in".into())
            && state_has(&events, "loading", false.into())
    });
    native::navigate("probe", &format!("{asset_origin}/capture")).unwrap();
    pump(&|| {
        state_has(&events, "title", "Capture probe".into())
            && state_has(&events, "loading", false.into())
    });
    let doc = last_state(&events).unwrap()["documentId"].as_u64().unwrap();
    assert_eq!(
        native::start_capture("probe", "frame", doc, |_| {}).unwrap_err(),
        "invalid-target"
    );
    assert_eq!(
        capture_now(doc + 7).err().as_deref(),
        Some("stale-document")
    );
    asset_requests.lock().unwrap().clear();
    cross_requests.lock().unwrap().clear();
    let json = await_capture(capture_now(doc).unwrap()).unwrap();
    let response: serde_json::Value = serde_json::from_str(&json).unwrap();
    assert_eq!(response["ok"], true, "{json:.400}");
    assert!(json.contains("Probe"));
    assert_eq!(response["unresolvedAssets"], 0, "{json:.400}");
    let data_urls: Vec<String> = response["layerTree"]["assets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|asset| asset["dataUrl"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(
        data_urls.len(),
        3,
        "two fetched images and one canvas snapshot: {json:.400}"
    );
    let gif_url = format!("data:image/gif;base64,{GIF}");
    assert_eq!(
        data_urls.iter().filter(|url| **url == gif_url).count(),
        2,
        "both images fetched natively"
    );
    let native = |requests: &Arc<Mutex<Vec<String>>>, path: &str| {
        requests
            .lock()
            .unwrap()
            .iter()
            .find(|request| {
                request.starts_with(&format!("GET {path} "))
                    && request
                        .to_ascii_lowercase()
                        .contains("\r\naccept: image/*\r\n")
            })
            .map(|request| request.to_ascii_lowercase())
            .expect("the native fetch reached its origin")
    };
    let same = native(&asset_requests, "/same.gif");
    assert!(same.contains("\r\ncookie: session=1\r\n"), "{same}");
    assert!(
        same.contains("safari/605.1.15"),
        "the guest's user agent: {same}"
    );
    let cross = native(&cross_requests, "/cross.gif");
    assert!(
        !cross.contains("\r\ncookie:"),
        "a Lax cookie stays off a cross-origin asset: {cross}"
    );
    let png = data_urls
        .iter()
        .find(|url| url.starts_with("data:image/png;base64,"))
        .expect("canvas snapshot");
    eval(&guest, &format!("(()=>{{const i=new Image();i.onload=()=>{{const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const x=c.getContext('2d');x.drawImage(i,0,0);const t=x.getImageData(i.width>>1,2,1,1).data,b=x.getImageData(i.width>>1,i.height-3,1,1).data;document.title='px:'+[t[0],t[2],b[0],b[2],i.width,i.height].join(',')}};i.src={}}})()", serde_json::Value::String(png.clone())));
    pump(&|| {
        last_state(&events).is_some_and(|state| {
            state["title"]
                .as_str()
                .is_some_and(|title| title.starts_with("px:"))
        })
    });
    let pixels: Vec<u32> = last_state(&events).unwrap()["title"].as_str().unwrap()[3..]
        .split(',')
        .map(|value| value.parse().unwrap())
        .collect();
    assert!(
        pixels[0] > 200 && pixels[1] < 60,
        "snapshot top is the red half: {pixels:?}"
    );
    assert!(
        pixels[2] < 60 && pixels[3] > 200,
        "snapshot bottom is the blue half: {pixels:?}"
    );
    assert!(
        pixels[4] >= 60 && pixels[5] >= 40,
        "snapshot covers the canvas: {pixels:?}"
    );
    println!(
        "PASS capture JSON; native image fetch sends the Lax cookie same-origin only; canvas snapshot {}x{} upright",
        pixels[4], pixels[5]
    );
    native::navigate("probe", &format!("{asset_origin}/slow-capture")).unwrap();
    pump(&|| {
        state_has(&events, "title", "Capture probe".into())
            && state_has(&events, "loading", false.into())
    });
    let doc = last_state(&events).unwrap()["documentId"].as_u64().unwrap();
    let pending = capture_now(doc).unwrap();
    let settle = Instant::now() + Duration::from_millis(400);
    pump(&|| Instant::now() > settle);
    assert!(
        pending.borrow().is_none(),
        "the slow asset holds the capture open"
    );
    native::navigate("probe", &base).unwrap();
    assert_eq!(await_capture(pending).unwrap_err(), "stale-document");
    pump(&|| {
        state_has(&events, "title", "Probe page".into())
            && state_has(&events, "loading", false.into())
    });
    // A later capture on the new document still works: no capture state leaked.
    let doc = last_state(&events).unwrap()["documentId"].as_u64().unwrap();
    let json = await_capture(capture_now(doc).unwrap()).unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&json).unwrap()["ok"],
        true
    );
    println!("PASS stale document refused before and after a capture");
    // A capture that does not answer in time is over for the native side too:
    // it answers `capture-timeout` and no longer gets bytes or pixels.
    let timeout_events = Arc::new(Mutex::new(Vec::new()));
    native::create_on_view(
        main.clone(),
        "com.crystal.design.browser-probe",
        vec![],
        native::CaptureConfig {
            assets: asset_fetch::AssetPolicy::exempting(vec![asset_address]),
            timeout: Duration::from_millis(500),
        },
        "capture-timeout".into(),
        Some(format!("{asset_origin}/slow-capture")),
        channel(timeout_events.clone()),
    )
    .unwrap();
    pump(&|| {
        state_has(&timeout_events, "title", "Capture probe".into())
            && state_has(&timeout_events, "loading", false.into())
    });
    let doc = last_state(&timeout_events).unwrap()["documentId"]
        .as_u64()
        .unwrap();
    let started = Instant::now();
    let result = std::rc::Rc::new(std::cell::RefCell::new(None::<Result<String, String>>));
    let output = result.clone();
    native::start_capture("capture-timeout", "page", doc, move |value| {
        *output.borrow_mut() = Some(value);
    })
    .unwrap();
    assert!(native::capturing("capture-timeout").unwrap());
    assert_eq!(await_capture(result).unwrap_err(), "capture-timeout");
    let elapsed = started.elapsed();
    assert!(
        elapsed < Duration::from_millis(1500),
        "answered at the guest's timeout, not the slow asset's: {elapsed:?}"
    );
    assert!(!native::capturing("capture-timeout").unwrap());
    native::action("capture-timeout", "close").unwrap();
    println!("PASS capture timeout answers and stops serving the abandoned capture ({elapsed:?})");
    // Hidden capture sessions: an off-screen view on the SAME profile, so the
    // login the visible browser made above carries over; closures run in the
    // isolated capture world; the session closes on request, on idle, and
    // refuses a third concurrent open.
    {
        use capture_session::{OpenRequest, SessionConfig};
        type Answer = std::rc::Rc<std::cell::RefCell<Option<Result<String, String>>>>;
        let call = |start: &dyn Fn(capture_session::Done) -> Result<(), String>| -> Result<String, String> {
            let answer: Answer = Default::default();
            let output = answer.clone();
            start(Box::new(move |value| *output.borrow_mut() = Some(value)))?;
            pump(&|| answer.borrow().is_some());
            let value = answer.borrow_mut().take().unwrap();
            value
        };
        let config = |idle: Duration| SessionConfig {
            assets: asset_fetch::AssetPolicy::exempting(vec![asset_address]),
            idle,
            load_timeout: Duration::from_secs(10),
            call_timeout: Duration::from_secs(10),
        };
        let open_with = |path: &str, config: SessionConfig| {
            call(&|done| {
                capture_session::open(
                    "com.crystal.design.browser-probe",
                    vec![],
                    config.clone(),
                    OpenRequest {
                        url: format!("{asset_origin}{path}"),
                        width: 1440,
                        height: 900,
                        pixel_ratio: 2.,
                    },
                    done,
                )
            })
        };
        let open = |path: &str, idle: Duration| open_with(path, config(idle));
        let evaluate = |id: &str, source: &str, arg: &str, timeout_ms: u32| {
            call(&|done| capture_session::evaluate(id, source, arg.to_owned(), timeout_ms, done))
        };
        let key_before = application.keyWindow().map(|window| Retained::as_ptr(&window));
        assert_eq!(
            call(&|done| capture_session::open(
                "com.crystal.design.browser-probe",
                vec![],
                config(Duration::from_secs(60)),
                OpenRequest { url: "tauri://localhost/".into(), width: 1440, height: 900, pixel_ratio: 1. },
                done,
            ))
            .unwrap_err(),
            "invalid-url"
        );
        let id = open("/session-page", Duration::from_secs(60)).unwrap();
        assert_eq!(capture_session::open_count(), 1);
        assert_eq!(
            application.keyWindow().map(|window| Retained::as_ptr(&window)),
            key_before,
            "a session never takes the key window"
        );
        assert_eq!(evaluate(&id, "(arg) => arg.a + 1", r#"{"a":41}"#, 2000).unwrap(), "42");
        assert_eq!(evaluate(&id, "() => undefined", "null", 2000).unwrap(), "null");
        let page: serde_json::Value = serde_json::from_str(&evaluate(
            &id,
            "async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve())); return { visibility: document.visibilityState, dpr: devicePixelRatio, width: innerWidth, height: innerHeight, title: document.title, pageGlobal: typeof window.pageSecret, bundle: typeof globalThis.__crystalWebCapture, handlers: Object.keys(window.webkit?.messageHandlers ?? {}) }; }",
            "null",
            5000,
        ).unwrap()).unwrap();
        assert_eq!(page["visibility"], "visible", "{page}");
        assert_eq!((page["width"].as_u64(), page["height"].as_u64()), (Some(1440), Some(900)), "{page}");
        assert_eq!(page["title"], "Session page", "the page's DOM: {page}");
        assert_eq!(page["pageGlobal"], "undefined", "page globals stay in the page world: {page}");
        assert_eq!(page["bundle"], "undefined", "no bundle is injected: {page}");
        assert_eq!(page["handlers"], serde_json::json!([]), "no message handler: {page}");
        let dpr = page["dpr"].as_f64().unwrap();
        assert_eq!(dpr, 2., "the requested pixel ratio, whatever the screen's: {page}");
        println!("PASS hidden session opens 1440x900 on the shared profile; visible to WebKit (rAF runs); isolated world; devicePixelRatio {dpr} for a requested 2");
        // An invisible page cannot reach the user: no popup, permissions denied.
        assert_eq!(evaluate(&id, "() => window.open('/session-page') === null", "null", 2000).unwrap(), "true");
        assert_eq!(
            evaluate(&id, "() => new Promise((resolve) => navigator.geolocation.getCurrentPosition(() => resolve('granted'), (error) => resolve('geo:' + error.code)))", "null", 5000).unwrap(),
            "\"geo:1\""
        );
        let media = evaluate(&id, "async () => { if (!navigator.mediaDevices) return 'unavailable'; try { await navigator.mediaDevices.getUserMedia({ audio: true }); return 'granted'; } catch (error) { return error.name; } }", "null", 5000).unwrap();
        assert_ne!(media, "\"granted\"");
        println!("PASS hidden session denies popups, location and media ({media}) without a prompt");
        let revealed = evaluate(
            &id,
            "async () => { scrollTo(0, document.documentElement.scrollHeight); for (let i = 0; i < 60; i++) { if (document.getElementById('lazy').textContent === 'revealed') return true; await new Promise((resolve) => setTimeout(resolve, 50)); } return false; }",
            "null",
            5000,
        )
        .unwrap();
        assert_eq!(revealed, "true", "the lazy section is revealed on scroll");
        let failed = evaluate(&id, "() => { throw new Error('boom'); }", "null", 2000).unwrap_err();
        assert!(failed.starts_with("evaluate-failed:") && failed.contains("boom"), "{failed}");
        let started = Instant::now();
        assert_eq!(evaluate(&id, "() => new Promise(() => {})", "null", 300).unwrap_err(), "evaluate-timeout");
        assert!(started.elapsed() < Duration::from_millis(1500));
        assert_eq!(evaluate(&id, "() => 1", "null", 0).unwrap_err(), "invalid-timeout");
        println!("PASS evaluate answers JSON, a page exception, a timeout; lazy content revealed on scroll");
        // Pixels: decode the PNG natively and read its size and colours.
        let decode = |url: &str| {
            use base64::Engine;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(url.strip_prefix("data:image/png;base64,").expect("a PNG data URL"))
                .unwrap();
            let data = objc2_foundation::NSData::with_bytes(&bytes);
            let bitmap = objc2_app_kit::NSBitmapImageRep::imageRepWithData(&data).unwrap();
            let (width, height) = (bitmap.pixelsWide(), bitmap.pixelsHigh());
            let pixel = |x: isize, y: isize| {
                let color = bitmap.colorAtX_y(x, y).unwrap();
                let rgb = |c: f64| (c * 255.).round() as u32;
                (rgb(color.redComponent()), rgb(color.greenComponent()), rgb(color.blueComponent()))
            };
            (width, height, pixel(width / 2, height / 2))
        };
        let snapshot = |rect: DocumentRect| call(&|done| capture_session::snapshot(&id, rect, done));
        let top = snapshot(DocumentRect { x: 0., y: 0., width: 200., height: 100. }).unwrap();
        let (width, height, centre) = decode(&top);
        assert!(centre.0 > 200 && centre.1 < 60 && centre.2 < 60, "the red block: {centre:?}");
        assert_eq!((width, height), ((200. * dpr) as isize, (100. * dpr) as isize), "device pixels");
        let lazy: DocumentRect = serde_json::from_str(&evaluate(
            &id,
            "() => { const r = document.getElementById('lazy').getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; }",
            "null",
            2000,
        ).unwrap()).unwrap();
        let below = snapshot(lazy).unwrap();
        let (_, _, centre) = decode(&below);
        assert!(centre.1 > 120 && centre.0 < 60 && centre.2 < 60, "the revealed (green) section after scrolling to it: {centre:?}");
        assert_eq!(snapshot(DocumentRect { x: 0., y: 0., width: 300., height: 2000. }).unwrap(), "", "taller than the viewport");
        assert_eq!(snapshot(DocumentRect { x: 0., y: 0., width: 0., height: 10. }).unwrap(), "");
        println!("PASS snapshot {width}x{height} device px of a document rect, scrolled into view; unavailable answers empty");
        let fetch = |path: &str, kind| call(&|done| capture_session::fetch(&id, &format!("{asset_origin}{path}"), kind, done));
        use asset_fetch::FetchKind;
        asset_requests.lock().unwrap().clear();
        let font = fetch("/probe.woff2", FetchKind::parse("font").unwrap()).unwrap();
        assert!(font.starts_with("data:font/woff2;base64,"), "{font:.80}");
        assert_eq!(fetch("/probe.woff2", FetchKind::Image).unwrap(), "", "a font is not an image");
        assert_eq!(fetch("/gated.gif", FetchKind::Image).unwrap(), format!("data:image/gif;base64,{GIF}"));
        let gated = asset_requests.lock().unwrap().iter().find(|r| r.starts_with("GET /gated.gif ")).unwrap().to_ascii_lowercase();
        assert!(gated.contains("\r\ncookie: session=1\r\n"), "the visible browser's login: {gated}");
        assert!(gated.contains("safari/605.1.15"), "the page's user agent: {gated}");
        assert!(fetch("/probe.css", FetchKind::Stylesheet).unwrap().starts_with("data:text/css;base64,"));
        assert_eq!(fetch("/missing", FetchKind::Stylesheet).unwrap(), "");
        assert_eq!(call(&|done| capture_session::fetch(&id, "http://10.0.0.1/a.png", FetchKind::Image, done)).unwrap(), "");
        println!("PASS fetch per kind with the shared profile's login cookie and the page's user agent");
        assert_eq!(open("/missing", Duration::from_secs(60)).unwrap_err(), "navigation-failed:404");
        assert_eq!(capture_session::open_count(), 1, "a failed open has released its slot when it answers");
        let second = open("/session-page", Duration::from_secs(60)).unwrap();
        assert_eq!(open("/session-page", Duration::from_secs(60)).unwrap_err(), "capture-session-limit");
        capture_session::close(&second);
        assert_eq!(capture_session::open_count(), 1);
        println!("PASS a third concurrent session is refused; an HTTP error fails the open");
        // A call in flight when its session closes answers at once.
        let answer: Answer = Default::default();
        let output = answer.clone();
        capture_session::evaluate(&id, "() => new Promise(() => {})", "null".into(), 10_000, Box::new(move |value| *output.borrow_mut() = Some(value))).unwrap();
        capture_session::close(&id);
        assert_eq!(answer.borrow_mut().take().unwrap().unwrap_err(), "capture-session-closed");
        assert_eq!(evaluate(&id, "() => 1", "null", 2000).unwrap_err(), "capture-session-closed");
        capture_session::close(&id);
        assert_eq!(evaluate("probe", "() => 1", "null", 2000).unwrap_err(), "capture-session-closed", "a browser guest is not a capture session");
        assert_eq!(capture_session::open_count(), 0);
        println!("PASS close is idempotent, answers calls in flight, and refuses non-session ids");
        // No WebKit or network callback can hold a call (and the slot) forever.
        let slow = open_with("/session-page", SessionConfig { call_timeout: Duration::from_millis(300), ..config(Duration::from_secs(60)) }).unwrap();
        let started = Instant::now();
        assert_eq!(call(&|done| capture_session::fetch(&slow, &format!("{asset_origin}/slow.gif"), FetchKind::Image, done)).unwrap(), "");
        let elapsed = started.elapsed();
        assert!(elapsed >= Duration::from_millis(250) && elapsed < Duration::from_millis(1500), "answered at the call deadline, not the 2 s asset: {elapsed:?}");
        capture_session::close(&slow);
        let instant = open_with("/session-page", SessionConfig { call_timeout: Duration::from_nanos(1), ..config(Duration::from_secs(60)) }).unwrap();
        assert_eq!(call(&|done| capture_session::snapshot(&instant, DocumentRect { x: 0., y: 0., width: 200., height: 100. }, done)).unwrap(), "");
        capture_session::close(&instant);
        assert_eq!(capture_session::open_count(), 0);
        println!("PASS snapshot and fetch answer unavailable at the call deadline ({elapsed:?})");
        let idle = open("/session-page", Duration::from_millis(400)).unwrap();
        assert_eq!(evaluate(&idle, "() => 7", "null", 2000).unwrap(), "7");
        let started = Instant::now();
        pump(&|| capture_session::open_count() == 0);
        assert!(started.elapsed() >= Duration::from_millis(300), "{:?}", started.elapsed());
        assert_eq!(evaluate(&idle, "() => 7", "null", 2000).unwrap_err(), "capture-session-closed");
        println!("PASS an idle session closes itself after {:?}", started.elapsed());
        capture_session::shutdown();
    }
    eval(
        &guest,
        "history.pushState({},'', '/spa#hash');document.title='SPA title'",
    );
    pump(&|| {
        state_has(&events, "title", "SPA title".into())
            && state_has(&events, "url", format!("{base}/spa#hash").into())
            && state_has(&events, "canGoBack", true.into())
    });
    native::action("probe", "back").unwrap();
    pump(&|| {
        state_has(&events, "url", format!("{base}/").into())
            && state_has(&events, "canGoForward", true.into())
    });
    native::action("probe", "forward").unwrap();
    pump(&|| state_has(&events, "url", format!("{base}/spa#hash").into()));
    println!("PASS native SPA/history/title state");
    let counter = read_js(&guest, "window.probeCounter").as_u64().unwrap();
    native::update_view(
        "probe",
        BrowserRect {
            x: 0.,
            y: 0.,
            width: 0.,
            height: 0.,
            bottom_corner_radius: 0.,
        },
        false,
    )
    .unwrap();
    let hidden_until = Instant::now() + Duration::from_millis(450);
    pump(&|| Instant::now() > hidden_until);
    assert!(guest.isHidden());
    assert!(guest.frame().size.width > 0.);
    native::update_view(
        "probe",
        BrowserRect {
            x: 0.,
            y: 40.,
            width: 800.,
            height: 560.,
            bottom_corner_radius: 0.,
        },
        true,
    )
    .unwrap();
    assert!(read_js(&guest, "window.probeCounter").as_u64().unwrap() > counter);
    println!("PASS hidden guest retained without reload; nonzero native frame");
    let mut timings = Vec::new();
    for index in 0..600 {
        let before = Instant::now();
        native::update_view(
            "probe",
            BrowserRect {
                x: 400.,
                y: 40.,
                width: 400. + (index % 23) as f64,
                height: 560.,
                bottom_corner_radius: 0.,
            },
            true,
        )
        .unwrap();
        timings.push(before.elapsed().as_secs_f64() * 1000.);
    }
    native::update_view(
        "probe",
        BrowserRect {
            x: 400.,
            y: 40.,
            width: 400.,
            height: 560.,
            bottom_corner_radius: 0.,
        },
        true,
    )
    .unwrap();
    assert_eq!(
        guest.frame(),
        CGRect::new(CGPoint::new(400., 0.), CGSize::new(400., 560.))
    );
    timings.sort_by(f64::total_cmp);
    println!("PASS rapid native resize final rect; per-host-call ms p50={:.4} p95={:.4} max={:.4}; scale={}; 600 updates, standalone guest only",timings[300],timings[570],timings[599],window.backingScaleFactor());
    window.makeKeyWindow();
    println!(
        "focus preflight: appActive={} keyWindow={} guestWindow={} guestHidden={}",
        application.isActive(),
        window.isKeyWindow(),
        guest.window().is_some(),
        guest.isHidden()
    );
    if application.isActive() && window.isKeyWindow() {
        native::action("probe", "focus").unwrap();
        println!(
            "focus firstResponder={:?} latestState={:?}",
            window.firstResponder().map(|responder| responder
                .class()
                .name()
                .to_string_lossy()
                .into_owned()),
            events.lock().unwrap().last()
        );
        pump(&|| state_has(&events, "focused", true.into()));
        window.makeFirstResponder(Some(&main));
        window.update();
        pump(&|| state_has(&events, "focused", false.into()));
        println!("PASS native firstResponder focus transition");
        native::action("probe", "focus").unwrap();
        let cmd_l = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
        NSEventType::KeyDown, CGPoint::new(0.,0.), NSEventModifierFlags::Command, 0., window.windowNumber(), None,
        &NSString::from_str("l"), &NSString::from_str("l"), false, 37).unwrap();
        assert!(guest.performKeyEquivalent(&cmd_l));
        assert!(events
            .lock()
            .unwrap()
            .iter()
            .any(|event| event["type"] == "focus-address"));
        assert!(
        window
            .firstResponder()
            .and_then(|view| view.downcast::<NSView>().ok())
            .is_some_and(|view| view.isDescendantOf(&main)),
        "Cmd+L must transfer the actual native responder to main before its trusted UI callback"
    );
        eval(&main, "document.getElementById('field').focus()");
        pump(&|| read_js(&main, "document.activeElement.id") == "field");
        assert!(window
            .firstResponder()
            .and_then(|view| view.downcast::<NSView>().ok())
            .is_some_and(|view| view.isDescendantOf(&main)));
        println!("PASS Cmd+L native main responder and trusted DOM address focus");
        // With the page holding keyboard focus the editor never sees ⇧⌘C, so
        // the guest toggles the picker itself, both ways.
        native::action("probe", "focus").unwrap();
        pump(&|| state_has(&events, "focused", true.into()));
        let shift_cmd_c = || NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
            NSEventType::KeyDown, CGPoint::new(0.,0.), NSEventModifierFlags::Command | NSEventModifierFlags::Shift, 0., window.windowNumber(), None,
            &NSString::from_str("C"), &NSString::from_str("C"), false, 8).unwrap();
        let picking_before = last_state(&events).unwrap()["picking"] == true;
        assert!(guest.performKeyEquivalent(&shift_cmd_c()));
        pump(&|| last_state(&events).is_some_and(|state| (state["picking"] == true) != picking_before));
        assert!(guest.performKeyEquivalent(&shift_cmd_c()));
        pump(&|| last_state(&events).is_some_and(|state| (state["picking"] == true) == picking_before));
        println!("PASS Shift+Cmd+C toggles the picker while the page holds focus");
    } else {
        println!("UNAVAILABLE current AppKit activation: native focus/Cmd+L qualification pending; no GUI automation attempted");
    }
    eval(&guest, "document.getElementById('popup').click()");
    pump(&|| {
        events
            .lock()
            .unwrap()
            .iter()
            .any(|event| event["type"] == "open-url")
    });
    println!("PASS popup routed to trusted owner");
    native::navigate("probe", &format!("{base}/redirect")).unwrap();
    pump(&|| {
        events.lock().unwrap().iter().any(|event| {
            event["state"]["notice"]
                .as_str()
                .is_some_and(|notice| notice.contains("blocked"))
        })
    });
    for incomplete in [
        "http:example.com",
        "https:/example.com",
        "//example.com",
        "example.com",
    ] {
        assert!(native::navigate("probe", incomplete).is_err());
    }
    assert!(native::navigate("probe", "file:///etc/passwd").is_err());
    assert!(native::navigate("probe", "tauri://localhost/").is_err());
    assert!(native::navigate("probe", "crystal-auth://callback").is_err());
    println!("PASS privileged/external/file navigation denied");
    native::navigate("probe", &format!("{base}/download")).unwrap();
    pump(&|| {
        state_has(
            &events,
            "notice",
            "Downloads are unavailable in this browser.".into(),
        )
    });
    println!("PASS attachment download denied with notice");
    native::navigate("probe", &base).unwrap();
    pump(&|| {
        state_has(&events, "loading", false.into())
            && state_has(&events, "notice", serde_json::Value::Null)
    });
    // WebKit leaves `navigator.mediaDevices` undefined for a host process that
    // declares no camera/microphone usage; the request cannot be made at all.
    if read_js(&guest, "typeof navigator.mediaDevices") == "undefined" {
        println!("UNAVAILABLE system WK media capture API on this host");
    } else {
        eval(&guest,"navigator.mediaDevices.getUserMedia({audio:true}).then(()=>document.title='UNEXPECTED grant',e=>document.title='media:'+e.name)");
        pump(&|| state_has(&events, "title", "media:NotAllowedError".into()));
        assert!(state_has(
            &events,
            "notice",
            "Camera and microphone access are unavailable in this browser.".into()
        ));
        println!("PASS actual media permission denied by guest delegate");
    }
    eval(&guest, "navigator.geolocation.getCurrentPosition(()=>document.title='UNEXPECTED location grant',e=>document.title='geo:'+e.code)");
    pump(&|| state_has(&events, "title", "geo:1".into()));
    assert!(state_has(
        &events,
        "notice",
        "Location access is unavailable in this browser.".into()
    ));
    println!("PASS actual geolocation request denied by guest SPI delegate");
    eval(&guest, "document.getElementById('file').click()");
    pump(&|| {
        state_has(
            &events,
            "notice",
            "File uploads are unavailable in this browser.".into(),
        )
    });
    println!("PASS actual upload panel cancelled with notice");
    if read_js(&guest, "typeof Notification") == "undefined" {
        println!("UNAVAILABLE system WK Notification API on this host");
    } else {
        eval(&guest,"Notification.requestPermission().then(permission=>document.title='notification:'+permission)");
        pump(&|| state_has(&events, "title", "notification:denied".into()));
        println!(
            "PASS notification API denied; delegate notice={:?}",
            events.lock().unwrap().last().unwrap()["state"]["notice"]
        );
    }
    let socket = TcpListener::bind("127.0.0.1:0").unwrap();
    let failing_url = format!("http://{}/failure", socket.local_addr().unwrap());
    drop(socket);
    native::navigate("probe", &failing_url).unwrap();
    pump(&|| {
        events
            .lock()
            .unwrap()
            .last()
            .is_some_and(|event| event["state"]["error"].is_string())
    });
    assert_eq!(
        events.lock().unwrap().last().unwrap()["state"]["errorUrl"],
        failing_url
    );
    println!("PASS network error and authoritative retry target");
    native::action("probe", "close").unwrap();
    native::action("probe", "close").unwrap();
    assert!(unsafe { guest.superview() }.is_none());
    let count = events.lock().unwrap().len();
    let deadline = Instant::now() + Duration::from_millis(200);
    pump(&|| Instant::now() > deadline);
    assert_eq!(events.lock().unwrap().len(), count);
    println!("PASS idempotent close and no late state");
    if let Ok(url) = std::env::var("CRYSTAL_BROWSER_PROBE_URL") {
        let fixture_events = Arc::new(Mutex::new(Vec::new()));
        native::create_on_view(
            main.clone(),
            "com.crystal.design.browser-probe",
            vec![],
            native::CaptureConfig::default(),
            "fixture".into(),
            Some(url.clone()),
            channel(fixture_events.clone()),
        )
        .unwrap();
        native::update_view(
            "fixture",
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
        pump(&|| {
            state_has(&fixture_events, "loading", false.into())
                && state_has(&fixture_events, "title", "Crystal browser probe".into())
        });
        let fixture = window
            .contentView()
            .unwrap()
            .subviews()
            .lastObject()
            .unwrap()
            .downcast::<WKWebView>()
            .unwrap();
        pump(&|| {
            read_js(
                &fixture,
                "Boolean(document.querySelector('button') && document.querySelector('video'))",
            ) == true
        });
        eval(&fixture,"document.querySelector('button').click();Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='SPA route').click()");
        pump(&|| state_has(&fixture_events, "title", "SPA route title".into()));
        assert!(read_js(&fixture, "document.body.textContent")
            .as_str()
            .unwrap()
            .contains("Increment 1"));
        assert!(read_js(&fixture, "location.href")
            .as_str()
            .unwrap()
            .ends_with("/spa-route"));
        println!("PASS real React/Vite localhost module, counter and native SPA state");
        eval(&fixture,"const video=document.querySelector('video');video.muted=true;video.play().then(()=>document.title='Probe video playing',error=>document.title='Probe video denied:'+error.name)");
        pump(&|| {
            fixture_events.lock().unwrap().last().is_some_and(|event| {
                event["state"]["title"]
                    .as_str()
                    .is_some_and(|title| title.starts_with("Probe video "))
            })
        });
        if state_has(&fixture_events, "title", "Probe video playing".into()) {
            pump(&|| {
                read_js(&fixture, "document.querySelector('video').currentTime")
                    .as_f64()
                    .is_some_and(|value| value > 0.1)
            });
            println!("PASS real local MP4 playback advancing in system WKWebView");
        } else {
            println!(
                "UNAVAILABLE scripted video playback: {:?}",
                fixture_events.lock().unwrap().last()
            );
        }
        if std::env::var_os("CRYSTAL_BROWSER_PROBE_WAIT_HMR").is_some() {
            assert!(
                read_js(&fixture, "document.body.textContent")
                    .as_str()
                    .unwrap()
                    .contains("HMR version A"),
                "The HMR probe requires initial fixture version A before its A-to-B transition"
            );
            println!("READY HMR counter=1; waiting for fixture version B");
            pump(&|| {
                read_js(&fixture, "document.body.textContent")
                    .as_str()
                    .unwrap()
                    .contains("HMR version B")
            });
            assert!(read_js(&fixture, "document.body.textContent")
                .as_str()
                .unwrap()
                .contains("Increment 1"));
            println!("PASS real Vite HMR updated module and preserved React counter");
        }
        native::action("fixture", "close").unwrap();
    }
    native::shutdown();
    window.close();
    println!("PASS browser native probe complete");
}
#[cfg(not(target_os = "macos"))]
fn main() {
    panic!("This probe requires macOS WKWebView");
}
