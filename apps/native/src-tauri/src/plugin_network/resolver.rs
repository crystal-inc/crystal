use std::{
    collections::BTreeSet,
    net::{IpAddr, SocketAddr, ToSocketAddrs},
    sync::LazyLock,
};

use ipnet::IpNet;

use super::PluginNetworkError;

static DENIED_NETWORKS: LazyLock<Vec<IpNet>> = LazyLock::new(|| {
    [
        "0.0.0.0/8",
        "10.0.0.0/8",
        "100.64.0.0/10",
        "127.0.0.0/8",
        "169.254.0.0/16",
        "172.16.0.0/12",
        "192.0.0.0/24",
        "192.0.2.0/24",
        "192.168.0.0/16",
        "198.18.0.0/15",
        "198.51.100.0/24",
        "203.0.113.0/24",
        "224.0.0.0/4",
        "240.0.0.0/4",
        "::/128",
        "::1/128",
        "fc00::/7",
        "fe80::/10",
        "ff00::/8",
        "2001:db8::/32",
    ]
    .into_iter()
    .map(|value| value.parse().expect("static network policy"))
    .collect()
});

pub fn is_public_address(address: IpAddr) -> bool {
    let normalized = match address {
        IpAddr::V6(value) => value.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(address),
        _ => address,
    };
    !DENIED_NETWORKS
        .iter()
        .any(|network| network.contains(&normalized))
}

pub fn resolve_public(
    hostname: &str,
    port: u16,
    allow_local_network: bool,
) -> Result<Vec<SocketAddr>, PluginNetworkError> {
    let addresses: BTreeSet<_> = (hostname, port)
        .to_socket_addrs()
        .map_err(|_| PluginNetworkError::DnsFailure)?
        .collect();
    if addresses.is_empty() {
        return Err(PluginNetworkError::DnsFailure);
    }
    if !allow_local_network
        && addresses
            .iter()
            .any(|address| !is_public_address(address.ip()))
    {
        return Err(PluginNetworkError::AddressDenied);
    }
    Ok(addresses.into_iter().collect())
}

#[cfg(test)]
mod tests {
    use super::is_public_address;

    #[test]
    fn blocks_every_non_public_address_class() {
        for value in [
            "127.0.0.1",
            "10.0.0.1",
            "100.64.0.1",
            "169.254.169.254",
            "192.168.1.1",
            "224.0.0.1",
            "::1",
            "::",
            "fe80::1",
            "fc00::1",
            "::ffff:127.0.0.1",
        ] {
            assert!(!is_public_address(value.parse().unwrap()), "{value}");
        }
        for value in ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"] {
            assert!(is_public_address(value.parse().unwrap()), "{value}");
        }
    }
}
