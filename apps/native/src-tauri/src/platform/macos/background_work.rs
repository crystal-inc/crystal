//! Schedules the app and its page normally while the page works out of the
//! user's sight, when the page asks for it (an agent is using Crystal).
//!
//! Once nothing of the window is visible (covered, minimised, hidden), three
//! mechanisms each put a process into the background CPU band, where the same
//! work takes about ten times longer on a busy Mac:
//!
//! 1. WebKit gives up the page's foreground RunningBoard assertion, so the
//!    system runs the web content process in the `Background` role. Only a
//!    foreground activity lifts that; `inactiveSchedulingPolicy` cannot, since
//!    WebKit never takes back the assertion it kept until `Throttle` was first
//!    set. A script call WebKit still waits for is such an activity.
//! 2. About 30 s later App Nap reaches the web content process, because WebKit
//!    ended the activity that opts it out. Every page of the process has one,
//!    and its preferences can keep it.
//! 3. App Nap reaches this process.
//!
//! The first two belong to a process, not to a page, so a hold gives them to an
//! empty page of its own in the same process. Set on the app's page, that
//! preference would also keep App Nap off the network process for as long as
//! the page lives, after its reset too: WebKit drops that claim only with the
//! page. The end of a hold drops the empty page and gives all three back, so a
//! hidden app nobody works in saves energy as before. Nothing here keeps the
//! display or the computer awake.

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::sync::Once;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, NSObjectProtocol, ProtocolObject};
use objc2::{msg_send, sel, MainThreadMarker};
use objc2_foundation::{NSActivityOptions, NSError, NSProcessInfo, NSRect, NSString};
use objc2_web_kit::{
    WKContentWorld, WKInactiveSchedulingPolicy, WKWebView, WKWebViewConfiguration,
};
use tauri::webview::PageLoadEvent;
use tauri::Manager;

const WORLD: &str = "crystal-background-work";
/// The world's global keeps `resolve` reachable: WebKit fails a call whose
/// promise it may collect.
const WAIT: &str = "await new Promise((resolve) => { globalThis.settle = resolve; });";
const SETTLE: &str = "globalThis.settle();";

thread_local! {
    // Main thread only, like the views and the activity it holds.
    static WORK: RefCell<BackgroundWork<Lift>> = const { RefCell::new(BackgroundWork::new()) };
}

struct Lift {
    /// Opts this process out of App Nap.
    activity: Retained<ProtocolObject<dyn NSObjectProtocol>>,
    /// Keeps the web content process in the foreground; `None` when this
    /// WebKit cannot, and the page then works as slowly as without a hold.
    page: Option<ForegroundPage>,
}

// `pub(super)` here is for `tests/background_work_probe.rs`, which includes this
// file: only a real WebKit shows whether a hold is given back.
#[derive(Clone)]
pub(super) struct ForegroundPage {
    pub(super) view: Retained<WKWebView>,
    /// Kept from the first call to the second: a world of the same name made
    /// after this one is gone is a new one, without the first call's `settle`.
    world: Retained<WKContentWorld>,
}

/// Which of the current page's holds are open, and what lifting them took.
struct BackgroundWork<Lift> {
    holds: BTreeSet<u32>,
    lift: Option<Lift>,
    /// Counts lifts, so a call an earlier page left behind ends only its own.
    generation: u64,
}

impl<Lift> BackgroundWork<Lift> {
    const fn new() -> Self {
        Self {
            holds: BTreeSet::new(),
            lift: None,
            generation: 0,
        }
    }

    /// The generation to lift for ([`Self::lifted`]), on the first hold; a
    /// later one shares its lift. The generation is new before the lift is
    /// made, so an earlier call answered meanwhile ends nothing.
    fn hold(&mut self, id: u32) -> Option<u64> {
        self.holds.insert(id);
        if self.lift.is_some() {
            return None;
        }
        self.generation += 1;
        Some(self.generation)
    }

    fn lifted(&mut self, lift: Lift) {
        self.lift = Some(lift);
    }

    /// The lift to give back, once the last hold is released.
    fn release(&mut self, id: u32) -> Option<Lift> {
        self.holds.remove(&id);
        if self.holds.is_empty() {
            self.lift.take()
        } else {
            None
        }
    }

    /// The page that held is gone, and its holds with it.
    fn abandon(&mut self) -> Option<Lift> {
        self.holds.clear();
        self.lift.take()
    }

    /// The pending call of `generation` was answered. Unless a release did
    /// that, the web content process is gone, and the page that held with it.
    fn settled(&mut self, generation: u64) -> Option<Lift> {
        if self.generation == generation {
            self.abandon()
        } else {
            None
        }
    }
}

/// Holds normal scheduling for the calling page until
/// [`release_background_work`] with the same `id`, or until the page is gone.
#[tauri::command]
pub fn hold_background_work(webview: tauri::Webview, id: u32) -> Result<(), String> {
    webview
        .with_webview(move |webview| {
            // SAFETY: Tauri supplies its live WKWebView here on the main thread.
            let view = unsafe { &*webview.inner().cast::<WKWebView>() };
            let Some(generation) = WORK.with_borrow_mut(|work| work.hold(id)) else {
                return;
            };
            // Outside the borrow: WebKit may answer an earlier call from here,
            // and that answer borrows too.
            let page = foreground_page(view);
            let lift = Lift {
                activity: begin_activity(),
                page: page.clone(),
            };
            WORK.with_borrow_mut(|work| work.lifted(lift));
            if let Some(page) = page {
                page.hold(generation);
            }
        })
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn release_background_work(app: tauri::AppHandle, id: u32) -> Result<(), String> {
    app.run_on_main_thread(move || end(|work| work.release(id)))
        .map_err(|error| error.to_string())
}

/// A page that reloads or navigates never releases what it held.
pub(crate) fn on_page_load(webview: &tauri::Webview, event: PageLoadEvent) {
    if webview.label() == "main" && matches!(event, PageLoadEvent::Started) {
        let _ = webview
            .app_handle()
            .run_on_main_thread(|| end(BackgroundWork::abandon));
    }
}

fn end(take: impl FnOnce(&mut BackgroundWork<Lift>) -> Option<Lift>) {
    let Some(lift) = WORK.with_borrow_mut(take) else {
        return;
    };
    end_activity(&lift);
    if let Some(page) = lift.page {
        page.release();
    }
}

fn begin_activity() -> Retained<ProtocolObject<dyn NSObjectProtocol>> {
    NSProcessInfo::processInfo().beginActivityWithOptions_reason(
        // Leaves idle system sleep allowed.
        NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
        &NSString::from_str("An agent is working in Crystal"),
    )
}

fn end_activity(lift: &Lift) {
    // SAFETY: `begin_activity` returned this token, and a lift ends once.
    unsafe { NSProcessInfo::processInfo().endActivity(&lift.activity) };
}

/// An empty page in the web content process of `view`, whose preferences keep
/// App Nap off that process. `None`, reported once, when this WebKit cannot:
/// neither setter has a public form.
pub(super) fn foreground_page(view: &WKWebView) -> Option<ForegroundPage> {
    static UNSUPPORTED: Once = Once::new();
    // A page in a process of its own keeps only itself awake. That process has
    // not started yet, so its id is 0; a shared one has the id of `view`.
    let page = related_page(view).filter(|page| process_id(&page.view) == process_id(view));
    if page.is_none() {
        UNSUPPORTED.call_once(|| {
            eprintln!("[crystal-native] background work: this WebKit cannot keep a page out of sight at full speed");
        });
    }
    page
}

fn related_page(view: &WKWebView) -> Option<ForegroundPage> {
    let mtm = MainThreadMarker::new()?;
    // SAFETY: live objects on the main thread; both private setters are probed
    // first and take one view and one BOOL. WebKit requires related views to
    // share their process pool and data store.
    unsafe {
        let configuration = WKWebViewConfiguration::new(mtm);
        let preferences = configuration.preferences();
        if !configuration.respondsToSelector(sel!(_setRelatedWebView:))
            || !preferences
                .respondsToSelector(sel!(_setPageVisibilityBasedProcessSuppressionEnabled:))
        {
            return None;
        }
        let own = view.configuration();
        let pool: Retained<AnyObject> = msg_send![&*own, processPool];
        let _: () = msg_send![&*configuration, setProcessPool: &*pool];
        configuration.setWebsiteDataStore(&own.websiteDataStore());
        let _: () = msg_send![&*configuration, _setRelatedWebView: view];
        // The app page's own policy; macOS 13 has none.
        if preferences.respondsToSelector(sel!(setInactiveSchedulingPolicy:)) {
            preferences.setInactiveSchedulingPolicy(WKInactiveSchedulingPolicy::Throttle);
        }
        let _: () = msg_send![
            &*preferences,
            _setPageVisibilityBasedProcessSuppressionEnabled: false
        ];
        Some(ForegroundPage {
            view: WKWebView::initWithFrame_configuration(mtm.alloc(), NSRect::ZERO, &configuration),
            world: WKContentWorld::worldWithName(&NSString::from_str(WORLD), mtm),
        })
    }
}

/// 0 while the view's process has not started; `None` when this WebKit does not
/// say, which is then the answer for every view.
fn process_id(view: &WKWebView) -> Option<i32> {
    if !view.respondsToSelector(sel!(_webProcessIdentifier)) {
        return None;
    }
    // SAFETY: probed above; answers a pid.
    Some(unsafe { msg_send![view, _webProcessIdentifier] })
}

impl ForegroundPage {
    /// WebKit holds a foreground activity for the page's process, and with it
    /// the network and GPU processes, until this call is answered, even past
    /// the page itself. So the page belongs to the call and goes with it.
    pub(super) fn hold(&self, generation: u64) {
        let page = self.clone();
        self.call(WAIT, move |error| {
            let _ = &page;
            let Some(lift) = WORK.with_borrow_mut(|work| work.settled(generation)) else {
                return;
            };
            end_activity(&lift);
            report("a hold ended early", error);
        });
    }

    pub(super) fn release(&self) {
        self.call(SETTLE, |error| {
            if error.is_some() {
                report("the page keeps running at full speed", error);
            }
        });
    }

    fn call(&self, body: &str, done: impl Fn(Option<&NSError>) + 'static) {
        let done = RcBlock::new(move |_: *mut AnyObject, error: *mut NSError| {
            // SAFETY: WebKit passes null or an error live for this call.
            done(unsafe { error.as_ref() });
        });
        // SAFETY: a live view on the main thread; WebKit copies the block.
        unsafe {
            self.view
                .callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                    &NSString::from_str(body),
                    None,
                    None,
                    &self.world,
                    Some(&done),
                );
        }
    }
}

fn report(what: &str, error: Option<&NSError>) {
    let reason = error.map(NSError::localizedDescription);
    eprintln!("[crystal-native] background work: {what}: {reason:?}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlapping_holds_share_one_lift_and_the_last_release_gives_it_back() {
        let mut work = BackgroundWork::new();
        assert_eq!(work.hold(1), Some(1));
        work.lifted("lift");
        assert_eq!(work.hold(2), None);
        assert_eq!(work.release(1), None);
        assert_eq!(work.release(2), Some("lift"));
        assert_eq!(work.release(2), None);
    }

    #[test]
    fn the_call_a_reloaded_page_left_behind_does_not_end_the_next_pages_hold() {
        let mut work = BackgroundWork::new();
        let first = work.hold(1).unwrap();
        work.lifted("first");
        assert_eq!(work.abandon(), Some("first"));
        let second = work.hold(1).unwrap();
        // WebKit may answer it while the next lift is made, or after.
        assert_eq!(work.settled(first), None);
        work.lifted("second");
        assert_eq!(work.settled(first), None);
        assert_eq!(work.hold(2), None);
        assert_eq!(work.release(2), None);
        assert_eq!(work.settled(second), Some("second"));
    }

    #[test]
    fn a_page_that_dies_while_holding_gives_the_lift_back() {
        let mut work = BackgroundWork::new();
        let held = work.hold(1).unwrap();
        work.lifted("lift");
        assert_eq!(work.hold(2), None);
        assert_eq!(work.settled(held), Some("lift"));
        // The next page's ids start over.
        assert_eq!(work.hold(1), Some(held + 1));
    }

    #[test]
    fn a_released_calls_own_end_changes_nothing() {
        let mut work = BackgroundWork::new();
        let held = work.hold(1).unwrap();
        work.lifted("lift");
        assert_eq!(work.release(1), Some("lift"));
        assert_eq!(work.settled(held), None);
    }
}
