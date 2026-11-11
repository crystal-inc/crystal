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
  destroy(): void;
}

const backends: readonly [string, () => Harness][] = [
  [
    'yjs',
    () => {
      const ydoc = new Y.Doc();
      const registry = new YjsProgramRegistry(
        ydoc,
        ydoc.getMap('programs'),
        'origin',
      );
      return { registry, destroy: () => (registry.destroy(), ydoc.destroy()) };
    },
  ],
  [
    'compact',
    () => {
      const compact = new CompactDocument();
      const registry = new CompactProgramRegistry(compact, 'origin');
      return {
        registry,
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
