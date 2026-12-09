---
name: "@repo/document-ops architecture"
description: "Architecture and API docs for @repo/document-ops"
globs: "packages/document-ops/**"
applyTo: "packages/document-ops/**"
paths:
  - "packages/document-ops/**"
---

# @repo/document-ops

The compact document model: entities with flat, per-property last-writer-wins
properties, the four operations that change them, and the one deterministic
function that validates and applies a batch of them. Shared by the server
(authoritative apply at its head) and, from stage S4 on, the client (committed
state + pending overlay). Zero dependencies.

Yjs stays only for TEXT BODIES: a node's text is a Yjs update stream carried as
an opaque `text` op. Everything else — nodes, pages, page groups, Token Sets,
tokens, themes, theme groups, document meta — is compact.

## Model

```
entity  = (kind, id) + props: key → JSON value
kind    = node | page | pageGroup | tokenSet | token | theme | themeGroup | meta | program
op      = create(kind, id, props) | set(kind, id, key, value | ABSENT)
        | tombstone(kind, id) | text(nodeId, base64 Yjs update)
batch   = { opId, baseSeq, ops[] }            — one user action
```

- **Every kind is its own id space**, as in the Yjs document (a Token Set and a
  Token Theme often share an id), so every op names the kind it addresses.
- **Hierarchy is one property**, `sys:placement = { parentId, parentKind?, index }`.
  `parentKind` defaults to the kind's first owner kind (`OWNER_RULES`); a root
  node states `parentKind: 'page'`, so one write moves a subtree between pages.
  Tokens are owned by their Token Set (`setId`). A theme's `themeGroupId` is a
  plain reference, not an owner: the engine keeps themes whose group is the
  ungrouped sentinel or no record at all, and removing a group keeps its themes.
- **Delete is a property**, `sys:tombstone = true`. Undo writes it ABSENT. An
  entity whose owner chain reaches a tombstoned page, page group or Token Set
  is deleted with it. A NODE's tombstone does not cascade: deleting a node
  tombstones its subtree node by node, so a node under a tombstoned parent is
  an orphan (a child a peer added while the parent was deleted) and stays live
  as a root of its page — the engine's projection of an orphan, on the Yjs
  graph and on the compact client alike (`inheritsDeletion`). A tombstoned
  entity's owner reference may still be rewritten (it stays deleted), so a
  restore — a re-created id, an undo — can land under a live owner when its old
  one is deleted too; restoring needs a live owner.
- **Property keys mirror the engine's storage keys.** The full mapping table
  lives with the wire schemas in `@repo/api-contracts` (`document-ops/contract.ts`).

## Applying

```ts
import {
  applyOps,
  replayBatch,
  validateBatch,
  CompactDocumentState,
} from '@repo/document-ops';

const state = new CompactDocumentState();
applyOps(state, batch, seq, policy); // → { status: 'accepted', seq } | { status: 'rejected', rejection }
validateBatch(state, batch, policy); // the same check, changes nothing
replayBatch(state, batch, seq); // an ALREADY-accepted batch, no validation
```

- `applyOps` validates op by op against an overlay of the batch's own earlier
  ops and applies the whole batch or none of it. Rejections are typed
  (`REJECTION_CODES`): `schema`, `too-large`, `id-collision`, `missing-entity`,
  `deleted-entity`, `missing-parent`, `deleted-parent`, `invalid-parent-kind`,
  `cycle`, `policy`, each naming the failing op index, entity and key.
- **Last writer wins by clock.** A cell keeps the `(seq, opIndex)` that wrote it
  and accepts only a newer clock; ABSENT writes are cells too. Replaying the same
  sequenced batches in any order, or twice, converges on identical cells — the
  invariant suite proves it with fast-check.
- **What this package validates:** reserved keys (`sys:placement`,
  `sys:tombstone`, `sys:type`, `sys:name`), required properties, owner
  existence/kind/liveness, placement cycles, JSON shape and bounds
  (`DOCUMENT_OPS_LIMITS`). **What it does not:** engine semantics. A host injects
  them as a `DocumentOpsPolicy` (`validateProperty`, `validatePlacement`); the
  server's policy refuses node keys outside every engine component, and
  `canAcceptChild` placement rules can join it there. Name uniqueness is not
  enforced: the engine itself tolerates and reports Token name conflicts.

## Encoding

- `encodeSnapshot` / `decodeSnapshot` — `"CDS2"` (`src/snapshot/v2.ts`), a binary
  snapshot: values hash-consed into a per-chunk value table (equal values decode
  to one shared, readonly object), rows written against key-sequence TEMPLATES
  whose most used values are implied, varints and front-coded UTF-8 string
  blocks throughout, text bodies raw. Same state, same bytes.
- **Settled by default**: ABSENT cells and clocks are dropped and every cell
  decodes at `(seq, -1)` — the live view, as before. `settle(seq)` re-bases a
  state in place to exactly that. `encodeSnapshot(state, { clocks: true })`
  keeps every clock, ABSENT cell and uncreated record: it decodes to identical
  `canonicalCells`, so last-writer-wins resumes exactly.
- Template defaults are an ENCODING of a present cell, not omission from the
  model: absent and default stay distinguishable, and no engine default is
  assumed (this package cannot know them).
- **Per-page chunks.** Nodes are grouped by the page their placement chain
  reaches; pages, Token Sets, tokens, themes, meta and unpaged nodes form the
  base chunk. `openSnapshot(bytes)` decodes the base and returns a reader whose
  `loadPage(pageId)` decodes one page's nodes and text bodies on demand. A
  partially loaded state is a partial view: load every page an op touches
  before applying it.
- `CDS1` (JSON header) snapshots still decode; `encodeSnapshotV1` exists for
  compatibility tests and measurement only. `compactSnapshotVersion(bytes)`
  tells them apart.
- Cells are immutable: a write replaces the cell, because decoded cells and
  values are shared.
- `encodeBatch` / `decodeBatch` — UTF-8 JSON. Decoding yields `unknown`; the
  transport validates structure with the `@repo/api-contracts` schemas.

## Testing

```bash
pnpm --filter @repo/document-ops test
pnpm --filter @repo/document-ops check-types
pnpm --filter @repo/document-ops lint
```
