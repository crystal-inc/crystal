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

- **`plugin-runtime`** — `@repo/*`, internal. glaze's OWN plugin host: a `PluginVm`
  over `WorkspaceSurface`, SES (trusted-now) → rquickjs (untrusted-later), plus the
  iframe UI host + postMessage bridge. Runs the SAME plugins the SDK builds, inside
  glaze.
- Any host/runtime helpers that outgrow a single consumer.

## Split axis

- **Publishable SDK — `@glaze/*`:** a client library that ships inside each host's
  plugin sandbox (figma / glaze / penpot). External authors install it. Neutral,
  understated-but-disclosed authorship (see the package's `TRADEMARKS.md`).
- **Internal runtime — `@repo/*`:** glaze's own host — the sandbox, the UI iframe, the
  `WorkspaceSurface` wiring. Never published; workspace-only.

Same folder (the plugin domain), different scope (external vs internal) — one place
to look for anything plugin-related.
