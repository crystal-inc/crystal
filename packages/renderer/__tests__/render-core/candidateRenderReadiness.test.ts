import { textSchema } from '@repo/engine/nodes';
import { createTestNode as createNode } from '@repo/engine/testing';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { expect, it, vi } from 'vitest';
import {
  createSceneRasterizer,
  createSceneRasterizerForTesting,
} from '../../src/render-core/createSceneRasterizer';
import type {
  CandidateRenderRequiredResourceV1,
  CandidateRenderResourceAcknowledgementV1,
} from '../../src/render-core/candidateRenderContracts';
import type { SceneResourceCollectionDiagnosticV1 } from '../../src/render-core/collectSceneResources';
import {
  reduceCandidateRenderCollectionDiagnostics,
  reduceCandidateRenderResourceAcknowledgements,
} from '../../src/render-core/candidateRenderReadiness';
import { CANDIDATE_RENDER_LIMITS } from '../../src/render-core/candidateRenderLimits';
import type { SceneRasterizerHostFactoryV1 } from '../../src/render-core/candidateRenderHost';

const FONT_HASH = `sha256:${'a'.repeat(64)}`;
const IMAGE_HASH = `sha256:${'b'.repeat(64)}`;

const requiredFont: Extract<
  CandidateRenderRequiredResourceV1,
  { readonly kind: 'font' }
> = Object.freeze({
  kind: 'font',
  id: 'font-a',
  contentHash: FONT_HASH,
  byteLength: 3,
  family: 'Inter',
  weight: 400,
  style: 'normal',
});

const requiredImage: Extract<
  CandidateRenderRequiredResourceV1,
  { readonly kind: 'image' }
> = Object.freeze({
  kind: 'image',
  id: 'image-a',
  contentHash: IMAGE_HASH,
  byteLength: 4,
  mimeType: 'image/png',
  declaredWidth: 2,
  declaredHeight: 2,
});

function readyFont(
  overrides: Partial<CandidateRenderResourceAcknowledgementV1> = {},
) {
  return {
    status: 'ready' as const,
    kind: 'font' as const,
    id: requiredFont.id,
    contentHash: requiredFont.contentHash,
    byteLength: requiredFont.byteLength,
    ...overrides,
  };
}

function readyImage(
  overrides: Partial<CandidateRenderResourceAcknowledgementV1> = {},
) {
  return {
    status: 'ready' as const,
    kind: 'image' as const,
    id: requiredImage.id,
    contentHash: requiredImage.contentHash,
    byteLength: requiredImage.byteLength,
    decodedWidth: requiredImage.declaredWidth,
    decodedHeight: requiredImage.declaredHeight,
    ...overrides,
  };
}

function requestWithMissingDefaultFont() {
  const graph = createStandaloneSceneGraph();
  const root = createNode('text');
  root.id = 'text-root';
  root.name = 'text-root';
  graph.addNode(root);
  const text = graph.getNode(root.id)?.components.text;
  if (!text) throw new Error('expected text component');
  const doc = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, [textSchema.text('Hello')]),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, doc.toJSON(), text.doc);
  const snapshot = encodeNativeSceneSnapshot(graph, [root.id]);
  return {
    materialization: {
      snapshot,
      resources: createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [],
        images: [],
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      }),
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

it('reduces a collected missing font to a fatal failure before host allocation', async () => {
  const createSession = vi.fn<SceneRasterizerHostFactoryV1['createSession']>();
  const rasterizer = createSceneRasterizer({
    createSession,
  });

  const result = await rasterizer.rasterize(requestWithMissingDefaultFont());

  expect(result).toEqual({
    ok: false,
    failures: [{ kind: 'missing-font', resourceId: '["Inter",400,"normal"]' }],
  });
  expect(createSession).not.toHaveBeenCalled();
});

it('gives the global deadline precedence before inspecting a collected missing-font failure', async () => {
  let nowCalls = 0;
  const createSession = vi.fn<SceneRasterizerHostFactoryV1['createSession']>();
  const rasterizer = createSceneRasterizerForTesting(
    { createSession },
    {
      now: () => {
        nowCalls += 1;
        return nowCalls >= 5 ? 6 : 0;
      },
    },
  );

  const result = await rasterizer.rasterize({
    ...requestWithMissingDefaultFont(),
    timeoutMs: 5,
  });

  expect(result).toMatchObject({
    ok: false,
    failures: [
      {
        kind: 'operation-failed',
        operation: 'create-session',
        code: 'deadline-exceeded',
      },
    ],
  });
  expect(nowCalls).toBe(5);
  expect(createSession).not.toHaveBeenCalled();
});

it('maps every collection diagnostic class with deterministic deduplication and owned frozen output', () => {
  const input: SceneResourceCollectionDiagnosticV1[] = [
    {
      kind: 'missing-resource',
      resourceKind: 'variable-set',
      resourceId: 'set-b',
      referencedBy: { kind: 'variable', id: 'source-a' },
    },
    {
      kind: 'missing-resource',
      resourceKind: 'font',
      resourceId: 'font-b',
      referencedBy: { kind: 'node', id: 'text-b' },
    },
    {
      kind: 'missing-resource',
      resourceKind: 'image',
      resourceId: 'image-b',
      referencedBy: { kind: 'node', id: 'image-node-b' },
    },
    {
      kind: 'missing-resource',
      resourceKind: 'variable',
      resourceId: 'color.a',
      referencedBy: { kind: 'node', id: 'node-b' },
    },
    {
      kind: 'missing-resource',
      resourceKind: 'variable-mode',
      resourceId: 'mode-b',
      referencedBy: { kind: 'variable-mode', id: 'mode-source' },
    },
    {
      kind: 'missing-resource',
      resourceKind: 'variable-collection',
      resourceId: 'collection-b',
      referencedBy: { kind: 'node', id: 'node-a' },
    },
  ];
  input.push(input[0]!, input[1]!, input[2]!);
  const before = JSON.stringify(input);

  const result = reduceCandidateRenderCollectionDiagnostics(input);

  expect(result).toEqual({
    failures: [{ kind: 'missing-font', resourceId: 'font-b' }],
    degradations: [
      {
        kind: 'undecodable-image',
        resourceId: 'image-b',
        reason: 'missing from canonical materialization',
      },
    ],
    diagnostics: [
      {
        kind: 'lossy-rendering',
        feature: 'missing-resource:variable-collection:collection-b',
        nodeId: 'node-a',
      },
      {
        kind: 'lossy-rendering',
        feature: 'missing-resource:variable-mode:mode-b',
        nodeId: null,
      },
      {
        kind: 'lossy-rendering',
        feature: 'missing-resource:variable-set:set-b',
        nodeId: null,
      },
      {
        kind: 'lossy-rendering',
        feature: 'missing-resource:variable:color.a',
        nodeId: 'node-b',
      },
    ],
  });
  expect(JSON.stringify(input)).toBe(before);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.failures)).toBe(true);
  expect(Object.isFrozen(result.degradations)).toBe(true);
  expect(Object.isFrozen(result.diagnostics)).toBe(true);
  expect(result.failures[0]).not.toBe(input[1]);

  const empty = reduceCandidateRenderCollectionDiagnostics([]);
  expect(empty).toEqual({ failures: [], degradations: [], diagnostics: [] });
  expect(Object.isFrozen(empty.failures)).toBe(true);
});

it('accepts an exact ready font/image bijection and owns the host facts', () => {
  const acknowledgements = [readyImage(), readyFont()];
  const before = JSON.stringify(acknowledgements);

  const result = reduceCandidateRenderResourceAcknowledgements(
    [requiredFont, requiredImage],
    acknowledgements,
  );

  expect(result).toEqual({ failures: [], degradations: [] });
  expect(JSON.stringify(acknowledgements)).toBe(before);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.failures)).toBe(true);
  expect(Object.isFrozen(result.degradations)).toBe(true);
  expect(reduceCandidateRenderResourceAcknowledgements([], [])).toEqual({
    failures: [],
    degradations: [],
  });
});

it('enforces missing, extra, wrong-kind, duplicate, identity, and decoded-dimension acknowledgement semantics', () => {
  expect(
    reduceCandidateRenderResourceAcknowledgements(
      [requiredFont, requiredImage],
      [],
    ).failures,
  ).toEqual([
    {
      kind: 'invalid-resource-acknowledgement',
      issue: 'missing',
      resourceKind: 'font',
      resourceId: 'font-a',
    },
    {
      kind: 'invalid-resource-acknowledgement',
      issue: 'missing',
      resourceKind: 'image',
      resourceId: 'image-a',
    },
  ]);

  expect(
    reduceCandidateRenderResourceAcknowledgements(
      [],
      [readyFont({ id: 'extra-font' })],
    ).failures,
  ).toEqual([
    {
      kind: 'invalid-resource-acknowledgement',
      issue: 'extra',
      resourceKind: 'font',
      resourceId: 'extra-font',
    },
  ]);

  const wrongKind = readyImage({
    id: requiredFont.id,
    contentHash: requiredFont.contentHash,
    byteLength: requiredFont.byteLength,
  });
  expect(
    reduceCandidateRenderResourceAcknowledgements([requiredFont], [wrongKind])
      .failures,
  ).toEqual([
    {
      kind: 'invalid-resource-acknowledgement',
      issue: 'missing',
      resourceKind: 'font',
      resourceId: 'font-a',
    },
    {
      kind: 'invalid-resource-acknowledgement',
      issue: 'extra',
      resourceKind: 'image',
      resourceId: 'font-a',
    },
  ]);

  expect(
    reduceCandidateRenderResourceAcknowledgements(
      [requiredFont],
      [readyFont(), readyFont()],
    ).failures,
  ).toEqual([
    {
      kind: 'invalid-resource-acknowledgement',
      issue: 'duplicate',
      resourceKind: 'font',
      resourceId: 'font-a',
    },
  ]);

  expect(
    reduceCandidateRenderResourceAcknowledgements(
      [],
      [readyFont({ id: 'unexpected' }), readyFont({ id: 'unexpected' })],
    ).failures,
  ).toEqual([
    {
      kind: 'invalid-resource-acknowledgement',
      issue: 'duplicate',
      resourceKind: 'font',
      resourceId: 'unexpected',
    },
    {
      kind: 'invalid-resource-acknowledgement',
      issue: 'extra',
      resourceKind: 'font',
      resourceId: 'unexpected',
    },
  ]);

  for (const acknowledgement of [
    readyFont({ contentHash: `sha256:${'c'.repeat(64)}` }),
    readyFont({ byteLength: 4 }),
  ]) {
    expect(
      reduceCandidateRenderResourceAcknowledgements(
        [requiredFont],
        [acknowledgement],
      ).failures,
    ).toEqual([
      {
        kind: 'invalid-resource-acknowledgement',
        issue: 'identity-mismatch',
        resourceKind: 'font',
        resourceId: 'font-a',
      },
    ]);
  }

  for (const acknowledgement of [
    readyImage({ decodedWidth: 3 }),
    readyImage({ decodedHeight: 3 }),
  ]) {
    expect(
      reduceCandidateRenderResourceAcknowledgements(
        [requiredImage],
        [acknowledgement],
      ).failures,
    ).toEqual([
      {
        kind: 'invalid-resource-acknowledgement',
        issue: 'decoded-dimensions-mismatch',
        resourceKind: 'image',
        resourceId: 'image-a',
      },
    ]);
  }
});

it('makes unsupported fonts fatal, unsupported images degradations, and duplicate reason variants only duplicate', () => {
  const unsupportedFont = {
    status: 'unsupported' as const,
    kind: 'font' as const,
    id: requiredFont.id,
    contentHash: requiredFont.contentHash,
    byteLength: requiredFont.byteLength,
    reason: 'font format unsupported',
  };
  const unsupportedImage = {
    status: 'unsupported' as const,
    kind: 'image' as const,
    id: requiredImage.id,
    contentHash: requiredImage.contentHash,
    byteLength: requiredImage.byteLength,
    reason: 'decode failed',
  };

  expect(
    reduceCandidateRenderResourceAcknowledgements(
      [requiredFont, requiredImage],
      [unsupportedImage, unsupportedFont],
    ),
  ).toEqual({
    failures: [
      {
        kind: 'unsupported-font',
        resourceId: 'font-a',
        reason: 'font format unsupported',
      },
    ],
    degradations: [
      {
        kind: 'undecodable-image',
        resourceId: 'image-a',
        reason: 'decode failed',
      },
    ],
  });

  expect(
    reduceCandidateRenderResourceAcknowledgements(
      [requiredFont],
      [unsupportedFont, { ...unsupportedFont, reason: 'other reason' }],
    ),
  ).toEqual({
    failures: [
      {
        kind: 'invalid-resource-acknowledgement',
        issue: 'duplicate',
        resourceKind: 'font',
        resourceId: 'font-a',
      },
    ],
    degradations: [],
  });
});

it('hostile-snapshots acknowledgement shapes and bounds count before entry reflection', () => {
  const getter = vi.fn(() => {
    throw new Error('getter must not run');
  });
  const accessorArray = new Array(1);
  Object.defineProperty(accessorArray, '0', { enumerable: true, get: getter });
  const sparse = new Array(1);
  const extraArray: unknown[] & { extra?: boolean } = [];
  extraArray.extra = true;
  const symbolArray: unknown[] = [];
  (symbolArray as unknown as Record<PropertyKey, unknown>)[Symbol('extra')] =
    true;
  const exoticArray: unknown[] = [];
  Object.setPrototypeOf(exoticArray, { inherited: true });
  const arrayProxy = new Proxy([], {
    ownKeys() {
      throw new Error('reflection trap');
    },
  });
  const accessorEntry = {
    kind: 'font',
    id: 'font-a',
    contentHash: FONT_HASH,
    byteLength: 3,
  };
  Object.defineProperty(accessorEntry, 'status', {
    enumerable: true,
    get: getter,
  });
  const symbolEntry = readyFont() as Record<PropertyKey, unknown>;
  symbolEntry[Symbol('extra')] = true;
  const exoticEntry = Object.assign(
    Object.create({ inherited: true }),
    readyFont(),
  );
  const entryProxy = new Proxy(readyFont(), {
    ownKeys() {
      throw new Error('reflection trap');
    },
  });
  const malformed: unknown[] = [
    {},
    sparse,
    extraArray,
    symbolArray,
    exoticArray,
    arrayProxy,
    accessorArray,
    [accessorEntry],
    [{ ...readyFont(), extra: true }],
    [symbolEntry],
    [exoticEntry],
    [entryProxy],
    [readyFont({ contentHash: 'not-a-hash' })],
    [readyFont({ byteLength: -1 })],
  ];
  for (const value of malformed) {
    expect(() =>
      reduceCandidateRenderResourceAcknowledgements([requiredFont], value),
    ).toThrow();
  }
  expect(getter).not.toHaveBeenCalled();

  const oversized = new Array(CANDIDATE_RENDER_LIMITS.maxResources + 2);
  Object.defineProperty(oversized, '0', { enumerable: true, get: getter });
  expect(() =>
    reduceCandidateRenderResourceAcknowledgements([], oversized),
  ).toThrow();
  expect(getter).not.toHaveBeenCalled();

  const hostileReason = new Proxy(Object.create(null) as object, {
    getPrototypeOf() {
      throw new Error('hostile reason prototype trap');
    },
  });
  const hostileReflection = new Proxy(readyFont(), {
    getPrototypeOf() {
      throw hostileReason;
    },
  });
  let caught: unknown;
  try {
    reduceCandidateRenderResourceAcknowledgements(
      [requiredFont],
      [hostileReflection],
    );
  } catch (error) {
    caught = error;
  }
  expect(caught).not.toBe(hostileReason);
  expect(
    Object.getOwnPropertyDescriptor(caught as object, 'message')?.value,
  ).toBe('resource acknowledgements[0] reflection failed');
});

it('accepts exactly 1,024 reason code units and rejects 1,025 without aliasing', () => {
  const acceptedReason = 'x'.repeat(1_024);
  const accepted = {
    status: 'unsupported' as const,
    kind: 'image' as const,
    id: requiredImage.id,
    contentHash: requiredImage.contentHash,
    byteLength: requiredImage.byteLength,
    reason: acceptedReason,
  };
  const result = reduceCandidateRenderResourceAcknowledgements(
    [requiredImage],
    [accepted],
  );
  expect(result.degradations).toEqual([
    {
      kind: 'undecodable-image',
      resourceId: 'image-a',
      reason: acceptedReason,
    },
  ]);
  expect(result.degradations[0]).not.toBe(accepted);
  expect(Object.isFrozen(result.degradations[0])).toBe(true);

  expect(() =>
    reduceCandidateRenderResourceAcknowledgements(
      [requiredImage],
      [{ ...accepted, reason: 'x'.repeat(1_025) }],
    ),
  ).toThrow();
});
