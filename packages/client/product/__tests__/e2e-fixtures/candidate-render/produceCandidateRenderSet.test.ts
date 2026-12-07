import { describe, expect, it, vi } from 'vitest';

const preflightControl = vi.hoisted(() => ({
  implementation: undefined as
    | undefined
    | ((input: unknown, delegate: (value: unknown) => unknown) => unknown),
}));

vi.mock('@repo/renderer', async () => {
  const actual =
    await vi.importActual<typeof import('@repo/renderer')>('@repo/renderer');
  return {
    ...actual,
    preflightSceneRasterizerRequest: (input: unknown) =>
      preflightControl.implementation?.(
        input,
        actual.preflightSceneRasterizerRequest,
      ) ?? actual.preflightSceneRasterizerRequest(input),
  };
});

import { createTestNode as createNode } from '@repo/engine/testing';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
  type NativeSceneResourceBundleV2,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  CANDIDATE_RENDER_LIMITS,
  preflightSceneRasterizerRequest,
  type CanonicalMaterializationForRenderV1,
  type SceneRasterizerArtifactV1,
  type SceneRasterizerRequestV1,
  type SceneRasterizerResultV1,
  type SceneRasterizerV1,
} from '@repo/renderer';
import { sha256Bytes } from '@repo/shared';
import type {
  CandidateRenderSetRequestV1,
  CandidateRenderSetResultV1,
} from '../../../src/features/e2e-fixtures/candidate-render/contracts';
import { produceCandidateRenderSet } from '../../../src/features/e2e-fixtures/candidate-render/produceCandidateRenderSet';

const RENDERER = Object.freeze({
  rendererId: 'render-core',
  buildId: 'build-test',
  backend: 'test-gpu',
  colorProfile: 'srgb',
});

const EMPTY_RESOURCES = () =>
  createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [],
    images: [],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });

function materialization(
  rootIds: readonly string[],
  resources: NativeSceneResourceBundleV2 = EMPTY_RESOURCES(),
): CanonicalMaterializationForRenderV1 {
  const graph = createStandaloneSceneGraph();
  for (const id of rootIds) {
    const root = createNode('frame');
    root.id = id;
    root.name = id;
    graph.addNode(root);
  }
  const snapshot = encodeNativeSceneSnapshot(graph, rootIds);
  return {
    snapshot,
    resources,
    snapshotHash: hashNativeSceneSnapshot(snapshot),
  };
}

function viewport(maxOutputBytes = 4_096) {
  return {
    scale: 1,
    width: 64,
    height: 48,
    contentsOnly: true,
    background: { kind: 'transparent' as const },
    maxOutputBytes,
  };
}

function request(
  overrides: Partial<CandidateRenderSetRequestV1> = {},
): CandidateRenderSetRequestV1 {
  return {
    canonical: {
      materialization: materialization(['canonical-a', 'canonical-b']),
      selection: { rootIds: ['canonical-b', 'canonical-a'] },
      viewport: viewport(),
    },
    variants: [
      {
        variantId: 'mobile',
        materialization: materialization(['variant-mobile']),
        selection: { rootIds: ['variant-mobile'] },
        viewport: { ...viewport(), width: 32 },
      },
      {
        variantId: 'desktop',
        materialization: materialization(['variant-a', 'variant-b']),
        selection: { rootIds: ['variant-b', 'variant-a'] },
        viewport: { ...viewport(), width: 128 },
      },
    ],
    contextual: {
      materialization: materialization([
        'candidate',
        'neighbour-a',
        'neighbour-b',
      ]),
      candidateRootIds: ['candidate'],
      neighbourRootIds: ['neighbour-b', 'neighbour-a'],
      viewport: { ...viewport(), width: 256 },
    },
    contactSheet: true,
    budget: {
      maxArtifacts: 6,
      maxOutputBytes: 16_384,
      maxWallTimeMs: 30_000,
    },
    ...overrides,
  };
}

interface FakeRasterizerOptions {
  readonly byteLengths?: readonly number[];
  readonly failAt?: number;
  readonly throwAt?: number;
  readonly onCall?: (index: number, input: SceneRasterizerRequestV1) => void;
  readonly mutateArtifact?: (
    artifact: SceneRasterizerArtifactV1,
    index: number,
  ) => unknown;
  readonly failure?: SceneRasterizerResultV1;
}

function fakeRasterizer(options: FakeRasterizerOptions = {}) {
  const calls: SceneRasterizerRequestV1[] = [];
  const dependencyBytes: Uint8Array[] = [];
  let active = 0;
  let peakActive = 0;
  const rasterizer: Pick<SceneRasterizerV1, 'rasterize'> = {
    async rasterize(input) {
      const prepared = preflightSceneRasterizerRequest(input);
      if (!prepared.ok) return { ok: false, failures: [prepared.error] };
      const index = calls.length;
      calls.push(input as SceneRasterizerRequestV1);
      active += 1;
      peakActive = Math.max(peakActive, active);
      try {
        options.onCall?.(index, input as SceneRasterizerRequestV1);
        if (index === options.throwAt) throw new Error('dependency exploded');
        if (index === options.failAt) {
          return (
            options.failure ?? {
              ok: false,
              failures: [
                {
                  kind: 'operation-failed',
                  operation: 'encode-png',
                  code: 'png-encode-failed',
                  rootId: prepared.value.selection.rootIds[0] ?? null,
                  message: 'fake failure',
                },
              ],
            }
          );
        }
        const length = options.byteLengths?.[index] ?? index + 1;
        const pngBytes = new Uint8Array(length).fill(index + 1);
        dependencyBytes.push(pngBytes);
        const artifact: SceneRasterizerArtifactV1 = {
          sourceSnapshotHash: prepared.value.snapshotHash,
          rootIds: [...prepared.value.selection.rootIds],
          pngBytes,
          sha256: `sha256:${sha256Bytes(pngBytes)}`,
          width: 1,
          height: 1,
          renderer: { ...RENDERER },
          diagnostics: [
            {
              kind: 'lossy-rendering',
              feature: `feature-${index}`,
              nodeId: null,
            },
          ],
          degradations: [
            {
              kind: 'undecodable-image',
              resourceId: `image-${index}`,
              reason: `reason-${index}`,
            },
          ],
        };
        return {
          ok: true,
          artifact: (options.mutateArtifact?.(artifact, index) ??
            artifact) as SceneRasterizerArtifactV1,
        };
      } finally {
        active -= 1;
      }
    },
  };
  return {
    rasterizer,
    calls,
    dependencyBytes,
    active: () => active,
    peakActive: () => peakActive,
  };
}

interface PreparedEvidence {
  readonly nodes: number;
  readonly resources: number;
  readonly resourceBytes: number;
}

function installPreparedEvidence(evidence: readonly PreparedEvidence[]) {
  let index = 0;
  preflightControl.implementation = (input, delegate) => {
    const result = delegate(input) as ReturnType<
      typeof preflightSceneRasterizerRequest
    >;
    if (!result.ok) return result;
    const current = evidence[index++]!;
    const node = result.value.snapshot.nodes[0]!;
    const dummyResource = {
      id: 'prepared-evidence',
      family: 'Prepared Evidence',
      weight: 400,
      style: 'normal',
      contentHash: `sha256:${'0'.repeat(64)}`,
      bytes: { length: current.resourceBytes } as readonly number[],
    };
    return {
      ok: true,
      value: {
        ...result.value,
        snapshot: {
          ...result.value.snapshot,
          nodes: Array.from({ length: current.nodes }, () => node),
        },
        resources: {
          ...result.value.resources,
          fonts: Array.from({ length: current.resources }, () => dummyResource),
          images: [],
        },
      },
    } as ReturnType<typeof preflightSceneRasterizerRequest>;
  };
  return () => {
    preflightControl.implementation = undefined;
  };
}

function boundaryRasterizer(): Pick<SceneRasterizerV1, 'rasterize'> {
  return {
    async rasterize(input) {
      const request = input as SceneRasterizerRequestV1;
      const pngBytes = new Uint8Array([1]);
      return {
        ok: true,
        artifact: {
          sourceSnapshotHash: request.materialization.snapshotHash,
          rootIds: [...(request.selection?.rootIds ?? [])],
          pngBytes,
          sha256: `sha256:${sha256Bytes(pngBytes)}`,
          width: 1,
          height: 1,
          renderer: RENDERER,
          diagnostics: [],
          degradations: [],
        },
      };
    },
  };
}

function expectFailure(result: CandidateRenderSetResultV1) {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected failure');
  expect(Object.prototype.hasOwnProperty.call(result, 'artifacts')).toBe(false);
  return result;
}

function mutable(value: object): Record<string, unknown> {
  return value as Record<string, unknown>;
}

describe('produceCandidateRenderSet', () => {
  it('preflights the whole plan and renders the exact canonical/contact/variant/context order', async () => {
    const fake = fakeRasterizer();
    const input = request();

    const result = await produceCandidateRenderSet(
      fake.rasterizer,
      input,
      new AbortController().signal,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(fake.peakActive()).toBe(1);
    expect(fake.active()).toBe(0);
    expect(fake.calls.map((call) => call.selection?.rootIds)).toEqual([
      ['canonical-b'],
      ['canonical-a'],
      ['canonical-b', 'canonical-a'],
      ['variant-mobile'],
      ['variant-b', 'variant-a'],
      ['neighbour-b', 'neighbour-a', 'candidate'],
    ]);
    expect(fake.calls.map((call) => call.materialization.snapshotHash)).toEqual(
      [
        input.canonical.materialization.snapshotHash,
        input.canonical.materialization.snapshotHash,
        input.canonical.materialization.snapshotHash,
        input.variants[0]!.materialization.snapshotHash,
        input.variants[1]!.materialization.snapshotHash,
        input.contextual!.materialization.snapshotHash,
      ],
    );
    expect(
      result.artifacts.map(({ artifactId, artifactKind }) => [
        artifactId,
        artifactKind,
      ]),
    ).toEqual([
      ['canonical-root:0000', 'root'],
      ['canonical-root:0001', 'root'],
      ['contact-sheet', 'contact-sheet'],
      ['responsive-variant:0000', 'responsive-variant'],
      ['responsive-variant:0001', 'responsive-variant'],
      ['contextual', 'contextual'],
    ]);
    expect(result.artifacts[0]).toMatchObject({ rootId: 'canonical-b' });
    expect(result.artifacts[3]).toMatchObject({ variantId: 'mobile' });
    expect(result.degradations.map((entry) => entry.resourceId)).toEqual([
      'image-0',
      'image-1',
      'image-2',
      'image-3',
      'image-4',
      'image-5',
    ]);
  });

  it('omits the contact and context calls when they are not requested', async () => {
    const fake = fakeRasterizer();
    const input = request({
      contactSheet: false,
      contextual: null,
      variants: [],
    });
    mutable(input.budget).maxArtifacts = 2;

    const result = await produceCandidateRenderSet(
      fake.rasterizer,
      input,
      new AbortController().signal,
    );

    expect(result.ok).toBe(true);
    expect(fake.calls.map((call) => call.selection?.rootIds)).toEqual([
      ['canonical-b'],
      ['canonical-a'],
    ]);
  });

  it('owns every materialization before the first host call', async () => {
    const input = request();
    const canonicalRoots = input.canonical.selection.rootIds as string[];
    const variantRoots = input.variants[0]!.selection.rootIds as string[];
    const contextualRoots = input.contextual!.neighbourRootIds as string[];
    const fake = fakeRasterizer({
      onCall(index) {
        if (index !== 0) return;
        canonicalRoots.reverse();
        variantRoots[0] = 'foreign';
        contextualRoots.reverse();
      },
    });

    const result = await produceCandidateRenderSet(
      fake.rasterizer,
      input,
      new AbortController().signal,
    );

    expect(result.ok).toBe(true);
    expect(fake.calls.map((call) => call.selection?.rootIds)).toEqual([
      ['canonical-b'],
      ['canonical-a'],
      ['canonical-b', 'canonical-a'],
      ['variant-mobile'],
      ['variant-b', 'variant-a'],
      ['neighbour-b', 'neighbour-a', 'candidate'],
    ]);
  });

  it('does not retain caller snapshot or resource-container aliases after preflight', async () => {
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: true,
    });
    mutable(input.budget).maxArtifacts = 3;
    const mutableMaterialization = structuredClone(
      input.canonical.materialization,
    );
    mutable(input.canonical).materialization = mutableMaterialization;
    const originalHash = mutableMaterialization.snapshotHash;
    const fake = fakeRasterizer({
      onCall(index) {
        if (index !== 0) return;
        (mutableMaterialization.snapshot.rootIds as string[])[0] =
          'mutated-root';
        (mutableMaterialization.resources.images as unknown[]).push({
          invalid: true,
        });
        mutable(mutableMaterialization).snapshotHash =
          `sha256:${'0'.repeat(64)}`;
      },
    });

    const result = await produceCandidateRenderSet(
      fake.rasterizer,
      input,
      new AbortController().signal,
    );

    expect(result.ok).toBe(true);
    expect(fake.calls).toHaveLength(3);
    expect(
      fake.calls.every(
        (call) => call.materialization.snapshotHash === originalHash,
      ),
    ).toBe(true);
  });

  it.each([
    ['request primitive', null],
    ['request array', []],
    ['request extra key', { ...request(), extra: true }],
    [
      'canonical extra key',
      { ...request(), canonical: { ...request().canonical, extra: true } },
    ],
    [
      'budget extra key',
      { ...request(), budget: { ...request().budget, extra: true } },
    ],
    [
      'variant extra key',
      { ...request(), variants: [{ ...request().variants[0], extra: true }] },
    ],
    [
      'context extra key',
      { ...request(), contextual: { ...request().contextual, extra: true } },
    ],
    ['sparse variants', { ...request(), variants: Array(2) }],
    ['wrong contact flag', { ...request(), contactSheet: 1 }],
    [
      'empty variant id',
      { ...request(), variants: [{ ...request().variants[0], variantId: '' }] },
    ],
    [
      'duplicate variant id',
      {
        ...request(),
        variants: [request().variants[0], request().variants[0]],
      },
    ],
    [
      'long variant id',
      {
        ...request(),
        variants: [{ ...request().variants[0], variantId: 'x'.repeat(257) }],
      },
    ],
  ])('rejects hostile product-owned shape: %s', async (_label, malformed) => {
    const fake = fakeRasterizer();
    const result = await produceCandidateRenderSet(
      fake.rasterizer,
      malformed,
      new AbortController().signal,
    );
    expectFailure(result);
    expect(fake.calls).toHaveLength(0);
  });

  it('rejects throwing and revoked request proxies without throwing', async () => {
    const fake = fakeRasterizer();
    const throwing = new Proxy(request(), {
      ownKeys: () => {
        throw new Error('trap');
      },
    });
    const revocable = Proxy.revocable(request(), {});
    revocable.revoke();

    await expect(
      produceCandidateRenderSet(
        fake.rasterizer,
        throwing,
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      produceCandidateRenderSet(
        fake.rasterizer,
        revocable.proxy,
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({ ok: false });
    expect(fake.calls).toHaveLength(0);
  });

  it.each([
    ['maxArtifacts', 0],
    ['maxArtifacts', 64.5],
    ['maxArtifacts', 65],
    ['maxOutputBytes', 0],
    ['maxOutputBytes', Number.NaN],
    ['maxOutputBytes', 64 * 1024 * 1024 + 1],
    ['maxWallTimeMs', 0],
    ['maxWallTimeMs', Number.POSITIVE_INFINITY],
    ['maxWallTimeMs', 30_001],
  ])(
    'rejects invalid budget boundary %s=%s before host work',
    async (field, value) => {
      const fake = fakeRasterizer();
      const input = request();
      (input.budget as unknown as Record<string, unknown>)[field] = value;
      const result = await produceCandidateRenderSet(
        fake.rasterizer,
        input,
        new AbortController().signal,
      );
      expectFailure(result);
      expect(fake.calls).toHaveLength(0);
    },
  );

  it('admits exact hard budget maxima', async () => {
    const fake = fakeRasterizer();
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.budget).maxArtifacts = 64;
    mutable(input.budget).maxOutputBytes =
      CANDIDATE_RENDER_LIMITS.maxOutputBytes;
    mutable(input.budget).maxWallTimeMs = CANDIDATE_RENDER_LIMITS.maxWallTimeMs;
    const result = await produceCandidateRenderSet(
      fake.rasterizer,
      input,
      new AbortController().signal,
    );
    expect(result.ok).toBe(true);
  });

  it('rejects planned artifact count plus one before materialization work', async () => {
    const fake = fakeRasterizer();
    const input = request();
    mutable(input.budget).maxArtifacts = 5;
    const result = expectFailure(
      await produceCandidateRenderSet(
        fake.rasterizer,
        input,
        new AbortController().signal,
      ),
    );
    expect(result.errors).toEqual([
      {
        kind: 'budget-exceeded',
        limit: 'artifact-count',
        actual: 6,
        maximum: 5,
      },
    ]);
    expect(fake.calls).toHaveLength(0);
  });

  it('rejects materialization count above 32 before host work', async () => {
    const fake = fakeRasterizer();
    const base = request({ contextual: null, contactSheet: false });
    const one = base.variants[0]!;
    mutable(base).variants = Array.from({ length: 32 }, (_, index) => ({
      ...one,
      variantId: `v-${index}`,
    }));
    mutable(base.budget).maxArtifacts = 64;
    const result = await produceCandidateRenderSet(
      fake.rasterizer,
      base,
      new AbortController().signal,
    );
    expectFailure(result);
    expect(fake.calls).toHaveLength(0);
  });

  it.each([
    [
      'nodes',
      { nodes: 5_000, resources: 0, resourceBytes: 0 },
      { nodes: 5_001, resources: 0, resourceBytes: 0 },
      'node-count',
    ],
    [
      'resources',
      { nodes: 1, resources: 256, resourceBytes: 0 },
      { nodes: 1, resources: 257, resourceBytes: 0 },
      'resource-count',
    ],
    [
      'resource bytes',
      { nodes: 1, resources: 1, resourceBytes: 32 * 1024 * 1024 },
      { nodes: 1, resources: 1, resourceBytes: 32 * 1024 * 1024 + 1 },
      'input-resource-bytes',
    ],
  ])(
    'rejects aggregate prepared %s at hard maximum +1 before host work',
    async (_label, first, second, limit) => {
      const restore = installPreparedEvidence([first, second]);
      const fake = fakeRasterizer();
      const input = request({
        variants: [request().variants[0]!],
        contextual: null,
        contactSheet: false,
      });
      mutable(input.canonical.selection).rootIds = ['canonical-a'];
      mutable(input.budget).maxArtifacts = 2;
      try {
        const result = expectFailure(
          await produceCandidateRenderSet(
            fake.rasterizer,
            input,
            new AbortController().signal,
          ),
        );
        expect(result.errors[0]).toMatchObject({
          kind: 'rasterizer-failed',
          failures: [{ kind: 'resource-limit', limit }],
        });
        expect(fake.calls).toHaveLength(0);
      } finally {
        restore();
      }
    },
  );

  it.each([
    [
      'nodes',
      { nodes: 5_000, resources: 0, resourceBytes: 0 },
      { nodes: 5_000, resources: 0, resourceBytes: 0 },
    ],
    [
      'resources',
      { nodes: 1, resources: 256, resourceBytes: 0 },
      { nodes: 1, resources: 256, resourceBytes: 0 },
    ],
    [
      'resource bytes',
      { nodes: 1, resources: 1, resourceBytes: 32 * 1024 * 1024 },
      { nodes: 1, resources: 1, resourceBytes: 32 * 1024 * 1024 },
    ],
  ])(
    'admits aggregate prepared %s at the exact hard maximum',
    async (_label, first, second) => {
      const restore = installPreparedEvidence([first, second]);
      const input = request({
        variants: [request().variants[0]!],
        contextual: null,
        contactSheet: false,
      });
      mutable(input.canonical.selection).rootIds = ['canonical-a'];
      mutable(input.budget).maxArtifacts = 2;
      try {
        const result = await produceCandidateRenderSet(
          boundaryRasterizer(),
          input,
          new AbortController().signal,
        );
        expect(result.ok).toBe(true);
      } finally {
        restore();
      }
    },
  );

  it('admits exactly 32 materializations', async () => {
    const base = request({ contextual: null, contactSheet: false });
    const variant = base.variants[0]!;
    mutable(base).variants = Array.from({ length: 31 }, (_, index) => ({
      ...variant,
      variantId: `exact-${index}`,
    }));
    mutable(base.canonical.selection).rootIds = ['canonical-a'];
    mutable(base.budget).maxArtifacts = 32;
    const result = await produceCandidateRenderSet(
      boundaryRasterizer(),
      base,
      new AbortController().signal,
    );
    expect(result.ok).toBe(true);
  });

  it('admits exactly 32 contextual roots and rejects 33 before host work', async () => {
    const exactRoots = Array.from(
      { length: 32 },
      (_, index) => `context-${index}`,
    );
    const exact = request({ variants: [], contactSheet: false });
    mutable(exact.canonical.selection).rootIds = ['canonical-a'];
    mutable(exact).contextual = {
      materialization: materialization(exactRoots),
      neighbourRootIds: exactRoots.slice(0, 16),
      candidateRootIds: exactRoots.slice(16),
      viewport: viewport(),
    };
    mutable(exact.budget).maxArtifacts = 2;
    expect(
      await produceCandidateRenderSet(
        boundaryRasterizer(),
        exact,
        new AbortController().signal,
      ),
    ).toMatchObject({ ok: true });

    const oversized = request({ variants: [], contactSheet: false });
    mutable(oversized.canonical.selection).rootIds = ['canonical-a'];
    mutable(oversized).contextual = {
      materialization: materialization([...exactRoots, 'context-32']),
      neighbourRootIds: exactRoots.slice(0, 16),
      candidateRootIds: [...exactRoots.slice(16), 'context-32'],
      viewport: viewport(),
    };
    mutable(oversized.budget).maxArtifacts = 2;
    const fake = fakeRasterizer();
    expectFailure(
      await produceCandidateRenderSet(
        fake.rasterizer,
        oversized,
        new AbortController().signal,
      ),
    );
    expect(fake.calls).toHaveLength(0);
  });

  it.each([
    [
      'canonical duplicate',
      (input: CandidateRenderSetRequestV1) => {
        mutable(input.canonical.selection).rootIds = [
          'canonical-a',
          'canonical-a',
        ];
      },
    ],
    [
      'canonical foreign',
      (input: CandidateRenderSetRequestV1) => {
        mutable(input.canonical.selection).rootIds = ['foreign'];
      },
    ],
    [
      'variant duplicate',
      (input: CandidateRenderSetRequestV1) => {
        mutable(input.variants[0]!.selection).rootIds = [
          'variant-mobile',
          'variant-mobile',
        ];
      },
    ],
    [
      'variant foreign',
      (input: CandidateRenderSetRequestV1) => {
        mutable(input.variants[0]!.selection).rootIds = ['foreign'];
      },
    ],
    [
      'empty context candidate',
      (input: CandidateRenderSetRequestV1) => {
        mutable(input.contextual!).candidateRootIds = [];
      },
    ],
    [
      'empty context neighbour',
      (input: CandidateRenderSetRequestV1) => {
        mutable(input.contextual!).neighbourRootIds = [];
      },
    ],
    [
      'duplicate context candidate',
      (input: CandidateRenderSetRequestV1) => {
        mutable(input.contextual!).candidateRootIds = [
          'candidate',
          'candidate',
        ];
      },
    ],
    [
      'overlapping context',
      (input: CandidateRenderSetRequestV1) => {
        mutable(input.contextual!).candidateRootIds = ['neighbour-a'];
      },
    ],
    [
      'foreign context',
      (input: CandidateRenderSetRequestV1) => {
        mutable(input.contextual!).candidateRootIds = ['foreign'];
      },
    ],
  ])(
    'rejects root selection defect: %s with zero host work',
    async (_label, mutate) => {
      const fake = fakeRasterizer();
      const input = request();
      mutate(input);
      const result = await produceCandidateRenderSet(
        fake.rasterizer,
        input,
        new AbortController().signal,
      );
      expectFailure(result);
      expect(fake.calls).toHaveLength(0);
    },
  );

  it('maps canonical, variant, and context hash mismatches before host work', async () => {
    for (const mutate of [
      (input: CandidateRenderSetRequestV1) => {
        mutable(input.canonical.materialization).snapshotHash =
          `sha256:${'0'.repeat(64)}`;
      },
      (input: CandidateRenderSetRequestV1) => {
        mutable(input.variants[1]!.materialization).snapshotHash =
          `sha256:${'1'.repeat(64)}`;
      },
      (input: CandidateRenderSetRequestV1) => {
        mutable(input.contextual!.materialization).snapshotHash =
          `sha256:${'2'.repeat(64)}`;
      },
    ]) {
      const fake = fakeRasterizer();
      const input = request();
      mutate(input);
      const result = expectFailure(
        await produceCandidateRenderSet(
          fake.rasterizer,
          input,
          new AbortController().signal,
        ),
      );
      expect(result.errors[0]?.kind).toBe('snapshot-hash-mismatch');
      expect(fake.calls).toHaveLength(0);
    }
  });

  it('rejects malformed and already-aborted signals without a host call', async () => {
    const fake = fakeRasterizer();
    const aborted = new AbortController();
    aborted.abort();
    const cancelled = expectFailure(
      await produceCandidateRenderSet(
        fake.rasterizer,
        request(),
        aborted.signal,
      ),
    );
    expect(cancelled.errors[0]?.kind).toBe('cancelled');
    const malformed = expectFailure(
      await produceCandidateRenderSet(
        fake.rasterizer,
        request(),
        {} as AbortSignal,
      ),
    );
    expect(malformed.errors[0]?.kind).toBe('invalid-input');
    expect(fake.calls).toHaveLength(0);
  });

  it('passes the decreasing remaining output budget and fails all-or-nothing at total +1', async () => {
    const fake = fakeRasterizer({ byteLengths: [3, 3, 3] });
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: true,
    });
    mutable(input.budget).maxArtifacts = 3;
    mutable(input.budget).maxOutputBytes = 8;
    mutable(input.canonical.viewport).maxOutputBytes = 8;

    const result = expectFailure(
      await produceCandidateRenderSet(
        fake.rasterizer,
        input,
        new AbortController().signal,
      ),
    );
    expect(fake.calls.map((call) => call.viewport.maxOutputBytes)).toEqual([
      8, 5, 2,
    ]);
    expect(result.errors[0]).toMatchObject({
      kind: 'budget-exceeded',
      limit: 'output-bytes',
      maximum: 8,
    });
  });

  it('succeeds when aggregate output bytes equal the budget exactly', async () => {
    const fake = fakeRasterizer({ byteLengths: [2, 3, 3] });
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: true,
    });
    mutable(input.budget).maxArtifacts = 3;
    mutable(input.budget).maxOutputBytes = 8;
    mutable(input.canonical.viewport).maxOutputBytes = 8;
    const result = await produceCandidateRenderSet(
      fake.rasterizer,
      input,
      new AbortController().signal,
    );
    expect(result.ok).toBe(true);
    expect(fake.calls.map((call) => call.viewport.maxOutputBytes)).toEqual([
      8, 6, 3,
    ]);
  });

  it('discards completed artifacts and stops after a renderer failure or throw', async () => {
    for (const fake of [
      fakeRasterizer({ failAt: 2 }),
      fakeRasterizer({ throwAt: 2 }),
    ]) {
      const result = expectFailure(
        await produceCandidateRenderSet(
          fake.rasterizer,
          request(),
          new AbortController().signal,
        ),
      );
      expect(fake.calls).toHaveLength(3);
      expect(fake.active()).toBe(0);
      expect(result.errors[0]?.kind).toBe('rasterizer-failed');
      expect(result.degradations).toHaveLength(2);
    }
  });

  it('cancellation after a middle result wins and starts no later call', async () => {
    const controller = new AbortController();
    const fake = fakeRasterizer({
      onCall(index) {
        if (index === 1) controller.abort();
      },
    });
    const result = expectFailure(
      await produceCandidateRenderSet(
        fake.rasterizer,
        request(),
        controller.signal,
      ),
    );
    expect(result.errors[0]?.kind).toBe('cancelled');
    expect(fake.calls).toHaveLength(2);
    expect(fake.active()).toBe(0);
  });

  it('waits for a contract-compliant in-flight rasterizer to clean up after abort', async () => {
    const controller = new AbortController();
    let callCount = 0;
    let active = 0;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const rasterizer: Pick<SceneRasterizerV1, 'rasterize'> = {
      async rasterize(input) {
        const prepared = preflightSceneRasterizerRequest(input);
        if (!prepared.ok) return { ok: false, failures: [prepared.error] };
        const index = callCount++;
        if (index === 0) {
          const pngBytes = new Uint8Array([1]);
          return {
            ok: true,
            artifact: {
              sourceSnapshotHash: prepared.value.snapshotHash,
              rootIds: [...prepared.value.selection.rootIds],
              pngBytes,
              sha256: `sha256:${sha256Bytes(pngBytes)}`,
              width: 1,
              height: 1,
              renderer: RENDERER,
              diagnostics: [],
              degradations: [],
            },
          };
        }
        active += 1;
        markStarted();
        return await new Promise<SceneRasterizerResultV1>((resolve) => {
          const onAbort = () => {
            queueMicrotask(() => {
              active -= 1;
              resolve({
                ok: false,
                failures: [{ kind: 'cancelled', message: 'clean abort' }],
              });
            });
          };
          (input as SceneRasterizerRequestV1).signal!.addEventListener(
            'abort',
            onAbort,
            {
              once: true,
            },
          );
        });
      },
    };
    const operation = produceCandidateRenderSet(
      rasterizer,
      request(),
      controller.signal,
    );
    await started;
    expect(active).toBe(1);
    controller.abort();
    const result = expectFailure(await operation);
    expect(result.errors[0]?.kind).toBe('cancelled');
    expect(active).toBe(0);
    expect(callCount).toBe(2);
  });

  it('copies bytes and freezes all ordinary successful result containers', async () => {
    const shared = new Uint8Array([9, 8, 7]);
    const calls: SceneRasterizerRequestV1[] = [];
    const rasterizer: Pick<SceneRasterizerV1, 'rasterize'> = {
      async rasterize(input) {
        const prepared = preflightSceneRasterizerRequest(input);
        if (!prepared.ok) return { ok: false, failures: [prepared.error] };
        calls.push(input as SceneRasterizerRequestV1);
        return {
          ok: true,
          artifact: {
            sourceSnapshotHash: prepared.value.snapshotHash,
            rootIds: [...prepared.value.selection.rootIds],
            pngBytes: shared,
            sha256: `sha256:${sha256Bytes(shared)}`,
            width: 1,
            height: 1,
            renderer: { ...RENDERER },
            diagnostics: [
              { kind: 'lossy-rendering', feature: 'f', nodeId: null },
            ],
            degradations: [
              { kind: 'undecodable-image', resourceId: 'i', reason: 'r' },
            ],
          },
        };
      },
    };
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.budget).maxArtifacts = 2;
    const result = await produceCandidateRenderSet(
      rasterizer,
      input,
      new AbortController().signal,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    shared[0] = 0;
    expect(result.artifacts[0]!.pngBytes).toEqual(new Uint8Array([9, 8, 7]));
    expect(result.artifacts[0]!.pngBytes).not.toBe(
      result.artifacts[1]!.pngBytes,
    );
    expect(result.artifacts[0]!.pngBytes).not.toBe(shared);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.artifacts)).toBe(true);
    expect(Object.isFrozen(result.degradations)).toBe(true);
    for (const artifact of result.artifacts) {
      expect(Object.isFrozen(artifact)).toBe(true);
      expect(Object.isFrozen(artifact.rootIds)).toBe(true);
      expect(Object.isFrozen(artifact.renderer)).toBe(true);
      expect(Object.isFrozen(artifact.diagnostics)).toBe(true);
      expect(Object.isFrozen(artifact.degradations)).toBe(true);
    }
    expect(calls).toHaveLength(2);
  });

  it.each([
    [
      'wrong source hash',
      (artifact: SceneRasterizerArtifactV1) => ({
        ...artifact,
        sourceSnapshotHash: `sha256:${'0'.repeat(64)}`,
      }),
    ],
    [
      'changed roots',
      (artifact: SceneRasterizerArtifactV1) => ({
        ...artifact,
        rootIds: ['wrong-root'],
      }),
    ],
    [
      'empty png',
      (artifact: SceneRasterizerArtifactV1) => ({
        ...artifact,
        pngBytes: new Uint8Array(),
        sha256: `sha256:${sha256Bytes(new Uint8Array())}`,
      }),
    ],
    [
      'shared png',
      (artifact: SceneRasterizerArtifactV1) => ({
        ...artifact,
        pngBytes: new Uint8Array(new SharedArrayBuffer(3)),
      }),
    ],
    [
      'wrong digest',
      (artifact: SceneRasterizerArtifactV1) => ({
        ...artifact,
        sha256: `sha256:${'0'.repeat(64)}`,
      }),
    ],
    [
      'zero width',
      (artifact: SceneRasterizerArtifactV1) => ({ ...artifact, width: 0 }),
    ],
    [
      'oversized width',
      (artifact: SceneRasterizerArtifactV1) => ({ ...artifact, width: 8_193 }),
    ],
    [
      'empty identity',
      (artifact: SceneRasterizerArtifactV1) => ({
        ...artifact,
        renderer: { ...artifact.renderer, backend: '' },
      }),
    ],
    [
      'extra artifact key',
      (artifact: SceneRasterizerArtifactV1) => ({ ...artifact, extra: true }),
    ],
    [
      'extra diagnostic key',
      (artifact: SceneRasterizerArtifactV1) => ({
        ...artifact,
        diagnostics: [
          { kind: 'lossy-rendering', feature: 'f', nodeId: null, extra: true },
        ],
      }),
    ],
    [
      'extra degradation key',
      (artifact: SceneRasterizerArtifactV1) => ({
        ...artifact,
        degradations: [
          {
            kind: 'undecodable-image',
            resourceId: 'i',
            reason: 'r',
            extra: true,
          },
        ],
      }),
    ],
    [
      'too many diagnostics',
      (artifact: SceneRasterizerArtifactV1) => ({
        ...artifact,
        diagnostics: Array.from({ length: 513 }, () => ({
          kind: 'lossy-rendering' as const,
          feature: 'f',
          nodeId: null,
        })),
      }),
    ],
    [
      'too long boundary string',
      (artifact: SceneRasterizerArtifactV1) => ({
        ...artifact,
        renderer: { ...artifact.renderer, buildId: 'x'.repeat(16_385) },
      }),
    ],
  ])(
    'maps hostile successful dependency result: %s',
    async (_label, mutateArtifact) => {
      const fake = fakeRasterizer({ mutateArtifact });
      const result = expectFailure(
        await produceCandidateRenderSet(
          fake.rasterizer,
          request(),
          new AbortController().signal,
        ),
      );
      expect(result.errors[0]).toMatchObject({ kind: 'rasterizer-failed' });
      expect(fake.calls).toHaveLength(1);
    },
  );

  it('rejects mixed renderer identity after discarding prior artifacts', async () => {
    const fake = fakeRasterizer({
      mutateArtifact(artifact, index) {
        return index === 1
          ? {
              ...artifact,
              renderer: { ...artifact.renderer, buildId: 'other-build' },
            }
          : artifact;
      },
    });
    const result = expectFailure(
      await produceCandidateRenderSet(
        fake.rasterizer,
        request(),
        new AbortController().signal,
      ),
    );
    expect(fake.calls).toHaveLength(2);
    expect(result.errors[0]).toMatchObject({ kind: 'rasterizer-failed' });
  });

  it.each([
    ['empty failures', { ok: false, failures: [] }],
    [
      'extra result key',
      {
        ok: false,
        failures: [{ kind: 'cancelled', message: 'x' }],
        extra: true,
      },
    ],
    [
      'mixed result',
      {
        ok: false,
        failures: [{ kind: 'cancelled', message: 'x' }],
        artifact: {},
      },
    ],
    [
      'invalid failure literal',
      {
        ok: false,
        failures: [
          {
            kind: 'operation-failed',
            operation: 'bad',
            code: 'internal-error',
            rootId: null,
            message: 'x',
          },
        ],
      },
    ],
    [
      'too many failures',
      {
        ok: false,
        failures: Array.from({ length: 65 }, () => ({
          kind: 'cancelled',
          message: 'x',
        })),
      },
    ],
    [
      'too many stages',
      {
        ok: false,
        failures: [
          {
            kind: 'layout-unsettled',
            passes: 1,
            stages: Array.from({ length: 65 }, () => 'stage'),
          },
        ],
      },
    ],
    [
      'extra failure key',
      {
        ok: false,
        failures: [{ kind: 'cancelled', message: 'x', extra: true }],
      },
    ],
  ])(
    'maps malformed failure boundary to one synthetic failure: %s',
    async (_label, malformed) => {
      const rasterizer = {
        rasterize: async () => malformed as never,
      } satisfies Pick<SceneRasterizerV1, 'rasterize'>;
      const result = expectFailure(
        await produceCandidateRenderSet(
          rasterizer,
          request(),
          new AbortController().signal,
        ),
      );
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toMatchObject({
        kind: 'rasterizer-failed',
        failures: [{ kind: 'operation-failed', code: 'internal-error' }],
      });
    },
  );

  it('rejects a result proxy whose ok discriminant changes between reads', async () => {
    let okReads = 0;
    const target = { ok: true, artifact: {} };
    const flipping = new Proxy(target, {
      getOwnPropertyDescriptor(object, property) {
        if (property === 'ok') {
          return {
            configurable: true,
            enumerable: true,
            writable: true,
            value: okReads++ === 0,
          };
        }
        return Reflect.getOwnPropertyDescriptor(object, property);
      },
    });
    const rasterizer = {
      rasterize: async () => flipping as never,
    } satisfies Pick<SceneRasterizerV1, 'rasterize'>;
    const result = expectFailure(
      await produceCandidateRenderSet(
        rasterizer,
        request(),
        new AbortController().signal,
      ),
    );
    expect(result.errors[0]).toMatchObject({
      kind: 'rasterizer-failed',
      failures: [{ kind: 'operation-failed', code: 'internal-error' }],
    });
  });

  it('rejects a failure proxy whose kind discriminant changes between reads', async () => {
    let kindReads = 0;
    const target = { kind: 'layout-unsettled', passes: 1, stages: [] };
    const flippingFailure = new Proxy(target, {
      getOwnPropertyDescriptor(object, property) {
        if (property === 'kind') {
          return {
            configurable: true,
            enumerable: true,
            writable: true,
            value: kindReads++ === 0 ? 'layout-unsettled' : 'missing-font',
          };
        }
        return Reflect.getOwnPropertyDescriptor(object, property);
      },
    });
    const rasterizer = {
      rasterize: async () =>
        ({ ok: false, failures: [flippingFailure] }) as never,
    } satisfies Pick<SceneRasterizerV1, 'rasterize'>;
    const result = expectFailure(
      await produceCandidateRenderSet(
        rasterizer,
        request(),
        new AbortController().signal,
      ),
    );
    expect(result.errors[0]).toMatchObject({
      kind: 'rasterizer-failed',
      failures: [{ kind: 'operation-failed', code: 'internal-error' }],
    });
  });

  it('gives cancellation precedence when a hostile result aborts during parsing', async () => {
    const controller = new AbortController();
    const hostile = new Proxy(
      { ok: true, artifact: {} },
      {
        ownKeys() {
          controller.abort();
          throw new Error('abort during parse');
        },
      },
    );
    const rasterizer = {
      rasterize: async () => hostile as never,
    } satisfies Pick<SceneRasterizerV1, 'rasterize'>;
    const result = expectFailure(
      await produceCandidateRenderSet(rasterizer, request(), controller.signal),
    );
    expect(result.errors[0]?.kind).toBe('cancelled');
  });

  it('gives wall exhaustion precedence when a hostile result overruns during parsing', async () => {
    const hostile = new Proxy(
      { ok: true, artifact: {} },
      {
        ownKeys() {
          throw new Error('slow parse');
        },
      },
    );
    const ticks = [0, 0, 0, 0, 0, 0, 10];
    vi.spyOn(performance, 'now').mockImplementation(() => ticks.shift() ?? 10);
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.canonical.selection).rootIds = ['canonical-a'];
    mutable(input.budget).maxArtifacts = 1;
    mutable(input.budget).maxWallTimeMs = 10;
    const rasterizer = {
      rasterize: async () => hostile as never,
    } satisfies Pick<SceneRasterizerV1, 'rasterize'>;
    try {
      const result = expectFailure(
        await produceCandidateRenderSet(
          rasterizer,
          input,
          new AbortController().signal,
        ),
      );
      expect(result.errors[0]).toMatchObject({
        kind: 'budget-exceeded',
        limit: 'wall-time',
      });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('maps valid renderer cancellation, hash mismatch, and invalid-input failures', async () => {
    const cases: readonly [SceneRasterizerResultV1, string][] = [
      [
        {
          ok: false,
          failures: [{ kind: 'cancelled', message: 'cancelled by host' }],
        },
        'cancelled',
      ],
      [
        {
          ok: false,
          failures: [
            {
              kind: 'snapshot-hash-mismatch',
              expected: `sha256:${'0'.repeat(64)}`,
              actual: `sha256:${'1'.repeat(64)}`,
            },
          ],
        },
        'snapshot-hash-mismatch',
      ],
      [
        {
          ok: false,
          failures: [
            {
              kind: 'invalid-input',
              field: 'request.viewport',
              message: 'bad',
            },
          ],
        },
        'invalid-input',
      ],
    ];
    for (const [failure, expectedKind] of cases) {
      const fake = fakeRasterizer({ failAt: 0, failure });
      const result = expectFailure(
        await produceCandidateRenderSet(
          fake.rasterizer,
          request(),
          new AbortController().signal,
        ),
      );
      expect(result.errors[0]?.kind).toBe(expectedKind);
    }
  });

  it('preserves renderer failure source order while grouping contiguous candidate failures', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const fake = fakeRasterizer({
      failAt: 0,
      failure: {
        ok: false,
        failures: [
          { kind: 'missing-font', resourceId: 'font-a' },
          {
            kind: 'unsupported-font',
            resourceId: 'font-b',
            reason: 'unsupported',
          },
          {
            kind: 'invalid-input',
            field: 'request.viewport',
            message: 'bad viewport',
          },
          { kind: 'layout-unsettled', passes: 2, stages: ['layout'] },
          {
            kind: 'snapshot-hash-mismatch',
            expected: `sha256:${'0'.repeat(64)}`,
            actual: `sha256:${'1'.repeat(64)}`,
          },
          {
            kind: 'resource-limit',
            limit: 'node-count',
            actual: 11,
            maximum: 10,
          },
          { kind: 'cancelled', message: 'cancelled by host' },
          { kind: 'missing-font', resourceId: 'font-c' },
          {
            kind: 'resource-limit',
            limit: 'wall-time',
            actual: 1_234,
            maximum: 1_234,
          },
          { kind: 'missing-font', resourceId: 'font-d' },
          {
            kind: 'resource-limit',
            limit: 'output-bytes',
            actual: 9,
            maximum: 8,
          },
          {
            kind: 'operation-failed',
            operation: 'encode-png',
            code: 'png-encode-failed',
            rootId: null,
            message: 'encode failed',
          },
          {
            kind: 'operation-failed',
            operation: 'settle-render',
            code: 'deadline-exceeded',
            rootId: null,
            message: 'deadline',
          },
          { kind: 'missing-font', resourceId: 'font-e' },
        ],
      },
    });
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.canonical.selection).rootIds = ['canonical-a'];
    mutable(input.canonical.viewport).maxOutputBytes = 100;
    mutable(input.budget).maxArtifacts = 1;
    mutable(input.budget).maxOutputBytes = 8;
    mutable(input.budget).maxWallTimeMs = 1_234;
    try {
      const result = expectFailure(
        await produceCandidateRenderSet(
          fake.rasterizer,
          input,
          new AbortController().signal,
        ),
      );
      expect(fake.calls[0]).toMatchObject({
        timeoutMs: 1_234,
        viewport: { maxOutputBytes: 8 },
      });
      expect(result.errors.map((error) => error.kind)).toEqual([
        'rasterizer-failed',
        'invalid-input',
        'rasterizer-failed',
        'snapshot-hash-mismatch',
        'rasterizer-failed',
        'cancelled',
        'rasterizer-failed',
        'budget-exceeded',
        'rasterizer-failed',
        'budget-exceeded',
        'rasterizer-failed',
        'budget-exceeded',
        'rasterizer-failed',
      ]);
      const rasterizerErrors = result.errors.filter(
        (error) => error.kind === 'rasterizer-failed',
      );
      expect(
        rasterizerErrors.map((error) =>
          error.failures.map((failure) => failure.kind),
        ),
      ).toEqual([
        ['missing-font', 'unsupported-font'],
        ['layout-unsettled'],
        ['resource-limit'],
        ['missing-font'],
        ['missing-font'],
        ['operation-failed'],
        ['missing-font'],
      ]);
      expect(
        result.errors.flatMap((error) =>
          error.kind === 'budget-exceeded' ? [error.limit] : [],
        ),
      ).toEqual(['wall-time', 'output-bytes', 'wall-time']);
      expect(rasterizerErrors[0]).toMatchObject({
        failures: [
          { kind: 'missing-font', resourceId: 'font-a' },
          { kind: 'unsupported-font', resourceId: 'font-b' },
        ],
      });
      expect(
        rasterizerErrors.every((error) => Object.isFrozen(error.failures)),
      ).toBe(true);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it.each([
    { kind: 'layout-unsettled', passes: 2, stages: ['layout', 'effects'] },
    { kind: 'missing-font', resourceId: 'font-a' },
    { kind: 'unsupported-font', resourceId: 'font-a', reason: 'unsupported' },
    {
      kind: 'invalid-resource-acknowledgement',
      issue: 'identity-mismatch',
      resourceKind: 'image',
      resourceId: 'image-a',
    },
    { kind: 'render-incomplete', frames: 3, elapsedMs: 4.5 },
    { kind: 'resource-limit', limit: 'node-count', actual: 11, maximum: 10 },
    { kind: 'resource-limit', limit: 'scale', actual: 8.5, maximum: 8 },
    {
      kind: 'operation-failed',
      operation: 'encode-png',
      code: 'png-encode-failed',
      rootId: 'canonical-a',
      message: 'encode failed',
    },
  ])(
    'accepts and immutably maps candidate failure variant %#',
    async (failure) => {
      const fake = fakeRasterizer({
        failAt: 0,
        failure: { ok: false, failures: [failure] } as SceneRasterizerResultV1,
      });
      const result = expectFailure(
        await produceCandidateRenderSet(
          fake.rasterizer,
          request(),
          new AbortController().signal,
        ),
      );
      expect(result.errors[0]).toMatchObject({ kind: 'rasterizer-failed' });
      expect(Object.isFrozen(result)).toBe(true);
      expect(Object.isFrozen(result.errors)).toBe(true);
      expect(Object.isFrozen(result.degradations)).toBe(true);
      expect(Object.isFrozen(result.errors[0])).toBe(true);
      if (result.errors[0]?.kind === 'rasterizer-failed') {
        expect(Object.isFrozen(result.errors[0].failures)).toBe(true);
        expect(Object.isFrozen(result.errors[0].failures[0])).toBe(true);
      }
    },
  );

  it('rejects fractional count-like resource evidence but accepts exact failure/stage caps', async () => {
    const malformed = fakeRasterizer({
      failAt: 0,
      failure: {
        ok: false,
        failures: [
          {
            kind: 'resource-limit',
            limit: 'node-count',
            actual: 1.5,
            maximum: 10,
          },
        ],
      } as SceneRasterizerResultV1,
    });
    const malformedResult = expectFailure(
      await produceCandidateRenderSet(
        malformed.rasterizer,
        request(),
        new AbortController().signal,
      ),
    );
    expect(malformedResult.errors[0]).toMatchObject({
      kind: 'rasterizer-failed',
      failures: [{ kind: 'operation-failed', code: 'internal-error' }],
    });

    const stages = Array.from({ length: 64 }, (_, index) => `stage-${index}`);
    const failures = Array.from({ length: 64 }, (_, index) => ({
      kind: 'missing-font' as const,
      resourceId: `font-${index}`,
    }));
    for (const failureList of [
      [{ kind: 'layout-unsettled' as const, passes: 64, stages }],
      failures,
    ]) {
      const fake = fakeRasterizer({
        failAt: 0,
        failure: { ok: false, failures: failureList },
      });
      const result = expectFailure(
        await produceCandidateRenderSet(
          fake.rasterizer,
          request(),
          new AbortController().signal,
        ),
      );
      expect(result.errors[0]?.kind).toBe('rasterizer-failed');
    }
  });

  it('admits the exact hostile string cap and rejects aggregate metadata cap +1', async () => {
    const exactString = fakeRasterizer({
      mutateArtifact(artifact) {
        return {
          ...artifact,
          renderer: { ...artifact.renderer, buildId: 'x'.repeat(16_384) },
        };
      },
    });
    const one = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(one.canonical.selection).rootIds = ['canonical-a'];
    mutable(one.budget).maxArtifacts = 1;
    expect(
      await produceCandidateRenderSet(
        exactString.rasterizer,
        one,
        new AbortController().signal,
      ),
    ).toMatchObject({ ok: true });

    for (const kind of ['diagnostics', 'degradations'] as const) {
      const mutateArtifact = (artifact: SceneRasterizerArtifactV1) =>
        kind === 'diagnostics'
          ? {
              ...artifact,
              diagnostics: Array.from({ length: 512 }, () => ({
                kind: 'lossy-rendering' as const,
                feature: 'aggregate',
                nodeId: null,
              })),
            }
          : {
              ...artifact,
              degradations: Array.from({ length: 512 }, () => ({
                kind: 'undecodable-image' as const,
                resourceId: 'aggregate',
                reason: 'aggregate',
              })),
            };
      const exactRootIds = Array.from(
        { length: 8 },
        (_, index) => `exact-${kind}-${index}`,
      );
      const exactInput = request({
        canonical: {
          materialization: materialization(exactRootIds),
          selection: { rootIds: exactRootIds },
          viewport: viewport(),
        },
        variants: [],
        contextual: null,
        contactSheet: false,
      });
      mutable(exactInput.budget).maxArtifacts = 8;
      const exactFake = fakeRasterizer({ mutateArtifact });
      expect(
        await produceCandidateRenderSet(
          exactFake.rasterizer,
          exactInput,
          new AbortController().signal,
        ),
      ).toMatchObject({ ok: true });

      const rootIds = Array.from(
        { length: 9 },
        (_, index) => `aggregate-${kind}-${index}`,
      );
      const input = request({
        canonical: {
          materialization: materialization(rootIds),
          selection: { rootIds },
          viewport: viewport(),
        },
        variants: [],
        contextual: null,
        contactSheet: false,
      });
      mutable(input.budget).maxArtifacts = 9;
      let numericEntryDescriptorReads = 0;
      const capPlusOneEntry =
        kind === 'diagnostics'
          ? {
              kind: 'lossy-rendering' as const,
              feature: 'must-not-be-read',
              nodeId: null,
            }
          : {
              kind: 'undecodable-image' as const,
              resourceId: 'must-not-be-read',
              reason: 'must-not-be-read',
            };
      const capPlusOneMetadata = new Proxy([capPlusOneEntry], {
        getOwnPropertyDescriptor(target, property) {
          if (
            typeof property === 'string' &&
            /^(?:0|[1-9]\d*)$/.test(property)
          ) {
            numericEntryDescriptorReads += 1;
          }
          return Reflect.getOwnPropertyDescriptor(target, property);
        },
      });
      const fake = fakeRasterizer({
        mutateArtifact(artifact, index) {
          if (index < 8) return mutateArtifact(artifact);
          return kind === 'diagnostics'
            ? { ...artifact, diagnostics: capPlusOneMetadata }
            : { ...artifact, degradations: capPlusOneMetadata };
        },
      });
      const result = expectFailure(
        await produceCandidateRenderSet(
          fake.rasterizer,
          input,
          new AbortController().signal,
        ),
      );
      expect(fake.calls).toHaveLength(9);
      expect(result.errors[0]).toMatchObject({ kind: 'rasterizer-failed' });
      expect(numericEntryDescriptorReads).toBe(0);
    }
  });

  it.each([
    [
      'wall-time resource limit',
      {
        kind: 'resource-limit',
        limit: 'wall-time',
        actual: 1_234,
        maximum: 1_234,
      },
    ],
    [
      'deadline failure',
      {
        kind: 'operation-failed',
        operation: 'settle-render',
        code: 'deadline-exceeded',
        rootId: null,
        message: 'deadline',
      },
    ],
  ])(
    'maps %s with wall-budget rather than output-byte evidence',
    async (_label, failure) => {
      vi.spyOn(performance, 'now').mockReturnValue(0);
      const fake = fakeRasterizer({
        failAt: 0,
        failure: { ok: false, failures: [failure] } as SceneRasterizerResultV1,
      });
      const input = request({
        variants: [],
        contextual: null,
        contactSheet: false,
      });
      mutable(input.canonical.selection).rootIds = ['canonical-a'];
      mutable(input.budget).maxArtifacts = 1;
      mutable(input.budget).maxOutputBytes = 17;
      mutable(input.budget).maxWallTimeMs = 1_234;
      try {
        const result = expectFailure(
          await produceCandidateRenderSet(
            fake.rasterizer,
            input,
            new AbortController().signal,
          ),
        );
        expect(fake.calls[0]!.timeoutMs).toBe(1_234);
        expect(result.errors[0]).toEqual({
          kind: 'budget-exceeded',
          limit: 'wall-time',
          actual: 1_234,
          maximum: 1_234,
        });
      } finally {
        vi.restoreAllMocks();
      }
    },
  );

  it('keeps a wall-time resource limit with a mismatched maximum as rasterizer failure', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const failure = {
      kind: 'resource-limit' as const,
      limit: 'wall-time' as const,
      actual: 1_234,
      maximum: 1_233,
    };
    const fake = fakeRasterizer({
      failAt: 0,
      failure: { ok: false, failures: [failure] },
    });
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.canonical.selection).rootIds = ['canonical-a'];
    mutable(input.budget).maxArtifacts = 1;
    mutable(input.budget).maxWallTimeMs = 1_234;
    try {
      const result = expectFailure(
        await produceCandidateRenderSet(
          fake.rasterizer,
          input,
          new AbortController().signal,
        ),
      );
      expect(fake.calls[0]!.timeoutMs).toBe(1_234);
      expect(result.errors).toEqual([
        {
          kind: 'rasterizer-failed',
          stage: 'canonical-root',
          artifactId: 'canonical-root:0000',
          failures: [failure],
        },
      ]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('keeps a correlated below-limit wall-time resource limit as rasterizer failure', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const failure = {
      kind: 'resource-limit' as const,
      limit: 'wall-time' as const,
      actual: 1,
      maximum: 1_234,
    };
    const fake = fakeRasterizer({
      failAt: 0,
      failure: { ok: false, failures: [failure] },
    });
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.canonical.selection).rootIds = ['canonical-a'];
    mutable(input.budget).maxArtifacts = 1;
    mutable(input.budget).maxWallTimeMs = 1_234;
    try {
      const result = expectFailure(
        await produceCandidateRenderSet(
          fake.rasterizer,
          input,
          new AbortController().signal,
        ),
      );
      expect(fake.calls[0]!.timeoutMs).toBe(1_234);
      expect(result.errors).toEqual([
        {
          kind: 'rasterizer-failed',
          stage: 'canonical-root',
          artifactId: 'canonical-root:0000',
          failures: [failure],
        },
      ]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('maps renderer output limit to the remaining aggregate byte budget', async () => {
    const fake = fakeRasterizer({
      failAt: 0,
      failure: {
        ok: false,
        failures: [
          {
            kind: 'resource-limit',
            limit: 'output-bytes',
            actual: 9,
            maximum: 8,
          },
        ],
      },
    });
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.canonical.selection).rootIds = ['canonical-a'];
    mutable(input.canonical.viewport).maxOutputBytes = 100;
    mutable(input.budget).maxArtifacts = 1;
    mutable(input.budget).maxOutputBytes = 8;
    const result = expectFailure(
      await produceCandidateRenderSet(
        fake.rasterizer,
        input,
        new AbortController().signal,
      ),
    );
    expect(result.errors[0]).toEqual({
      kind: 'budget-exceeded',
      limit: 'output-bytes',
      actual: 9,
      maximum: 8,
    });
  });

  it('keeps an output-byte resource limit with a mismatched maximum as rasterizer failure', async () => {
    const failure = {
      kind: 'resource-limit' as const,
      limit: 'output-bytes' as const,
      actual: 9,
      maximum: 7,
    };
    const fake = fakeRasterizer({
      failAt: 0,
      failure: { ok: false, failures: [failure] },
    });
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.canonical.selection).rootIds = ['canonical-a'];
    mutable(input.canonical.viewport).maxOutputBytes = 100;
    mutable(input.budget).maxArtifacts = 1;
    mutable(input.budget).maxOutputBytes = 8;

    const result = expectFailure(
      await produceCandidateRenderSet(
        fake.rasterizer,
        input,
        new AbortController().signal,
      ),
    );

    expect(fake.calls[0]!.viewport.maxOutputBytes).toBe(8);
    expect(result.errors).toEqual([
      {
        kind: 'rasterizer-failed',
        stage: 'canonical-root',
        artifactId: 'canonical-root:0000',
        failures: [failure],
      },
    ]);
  });

  it('keeps a correlated below-limit output-byte resource limit as rasterizer failure', async () => {
    const failure = {
      kind: 'resource-limit' as const,
      limit: 'output-bytes' as const,
      actual: 1,
      maximum: 8,
    };
    const fake = fakeRasterizer({
      failAt: 0,
      failure: { ok: false, failures: [failure] },
    });
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.canonical.selection).rootIds = ['canonical-a'];
    mutable(input.canonical.viewport).maxOutputBytes = 100;
    mutable(input.budget).maxArtifacts = 1;
    mutable(input.budget).maxOutputBytes = 8;

    const result = expectFailure(
      await produceCandidateRenderSet(
        fake.rasterizer,
        input,
        new AbortController().signal,
      ),
    );

    expect(fake.calls[0]!.viewport.maxOutputBytes).toBe(8);
    expect(result.errors).toEqual([
      {
        kind: 'rasterizer-failed',
        stage: 'canonical-root',
        artifactId: 'canonical-root:0000',
        failures: [failure],
      },
    ]);
  });

  it('maps an unreportable aggregate output-byte sum to a synthetic internal failure', async () => {
    const fake = fakeRasterizer({
      byteLengths: [1],
      failAt: 1,
      failure: {
        ok: false,
        failures: [
          {
            kind: 'resource-limit',
            limit: 'output-bytes',
            actual: Number.MAX_SAFE_INTEGER,
            maximum: 6,
          },
        ],
      },
    });
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.canonical.viewport).maxOutputBytes = 7;
    mutable(input.budget).maxArtifacts = 2;
    mutable(input.budget).maxOutputBytes = 7;

    const result = expectFailure(
      await produceCandidateRenderSet(
        fake.rasterizer,
        input,
        new AbortController().signal,
      ),
    );

    expect(fake.calls).toHaveLength(2);
    expect(result.errors).toEqual([
      {
        kind: 'rasterizer-failed',
        stage: 'canonical-root',
        artifactId: 'canonical-root:0001',
        failures: [
          {
            kind: 'operation-failed',
            operation: 'export-root',
            code: 'internal-error',
            rootId: null,
            message:
              'Renderer output-byte evidence cannot be aggregated safely',
          },
        ],
      },
    ]);
  });

  it.each([
    [
      'canonical preflight',
      [0, 0, 10],
      request({ variants: [], contextual: null, contactSheet: false }),
    ],
    [
      'late variant preflight',
      [0, 0, 0, 0, 0, 10],
      request({ contextual: null, contactSheet: false }),
    ],
  ])(
    'applies the one deadline to %s with zero host work',
    async (_label, ticks, input) => {
      mutable(input.canonical.selection).rootIds = ['canonical-a'];
      mutable(input.budget).maxArtifacts = input.variants.length + 1;
      mutable(input.budget).maxWallTimeMs = 10;
      const readings = [...ticks];
      vi.spyOn(performance, 'now').mockImplementation(
        () => readings.shift() ?? 10,
      );
      const fake = fakeRasterizer();
      try {
        const result = expectFailure(
          await produceCandidateRenderSet(
            fake.rasterizer,
            input,
            new AbortController().signal,
          ),
        );
        expect(result.errors[0]).toMatchObject({
          kind: 'budget-exceeded',
          limit: 'wall-time',
        });
        expect(fake.calls).toHaveLength(0);
      } finally {
        vi.restoreAllMocks();
      }
    },
  );

  it('checks the deadline after prepared-plan admission and starts no later preflight', async () => {
    let now = 0;
    let preflightCount = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    preflightControl.implementation = (input, delegate) => {
      preflightCount += 1;
      const result = delegate(input) as ReturnType<
        typeof preflightSceneRasterizerRequest
      >;
      if (!result.ok) return result;
      const dummyResource = {
        id: 'clock-resource',
        family: 'Clock Resource',
        weight: 400,
        style: 'normal',
        contentHash: `sha256:${'0'.repeat(64)}`,
        bytes: {
          get length() {
            now = 10;
            return 0;
          },
        } as readonly number[],
      };
      return {
        ok: true,
        value: {
          ...result.value,
          resources: {
            ...result.value.resources,
            fonts: [dummyResource],
          },
        },
      } as ReturnType<typeof preflightSceneRasterizerRequest>;
    };
    const input = request({ contextual: null, contactSheet: false });
    mutable(input.canonical.selection).rootIds = ['canonical-a'];
    mutable(input.budget).maxArtifacts = 3;
    mutable(input.budget).maxWallTimeMs = 10;
    const fake = fakeRasterizer();
    try {
      const result = expectFailure(
        await produceCandidateRenderSet(
          fake.rasterizer,
          input,
          new AbortController().signal,
        ),
      );
      expect(result.errors[0]).toMatchObject({
        kind: 'budget-exceeded',
        limit: 'wall-time',
      });
      expect(preflightCount).toBe(1);
      expect(fake.calls).toHaveLength(0);
    } finally {
      preflightControl.implementation = undefined;
      vi.restoreAllMocks();
    }
  });

  it.each([
    ['exact deadline', 10, false],
    ['last instant before deadline', 9.5, true],
  ])(
    'treats the %s publication boundary deterministically',
    async (_label, finalTick, succeeds) => {
      // The clock reads 0 until the artifact is rendered, then `finalTick` for
      // every read up to publication. Counting reads would pin how often the
      // producer looks at the clock, which 61b329378 changed.
      let rendered = false;
      vi.spyOn(performance, 'now').mockImplementation(() =>
        rendered ? finalTick : 0,
      );
      const input = request({
        variants: [],
        contextual: null,
        contactSheet: false,
      });
      mutable(input.canonical.selection).rootIds = ['canonical-a'];
      mutable(input.budget).maxArtifacts = 1;
      mutable(input.budget).maxWallTimeMs = 10;
      try {
        const result = await produceCandidateRenderSet(
          fakeRasterizer({
            onCall: () => {
              rendered = true;
            },
          }).rasterizer,
          input,
          new AbortController().signal,
        );
        expect(result.ok).toBe(succeeds);
        if (!succeeds) {
          expect(expectFailure(result).errors[0]).toMatchObject({
            kind: 'budget-exceeded',
            limit: 'wall-time',
          });
        }
      } finally {
        vi.restoreAllMocks();
      }
    },
  );

  it('uses one monotonic wall budget and decreasing timeout values', async () => {
    const ticks = [
      100, 100, 101, 101, 102, 102, 103, 103, 104, 104, 105, 105, 106, 106, 107,
      107, 108, 108, 109, 109, 110, 110, 111, 111, 112, 112, 113, 113, 114, 114,
      115, 115, 116, 116, 117, 117, 118, 118, 119, 119, 120, 120, 121, 121, 122,
      122, 123, 123, 124, 124, 125, 125,
    ];
    let last = ticks.at(-1)!;
    vi.spyOn(performance, 'now').mockImplementation(
      () => ticks.shift() ?? ++last,
    );
    const fake = fakeRasterizer();
    const input = request();
    mutable(input.budget).maxWallTimeMs = 1_000;
    const result = await produceCandidateRenderSet(
      fake.rasterizer,
      input,
      new AbortController().signal,
    );
    vi.restoreAllMocks();
    expect(result.ok).toBe(true);
    const timeouts = fake.calls.map((call) => call.timeoutMs!);
    expect(
      timeouts.every(
        (value, index) => index === 0 || value <= timeouts[index - 1]!,
      ),
    ).toBe(true);
    expect(timeouts.every((value) => value < 1_000)).toBe(true);
  });

  it('maps backward and non-finite monotonic clock readings to typed internal failures', async () => {
    for (const ticks of [
      [10, 9],
      [10, Number.NaN],
    ]) {
      const readings = [...ticks];
      vi.spyOn(performance, 'now').mockImplementation(
        () => readings.shift() ?? ticks.at(-1)!,
      );
      const fake = fakeRasterizer();
      const result = expectFailure(
        await produceCandidateRenderSet(
          fake.rasterizer,
          request(),
          new AbortController().signal,
        ),
      );
      vi.restoreAllMocks();
      expect(result.errors[0]).toMatchObject({
        kind: 'rasterizer-failed',
        failures: [{ kind: 'operation-failed', code: 'internal-error' }],
      });
      expect(fake.calls).toHaveLength(0);
    }
  });

  it('accepts a genuine AbortSignal from a distinct jsdom realm', async () => {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('<!doctype html><iframe></iframe>');
    type WindowWithAbortGlobals = Window &
      Pick<
        typeof globalThis,
        'AbortController' | 'AbortSignal' | 'EventTarget'
      >;
    const outerWindow = dom.window as unknown as WindowWithAbortGlobals;
    const foreignWindow = outerWindow.document.querySelector('iframe')!
      .contentWindow as unknown as WindowWithAbortGlobals;
    const originalGlobals = {
      AbortSignal: Object.getOwnPropertyDescriptor(globalThis, 'AbortSignal')!,
      AbortController: Object.getOwnPropertyDescriptor(
        globalThis,
        'AbortController',
      )!,
      EventTarget: Object.getOwnPropertyDescriptor(globalThis, 'EventTarget')!,
    };
    try {
      expect(outerWindow.AbortSignal).not.toBe(globalThis.AbortSignal);
      expect(outerWindow.EventTarget).not.toBe(globalThis.EventTarget);
      expect(foreignWindow.AbortSignal).not.toBe(outerWindow.AbortSignal);
      expect(foreignWindow.EventTarget).not.toBe(outerWindow.EventTarget);
      Object.defineProperties(globalThis, {
        AbortSignal: {
          configurable: true,
          writable: true,
          value: outerWindow.AbortSignal,
        },
        AbortController: {
          configurable: true,
          writable: true,
          value: outerWindow.AbortController,
        },
        EventTarget: {
          configurable: true,
          writable: true,
          value: outerWindow.EventTarget,
        },
      });
      vi.resetModules();
      const [
        { produceCandidateRenderSet: produceFreshRenderSet },
        freshRenderer,
      ] = await Promise.all([
        import('../../../src/features/e2e-fixtures/candidate-render/produceCandidateRenderSet'),
        vi.importActual<typeof import('@repo/renderer')>('@repo/renderer'),
      ]);
      preflightControl.implementation = (input) =>
        freshRenderer.preflightSceneRasterizerRequest(input);
      expect(foreignWindow.AbortSignal).not.toBe(globalThis.AbortSignal);
      expect(foreignWindow.EventTarget).not.toBe(globalThis.EventTarget);
      const rasterizer: Pick<SceneRasterizerV1, 'rasterize'> = {
        async rasterize(input) {
          const prepared = freshRenderer.preflightSceneRasterizerRequest(input);
          if (!prepared.ok) return { ok: false, failures: [prepared.error] };
          const pngBytes = new Uint8Array([1]);
          return {
            ok: true,
            artifact: {
              sourceSnapshotHash: prepared.value.snapshotHash,
              rootIds: [...prepared.value.selection.rootIds],
              pngBytes,
              sha256: `sha256:${sha256Bytes(pngBytes)}`,
              width: 1,
              height: 1,
              renderer: RENDERER,
              diagnostics: [],
              degradations: [],
            },
          };
        },
      };
      const foreignSignal = new foreignWindow.AbortController()
        .signal as unknown as AbortSignal;
      const input = request({
        variants: [],
        contextual: null,
        contactSheet: false,
      });
      mutable(input.canonical.selection).rootIds = ['canonical-a'];
      mutable(input.budget).maxArtifacts = 1;

      const result = await produceFreshRenderSet(
        rasterizer,
        input,
        foreignSignal,
      );

      expect(result.ok).toBe(true);
      if (result.ok) expect(result.artifacts).toHaveLength(1);
    } finally {
      preflightControl.implementation = undefined;
      Object.defineProperties(globalThis, originalGlobals);
      vi.resetModules();
      outerWindow.close();
    }
  });

  it('admits a variantId of exactly 256 UTF-16 code units', async () => {
    const exactVariantId = 'x'.repeat(256);
    const base = request({ contextual: null, contactSheet: false });
    const input = request({
      variants: [{ ...base.variants[0]!, variantId: exactVariantId }],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.canonical.selection).rootIds = ['canonical-a'];
    mutable(input.budget).maxArtifacts = 2;

    const result = await produceCandidateRenderSet(
      boundaryRasterizer(),
      input,
      new AbortController().signal,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.artifacts[1]).toMatchObject({
      artifactKind: 'responsive-variant',
      variantId: exactVariantId,
    });
  });

  it('rejects a proxied Uint8Array PNG as a typed dependency failure', async () => {
    const fake = fakeRasterizer({
      mutateArtifact(artifact) {
        const proxiedBytes = new Proxy(artifact.pngBytes, {
          get(target, property) {
            if (property === Symbol.iterator) return undefined;
            return Reflect.get(target, property, target);
          },
        });
        return { ...artifact, pngBytes: proxiedBytes };
      },
    });
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.canonical.selection).rootIds = ['canonical-a'];
    mutable(input.budget).maxArtifacts = 1;

    const result = expectFailure(
      await produceCandidateRenderSet(
        fake.rasterizer,
        input,
        new AbortController().signal,
      ),
    );

    expect(result.errors[0]).toMatchObject({
      kind: 'rasterizer-failed',
      failures: [{ kind: 'operation-failed', code: 'internal-error' }],
    });
  });

  it.each([
    'subclassed failure array',
    'accessor failure array',
    'subclassed diagnostic array',
    'accessor degradation array',
  ] as const)('rejects hostile dependency result arrays: %s', async (kind) => {
    let unsafeEntryReads = 0;
    let rasterizer: Pick<SceneRasterizerV1, 'rasterize'>;
    if (kind === 'subclassed failure array') {
      class FailureArray extends Array<unknown> {}
      const failures = new FailureArray();
      failures.push({ kind: 'missing-font', resourceId: 'font-subclass' });
      rasterizer = {
        rasterize: async () => ({ ok: false, failures }) as never,
      };
    } else if (kind === 'accessor failure array') {
      const failure = { kind: 'missing-font', resourceId: 'font-accessor' };
      const failures = [failure];
      Object.defineProperty(failures, '0', {
        configurable: true,
        enumerable: true,
        get() {
          unsafeEntryReads += 1;
          return failure;
        },
      });
      rasterizer = {
        rasterize: async () => ({ ok: false, failures }) as never,
      };
    } else {
      rasterizer = fakeRasterizer({
        mutateArtifact(artifact) {
          if (kind === 'subclassed diagnostic array') {
            class DiagnosticArray extends Array<unknown> {}
            const diagnostics = new DiagnosticArray();
            diagnostics.push(artifact.diagnostics[0]!);
            return { ...artifact, diagnostics };
          }
          const degradation = artifact.degradations[0]!;
          const degradations = [degradation];
          Object.defineProperty(degradations, '0', {
            configurable: true,
            enumerable: true,
            get() {
              unsafeEntryReads += 1;
              return degradation;
            },
          });
          return { ...artifact, degradations };
        },
      }).rasterizer;
    }
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.canonical.selection).rootIds = ['canonical-a'];
    mutable(input.budget).maxArtifacts = 1;

    const result = expectFailure(
      await produceCandidateRenderSet(
        rasterizer,
        input,
        new AbortController().signal,
      ),
    );

    expect(result.errors[0]).toMatchObject({
      kind: 'rasterizer-failed',
      failures: [{ kind: 'operation-failed', code: 'internal-error' }],
    });
    expect(unsafeEntryReads).toBe(0);
  });

  it('owns successful dependency metadata after resolution', async () => {
    const dependencyRootIds = ['canonical-a'];
    const dependencyRenderer = {
      rendererId: 'render-core',
      buildId: 'ownership-build',
      backend: 'ownership-backend',
      colorProfile: 'srgb',
    };
    const dependencyDiagnostic = {
      kind: 'lossy-rendering' as const,
      feature: 'owned-feature',
      nodeId: null,
    };
    const dependencyDiagnostics = [dependencyDiagnostic];
    const dependencyDegradation = {
      kind: 'undecodable-image' as const,
      resourceId: 'owned-image',
      reason: 'owned-reason',
    };
    const dependencyDegradations = [dependencyDegradation];
    const rasterizer: Pick<SceneRasterizerV1, 'rasterize'> = {
      async rasterize(input) {
        const prepared = preflightSceneRasterizerRequest(input);
        if (!prepared.ok) return { ok: false, failures: [prepared.error] };
        const pngBytes = new Uint8Array([1, 2, 3]);
        return {
          ok: true,
          artifact: {
            sourceSnapshotHash: prepared.value.snapshotHash,
            rootIds: dependencyRootIds,
            pngBytes,
            sha256: `sha256:${sha256Bytes(pngBytes)}`,
            width: 1,
            height: 1,
            renderer: dependencyRenderer,
            diagnostics: dependencyDiagnostics,
            degradations: dependencyDegradations,
          },
        };
      },
    };
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.canonical.selection).rootIds = ['canonical-a'];
    mutable(input.budget).maxArtifacts = 1;

    const result = await produceCandidateRenderSet(
      rasterizer,
      input,
      new AbortController().signal,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const artifact = result.artifacts[0]!;
    const stableMetadata = JSON.stringify({
      rootIds: artifact.rootIds,
      renderer: artifact.renderer,
      diagnostics: artifact.diagnostics,
      degradations: artifact.degradations,
    });

    dependencyRootIds[0] = 'mutated-root';
    dependencyRenderer.buildId = 'mutated-build';
    dependencyDiagnostic.feature = 'mutated-feature';
    dependencyDiagnostics.push({
      ...dependencyDiagnostic,
      feature: 'pushed-feature',
    });
    dependencyDegradation.reason = 'mutated-reason';
    dependencyDegradations.push({
      ...dependencyDegradation,
      resourceId: 'pushed-image',
    });

    expect(
      JSON.stringify({
        rootIds: artifact.rootIds,
        renderer: artifact.renderer,
        diagnostics: artifact.diagnostics,
        degradations: artifact.degradations,
      }),
    ).toBe(stableMetadata);
    expect(artifact.rootIds).not.toBe(dependencyRootIds);
    expect(artifact.renderer).not.toBe(dependencyRenderer);
    expect(artifact.diagnostics).not.toBe(dependencyDiagnostics);
    expect(artifact.diagnostics[0]).not.toBe(dependencyDiagnostic);
    expect(artifact.degradations).not.toBe(dependencyDegradations);
    expect(artifact.degradations[0]).not.toBe(dependencyDegradation);
    expect(Object.isFrozen(artifact.rootIds)).toBe(true);
    expect(Object.isFrozen(artifact.renderer)).toBe(true);
    expect(Object.isFrozen(artifact.diagnostics)).toBe(true);
    expect(Object.isFrozen(artifact.diagnostics[0])).toBe(true);
    expect(Object.isFrozen(artifact.degradations)).toBe(true);
    expect(Object.isFrozen(artifact.degradations[0])).toBe(true);
  });

  it('owns dependency failure containers after resolution', async () => {
    const dependencyFailure = {
      kind: 'missing-font' as const,
      resourceId: 'owned-font',
    };
    const dependencyFailures = [dependencyFailure];
    const rasterizer = {
      rasterize: async () => ({ ok: false, failures: dependencyFailures }),
    } satisfies Pick<SceneRasterizerV1, 'rasterize'>;
    const input = request({
      variants: [],
      contextual: null,
      contactSheet: false,
    });
    mutable(input.canonical.selection).rootIds = ['canonical-a'];
    mutable(input.budget).maxArtifacts = 1;

    const result = expectFailure(
      await produceCandidateRenderSet(
        rasterizer,
        input,
        new AbortController().signal,
      ),
    );
    const stableErrors = JSON.stringify(result.errors);

    dependencyFailure.resourceId = 'mutated-font';
    dependencyFailures.push({
      kind: 'missing-font',
      resourceId: 'pushed-font',
    });

    expect(JSON.stringify(result.errors)).toBe(stableErrors);
    expect(result.errors[0]).toMatchObject({
      kind: 'rasterizer-failed',
      failures: [{ kind: 'missing-font', resourceId: 'owned-font' }],
    });
    if (result.errors[0]?.kind !== 'rasterizer-failed') return;
    expect(result.errors[0].failures).not.toBe(dependencyFailures);
    expect(result.errors[0].failures[0]).not.toBe(dependencyFailure);
    expect(Object.isFrozen(result.errors[0].failures)).toBe(true);
    expect(Object.isFrozen(result.errors[0].failures[0])).toBe(true);
  });
});
