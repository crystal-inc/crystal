import { type ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  compatibleTargetsForToken,
  type BindingTarget,
} from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  useApplyToken,
  type ApplyOptions,
} from '@/features/tokens/shared/hooks/useApplyToken';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { addTestSet } from '../../_tokenTestUtils';

/**
 * "Apply to Fill" names a fill of the first selected layer. Every other layer
 * takes the token on its own fill in that place, or is left as it is.
 */
const TOKEN = { name: 'brand', type: 'color' } as const;

const solid = (referenceId: string) => ({
  referenceId,
  visible: true,
  opacity: 1,
  blendMode: 'normal' as const,
  paint: {
    type: 'solid' as const,
    color: { r: 0.5, g: 0.5, b: 0.5, a: 1 },
  },
});
const layer = (...fills: string[]) =>
  createNode('rect', { fills: { fills: fills.map(solid) } });
/** A solid fill over a gradient, which no colour token can take. */
const overGradient = (fill: string) =>
  createNode('rect', {
    fills: {
      fills: [
        {
          ...solid('gradient'),
          paint: { type: 'linear-gradient' as const, stops: [], angle: 0 },
        },
        solid(fill),
      ],
    },
  });

let doc: WorkspaceDoc | undefined;
let detach: (() => void) | undefined;
afterEach(async () => {
  cleanup();
  clearAllToasts();
  useSelectionStore.getState().clearSelection();
  useActivePageStore.getState().setActivePageId(null);
  detach?.();
  setCurrentDoc(null);
  await doc?.destroy();
  doc = detach = undefined;
});

/** Select `layers` and apply the token to what the menu offers for the first. */
async function applyToFill(
  layers: readonly BaseNode[],
  options: (chosen: BindingTarget) => ApplyOptions,
) {
  doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  detach = attachSceneGraph(graph);
  useActivePageStore.getState().setActivePageId(page.id);
  addTestSet(doc.tokenStore, {
    id: 'tokens',
    name: 'Tokens',
    tokens: {
      brand: { ...TOKEN, value: { type: 'color', source: '#ff0000ff' } },
    },
  });
  await doc.atomic('Add', () => {
    for (const node of layers) graph.addNode(node);
  });
  useSelectionStore
    .getState()
    .setSelection(layers.map(({ id }) => nodeSceneTarget(id)));
  const chosen = compatibleTargetsForToken(
    graph.getNode(layers[0]!.id)!,
    TOKEN.type,
  ).find((target) => target.kind === 'fill')!;
  const opened = doc;
  const { result } = renderHook(() => useApplyToken(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={opened}>{children}</WorkspaceDocProvider>
    ),
  });
  let applied: unknown;
  await act(async () => {
    applied = await result.current(TOKEN, options(chosen));
  });
  return {
    applied,
    /** Per layer, how many of its fills now follow the token. */
    bound: layers.map(({ id }) => {
      const sources = graph.getNode(id)!.components.valueSources?.sources ?? {};
      return Object.keys(sources).length;
    }),
    messages: getToastsSnapshot().map(({ message }) => message),
  };
}

describe.each([
  ['one target', (chosen: BindingTarget) => ({ target: () => chosen })],
  ['several targets', (chosen: BindingTarget) => ({ targets: [chosen] })],
])('a colour token applied to a fill, %s', (_name, options) => {
  it('goes to the fill of every layer and leaves one without a fill alone', async () => {
    const { applied, bound, messages } = await applyToFill(
      [layer('first'), layer('second'), layer()],
      options,
    );

    expect(applied).toMatchObject({ applied: 2, skipped: 1, total: 3 });
    expect(bound).toEqual([1, 1, 0]);
    expect(messages).toEqual(['Applied “brand” to 2 layers']);
  });

  it.each([
    ['first', () => [overGradient('a'), layer('b')]],
    ['last', () => [layer('b'), overGradient('a')]],
  ])(
    'goes to the only solid fill of every layer, the one over a gradient %s',
    async (_order, layers) => {
      const { bound, messages } = await applyToFill(layers(), options);

      expect(bound).toEqual([1, 1]);
      expect(messages).toEqual(['Applied “brand” to 2 layers']);
    },
  );

  it('goes to the first fill only where layers have several', async () => {
    const { applied, bound } = await applyToFill(
      [layer('a', 'b'), layer('c', 'd')],
      options,
    );

    expect(applied).toMatchObject({ applied: 2, skipped: 0, total: 2 });
    expect(bound).toEqual([1, 1]);
  });
});
