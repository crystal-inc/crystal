import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { migrateDocument } from '../../src/migrations/migrateDocument';
import { WORKSPACE_YJS_MIGRATIONS } from '../../src/migrations/registry';
import { WorkspaceDoc } from '../../src';

const fixture = new Uint8Array(
  readFileSync(
    new URL(
      '../../../../testing/compatibility/releases/1.0.0/workspace/schema-5.yjs',
      import.meta.url,
    ),
  ),
);
const provenance = JSON.parse(
  readFileSync(
    new URL(
      '../../../../testing/compatibility/releases/1.0.0/workspace/schema-5.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
const readVersion = (bytes: Uint8Array): number => {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, bytes);
    return Number(doc.getMap('meta').get('storeVersion'));
  } finally {
    doc.destroy();
  }
};

it('upgrades the frozen released document to schema 7 without changing anything else', () => {
  expect(createHash('sha256').update(fixture).digest('hex')).toBe(
    provenance.sha256,
  );
  const before = fixture.slice();
  const result = migrateDocument(fixture, WORKSPACE_YJS_MIGRATIONS, {
    readVersion,
  });
  expect(result).toMatchObject({ fromVersion: 5, toVersion: 7 });
  expect(result.appliedMigrationIds).toEqual([
    'yjs-006-programs',
    'yjs-007-prototype',
  ]);
  expect(fixture).toEqual(before);
  const source = new Y.Doc();
  const upgraded = new Y.Doc();
  try {
    Y.applyUpdate(source, fixture);
    Y.applyUpdate(upgraded, result.bytes);
    const sourceRoots = [...source.share.keys()];
    expect([...upgraded.share.keys()].sort()).toEqual([...sourceRoots].sort());
    for (const root of sourceRoots) {
      const original = source.getMap(root).toJSON();
      const migrated = upgraded.getMap(root).toJSON();
      if (root === 'meta')
        expect(migrated).toEqual({ ...original, storeVersion: 7 });
      else expect(migrated).toEqual(original);
    }
    expect(upgraded.getMap('programs').size).toBe(0);
    // Causal history: every item the released writer made is still known.
    const targetVector = Y.decodeStateVector(Y.encodeStateVector(upgraded));
    for (const [client, clock] of Y.decodeStateVector(
      Y.encodeStateVector(source),
    ))
      expect(targetVector.get(client) ?? 0).toBeGreaterThanOrEqual(clock);
  } finally {
    source.destroy();
    upgraded.destroy();
  }
  expect(
    migrateDocument(result.bytes, WORKSPACE_YJS_MIGRATIONS, { readVersion })
      .appliedMigrationIds,
  ).toEqual([]);
});

it('opens the frozen released document through the in-memory snapshot path', async () => {
  const doc = await WorkspaceDoc.createEphemeralFromSnapshot({
    workspaceId: provenance.workspaceId,
    update: fixture,
    revision: 'released-schema-5-fixture',
  });
  try {
    expect(doc.ydoc.getMap('meta').get('storeVersion')).toBe(7);
    expect(doc.getPages()[0]!.name).toBe('Retained page');
    expect(doc.getFonts()[0]!.id).toBe('synthetic-font');
    expect(doc.ydoc.getMap('programs').size).toBe(0);
  } finally {
    await doc.destroy();
  }
});

it('merges an offline 1.0.0 background edit without losing a newer dark colour', async () => {
  const offline = new Y.Doc();
  Y.applyUpdate(offline, fixture);
  const doc = await WorkspaceDoc.createEphemeralFromSnapshot({
    workspaceId: provenance.workspaceId,
    update: fixture,
    revision: 'released-schema-5-fixture',
  });
  try {
    const page = doc.getPages()[0]!;
    expect(page.darkCanvasColor).toBeNull();
    await doc.atomic('Dark colour', () =>
      doc.setPageDarkCanvasColor(page.id, '#123456'),
    );
    // The released setter replaces the entire { color, pattern } value.
    const background = { color: '#ffffff', pattern: 'dots' };
    const record = offline.getMap<Y.Map<unknown>>('pages').get(page.id)!;
    record.set('canvasBackground', background);
    Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(offline));
    expect(page.canvasBackground).toEqual(background);
    expect(page.darkCanvasColor).toBe('#123456');
  } finally {
    offline.destroy();
    await doc.destroy();
  }
});
