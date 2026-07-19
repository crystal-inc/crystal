# Glaze

Glaze is a design editor implemented as a pnpm/Turborepo monorepo. The browser application and the Tauri shell share the same React editor, document model, interaction engine, plugin platform, and Skia render core.

This README is the technical entry point for contributors. Product-facing documentation belongs in a separate public document.

## Runtime surfaces

| Surface                                | Role                                                                                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`apps/web`](apps/web/README.md)       | React 19 editor. Runs render-core through WASM/WebGL in a browser and supplies the UI, workspace integration, imports, and plugin host.                            |
| [`apps/native`](apps/native/README.md) | Tauri v2 shell for macOS and iPadOS. Hosts the same web application over a native Metal surface and provides native plugin, network, and file-system capabilities. |
| [`apps/server`](apps/server/README.md) | Fastify modular monolith. Exposes typed oRPC procedures; URL/HTML capture is the current reference feature.                                                        |

## Architecture

```text
apps/web ─────────────────────────────────────────────────────────────┐
   │                                                                 │
   ├─ @repo/workspace ── @repo/engine ── @repo/paint                │
   ├─ @repo/renderer ─── @repo/render-core                           │
   ├─ @repo/ui-kit ───── @repo/shared                                │
   ├─ @glaze/plugin-runtime ── @glaze/universal-plugin               │
   └─ @repo/api-contracts ── oRPC ── apps/server                     │
                                                                     │
apps/native ── Tauri IPC / Metal / native plugin capabilities ──────┘
```

Dependencies point toward the package that owns a concept. Applications compose packages; lower-level packages never import application state.

### Core packages

| Package                                               | Owns                                                                                                                   |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [`@repo/paint`](packages/paint/README.md)             | Color, paint, stroke, effect, blend, and conversion types.                                                             |
| [`@repo/engine`](packages/engine/README.md)           | Nodes, scene graph, geometry, layout, paths, variables, imports, exports, and domain operations.                       |
| [`@repo/workspace`](packages/workspace/README.md)     | `WorkspaceDoc`, pages, Yjs persistence, atomic actions, undo, indexes, and the host-facing workspace surface.          |
| [`@repo/renderer`](packages/renderer/README.md)       | Canvas interactions, scene projection, delta serialization, editor chrome, text layout, and render-core orchestration. |
| [`@repo/render-core`](packages/render-core/README.md) | Rust/Skia rasterization, scene mirror, tile cache, WASM/WebGL host, and native Metal host.                             |
| [`@repo/ui-kit`](packages/client/ui-kit/README.md)    | Shared React primitives and presentation-only component systems.                                                       |
| [`@repo/shared`](packages/shared/README.md)           | Small framework-neutral utilities and opt-in React hooks.                                                              |

### Platform packages

| Package                                                                  | Owns                                                                                                                             |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| [`@glaze/plugin-runtime`](packages/plugins/README.md)                    | Plugin package validation, installation lifecycle, permissions, RPC, storage, network policy, and the browser QuickJS worker VM. |
| `glaze-plugin-runtime-native`                                            | Rust QuickJS guest runtime, native network broker, and macOS XPC sandbox host. Documented with the plugin platform.              |
| [`@glaze/universal-plugin`](packages/plugins/universal-plugin/README.md) | Host-neutral plugin SDK, capability registry, operation IR, adapters, façades, and `uplug` tooling.                              |
| [`@repo/api-contracts`](packages/server/api-contracts/README.md)         | Shared oRPC/Zod request and response contracts for the web client and server.                                                    |
| [`@repo/eslint-config`](packages/tooling/eslint-config/README.md)        | Shared ESLint flat configurations and architectural boundary rules.                                                              |

The optional private AI workspace is integrated only through host contracts. Its implementation and documentation are maintained in its own repository.

## Stable runtime flows

### Document and session state

`WorkspaceDoc.open()` hydrates a Yjs document, attaches IndexedDB persistence, and exposes per-page engine scene graphs. Shared document mutations run through `await doc.atomic('Label', fn)` so persistence, collaboration updates, and labeled undo remain one operation.

Transient state such as selection, viewport, active tool, hover, and caret position lives in app-owned Zustand stores. Gesture previews use presence and `LocalScene`; the committed graph changes once when the gesture finishes.

### Rendering

`apps/web` injects document state and presence into `RenderCoreCanvasEngine`. The renderer derives geometry and interactions, serializes changed scene data and chrome, then sends them through `RenderCoreHost`.

- Browsers load the Rust render core as WASM and render through WebGL.
- Tauri uses the same host protocol over IPC and renders through Metal on a dedicated native thread.

Render-core is read-only over the document. Rendering failures therefore surface as a visible renderer status without mutating document state.

### Plugins

Plugin artifacts are validated and installed through `@glaze/plugin-runtime`. Browser execution uses a QuickJS worker; macOS execution uses the reusable native runtime inside a sandboxed XPC service. The web host exposes explicit, permission-checked ports for workspace operations, storage, UI, fonts, images, viewport actions, exports, and notifications.

### Backend API

`@repo/api-contracts` is the shared typed boundary. The server implements those contracts as feature-scoped oRPC routers, while the web application consumes one typed client. Vendor-specific or infrastructure-specific types stay behind server adapters.

## First-time setup

Requirements:

- Node.js 18 or newer;
- pnpm 9.15.9 through Corepack;
- Rust 1.96.0 for native/render-core work;
- Xcode for macOS or iPadOS builds;
- the pinned Emscripten toolchain for rebuilding render-core WASM.

After cloning, initialize the private submodule and workspace links before pnpm resolves workspace dependencies:

```bash
corepack enable
pnpm setup:submodules --bootstrap
```

The bootstrap command initializes submodules, creates workspace links, installs dependencies, configures repository hooks, and synchronizes generated agent rules. For an existing checkout, `pnpm ensure:links` repairs links without reinstalling the workspace.

## Development

```bash
pnpm dev          # run workspace development tasks through Turborepo
pnpm build        # build all packages and applications
pnpm test         # run all test suites
pnpm check-types  # type-check the monorepo
pnpm lint         # lint the monorepo and repository invariants
```

Common focused commands:

```bash
pnpm web:dev                 # web editor + server
pnpm web:dev:only            # web editor only
pnpm native:dev              # web dev task + Tauri shell
pnpm server:dev

pnpm renderer:test
pnpm renderer:check-types
pnpm engine:test
pnpm workspace:test
pnpm paint:test
pnpm ui-kit:test
```

Every workspace package also supports its own manifest scripts through `pnpm --filter <package> <script>`.

## Documentation index

Application references:

- [`apps/web`](apps/web/README.md)
- [`apps/web` editor compounds](apps/web/src/features/editor/ui/README.md)
- [`apps/native`](apps/native/README.md)
- [`apps/server`](apps/server/README.md)

Package references:

- [`packages/paint`](packages/paint/README.md)
- [`packages/engine`](packages/engine/README.md)
- [`packages/workspace`](packages/workspace/README.md)
- [`packages/renderer`](packages/renderer/README.md)
- [`packages/render-core`](packages/render-core/README.md)
- [`packages/ui-kit`](packages/client/ui-kit/README.md)
- [`packages/ui-kit` drag system](packages/client/ui-kit/src/list/drag/README.md)
- [`packages/shared`](packages/shared/README.md)
- [`packages/eslint-config`](packages/tooling/eslint-config/README.md)
- [`packages/plugins`](packages/plugins/README.md)
- [`packages/plugins/plugin-runtime-native` macOS host](packages/plugins/plugin-runtime-native/macos/README.md)
- [`packages/plugins/universal-plugin`](packages/plugins/universal-plugin/README.md)
- [`packages/server/api-contracts`](packages/server/api-contracts/README.md)

Package README files are sources for generated `.oneagent/rules/*-architecture.md` mirrors. After changing one, run `pnpm sync:rules`; do not edit its generated mirror by hand.

## House rules

- Import a concept from the package that owns it; do not add cross-package re-export bridges.
- Keep `@repo/engine` free of React and application state.
- Keep application stores and concrete host loaders out of `@repo/renderer`.
- Treat render-core delta layouts and native command surfaces as versioned cross-language protocols.
- Use `WorkspaceDoc.open()` in production and `WorkspaceTesting.open()` in tests.
- Route user-visible writes through labeled `doc.atomic` actions.
- Keep per-frame gesture state in presence/`LocalScene`, then commit once.
- Use React 19 conventions: `use()` for context, refs as ordinary props, and no `forwardRef`.
- Preserve unrelated work in the shared branch, especially the private submodule pointer.
