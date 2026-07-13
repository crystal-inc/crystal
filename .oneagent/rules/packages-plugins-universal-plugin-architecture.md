---
name: "@glaze/universal-plugin architecture"
description: "Architecture and API docs for @glaze/universal-plugin"
globs: "packages/plugins/universal-plugin/**"
applyTo: "packages/plugins/universal-plugin/**"
---

# @glaze/universal-plugin

An open-source (Apache-2.0) SDK for building design-tool plugins that run **from a
single source** on Figma, glaze and Penpot. Maintained by the glaze team;
contributions welcome. Not affiliated with Figma or Penpot — see `TRADEMARKS.md`.

> **Pre-release** (`0.0.0`, name provisional). Async-first, transactional API; every
> target tool is an equal adapter.

## Two ways in

- **Author once against the neutral `universal.*` API** — write a new plugin against one
  host-agnostic surface; it runs unchanged on all three tools.
- **Drop-in façades** — run an EXISTING `figma.*` / `penpot.*` plugin on the other hosts
  with no source change (`@glaze/universal-plugin/facade/figma` · `/facade/penpot`).

## Architecture — a narrow-waist / compiler-IR

One neutral **op-stream IR** is the waist. Frontends (readers) PRODUCE ops; backends
(writers) CONSUME them — N+M modules, not N×M. Adding a host = one new backend module;
adding a capability = one new registry row (mega-generic, registry-driven, never a
`switch`).

```
authoring (universal.*)  ┐                        ┌  createFigmaBackend
figma façade             ├──▶  Operation IR  ──▶──┼  createGlazeBackend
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
| `@glaze/universal-plugin` | the neutral `universal.*` core + IR + capabilities |
| `.../figma` · `.../glaze` · `.../penpot` | the per-host write backends |
| `.../facade/figma` · `.../facade/penpot` | the inbound façades (run a host plugin elsewhere) |
| `.../session` | the long-lived plugin session (per-action commit) + runtime ports |

## Tooling

`uplug check <plugin>` — statically analyzes a plugin's `universal.*` usage (ts-morph),
maps each call to a registry method, and prints a per-host compat report
(build / degrade / unavailable) + `compat-report.json`. `--strict` exits non-zero when a
call is blocked on every host.

## v1 scope (honest bounds — the surface degrades LOUD, never silent)

The write surface is **create-first**: node creation + config + paint / stroke / effects /
corner / constraints / layout-grids + component-property set are wired across the three
backends. Lossy conversions surface through commit-time `DegradeWarning`s and the optional
`onDegrade` sink. Not yet in the op stream
(they throw a typed `Unavailable`, never a silent no-op): **editing an existing node on the
glaze host** (rename / replace fills / strokes / effects), **reparenting / nesting** (no
`reparent` op; created nodes land at the page root), **text-content authoring**
(`characters` is read-only), and imageFill / auto-layout-flex / group / boolean /
`variables.set`. Figma, glaze and Penpot all have bidirectional stroke/effect converters;
the Figma and Penpot stroke write paths and all three effect write paths are wired.
Reads are broad (children / parent / bounds / rich fills-strokes-effects /
characters / variant). **Trusted execution only** — the untrusted sandbox lands with the
host runtime (`packages/plugins/plugin-runtime`, planned).
