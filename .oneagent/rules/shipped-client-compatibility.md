---
name: 'Shipped client compatibility'
description: 'Preserve released API, sync and persisted-data contracts when evolving Crystal'
globs: '**/*.{ts,tsx,js,rs,sql,json,yml,yaml}'
applyTo: '**/*.{ts,tsx,js,rs,sql,json,yml,yaml}'
paths:
  - "**/*.{ts,tsx,js,rs,sql,json,yml,yaml}"
---

# Preserve shipped clients

1. **Identify the boundary before editing.** Check API/RPC responses and requests,
   auth/session flows, WebSocket frames, document formats, local SQLite,
   IndexedDB/localStorage, and durable queues affected by the change. Use the
   released source/fixtures in `testing/compatibility/releases/`, not only current
   shared types. App SemVer, API protocol and storage versions are independent.
2. **Keep old readers and writers working.** Preserve omitted-field defaults,
   response shapes, enum handling, errors, pagination and retry semantics. An
   extra field or enum member is compatible only if the shipped decoder accepts
   it. Keep validation and authorization at the boundary; adapt old contracts to
   the canonical internal model instead of weakening validators globally.
   Keep version-specific read/request adapters and legacy behavior in the owning
   module's `compatibility/`, behind its public `index.ts`. Normalize at ingress;
   components and current domain logic consume the current model. New tool schemas
   and prompts expose only the current contract; supported older inputs enter through
   the compatibility entry. Follow `docs/compatibility/frontend.md` for layout,
   import guards and executable examples.
3. **Migrate at the data owner.** Add immutable server SQL migrations to the
   existing ordered registry. Local upgrades run offline before writers attach,
   retain documents/resources/unsent operations, commit data and version together,
   and safely resume after interruption. Reuse each owner's existing machinery;
   see `docs/compatibility/README.md`. Append immutable real steps to the existing
   format registry and test the actual open/publication path. Reuse the ready
   native journal CAS, browser admission and compact atomic publisher; do not
   build migration runners in UI code. Keep historical DTOs/defaults local to
   each step. Bundle the complete chain for skipped-release offline upgrades.
   A schema constant alone is never a migration. UI-only changes need none.
   Before writing a document step, read `packages/workspace/src/migrations/README.md`;
   before changing native SQL, read
   `apps/native/src-tauri/src/local_library/schema_migrations/README.md`.
   For server SQL, read `apps/server/src/platform/persistence/migrations/README.md`
   in its private owner repository.
4. **Use expand → migrate → contract.** Define read/write authority and how old
   writes update the new representation. Keep transitional API adapters and
   readers while supported clients can use them, even after a backfill. Remove
   them only after an explicit support-retirement decision covering offline
   clients. Old pre-release cleanup specs do not override shipped compatibility.
5. **Protect unfamiliar data.** Refuse unsupported writes and retain the source;
   never reset a document/queue to recover from a version error. Preserve unknown
   data during read/edit/save, or prevent that edit. Never blindly bump a schema
   constant, relabel bytes as a new format, or convert a shared CRDT in place
   while incompatible peers can still write. A copy/restore plan must retain
   pending work and identity. Older binaries cannot gain future guards retroactively.
6. **Prove the affected transitions.** Test the actual old contract against the
   new server; direct upgrades that skip releases (all required steps bundled
   offline); old data/queued work through upgrade; interruption/retry; and a
   returning old writer. Check rollback code against the expanded database and
   check newer-client/older-server behavior when rollout can overlap. Preserve
   operation IDs, account/origin fences and deduplication semantics. A clean
   install, new-client/new-server test or current-type compilation is insufficient.
7. **Report the result.** State supported releases, affected boundaries,
   migration/no-migration reason, rollout order, rollback/recovery and evidence
   gaps. Use `docs/compatibility/change-template.md` for nontrivial changes.
   Never claim compatibility from a release record alone: it is provenance,
   not an executed compatibility test.
