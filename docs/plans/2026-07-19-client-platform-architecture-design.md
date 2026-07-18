# Client Platform Architecture

Status: accepted  
Date: 2026-07-19

## Context

Glaze currently ships a web application and a Tauri application. Tauri is the
native host for both macOS and iOS, and may target more platforms later. Most of
the product should remain shared, while every client must retain the freedom to
replace individual components, navigation, integrations, or complete flows when
a native experience requires it.

The architecture must also guarantee that platform-only dependencies are not
installed into or bundled with another client. In particular, browser builds
must not depend on Tauri packages, and native builds must not inherit
browser-only integrations accidentally.

Glaze is a product containing profiles, workspaces, settings, navigation, and
the editor. The shared product boundary must therefore represent the whole
client product rather than only the editor.

## Decision

Use separate deployable applications and partially grouped workspace packages:

```text
apps/
  web/
  native/
    src-tauri/
  server/

packages/
  client/
    product/
    ui-kit/
    data-client/       # create only after a real boundary emerges
    testkit/           # create only when shared by multiple clients

  server/
    api-contracts/

  plugins/
    plugin-runtime/
    universal-plugin/
    plugin-runtime-native/

  tooling/
    eslint-config/
    typescript-config/

  engine/
  workspace/
  paint/
  renderer/
  render-core/
  shared/
  ai/
```

`client`, `server`, `plugins`, and `tooling` are organizational directories,
not workspace packages. They have no `package.json`. Physical grouping does not
need to affect package names: for example, `packages/client/product` may expose
the package name `@glaze/product`.

This structure is deliberately asymmetric. Clear multi-package subsystems are
grouped, while cross-cutting engines remain directly under `packages/` rather
than being forced into ambiguous buckets such as `core` or `common`.

## Application responsibilities

### `apps/web`

The browser composition root. It owns browser-only dependencies and adapters,
including browser navigation integration, storage, file pickers, downloads,
and any web-only analytics or authentication glue.

### `apps/native`

The Tauri composition root for macOS, iOS, and future Tauri targets. It owns all
Tauri JavaScript packages, native bootstrap code, menus, window behavior,
deep-link handling, and platform capability implementations. Its Rust side
remains in `apps/native/src-tauri` while it is specific to this application.

### `apps/server`

The independently deployed remote server. The name `server` is preferred over
`backend`, because the Tauri Rust process is also technically a backend and the
broader term would make ownership ambiguous.

## Client package responsibilities

### `packages/client/product`

Contains the shared client product: profiles, workspaces, editor, settings,
onboarding, product navigation, feature composition, and shared application
state. Product areas remain internal modules by default rather than becoming a
package per screen or feature.

The product package depends on platform-neutral contracts. It must not import
Tauri or browser-only libraries directly.

### `packages/client/ui-kit`

Contains reusable visual primitives and components that are independent of a
specific product flow. It is not the home for product feature composition.

### Future client packages

New packages are created only when they establish a meaningful dependency
boundary. A candidate should normally satisfy several of these conditions:

- it has consumers independent of the rest of `product`;
- it has a materially different dependency set;
- its dependency direction should be enforced;
- it exposes a coherent public API;
- it benefits from independent tests or type checking;
- it can be used without importing the complete product.

`data-client` and `testkit` are likely future boundaries, but are not created
merely to make the directory tree symmetrical.

## Platform variation

Platform suffixes are supported throughout client-side packages, not only in
the product package. A shared implementation is the default; a suffixed file is
introduced when a platform genuinely needs different behavior or presentation.

The resolution hierarchy must be explicit and deterministic. Conceptually it
supports variants such as:

```text
navigation.tsx
navigation.web.tsx
navigation.tauri.tsx
navigation.tauri.macos.tsx
navigation.tauri.ios.tsx
```

More specific variants take precedence over broader ones, and the unsuffixed
file is the shared fallback. Exact supported suffixes and resolver integration
will be specified in the implementation plan.

Suffixes are an escape hatch for genuine product or platform differences, not
the primary dependency-injection mechanism. Capabilities that differ by host
but have the same product meaning should normally be represented by a typed host
contract supplied by the application composition root.

## Dependency isolation

Platform-only packages belong to their endpoint application:

- Tauri packages are declared by `apps/native`;
- browser-only packages are declared by `apps/web`;
- server-only packages are declared by `apps/server` or a server package;
- shared client packages declare only dependencies valid for every client that
  consumes them.

No shared package may rely on runtime guards such as `if (isTauri)` to make an
otherwise invalid platform import safe. An unavailable dependency must be
absent from that build's dependency graph, not merely hidden behind a branch.

## Navigation and native experience

Product navigation state and route intent can be shared, but history binding,
window management, native menus, gestures, and platform presentation are owned
by the host application or a platform-specific client implementation. This
allows the macOS and iOS clients to feel native without cloning the complete
product.

The same rule applies beyond the editor. Profiles, workspace selection,
settings, onboarding, and any future product area may use a shared default or a
platform-specific replacement.

## Alternatives considered

### Fully flat `packages/`

A flat layout is simple and works in large repositories, but it would mix an
increasing number of client packages with engines, server contracts, plugins,
and tooling. Glaze already has clear server and plugin subsystems, so grouping
the growing client subsystem improves navigation.

### Fully grouped `frontend/backend/plugins/core/...`

A symmetric hierarchy appears tidy but creates ambiguous categories for
`engine`, `workspace`, `paint`, `shared`, and `ai`. It also makes directory
aesthetics dictate architectural ownership. This option was rejected.

### Keeping client packages inline while grouping only server and plugins

This remains viable for a small number of client packages, but the expected
growth of product, UI, data-access, and testing boundaries makes
`packages/client/*` the more stable long-term organization.

## Consequences

- Web, native, and server remain independently buildable endpoints.
- Shared product code covers the whole product, not only the editor.
- Native experiences can replace individual files or flows without forking the
  application.
- Platform-only dependencies stay out of unrelated builds.
- The repository can add future clients without redefining the shared product.
- Package creation remains intentional; product screens do not automatically
  become packages.
- Workspace globs, module resolution, lint rules, and tests must enforce these
  boundaries during implementation.
