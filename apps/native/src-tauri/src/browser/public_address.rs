//! Public-address rules shared by native asset loads and the desktop check
//! before disclosing a page URL to server capture.
use std::net::{IpAddr, Ipv4Addr};

/// Globally routable unicast only: no loopback, private, shared (CGNAT),
/// link-local, unspecified, multicast, broadcast or reserved space, including
/// IPv4 addresses smuggled inside IPv6 (mapped, compatible, NAT64). The
/// tunnelling prefixes 6to4 (`2002::/16`) and Teredo (`2001::/32`) are NOT
/// unwrapped: their embedded IPv4 address is not checked, so such an address
/// counts as public whatever IPv4 it carries.
pub(super) fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => public_v4(ip),
        IpAddr::V6(ip) => {
            if let Some(v4) = ip.to_ipv4_mapped() {
                return public_v4(v4);
            }
            let s = ip.segments();
            if s[..6] == [0, 0, 0, 0, 0, 0] {
                // `::`, `::1` and the deprecated IPv4-compatible `::a.b.c.d`.
                return false;
            }
            if s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
                // The NAT64 well-known prefix reaches the embedded IPv4 address.
                return public_v4(Ipv4Addr::new(
                    (s[6] >> 8) as u8,
                    s[6] as u8,
                    (s[7] >> 8) as u8,
                    s[7] as u8,
                ));
            }
            !(ip.is_unspecified()
                || ip.is_loopback()
                || ip.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00 // unique local fc00::/7
                || (s[0] & 0xffc0) == 0xfe80) // link-local fe80::/10
        }
    }
}
fn public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    !(a == 0
        || ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_multicast()
        || ip.is_broadcast()
        || a >= 240
        || (a == 100 && (64..128).contains(&b)))
}
