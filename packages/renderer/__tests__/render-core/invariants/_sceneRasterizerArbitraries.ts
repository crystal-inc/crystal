import { fc } from '@fast-check/vitest';
import { createTestNode as createNode } from '@repo/engine/testing';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';

export const viewportBoundaryArb = fc
  .record({
    scale: fc.constantFrom(1, 8),
    timeoutMs: fc.constantFrom(1, 30_000),
    maxOutputBytes: fc.constantFrom(1, 64 * 1024 * 1024),
    solid: fc.boolean(),
    rgba: fc.integer({ min: 0, max: 0xffff_ffff }),
  })
  .map(({ scale, timeoutMs, maxOutputBytes, solid, rgba }) => ({
    timeoutMs,
    viewport: {
      scale,
      width: 8_192 / scale,
      height: 1,
      contentsOnly: true,
      background: solid
        ? ({ kind: 'solid', rgba } as const)
        : ({ kind: 'transparent' } as const),
      maxOutputBytes,
    },
  }));

export const invalidScalarArb = fc.constantFrom(
  0,
  -1,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  8_192.000000000002,
);

export const selectedRootOrderArb = fc.uniqueArray(
  fc.constantFrom('root-a', 'root-b', 'root-c'),
  { minLength: 1, maxLength: 3 },
);

export const resourceBytesArb = fc.array(fc.integer({ min: 0, max: 255 }), {
  minLength: 1,
  maxLength: 64,
});

export const exactPixelBoundaryArb = fc.constantFrom(
  { scale: 1, width: 8_000, height: 8_000 },
  { scale: 2, width: 4_000, height: 4_000 },
  { scale: 4, width: 2_000, height: 2_000 },
  { scale: 8, width: 1_000, height: 1_000 },
);

export const hostileResourceBoundaryArb = fc.record({
  boundary: fc.constantFrom('count', 'entry-bytes', 'aggregate-bytes'),
  delta: fc.constantFrom(0, 1),
});

export const lifecycleViewportArb = fc
  .record({
    scale: fc.integer({ min: 1, max: 4 }),
    width: fc.integer({ min: 1, max: 64 }),
    height: fc.integer({ min: 1, max: 64 }),
    contentsOnly: fc.boolean(),
    solid: fc.boolean(),
    rgba: fc.integer({ min: 0, max: 0xffff_ffff }),
  })
  .map(({ contentsOnly, height, rgba, scale, solid, width }) => ({
    scale,
    width,
    height,
    contentsOnly,
    background: solid
      ? ({ kind: 'solid', rgba } as const)
      : ({ kind: 'transparent' } as const),
    maxOutputBytes: 1_024,
  }));

export const cumulativeRootPngBudgetArb = fc
  .array(fc.integer({ min: 1, max: 32 }), { minLength: 2, maxLength: 3 })
  .chain((byteLengths) =>
    fc
      .integer({
        min: Math.max(...byteLengths),
        max: byteLengths.reduce((total, length) => total + length, 0) - 1,
      })
      .map((budget) => ({ budget, byteLengths })),
  );

export const malformedHostSurfaceArb = fc.constantFrom(
  'identity-accessor',
  'identity-extra',
  'readiness-accessor',
  'readiness-array',
  'readiness-array-prototype',
  'export-accessor',
  'report-accessor',
  'report-array-prototype',
  'outcome-accessor',
  'reason-accessor',
  'export-prototype',
  'export-symbol',
  'export-proxy-trap',
  'shared-bytes',
  'composer-accessor',
  'composer-diagnostics-array',
  'composer-array-prototype',
  'composer-prototype',
);

export const cancellationStageArb = fc.constantFrom(
  'preflight',
  'decode-adjacent',
  'create',
  'readiness',
  'export',
  'compose',
  'hash-adjacent',
  'cleanup',
);

export const deadlineStageArb = fc.constantFrom(
  'create',
  'readiness',
  'export',
  'compose',
  'hash',
  'cleanup',
);

export const asyncDeadlineStageArb = fc.constantFrom(
  'create',
  'readiness',
  'export',
  'compose',
  'cleanup',
);

export const lateSettlementArb = fc.constantFrom('resolve', 'reject');

export const readinessStateMachineArb = fc.record({
  stage: fc.constantFrom(
    'register-resources' as const,
    'apply-snapshot' as const,
    'settle-render' as const,
  ),
  outcome: fc.constantFrom(
    'success' as const,
    'failure' as const,
    'hang' as const,
    'cancel' as const,
  ),
  reverseAcknowledgements: fc.boolean(),
});

export function createRasterizerRequestWithImages() {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame');
  root.id = 'root';
  root.name = 'root';
  graph.addNode(root);
  const imageIds = ['image-a', 'image-b'] as const;
  for (const id of imageIds) {
    const image = createNode('image', {
      image: { src: id, fit: 'contain' },
    });
    image.id = `node-${id}`;
    image.name = id;
    graph.addNode(image, root.id);
  }
  const snapshot = encodeNativeSceneSnapshot(graph, [root.id]);
  const resources = createNativeSceneResourceBundle({
    schemaVersion: 1,
    fonts: [],
    images: imageIds.map((id, index) => ({
      id,
      mimeType: 'image/png' as const,
      width: index + 1,
      height: index + 2,
      bytes: [index + 1, index + 2],
    })),
    variableSets: [],
    variableModes: [],
    variableCollections: [],
    activeVariableModes: [],
  });
  return {
    materialization: {
      snapshot,
      resources,
      snapshotHash: hashNativeSceneSnapshot(snapshot),
    },
    viewport: {
      scale: 1,
      width: 100,
      height: 100,
      contentsOnly: true,
      background: { kind: 'transparent' as const },
      maxOutputBytes: 1_024,
    },
    timeoutMs: 5,
  };
}

export function createRasterizerRequest(
  rootIds: readonly string[] = ['root-a', 'root-b', 'root-c'],
  bytes: readonly number[] = [1, 2, 3],
) {
  const graph = createStandaloneSceneGraph();
  for (const id of rootIds) {
    const root = createNode('frame');
    root.id = id;
    root.name = id;
    graph.addNode(root);
  }
  const snapshot = encodeNativeSceneSnapshot(graph, rootIds);
  const resources = createNativeSceneResourceBundle({
    schemaVersion: 1,
    fonts: [
      {
        id: 'font',
        family: 'Generated',
        weight: 400,
        style: 'normal',
        bytes,
      },
    ],
    images: [],
    variableSets: [],
    variableModes: [],
    variableCollections: [],
    activeVariableModes: [],
  });
  return {
    materialization: {
      snapshot,
      resources,
      snapshotHash: hashNativeSceneSnapshot(snapshot),
    },
    viewport: {
      scale: 1,
      width: 100,
      height: 100,
      contentsOnly: true,
      background: { kind: 'transparent' as const },
      maxOutputBytes: 1_024,
    },
  };
}
