---
name: "plugins architecture"
description: "Architecture and API docs for plugins"
globs: "packages/plugins/**"
applyTo: "packages/plugins/**"
---

# packages/plugins

The plugin-platform workspace group. It contains the host-neutral SDK, the shared TypeScript runtime contracts and browser sandbox, and the reusable native guest/host implementation.

The directory itself is not a package. Each child owns its own manifest, dependencies, tests, and publication boundary.

## Packages

| Package                                                 | Role                                                                                                                                                                                          |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@glaze/plugin-runtime`                                 | Artifact parsing, manifest validation, install lifecycle, permissions, RPC envelopes, request ledger, plugin data, storage, network-origin policy, `PluginVm`, and browser `QuickJsWorkerVm`. |
| `glaze-plugin-runtime-native`                           | Rust QuickJS-NG guest runtime, wire protocol, resource limits, native network broker, and macOS XPC service/client.                                                                           |
| [`@glaze/universal-plugin`](universal-plugin/README.md) | Host-neutral authoring SDK, operation IR, capability registry, Glaze/Figma/Penpot backends and façades, session layer, and `uplug` tooling.                                                   |

`@glaze/plugin-runtime` and `@glaze/universal-plugin` are currently private workspace packages with Apache-2.0 source licensing. The Rust runtime is an internal, non-published crate consumed by `apps/native`.

## Responsibility split

```text
plugin artifact (.zip)
        │ parse + validate + digest
        ▼
@glaze/plugin-runtime
  ├─ installation/catalog contract
  ├─ permission authorization
  ├─ RPC/storage/network contracts
  └─ PluginVm interface
        │
        ├─ browser → QuickJsWorkerVm
        └─ native  → glaze-plugin-runtime-native
                         ├─ macOS XPC sandbox
                         └─ native network broker

@glaze/universal-plugin
  └─ plugin authoring API and host adapters used inside the sandbox
```

The runtime controls whether code may execute and which host operations it may request. The universal SDK controls how plugin code describes design-tool operations across supported hosts. Neither package receives application stores directly.

## TypeScript runtime

`plugin-runtime/src/` is organized by authority boundary:

```text
src/
├── package/       archive limits, digest, manifest, validated artifact
├── install/       installation flow, lifecycle, artifact-store contract
├── permissions/   registry and RPC authorization
├── rpc/           bounded/versioned envelopes and request ledger
├── storage/       quota-aware storage session and backend contract
├── pluginData/    private/shared plugin-data validation
├── network/       exact-origin policy parsing and authorization
├── text/          UTF-8 codecs, constructed on first use
├── vm/            host-neutral PluginVm interface
└── web/           QuickJS worker implementation and generated WASM glue
```

No module in `src/` constructs a `TextEncoder` or a `TextDecoder` at module scope. A plugin's main thread is not a browser — Figma's exposes neither — and a `new` expression is a side effect no bundler can prove pure, so a module-scope codec is neither dropped nor deferred: it ships to every host the module reaches and throws `ReferenceError` on import, before any plugin code runs. `text/utf8.ts` constructs both on first use instead; `__tests__/text/utf8.test.ts` evaluates every module here with the codecs deleted from the global scope, so the rule cannot silently lapse.

Artifact storage is injected through `PluginArtifactStore`. The browser host implements it with IndexedDB in `apps/web`; the Tauri host implements it with its application-data directory in `apps/native`. Storage location and catalog persistence therefore remain host concerns, while lifecycle rules stay shared.

The package exports validated contracts from its root barrel. Consumers should not reach into `src/` internals.

## Native runtime

`plugin-runtime-native` embeds the same QuickJS-NG guest semantics behind Rust types and a bounded wire protocol.

- The default library and stdio host support conformance testing and reusable embedding.
- Feature `native-host` enables the permissioned HTTP/DNS broker.
- Feature `macos-host` enables the macOS XPC service and authenticated client.
- The macOS service is packaged as `GlazePluginHost.xpc`, App-Sandboxed, signature-pinned, and authenticated with a per-connection secret.

See the [macOS host packaging reference](plugin-runtime-native/macos/README.md) for bundle assembly and signing rules.

## Application adapters

`packages/client/product/src/features/plugin-host/` composes runtime contracts with the current workspace surface and plugin UI:

- browser/native backend selection;
- installed-plugin registry and views;
- permission-aware RPC dispatch;
- storage, export, fonts, images, notification, and viewport ports;
- sandboxed plugin UI iframe/postMessage bridge.

`apps/native/src-tauri/` supplies the native artifact store, network Tauri command, and macOS sandbox command. These adapters are application-specific and intentionally remain outside the reusable runtime packages.

## Verification

```bash
pnpm --filter @glaze/plugin-runtime test
pnpm --filter @glaze/plugin-runtime check-types
pnpm --filter @glaze/plugin-runtime lint

pnpm --filter @glaze/universal-plugin test
pnpm --filter @glaze/universal-plugin check-types
pnpm --filter @glaze/universal-plugin lint

cd packages/plugins/plugin-runtime-native
cargo test
cargo clippy --all-targets -- -D warnings
```

## Development rules

- Treat package archives, manifests, RPC envelopes, and native wire messages as untrusted input.
- Enforce byte, entry, request, time, and storage limits before allocating or executing work.
- Authorize every host operation through the permission registry; never infer authority from UI state.
- Keep concrete IndexedDB, Tauri path, XPC bundle, and application-store wiring in host adapters.
- Add plugin capabilities as explicit RPC/port contracts instead of broadening sandbox entitlements.
- Keep neutral SDK behavior deterministic and report unsupported or degraded host capabilities explicitly.
