//! A privacy check before sending an address to server capture. The service
//! still owns its independent network policy, including DNS and redirects.
use super::{public_address::is_public_ip, types::web_address};
use std::net::IpAddr;
use std::time::Duration;

/// Local-only names and bare labels must not enter DNS search domains.
fn public_name(name: &str) -> bool {
    let name = name.strip_suffix('.').unwrap_or(name);
    let Some((_, suffix)) = name.rsplit_once('.') else {
        return false;
    };
    !matches!(
        suffix,
        "localhost" | "local" | "internal" | "lan" | "home" | "arpa" | "test" | "invalid" | "onion"
    ) && name.len() <= 253
        && name.split('.').all(|label| {
            (1..=63).contains(&label.len())
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
}

/// Disclosing a target is more restrictive than connecting to a pinned
/// public asset IP. Refuse special-purpose ranges and transition tunnels.
fn shareable(ip: IpAddr) -> bool {
    if !is_public_ip(ip) {
        return false;
    }
    match ip.to_canonical() {
        IpAddr::V4(ip) => {
            !ip.is_documentation()
                && !matches!(
                    ip.octets(),
                    [192, 0, 0, _] | [192, 88, 99, _] | [198, 18 | 19, ..]
                )
        }
        IpAddr::V6(ip) => {
            let [first, second, ..] = ip.segments();
            // Current global unicast allocation, excluding IETF protocol
            // assignments, 6to4 and documentation ranges.
            first & 0xe000 == 0x2000
                && !(first == 0x2001 && second < 0x200)
                && first != 0x2002
                && !(first == 0x2001 && second == 0xdb8)
                && !(first == 0x3fff && second <= 0x0fff)
        }
    }
}

pub(super) async fn classify(origin: &str) -> &'static str {
    let Some(url) = web_address(origin) else {
        return "private";
    };
    // Only the canonical origin crosses this boundary, never the path,
    // query, fragment, credentials or a textual URL wrapper.
    if url.origin().ascii_serialization() != origin || url.port() == Some(0) {
        return "private";
    }
    let public = match url.host() {
        Some(url::Host::Ipv4(ip)) => shareable(ip.into()),
        Some(url::Host::Ipv6(ip)) => shareable(ip.into()),
        Some(url::Host::Domain(name)) if public_name(name) => {
            let lookup = tokio::net::lookup_host((name, 0));
            let Ok(Ok(mut addresses)) = tokio::time::timeout(Duration::from_secs(2), lookup).await
            else {
                return "unknown";
            };
            let Some(first) = addresses.next() else {
                return "unknown";
            };
            shareable(first.ip()) && addresses.all(|address| shareable(address.ip()))
        }
        _ => false,
    };
    if public {
        "public"
    } else {
        "private"
    }
}
