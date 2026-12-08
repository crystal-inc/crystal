import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createTestNode as createNode } from '@repo/engine/testing';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  preflightSceneRasterizerRequest,
  type CanonicalMaterializationForRenderV1,
  type SceneRasterizerRequestV1,
  type SceneRasterizerV1,
} from '@repo/renderer';
import { sha256Bytes } from '@repo/shared';
import type { CandidateRenderSetRequestV1 } from '../../../../src/features/e2e-fixtures/candidate-render/contracts';
import { produceCandidateRenderSet } from '../../../../src/features/e2e-fixtures/candidate-render/produceCandidateRenderSet';

const planArbitrary = fc.record({
  canonicalRoots: fc.integer({ min: 1, max: 4 }),
  contactSheet: fc.boolean(),
  variants: fc.integer({ min: 0, max: 3 }),
  contextual: fc.boolean(),
  byteSizes: fc.array(fc.integer({ min: 2, max: 16 }), {
    minLength: 9,
    maxLength: 9,
  }),
  event: fc.constantFrom(
    'success' as const,
    'failure' as const,
    'abort' as const,
    'budget' as const,
  ),
  eventIndex: fc.integer({ min: 0, max: 8 }),
  clockDeltas: fc.array(fc.integer({ min: 0, max: 2 }), {
    minLength: 64,
    maxLength: 64,
  }),
});

function materialization(
  rootIds: readonly string[],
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
    resources: createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    }),
    snapshotHash: hashNativeSceneSnapshot(snapshot),
  };
}

function viewport(maxOutputBytes: number) {
  return {
    scale: 1,
    width: 64,
    height: 64,
    contentsOnly: true,
    background: { kind: 'transparent' as const },
    maxOutputBytes,
  };
}

describe('produceCandidateRenderSet invariants', () => {
  it('keeps the deterministic call prefix, all-or-nothing publication, budgets, ownership, and cleanup', async () => {
    await fc.assert(
      fc.asyncProperty(planArbitrary, async (sample) => {
        let monotonicNow = 0;
        let clockIndex = 0;
        const clockSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
          monotonicNow += sample.clockDeltas[clockIndex++] ?? 0;
          return monotonicNow;
        });
        try {
          const canonicalIds = Array.from(
            { length: sample.canonicalRoots },
            (_, index) => `c-${index}`,
          );
          const variants = Array.from(
            { length: sample.variants },
            (_, index) => ({
              variantId: `v-${index}`,
              materialization: materialization([
                `v-${index}-a`,
                `v-${index}-b`,
              ]),
              selection: { rootIds: [`v-${index}-b`, `v-${index}-a`] },
              viewport: viewport(1_024),
            }),
          );
          const contextual = sample.contextual
            ? {
                materialization: materialization(['ctx-n', 'ctx-c']),
                candidateRootIds: ['ctx-c'],
                neighbourRootIds: ['ctx-n'],
                viewport: viewport(1_024),
              }
            : null;
          const expectedSelections = [
            ...canonicalIds.map((id) => [id]),
            ...(sample.contactSheet ? [[...canonicalIds]] : []),
            ...variants.map((variant) => [...variant.selection.rootIds]),
            ...(contextual ? [['ctx-n', 'ctx-c']] : []),
          ];
          const plannedCount = expectedSelections.length;
          const selectedEvent = sample.eventIndex % plannedCount;
          const selectedSizes = sample.byteSizes.slice(0, plannedCount);
          const normalBudget = selectedSizes.reduce(
            (total, value) => total + value,
            0,
          );
          const budget =
            sample.event === 'budget'
              ? Math.max(
                  1,
                  selectedSizes
                    .slice(0, selectedEvent + 1)
                    .reduce((total, value) => total + value, 0) - 1,
                )
              : normalBudget;
          const input: CandidateRenderSetRequestV1 = {
            canonical: {
              materialization: materialization(canonicalIds),
              selection: { rootIds: [...canonicalIds] },
              viewport: viewport(1_024),
            },
            variants,
            contextual,
            contactSheet: sample.contactSheet,
            budget: {
              maxArtifacts: plannedCount,
              maxOutputBytes: budget,
              maxWallTimeMs: 30_000,
            },
          };
          const calls: SceneRasterizerRequestV1[] = [];
          const dependencyBytes: Uint8Array[] = [];
          let active = 0;
          let listeners = 0;
          let timers = 0;
          const controller = new AbortController();
          const rasterizer: Pick<SceneRasterizerV1, 'rasterize'> = {
            async rasterize(raw) {
              const prepared = preflightSceneRasterizerRequest(raw);
              if (!prepared.ok)
                return { ok: false, failures: [prepared.error] };
              const index = calls.length;
              calls.push(raw as SceneRasterizerRequestV1);
              active += 1;
              listeners += 1;
              timers += 1;
              const listener = () => undefined;
              controller.signal.addEventListener('abort', listener);
              const timer = setTimeout(() => undefined, 60_000);
              try {
                if (index === 0) {
                  (input.canonical.selection.rootIds as string[]).reverse();
                  for (const variant of input.variants) {
                    (variant.selection.rootIds as string[]).reverse();
                  }
                  if (input.contextual) {
                    (input.contextual.candidateRootIds as string[]).reverse();
                    (input.contextual.neighbourRootIds as string[]).reverse();
                  }
                }
                if (sample.event === 'abort' && index === selectedEvent) {
                  controller.abort();
                  return {
                    ok: false,
                    failures: [
                      { kind: 'cancelled', message: 'property abort' },
                    ],
                  };
                }
                if (sample.event === 'failure' && index === selectedEvent) {
                  return {
                    ok: false,
                    failures: [
                      {
                        kind: 'operation-failed',
                        operation: 'encode-png',
                        code: 'png-encode-failed',
                        rootId: prepared.value.selection.rootIds[0] ?? null,
                        message: 'property failure',
                      },
                    ],
                  };
                }
                const pngBytes = new Uint8Array(selectedSizes[index]!).fill(
                  index + 1,
                );
                dependencyBytes.push(pngBytes);
                return {
                  ok: true,
                  artifact: {
                    sourceSnapshotHash: prepared.value.snapshotHash,
                    rootIds: [...prepared.value.selection.rootIds],
                    pngBytes,
                    sha256: `sha256:${sha256Bytes(pngBytes)}`,
                    width: 1,
                    height: 1,
                    renderer: {
                      rendererId: 'render-core',
                      buildId: 'property',
                      backend: 'fake',
                      colorProfile: 'srgb',
                    },
                    diagnostics: [],
                    degradations: [],
                  },
                };
              } finally {
                clearTimeout(timer);
                controller.signal.removeEventListener('abort', listener);
                timers -= 1;
                listeners -= 1;
                active -= 1;
              }
            },
          };

          const result = await produceCandidateRenderSet(
            rasterizer,
            input,
            controller.signal,
          );
          const expectedSuccess = sample.event === 'success';
          expect(result.ok).toBe(expectedSuccess);
          expect(active).toBe(0);
          expect(listeners).toBe(0);
          expect(timers).toBe(0);
          const expectedStarted = expectedSuccess
            ? plannedCount
            : Math.min(plannedCount, selectedEvent + 1);
          expect(calls).toHaveLength(expectedStarted);
          expect(calls.map((call) => call.selection?.rootIds)).toEqual(
            expectedSelections.slice(0, expectedStarted),
          );
          expect(
            calls.every(
              (call, index) =>
                index === 0 ||
                call.viewport.maxOutputBytes <=
                  calls[index - 1]!.viewport.maxOutputBytes,
            ),
          ).toBe(true);
          if (result.ok) {
            expect(result.artifacts).toHaveLength(plannedCount);
            expect(
              result.artifacts.map((artifact) => artifact.rootIds),
            ).toEqual(expectedSelections);
            expect(
              result.artifacts.reduce(
                (total, artifact) => total + artifact.pngBytes.length,
                0,
              ),
            ).toBeLessThanOrEqual(budget);
            expect(
              new Set(result.artifacts.map((artifact) => artifact.pngBytes))
                .size,
            ).toBe(plannedCount);
            for (const [index, artifact] of result.artifacts.entries()) {
              expect(artifact.pngBytes).not.toBe(dependencyBytes[index]);
              expect(artifact.sha256).toBe(
                `sha256:${sha256Bytes(artifact.pngBytes)}`,
              );
            }
            expect(Object.isFrozen(result.artifacts)).toBe(true);
          } else {
            expect(
              Object.prototype.hasOwnProperty.call(result, 'artifacts'),
            ).toBe(false);
          }
        } finally {
          clockSpy.mockRestore();
        }
      }),
      { numRuns: 120 },
    );
  });

  it('replays equal owned inputs deterministically without container aliases', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          canonicalRoots: fc.integer({ min: 1, max: 3 }),
          variants: fc.integer({ min: 0, max: 2 }),
          contactSheet: fc.boolean(),
          contextual: fc.boolean(),
          byteSalt: fc.integer({ min: 1, max: 200 }),
        }),
        async (sample) => {
          const makeInput = (): CandidateRenderSetRequestV1 => {
            const canonicalIds = Array.from(
              { length: sample.canonicalRoots },
              (_, index) => `det-c-${index}`,
            );
            const variants = Array.from(
              { length: sample.variants },
              (_, index) => ({
                variantId: `det-v-${index}`,
                materialization: materialization([`det-v-root-${index}`]),
                selection: { rootIds: [`det-v-root-${index}`] },
                viewport: viewport(1_024),
              }),
            );
            const contextual = sample.contextual
              ? {
                  materialization: materialization([
                    'det-neighbour',
                    'det-candidate',
                  ]),
                  candidateRootIds: ['det-candidate'],
                  neighbourRootIds: ['det-neighbour'],
                  viewport: viewport(1_024),
                }
              : null;
            const planned =
              canonicalIds.length +
              (sample.contactSheet ? 1 : 0) +
              variants.length +
              (contextual ? 1 : 0);
            return {
              canonical: {
                materialization: materialization(canonicalIds),
                selection: { rootIds: canonicalIds },
                viewport: viewport(1_024),
              },
              variants,
              contextual,
              contactSheet: sample.contactSheet,
              budget: {
                maxArtifacts: planned,
                maxOutputBytes: planned * 4,
                maxWallTimeMs: 30_000,
              },
            };
          };
          const makeRasterizer = (): Pick<SceneRasterizerV1, 'rasterize'> => {
            let index = 0;
            return {
              async rasterize(raw) {
                const prepared = preflightSceneRasterizerRequest(raw);
                if (!prepared.ok)
                  return { ok: false, failures: [prepared.error] };
                const pngBytes = new Uint8Array([sample.byteSalt, index + 1]);
                index += 1;
                return {
                  ok: true,
                  artifact: {
                    sourceSnapshotHash: prepared.value.snapshotHash,
                    rootIds: [...prepared.value.selection.rootIds],
                    pngBytes,
                    sha256: `sha256:${sha256Bytes(pngBytes)}`,
                    width: 1,
                    height: 1,
                    renderer: {
                      rendererId: 'render-core',
                      buildId: 'deterministic-property',
                      backend: 'fake',
                      colorProfile: 'srgb',
                    },
                    diagnostics: [],
                    degradations: [],
                  },
                };
              },
            };
          };

          const firstInput = makeInput();
          const firstPromise = produceCandidateRenderSet(
            makeRasterizer(),
            firstInput,
            new AbortController().signal,
          );
          (firstInput.canonical.selection.rootIds as string[]).reverse();
          const first = await firstPromise;
          const second = await produceCandidateRenderSet(
            makeRasterizer(),
            makeInput(),
            new AbortController().signal,
          );
          expect(first.ok).toBe(true);
          expect(second.ok).toBe(true);
          if (!first.ok || !second.ok) return;
          const normalize = (artifacts: typeof first.artifacts) =>
            artifacts.map((artifact) => ({
              ...artifact,
              pngBytes: [...artifact.pngBytes],
            }));
          expect(normalize(first.artifacts)).toEqual(
            normalize(second.artifacts),
          );
          expect(first.artifacts).not.toBe(second.artifacts);
          for (const [index, artifact] of first.artifacts.entries()) {
            expect(artifact).not.toBe(second.artifacts[index]);
            expect(artifact.pngBytes).not.toBe(
              second.artifacts[index]!.pngBytes,
            );
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
