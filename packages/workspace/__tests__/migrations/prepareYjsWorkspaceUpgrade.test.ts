import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  needsYjsWorkspaceUpgrade,
  prepareYjsWorkspaceUpgrade,
} from '../../src/migrations/prepareYjsWorkspaceUpgrade';

const behavior = vi.hoisted(() => ({ identity: false, reset: false }));
vi.mock('../../src/migrations/registry', async (original) => {
  const actual =
    await original<typeof import('../../src/migrations/registry')>();
  return {
    ...actual,
    WORKSPACE_YJS_MIGRATIONS: {
      ...actual.WORKSPACE_YJS_MIGRATIONS,
      minimumVersion: 3,
      steps: [
        ...[3, 4].map((fromVersion) => ({
          id: `test-to-${fromVersion + 1}`,
          fromVersion,
          toVersion: fromVersion + 1,
          migrate(bytes: Uint8Array) {
            const doc = new Y.Doc();
            try {
              Y.applyUpdate(doc, behavior.reset ? fixture : bytes);
              doc.getMap('meta').set('storeVersion', fromVersion + 1);
              if (behavior.identity)
                doc.getMap('meta').set('workspaceId', 'foreign');
              return Y.encodeStateAsUpdate(doc);
            } finally {
              doc.destroy();
            }
          },
        })),
        ...actual.WORKSPACE_YJS_MIGRATIONS.steps,
      ],
    },
  };
});
const fixture = new Uint8Array(
  readFileSync(
    new URL(
      '../../../../testing/compatibility/releases/1.0.0/workspace/schema-5.yjs',
      import.meta.url,
    ),
  ),
);
afterEach(() => {
  behavior.identity = false;
  behavior.reset = false;
});
function oldDocument() {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, fixture);
  doc.getMap('meta').set('storeVersion', 3);
  doc.getMap('meta').set('retained-extension', { value: true });
  return doc;
}
it('prepares a complete chained causal delta without mutating the source', () => {
  const source = oldDocument();
  const before = Y.encodeStateAsUpdate(source);
  const prepared = prepareYjsWorkspaceUpgrade(source)!;
  expect(prepared.appliedMigrationIds).toEqual([
    'test-to-4',
    'test-to-5',
    'yjs-006-programs',
    'yjs-007-prototype',
  ]);
  expect(Y.encodeStateAsUpdate(source)).toEqual(before);
  Y.applyUpdate(source, prepared.update);
  expect(source.getMap('meta').get('storeVersion')).toBe(7);
  expect(source.getMap('meta').get('retained-extension')).toEqual({
    value: true,
  });
  expect(source.getMap('fontBodies').size).toBeGreaterThan(0);
  expect(prepareYjsWorkspaceUpgrade(source)).toBeNull();
  source.destroy();
});
it('prepares the released schema-5 document with the programs and prototype steps', () => {
  const source = new Y.Doc();
  Y.applyUpdate(source, fixture);
  const before = Y.encodeStateAsUpdate(source);
  const prepared = prepareYjsWorkspaceUpgrade(source)!;
  expect(prepared).toMatchObject({ fromVersion: 5, toVersion: 7 });
  expect(prepared.appliedMigrationIds).toEqual([
    'yjs-006-programs',
    'yjs-007-prototype',
  ]);
  expect(Y.encodeStateAsUpdate(source)).toEqual(before);
  Y.applyUpdate(source, prepared.update);
  expect(source.getMap('meta').get('storeVersion')).toBe(7);
  expect(source.getMap('programs').size).toBe(0);
  expect(source.getMap('fontBodies').size).toBeGreaterThan(0);
  expect(prepareYjsWorkspaceUpgrade(source)).toBeNull();
  source.destroy();
});
it.each(['identity', 'reset'] as const)(
  'rejects an invalid %s transformation and retains the source',
  (mode) => {
    const source = oldDocument();
    const before = Y.encodeStateAsUpdate(source);
    behavior[mode] = true;
    expect(() => prepareYjsWorkspaceUpgrade(source)).toThrow(
      mode === 'identity' ? 'identity' : 'causal history',
    );
    expect(Y.encodeStateAsUpdate(source)).toEqual(before);
    source.destroy();
  },
);
it('refuses conversion while causal input is incomplete', () => {
  const source = oldDocument();
  const missing = new Y.Doc();
  missing.getMap('unrelated').set('one', 1);
  const vector = Y.encodeStateVector(missing);
  missing.getMap('unrelated').set('two', 2);
  Y.applyUpdate(source, Y.encodeStateAsUpdate(missing, vector));
  expect(source.store.pendingStructs).not.toBeNull();
  expect(() => prepareYjsWorkspaceUpgrade(source)).toThrow('incomplete');
  source.destroy();
  missing.destroy();
});
it('does not bind workspace roots for fresh or resource-only providers', () => {
  const fresh = new Y.Doc();
  expect(needsYjsWorkspaceUpgrade(fresh)).toBe(false);
  expect(fresh.share.size).toBe(0);
  fresh.getMap('images').set('a', new Uint8Array([1]));
  expect(prepareYjsWorkspaceUpgrade(fresh)).toBeNull();
  expect([...fresh.share.keys()]).toEqual(['images']);
  fresh.destroy();
});
