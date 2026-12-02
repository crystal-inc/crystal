# Maintaining shipped Crystal clients

Default: released desktop clients continue to work until the owner explicitly
retires support. A new server deployment or app release does not imply that
every user has updated. This applies to B2C and B2B installations alike.

Always assess compatibility; write migrations when the stored representation
changes. An API adapter can be needed even without a database migration. A UI
change with unchanged contracts/data can need neither.

## Frontend and historical behavior

Use the per-owner [`compatibility/` convention](frontend.md) for historical
read/request schemas and executable legacy behavior. Storage/transport ingress
presents the current model; UI and domain consumers do not branch on old formats.
Shared ESLint enforces the import direction through explicit public `index`
entries. Tests retain access to historical implementations and released fixtures.

`@repo/shared/compatibility` provides pure version-path planning; it does not own
data conversion or publication. Workspace uses it through its existing document
error contract. Data upgrades chain every required step; historical commands
select one admitted handler and retain their original effects/receipts. Keep
existing SQL/document/storage migration registries at their current owners.

## Where changes belong

| Boundary                                   | Existing owner and implementation                                                                      | How to evolve it                                                                                                                                                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public RPC and socket vocabulary           | `packages/server/api-contracts/src/`; private server inbound adapters                                  | Keep old request/response semantics. Prefer additive changes after checking old decoders; introduce an explicit version/adapter when needed. Missing capabilities mean the old contract, not the newest one.                |
| Server PostgreSQL                          | `apps/server/src/platform/persistence/migrations/`, registered in `run-migrations.ts` beside it        | Append a unique migration ID to the explicit ordered list. Never edit/reorder applied history or add checksum exceptions for a new change.                                                                                  |
| Server snapshot envelope                   | `apps/server/src/features/documents/adapters/outbound/document-protocol.adapter.ts`                    | Register deterministic `DocumentMigration` steps through the existing port; distinguish envelope versions from the workspace schema inside the bytes.                                                                       |
| Shared document schema                     | `packages/workspace/src/design-document/workspaceSchema.ts`, hydration/snapshot inspection             | Add executable transformations under the workspace owner when required; wire all open/import/restore/server admission paths. A version constant or documentation-only directory is not a migration.                         |
| Native local SQLite library                | `apps/native/src-tauri/src/local_library/schema.rs`, `store.rs`, `schema_migrations/`                  | Extend the existing backed-up transactional upgrade chain; keep all previously supported starting versions. Do not confuse library upgrade with `migration.rs`, which imports a legacy library into a separate destination. |
| Browser persistence and old-library import | `packages/workspace/src/persistence/`, `packages/client/product/src/features/local-library-migration/` | Respect cross-tab ownership/upgrade locks. Preserve the source until destination verification and completion receipts.                                                                                                      |
| Pending document uploads                   | `packages/client/product/src/features/editor/core/workspace/documentSync/outbox.ts`                    | Preserve frozen payload bytes, identity, origin, order and retry state. Existing inline payload readers are intentional compatibility paths.                                                                                |
| Portable `.crystal` bundles                | `packages/crystal-format/src/container/container.ts`, text parser/printer                              | Migrate the container and document content at their respective owners. Retain resources and unknown content or reject an unsupported edit without rewriting the source.                                                     |
| Compact snapshots/operations               | `packages/document-ops/src/codec.ts`, snapshot codecs; server format routing                           | Treat binary format, operation semantics and socket protocol separately. Retain older decoders while needed; converting hosted documents also changes which clients can open them.                                          |

`apps/server` is a symlink into a private repository. Its implementation and tests
stay there; follow the existing two-repository workflow. Do not copy private
source into this public repo. The table is an ownership map, not a new runner.

## Safe change sequence

1. Locate affected released readers/writers using
   [the release records](../../testing/compatibility/README.md). Record the
   smallest set of boundaries the feature changes.
2. **Expand:** deploy server support for old and new requests/data, preserving
   behavior for omitted fields. Make new columns compatible with old writes.
   When both representations exist, define a single authority and synchronized
   writes; a one-time backfill alone cannot handle a returning offline writer.
3. **Migrate:** apply deterministic local transformations before document writers
   attach. For server backfills, use bounded batches, a durable cursor and an
   explicit completion check. Keep the old source/receipts until verified.
4. **Release:** ship the new client after required server support. If older
   servers remain reachable, handle missing capabilities without issuing an
   unsupported mutation. Exercise the old client again after new-client writes.
5. **Contract:** remove old representations/endpoints only after the owner
   approves retirement and queued/offline work has a recovery route. Lack of
   recent telemetry does not prove there are no offline clients.

Server deploy rollback only switches code; the deploy installer (in the
private server repository) explicitly does not undo database migrations. Check that the previous backend
can run against the expanded schema. If not, define a forward fix or a reviewed
restore procedure, including writes made after the backup. Never automatically
run destructive down migrations to make old code start.

## Current limits found in the source audit

Audit baseline: public `fb96bb468f46d715b8927ec60e8d1642c7b068a6`, private
`3496a6fb09a29946bdaaa25d3776892aa0638ddf` (2026-11-08).

- Workspace `storeVersion` was **5** at this audit and is now **6**: the first
  real step (`yjs-006-programs` / `compact-006-programs`, document programs)
  only raises the version, so the released 1.0.0 client refuses schema-6
  documents (owner decision: forced update). Actual open paths now prepare and publish registered upgrades
  before editing: native journal source-head CAS with receipt recovery, browser
  Yjs exclusive admission plus exact source-log CAS, compact exact-record atomic
  publication, and memory-only snapshot conversion. Both backends test real
  stored opens through two test-only steps and cold reopen without rerunning.
  Server projections replay every raw stored row before domain conversion. The
  writable load publishes a full migrated baseline under the existing document
  generation/head fence before commands; the resulting generation is returned to
  callers. Isolated readers without publication refuse writes on converted state.
  A future bump requires
  real transformations for every affected registry and an old-writer policy.
- Native library `user_version` is **3**. Creation and opening versions 1/2 now use the same real ordered
  SQL history through `rusqlite_migration`, retaining backup, integrity backfill
  and a single version owner. Unsupported versions are rejected. This is independent of
  the registry database's own `user_version=1`.
- The upload outbox has IndexedDB version **3** and retains older inline
  payload readers. Its version is independent of the workspace's version.
- Server snapshot envelope defaults to schema/protocol **1/1**. Its migration
  registry is empty by default; compact has a separately admitted envelope.
  A migration seam exists, but old domain formats are not thereby supported.
- The socket registry admits Yjs v2/v3 and compact v4, and retires v1. Converting
  a Yjs document to compact prevents its v2/v3 clients from reopening that
  document. Do not use bulk conversion as a transparent upgrade.
- Compact snapshot decoding supports CDS1/CDS2; `.crystal` zip manifests require
  formatVersion 1. Neither implies future-format round-trip support.
- Several persisted codecs deliberately reject unknown fields. Adding a stored
  field without a reader/version strategy can therefore break an older build.
- The updater prepares an update and offers restart; it does not prove that
  every running/offline client has restarted or that its data was migrated.

Synthetic released schema-5 fixtures and actual open-path tests exercise content
preservation, skipped releases, source fencing, failed publication and reopen.
Focused Rust tests exercise actual SQLite upgrades and native journal publication
(including chunked payloads). These are not an executed old-binary compatibility
suite. Never loosen version checks as a substitute for transformations.

Historical agent undo bases from a different document schema are refused without
changing the live document. Replaying obsolete operations after converting only
the base would reinterpret history. Supporting undo across such a change requires
an explicit operation/history conversion; normal old documents still upgrade.

## Adding a future migration

Local authoring recipes live beside each history:
[document steps](../../packages/workspace/src/migrations/README.md),
[native SQLite](../../apps/native/src-tauri/src/local_library/schema_migrations/README.md)
and server SQL at `apps/server/src/platform/persistence/migrations/README.md`
inside the private repository.

1. Identify the data owner and released source schema. UI-only changes do not need
   a migration; API compatibility can need an adapter without a stored-data change.
2. Add one immutable executable step per transition under the existing owner
   (for example `migrations/yjs/006_rename_field.ts` once that real change exists).
   Keep historical DTOs/defaults local to the step; do not import mutable current
   model defaults. Never edit or remove an already-shipped step.
3. Register its stable ID/from/to in the affected registry, advance the current
   schema only with the complete chain, and retain all supported starting
   versions. The runner/publication/open paths already exist; reuse them.
4. For Yjs, retain causal history and legacy roots needed by supported writers.
   For compact, preserve sequence, pending identities/semantics and resource
   bytes. Changes crossing these boundaries need a designed compatible transition,
   not a guard removal. Define how returning offline writers are handled.
5. Extend frozen fixtures and test the actual owner: skipped-release direct open,
   content/resources/pending retained, failure/interruption, concurrent source
   change, retry/reopen, and mixed old/new writers where supported. Keep old
   fixtures immutable. A successful pure transform alone is insufficient.
6. For SQLite, append a step to `schema_migrations/` and its ordered helper list;
   keep initialization/upgrades under the existing backed-up transaction owner.

No per-migration Markdown file is required. Use one optional cutover/runbook only
when a real change needs rollout or recovery instructions beyond the shared guide.

## Verification for a migration

Use real databases/serialized bytes at the affected boundary. Preserve frozen
fixtures from released writers; do not regenerate them from today's types.

| Scenario                            | Required evidence when affected                                                                           |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Released client → new server        | Old requests accepted; responses decoded by the old parser with unchanged meaning.                        |
| New client → older server           | Safe capability fallback or an enforced server-first rollout.                                             |
| Old local data → new app, offline   | Content, resources, identities and unsent work preserved; direct upgrade across skipped releases.         |
| Crash/restart/retry                 | Data and version agree; repeat execution is a safe no-op or resumes; no duplicate operations.             |
| Old client returns after new writes | No loss, reinterpretation or resurrection of retired fields.                                              |
| Future data → older app             | Source remains untouched on refusal; test the actual old writer before allowing mixed-version editing.    |
| Backend code rollback               | Previous backend works with migrated schema and current data, or the stated recovery procedure is tested. |

Extend existing owner suites: server `run-migrations.usecase.test.ts` and real
PostgreSQL integration tests; native `local_library_store.rs`/recovery/migration
tests; workspace hydration/snapshot/persistence tests; product outbox tests.
Choose tests for the actual transition. No full release build is needed for
documentation changes.

## Basis for these rules

These are Crystal's engineering recommendations derived from primary sources:
[Google API compatibility](https://google.aip.dev/180),
[Stripe versioning](https://stripe.com/blog/api-versioning),
[expand and contract](https://www.prisma.io/dataguide/types/relational/expand-and-contract-pattern),
[PostgreSQL ALTER TABLE](https://www.postgresql.org/docs/current/sql-altertable.html),
[SQLite application version](https://sqlite.org/pragma.html#pragma_user_version)
and [backup](https://sqlite.org/backup.html),
[IndexedDB upgrades](https://www.w3.org/TR/IndexedDB/#opening),
[idempotent retries](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/),
[Yjs updates](https://docs.yjs.dev/api/document-updates),
[Tauri updater](https://v2.tauri.app/plugin/updater/).
Yjs update idempotence is not application-schema compatibility, and the updater
does not migrate Crystal's domain data.
