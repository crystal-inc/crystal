---
name: "@repo/api-contracts architecture"
description: "Architecture and API docs for @repo/api-contracts"
globs: "packages/server/api-contracts/**"
applyTo: "packages/server/api-contracts/**"
---

# @repo/api-contracts

The single registry of the backend's request/response API contracts (oRPC + zod) — the typed boundary shared between the **server** (which *implements* each contract) and the **web client** (which *calls* it with full type inference, **zero codegen**). ONE contract package for the WHOLE backend: every feature that exposes an endpoint registers its contract here, and `apiContract` is the namespaced map the server mounts and the client is typed off. `capture` is the first/reference feature, not the whole package.

It's also an **anti-corruption boundary**: volatile third-party shapes (e.g. capture's `@builder.io/html-to-figma` output) are normalized into OUR types here, so no vendor shape leaks past this package.

Lives under `packages/server/` (backend-domain packages). Imported by name (`@repo/api-contracts`), so its folder location is independent of code.

## Structure — one subfolder per feature

Each backend feature with an endpoint owns a subfolder holding its contract + the types it speaks. `index.ts` assembles them into the namespaced `apiContract` registry.

```
src/
├── capture/                 — captureContract = { renderWebLayers } + diagnostics
├── ai/                      — aiContract = { startPlan, cancelPlan, generateCandidate, cancelCandidate }
│                              + evidence/intent/planning schemas + closed candidate executor/source/result schemas
├── web-import/              — shared import vocabulary (capture's output type)
│   └── layer-tree.ts        — WebImportLayerTree: our normalized, editable design tree
│                              (kinds: frame/rect/ellipse/text/image/svg) + fills + assets
├── index.ts                 — barrel + `apiContract = { capture: captureContract, ai: aiContract }`
└── …                        — documents/, exports/, … each ADD a subfolder + one line in apiContract
```

`apiContract` is namespaced by feature: `{ capture, ai }` today, `{ capture, ai, documents }` as the backend grows. The server mounts it namespaced (`/rpc/capture/renderWebLayers`, `/rpc/ai/*`); the web client is ONE typed client off the full `apiContract` (`client.capture.…`, `client.ai.…`).

## Adding a feature contract

1. `src/<feature>/contract.ts` — define procedures with `oc.input(...).output(...)`; export `<feature>Contract = { … }`.
2. (optional) `src/<feature>/<types>.ts` — shared request/response types the feature speaks. Keep them vendor-neutral: normalize any third-party shape here, never re-export it.
3. `index.ts` — `export const apiContract = { capture: captureContract, <feature>: <feature>Contract }`.

The server then `implement`s it + adds it to `main/router.ts`; the web client picks up `client.<feature>.*` with no codegen.

## capture (the reference feature)

- **`renderWebLayersContract`** (`oc.input(...).output(CaptureResultSchema)`) — input `{ url, viewport }` → `CaptureResult { layerTree, warnings, metrics }`. Errors surface via the server's `AppError → ORPCError` mapping with stable `code`s.
- **`WebImportLayerTreeSchema`** — a recursive discriminated union (on `kind`) describing an *editable* design tree, decoupled from both the engine internals and the extractor library. The manual `WebImportLayerNode` type is hand-mirrored with the zod schema (zod's recursive-union limitation); the schema is the runtime source of truth, covered per-kind by tests.
- **Two image concepts** (both resolve an asset id against `assets`): a `kind: 'image'` NODE (an `<img>`) vs a `type: 'image'` FILL (CSS background-image).

## ai (pilot-only planner + candidate transport)

The public AI surface is closed and task-specific: `aiContract` contains exactly `startPlan`, `cancelPlan`, `generateCandidate`, and `cancelCandidate`. It is not a generic completion contract.

- **`startPlan`** accepts a strict `StartPlanRequest`: workspace/run/idempotency identity, client trace ID, snapshot/envelope hashes, execution policy ID, and a versioned `GenerationBriefEnvelope`. Results are the closed `PlanTurnResult` union (`complete`, `needs-context`, `condition-input-rejected`, or `insufficient-context`) with a closed stable failure map.
- **`cancelPlan`** accepts only schema version plus workspace/run identity and returns the matching `cancelled` result. It has its own closed subset of public failures.
- **`generateCandidate`** accepts a strict `GenerateCandidateRequest` of pure IDENTITY — workspace/run/candidate-run/idempotency IDs, client trace ID, plan artifact ID, and the expected artifact/plan hashes. Because it is a `z.strictObject`, an `executor`, `provider`, `model`, `temperature`, `maxOutputTokens`, `prompt`, `messages`, `apiKey`, `pipelineVersion`, plan override, or raw `document`/`html`/`program` field is REJECTED at the transport, before any use case runs. The server resolves the preregistered executor assignment and policy; the client cannot replace the brief, plan, context condition, or executor.
- **`cancelCandidate`** accepts only schema version plus workspace/run/candidate-run identity and carries the narrowest public failure map of the four (a plan-artifact or budget code cannot cross it).
- A complete provider-authored intent is not trusted merely because it matches the static transport schema. Server code must validate it through `createPlanTurnResultSchema(envelope)` (planning) or `createCandidateTurnResultSchema(authorization)` (candidates), which scope citations and material bindings to the exact evidence envelope / stored artifact authority.

Provider name/model, API keys or authorization, provider messages, reasoning/chain-of-thought, raw provider requests/responses, `providerBoundHash`, and the full server-built provider brief are intentionally absent from the wire schemas. The browser supplies an evidence envelope, but Glaze Server owns admission, the frozen A–D assignment, provider selection, policy projection, exact-oracle resolution, and final authorization.

The A–D experiment semantics live on the server rather than in this transport package: A excludes all evidence; B uses assigned project evidence; C adds only the principle from an exact frozen precedent; D preserves C's assigned local/external identity and adds the verified render and structural subgraph. The precedent oracle resolves exact `ID + canonical hash` references subject to rights and eligibility checks; it does not expose search, ranking, or fallback through this contract.

### Candidate result types

`CandidateTurnResult` is the closed `complete | outcome-unknown` union. A `complete` result names its assigned `executorId` and carries a matching `CandidateSource`:

- **`html-css-v1`** — the bounded sanitized document plus the model-owned `documentHash`, kept DISTINCT from the server-owned `hydratedRenderInputHash`; the normalized `WebImportLayerTree` (the same vendor-neutral vocabulary `capture` speaks), an identity `sourceMap` from each declared candidate element ID to its normalized paths, a browser render artifact + hash, warnings, and limits. `html-css-v1` is a design-document representation, never a website deployment path: the client converts only the validated layer tree and must never insert the document into the DOM.
- **`native-dsl-v1`** — a closed, versioned design program plus its `programHash`. Not raw engine-node JSON, not arbitrary patches, not a Figma-emulation API.

Both bind every decision-manifest entry's evidence and material references to the stored plan artifact's authority.

The current implementation is a Google-only pilot and is explicitly blocked from production until real authentication and workspace entitlements exist. A future Inspiration Trace UI is not part of this contract: there is currently no public trace procedure and no browser debug panel implemented by the planner transport.

## Usage

```ts
import {
  apiContract,
  type CaptureResult,
  type WebImportLayerTree,
  WebImportLayerTreeSchema,
} from '@repo/api-contracts';
```

- **Server:** `implement(apiContract.capture)` per feature; the namespaced routers are assembled in `main/router.ts` and mounted under `/rpc`.
- **Web client:** one oRPC `RPCLink` → `createORPCClient<ContractRouterClient<typeof apiContract>>` gives a fully-typed client off the WHOLE contract (no codegen). See apps/web `shared/api/`.

## Who imports this

| Package | What it uses |
|---|---|
| `server` | implements each feature's contract; consumes the types in its adapters/use-cases |
| `apps/web` | the unified typed RPC client (off `apiContract`) + shared types (e.g. `WebImportLayerTree` for the client-side LayerTree→engine converter) |

## Conventions

- Contracts are oRPC + zod (zod v3 → `@orpc/zod`). **Zero codegen on the TS path**; `openapi.json` is exported by the server as the non-TS escape hatch.
- **Vendor-neutral**: third-party shapes (e.g. `@builder.io/html-to-figma`) are NEVER referenced here — the server's normalizer maps them into our types at the feature boundary (capture → `WebImportLayerTree`).
- **Namespaced**: a feature's procedures live under its key in `apiContract`, so wire paths are `/rpc/<feature>/<proc>` and proc names can't collide across features.
- **Server-owned AI route**: never add provider SDK types, provider/model choice, credentials, raw provider payloads, or a generic completion proxy to `aiContract`. Public failures stay closed and sanitized.

## Testing

```bash
pnpm --filter @repo/api-contracts test
```
