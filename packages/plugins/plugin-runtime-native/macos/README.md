# macOS XPC plugin host

The macOS **host embedding** of this crate's guest engine: `CrystalPluginHost.xpc`,
the only macOS guest-execution process. It runs the same QuickJS-NG core as the web
(wasm) embedding and the native conformance tests, and exposes only authenticated
request/response messages over **libxpc** (dictionary data). App Sandbox is enabled
and it intentionally holds no filesystem, network, mach-lookup, automation, device,
or child-process entitlement.

This directory is the reusable packaging; a consuming app supplies only its bundle id.

- Bundle identifier: **`${BUNDLE_ID}`** — the ONE app-specific value, passed to
  `build-macos-host.sh --bundle-id <id>` and threaded into `Info.plist.tmpl`.
- App bundle location: `Contents/XPCServices/CrystalPluginHost.xpc`.
- Sources (all in the crate, reused across apps):
  - service entry — `src/platform/macos/service.rs` + `src/bin/crystal-plugin-host-macos.rs`
  - client — `src/platform/macos/client.rs` (`XpcPluginClient`, `XpcHostConfig`)
  - libxpc bindings — `src/platform/macos/sys.rs`
- Build: `scripts/build-macos-host.sh --bundle-id <id> --out-dir <dir>` (compiles the
  service bin, renders `Info.plist`, assembles + ad-hoc-signs the `.xpc`).
- Development signing: ad-hoc, immediately after assembly.
- Release signing: the app's bundler re-signs the nested XPC service with the app
  signing identity before signing/notarizing the app.

The client PINS the service's code signature (`xpc_connection_set_peer_code_signing_requirement`,
macOS 12+) for the app-supplied bundle id before resuming the connection. A fresh
256-bit OS-random secret authenticates each connection before execution. Missing
bundle, signature mismatch, timeout, or handshake failure is terminal; there is no
direct-process fallback.

Apple's supported App Sandbox entitlement model is the isolation policy. A custom
`.sb`/`sandbox-exec` profile is deliberately absent — that API is not the public
distribution contract for third-party apps. Any future authority must be introduced
as a host capability/RPC, never as a broader helper entitlement.

## Adding another desktop platform

Add a sibling `src/platform/<os>/` module (service + client) and a
`scripts/build-<os>-host.sh` in this crate — never a new package. The guest engine,
the wire schema, and the 32-byte session handshake are reused verbatim; only the
per-OS isolation transport differs.
