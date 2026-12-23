//! The guest profile the browser and every hidden capture session share, and
//! the address policy no guest may leave.
use objc2::{rc::Retained, AnyThread, MainThreadMarker};
use objc2_foundation::{NSString, NSUUID};
use objc2_web_kit::{WKWebViewConfiguration, WKWebsiteDataStore};
use sha2::{Digest, Sha256};
use std::cell::RefCell;

thread_local! {
    // One guest-only store, also on macOS 13, so every session shares a login.
    static PROFILE: RefCell<Option<Retained<WKWebsiteDataStore>>> = const { RefCell::new(None) };
}

/// A full HTTP(S) address with a host, no credentials and no denied origin.
pub(super) fn allowed_url(value: &str, denied: &[url::Origin]) -> bool {
    let full_scheme = value
        .get(..7)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("http://"))
        || value
            .get(..8)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("https://"));
    if !full_scheme {
        return false;
    }
    url::Url::parse(value).is_ok_and(|url| {
        matches!(url.scheme(), "http" | "https")
            && url.host().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && !denied.contains(&url.origin())
    })
}
fn profile(identifier: &str) -> Retained<WKWebsiteDataStore> {
    PROFILE.with(|profile| {
        let mut profile = profile.borrow_mut();
        profile.get_or_insert_with(|| unsafe {
            if objc2::available!(macos = 14.0) {
                let hash = Sha256::digest(format!("{identifier}/browser-profile/v1"));
                let uuid = format!("{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-4{:01x}{:02x}-a{:01x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}", hash[0],hash[1],hash[2],hash[3],hash[4],hash[5],hash[6]&15,hash[7],hash[8]&15,hash[9],hash[10],hash[11],hash[12],hash[13],hash[14],hash[15]);
                let uuid = NSUUID::initWithUUIDString(NSUUID::alloc(), &NSString::from_str(&uuid)).expect("valid profile UUID");
                WKWebsiteDataStore::dataStoreForIdentifier(&uuid, MainThreadMarker::new().expect("profile main thread"))
            } else { WKWebsiteDataStore::nonPersistentDataStore(MainThreadMarker::new().expect("profile main thread")) }
        }).clone()
    })
}
/// Origins no guest may navigate to: the trusted document's own dev server.
pub(super) fn denied_origins(app: &tauri::AppHandle) -> Vec<url::Origin> {
    app.config()
        .build
        .dev_url
        .as_ref()
        .map(|url| url.origin())
        .into_iter()
        .collect()
}
/// A configuration on the shared guest profile, as the browser and every
/// capture session start, so a page answers all of them alike, login included.
pub(super) fn guest_configuration(
    identifier: &str,
    mtm: MainThreadMarker,
) -> Retained<WKWebViewConfiguration> {
    let config = unsafe { WKWebViewConfiguration::new(mtm) };
    unsafe {
        config.setWebsiteDataStore(&profile(identifier));
        // WK's macOS UA omits Safari, so sites can serve a legacy, fixed-width
        // layout. Preserve the system WebKit UA and append its frozen Safari
        // compatibility token; keep it stable across resize to retain page state.
        config.setApplicationNameForUserAgent(Some(&NSString::from_str("Safari/605.1.15")));
        // A page opens another only when it is pressed, never on its own.
        config
            .preferences()
            .setJavaScriptCanOpenWindowsAutomatically(false);
    }
    config
}
/// Releases the shared profile.
pub fn shutdown() {
    PROFILE.with(|profile| {
        profile.borrow_mut().take();
    });
}
