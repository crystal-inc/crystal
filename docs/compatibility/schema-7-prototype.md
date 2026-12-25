# Compatibility record: workspace schema 7 (node `prototype`)

Raising the schema stops **stable Crystal 1.0.8** from opening any document
schema 7 has touched. It is a forced update for every stable user, and the
owner has to approve it before this ships.

- **Supported released clients:** 1.0.0 and 1.0.1 (schema 5), 1.0.8 (schema 6,
  source `c9872dd74f`, `testing/compatibility/releases/1.0.8/`).
- **Affected boundaries:** the workspace document (Yjs and compact) and through
  it sync, the hosted copy, page and node copies. Not affected: RPC and socket
  vocabulary, server SQL, native SQLite, the upload outbox, `.crystal` manifests.
- **Old → new representation:** a node may carry `prototype` (one JSON value). An
  instance's own prototype is a root entry of `instanceOverrides` for the
  `prototype` component. Schema 6 has neither.
- **Migration:** `yjs-007-prototype` / `compact-007-prototype`, registered in
  `packages/workspace/src/migrations/registry.ts`. Both change `storeVersion` only.
- **Skipped releases:** 5 → 6 → 7 runs offline in one open; 6 → 7 runs alone.

## Could it ship without raising the version?

Not with today's storage. The 1.0.8 sources, run on a schema-6 document into which
a newer peer had synced prototype data, did this:

| In 1.0.8                               | Node `prototype`                | Prototype override on an instance     |
| -------------------------------------- | ------------------------------- | ------------------------------------- |
| Open, sync, edit, reparent (Yjs)       | kept                            | kept                                  |
| Open, sync, edit, reparent (compact)   | kept                            | not checked                           |
| Resolve the instance's layers          | not affected                    | **throws** (`reading 'fields'`)       |
| Native scene snapshot (`look`, reflow) | dropped                         | **throws** (not a canonical property) |
| Duplicate the node                     | dropped                         | kept                                  |
| Duplicate the page                     | kept, targets the original page | kept, targets the original page       |

So one instance with an interaction of its own makes every 1.0.8 client sharing the
document fail wherever it resolves that instance. Shipping at schema 6 needs another
place for an instance's own prototype (1.0.8 ignores a `prototype` value on the
instance's node) and acceptance of the losses above. That is a storage change to
decide on, not a version constant.

1.0.8 refuses a schema-7 document (`WorkspaceSchemaVersionError`) and says
"This workspace uses a different version of Crystal. Update the app and try again."

## Coexistence

- A document stays at schema 6 until a schema-7 client opens it locally or a
  schema-7 server loads it for writing. Both publish the raised document.
- An offline 1.0.8 keeps its unsent edits in its own journal. After the update they
  upgrade with the document and merge; the step rewrites nothing they touch.
- A server on schema 6 rejects a compact write of `prototype` (unknown node
  property) and refuses a schema-7 document, so it must not meet a schema-7 client.

## Rollout order

1. The owner approves the forced update.
2. Build the schema-7 client and verify it on nightly against a schema-7 server
   that holds no production documents.
3. Deploy the schema-7 server, then promote the client to stable **in the same
   window**. The server's first load of a hosted document already locks 1.0.8 out
   of it, so deploying the server ahead of the client leaves stable users with no
   version that opens their files.

## Rollback and recovery

- **Before any document is raised:** redeploy the previous server.
- **After:** the previous server and 1.0.8 cannot read raised documents. Fix
  forward. Never lower `storeVersion`: 1.0.8 would then meet the override above.
- **Local:** a browser upgrade stores the source as a recovery log and a native one
  leaves its verified recovery copies. No tool restores them for an older app.
- **Interruption:** publication is fenced on the source; a failed or repeated
  upgrade leaves the original usable (`packages/workspace/README.md`).

## Evidence and gaps

- Executed in this repo: `__tests__/migrations/releasedSchema6Document.test.ts`
  (upgrade, open and offline merge of the 1.0.8 captures) and
  `releasedDocument.test.ts` (1.0.0).
- Executed once by hand on 2026-12-25, not in CI: the table above and the refusal,
  on the 1.0.8 sources.
- Not executed: the shipped 1.0.8 binary, a 1.0.8 client connected to a schema-7
  server or holding a document open while a peer raises it, a server deploy or
  rollback.
