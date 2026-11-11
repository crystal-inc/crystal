import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { migrateDocument } from '../../src/migrations/migrateDocument';
import { WORKSPACE_YJS_MIGRATIONS } from '../../src/migrations/registry';
import type { DocumentMigrationRegistry } from '../../src/migrations/types';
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

it('opens frozen released data without silently rewriting its schema', async () => {
  expect(createHash('sha256').update(fixture).digest('hex')).toBe(
    provenance.sha256,
  );
  const result = migrateDocument(fixture, WORKSPACE_YJS_MIGRATIONS, {
    readVersion,
  });
  expect(result.bytes).toBe(fixture);
  expect(result.appliedMigrationIds).toEqual([]);
  const doc = await WorkspaceDoc.createEphemeralFromSnapshot({
    workspaceId: provenance.workspaceId,
    update: fixture,
    revision: 'released-schema-5-fixture',
  });
  try {
    expect(doc.getPages()[0]!.name).toBe('Retained page');
    expect(doc.getFonts()[0]!.id).toBe('synthetic-font');
  } finally {
    await doc.destroy();
  }
});

it('upgrades the released document through two steps without losing pages or font bytes', () => {
  const registry: DocumentMigrationRegistry = {
    ...WORKSPACE_YJS_MIGRATIONS,
    currentVersion: 7,
    steps: [5, 6].map((fromVersion) => ({
      id: `fixture-only-to-${fromVersion + 1}`,
      fromVersion,
      toVersion: fromVersion + 1,
      migrate(bytes) {
        const doc = new Y.Doc();
        try {
          Y.applyUpdate(doc, bytes);
          doc.getMap('meta').set('storeVersion', fromVersion + 1);
          return Y.encodeStateAsUpdate(doc);
        } finally {
          doc.destroy();
        }
      },
    })),
  };
  const result = migrateDocument(fixture, registry, { readVersion });
  expect(result.appliedMigrationIds).toHaveLength(2);
  const before = new Y.Doc();
  const after = new Y.Doc();
  try {
    Y.applyUpdate(before, fixture);
    Y.applyUpdate(after, result.bytes);
    for (const root of before.share.keys()) {
      const source = before.getMap(root).toJSON();
      const upgraded = after.getMap(root).toJSON();
      if (root === 'meta')
        expect(upgraded).toEqual({ ...source, storeVersion: 7 });
      else expect(upgraded).toEqual(source);
    }
    expect(readVersion(fixture)).toBe(5);
  } finally {
    before.destroy();
    after.destroy();
  }
});
