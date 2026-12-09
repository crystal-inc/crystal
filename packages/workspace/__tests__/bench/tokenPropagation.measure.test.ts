import { performance } from 'node:perf_hooks';

import { createNode } from '@repo/engine/nodes';
import { parseTokenId, type TokenSet } from '@repo/engine/tokens';
import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import type { WorkspaceMutationContext } from '../../src/mutations';
import {
  captureValueSourceResolutions,
  propagateAllValueSources,
  propagateChangedValueSources,
} from '../../src/operations/values/propagateValueSources';

const ENABLED = process.env.CRYSTAL_MEASURE_TOKEN_PROPAGATION === '1';
const CONSUMERS = 10_000;
const TOKENS = 200;
const RUNS = 5;

function numberSet(id: string, count: number, offset: number): TokenSet {
  return {
    id,
    name: id,
    tokens: Object.fromEntries(
      Array.from({ length: count }, (_, index) => {
        const tokenId = parseTokenId(`${id}-${index}`);
        return [
          tokenId,
          {
            id: tokenId,
            setId: id,
            path: `${id}.${index}`,
            name: `${index}`,
            type: 'number',
            value: { type: 'number', source: String(index + offset) },
          },
        ];
      }),
    ),
  } as TokenSet;
}

async function largeDoc() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `token-propagation-${Math.random()}`,
  });
  doc.tokenStore.addSet(numberSet('space', TOKENS, 1));
  doc.tokenStore.addSet(numberSet('extra', 2, 1000));
  const graph = doc.getPages()[0]!.sceneGraph;
  graph.batchUpdate(() => {
    for (let index = 0; index < CONSUMERS; index++) {
      const source = index < 50 ? '{extra.0}' : `{space.${index % TOKENS}}`;
      graph.addNode(
        createNode('rect', {
          id: `n${index}`,
          name: `n${index}`,
          transform: { x: index, y: 0, width: 1, height: 1 },
          valueSources: { sources: { 'transform:width': { source } } },
        } as never),
      );
    }
  });
  await run(doc, (mutation) => propagateAllValueSources(doc, mutation));
  return doc;
}

async function run<T>(
  doc: Awaited<ReturnType<typeof WorkspaceTesting.open>>,
  fn: (mutation: WorkspaceMutationContext) => T,
): Promise<T> {
  const result = await new WorkspaceActionRunner(doc).run('measure', fn);
  if (!result.ok) throw result.error.cause;
  return result.value;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

describe.runIf(ENABLED)('token propagation cost', () => {
  it('measures scoped and full propagation over 10k consumers', async () => {
    const doc = await largeDoc();
    const report: Record<string, { ms: number; resolved: number }> = {};
    const measure = async (
      name: string,
      fn: (mutation: WorkspaceMutationContext) => readonly unknown[],
    ) => {
      const times: number[] = [];
      let resolved = 0;
      for (let attempt = 0; attempt < RUNS; attempt++) {
        await run(doc, (mutation) => {
          const startedAt = performance.now();
          resolved = fn(mutation).length;
          times.push(performance.now() - startedAt);
        });
      }
      report[name] = { ms: median(times), resolved };
    };

    doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
    for (const [id, extra] of [
      ['light', 'enabled'],
      ['dark', 'reference-only'],
    ] as const) {
      doc.tokenThemeStore.createTokenTheme({
        id,
        name: id,
        groupId: 'scheme',
        sets: [
          { setId: 'space', status: 'enabled' },
          { setId: 'extra', status: extra },
        ],
      });
    }
    doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
    let theme: 'light' | 'dark' = 'dark';
    await measure(
      'switch theme changing a 2-token set (context)',
      (mutation) => {
        const before = captureValueSourceResolutions(doc);
        mutation.tokens().setActiveTokenTheme('scheme', theme);
        theme = theme === 'light' ? 'dark' : 'light';
        return propagateChangedValueSources(doc, mutation, before);
      },
    );
    let status: 'enabled' | 'reference-only' = 'reference-only';
    await measure('set status of a 2-token set (context)', (mutation) => {
      const before = captureValueSourceResolutions(doc);
      mutation.tokens().setTokenSetStatus('extra', status);
      status = status === 'enabled' ? 'reference-only' : 'enabled';
      return propagateChangedValueSources(doc, mutation, before);
    });
    let flip = false;
    await measure('reorder sets (context)', (mutation) => {
      const before = captureValueSourceResolutions(doc);
      flip = !flip;
      mutation
        .tokens()
        .reorderSets(flip ? ['extra', 'space'] : ['space', 'extra']);
      return propagateChangedValueSources(doc, mutation, before);
    });
    await measure('reorder sets (all)', (mutation) => {
      flip = !flip;
      mutation
        .tokens()
        .reorderSets(flip ? ['extra', 'space'] : ['space', 'extra']);
      return propagateAllValueSources(doc, mutation);
    });
    console.log(`TOKEN_PROPAGATION_RESULT ${JSON.stringify(report)}`);
    expect(Object.keys(report).length).toBeGreaterThan(0);
    await doc.destroy();
  }, 600_000);
});
