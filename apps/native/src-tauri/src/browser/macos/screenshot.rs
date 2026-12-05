//! One live document, temporarily resized behind a native shield or offscreen.
//! Revisit during Chromium migration.
use super::super::capture_session::{offscreen_window, present_offscreen};
use super::super::types::{BrowserScreenshotOptions, ScreenshotTarget, ScreenshotViewport};
use super::*;
use objc2_app_kit::{NSImage, NSImageScaling, NSImageView, NSResponder, NSWindow};
use objc2_quartz_core::CATransaction;
use std::{
    rc::{Rc, Weak},
    time::Duration,
};

type Completion = Box<dyn FnOnce(Result<String, String>) + Send>;

#[derive(Clone, Copy)]
struct LayoutState {
    mode: usize,
    size: CGSize,
}

define_class!(
    #[unsafe(super(NSImageView))]
    #[name = "CrystalBrowserScreenshotShield"]
    #[thread_kind = MainThreadOnly]
    struct Shield;
    unsafe impl NSObjectProtocol for Shield {}
    impl Shield {
        #[unsafe(method(hitTest:))]
        fn hit_test(&self, point: CGPoint) -> *mut NSView {
            let bounds = self.bounds();
            if point.x >= 0. && point.y >= 0. && point.x < bounds.size.width && point.y < bounds.size.height {
                self as *const Self as *mut NSView
            } else { std::ptr::null_mut() }
        }
        #[unsafe(method_id(menuForEvent:))]
        fn menu_for_event(&self, _: &NSEvent) -> Option<Retained<NSMenu>> { None }

        #[unsafe(method(acceptsFirstResponder))]
        fn accepts_first_responder(&self) -> bool { true }
        #[unsafe(method(mouseDown:))]
        fn mouse_down(&self, _: &NSEvent) {}
        #[unsafe(method(mouseUp:))]
        fn mouse_up(&self, _: &NSEvent) {}
        #[unsafe(method(rightMouseDown:))]
        fn right_mouse_down(&self, _: &NSEvent) {}
        #[unsafe(method(otherMouseDown:))]
        fn other_mouse_down(&self, _: &NSEvent) {}
        #[unsafe(method(scrollWheel:))]
        fn scroll_wheel(&self, _: &NSEvent) {}
        #[unsafe(method(keyDown:))]
        fn key_down(&self, _: &NSEvent) {}
        #[unsafe(method(keyUp:))]
        fn key_up(&self, _: &NSEvent) {}
        #[unsafe(method(performKeyEquivalent:))]
        fn key_equivalent(&self, _: &NSEvent) -> bool { true }
    }
);

pub(super) struct Capture {
    pub(super) id: String,
    view: Retained<BrowserView>,
    container: Retained<NSView>,
    delegate: objc2::rc::Weak<BrowserDelegate>,
    document: u64,
    viewport: CGSize,
    pub(super) display_zoom: Cell<f64>,
    options: BrowserScreenshotOptions,
    surface: CaptureSurface,
    scroll: Cell<Option<(f64, f64)>>,
    resized: Cell<bool>,
    layout: Cell<Option<LayoutState>>,
    restoring: Cell<bool>,
    epoch: Cell<u64>,
    result: RefCell<Option<Result<String, String>>>,
    done: RefCell<Option<Completion>>,
}

enum CaptureSurface {
    Shield {
        view: Retained<Shield>,
        responder: Option<Retained<NSResponder>>,
    },
    Offscreen(Retained<NSWindow>),
}

pub(super) fn start(
    guest: &Guest,
    id: String,
    options: BrowserScreenshotOptions,
    done: Completion,
) -> Result<(), String> {
    if id.is_empty() || id.len() > 256 {
        return Err("Invalid screenshot identifier".into());
    }
    if guest.delegate.ivars().capture.borrow().is_some() {
        return Err("screenshot-busy: this tab is already being captured".into());
    }
    let display_zoom = unsafe { guest.view.pageZoom() };
    let viewport = match &options.viewport {
        Some(ScreenshotViewport::Named(_)) if !guest.has_pane_viewport.get() => {
            return Err("screenshot-unavailable: the tab has no pane bounds; choose a screenshot size or use the default viewport".into());
        }
        Some(ScreenshotViewport::Named(_)) => {
            let size = guest.container.bounds().size;
            CGSize::new(size.width / display_zoom, size.height / display_zoom)
        }
        Some(ScreenshotViewport::Size { width, height }) => {
            CGSize::new(*width as f64, *height as f64)
        }
        None => CGSize::new(1440., 900.),
    };
    validate_surface(viewport, &guest.view)?;
    if let Some(ScreenshotTarget::Element { selector }) = &options.target {
        if selector.is_empty() || selector.len() > 8192 {
            return Err("Invalid screenshot selector".into());
        }
    }
    let mtm = guest.delegate.mtm();
    if !guest
        .view
        .respondsToSelector(sel!(_doAfterNextPresentationUpdate:))
        || !guest
            .view
            .respondsToSelector(sel!(_setWindowOcclusionDetectionEnabled:))
        || !guest.view.respondsToSelector(sel!(_layoutMode))
        || !guest.view.respondsToSelector(sel!(_setLayoutMode:))
        || !guest.view.respondsToSelector(sel!(_fixedLayoutSize))
        || !guest.view.respondsToSelector(sel!(_setFixedLayoutSize:))
    {
        return Err("screenshot-unavailable: WebKit presentation support is unavailable".into());
    }
    let surface = if guest.container.isHidden() {
        // Give the live guest a paintable surface while keeping the pane
        // hidden and leaving the editor's focus alone.
        let window = offscreen_window(mtm, guest.container.bounds().size);
        guest.view.removeFromSuperview();
        window.setContentView(Some(&guest.view));
        present_offscreen(&window);
        CaptureSurface::Offscreen(window)
    } else {
        let view: Retained<Shield> =
            unsafe { msg_send![mtm.alloc::<Shield>(), initWithFrame: guest.container.bounds()] };
        view.setImageScaling(NSImageScaling::ScaleAxesIndependently);
        let window = guest.view.window();
        let responder = window.as_ref().and_then(|window| window.firstResponder());
        guest.container.addSubview(&view);
        if is_focused(&guest.view) {
            if let Some(window) = window {
                window.makeFirstResponder(Some(&view));
            }
        }
        // Fresh paint must remain available when the app window is occluded.
        unsafe {
            let _: () = msg_send![&*guest.view, _setWindowOcclusionDetectionEnabled: false];
        }
        CaptureSurface::Shield { view, responder }
    };
    let capture = Rc::new(Capture {
        id,
        view: guest.view.clone(),
        container: guest.container.clone(),
        delegate: objc2::rc::Weak::from_retained(&guest.delegate),
        document: guest.delegate.ivars().document_id.get(),
        viewport,
        display_zoom: Cell::new(display_zoom),
        options,
        surface,
        scroll: Cell::new(None),
        resized: Cell::new(false),
        layout: Cell::new(None),
        restoring: Cell::new(false),
        epoch: Cell::new(0),
        result: RefCell::new(None),
        done: RefCell::new(Some(done)),
    });
    *guest.delegate.ivars().capture.borrow_mut() = Some(capture.clone());
    capture.after(Duration::from_secs(8), |this| {
        if !this.restoring.get() {
            this.restore(
                Err("screenshot-timeout: browser capture ended".into()),
                false,
            );
        }
    });
    capture.evaluate(
        "return JSON.stringify({x:scrollX,y:scrollY});".into(),
        |this, value| {
            let Some((x, y)) = value["x"].as_f64().zip(value["y"].as_f64()) else {
                this.restore(
                    Err("screenshot-failed: could not read scroll position".into()),
                    false,
                );
                return;
            };
            this.scroll.set(Some((x, y)));
            match &this.surface {
                CaptureSurface::Shield { view, .. } => {
                    let view = view.clone();
                    this.snapshot(None, move |this, image| {
                        view.setImage(Some(&image));
                        this.container.displayIfNeeded();
                        CATransaction::flush();
                        this.presentation(Capture::resize);
                    });
                }
                CaptureSurface::Offscreen(_) => this.presentation(Capture::resize),
            }
        },
    );
    Ok(())
}

impl Capture {
    pub(super) fn update_shield(&self) {
        if let CaptureSurface::Shield { view, .. } = &self.surface {
            view.setFrame(self.container.bounds());
        }
    }
    pub(super) fn focus(&self) {
        if let CaptureSurface::Shield { view, .. } = &self.surface {
            if let Some(window) = self.view.window() {
                window.makeFirstResponder(Some(view));
            }
        }
    }
    fn resize(self: &Rc<Self>) {
        self.resized.set(true);
        unsafe { self.view.setPageZoom(1.) };
        self.resize_surface(self.viewport);
        self.presentation(|this| this.measure());
    }
    fn resize_surface(&self, size: CGSize) {
        if let CaptureSurface::Offscreen(window) = &self.surface {
            // A freshly opened hidden guest starts at 1×1. Give the borrowed
            // guest a window as large as the requested pixels after saving scroll.
            window.setContentSize(size);
        }
        self.view.setFrameSize(size);
    }
    fn live(&self, epoch: u64) -> bool {
        self.done.borrow().is_some() && self.epoch.get() == epoch
    }
    fn after(
        self: &Rc<Self>,
        duration: Duration,
        callback: impl FnOnce(&Rc<Self>) + Send + 'static,
    ) {
        let weak = dispatch2::MainThreadBound::new(Rc::downgrade(self), self.view.mtm());
        let deadline =
            dispatch2::DispatchTime::try_from(duration).expect("bounded screenshot deadline");
        let _ = dispatch2::DispatchQueue::main().after(deadline, move || {
            let mtm = MainThreadMarker::new().expect("main queue");
            if let Some(this) = weak.into_inner(mtm).upgrade() {
                if this.done.borrow().is_some() {
                    callback(&this);
                }
            }
        });
    }
    fn evaluate(
        self: &Rc<Self>,
        source: String,
        callback: impl FnOnce(&Rc<Self>, serde_json::Value) + 'static,
    ) {
        let weak: Weak<Self> = Rc::downgrade(self);
        let epoch = self.epoch.get();
        let callback = RefCell::new(Some(callback));
        let block = block2::RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let Some(this) = weak.upgrade().filter(|this| this.live(epoch)) else {
                return;
            };
            let parsed = unsafe { value.as_ref() }
                .filter(|_| error.is_null())
                .and_then(|value| value.downcast_ref::<NSString>())
                .and_then(|text| serde_json::from_str::<serde_json::Value>(&text.to_string()).ok());
            if let Some(value) = parsed {
                if let Some(callback) = callback.borrow_mut().take() {
                    callback(&this, value);
                }
            } else if this.restoring.get() {
                *this.result.borrow_mut() = Some(Err(
                    "screenshot-failed: could not restore browser scroll".into(),
                ));
                this.cleanup();
            } else {
                this.restore(
                    Err("screenshot-failed: could not read browser layout".into()),
                    false,
                );
            }
        });
        unsafe {
            self.view
                .callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                    &NSString::from_str(&source),
                    None,
                    None,
                    &capture::world(self.view.mtm()),
                    Some(&block),
                );
        }
    }
    fn presentation(self: &Rc<Self>, callback: impl FnOnce(&Rc<Self>) + 'static) {
        let weak = Rc::downgrade(self);
        let epoch = self.epoch.get();
        let callback = RefCell::new(Some(callback));
        let block = block2::RcBlock::new(move || {
            let Some(this) = weak.upgrade().filter(|this| this.live(epoch)) else {
                return;
            };
            if let Some(callback) = callback.borrow_mut().take() {
                callback(&this);
            }
        });
        unsafe {
            let _: () = msg_send![&*self.view, _doAfterNextPresentationUpdate: &*block];
        }
        CATransaction::flush();
    }
    fn snapshot(
        self: &Rc<Self>,
        rect: Option<CGRect>,
        callback: impl FnOnce(&Rc<Self>, Retained<NSImage>) + 'static,
    ) {
        let config = unsafe { WKSnapshotConfiguration::new(self.view.mtm()) };
        unsafe {
            config.setAfterScreenUpdates(true);
            if let Some(rect) = rect {
                config.setRect(rect);
            }
        }
        let weak = Rc::downgrade(self);
        let epoch = self.epoch.get();
        let callback = RefCell::new(Some(callback));
        let block = block2::RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
            let Some(this) = weak.upgrade().filter(|this| this.live(epoch)) else {
                return;
            };
            let image = unsafe { Retained::retain(image) }.filter(|_| error.is_null());
            match image {
                Some(image) => {
                    if let Some(callback) = callback.borrow_mut().take() {
                        callback(&this, image);
                    }
                }
                None => this.restore(
                    Err("screenshot-failed: WebKit returned no image".into()),
                    false,
                ),
            }
        });
        unsafe {
            self.view
                .takeSnapshotWithConfiguration_completionHandler(Some(&config), &block);
        }
    }
    fn measure(self: &Rc<Self>) {
        let target = serde_json::to_string(&self.options.target).expect("screenshot target JSON");
        self.evaluate(format!(r#"
const target={target};
if (target===null || target==='viewport') return JSON.stringify({{x:0,y:0,width:innerWidth,height:innerHeight,viewport:true}});
scrollTo({{left:0,top:0,behavior:'instant'}});
let r;
if (typeof target==='object') {{
  let matches;
  try {{ matches=document.querySelectorAll(target.selector); }} catch (_) {{ return JSON.stringify({{error:'screenshot-selector-invalid: invalid CSS selector'}}); }}
  if(matches.length!==1) return JSON.stringify({{error:'screenshot-selector-count: expected exactly one element, found '+matches.length}});
  const b=matches[0].getBoundingClientRect();
  r={{x:b.left+scrollX,y:b.top+scrollY,width:b.width,height:b.height}};
}} else {{
  r={{x:0,y:0,width:Math.max(innerWidth,document.documentElement.scrollWidth,document.body?.scrollWidth||0),height:Math.max(innerHeight,document.documentElement.scrollHeight,document.body?.scrollHeight||0)}};
}}
const x=Math.max(0,Math.floor(r.x)),y=Math.max(0,Math.floor(r.y));
return JSON.stringify({{x,y,width:Math.ceil(r.x+r.width)-x,height:Math.ceil(r.y+r.height)-y}});
"#), |this, value| {
            if let Some(error) = value["error"].as_str() { this.restore(Err(error.into()), false); return; }
            let rect = serde_json::from_value::<super::super::DocumentRect>(value.clone());
            let Some(rect) = rect.ok().filter(|rect| rect.is_drawable() && rect.x >= 0. && rect.y >= 0.) else { this.restore(Err("screenshot-empty: target has no drawable area".into()), false); return; };
            let viewport = value["viewport"].as_bool().unwrap_or(false);
            let size = if viewport { this.viewport } else { CGSize::new(this.viewport.width.max(rect.x + rect.width), this.viewport.height.max(rect.y + rect.height)) };
            if let Err(error) = validate_surface(size, &this.view) { this.restore(Err(error), false); return; }
            if size != this.viewport {
                // Grow the paint surface while keeping CSS layout and viewport units fixed.
                // WebKit _WKLayoutModeFixedSize is 1; preserve the previous settings.
                unsafe {
                    this.layout.set(Some(LayoutState {
                        mode: msg_send![&*this.view, _layoutMode],
                        size: msg_send![&*this.view, _fixedLayoutSize],
                    }));
                    let _: () = msg_send![&*this.view, _setFixedLayoutSize: this.viewport];
                    let _: () = msg_send![&*this.view, _setLayoutMode: 1usize];
                }
            }
            this.resize_surface(size);
            this.presentation(move |this| {
                this.snapshot(Some(CGRect::new(CGPoint::new(rect.x, rect.y), CGSize::new(rect.width, rect.height))), |this, image| {
                    let result = super::super::snapshot::encode(&image).ok_or_else(|| "screenshot-too-large: image exceeds transport budget".into());
                    this.restore(result, false);
                });
            });
        });
    }
    pub(super) fn cancel(self: &Rc<Self>, reason: &str, document_changed: bool) {
        self.restore(Err(reason.into()), document_changed);
    }
    fn restore_layout(&self) {
        if let Some(layout) = self.layout.take() {
            unsafe {
                let _: () = msg_send![&*self.view, _setFixedLayoutSize: layout.size];
                let _: () = msg_send![&*self.view, _setLayoutMode: layout.mode];
            }
        }
    }
    fn restore(self: &Rc<Self>, result: Result<String, String>, document_changed: bool) {
        if self.done.borrow().is_none() {
            return;
        }
        if self.restoring.replace(true) {
            if result.is_err() {
                *self.result.borrow_mut() = Some(result);
            }
            return;
        }
        self.epoch.set(self.epoch.get() + 1);
        *self.result.borrow_mut() = Some(result);
        if !self.resized.get() {
            self.cleanup();
            return;
        }
        self.restore_layout();
        unsafe { self.view.setPageZoom(self.display_zoom.get()) };
        self.view.setFrame(self.container.bounds());
        self.after(Duration::from_secs(2), |this| {
            *this.result.borrow_mut() = Some(Err(
                "screenshot-restore-timeout: browser presentation did not settle".into(),
            ));
            this.cleanup();
        });
        let same_document = self.delegate.load().is_some_and(|delegate| {
            !delegate.ivars().closed.get() && delegate.ivars().document_id.get() == self.document
        });
        if !document_changed && same_document {
            if let Some((x, y)) = self.scroll.get() {
                self.evaluate(format!("scrollTo({{left:{x},top:{y},behavior:'instant'}});return JSON.stringify(true);"), |this, _| this.presentation(|this| this.cleanup()));
                return;
            }
        }
        self.presentation(|this| this.cleanup());
    }
    pub(super) fn close(&self) {
        *self.result.borrow_mut() = Some(Err("unknown-view: browser tab was closed".into()));
        self.cleanup();
    }
    fn cleanup(&self) {
        let Some(done) = self.done.borrow_mut().take() else {
            return;
        };
        self.epoch.set(self.epoch.get() + 1);
        self.restore_layout();
        if let CaptureSurface::Offscreen(window) = &self.surface {
            window.setContentView(None);
            self.container.addSubview(&self.view);
            window.close();
        }
        self.view.setFrame(self.container.bounds());
        unsafe {
            self.view.setPageZoom(self.display_zoom.get());
            let _: () = msg_send![&*self.view, _setWindowOcclusionDetectionEnabled: true];
        }
        if let CaptureSurface::Shield { view, responder } = &self.surface {
            if let Some(window) = self.view.window() {
                let focused = window
                    .firstResponder()
                    .is_some_and(|value| std::ptr::eq(&*value, &**view as &NSResponder));
                if focused && !self.container.isHidden() {
                    window.makeFirstResponder(responder.as_deref());
                }
            }
            view.removeFromSuperview();
        }
        if let Some(delegate) = self.delegate.load() {
            delegate.ivars().capture.borrow_mut().take();
        }
        done(
            self.result
                .borrow_mut()
                .take()
                .unwrap_or_else(|| Err("screenshot-failed".into())),
        );
    }
}
fn validate_surface(size: CGSize, view: &WKWebView) -> Result<(), String> {
    let scale = view
        .window()
        .map(|window| window.backingScaleFactor())
        .unwrap_or(2.);
    if !size.width.is_finite()
        || !size.height.is_finite()
        || size.width <= 0.
        || size.height <= 0.
        || size.width > 16384.
        || size.height > 16384.
        || size.width * size.height * scale * scale > 64_000_000.
    {
        Err("screenshot-too-large: viewport exceeds native surface budget".into())
    } else {
        Ok(())
    }
}
