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
  it('distinguishes a stored unreadable definition from an unused or removed id', () => {
    const { registry, writeRaw, destroy } = open();
    expect(registry.has('future')).toBe(false);
    writeRaw('future', {
      name: 'Future',
      role: 'future-role',
      source: 'future source',
      inputs: [],
    });
    expect(registry.get('future')).toBeUndefined();
    expect(registry.list()).toEqual([]);
    expect(registry.has('future')).toBe(true);
    registry.remove('future');
    expect(registry.has('future')).toBe(false);
    registry.upsert({ ...fill, id: 'future' });
    expect(registry.has('future')).toBe(true);
    destroy();
  });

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

  it('version moves with every change, a local write before it publishes', () => {
    const { registry, writeRaw, destroy } = open();
    const seen: number[] = [];
    registry.subscribe(() => seen.push(registry.version));
    const start = registry.version;
    registry.upsert(fill);
    const afterUpsert = registry.version;
    expect(afterUpsert).toBeGreaterThan(start);
    writeRaw('p3', { name: 'Peer' });
    expect(registry.version).toBeGreaterThan(afterUpsert);
    const beforeRemove = registry.version;
    registry.remove('p1');
    expect(registry.version).toBeGreaterThan(beforeRemove);
    const settled = registry.version;
    registry.remove('missing');
    expect(registry.version).toBe(settled);
    // Every listener already sees the version of the change it hears about.
    expect(seen).toEqual([afterUpsert, beforeRemove, settled]);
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

describe('concurrent upserts on the yjs registry', () => {
  // A changes source + inputs, B (concurrently) changes only source. Whichever
  // peer Yjs lets win, both must end on exactly one author's whole definition —
  // never B's source with A's inputs.
  const a: ProgramDefinition = {
    ...fill,
    source: 'half4 main(float2 p) { return half4(0.2); }',
    inputs: [],
  };
  const b: ProgramDefinition = {
    ...fill,
    source: 'half4 main(float2 p) { return half4(0.7); }',
  };

  it.each([
    [1, 2],
    [2, 1],
  ])('converges on one whole definition (client ids %i / %i)', (idA, idB) => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    docA.clientID = idA;
    docB.clientID = idB;
    const regA = new YjsProgramRegistry(
      docA,
      docA.getMap('programs'),
      'origin',
    );
    const regB = new YjsProgramRegistry(
      docB,
      docB.getMap('programs'),
      'origin',
    );
    regA.upsert(fill);
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));
    regA.upsert(a);
    regB.upsert(b);
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA, Y.encodeStateVector(docB)));
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB, Y.encodeStateVector(docA)));
    const onA = regA.get('p1');
    expect(onA).toEqual(regB.get('p1'));
    expect([a, b]).toContainEqual(onA);
    regA.destroy();
    regB.destroy();
  });
});

describe('compact registry version', () => {
  it('invalidates readers inside a transaction for each write and ignores unrelated entities', () => {
    const compact = new CompactDocument();
    const registry = new CompactProgramRegistry(compact, 'origin');
    try {
      compact.transact('outer', () => {
        let previous = registry.version;
        for (const name of ['First', 'Second']) {
          registry.upsert({ ...fill, name });
          expect(registry.version).toBeGreaterThan(previous);
          expect(registry.get(fill.id)?.name).toBe(name);
          previous = registry.version;
        }
        registry.remove(fill.id);
        expect(registry.version).toBeGreaterThan(previous);
      });
      const settled = registry.version;
      compact.transact('other', () =>
        compact.create('page', 'page-1', { name: 'Page' }),
      );
      expect(registry.version).toBe(settled);
    } finally {
      registry.destroy();
      compact.destroy();
    }
  });
});

describe('yjs registry version', () => {
  it('moves inside an open transaction and before any observer runs', () => {
    const ydoc = new Y.Doc();
    const root = ydoc.getMap<Y.Map<unknown>>('programs');
    // An observer registered BEFORE the registry still reads the new version.
    const observed: number[] = [];
    let registry: YjsProgramRegistry | null = null;
    root.observeDeep(() => observed.push(registry!.version));
    registry = new YjsProgramRegistry(ydoc, root, 'origin');
    ydoc.transact(() => {
      const before = registry!.version;
      registry!.upsert(fill);
      expect(registry!.version).toBeGreaterThan(before);
    });
    const peerBefore = registry.version;
    ydoc.transact(() => root.set('p9', new Y.Map()), 'peer');
    expect(observed.at(-1)).toBeGreaterThan(peerBefore);
    const other = registry.version;
    ydoc.transact(() => ydoc.getMap('elsewhere').set('k', 1));
    expect(registry.version).toBe(other);
    registry.destroy();
    ydoc.destroy();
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

  it('covers bleed: the same source reaching further renders differently', () => {
    expect(programSourceHash({ ...effect, bleed: 64 })).not.toBe(
      programSourceHash({ ...effect, bleed: 0 }),
    );
  });
});
