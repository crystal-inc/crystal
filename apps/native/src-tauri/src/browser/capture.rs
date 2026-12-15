//! What the hidden capture sessions (`capture_session.rs`) share: the isolated
//! content world their scripts run in, the profile-cookie fetch, PNG encoding
//! and the size cap on what crosses to the trusted document.
use super::asset_fetch::{self, AssetClient, FetchKind};
use base64::Engine;
use objc2::{rc::Retained, MainThreadMarker};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
use objc2_foundation::{NSArray, NSDictionary, NSHTTPCookie, NSString};
use objc2_web_kit::{WKContentWorld, WKHTTPCookieStore};
use std::{cell::RefCell, ptr::NonNull};

const WORLD: &str = "crystal-capture";

/// A web view snapshot as a PNG `data:` URL.
pub(super) fn png_data_url(image: &NSImage) -> Option<String> {
    let tiff = image.TIFFRepresentation()?;
    let bitmap = NSBitmapImageRep::imageRepWithData(&tiff)?;
    let png = unsafe {
        bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
    }?;
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png.to_vec())
    ))
}

pub(super) fn world(mtm: MainThreadMarker) -> Retained<WKContentWorld> {
    unsafe { WKContentWorld::worldWithName(&NSString::from_str(WORLD), mtm) }
}

/// A capture session's evaluate result larger than this is refused rather
/// than handed to the trusted document.
pub(super) const MAX_CAPTURE_BYTES: usize = 32 * 1024 * 1024;
pub(super) fn within_capture_limits(len: usize) -> bool {
    len <= MAX_CAPTURE_BYTES
}

/// A cookie's SameSite attribute, as the guest profile stores it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum SameSite {
    None,
    Lax,
    Strict,
}
/// `NSHTTPCookie.sameSitePolicy`: `lax`, `strict`, or nil. An unset (or
/// unrecognised) policy is treated as Lax, WebKit's default.
pub(super) fn same_site_policy(policy: Option<&str>) -> SameSite {
    match policy.map(str::to_ascii_lowercase).as_deref() {
        Some("strict") => SameSite::Strict,
        Some("none") => SameSite::None,
        _ => SameSite::Lax,
    }
}
/// One cookie of the guest profile, in the store's order.
pub(super) struct StoredCookie {
    pub(super) domain: String,
    pub(super) path: String,
    pub(super) name: String,
    pub(super) value: String,
    pub(super) secure: bool,
    pub(super) same_site: SameSite,
}

/// The `Cookie` header the guest profile would send to `url` for an image the
/// page at `page_origin` asked for: domain match (host-only cookies exact,
/// `.domain` cookies also on subdomains), RFC 6265 path match on segment
/// boundaries, secure cookies over https only, and Lax/Strict cookies only
/// when the asset is on the page's own origin. Origin equality stands in for
/// "same site" deliberately: without a public-suffix list it can only ever
/// send fewer cookies than the browser would, never more.
pub(super) fn cookie_header(
    cookies: &[StoredCookie],
    url: &tauri::Url,
    page_origin: &url::Origin,
) -> Option<String> {
    let host = url.host_str()?.to_ascii_lowercase();
    let secure = url.scheme() == "https";
    let same_origin = url.origin() == *page_origin;
    let path = url.path();
    let pairs: Vec<String> = cookies
        .iter()
        .filter(|cookie| {
            let domain = cookie.domain.to_ascii_lowercase();
            let bare = domain.trim_start_matches('.');
            let domain_ok = host == bare
                || (domain.starts_with('.')
                    && host
                        .strip_suffix(bare)
                        .is_some_and(|rest| rest.ends_with('.')));
            let cookie_path = cookie.path.as_str();
            let path_ok = path == cookie_path
                || (path.starts_with(cookie_path)
                    && (cookie_path.ends_with('/') || path[cookie_path.len()..].starts_with('/')));
            let same_site_ok = same_origin || cookie.same_site == SameSite::None;
            domain_ok && path_ok && (!cookie.secure || secure) && same_site_ok
        })
        .map(|cookie| format!("{}={}", cookie.name, cookie.value))
        .collect();
    (!pairs.is_empty()).then(|| pairs.join("; "))
}

/// One native asset fetch made on behalf of a page in a guest profile.
pub(super) struct ProfileFetch {
    pub(super) url: tauri::Url,
    pub(super) kind: FetchKind,
    /// The page that asked; Lax/Strict cookies go only to assets on this origin.
    pub(super) page_origin: url::Origin,
    /// The guest's own `navigator.userAgent`, so servers answer as they do the page.
    pub(super) user_agent: Option<String>,
    /// The session's client, which also carries where fetches may go.
    pub(super) client: AssetClient,
}

/// Fetches `request` with the cookies `store` would send for it (`cookie_header`)
/// and calls `done` exactly once, on the main thread, with the asset's `data:`
/// URL or `None`. `asset_fetch` owns which addresses are reachable; a refused
/// target answers at once, before the cookie store is read.
pub(super) fn fetch_with_profile_cookies(
    store: &WKHTTPCookieStore,
    request: ProfileFetch,
    done: impl FnOnce(Option<String>) + 'static,
) {
    if !asset_fetch::target_allowed(&request.url, request.client.policy()) {
        return done(None);
    }
    let pending = RefCell::new(Some((request, done)));
    let with_cookies = block2::RcBlock::new(move |cookies: NonNull<NSArray<NSHTTPCookie>>| {
        let Some((request, done)) = pending.borrow_mut().take() else {
            return;
        };
        let jar: Vec<_> = unsafe { cookies.as_ref() }
            .iter()
            .map(|cookie| StoredCookie {
                domain: cookie.domain().to_string(),
                path: cookie.path().to_string(),
                name: cookie.name().to_string(),
                value: cookie.value().to_string(),
                secure: cookie.isSecure(),
                same_site: same_site_policy(
                    cookie
                        .sameSitePolicy()
                        .map(|policy| policy.to_string())
                        .as_deref(),
                ),
            })
            .collect();
        let cookie = cookie_header(&jar, &request.url, &request.page_origin);
        let mtm = MainThreadMarker::new().expect("cookie store completes on the main thread");
        // `done` is main-thread-only; it travels through the fetch bound to it.
        let done = dispatch2::MainThreadBound::new(done, mtm);
        let ProfileFetch {
            url,
            kind,
            user_agent,
            client,
            ..
        } = request;
        tauri::async_runtime::spawn(async move {
            let asset = asset_fetch::fetch(url, kind, cookie, user_agent, &client).await;
            dispatch2::DispatchQueue::main().exec_async(move || {
                let mtm = MainThreadMarker::new().expect("main queue runs on the main thread");
                (done.into_inner(mtm))(asset);
            });
        });
    });
    unsafe { store.getAllCookies(&with_cookies) };
}

#[cfg(test)]
mod tests {
    use super::*;
    fn cookie(domain: &str, path: &str, name: &str, value: &str, secure: bool) -> StoredCookie {
        StoredCookie {
            domain: domain.into(),
            path: path.into(),
            name: name.into(),
            value: value.into(),
            secure,
            same_site: SameSite::None,
        }
    }
    fn same_site(name: &str, same_site: SameSite) -> StoredCookie {
        StoredCookie {
            same_site,
            ..cookie(".example.com", "/", name, "1", false)
        }
    }
    fn url(value: &str) -> tauri::Url {
        tauri::Url::parse(value).unwrap()
    }
    /// A page on another origin: SameSite=None cookies only.
    fn elsewhere() -> url::Origin {
        url("https://page.test/").origin()
    }
    #[test]
    fn cookie_header_matches_domain_path_and_secure() {
        let jar = vec![
            cookie(".example.com", "/", "a", "1", false),
            cookie("example.com", "/app", "b", "2", false),
            cookie("other.com", "/", "x", "9", false),
            cookie(".example.com", "/", "s", "3", true),
        ];
        let http = url("http://img.example.com/app/logo.png");
        assert_eq!(
            cookie_header(&jar, &http, &elsewhere()).as_deref(),
            Some("a=1")
        );
        let https = url("https://example.com/app/x.png");
        assert_eq!(
            cookie_header(&jar, &https, &elsewhere()).as_deref(),
            Some("a=1; b=2; s=3")
        );
    }
    #[test]
    fn cookie_paths_match_on_segment_boundaries() {
        let jar = vec![
            cookie("example.com", "/app", "b", "2", false),
            cookie("example.com", "/app/", "d", "4", false),
        ];
        let sibling = url("http://example.com/application/x.png");
        assert_eq!(cookie_header(&jar, &sibling, &elsewhere()), None);
        let exact = url("http://example.com/app");
        assert_eq!(
            cookie_header(&jar, &exact, &elsewhere()).as_deref(),
            Some("b=2")
        );
    }
    #[test]
    fn host_only_cookies_skip_subdomains_and_lookalikes() {
        let jar = vec![
            cookie("example.com", "/", "h", "1", false),
            cookie(".example.com", "/", "d", "2", false),
        ];
        let sub = url("http://img.example.com/x.png");
        assert_eq!(
            cookie_header(&jar, &sub, &elsewhere()).as_deref(),
            Some("d=2")
        );
        let lookalike = url("http://badexample.com/x.png");
        assert_eq!(cookie_header(&jar, &lookalike, &elsewhere()), None);
    }
    #[test]
    fn same_site_cookies_go_only_to_the_page_origin() {
        let jar = vec![
            same_site("lax", SameSite::Lax),
            same_site("strict", SameSite::Strict),
            same_site("none", SameSite::None),
        ];
        let asset = url("https://cdn.example.com/a.png");
        // Same origin as the page: every cookie the browser itself would send.
        assert_eq!(
            cookie_header(&jar, &asset, &url("https://cdn.example.com/page").origin()).as_deref(),
            Some("lax=1; strict=1; none=1")
        );
        // Another origin, even on the same site or another port: SameSite=None only.
        for page in [
            "https://www.example.com/",
            "https://cdn.example.com:8443/",
            "http://cdn.example.com/",
        ] {
            assert_eq!(
                cookie_header(&jar, &asset, &url(page).origin()).as_deref(),
                Some("none=1"),
                "{page}"
            );
        }
        // An opaque page origin (a frame preview) matches no asset origin.
        assert_eq!(
            cookie_header(&jar, &asset, &url("about:blank").origin()).as_deref(),
            Some("none=1")
        );
    }
    #[test]
    fn an_unset_same_site_policy_is_lax() {
        assert_eq!(same_site_policy(None), SameSite::Lax);
        assert_eq!(same_site_policy(Some("lax")), SameSite::Lax);
        assert_eq!(same_site_policy(Some("Strict")), SameSite::Strict);
        assert_eq!(same_site_policy(Some("none")), SameSite::None);
        assert_eq!(same_site_policy(Some("bogus")), SameSite::Lax);
    }
    #[test]
    fn capture_size_cap_is_32_mib() {
        assert!(within_capture_limits(32 * 1024 * 1024));
        assert!(!within_capture_limits(32 * 1024 * 1024 + 1));
    }
}
