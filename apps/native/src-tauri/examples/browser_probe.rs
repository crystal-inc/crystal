//! Real system WKWebView integration probe for the hidden page capture
//! sessions. No mock engine or UI snapshots.
//! Run with `cargo run --example browser_probe` on macOS with a GUI session.
// Includes the real capture modules but drives only part of them.
#![allow(dead_code)]
#[cfg(target_os = "macos")]
#[path = "../src/tls_provider.rs"]
mod tls_provider;
#[cfg(target_os = "macos")]
#[path = "../src/browser/types.rs"]
mod types;
#[cfg(target_os = "macos")]
use types::DocumentRect;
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
#[path = "../src/browser/profile.rs"]
mod profile;
#[cfg(target_os = "macos")]
#[path = "../src/browser/public_address.rs"]
mod public_address;

#[cfg(target_os = "macos")]
fn main() {
    use objc2::{rc::Retained, MainThreadMarker};
    use objc2_app_kit::{
        NSApplication, NSApplicationActivationPolicy, NSBackingStoreType, NSEventMask, NSWindow,
        NSWindowStyleMask,
    };
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_foundation::{NSDate, NSDefaultRunLoopMode};
    use std::{
        io::{Read, Write},
        net::TcpListener,
        sync::{Arc, Mutex},
        time::{Duration, Instant},
    };
    // The capture profile persists on disk (macOS 14+), so a login cookie from
    // an earlier run would still be there. Each run signs in with its own value.
    let login = format!(
        "{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    // The asset origin: its login cookie (no SameSite attribute, so Lax) and
    // the pages and assets the hidden capture sessions read.
    let assets = TcpListener::bind("127.0.0.1:0").unwrap();
    let asset_address = assets.local_addr().unwrap();
    let asset_origin = format!("http://{asset_address}");
    let asset_requests = Arc::new(Mutex::new(Vec::<String>::new()));
    const GIF: &str = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    {
        let asset_requests = asset_requests.clone();
        let login = login.clone();
        std::thread::spawn(move || {
            for request in assets.incoming() {
                let mut socket = request.unwrap();
                let asset_requests = asset_requests.clone();
                let login = login.clone();
                std::thread::spawn(move || {
                    use base64::Engine;
                    let mut bytes = [0u8; 4096];
                    let count = socket.read(&mut bytes).unwrap_or(0);
                    let request = String::from_utf8_lossy(&bytes[..count]).into_owned();
                    asset_requests.lock().unwrap().push(request.clone());
                    let lower = request.to_ascii_lowercase();
                    let signed_in = lower.lines().any(|line| {
                        line.starts_with("cookie:") && line.contains(&format!("session={login}"))
                    });
                    let gif = base64::engine::general_purpose::STANDARD
                        .decode(GIF)
                        .unwrap();
                    let (head, body): (String, Vec<u8>) = if request.starts_with("GET /login ") {
                        (format!("200 OK\r\nSet-Cookie: session={login}; Path=/; Max-Age=3600; HttpOnly\r\nContent-Type: text/html"), b"<title>Signed in</title>".to_vec())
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
                    } else if request.starts_with("GET /scroll-scene ") {
                        // A transparent page whose content changes with scroll, the
                        // way a scroll-driven product tour does: the red hero is
                        // removed once the page scrolls past 100 px, and every scroll
                        // event is counted on the body. A rounded pill at the top
                        // (transparent corners), a green block far below the fold, a
                        // blue card taller than the viewport further down whose
                        // green-bordered `inset: 0` overlay and red `bottom: 0` badge are
                        // laid out against the card, and a `bottom: 0` marker with no
                        // positioned ancestor, laid out against the viewport.
                        ("200 OK\r\nContent-Type: text/html".into(), b"<!doctype html><title>Scroll scene</title><style>html,body{margin:0;background:transparent}#pill{position:absolute;left:20px;top:20px;width:200px;height:100px;border-radius:50px;background:rgb(0,0,255)}#hero{position:absolute;left:300px;top:20px;width:200px;height:100px;background:rgb(255,0,0)}#far{position:absolute;left:20px;top:2000px;width:200px;height:100px;background:rgb(0,160,0)}#card{position:absolute;left:20px;top:2200px;width:200px;height:1200px;background:rgb(0,0,255)}#inset{position:absolute;inset:0;border:10px solid rgb(0,160,0)}#badge{position:absolute;left:0;bottom:0;width:40px;height:40px;background:rgb(255,0,0)}#marker{position:absolute;left:600px;bottom:0;width:20px;height:20px}#end{height:4000px}</style><div id='pill'></div><div id='hero'></div><div id='far'></div><div id='card'><div id='inset'></div><div id='badge'></div></div><div><div id='marker'></div></div><div id='end'></div><script>let scrolls=0;addEventListener('scroll',()=>{document.body.dataset.scrolls=String(++scrolls);if(scrollY>100)document.getElementById('hero')?.remove()})</script>".to_vec())
                    } else if request.starts_with("GET /probe.woff2 ") {
                        (
                            "200 OK\r\nContent-Type: font/woff2".into(),
                            b"wOF2probe-font-bytes".to_vec(),
                        )
                    } else if request.starts_with("GET /probe.css ") {
                        (
                            "200 OK\r\nContent-Type: text/css; charset=utf-8".into(),
                            b"body{color:red}".to_vec(),
                        )
                    } else if request.starts_with("GET /gated.gif ") && signed_in {
                        ("200 OK\r\nContent-Type: image/gif".into(), gif)
                    } else if request.starts_with("GET /missing ") {
                        (
                            "404 Not Found\r\nContent-Type: text/html".into(),
                            b"<title>Missing</title>".to_vec(),
                        )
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
    let mtm = MainThreadMarker::new().unwrap();
    let application = NSApplication::sharedApplication(mtm);
    application.setActivationPolicy(NSApplicationActivationPolicy::Regular);
    application.finishLaunching();
    // Drive the real AppKit event loop, not only CFRunLoop timers: WebKit's
    // view and window notifications arrive as NSEvents.
    let pump = |until: &dyn Fn() -> bool| {
        let deadline = Instant::now() + Duration::from_secs(15);
        while !until() {
            assert!(Instant::now() < deadline, "native probe timeout");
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
    // An ordinary key window, standing in for the editor's: a session must
    // never take it.
    let frame = CGRect::new(CGPoint::new(0., 0.), CGSize::new(400., 300.));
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
    window.makeKeyAndOrderFront(None);
    // `activate()` needs macOS 14; the app supports macOS 13.
    #[allow(deprecated)]
    application.activateIgnoringOtherApps(true);
    // Activation is asynchronous; let it settle so the key window is known
    // before any session opens. Without activation there is none to keep.
    let settle = Instant::now() + Duration::from_secs(2);
    pump(&|| application.keyWindow().is_some() || Instant::now() > settle);
    // Hidden capture sessions: off-screen views on the one capture profile, so
    // a login made in one session carries over to every later one; closures
    // run in the isolated capture world; a session closes on request, on idle,
    // and a third concurrent open is refused.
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
                        page_script: None,
                    },
                    done,
                )
            })
        };
        let open = |path: &str, idle: Duration| open_with(path, config(idle));
        let evaluate = |id: &str, source: &str, arg: &str, timeout_ms: u32| {
            call(&|done| capture_session::evaluate(id, source, arg.to_owned(), timeout_ms, done))
        };
        let key_before = application
            .keyWindow()
            .map(|window| Retained::as_ptr(&window));
        assert_eq!(
            call(&|done| capture_session::open(
                "com.crystal.design.browser-probe",
                vec![],
                config(Duration::from_secs(60)),
                OpenRequest {
                    url: "tauri://localhost/".into(),
                    width: 1440,
                    height: 900,
                    pixel_ratio: 1.,
                    page_script: None,
                },
                done,
            ))
            .unwrap_err(),
            "invalid-url"
        );
        // Whether the session page's own cookie-gated image loaded.
        let gated_image_loaded = |id: &str| {
            evaluate(
                id,
                "() => document.querySelector('img').naturalWidth > 0",
                "null",
                2000,
            )
            .unwrap()
                == "true"
        };
        let signed_in_fetch = |request: &str| {
            request.to_ascii_lowercase().lines().any(|line| {
                line.starts_with("cookie:") && line.contains(&format!("session={login}"))
            })
        };
        // Before signing in, neither the page nor a native fetch has the login.
        let anonymous = open("/session-page", Duration::from_secs(60)).unwrap();
        assert!(!gated_image_loaded(&anonymous), "no login yet");
        asset_requests.lock().unwrap().clear();
        assert_eq!(
            call(&|done| capture_session::fetch(
                &anonymous,
                &format!("{asset_origin}/gated.gif"),
                asset_fetch::FetchKind::Image,
                done
            ))
            .unwrap(),
            ""
        );
        assert!(!asset_requests
            .lock()
            .unwrap()
            .iter()
            .any(|request| signed_in_fetch(request)));
        capture_session::close(&anonymous);
        // Sign in in one session, then close it: the cookie stays in the profile.
        let signing_in = open("/login", Duration::from_secs(60)).unwrap();
        assert_eq!(
            evaluate(&signing_in, "() => document.title", "null", 2000).unwrap(),
            "\"Signed in\""
        );
        capture_session::close(&signing_in);
        assert_eq!(capture_session::open_count(), 0);
        let clients_before = asset_fetch::clients_built();
        let id = open("/session-page", Duration::from_secs(60)).unwrap();
        assert_eq!(capture_session::open_count(), 1);
        assert!(
            gated_image_loaded(&id),
            "a later session's page loads with the earlier session's login"
        );
        println!("PASS a login made in one capture session reaches the page of a later one");
        assert_eq!(
            application
                .keyWindow()
                .map(|window| Retained::as_ptr(&window)),
            key_before,
            "a session never takes the key window"
        );
        assert_eq!(
            evaluate(&id, "(arg) => arg.a + 1", r#"{"a":41}"#, 2000).unwrap(),
            "42"
        );
        assert_eq!(
            evaluate(&id, "() => undefined", "null", 2000).unwrap(),
            "null"
        );
        let page: serde_json::Value = serde_json::from_str(&evaluate(
            &id,
            "async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve())); return { visibility: document.visibilityState, dpr: devicePixelRatio, width: innerWidth, height: innerHeight, layoutWidth: document.documentElement.clientWidth, scrollbars: getComputedStyle(document.documentElement).scrollbarWidth, title: document.title, pageGlobal: typeof window.pageSecret, bundle: typeof globalThis.__crystalWebCapture, handlers: Object.keys(window.webkit?.messageHandlers ?? {}) }; }",
            "null",
            5000,
        ).unwrap()).unwrap();
        assert_eq!(page["visibility"], "visible", "{page}");
        assert_eq!(
            (page["width"].as_u64(), page["height"].as_u64()),
            (Some(1440), Some(900)),
            "{page}"
        );
        // The page scrolls (its lazy section is far below), yet lays out the full width: a
        // classic scrollbar would take ~15 px of it.
        assert_eq!(
            page["layoutWidth"], page["width"],
            "layout width is the viewport width: {page}"
        );
        assert_eq!(page["scrollbars"], "none", "{page}");
        assert_eq!(page["title"], "Session page", "the page's DOM: {page}");
        assert_eq!(
            page["pageGlobal"], "undefined",
            "page globals stay in the page world: {page}"
        );
        assert_eq!(page["bundle"], "undefined", "no bundle is injected: {page}");
        assert_eq!(
            page["handlers"],
            serde_json::json!([]),
            "no message handler: {page}"
        );
        let dpr = page["dpr"].as_f64().unwrap();
        assert_eq!(
            dpr, 2.,
            "the requested pixel ratio, whatever the screen's: {page}"
        );
        println!("PASS hidden session opens 1440x900 on the shared profile; visible to WebKit (rAF runs); isolated world; devicePixelRatio {dpr} for a requested 2");
        // An invisible page cannot reach the user: no popup, permissions denied.
        assert_eq!(
            evaluate(
                &id,
                "() => window.open('/session-page') === null",
                "null",
                2000
            )
            .unwrap(),
            "true"
        );
        assert_eq!(
            evaluate(&id, "() => new Promise((resolve) => navigator.geolocation.getCurrentPosition(() => resolve('granted'), (error) => resolve('geo:' + error.code)))", "null", 5000).unwrap(),
            "\"geo:1\""
        );
        let media = evaluate(&id, "async () => { if (!navigator.mediaDevices) return 'unavailable'; try { await navigator.mediaDevices.getUserMedia({ audio: true }); return 'granted'; } catch (error) { return error.name; } }", "null", 5000).unwrap();
        assert_ne!(media, "\"granted\"");
        println!(
            "PASS hidden session denies popups, location and media ({media}) without a prompt"
        );
        let revealed = evaluate(
            &id,
            "async () => { scrollTo(0, document.documentElement.scrollHeight); for (let i = 0; i < 60; i++) { if (document.getElementById('lazy').textContent === 'revealed') return true; await new Promise((resolve) => setTimeout(resolve, 50)); } return false; }",
            "null",
            5000,
        )
        .unwrap();
        assert_eq!(revealed, "true", "the lazy section is revealed on scroll");
        let failed = evaluate(&id, "() => { throw new Error('boom'); }", "null", 2000).unwrap_err();
        assert!(
            failed.starts_with("evaluate-failed:") && failed.contains("boom"),
            "{failed}"
        );
        let started = Instant::now();
        assert_eq!(
            evaluate(&id, "() => new Promise(() => {})", "null", 300).unwrap_err(),
            "evaluate-timeout"
        );
        assert!(started.elapsed() < Duration::from_millis(1500));
        assert_eq!(
            evaluate(&id, "() => 1", "null", 0).unwrap_err(),
            "invalid-timeout"
        );
        println!("PASS evaluate answers JSON, a page exception, a timeout; lazy content revealed on scroll");
        // Pixels: decode the PNG natively and read its size and colours.
        let decode = |url: &str| {
            use base64::Engine;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(
                    url.strip_prefix("data:image/png;base64,")
                        .expect("a PNG data URL"),
                )
                .unwrap();
            let data = objc2_foundation::NSData::with_bytes(&bytes);
            let bitmap = objc2_app_kit::NSBitmapImageRep::imageRepWithData(&data).unwrap();
            let (width, height) = (bitmap.pixelsWide(), bitmap.pixelsHigh());
            let pixel = |x: isize, y: isize| {
                let color = bitmap.colorAtX_y(x, y).unwrap();
                let rgb = |c: f64| (c * 255.).round() as u32;
                (
                    rgb(color.redComponent()),
                    rgb(color.greenComponent()),
                    rgb(color.blueComponent()),
                )
            };
            (width, height, pixel(width / 2, height / 2))
        };
        let snapshot =
            |rect: DocumentRect| call(&|done| capture_session::snapshot(&id, rect, done));
        // The page was left scrolled to its end above, where the revealed section is in view.
        let lazy: DocumentRect = serde_json::from_str(&evaluate(
            &id,
            "() => { const r = document.getElementById('lazy').getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; }",
            "null",
            2000,
        ).unwrap()).unwrap();
        let below = snapshot(lazy).unwrap();
        let (_, _, centre) = decode(&below);
        assert!(
            centre.1 > 120 && centre.0 < 60 && centre.2 < 60,
            "the revealed (green) section after scrolling to it: {centre:?}"
        );
        // The top block is out of view there: refused, and the page is not moved to it.
        assert_eq!(
            snapshot(DocumentRect {
                x: 0.,
                y: 0.,
                width: 200.,
                height: 100.
            })
            .unwrap(),
            "",
            "out of view"
        );
        evaluate(&id, "() => scrollTo(0, 0)", "null", 2000).unwrap();
        let top = snapshot(DocumentRect {
            x: 0.,
            y: 0.,
            width: 200.,
            height: 100.,
        })
        .unwrap();
        let (width, height, centre) = decode(&top);
        assert!(
            centre.0 > 200 && centre.1 < 60 && centre.2 < 60,
            "the red block: {centre:?}"
        );
        assert_eq!(
            (width, height),
            ((200. * dpr) as isize, (100. * dpr) as isize),
            "device pixels"
        );
        assert_eq!(
            snapshot(DocumentRect {
                x: 0.,
                y: 0.,
                width: 300.,
                height: 2000.
            })
            .unwrap(),
            "",
            "taller than the viewport"
        );
        assert_eq!(
            snapshot(DocumentRect {
                x: 0.,
                y: 0.,
                width: 0.,
                height: 10.
            })
            .unwrap(),
            ""
        );
        println!("PASS snapshot {width}x{height} device px of a document rect in the viewport; unavailable answers empty");
        let fetch = |path: &str, kind| {
            call(&|done| capture_session::fetch(&id, &format!("{asset_origin}{path}"), kind, done))
        };
        use asset_fetch::FetchKind;
        asset_requests.lock().unwrap().clear();
        let font = fetch("/probe.woff2", FetchKind::parse("font").unwrap()).unwrap();
        assert!(font.starts_with("data:font/woff2;base64,"), "{font:.80}");
        assert_eq!(
            fetch("/probe.woff2", FetchKind::Image).unwrap(),
            "",
            "a font is not an image"
        );
        assert_eq!(
            fetch("/gated.gif", FetchKind::Image).unwrap(),
            format!("data:image/gif;base64,{GIF}")
        );
        let gated = asset_requests
            .lock()
            .unwrap()
            .iter()
            .find(|r| r.starts_with("GET /gated.gif "))
            .unwrap()
            .to_ascii_lowercase();
        assert!(
            signed_in_fetch(&gated),
            "the login an earlier session made: {gated}"
        );
        assert!(
            gated.contains("safari/605.1.15"),
            "the page's user agent: {gated}"
        );
        assert!(fetch("/probe.css", FetchKind::Stylesheet)
            .unwrap()
            .starts_with("data:text/css;base64,"));
        assert_eq!(fetch("/missing", FetchKind::Stylesheet).unwrap(), "");
        assert_eq!(
            call(&|done| capture_session::fetch(
                &id,
                "http://10.0.0.1/a.png",
                FetchKind::Image,
                done
            ))
            .unwrap(),
            ""
        );
        assert_eq!(
            asset_fetch::clients_built() - clients_before,
            1,
            "the session built one asset client at open and reused it for every fetch"
        );
        println!("PASS fetch per kind with the shared profile's login cookie and the page's user agent, through one client");
        // A snapshot neither scrolls the page nor paints an opaque backdrop: a fresh page
        // whose content changes with scroll is photographed in its top-of-page state, and a
        // rounded element's corners stay transparent, as the server's omitBackground grab.
        {
            let scene = open("/scroll-scene", Duration::from_secs(60)).unwrap();
            let shot = |rect: DocumentRect| {
                call(&|done| capture_session::snapshot(&scene, rect, done)).unwrap()
            };
            let rgba = |url: &str, at: fn(isize, isize) -> (isize, isize)| {
                use base64::Engine;
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(
                        url.strip_prefix("data:image/png;base64,")
                            .expect("a PNG data URL"),
                    )
                    .unwrap();
                let data = objc2_foundation::NSData::with_bytes(&bytes);
                let bitmap = objc2_app_kit::NSBitmapImageRep::imageRepWithData(&data).unwrap();
                let (x, y) = at(bitmap.pixelsWide(), bitmap.pixelsHigh());
                let color = bitmap.colorAtX_y(x, y).unwrap();
                let c = |v: f64| (v * 255.).round() as u32;
                (
                    c(color.redComponent()),
                    c(color.greenComponent()),
                    c(color.blueComponent()),
                    c(color.alphaComponent()),
                )
            };
            let corner = |_: isize, _: isize| (0, 0);
            let centre = |w: isize, h: isize| (w / 2, h / 2);
            let pill = shot(DocumentRect {
                x: 20.,
                y: 20.,
                width: 200.,
                height: 100.,
            });
            assert_eq!(
                rgba(&pill, corner).3,
                0,
                "the pill's corner is transparent, not the web view's backdrop"
            );
            let (r, g, b, a) = rgba(&pill, centre);
            assert!(
                b > 200 && r < 60 && g < 60 && a == 255,
                "the pill itself: {:?}",
                (r, g, b, a)
            );
            // Off the viewport a snapshot answers nothing rather than moving the page.
            assert_eq!(
                shot(DocumentRect {
                    x: 20.,
                    y: 2000.,
                    width: 200.,
                    height: 100.,
                }),
                "",
                "a rect below the fold is refused, not scrolled to"
            );
            // Brought under the viewport the way the host's `shiftVisualRegion` does, a
            // translate on the region element alone, it is photographed as laid out.
            let shift = |id: &str, dy: f64| {
                evaluate(
                    &scene,
                    "([id, dy]) => { const el = document.getElementById(id); el.style.setProperty('transition', 'none', 'important'); el.style.setProperty('translate', `0px ${dy}px`, 'important'); return true; }",
                    &format!("[\"{id}\",{dy}]"),
                    2000,
                )
                .unwrap()
            };
            let unshift = |id: &str| {
                evaluate(
                    &scene,
                    "(id) => { const el = document.getElementById(id); el.getAttribute('style'); el.removeAttribute('style'); return true; }",
                    &format!("\"{id}\""),
                    2000,
                )
                .unwrap()
            };
            shift("far", -2000.);
            let far = shot(DocumentRect {
                x: 20.,
                y: 0.,
                width: 200.,
                height: 100.,
            });
            unshift("far");
            let (r, g, b, a) = rgba(&far, centre);
            assert!(
                g > 120 && r < 60 && b < 60 && a == 255,
                "the block below the fold: {:?}",
                (r, g, b, a)
            );
            // A region taller than the viewport, in two tiles: its overlay and badge stay
            // laid out against it, because the shift is on the region itself.
            shift("card", -2200.);
            let top = shot(DocumentRect {
                x: 20.,
                y: 0.,
                width: 200.,
                height: 900.,
            });
            shift("card", -3100.);
            let bottom = shot(DocumentRect {
                x: 20.,
                y: 0.,
                width: 200.,
                height: 300.,
            });
            unshift("card");
            let colour = |rgba: (u32, u32, u32, u32)| match rgba {
                (r, g, b, 255) if r > 200 && g < 60 && b < 60 => "red",
                (r, g, b, 255) if g > 120 && r < 60 && b < 60 => "green",
                (r, g, b, 255) if b > 200 && r < 60 && g < 60 => "blue",
                _ => "other",
            };
            // Device pixels at the requested ratio of 2: CSS (x, y) is (2x, 2y).
            let pixel = |url: &str, x: isize, y: isize| {
                use base64::Engine;
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(
                        url.strip_prefix("data:image/png;base64,")
                            .expect("a PNG data URL"),
                    )
                    .unwrap();
                let data = objc2_foundation::NSData::with_bytes(&bytes);
                let bitmap = objc2_app_kit::NSBitmapImageRep::imageRepWithData(&data).unwrap();
                let color = bitmap.colorAtX_y(x * 2, y * 2).unwrap();
                let c = |v: f64| (v * 255.).round() as u32;
                colour((
                    c(color.redComponent()),
                    c(color.greenComponent()),
                    c(color.blueComponent()),
                    c(color.alphaComponent()),
                ))
            };
            for (x, y, expected) in [(100, 5, "green"), (5, 450, "green"), (100, 450, "blue")] {
                assert_eq!(pixel(&top, x, y), expected, "top tile at ({x}, {y})");
            }
            for (x, y, expected) in [
                (100, 150, "blue"),
                (25, 280, "red"),
                (25, 255, "blue"),
                (100, 295, "green"),
            ] {
                assert_eq!(pixel(&bottom, x, y), expected, "bottom tile at ({x}, {y})");
            }
            // Why the shift is on the region and not on `<html>`: a translate on the root makes
            // it the containing block of the viewport-positioned marker, which then leaves the
            // viewport's bottom for the document's.
            let moved: serde_json::Value = serde_json::from_str(&evaluate(
                &scene,
                "() => { const marker = document.getElementById('marker'); const html = document.documentElement; const before = marker.getBoundingClientRect().top; html.style.translate = '0px 0px'; const after = marker.getBoundingClientRect().top; html.getAttribute('style'); html.removeAttribute('style'); return [before, after]; }",
                "null",
                2000,
            ).unwrap()).unwrap();
            assert_eq!(
                moved[0], 880,
                "the marker sits on the viewport's bottom: {moved}"
            );
            assert!(
                moved[1].as_f64().unwrap() > 3000.,
                "a translate on <html> carries it to the document's bottom: {moved}"
            );
            let hero = shot(DocumentRect {
                x: 300.,
                y: 20.,
                width: 200.,
                height: 100.,
            });
            let (r, g, b, _) = rgba(&hero, centre);
            assert!(
                r > 200 && g < 60 && b < 60,
                "the hero as it is at the top of the page: {:?}",
                (r, g, b)
            );
            let after: serde_json::Value = serde_json::from_str(&evaluate(
                &scene,
                "() => ({ scrollX, scrollY, scrolls: document.body.dataset.scrolls ?? null, hero: !!document.getElementById('hero'), style: [document.documentElement, document.getElementById('far'), document.getElementById('card')].map((el) => el.getAttribute('style')) })",
                "null",
                2000,
            ).unwrap()).unwrap();
            assert_eq!(
                after,
                serde_json::json!({ "scrollX": 0, "scrollY": 0, "scrolls": null, "hero": true, "style": [null, null, null] }),
                "the page never scrolled, its scroll-driven state never ran, and every style is restored"
            );
            capture_session::close(&scene);
            println!("PASS a snapshot never scrolls (an off-viewport rect answers nothing; a region shifted under the viewport is photographed as laid out, its overlay and badge in place, in two tiles); no scroll event, scroll-driven hero intact, transparent corners");
        }
        assert_eq!(
            open("/missing", Duration::from_secs(60)).unwrap_err(),
            "navigation-failed:404"
        );
        assert_eq!(
            capture_session::open_count(),
            1,
            "a failed open has released its slot when it answers"
        );
        let second = open("/session-page", Duration::from_secs(60)).unwrap();
        assert_eq!(
            open("/session-page", Duration::from_secs(60)).unwrap_err(),
            "capture-session-limit"
        );
        capture_session::close(&second);
        assert_eq!(capture_session::open_count(), 1);
        println!("PASS a third concurrent session is refused; an HTTP error fails the open");
        // A call in flight when its session closes answers at once.
        let answer: Answer = Default::default();
        let output = answer.clone();
        capture_session::evaluate(
            &id,
            "() => new Promise(() => {})",
            "null".into(),
            10_000,
            Box::new(move |value| *output.borrow_mut() = Some(value)),
        )
        .unwrap();
        capture_session::close(&id);
        assert_eq!(
            answer.borrow_mut().take().unwrap().unwrap_err(),
            "capture-session-closed"
        );
        assert_eq!(
            evaluate(&id, "() => 1", "null", 2000).unwrap_err(),
            "capture-session-closed"
        );
        capture_session::close(&id);
        assert_eq!(
            evaluate("not-a-session", "() => 1", "null", 2000).unwrap_err(),
            "capture-session-closed",
            "an unknown id is not a capture session"
        );
        assert_eq!(capture_session::open_count(), 0);
        println!("PASS close is idempotent, answers calls in flight, and refuses non-session ids");
        // No WebKit or network callback can hold a call (and the slot) forever.
        let slow = open_with(
            "/session-page",
            SessionConfig {
                call_timeout: Duration::from_millis(300),
                ..config(Duration::from_secs(60))
            },
        )
        .unwrap();
        let started = Instant::now();
        assert_eq!(
            call(&|done| capture_session::fetch(
                &slow,
                &format!("{asset_origin}/slow.gif"),
                FetchKind::Image,
                done
            ))
            .unwrap(),
            ""
        );
        let elapsed = started.elapsed();
        assert!(
            elapsed >= Duration::from_millis(250) && elapsed < Duration::from_millis(1500),
            "answered at the call deadline, not the 2 s asset: {elapsed:?}"
        );
        capture_session::close(&slow);
        let instant = open_with(
            "/session-page",
            SessionConfig {
                call_timeout: Duration::from_nanos(1),
                ..config(Duration::from_secs(60))
            },
        )
        .unwrap();
        assert_eq!(
            call(&|done| capture_session::snapshot(
                &instant,
                DocumentRect {
                    x: 0.,
                    y: 0.,
                    width: 200.,
                    height: 100.
                },
                done
            ))
            .unwrap(),
            ""
        );
        capture_session::close(&instant);
        assert_eq!(capture_session::open_count(), 0);
        println!("PASS snapshot and fetch answer unavailable at the call deadline ({elapsed:?})");
        // A session whose web content process ends after the open is closed,
        // so every later call answers capture-session-closed rather than
        // running against a reloaded, blank page. A call in flight fails too:
        // WebKit answers it itself (an evaluate-failed) before it reports the
        // process gone.
        let crashed = open("/session-page", Duration::from_secs(60)).unwrap();
        let answer: Answer = Default::default();
        let output = answer.clone();
        capture_session::evaluate(
            &crashed,
            "() => new Promise(() => {})",
            "null".into(),
            10_000,
            Box::new(move |value| *output.borrow_mut() = Some(value)),
        )
        .unwrap();
        let killed = capture_session::web_content_pid(&crashed).is_some_and(|pid| {
            std::process::Command::new("/bin/kill")
                .args(["-KILL", &pid.to_string()])
                .status()
                .is_ok_and(|status| status.success())
        });
        if killed {
            pump(&|| capture_session::open_count() == 0);
            pump(&|| answer.borrow().is_some());
            let in_flight = answer.borrow_mut().take().unwrap().unwrap_err();
            assert!(
                in_flight == "capture-session-closed" || in_flight.starts_with("evaluate-failed:"),
                "{in_flight}"
            );
            assert_eq!(
                evaluate(&crashed, "() => 1", "null", 2000).unwrap_err(),
                "capture-session-closed"
            );
            println!("PASS a session whose web process ends is closed; later calls answer capture-session-closed (the call in flight: {in_flight})");
        } else {
            capture_session::close(&crashed);
            println!("SKIP this WebKit does not report its web content process");
        }
        let idle = open("/session-page", Duration::from_millis(400)).unwrap();
        assert_eq!(evaluate(&idle, "() => 7", "null", 2000).unwrap(), "7");
        let started = Instant::now();
        pump(&|| capture_session::open_count() == 0);
        assert!(
            started.elapsed() >= Duration::from_millis(300),
            "{:?}",
            started.elapsed()
        );
        assert_eq!(
            evaluate(&idle, "() => 7", "null", 2000).unwrap_err(),
            "capture-session-closed"
        );
        println!(
            "PASS an idle session closes itself after {:?}",
            started.elapsed()
        );
        capture_session::shutdown();
        // On macOS 14+ the profile is a persistent store: released and opened
        // again, as on the next app launch, it still carries the login.
        profile::shutdown();
        if objc2::available!(macos = 14.0) {
            let reopened = open("/session-page", Duration::from_secs(60)).unwrap();
            assert!(
                gated_image_loaded(&reopened),
                "the reopened profile keeps the login"
            );
            capture_session::close(&reopened);
            println!("PASS the capture profile keeps its login after it is released and reopened");
        } else {
            println!("SKIP macOS 13 keeps the capture profile in memory only");
        }
        capture_session::shutdown();
        profile::shutdown();
    }
    window.close();
    println!("PASS browser native probe complete");
}
#[cfg(not(target_os = "macos"))]
fn main() {
    panic!("This probe requires macOS WKWebView");
}
