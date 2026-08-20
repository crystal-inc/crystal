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
| `@crystal/plugin-runtime`                                 | Artifact parsing, manifest validation, install lifecycle, permissions, RPC envelopes, request ledger, plugin data, storage, network-origin policy, `PluginVm`, and browser `QuickJsWorkerVm`. |
| `crystal-plugin-runtime-native`                           | Rust QuickJS-NG guest runtime, wire protocol, resource limits, native network broker, and macOS XPC service/client.                                                                           |
| [`@crystal/universal-plugin`](universal-plugin/README.md) | Host-neutral authoring SDK, operation IR, capability registry, Crystal/Figma/Penpot backends and façades, session layer, and `uplug` tooling.                                                   |

`@crystal/plugin-runtime` and `@crystal/universal-plugin` are currently private workspace packages with Apache-2.0 source licensing. The Rust runtime is an internal, non-published crate consumed by `apps/native`.

## Responsibility split

```text
plugin artifact (.zip)
        │ parse + validate + digest
        ▼
@crystal/plugin-runtime
  ├─ installation/catalog contract
  ├─ permission authorization
  ├─ RPC/storage/network contracts
  └─ PluginVm interface
        │
        ├─ browser → QuickJsWorkerVm
        └─ native  → crystal-plugin-runtime-native
                         ├─ macOS XPC sandbox
                         └─ native network broker

@crystal/universal-plugin
  └─ plugin authoring API and host adapters used inside the sandbox
```

The runtime controls whether code may execute and which host operations it may request. The universal SDK controls how plugin code describes design-tool operations across supported hosts. Neither package receives application stores directly.

**Known open: the SDK currently imports runtime VALUES, which inverts that arrow.** Four SDK modules import runtime values rather than types — `universal-plugin/src/ir/validate.ts:6` (`SHARED_PLUGIN_DATA_NAMESPACE_PATTERN`) and `universal-plugin/src/backends/{figma,penpot,crystal}/adapter.ts` (`validatePrivatePluginDataEntry`, `validateSharedPluginDataEntry`). Every one is a validation contract rather than a host capability, so each drags a package written for the browser sandbox and the Crystal host into a bundle that ships to somebody else's plugin sandbox, where its assumptions do not hold. That is the structural cause of a whole bug class: the runtime's module-scope `TextEncoder`s killed every Figma plugin this SDK built, and they arrived through these four imports. The symptom is fixed — the artifact constructs no codec at all — but the direction is still backwards, so the next runtime-only assumption will travel the same road. Fixing it means owning the plugin-data contract somewhere both packages may depend on, and letting `@crystal/plugin-runtime` import that — not the reverse. Recorded as open, deliberately not done here; it also touches `workspace/src/plugin-data/PluginDataStore.ts`. Type-only imports are fine and stay.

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
├── text/          UTF-8 byte counting, and codecs constructed on first use
├── vm/            host-neutral PluginVm interface
└── web/           QuickJS worker implementation and generated WASM glue
```

**No module in `src/` constructs a `TextEncoder` or a `TextDecoder` at module scope, and a caller that only needs a byte COUNT constructs neither at all.** A plugin's main thread is not a browser — Figma's exposes neither codec — and a `new` expression is a side effect no bundler can prove pure, so a module-scope codec is neither dropped nor deferred: it ships to every host the module reaches and throws `ReferenceError` on import, before any plugin code runs.

Deferring is only half the fix, because a lazy codec still throws the first time a runtime without one reaches it — as the plugin-data quota did, on Figma's main thread, after the import-time crash was gone. So `text/utf8.ts` offers both: `utf8ByteLength` computes a length arithmetically for the quota and limit checks (plugin data, RPC ids, archive and manifest paths, storage keys), and `utf8Encoder()` / `strictUtf8Decoder()` are constructed on first use for the few callers that genuinely produce or consume bytes (`package/digest.ts`, `rpc/codec.ts`, `package/{archive,manifest}.ts`). The generated WASM glue in `web/generated/` is the one exception and runs only in the browser host or a Worker.

Two guards hold this. `__tests__/moduleScopeSideEffects.test.ts` evaluates every module here — except `web/pluginWorker.ts`, a Worker entry that is evaluable only inside a Worker realm — with both codecs deleted from the global scope. And `universal-plugin`'s `__tests__/tooling/sandboxArtifact.test.ts` pins the built Figma artifact's codec-construction budget at zero, which is the only number that cannot hide a deferred crash on a path no fixture takes.

Artifact storage is injected through `PluginArtifactStore`. The browser host implements it with IndexedDB in `apps/web`; the Tauri host implements it with its application-data directory in `apps/native`. Storage location and catalog persistence therefore remain host concerns, while lifecycle rules stay shared.

The package exports validated contracts from its root barrel. Consumers should not reach into `src/` internals.

## Native runtime

`plugin-runtime-native` embeds the same QuickJS-NG guest semantics behind Rust types and a bounded wire protocol.

- The default library and stdio host support conformance testing and reusable embedding.
- Feature `native-host` enables the permissioned HTTP/DNS broker.
- Feature `macos-host` enables the macOS XPC service and authenticated client.
- The macOS service is packaged as `CrystalPluginHost.xpc`, App-Sandboxed, signature-pinned, and authenticated with a per-connection secret.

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
pnpm --filter @crystal/plugin-runtime test
pnpm --filter @crystal/plugin-runtime check-types
pnpm --filter @crystal/plugin-runtime lint

pnpm --filter @crystal/universal-plugin test
pnpm --filter @crystal/universal-plugin check-types
pnpm --filter @crystal/universal-plugin lint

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
