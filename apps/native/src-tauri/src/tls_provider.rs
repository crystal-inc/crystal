// reqwest uses rustls-no-provider. Keep the existing desktop provider across
// all clients until a replacement is validated on every release target.
pub(crate) fn install() {
    #[expect(
        deprecated,
        reason = "rustls 0.23.48 deprecates the configured ring provider"
    )]
    let _ = rustls::crypto::ring::default_provider().install_default();
}
