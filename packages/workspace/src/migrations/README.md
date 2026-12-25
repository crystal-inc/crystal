# Adding a document migration

Read this file before changing a persisted workspace schema or adding a step in
this folder. Stable 1.0.0 and 1.0.1 shipped schema 5, stable 1.0.8 shipped schema 6
(so the 006 steps are immutable), and the current schema is 7
(`yjs/006_programs.ts`, `compact/006_programs.ts`, then `yjs/007_prototype.ts`,
`compact/007_prototype.ts`). This folder owns executable
document transformations; SQLite, server SQL and transport protocols have separate
owners listed in [the compatibility guide](../../../../docs/compatibility/README.md).

## Implement a real change

1. Identify the old serialized shape from a frozen fixture and the released writer.
   Decide how supported offline clients and older writers continue to work. A
   workspace schema bump makes strict older readers reject the document, even
   when the new field itself looks additive. Complete the compatibility strategy
   before enabling a hosted upgrade.
2. Add an immutable step under its format owner, for example
   `yjs/008_add_canvas_unit.ts` or `compact/008_add_canvas_unit.ts`. Name the
   file after the **target** version;
   use a stable, descriptive ID. Keep historical types and literal defaults in
   that step, independent of current model factories.
3. Export a `DocumentMigration` with adjacent `fromVersion`/`toVersion`. Append it
   to the appropriate `steps` array in `registry.ts`; array order is for readers,
   while the planner follows explicit versions. Add all missing transitions.
   Advance `CURRENT_WORKSPACE_SCHEMA_VERSION` only with a complete chain for
   every affected format. A shared schema bump affects both registries.
4. Keep the step independent of persistence, editor classes, network, environment,
   user accounts and wall-clock time. Return a complete snapshot of the same
   format. The existing open paths own source fencing, recovery, durable
   publication and admission to editing/synchronization.
5. Add historical fixture and owner-level tests below. Existing published steps
   and fixtures remain immutable; corrections ship as another forward step.

## Worked Yjs example

This hypothetical 7→8 change makes a previously implicit pixel unit explicit.
It is an authoring example, **not an active migration**. Do not register it or
increase a production version unless the product actually needs this change.

```ts
// yjs/008_add_canvas_unit.ts
import * as Y from 'yjs';
import type { DocumentMigration } from '../types';

export const addCanvasUnitV8: DocumentMigration = {
  id: 'yjs-008-add-canvas-unit',
  fromVersion: 7,
  toVersion: 8,
  migrate(source) {
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, source);
      const meta = doc.getMap<unknown>('meta');
      if (meta.get('storeVersion') !== 7)
        throw new Error('Expected workspace schema 7');
      const existingUnit = meta.get('canvasUnit');
      if (existingUnit !== undefined && existingUnit !== 'px')
        throw new Error('Unrecognized pre-existing canvas unit');
      doc.transact(() => {
        meta.set('canvasUnit', 'px'); // Literal default of this historical format.
        meta.set('storeVersion', 8);
      });
      return Y.encodeStateAsUpdate(doc);
    } finally {
      doc.destroy();
    }
  },
};
```

The matching registry imports that export and adds it to `steps`. The planner
rejects missing transitions and duplicate IDs/source versions before running any
step. `prepareYjsWorkspaceUpgrade` verifies the target schema, workspace identity,
causal history and complete input. Mutate the hydrated Y.Doc; rebuilding it from
JSON would discard the causal history required by saved updates and offline work.
Historical roots needed by old writers remain recognized by `workspaceRoots.ts`.

Yjs byte identity is not semantic determinism: migration client clocks may differ
between preparations. Publication retries resolve the original operation receipt;
they do not regenerate bytes under an already-used operation ID.

## Compact steps

A compact step consumes a **CWS1 capture**, not a bare CDS snapshot. Use
`decodeCompactWorkspaceCapture` and `encodeCompactWorkspaceCapture`; its sections
are committed document bytes, pending batches and Yjs resource bytes. Transform
committed state with the document-ops codecs and preserve the other sections.

`prepareCompactWorkspaceUpgrade` verifies workspace identity and head sequence,
unchanged resource bytes, and unchanged pending operation IDs, order and semantics.
A change that must rewrite queued operations or the separate resource database
needs an explicit transition for those owners; the guard must remain effective.
Use `prepareCompactWorkspaceUpgrade.test.ts` for a complete synthetic step example.

## Required evidence

Place tests in `__tests__/migrations/` and the affected persistence/compact owner
suite. Freeze small synthetic old-format bytes under
`testing/compatibility/releases/<release>/`, with provenance and expected content.
The test must demonstrate:

- Every supported starting version, including a direct upgrade skipping releases;
  current data opens without rerunning steps, future data refuses safely.
- Pages, unknown supported data, resources, workspace identity and pending work
  survive the real `WorkspaceDoc.open` path; snapshot plus trailing rows migrate
  as one complete source.
- A failed transform/publication, concurrent source edit or open older author
  leaves the original usable. Retry and cold reopen do not duplicate work.
- Migration → real edit → durable save → cold replay remains complete. Server
  writers require a published baseline; a migrated RAM-only view cannot write.
- The actual shipped old reader/writer behaves as the compatibility plan promises.
  A passing new-client test alone does not establish that guarantee.

Run focused checks; choose suites for the affected owner rather than a release
build. For the shared pipeline:

```sh
pnpm --filter @repo/workspace exec vitest run __tests__/migrations __tests__/persistence/journalWorkspaceUpgrade.test.ts __tests__/persistence/indexeddbWorkspaceUpgrade.test.ts __tests__/compact/compactWorkspaceUpgrade.test.ts --maxWorkers 1 --no-file-parallelism
pnpm --filter @repo/workspace check-types
```

Use `docs/compatibility/change-template.md` for a complex rollout record. Individual
steps do not require separate Markdown descriptions.
