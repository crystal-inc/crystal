---
name: "@repo/api-contracts architecture"
description: "Architecture and API docs for @repo/api-contracts"
globs: "packages/server/api-contracts/**"
applyTo: "packages/server/api-contracts/**"
---

# @repo/api-contracts

The single registry of the backend's request/response API contracts (oRPC + zod) — the typed boundary shared between the **server** (which _implements_ each contract) and the **web client** (which _calls_ it with full type inference, **zero codegen**). ONE contract package for the WHOLE backend: every feature that exposes an endpoint registers its contract here, and `apiContract` is the namespaced map the server mounts and the client is typed off. `capture` is the first/reference feature, not the whole package.

It's also an **anti-corruption boundary**: volatile third-party shapes (e.g. capture's `@builder.io/html-to-figma` output) are normalized into OUR types here, so no vendor shape leaks past this package.

Lives under `packages/server/` (backend-domain packages). Imported by name (`@repo/api-contracts`), so its folder location is independent of code.

## Structure — one subfolder per feature

Each backend feature with an endpoint owns a subfolder holding its contract + the types it speaks. `index.ts` assembles them into the namespaced `apiContract` registry.

```
src/
├── capture/                 — the capture feature (first/reference)
│   ├── contract.ts          — captureContract = { renderWebLayers }: input { url, viewport } → CaptureResult
│   └── diagnostics.ts       — CaptureWarning (codes/severity) + CaptureMetrics
├── web-import/              — shared import vocabulary (capture's output type)
│   └── layer-tree.ts        — WebImportLayerTree: our normalized, editable design tree
│                              (kinds: frame/rect/ellipse/text/image/svg) + fills + assets
├── plugin-network/
│   └── contract.ts          — broker claims plus request/response schemas;
│                              shared vocabulary, not mounted in apiContract yet
├── index.ts                 — barrel + `apiContract = { capture: captureContract }` (the registry)
└── …                        — ai/, documents/, exports/, … each ADD a subfolder + one line in apiContract
```

`apiContract` is namespaced by feature: `{ capture: { renderWebLayers } }` today, `{ capture, ai, documents }` as the backend grows. The server mounts it namespaced (`/rpc/capture/renderWebLayers`, `/rpc/ai/*`); the web client is ONE typed client off the full `apiContract` (`client.capture.…`, `client.ai.…`).

Schemas can be exported before a transport procedure is mounted. The
plugin-network claims/request/response schemas are shared by its broker
implementation, but remain outside `apiContract` until server-authoritative
installation grants can issue and validate broker tokens.

## Adding a feature contract

1. `src/<feature>/contract.ts` — define procedures with `oc.input(...).output(...)`; export `<feature>Contract = { … }`.
2. (optional) `src/<feature>/<types>.ts` — shared request/response types the feature speaks. Keep them vendor-neutral: normalize any third-party shape here, never re-export it.
3. `index.ts` — `export const apiContract = { capture: captureContract, <feature>: <feature>Contract }`.

The server then `implement`s it + adds it to `main/router.ts`; the web client picks up `client.<feature>.*` with no codegen.

## capture (the reference feature)

- **`renderWebLayersContract`** (`oc.input(...).output(CaptureResultSchema)`) — input `{ url, viewport }` → `CaptureResult { layerTree, warnings, metrics }`. Errors surface via the server's `AppError → ORPCError` mapping with stable `code`s.
- **`WebImportLayerTreeSchema`** — a recursive discriminated union (on `kind`) describing an _editable_ design tree, decoupled from both the engine internals and the extractor library. The manual `WebImportLayerNode` type is hand-mirrored with the zod schema (zod's recursive-union limitation); the schema is the runtime source of truth, covered per-kind by tests.
- **Two image concepts** (both resolve an asset id against `assets`): a `kind: 'image'` NODE (an `<img>`) vs a `type: 'image'` FILL (CSS background-image).

## Usage

```ts
import {
  apiContract,
  type CaptureResult,
  type WebImportLayerTree,
  WebImportLayerTreeSchema,
} from "@repo/api-contracts";
```

- **Server:** `implement(apiContract.capture)` per feature; the namespaced routers are assembled in `main/router.ts` and mounted under `/rpc`.
- **Web client:** one oRPC `RPCLink` → `createORPCClient<ContractRouterClient<typeof apiContract>>` gives a fully-typed client off the WHOLE contract (no codegen). See apps/web `shared/api/`.

## Who imports this

| Package    | What it uses                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `server`   | implements each feature's contract; consumes the types in its adapters/use-cases                                                           |
| `apps/web` | the unified typed RPC client (off `apiContract`) + shared types (e.g. `WebImportLayerTree` for the client-side LayerTree→engine converter) |

## Conventions

- Contracts are oRPC + zod (zod v3 → `@orpc/zod`). **Zero codegen on the TS path**; `openapi.json` is exported by the server as the non-TS escape hatch.
- **Vendor-neutral**: third-party shapes (e.g. `@builder.io/html-to-figma`) are NEVER referenced here — the server's normalizer maps them into our types at the feature boundary (capture → `WebImportLayerTree`).
- **Namespaced**: a feature's procedures live under its key in `apiContract`, so wire paths are `/rpc/<feature>/<proc>` and proc names can't collide across features.

## Testing

```bash
pnpm --filter @repo/api-contracts test
```
