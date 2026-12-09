import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { YjsProgramRegistry } from '@repo/engine/programs';
import type { ProgramDefinition } from '@repo/paint';
import { programsFromRegistry } from '../../src/scene/fromWorkspace';

const grain: ProgramDefinition = {
  id: 'p1',
  name: 'Grain',
  role: 'fill',
  source: 'half4 main(float2 p) { return half4(1); }',
  inputs: [],
};

function openRegistry() {
  const ydoc = new Y.Doc();
  const registry = new YjsProgramRegistry(
    ydoc,
    ydoc.getMap('programs'),
    'origin',
  );
  return { ydoc, registry };
}

describe('programsFromRegistry', () => {
  it('reuses one projection while the registry does not change', () => {
    const { registry } = openRegistry();
    registry.upsert(grain);
    expect(programsFromRegistry(registry)).toBe(programsFromRegistry(registry));
  });

  it('is current for a listener notified before the projection was first read', () => {
    const { registry } = openRegistry();
    const names: (string | undefined)[] = [];
    registry.subscribe(() =>
      names.push(programsFromRegistry(registry).get('p1')?.name),
    );
    expect(programsFromRegistry(registry).size).toBe(0);
    registry.upsert(grain);
    registry.upsert({ ...grain, name: 'Noise' });
    expect(names).toEqual(['Grain', 'Noise']);
  });

  it('is current inside the transaction that wrote the definition', () => {
    const { ydoc, registry } = openRegistry();
    expect(programsFromRegistry(registry).size).toBe(0);
    ydoc.transact(() => {
      registry.upsert(grain);
      expect(programsFromRegistry(registry).get('p1')?.name).toBe('Grain');
    });
  });
});
