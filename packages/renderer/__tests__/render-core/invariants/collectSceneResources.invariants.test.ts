import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { buildTextDocFragment } from '@repo/engine/nodes';
import { createTestNode as createNode } from '@repo/engine/testing';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  type NativeSceneResourceBundleV2,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';

import {
  collectSceneResources,
  type CollectedSceneResourcesV1,
} from '../../../src/render-core/collectSceneResources';

const ROOT_IDS = ['root-a', 'root-b', 'root-c'] as const;
const IMAGE_IDS = {
  'root-a': 'a'.repeat(40),
  'root-b': 'b'.repeat(40),
  'root-c': 'c'.repeat(40),
} as const;

function node(
  type: Parameters<typeof createNode>[0],
  id: string,
  init?: Parameters<typeof createNode>[1],
) {
  const value = createNode(type, init);
  value.id = id;
  value.name = id;
  return value;
}

function suffixOf(rootId: (typeof ROOT_IDS)[number]): 'a' | 'b' | 'c' {
  return rootId.slice(-1) as 'a' | 'b' | 'c';
}

function selectionFixture(): {
  readonly snapshot: ReturnType<typeof encodeNativeSceneSnapshot>;
  readonly bundle: NativeSceneResourceBundleV2;
} {
  const graph = createStandaloneSceneGraph();
  for (const rootId of ROOT_IDS) {
    const suffix = suffixOf(rootId);
    const text = node('text', rootId, {
      fills: {
        fills: [
          {
            paint: {
              type: 'image',
              imageHash: IMAGE_IDS[rootId],
              scaleMode: 'fill',
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
      valueSources: {
        sources: { 'transform:width': { source: `{theme.${suffix}}` } },
      },
    });
    text.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          {
            text: suffix,
            marks: [
              { type: 'fontFamily', attrs: { value: `Family-${suffix}` } },
              { type: 'fontWeight', attrs: { value: 400 } },
            ],
          },
        ],
      },
    ]);
    graph.addNode(text);
  }

  return {
    snapshot: encodeNativeSceneSnapshot(graph, ROOT_IDS),
    bundle: createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: ROOT_IDS.map((rootId, index) => {
        const suffix = suffixOf(rootId);
        return {
          id: `font-${suffix}`,
          family: `Family-${suffix}`,
          weight: 400,
          style: 'normal' as const,
          bytes: [index + 1],
        };
      }),
      images: ROOT_IDS.map((rootId, index) => ({
        id: IMAGE_IDS[rootId],
        mimeType: 'image/png' as const,
        width: index + 1,
        height: index + 1,
        bytes: [index + 10],
      })),
      tokenSets: ROOT_IDS.map((rootId) => {
        const suffix = suffixOf(rootId);
        return {
          id: `set-${suffix}`,
          name: `Set ${suffix}`,
          tokens: {
            [`theme.${suffix}`]: {
              name: `Theme ${suffix}`,
              type: 'number' as const,
              value: { type: 'number' as const, source: '1' },
            },
          },
        };
      }),
      themes: ROOT_IDS.map((rootId) => {
        const suffix = suffixOf(rootId);
        return {
          id: `mode-${suffix}`,
          name: `Mode ${suffix}`,
          themeGroupId: `collection-${suffix}`,
          tokenSetStatuses: [
            { tokenSetId: `set-${suffix}`, status: 'enabled' as const },
          ],
        };
      }),
      themeGroups: ROOT_IDS.map((rootId) => {
        const suffix = suffixOf(rootId);
        return {
          id: `collection-${suffix}`,
          name: `Group ${suffix}`,
          themeIds: [`mode-${suffix}`],
        };
      }),
      activeThemes: ROOT_IDS.map((rootId) => {
        const suffix = suffixOf(rootId);
        return {
          themeGroupId: `collection-${suffix}`,
          themeId: `mode-${suffix}`,
        };
      }),
    }),
  };
}

function duplicateReferenceFixture(repeatCount: number) {
  const imageId = 'd'.repeat(40);
  const graph = createStandaloneSceneGraph();
  graph.addNode(node('frame', 'duplicate-root'));
  for (let index = 0; index < repeatCount; index += 1) {
    graph.addNode(
      node('rect', `duplicate-${index}`, {
        fills: {
          fills: [
            {
              referenceId: `repeat-${index}`,
              paint: {
                type: 'image' as const,
                imageHash: imageId,
                scaleMode: 'fill' as const,
              },
              opacity: 1,
              visible: true,
            },
          ],
        },
        valueSources: {
          sources: { 'transform:width': { source: '{shared.value}' } },
        },
      }),
      'duplicate-root',
    );
  }
  return {
    imageId,
    snapshot: encodeNativeSceneSnapshot(graph, ['duplicate-root']),
    bundle: createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [
        {
          id: imageId,
          mimeType: 'image/png',
          width: 1,
          height: 1,
          bytes: [1],
        },
      ],
      tokenSets: [
        {
          id: 'shared-set',
          name: 'Shared',
          tokens: {
            'shared.value': {
              name: 'Value',
              type: 'number',
              value: { type: 'number', source: '1' },
            },
          },
        },
      ],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    }),
  };
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

function resourceIdentities(result: CollectedSceneResourcesV1) {
  return {
    fontIds: new Set(result.resources.fonts.map(({ id }) => id)),
    imageIds: new Set(result.resources.images.map(({ id }) => id)),
    tokenSetIds: new Set(result.resources.tokenSets.map(({ id }) => id)),
    themeIds: new Set(result.resources.themes.map(({ id }) => id)),
    themeGroupIds: new Set(result.resources.themeGroups.map(({ id }) => id)),
    activeModePairs: result.resources.activeThemes.map(
      ({ themeGroupId, themeId }) => [themeGroupId, themeId] as const,
    ),
  };
}

function expectSetSubset<T>(subset: ReadonlySet<T>, superset: ReadonlySet<T>) {
  for (const value of subset) expect(superset.has(value)).toBe(true);
}

// Mutation caught: traverse snapshot.rootIds instead of selection.rootIds, or
// preserve selection/input iteration order instead of canonical output order.
it.prop(
  [
    fc.uniqueArray(fc.constantFrom(...ROOT_IDS), {
      minLength: 2,
      maxLength: 2,
    }),
  ],
  { numRuns: 100 },
)(
  'P1 selection-order permutations preserve exact canonical closure',
  (rootIds) => {
    const { snapshot, bundle } = selectionFixture();
    const reversed = [...rootIds].reverse();
    const forwardResult = collectSceneResources(snapshot, bundle, { rootIds });
    const reverseResult = collectSceneResources(snapshot, bundle, {
      rootIds: reversed,
    });
    const suffixes = rootIds.map(suffixOf);

    expect(reverseResult).toEqual(forwardResult);
    expect(forwardResult.nodeIds).toEqual(sorted(rootIds));
    expect(forwardResult.resources.fonts.map(({ id }) => id)).toEqual(
      sorted(suffixes.map((suffix) => `font-${suffix}`)),
    );
    expect(forwardResult.resources.images.map(({ id }) => id)).toEqual(
      sorted(rootIds.map((rootId) => IMAGE_IDS[rootId])),
    );
    expect(forwardResult.resources.tokenSets.map(({ id }) => id)).toEqual(
      sorted(suffixes.map((suffix) => `set-${suffix}`)),
    );
  },
);

// Mutation caught: omit deduplication of repeated image or token references.
it.prop([fc.integer({ min: 2, max: 16 })], { numRuns: 100 })(
  'P1 repeated references are idempotent',
  (repeatCount) => {
    const { imageId, snapshot, bundle } =
      duplicateReferenceFixture(repeatCount);
    const result = collectSceneResources(snapshot, bundle, {
      rootIds: ['duplicate-root'],
    });

    expect(result.nodeIds).toEqual(
      sorted([
        'duplicate-root',
        ...Array.from(
          { length: repeatCount },
          (_, index) => `duplicate-${index}`,
        ),
      ]),
    );
    expect(result.resources.images.map(({ id }) => id)).toEqual([imageId]);
    expect(result.resources.tokenSets.map(({ id }) => id)).toEqual([
      'shared-set',
    ]);
    expect(
      result.requiredResources.map(({ kind, id }) => ({ kind, id })),
    ).toEqual([{ kind: 'image', id: imageId }]);
    expect(result.diagnostics).toEqual([]);
  },
);

// Mutation caught: drop any resource family while expanding a valid selection,
// or conflate structured active-mode pairs into a lossy string identity.
it.prop(
  [
    fc.uniqueArray(fc.constantFrom(...ROOT_IDS), {
      minLength: 1,
      maxLength: ROOT_IDS.length,
    }),
  ],
  { numRuns: 100 },
)(
  'P1 selected-root closure is monotonic across every resource identity',
  (rootIds) => {
    const { snapshot, bundle } = selectionFixture();
    const subsetResult = collectSceneResources(snapshot, bundle, { rootIds });
    const supersetResult = collectSceneResources(snapshot, bundle, {
      rootIds: ROOT_IDS,
    });
    const subset = resourceIdentities(subsetResult);
    const superset = resourceIdentities(supersetResult);
    const suffixes = rootIds.map(suffixOf);

    expect(subsetResult.nodeIds).toEqual(sorted(rootIds));
    expect(sorted([...subset.fontIds])).toEqual(
      sorted(suffixes.map((suffix) => `font-${suffix}`)),
    );
    expect(sorted([...subset.imageIds])).toEqual(
      sorted(rootIds.map((rootId) => IMAGE_IDS[rootId])),
    );
    expect(sorted([...subset.tokenSetIds])).toEqual(
      sorted(suffixes.map((suffix) => `set-${suffix}`)),
    );
    expect(sorted([...subset.themeIds])).toEqual(
      sorted(suffixes.map((suffix) => `mode-${suffix}`)),
    );
    expect(sorted([...subset.themeGroupIds])).toEqual(
      sorted(suffixes.map((suffix) => `collection-${suffix}`)),
    );
    expect(subset.activeModePairs).toEqual(
      suffixes
        .map((suffix) => [`collection-${suffix}`, `mode-${suffix}`] as const)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
    );

    expectSetSubset(subset.fontIds, superset.fontIds);
    expectSetSubset(subset.imageIds, superset.imageIds);
    expectSetSubset(subset.tokenSetIds, superset.tokenSetIds);
    expectSetSubset(subset.themeIds, superset.themeIds);
    expectSetSubset(subset.themeGroupIds, superset.themeGroupIds);
    for (const [themeGroupId, themeId] of subset.activeModePairs) {
      expect(
        superset.activeModePairs.some(
          ([candidateCollectionId, candidateModeId]) =>
            candidateCollectionId === themeGroupId &&
            candidateModeId === themeId,
        ),
      ).toBe(true);
    }
    expectSetSubset(
      new Set(subsetResult.nodeIds),
      new Set(supersetResult.nodeIds),
    );
  },
);
