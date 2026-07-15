# Glaze macOS plugin host

`GlazePluginHost.xpc` is the only macOS guest-execution process. It links the
same `glaze-plugin-runtime-native` QuickJS-NG core as the native conformance
tests and exposes only authenticated `NSData` request/response messages over
XPC. It has App Sandbox enabled and intentionally has no filesystem, network,
mach-lookup, automation, device, or child-process entitlement.

- Bundle identifier: `com.glaze.editor.plugin-host`
- App bundle location: `Contents/XPCServices/GlazePluginHost.xpc`
- Build: `./macos/plugin-host/build-plugin-host.sh`
- Development signing: ad-hoc, immediately after assembly
- Release signing: the Tauri bundler signs the nested XPC service with the app
  signing identity before signing/notarizing `glaze.app`

The client sets an XPC code-signing requirement for the fixed service bundle ID
before resuming the connection. A fresh 256-bit OS-random secret authenticates
each connection before execution. Missing bundle, signature mismatch, timeout,
or handshake failure is terminal; there is no direct-process fallback.

Apple's supported App Sandbox entitlement model is the isolation policy. A
custom `.sb`/`sandbox-exec` profile is deliberately absent because that API is
not the public distribution contract for third-party apps. Any future authority
must be introduced as a host capability/RPC, never as a broader helper
entitlement.
