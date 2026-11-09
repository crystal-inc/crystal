# Adding a native SQLite migration

Read this file before changing the native library's stored SQL schema. These
steps migrate the library database, independently of workspace document schemas,
server PostgreSQL and the legacy-library importer in `migration.rs`.

1. Add the next immutable `NNN_description.sql` beside this file. Use the next
   position in `MIGRATIONS` in `mod.rs`: rusqlite_migration uses that ordered
   history as `PRAGMA user_version`. Preserve every existing position and step.
2. Append `M::up(include_str!("NNN_description.sql"))` in `mod.rs` and advance
   `schema.rs::SCHEMA_VERSION` to the same history length. Creation and upgrades
   must continue through that one list; the helper owns the transaction/version.
3. For a data backfill, use `M::up_with_hook` and a sibling Rust module, as in
   `002_checkpoint_digest.rs`. Keep the hook within the provided transaction;
   propagate failure so the whole chain rolls back. Historical SQL and defaults
   belong in the step, independently of today's domain helpers.
4. Reuse `LibraryStore::open` and `upgrade_schema` for identity checks, verified
   backup and write admission. Runtime commands do not issue schema changes or
   manually update `user_version`.
5. Extend `tests/local_library_schema_migrations.rs` and relevant store/recovery
   tests. Test a clean database, each supported starting version, a skipped-release
   jump, real retained rows/resources/receipts, failed later steps rolling back
   earlier ones, retry, current-version no-op and future-version refusal.

For example, **if a real feature needs a version 4 index**, add:

```sql
-- 004_example_lookup.sql (illustration only; choose an actual query/index)
CREATE INDEX append_receipts_example_lookup
ON append_receipts(stream_id, sequence);
```

Then append its `M::up(...)` entry and set `SCHEMA_VERSION` to 4 in the same change.
This example is not registered and does not change the current version 3 database.
Check the actual query plan and existing indexes before adding a real index.

Keep local source/recovery files on failure. Application downgrades do not run
reverse migrations. A forward fix or reviewed recovery is separate from the
normal upgrade path. Follow the shared compatibility guide in
`docs/compatibility/README.md` from the repository root.
