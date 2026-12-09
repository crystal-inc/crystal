//! Whether a page's host name exists, asked of the system resolver before a
//! web import creates anything: a name that does not resolve can never load in
//! a capture session, so the import can fail at once instead of after a file
//! and its placeholder were made. Nothing is sent to the page's server; the
//! only traffic is the DNS query the capture would make anyway.
use std::{
    ffi::{c_void, CString},
    time::Duration,
};

use objc2::rc::Retained;
use objc2_foundation::{NSArray, NSDictionary, NSString, NSURL};

/// The longest a lookup may hold the import back. A slower answer is
/// `Unknown`, and the import goes ahead as if nothing had been asked.
pub(super) const LOOKUP_BOUND: Duration = Duration::from_millis(2_000);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum HostLookup {
    /// The name resolves, or the host is an address that needs no lookup.
    Resolves,
    /// The resolver says the name does not exist (or has no address).
    Unresolvable,
    /// Anything else: a resolver failure, a malformed address, no answer in time.
    Unknown,
}

impl HostLookup {
    pub(super) fn wire(self) -> &'static str {
        match self {
            Self::Resolves => "resolves",
            Self::Unresolvable => "unresolvable",
            Self::Unknown => "unknown",
        }
    }
}

/// The host name a lookup is about: `None` for anything that is not an
/// http(s) URL with a domain (an IP literal resolves by itself).
pub(super) fn lookup_name(url: &str) -> Result<Option<String>, ()> {
    let url = url::Url::parse(url).map_err(|_| ())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(());
    }
    Ok(match url.host() {
        Some(url::Host::Domain(name)) => Some(name.trim_end_matches('.').to_owned()),
        Some(_) => None,
        None => return Err(()),
    })
}

/// Asks the system resolver, blocking: run it off the main thread.
pub(super) fn resolve(name: &str) -> HostLookup {
    let Ok(node) = CString::new(name) else {
        return HostLookup::Unknown;
    };
    let mut hints: libc::addrinfo = unsafe { std::mem::zeroed() };
    hints.ai_family = libc::AF_UNSPEC;
    hints.ai_socktype = libc::SOCK_STREAM;
    let mut found: *mut libc::addrinfo = std::ptr::null_mut();
    let code = unsafe { libc::getaddrinfo(node.as_ptr(), std::ptr::null(), &hints, &mut found) };
    if !found.is_null() {
        unsafe { libc::freeaddrinfo(found) };
    }
    classify(code)
}

fn classify(code: libc::c_int) -> HostLookup {
    match code {
        0 => HostLookup::Resolves,
        libc::EAI_NONAME | libc::EAI_NODATA => HostLookup::Unresolvable,
        _ => HostLookup::Unknown,
    }
}

/// A proxy may resolve names this device cannot, so a denied name only counts
/// when `url` reaches the network directly; the capture decides otherwise.
fn behind_proxy(answer: HostLookup, proxied: impl FnOnce() -> bool) -> HostLookup {
    match answer {
        HostLookup::Unresolvable if proxied() => HostLookup::Unknown,
        answer => answer,
    }
}

#[link(name = "CFNetwork", kind = "framework")]
unsafe extern "C" {
    fn CFNetworkCopySystemProxySettings() -> *mut c_void;
    fn CFNetworkCopyProxiesForURL(url: *const c_void, settings: *const c_void) -> *mut c_void;
    static kCFProxyTypeKey: *const c_void;
    static kCFProxyTypeNone: *const c_void;
}

/// Whether the system proxy settings (manual, PAC or auto-discovery) send
/// `url` anywhere but straight to its host. Unreadable settings count as none.
fn system_proxy_for(url: &str) -> bool {
    let Some(url) = NSURL::URLWithString(&NSString::from_str(url)) else {
        return false;
    };
    // SAFETY: both Copy functions return +1 CF objects (or null), toll-free
    // bridged to the Foundation types they are adopted as; the keys are constants.
    unsafe {
        let Some(settings) =
            Retained::from_raw(CFNetworkCopySystemProxySettings() as *mut NSDictionary)
        else {
            return false;
        };
        let Some(proxies) = Retained::from_raw(CFNetworkCopyProxiesForURL(
            Retained::as_ptr(&url).cast(),
            Retained::as_ptr(&settings).cast(),
        ) as *mut NSArray<NSDictionary>) else {
            return false;
        };
        let type_key = &*(kCFProxyTypeKey as *const NSString);
        let none = &*(kCFProxyTypeNone as *const NSString);
        proxies.iter().any(|proxy| {
            proxy
                .objectForKey(type_key)
                .and_then(|kind| kind.downcast::<NSString>().ok())
                .is_some_and(|kind| !kind.isEqualToString(none))
        })
    }
}

/// `url`'s host, looked up within [`LOOKUP_BOUND`].
pub(super) async fn lookup(url: &str) -> HostLookup {
    let name = match lookup_name(url) {
        Ok(Some(name)) => name,
        Ok(None) => return HostLookup::Resolves,
        Err(()) => return HostLookup::Unknown,
    };
    let url = url.to_owned();
    let task = tokio::task::spawn_blocking(move || {
        behind_proxy(resolve(&name), || system_proxy_for(&url))
    });
    match tokio::time::timeout(LOOKUP_BOUND, task).await {
        Ok(Ok(answer)) => answer,
        // The blocking lookup ends on its own, bounded by the resolver.
        _ => HostLookup::Unknown,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_name_the_resolver_denies_is_unresolvable() {
        assert_eq!(classify(0), HostLookup::Resolves);
        assert_eq!(classify(libc::EAI_NONAME), HostLookup::Unresolvable);
        assert_eq!(classify(libc::EAI_NODATA), HostLookup::Unresolvable);
        assert_eq!(classify(libc::EAI_AGAIN), HostLookup::Unknown);
        assert_eq!(classify(libc::EAI_FAIL), HostLookup::Unknown);
    }

    #[test]
    fn a_proxied_url_leaves_a_denied_name_to_the_capture() {
        assert_eq!(
            behind_proxy(HostLookup::Unresolvable, || true),
            HostLookup::Unknown
        );
        assert_eq!(
            behind_proxy(HostLookup::Unresolvable, || false),
            HostLookup::Unresolvable
        );
        assert_eq!(
            behind_proxy(HostLookup::Resolves, || unreachable!()),
            HostLookup::Resolves
        );
        assert_eq!(
            behind_proxy(HostLookup::Unknown, || unreachable!()),
            HostLookup::Unknown
        );
    }

    #[test]
    fn the_system_proxy_check_reads_this_machine_without_failing() {
        assert!(!system_proxy_for("not a url"));
        // The answer depends on this Mac's settings; reading them must not crash.
        let _ = system_proxy_for("https://crystal-probe.invalid/");
    }

    #[test]
    fn names_come_from_http_urls_and_addresses_need_no_lookup() {
        assert_eq!(
            lookup_name("https://www.Example.com./path?q=1"),
            Ok(Some("www.example.com".into()))
        );
        assert_eq!(lookup_name("http://127.0.0.1:8080/"), Ok(None));
        assert_eq!(lookup_name("http://[::1]/"), Ok(None));
        assert_eq!(lookup_name("file:///etc/hosts"), Err(()));
        assert_eq!(lookup_name("not a url"), Err(()));
    }

    #[test]
    fn a_reserved_invalid_name_does_not_resolve() {
        // RFC 6761: `.invalid` never resolves, so this needs no network.
        assert_eq!(resolve("crystal-probe.invalid"), HostLookup::Unresolvable);
        assert_eq!(resolve("localhost"), HostLookup::Resolves);
    }
}
