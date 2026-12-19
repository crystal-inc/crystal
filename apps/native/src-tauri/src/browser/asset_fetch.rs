//! The native asset fetch a capture falls back to when the page itself could not
//! read an asset (no CORS). It carries the guest profile's cookies, so it is a
//! request the PAGE chose and Crystal makes: page CSS can name any URL. Only
//! public http(s) hosts are reachable (checked on the URL, again on every
//! address DNS returns (the connection only ever uses those), and again on every
//! redirect hop) and only bodies of the requested [`FetchKind`] under its byte
//! cap come back.
use base64::Engine;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use std::{
    net::{IpAddr, Ipv4Addr, SocketAddr, ToSocketAddrs},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    },
    time::Duration,
};

/// What a fetch is for. Each kind accepts only its own media types and has its
/// own byte cap (the page applies the same budgets, `capture-limits.ts`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum FetchKind {
    Image,
    Font,
    Stylesheet,
}
impl FetchKind {
    /// The lower-case wire name a caller sends (`"image" | "font" | "stylesheet"`).
    pub(super) fn parse(value: &str) -> Option<Self> {
        match value {
            "image" => Some(Self::Image),
            "font" => Some(Self::Font),
            "stylesheet" => Some(Self::Stylesheet),
            _ => None,
        }
    }
    /// Raw body bytes one fetch of this kind may return.
    pub(super) fn max_bytes(self) -> usize {
        match self {
            Self::Image => 12_000_000,
            Self::Font => 5_000_000,
            Self::Stylesheet => 2_000_000,
        }
    }
    pub(super) fn accept(self) -> &'static str {
        match self {
            Self::Image => "image/*",
            Self::Font => "font/*, application/font-woff2, application/font-woff, application/x-font-ttf, application/x-font-otf, application/vnd.ms-fontobject, application/octet-stream;q=0.5",
            Self::Stylesheet => "text/css",
        }
    }
    /// The `type/subtype` of a Content-Type this kind accepts, lowercased, or
    /// `None`. Only token characters survive, so it is safe inside a `data:` URL.
    pub(super) fn media_type(self, content_type: &str) -> Option<String> {
        let essence = media_essence(content_type)?;
        let accepted = match self {
            Self::Image => essence.starts_with("image/"),
            Self::Font => {
                essence.starts_with("font/")
                    || matches!(
                        essence.as_str(),
                        "application/font-woff"
                            | "application/font-woff2"
                            | "application/x-font-ttf"
                            | "application/x-font-otf"
                            | "application/vnd.ms-fontobject"
                            | "application/octet-stream"
                    )
            }
            Self::Stylesheet => essence == "text/css",
        };
        accepted.then_some(essence)
    }
}
/// A Content-Type's lowercased `type/subtype`, both halves non-empty tokens.
fn media_essence(content_type: &str) -> Option<String> {
    let essence = content_type.split(';').next()?.trim().to_ascii_lowercase();
    let (kind, subtype) = essence.split_once('/')?;
    let token = |c: char| c.is_ascii_alphanumeric() || "!#$&-^_.+".contains(c);
    let valid = |part: &str| !part.is_empty() && part.chars().all(token);
    (valid(kind) && valid(subtype)).then_some(essence)
}
const TIMEOUT: Duration = Duration::from_secs(10);
const MAX_REDIRECTS: usize = 5;

/// Which non-public addresses a guest may still fetch from. Production guests
/// use the default, which exempts none; only a native test harness that serves
/// its fixture on loopback names its exact socket addresses. Nothing reachable
/// from the trusted document or the guest page can change it.
#[derive(Clone, Default)]
pub(super) struct AssetPolicy {
    exempt: Vec<SocketAddr>,
}
impl AssetPolicy {
    // Only the native probe constructs an exemption; the application never does.
    #[allow(dead_code)]
    pub(super) fn exempting(exempt: Vec<SocketAddr>) -> Self {
        Self { exempt }
    }
}

/// Whether a URL may be fetched at all, before any DNS lookup: http(s), no
/// credentials, not a local name, and an IP literal only when it is public.
pub(super) fn target_allowed(url: &tauri::Url, policy: &AssetPolicy) -> bool {
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return false;
    }
    let ip = match url.host() {
        Some(url::Host::Domain(name)) => {
            let name = name.trim_end_matches('.').to_ascii_lowercase();
            return name != "localhost" && !name.ends_with(".localhost");
        }
        Some(url::Host::Ipv4(ip)) => IpAddr::V4(ip),
        Some(url::Host::Ipv6(ip)) => IpAddr::V6(ip),
        None => return false,
    };
    let port = url.port_or_known_default().unwrap_or(0);
    is_public_ip(ip) || policy.exempt.contains(&SocketAddr::new(ip, port))
}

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

/// Resolves names the system way, then keeps only public addresses: a name
/// that points at the local network is refused even when the URL looked fine.
struct PublicResolver;
impl Resolve for PublicResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_owned();
        Box::pin(async move {
            let addrs = tokio::task::spawn_blocking(move || {
                (host.as_str(), 0)
                    .to_socket_addrs()
                    .map(Iterator::collect::<Vec<_>>)
            })
            .await??;
            let public: Vec<SocketAddr> = addrs
                .into_iter()
                .filter(|addr| is_public_ip(addr.ip()))
                .collect();
            if public.is_empty() {
                return Err("asset host resolves only to non-public addresses".into());
            }
            Ok(Box::new(public.into_iter()) as Addrs)
        })
    }
}

/// How many asset clients this process has built. Observed by tests and the
/// native probe: a capture session builds one, however many assets it fetches.
static CLIENTS_BUILT: AtomicUsize = AtomicUsize::new(0);
#[allow(dead_code)]
pub(super) fn clients_built() -> usize {
    CLIENTS_BUILT.load(Ordering::Relaxed)
}

/// The client asset fetches use. TLS is configured exactly as the
/// application's other reqwest clients (`local_ai::provider_tools`): reqwest
/// is built with `rustls-no-provider`, so the process-wide ring provider is
/// installed first, and certificates verify against the platform trust store
/// through reqwest's `rustls-platform-verifier`.
fn asset_client(policy: &AssetPolicy) -> reqwest::Result<reqwest::Client> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let redirects = policy.clone();
    let client = reqwest::Client::builder()
        // A proxy would resolve the name itself, past the address check.
        .no_proxy()
        .dns_resolver(Arc::new(PublicResolver))
        .redirect(reqwest::redirect::Policy::custom(move |attempt| {
            if attempt.previous().len() >= MAX_REDIRECTS
                || !target_allowed(attempt.url(), &redirects)
            {
                attempt.error("asset redirect refused")
            } else {
                attempt.follow()
            }
        }))
        .connect_timeout(TIMEOUT)
        .timeout(TIMEOUT)
        .build()?;
    CLIENTS_BUILT.fetch_add(1, Ordering::Relaxed);
    Ok(client)
}

/// One capture session's asset client: built once when the session opens and
/// shared by every fetch it makes, so they reuse its DNS resolver, TLS setup
/// and pooled connections instead of paying for a new client each. Cloning
/// shares it. The address policy travels with it: the same rule gates every
/// request URL and every redirect hop the client follows.
#[derive(Clone)]
pub(super) struct AssetClient {
    client: reqwest::Client,
    policy: AssetPolicy,
}
impl AssetClient {
    pub(super) fn new(policy: AssetPolicy) -> reqwest::Result<Self> {
        Ok(Self {
            client: asset_client(&policy)?,
            policy,
        })
    }
    pub(super) fn policy(&self) -> &AssetPolicy {
        &self.policy
    }
}

/// Fetches one asset of `kind` through `client` as a `data:` URL, or `None` for
/// anything refused or failed.
pub(super) async fn fetch(
    url: tauri::Url,
    kind: FetchKind,
    cookie: Option<String>,
    user_agent: Option<String>,
    client: &AssetClient,
) -> Option<String> {
    if !target_allowed(&url, &client.policy) {
        return None;
    }
    let max_bytes = kind.max_bytes();
    let mut request = client
        .client
        .get(url)
        .header(reqwest::header::ACCEPT, kind.accept());
    if let Some(cookie) = cookie {
        request = request.header(reqwest::header::COOKIE, cookie);
    }
    if let Some(user_agent) = user_agent {
        request = request.header(reqwest::header::USER_AGENT, user_agent);
    }
    let mut response = request.send().await.ok()?;
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|len| len > max_bytes as u64)
    {
        return None;
    }
    let media_type = kind.media_type(
        response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)?
            .to_str()
            .ok()?,
    )?;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if body.len() + chunk.len() > max_bytes {
            return None;
        }
        body.extend_from_slice(&chunk);
    }
    Some(format!(
        "data:{media_type};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(body)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{IpAddr, SocketAddr};

    fn ip(value: &str) -> IpAddr {
        value.parse().unwrap()
    }
    fn allowed(url: &str) -> bool {
        target_allowed(&tauri::Url::parse(url).unwrap(), &AssetPolicy::default())
    }

    #[test]
    fn refuses_every_non_public_address() {
        for refused in [
            "127.0.0.1",
            "127.255.0.9",
            "10.0.0.1",
            "172.16.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "169.254.169.254",
            "0.0.0.0",
            "100.64.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::1",
            "::",
            "fc00::1",
            "fd12::1",
            "fe80::1",
            "ff02::1",
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.1",
            "64:ff9b::a9fe:a9fe",
            "::8.8.8.8",
        ] {
            assert!(!is_public_ip(ip(refused)), "{refused} must be refused");
        }
        for public in [
            "93.184.216.34",
            "172.32.0.1",
            "8.8.8.8",
            "2606:4700::1111",
            "::ffff:8.8.8.8",
            "64:ff9b::808:808",
        ] {
            assert!(is_public_ip(ip(public)), "{public} must be allowed");
        }
    }

    #[test]
    fn refuses_non_http_credentials_and_local_names() {
        assert!(allowed("https://cdn.example.com/a.png"));
        assert!(allowed("http://93.184.216.34/a.png"));
        for refused in [
            "ftp://example.com/a.png",
            "file:///etc/passwd",
            "data:image/png;base64,AA==",
            "https://user:pass@example.com/a.png",
            "https://user@example.com/a.png",
            "http://localhost/a.png",
            "http://LOCALHOST./a.png",
            "http://img.localhost/a.png",
            "http://127.0.0.1:8080/a.png",
            "http://[::1]/a.png",
            "http://169.254.169.254/latest/meta-data",
            "http://10.1.2.3/a.png",
            "http://[fe80::1]/a.png",
        ] {
            assert!(!allowed(refused), "{refused} must be refused");
        }
    }

    #[test]
    fn an_exempt_socket_address_is_the_only_exception() {
        let exempt: SocketAddr = "127.0.0.1:4321".parse().unwrap();
        let policy = AssetPolicy::exempting(vec![exempt]);
        let url = |value: &str| tauri::Url::parse(value).unwrap();
        assert!(target_allowed(&url("http://127.0.0.1:4321/a.png"), &policy));
        assert!(!target_allowed(
            &url("http://127.0.0.1:4322/a.png"),
            &policy
        ));
        assert!(!target_allowed(
            &url("http://localhost:4321/a.png"),
            &policy
        ));
        assert!(!target_allowed(&url("http://10.0.0.1:4321/a.png"), &policy));
    }

    #[test]
    fn the_asset_client_builds_with_the_applications_tls_configuration() {
        // `rustls-no-provider` has no built-in crypto provider: building an
        // https-capable client fails unless one is installed, which is what
        // `asset_client` does the same way the application's other clients do.
        assert!(AssetClient::new(AssetPolicy::default()).is_ok());
        assert!(rustls::crypto::CryptoProvider::get_default().is_some());
    }

    /// Serves `count` HTTP requests on loopback with a 1-byte GIF body.
    fn serve(count: usize) -> SocketAddr {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming().take(count) {
                let mut stream = stream.unwrap();
                let mut request = [0u8; 4096];
                let _ = stream.read(&mut request);
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: image/gif\r\nContent-Length: 1\r\nConnection: close\r\n\r\nG",
                );
            }
        });
        address
    }

    #[test]
    fn one_client_serves_every_fetch_of_a_session() {
        let address = serve(3);
        let client = AssetClient::new(AssetPolicy::exempting(vec![address])).unwrap();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        // Other tests build clients concurrently, so count only on this
        // thread's own calls: none of the fetches may build one.
        let before = clients_built();
        for path in ["a.gif", "b.gif", "c.gif"] {
            let url = tauri::Url::parse(&format!("http://{address}/{path}")).unwrap();
            let asset = runtime.block_on(fetch(url, FetchKind::Image, None, None, &client));
            assert_eq!(asset.as_deref(), Some("data:image/gif;base64,Rw=="));
        }
        let built_meanwhile = clients_built() - before;
        assert!(
            built_meanwhile <= 1,
            "fetches must reuse the session's client, but {built_meanwhile} were built"
        );
        // The policy still gates every request through the shared client.
        let refused = tauri::Url::parse("http://127.0.0.1:1/a.gif").unwrap();
        assert_eq!(
            runtime.block_on(fetch(refused, FetchKind::Image, None, None, &client)),
            None
        );
    }

    #[test]
    fn each_kind_parses_from_its_wire_name_only() {
        assert_eq!(FetchKind::parse("image"), Some(FetchKind::Image));
        assert_eq!(FetchKind::parse("font"), Some(FetchKind::Font));
        assert_eq!(FetchKind::parse("stylesheet"), Some(FetchKind::Stylesheet));
        for refused in ["Image", "Font", "css", "", "document"] {
            assert_eq!(FetchKind::parse(refused), None, "{refused}");
        }
    }

    #[test]
    fn font_bodies_are_accepted_only_for_fonts() {
        for accepted in [
            "font/woff2",
            "Font/TTF; charset=binary",
            "application/font-woff",
            "application/font-woff2",
            "application/x-font-ttf",
            "application/x-font-otf",
            "application/vnd.ms-fontobject",
            "application/octet-stream",
        ] {
            let essence = accepted
                .split(';')
                .next()
                .unwrap()
                .trim()
                .to_ascii_lowercase();
            assert_eq!(
                FetchKind::Font.media_type(accepted).as_deref(),
                Some(essence.as_str()),
                "{accepted}"
            );
            assert_eq!(FetchKind::Image.media_type(accepted), None, "{accepted}");
            assert_eq!(
                FetchKind::Stylesheet.media_type(accepted),
                None,
                "{accepted}"
            );
        }
        for refused in [
            "image/png",
            "text/css",
            "text/html",
            "font/",
            "application/json",
        ] {
            assert_eq!(FetchKind::Font.media_type(refused), None, "{refused}");
        }
    }

    #[test]
    fn stylesheets_are_text_css_only() {
        assert_eq!(
            FetchKind::Stylesheet
                .media_type("text/css; charset=utf-8")
                .as_deref(),
            Some("text/css")
        );
        for refused in [
            "text/plain",
            "text/html",
            "image/png",
            "font/woff2",
            "application/octet-stream",
        ] {
            assert_eq!(FetchKind::Stylesheet.media_type(refused), None, "{refused}");
        }
        assert_eq!(FetchKind::Image.media_type("text/css"), None);
        assert_eq!(FetchKind::Font.media_type("text/css"), None);
        assert_eq!(
            FetchKind::Image.media_type("image/png").as_deref(),
            Some("image/png")
        );
    }

    #[test]
    fn each_kind_has_its_own_byte_cap_and_accept_header() {
        assert_eq!(FetchKind::Image.max_bytes(), 12_000_000);
        assert_eq!(FetchKind::Font.max_bytes(), 5_000_000);
        assert_eq!(FetchKind::Stylesheet.max_bytes(), 2_000_000);
        assert_eq!(FetchKind::Image.accept(), "image/*");
        assert_eq!(FetchKind::Stylesheet.accept(), "text/css");
        assert!(FetchKind::Font.accept().contains("font/*"));
    }

    #[test]
    fn image_content_types_only() {
        let image = |value: &str| FetchKind::Image.media_type(value);
        assert_eq!(image("image/png").as_deref(), Some("image/png"));
        assert_eq!(image("Image/GIF; charset=x").as_deref(), Some("image/gif"));
        assert_eq!(image("image/svg+xml").as_deref(), Some("image/svg+xml"));
        for refused in [
            "text/html",
            "application/octet-stream",
            "image/",
            "image/png\"x",
            "imagepng",
            "",
        ] {
            assert_eq!(image(refused), None, "{refused}");
        }
    }
}
