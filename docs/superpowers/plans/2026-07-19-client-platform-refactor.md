# Client Platform Refactor

## Goal

Glaze has independent web and Tauri composition roots over one shared client product. The boundary keeps Tauri dependencies out of the web and shared-product graphs.

## Day-zero architecture

`packages/client/product` contains the product and the `ClientHost` contract. `packages/client/ui-kit` contains shared presentation primitives. `apps/web` and `apps/native` install their own `ClientHost` before rendering `ProductApp`.

Tauri JavaScript packages and direct `@tauri-apps/*` imports belong only to `apps/native`. Packages never import an application. Shared code does not use runtime platform detectors to hide endpoint-only imports.

## Module resolution

There are two host-specific module forms:

| Host | Resolution order |
| --- | --- |
| web | `.web` → shared |
| Tauri macOS | `.tauri` → shared |
| Tauri iOS | `.tauri` → shared |

Use an unsuffixed module for shared behavior. Use `.web` or `.tauri` when the implementation or presentation differs by host. Other filenames are ordinary source files.

The native composition root always selects the Tauri resolver behavior. macOS and iOS share one JavaScript frontend configuration; the Tauri CLI and Rust target select the operating system without an environment variable or runtime guess in product code.

## Verification

Run the boundary suite and repository checks after changes to client boundaries:

```bash
node --test scripts/__tests__/check-platform-boundaries.test.mjs
pnpm lint:platform-boundaries
pnpm lint
```
