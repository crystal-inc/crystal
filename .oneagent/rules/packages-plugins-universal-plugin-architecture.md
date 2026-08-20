---
name: "@crystal/universal-plugin architecture"
description: "Architecture and API docs for @crystal/universal-plugin"
globs: "packages/plugins/universal-plugin/**"
applyTo: "packages/plugins/universal-plugin/**"
---

# @crystal/universal-plugin

An open-source (Apache-2.0) SDK for building design-tool plugins that run **from a
single source** on Figma, Crystal and Penpot. Maintained by the Crystal team;
contributions welcome. Not affiliated with Figma or Penpot — see `TRADEMARKS.md`.

> **Pre-release** (`0.0.0`, name provisional). Async-first, transactional API; every
> target tool is an equal adapter.

## Two ways in

- **Author once against the neutral `universal.*` API** — write a new plugin against one
  host-agnostic surface; it runs unchanged on all three tools.
- **Drop-in façades** — run an EXISTING `figma.*` / `penpot.*` plugin on the other hosts
  with no source change (`@crystal/universal-plugin/facade/figma` · `/facade/penpot`).

## Architecture — a narrow-waist / compiler-IR

One neutral **op-stream IR** is the waist. Frontends (readers) PRODUCE ops; backends
(writers) CONSUME them — N+M modules, not N×M. Adding a host = one new backend module;
adding a capability = one new registry row (mega-generic, registry-driven, never a
`switch`).

```
authoring (universal.*)  ┐                        ┌  createFigmaBackend
figma façade             ├──▶  Operation IR  ──▶──┼  createCrystalBackend
penpot façade            ┘    (validate / dump)   └  createPenpotBackend
```

- **`ir/`** — the typed `Operation` union (create + per-component set-ops + remove) +
  `validateOps` + `dumpOps`. Every mutation is a self-contained op; create-config rides
  the create op.
- **`capabilities/descriptor.ts`** — the single source of truth: per-method, per-host
  capability (build / degrade / unavailable) + config-field + op metadata, totality-guarded.
- **Never-silent** — a host that can't honor a capability throws a typed `Unimplemented` /
  `Unavailable` with a reason; nothing degrades quietly. Versioning + LSP-style capability
  negotiation.
- **Transactional commits** — the shared backend validates and resolves the complete stream
  before mutation, journals immediate-host handles, defers irreversible removes, and lets
  deferred hosts compensate a failed flush. A rejected action restores existing nodes as well
  as removing nodes created by that action.
- **Long-lived sessions** — async main/UI/event actions are serialized behind one recorder.
  `commitUndo()` splits the op stream without revoking held node handles, and detached handler
  failures route to the session error sink instead of becoming unhandled rejections.
- **Neutral DTCG-aligned Paint** (`paint.ts` / `stroke.ts`) — solid + gradient + stroke,
  host-agnostic; per-host converters (`convert/<host>/`) map both directions, each pinned
  by a round-trip test.

## Subpath exports

| Import | What |
|---|---|
| `@crystal/universal-plugin` | the neutral `universal.*` core + IR + capabilities |
| `.../figma` · `.../crystal` · `.../penpot` | the per-host write backends |
| `.../facade/figma` · `.../facade/penpot` | the inbound façades (run a host plugin elsewhere) |
| `.../session` | the long-lived plugin session (per-action commit) + runtime ports |
| `.../testing/figma` | an in-memory fake figma host, for testing a tool BUILT on the SDK against the real adapter. Never imported from production — a test enforces it |
| `.../convert/figma` | the figma converters themselves, both directions. Exposed so a consumer that reads figma values by another route — the `.fig` importer in Crystal — can assert its readings AGREE with these, rather than the two drifting until a real document goes through |
| `.../vocabulary/figma` | the figma DECISION TABLES — which blend mode means which, how a scale mode becomes a fit, which capability carries which paint kind. Plain strings, no `@figma/plugin-typings` and no `@repo/*`, so the `.fig` importer in Crystal reads the same tables this SDK's converters do. Merge a table here, never a converter: the two converters have different inputs, outputs and failure modes, and only the mapping is shared |

## Tooling

`uplug check <plugin>` — statically analyzes a plugin's `universal.*` usage (ts-morph),
maps each call to a registry method, and prints a per-host compat report
(build / degrade / unavailable) + `compat-report.json`. `--strict` exits non-zero when a
call is blocked on every host.

`@crystal/universal-plugin/tooling` exposes the single build pipeline used by the golden
fixture. It bundles one neutral source for Crystal, Figma, and Penpot, projects the canonical
manifest, and writes one structured capability/manifest projection report. Host identity
or policy that cannot be proven is reported as unverified or unavailable, never promoted
to a successful compatibility claim.

**A generated host artifact must assume nothing about the runtime that loads it.** A plugin
sandbox is neither a browser nor Node: Figma's is a minimal JavaScript environment with no
`globalThis`, no `window`, no `self`, and no `TextEncoder`. The host is therefore named
BARE in the generated entry — `createFigmaBackend(figma)`, never `globalThis.figma` — which
is safe whether or not a global object exists and turns a genuinely missing host into a
`ReferenceError` naming it instead of `undefined` handed to a backend factory.
`__tests__/tooling/sandboxArtifact.test.ts` runs the built artifact in a bare V8 realm with
`globalThis` and both text codecs deleted, so an assumption cannot creep back in at load.

The same test pins the artifact's codec-construction budget at **zero**. Lazy construction
alone was not enough to get there: a deferred codec still throws the first time a runtime
without one reaches it, and the plugin-data write path — `validatePrivatePluginDataEntry`,
called from the Figma adapter on Figma's main thread — was exactly such a path. Quotas are
therefore COUNTED with `@crystal/plugin-runtime`'s `utf8ByteLength` rather than measured with
a codec. Zero is the only budget that cannot hide a crash on a path a fixture never takes.

The Figma target takes a **distribution profile** — `development` (loaded locally from its
manifest) or `public-community` (submitted for release) — so one source yields either
artifact. Only the development profile carries `devAllowedDomains`; withholding them from a
release is reported as a loss rather than dropped quietly. `documentAccess` and the
`networkAccess.reasoning` that Figma demands for `*` or local/development domains are
supplied by the caller — the projection refuses to build a manifest Figma would reject
rather than inventing a reason. Private-organization distribution is not a target.

**Network access is two gates for two runtimes, and they are not derived from each other.**
The canonical `network.allowedOrigins` is what the Crystal sandbox enforces at runtime, and it
is deliberately narrow — canonical HTTPS origins, no `ws`, no IP literals. Figma's
`allowedDomains` governs a different runtime with a different grammar and must express
patterns that policy cannot, such as a local bridge on `ws://127.0.0.1`. Those are supplied
to the Figma projection separately and unioned with the canonical origins. Widening the
Crystal policy to cover Figma's manifest would weaken the sandbox boundary for every plugin,
so it is not done.

## Current scope

The neutral operation registry covers node creation and edits, hierarchy/grouping, full
paint/stroke/effect replacement, plain-text replacement, image properties, flex layout,
the approved variable-creation subset, and private/shared plugin data. Every operation has
total validation, capability metadata, and an explicit adapter outcome. Lossy conversions
emit structured `DegradeWarning`s; unsupported host behavior throws a typed `Unavailable`.

This package does not execute untrusted code. Artifact validation, permissions, RPC, and
the VM port live in `@crystal/plugin-runtime`; concrete sandbox engines remain the sole
execution boundary. Deferred capabilities stay explicit in the descriptor rather than
being approximated by the SDK.
