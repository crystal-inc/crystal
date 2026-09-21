---
name: "@repo/api-contracts architecture"
description: "Architecture and API docs for @repo/api-contracts"
globs: "packages/server/api-contracts/**"
applyTo: "packages/server/api-contracts/**"
---

# @repo/api-contracts

The registry of the request/response API contracts (oRPC + zod) that the **public product** consumes — the typed boundary shared between the **server** (which _implements_ each contract) and the **web client** (which _calls_ it with full type inference, **zero codegen**). `apiContract` is the namespaced map the server mounts and the client is typed off. Today that is `capture`; `web-import` and `plugin-network` are shared vocabulary exported alongside it.

**Scope — not every backend contract belongs here.** A contract lands in this package when the public product is a consumer of it. A contract that belongs to a **server-private feature** lives with that feature instead, under `apps/server/src/contracts/`, because this package ships in the public `crystal` repo and a contract's contents describe the feature's design — its procedures, payload shapes and enumerations. `apps/server/src/contracts/frontier-run/` is the current example: publishing it would leak the frontier generation program's artifact kinds, outcome reasons and cost model to anyone reading the repo. See **Where a new contract goes** below.

**The two homes are now two repositories.** This package is public. `apps/server` is a symlink into the private `crystal-server` submodule (`.private/crystal-server`), so a file written under `apps/server/src/contracts/` is a commit in that private repo, not in `crystal` — staging it here finds nothing. That makes the split below sharper than when both trees were public: choosing "server-private" is choosing a different repository, and moving a contract across the boundary later is a two-repo change.

It's also an **anti-corruption boundary**: volatile third-party shapes (e.g. capture's `@builder.io/html-to-figma` output) are normalized into OUR types here, so no vendor shape leaks past this package.

Lives under `packages/server/` (backend-domain packages). Imported by name (`@repo/api-contracts`), so its folder location is independent of code.

## Structure — one subfolder per feature

Each public-product feature with an endpoint owns a subfolder holding its contract + the types it speaks. `index.ts` assembles them into the namespaced `apiContract` registry.

```
src/
├── capture/                 — the capture feature (first/reference)
│   ├── contract.ts          — captureContract = { renderWebLayers }: input { url, viewport } → CaptureResult
│   └── diagnostics.ts       — CaptureWarning (codes/severity) + CaptureMetrics
├── web-import/              — shared import vocabulary (capture's output type)
│   └── layer-tree.ts        — WebImportLayerTree: our normalized, editable design tree
│                              (kinds: frame/rect/ellipse/text/image/svg) + fills + assets
├── profile/
│   └── contract.ts          — profileContract = { get, update }: the signed-in account's profile;
│                              the account is taken from the request's session, never the input
├── plugin-network/
│   └── contract.ts          — broker claims plus request/response schemas;
│                              shared vocabulary, not mounted in apiContract yet
├── index.ts                 — barrel + `apiContract = { capture: captureContract }` (the registry)
└── …                        — ai/, documents/, exports/, … each ADD a subfolder + one line in apiContract,
                               PROVIDED the public product consumes them (see Scope above)
```

Server-private contracts are deliberately absent from this tree — they live in `apps/server/src/contracts/<feature>/` and are never re-exported from here.

`apiContract` is namespaced by feature: `{ capture: { renderWebLayers } }` today, `{ capture, ai, documents }` as the backend grows. The server mounts it namespaced (`/rpc/capture/renderWebLayers`, `/rpc/ai/*`); the web client is ONE typed client off the full `apiContract` (`client.capture.…`, `client.ai.…`).

Schemas can be exported before a transport procedure is mounted. The
plugin-network claims/request/response schemas are shared by its broker
implementation, but remain outside `apiContract` until server-authoritative
installation grants can issue and validate broker tokens.

## Where a new contract goes

Answer one question first: **does the public product call this endpoint?**

| Answer | Home | Why |
| --- | --- | --- |
| Yes — the web/native client calls it | this package (`packages/server/api-contracts/src/<feature>/`) — public `crystal` repo | the client needs the types; one typed client off the whole `apiContract` |
| No — it is server-private | `apps/server/src/contracts/<feature>/` — private `crystal-server` repo, via the `.private/crystal-server` submodule | this package is public; the contract's procedures and payload shapes describe the feature's design |

If you are unsure, put it in `apps/server/src/contracts/` — moving a contract out to the public package later is a mechanical change, while un-publishing a design is not.

### Adding a public-product contract (here)

1. `src/<feature>/contract.ts` — define procedures with `oc.input(...).output(...)`; export `<feature>Contract = { … }`.
2. (optional) `src/<feature>/<types>.ts` — shared request/response types the feature speaks. Keep them vendor-neutral: normalize any third-party shape here, never re-export it.
3. `index.ts` — `export const apiContract = { capture: captureContract, <feature>: <feature>Contract }`.

The server then `implement`s it + adds it to `main/router.ts`; the web client picks up `client.<feature>.*` with no codegen.

### Adding a server-private contract (not here — and not in this repo)

Same shape, under `apps/server/src/contracts/<feature>/`, exporting `<feature>Contract` from that folder's `index.ts`. Because that path is a symlink into `.private/crystal-server`, the work is committed in the private repo (see the root README's **Private submodules** section for the two-repo flow). The feature's inbound adapter calls `implement(<feature>Contract)` directly rather than reaching through `apiContract`, and `main/router.ts` nests it under its own key — oRPC derives the wire path from the router key, so `/rpc/<feature>/*` is identical either way. Nothing about the contract is exported from this package.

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
| `server`   | implements each contract published here; consumes the types in its adapters/use-cases (its private contracts live in `src/contracts/`)     |
| `apps/web` | the unified typed RPC client (off `apiContract`) + shared types (e.g. `WebImportLayerTree` for the client-side LayerTree→engine converter) |
| `@repo/product` | the profile screen reads and edits the signed-in account through `client.profile.get` / `client.profile.update` |

## Conventions

- Contracts are oRPC + zod (zod v3 → `@orpc/zod`). **Zero codegen on the TS path**; `openapi.json` is exported by the server as the non-TS escape hatch.
- **Vendor-neutral**: third-party shapes (e.g. `@builder.io/html-to-figma`) are NEVER referenced here — the server's normalizer maps them into our types at the feature boundary (capture → `WebImportLayerTree`).
- **Namespaced**: a feature's procedures live under its key in `apiContract`, so wire paths are `/rpc/<feature>/<proc>` and proc names can't collide across features.

## Testing

```bash
pnpm --filter @repo/api-contracts test
```
