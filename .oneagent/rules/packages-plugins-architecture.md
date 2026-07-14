---
name: "plugins architecture"
description: "Architecture and API docs for plugins"
globs: "packages/plugins/**"
applyTo: "packages/plugins/**"
---

# packages/plugins

The **plugin platform** domain — the packages that let plugins be *authored* and
*run*. This is a group folder (like `packages/server/*`), **not** a package: it has
no `package.json` of its own. Packages here are grouped by domain and split by
**role**, not by target tool. Publishability is carried by each package's npm
**scope**, never by this folder.

## Packages

| Package | Scope | Role |
|---|---|---|
| `universal-plugin` | `@glaze/*` — publishable OSS (Apache-2.0) | Write-once-run-everywhere plugin SDK. One neutral `universal.*` API + per-host backends (figma / glaze / penpot) + inbound façades + the `uplug` CLI. Authors write once; the SDK ships *inside* each tool's own plugin sandbox. See its own README for the narrow-waist/IR architecture. |

## Planned (the folder is grouped in anticipation)

glaze's OWN plugin **host** runs plugins inside the app TODAY — it lives in
`apps/web/src/features/plugin-host/` (a first-class left-rail view): a real
`WorkspaceSurface`-backed session, the sandboxed UI iframe + postMessage bridge, and
the side-channel host ports (notify / viewport / image / clientStorage / fonts). It is
**trusted-only** — plugin MAIN code runs in-page; there is no JS isolate around it yet,
and plugin loading is a single bundled sample (no install-from-URL / manifest).

The forward-looking work that would land HERE (as internal `@repo/*` packages beside
the publishable SDK) is the extraction + hardening of that host:

- **`plugin-runtime`** — extract the host runtime out of `apps/web` into a reusable
  package, and add the missing **JS isolate** around plugin MAIN: SES `Compartment`
  (trusted) → rquickjs (untrusted). A `PluginVm` seam over `WorkspaceSurface`. The
  session shape is already `main(api)` so wrapping it needs no plugin-code change.
- Any host/runtime helpers that outgrow a single consumer.

## Split axis

- **Publishable SDK — `@glaze/*`:** a client library that ships inside each host's
  plugin sandbox (figma / glaze / penpot). External authors install it. Neutral,
  understated-but-disclosed authorship (see the package's `TRADEMARKS.md`). Lives here
  today (`universal-plugin`).
- **Internal runtime — `@repo/*`:** glaze's own host — the sandbox, the UI iframe, the
  `WorkspaceSurface` wiring. Never published; workspace-only. Lives in `apps/web` today
  (`features/plugin-host/`), to be extracted here when it earns a package.

Same folder (the plugin domain), different scope (external vs internal) — one place
to look for anything plugin-related.
