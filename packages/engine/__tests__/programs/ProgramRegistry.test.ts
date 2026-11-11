import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { ProgramDefinition } from '@repo/paint';
import { CompactDocument } from '../../src/compact/CompactDocument';
import {
  CompactProgramRegistry,
  ProgramDefinitionError,
  programSourceHash,
  YjsProgramRegistry,
  type ProgramRegistry,
} from '../../src/programs';

const fill: ProgramDefinition = {
  id: 'p1',
  name: 'Grain',
  role: 'fill',
  source: 'half4 main(float2 p) { return half4(1); }',
  inputs: [
    {
      name: 'amount',
      label: 'Amount',
      type: 'number',
      min: 0,
      max: 1,
      default: 0.5,
    },
  ],
  pass: {
    source: 'half4 main(float2 p) { return half4(0); }',
    resolutionScale: 0.5,
  },
};
const effect: ProgramDefinition = {
  id: 'p2',
  name: 'Glow',
  role: 'effect',
  source: 'half4 main(float2 p) { return half4(0.5); }',
  inputs: [],
  bleed: 24,
};

interface Harness {
  readonly registry: ProgramRegistry;
  /** Store a record as a peer would, bypassing the registry. */
  writeRaw(id: string, props: Record<string, unknown>): void;
  readRaw(id: string, key: string): unknown;
  destroy(): void;
}

const backends: readonly [string, () => Harness][] = [
  [
    'yjs',
    () => {
      const ydoc = new Y.Doc();
      const root = ydoc.getMap<Y.Map<unknown>>('programs');
      const registry = new YjsProgramRegistry(ydoc, root, 'origin');
      return {
        registry,
        writeRaw: (id, props) =>
          ydoc.transact(() => {
            const record = new Y.Map<unknown>();
            for (const [key, value] of Object.entries(props))
              record.set(key, value);
            root.set(id, record);
          }, 'peer'),
        readRaw: (id, key) => root.get(id)?.get(key),
        destroy: () => (registry.destroy(), ydoc.destroy()),
      };
    },
  ],
  [
    'compact',
    () => {
      const compact = new CompactDocument();
      const registry = new CompactProgramRegistry(compact, 'origin');
      return {
        registry,
        writeRaw: (id, props) =>
          compact.transact('peer', () =>
            compact.create('program', id, props as never),
          ),
        readRaw: (id, key) => compact.get('program', id, key),
        destroy: () => (registry.destroy(), compact.destroy()),
      };
    },
  ],
];

describe.each(backends)('%s program registry', (_name, open) => {
  it('upserts, reads, lists and removes definitions', () => {
    const { registry, destroy } = open();
    expect(registry.get('p1')).toBeUndefined();
    registry.upsert(fill);
    registry.upsert(effect);
    expect(registry.get('p1')).toEqual(fill);
    expect(registry.get('p2')).toEqual(effect);
    expect(registry.list().map((d) => d.id)).toEqual(['p1', 'p2']);

    const renamed: ProgramDefinition = {
      ...fill,
      name: 'Grain 2',
      pass: undefined,
    };
    delete (renamed as { pass?: unknown }).pass;
    registry.upsert(renamed);
    expect(registry.get('p1')).toEqual(renamed);

    registry.remove('p1');
    expect(registry.get('p1')).toBeUndefined();
    expect(registry.list().map((d) => d.id)).toEqual(['p2']);
    registry.remove('missing');

    registry.upsert(fill);
    expect(registry.get('p1')).toEqual(fill);
    destroy();
  });

  it('a re-upsert after remove holds only the new definition', () => {
    const { registry, writeRaw, readRaw, destroy } = open();
    const { id: _id, ...stored } = fill;
    writeRaw('p1', { ...stored, futureKey: 'kept by a newer writer' });
    expect(readRaw('p1', 'futureKey')).toBe('kept by a newer writer');
    registry.remove('p1');
    registry.upsert({ ...effect, id: 'p1' });
    expect(readRaw('p1', 'futureKey')).toBeUndefined();
    expect(readRaw('p1', 'pass')).toBeUndefined();
    expect(registry.get('p1')).toEqual({ ...effect, id: 'p1' });
    destroy();
  });

  it('upsert rejects an invalid definition', () => {
    const { registry, destroy } = open();
    expect(() => registry.upsert({ ...fill, role: 'nope' } as never)).toThrow(
      ProgramDefinitionError,
    );
    expect(() =>
      registry.upsert({ ...effect, pass: fill.pass } as never),
    ).toThrow(/pass/);
    expect(registry.list()).toEqual([]);
    destroy();
  });

  it('subscribe reports changed ids', () => {
    const { registry, destroy } = open();
    const seen: string[][] = [];
    const stop = registry.subscribe((ids) => seen.push([...ids].sort()));
    registry.upsert(fill);
    registry.upsert({ ...fill, name: 'Other' });
    registry.remove('p1');
    stop();
    registry.upsert(effect);
    expect(seen).toEqual([['p1'], ['p1'], ['p1']]);
    destroy();
  });

  it('finds a definition by its source hash', () => {
    const { registry, destroy } = open();
    registry.upsert(fill);
    registry.upsert(effect);
    expect(registry.findBySourceHash(programSourceHash(effect))?.id).toBe('p2');
    expect(
      registry.findBySourceHash(programSourceHash({ ...effect, source: 'x' })),
    ).toBeUndefined();
    destroy();
  });
});

describe('programSourceHash', () => {
  it('covers role, source, pass and inputs but not identity or name', () => {
    const base = programSourceHash(fill);
    expect(
      programSourceHash({
        ...fill,
        id: 'other',
        name: 'Other',
      } as ProgramDefinition),
    ).toBe(base);
    expect(programSourceHash({ ...fill, source: 'x' })).not.toBe(base);
    expect(programSourceHash({ ...fill, role: 'effect' })).not.toBe(base);
    expect(programSourceHash({ ...fill, inputs: [] })).not.toBe(base);
    expect(programSourceHash({ ...fill, pass: undefined })).not.toBe(base);
    expect(base).toMatch(/^sha256:/);
  });
});
