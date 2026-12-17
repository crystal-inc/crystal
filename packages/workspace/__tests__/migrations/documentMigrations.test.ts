import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { migrateDocument } from '../../src/migrations/migrateDocument';
import { planMigration } from '../../src/migrations/planMigration';
import { DocumentMigrationError } from '../../src/migrations/DocumentMigrationError';
import type { DocumentMigrationRegistry } from '../../src/migrations/types';
import {
  WORKSPACE_COMPACT_MIGRATIONS,
  WORKSPACE_YJS_MIGRATIONS,
} from '../../src/migrations/registry';
import { CURRENT_WORKSPACE_SCHEMA_VERSION } from '../../src/design-document/workspaceSchema';

const encode = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value));
const decode = (bytes: Uint8Array) =>
  JSON.parse(new TextDecoder().decode(bytes));
const jsonFormat = {
  readVersion: (bytes: Uint8Array): number => decode(bytes).version,
};
const registry: DocumentMigrationRegistry = {
  family: 'test-document',
  minimumVersion: 5,
  currentVersion: 7,
  steps: [
    {
      id: '006-add-color',
      fromVersion: 5,
      toVersion: 6,
      migrate: (bytes) =>
        encode({ ...decode(bytes), version: 6, color: 'blue' }),
    },
    {
      id: '007-rename-title',
      fromVersion: 6,
      toVersion: 7,
      migrate: (bytes) => {
        const { title, ...rest } = decode(bytes);
        return encode({ ...rest, version: 7, name: title });
      },
    },
  ],
};

describe('document migration chain', () => {
  it.each([
    [
      4,
      registry,
      'UNSUPPORTED_DOCUMENT_VERSION',
      'test-document: unsupported document version 4',
    ],
    [
      5,
      { ...registry, steps: [registry.steps[0]!] },
      'MISSING_DOCUMENT_MIGRATION',
      'test-document: no migration from version 6',
    ],
    [
      7,
      { ...registry, family: '' },
      'INVALID_MIGRATION_REGISTRY',
      ': invalid format/version range',
    ],
  ] as const)(
    'retains the document error contract for version %i',
    (version, selected, code, message) => {
      expect(() => planMigration(version, selected)).toThrow(
        DocumentMigrationError,
      );
      expect(() => planMigration(version, selected)).toThrow(
        expect.objectContaining({ code, message }),
      );
    },
  );

  it('upgrades across skipped releases, retaining unknown content and source bytes', () => {
    const source = encode({
      version: 5,
      title: 'First project',
      pluginData: { unknown: ['retained'] },
    });
    const before = source.slice();
    const result = migrateDocument(source, registry, jsonFormat);
    expect(result.appliedMigrationIds).toEqual([
      '006-add-color',
      '007-rename-title',
    ]);
    expect(decode(result.bytes)).toEqual({
      version: 7,
      name: 'First project',
      color: 'blue',
      pluginData: { unknown: ['retained'] },
    });
    expect(source).toEqual(before);
    expect(
      migrateDocument(result.bytes, registry, jsonFormat).appliedMigrationIds,
    ).toEqual([]);
  });

  it('runs only remaining steps and returns current bytes without copying', () => {
    expect(planMigration(6, registry).map((step) => step.id)).toEqual([
      '007-rename-title',
    ]);
    const source = encode({ version: 7, name: 'Current' });
    expect(migrateDocument(source, registry, jsonFormat).bytes).toBe(source);
  });

  it('rejects old, future and malformed versions rather than guessing or downgrading', () => {
    for (const version of [4, 8, NaN, 5.5])
      expect(() => planMigration(version, registry)).toThrow();
  });

  it('validates the entire path before executing a first step', () => {
    let calls = 0;
    const incomplete = {
      ...registry,
      steps: [
        {
          ...registry.steps[0]!,
          migrate: (bytes: Uint8Array) => {
            calls++;
            return bytes;
          },
        },
      ],
    };
    expect(() =>
      migrateDocument(encode({ version: 5 }), incomplete, jsonFormat),
    ).toThrow();
    expect(calls).toBe(0);
  });

  it('rejects ambiguous registries even if data is already current', () => {
    for (const steps of [
      [...registry.steps, registry.steps[0]!],
      [
        registry.steps[0]!,
        { ...registry.steps[1]!, id: registry.steps[0]!.id },
      ],
      [{ ...registry.steps[0]!, toVersion: 7 }],
    ])
      expect(() => planMigration(7, { ...registry, steps })).toThrow();
  });

  it('isolates a failed mutating step and never executes the following step', () => {
    const source = encode({ version: 5, title: 'Safe original' });
    const before = source.slice();
    const failing = {
      ...registry,
      steps: [
        {
          ...registry.steps[0]!,
          migrate(bytes: Uint8Array): Uint8Array {
            bytes.fill(0);
            throw new Error('disk-independent transform failure');
          },
        },
        registry.steps[1]!,
      ],
    };
    expect(() => migrateDocument(source, failing, jsonFormat)).toThrow(
      '006-add-color',
    );
    expect(source).toEqual(before);
  });

  it('verifies the produced version rather than trusting a step declaration', () => {
    const wrong = {
      ...registry,
      steps: [
        { ...registry.steps[0]!, migrate: (bytes: Uint8Array) => bytes },
        registry.steps[1]!,
      ],
    };
    expect(() =>
      migrateDocument(encode({ version: 5 }), wrong, jsonFormat),
    ).toThrow('006-add-color');
  });

  it('chains real Yjs snapshots while preserving CRDT content and binary resources', () => {
    const sourceDoc = new Y.Doc();
    sourceDoc.getMap('meta').set('storeVersion', 5);
    sourceDoc.getMap('images').set('image-a', new Uint8Array([1, 2, 3]));
    sourceDoc.getText('future-content').insert(0, 'Do not simplify');
    const source = Y.encodeStateAsUpdate(sourceDoc);
    sourceDoc.destroy();
    const readVersion = (bytes: Uint8Array): number => {
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, bytes);
        return Number(doc.getMap('meta').get('storeVersion'));
      } finally {
        doc.destroy();
      }
    };
    const yjsRegistry: DocumentMigrationRegistry = {
      family: 'workspace/yjs',
      minimumVersion: 5,
      currentVersion: 7,
      steps: [5, 6].map((fromVersion) => ({
        id: `to-${fromVersion + 1}`,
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
    const result = migrateDocument(source, yjsRegistry, { readVersion });
    const check = new Y.Doc();
    try {
      Y.applyUpdate(check, result.bytes);
      expect(check.getMap('meta').get('storeVersion')).toBe(7);
      expect(check.getMap('images').get('image-a')).toEqual(
        new Uint8Array([1, 2, 3]),
      );
      expect(check.getText('future-content').toString()).toBe(
        'Do not simplify',
      );
    } finally {
      check.destroy();
    }
    expect(readVersion(source)).toBe(5);
  });
});

describe('registered workspace migrations', () => {
  it('reach schema 7 from the shipped baseline in both formats', () => {
    expect(CURRENT_WORKSPACE_SCHEMA_VERSION).toBe(7);
    for (const [registry, programs, prototype] of [
      [WORKSPACE_YJS_MIGRATIONS, 'yjs-006-programs', 'yjs-007-prototype'],
      [
        WORKSPACE_COMPACT_MIGRATIONS,
        'compact-006-programs',
        'compact-007-prototype',
      ],
    ] as const) {
      expect(registry.minimumVersion).toBe(5);
      expect(registry.currentVersion).toBe(CURRENT_WORKSPACE_SCHEMA_VERSION);
      expect(planMigration(5, registry).map((step) => step.id)).toEqual([
        programs,
        prototype,
      ]);
      // An unreleased schema-6 build's document takes the prototype step alone.
      expect(planMigration(6, registry).map((step) => step.id)).toEqual([
        prototype,
      ]);
      expect(planMigration(7, registry)).toEqual([]);
      for (const version of [4, 8])
        expect(() => planMigration(version, registry)).toThrow(
          expect.objectContaining({ code: 'UNSUPPORTED_DOCUMENT_VERSION' }),
        );
    }
  });
});
