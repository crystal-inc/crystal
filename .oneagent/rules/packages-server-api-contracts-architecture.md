---
name: "@repo/api-contracts architecture"
description: "Architecture and API docs for @repo/api-contracts"
globs: "packages/server/api-contracts/**"
applyTo: "packages/server/api-contracts/**"
---

# @repo/api-contracts

The backend's request/response API contracts (oRPC + zod). Shared between the **server** (which implements them) and the **web client** (which calls them with full type inference). This is the **anti-corruption boundary** for web-import: the volatile `@builder.io/html-to-figma` output is normalized into OUR `WebImportLayerTree` by the server, so no third-party shape leaks past this package.

Lives under `packages/server/` (backend-domain packages). Imported by name (`@repo/api-contracts`), so its folder location is independent of code.

## Folder layout

```
src/
├── web-import/
│   └── layer-tree.ts   — WebImportLayerTree: our normalized design tree
│                          (kinds: frame/rect/ellipse/text/image/svg) + fills + assets
├── capture/
│   ├── diagnostics.ts  — CaptureWarning (codes/severity) + CaptureMetrics
│   └── contract.ts     — renderWebLayers oRPC contract:
│                          input { url, viewport } → CaptureResult { layerTree, warnings, metrics }
└── index.ts            — barrel; re-exports types + `apiContract = { capture: { renderWebLayers } }`
```

## What's inside

- **`WebImportLayerTreeSchema`** — a recursive discriminated union (on `kind`) describing an *editable* design tree, decoupled from both the engine internals and the extractor library. The manual `WebImportLayerNode` type is hand-mirrored with the zod schema (zod's recursive-union limitation); the schema is the runtime source of truth and is covered per-kind by tests.
- **Two image concepts** (both resolve an asset id against `assets`): a `kind: 'image'` NODE (an `<img>`) vs a `type: 'image'` FILL (CSS background-image).
- **`renderWebLayersContract`** (`oc.input(...).output(CaptureResultSchema)`) — the capture endpoint contract. Errors are surfaced via the server's `AppError → ORPCError` mapping with stable `code`s.

## Usage

```ts
import {
  apiContract,
  type CaptureResult,
  type WebImportLayerTree,
  WebImportLayerTreeSchema,
} from '@repo/api-contracts';
```

- **Server:** `implement(apiContract.capture)` (mounted as an oRPC RPC handler at `/rpc`).
- **Web client:** an oRPC `RPCLink` pointed at the server's `/rpc` base derives a fully-typed client from `apiContract` (no codegen).

## Who imports this

| Package | What it uses |
|---|---|
| `@repo/server` | implements the contract; consumes the types across the capture feature |
| `apps/web` (future web-import) | the typed RPC client + `WebImportLayerTree` for the LayerTree→engine converter |

## Conventions

- Contracts are oRPC + zod (zod v3 → `@orpc/zod`). **Zero codegen on the TS path**; `openapi.json` is exported by the server as the non-TS escape hatch (it describes the contract shape; the live transport is the RPC protocol at `/rpc/renderWebLayers`).
- The `@builder.io/html-to-figma` shape is **never** referenced here — the server's normalizer maps it into `WebImportLayerTree` at the capture boundary.

## Testing

```bash
pnpm --filter @repo/api-contracts test
```
