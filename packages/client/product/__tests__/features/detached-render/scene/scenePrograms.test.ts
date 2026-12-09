import { describe, expect, it } from 'vitest';
import type { ProgramDefinition } from '@repo/paint';
import { NATIVE_SCENE_RESOURCE_LIMITS } from '@repo/engine/serialization';
import { collectScenePrograms } from '@/features/detached-render/scene/scenePrograms';

const def = (id: string): ProgramDefinition => ({
  id,
  name: id,
  role: 'fill',
  source: 'half4 main(float2 p) { return half4(1); }',
  inputs: [],
});

const usage = (programId: string) => ({
  type: 'program',
  programId,
  inputs: {},
});

describe('collectScenePrograms', () => {
  it('returns each referenced definition once, ordered by id, and names the ids with no definition', () => {
    const registry = new Map(
      [def('b'), def('a'), def('unused')].map((d) => [d.id, d]),
    );
    const snapshot = {
      nodes: [
        {
          components: {
            fills: { fills: [{ paint: usage('b') }] },
            effects: {
              effects: [
                { ...usage('a'), visible: true },
                { ...usage('gone'), visible: true },
              ],
            },
          },
        },
        {
          components: {
            fills: {
              fills: [{ paint: usage('b') }, { paint: { type: 'solid' } }],
            },
          },
        },
        { components: {} },
      ],
    } as never;
    const result = collectScenePrograms(snapshot, {
      get: (id) => registry.get(id),
    });
    expect(result.programs.map((d) => d.id)).toEqual(['a', 'b']);
    expect(result.omittedIds).toEqual([]);
    expect(result.undefinedIds).toEqual(['gone']);
  });

  it('carries at most the resource bundle program limit and reports the rest', () => {
    const limit = NATIVE_SCENE_RESOURCE_LIMITS.maxPrograms;
    const ids = Array.from(
      { length: limit + 2 },
      (_, i) => `p${String(i).padStart(4, '0')}`,
    );
    const registry = new Map(ids.map((id) => [id, def(id)]));
    const snapshot = {
      nodes: [
        {
          components: {
            fills: { fills: ids.map((id) => ({ paint: usage(id) })) },
          },
        },
      ],
    } as never;
    const result = collectScenePrograms(snapshot, {
      get: (id) => registry.get(id),
    });
    expect(result.programs.map((d) => d.id)).toEqual(ids.slice(0, limit));
    expect(result.omittedIds).toEqual(ids.slice(limit));
  });
});
