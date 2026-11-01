import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import type { EyedropperSample, EyedropperSession } from '@repo/renderer';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderWithDoc } from '../../../_test-utils';
import { addTestSet } from '../../../_tokenTestUtils';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { TokenEditorPopover } from '@/features/tokens/panel/editor/TokenEditorPopover';
import {
  EditorColorPickerPopover,
  RGBA_COLOR_PICKER,
} from '@/features/editor/ui/values/color/EditorColorPickerPopover';
import { publishCurrentCanvasEngine } from '@/features/editor/core/engine/currentCanvasEngine';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';

const platform = vi.hoisted(() => ({ apple: true }));
vi.mock('@/shared/utils/keyboard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/utils/keyboard')>()),
  get isApplePlatform() {
    return platform.apple;
  },
}));

function ShortcutHost() {
  const editor = useToolShortcuts();
  return (
    <>
      <input aria-label='Text field' />
      {editor.target && (
        <TokenEditorPopover
          key={editor.target.key}
          target={editor.target}
          onClose={() => {
            void editor.close();
          }}
          registerFlush={editor.registerFlush}
        />
      )}
    </>
  );
}

function seed(doc: WorkspaceDoc) {
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);
  useActivePageStore.getState().setActivePageId(page.id);
  page.sceneGraph.addNode({
    ...createNode('rect', {
      fills: {
        fills: [
          {
            referenceId: 'primary',
            paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.4 } },
            opacity: 0.6,
            visible: true,
          },
        ],
      },
    }),
    id: 'selected',
  });
  page.sceneGraph.addNode({ ...createNode('rect'), id: 'source' });
  useSelectionStore.getState().setSelection([nodeSceneTarget('selected')]);
}

function sampler() {
  let session!: EyedropperSession;
  const start = vi.fn((next: EyedropperSession) => {
    session = next;
    return () => session.onCancel();
  });
  publishCurrentCanvasEngine({
    id: 'sampling',
    beginReset: async () => {},
    endReset: () => {},
    resync: () => {},
    settleApplied: async () => true,
    eyedropper: { start, cancel: () => session?.onCancel() },
  });
  return {
    start,
    pick: (sample: EyedropperSample) =>
      act(() => session.onPick(sample.color, sample)),
  };
}

const green = { r: 0, g: 1, b: 0, a: 1 };
function sample(extra: Partial<EyedropperSample> = {}) {
  return { color: green, clientX: 20, clientY: 30, shiftKey: false, ...extra };
}

afterEach(() => {
  cleanup();
  platform.apple = true;
  publishCurrentCanvasEngine(null);
  setCurrentDoc(null);
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  useActivePageStore.getState().setActivePageId(null);
});

describe('global sampled color workflow', () => {
  it('copies the selected display format without a selection or an undo entry', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup: (doc) => {
        seed(doc);
        useSelectionStore.getState().clearSelection();
      },
    });
    const clipboard = vi.spyOn(navigator.clipboard, 'writeText');
    const port = sampler();
    const before = doc.undo.undoStackLength;
    await user.keyboard('i');
    expect(port.start).toHaveBeenCalledOnce();
    const picked = { ...sample(), formattedValue: 'rgb(0, 255, 0)' };
    port.pick(picked);
    await waitFor(() =>
      expect(clipboard).toHaveBeenCalledWith('rgb(0, 255, 0)'),
    );
    expect(doc.undo.undoStackLength).toBe(before);
  });

  it('Shift copies the sampled binding name together with its value', async () => {
    const { user } = await renderWithDoc(<ShortcutHost />, {
      setup: (doc) => {
        seed(doc);
        useSelectionStore.getState().clearSelection();
        addTestSet(doc.tokenStore, {
          id: 'colors',
          name: 'Colors',
          tokens: {
            'brand.green': {
              name: 'brand.green',
              type: 'color',
              value: { type: 'color', source: '#00ff00' },
            },
          },
        });
        const graph = doc.getPages()[0]!.sceneGraph;
        const fillId =
          graph.getNode('source')!.components.fills!.fills[0]!.referenceId!;
        graph.updateComponent('source', 'valueSources', {
          sources: {
            [`fill:${fillId}:paint`]: { source: '{brand.green}' },
          },
        });
      },
    });
    const clipboard = vi.spyOn(navigator.clipboard, 'writeText');
    const port = sampler();
    await user.keyboard('i');
    port.pick(
      sample({ shiftKey: true, sourceTarget: nodeSceneTarget('source') }),
    );
    await waitFor(() =>
      expect(clipboard).toHaveBeenCalledWith('brand.green: #00FF00'),
    );
  });

  it('Control+C preserves native text editing and samples only outside inputs on macOS', async () => {
    const { user } = await renderWithDoc(<ShortcutHost />, { setup: seed });
    const port = sampler();
    const input = screen.getByRole<HTMLInputElement>('textbox', {
      name: 'Text field',
    });
    await user.type(input, 'native');
    await user.keyboard('{Control>}c{/Control}');
    expect(port.start).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('native');
    await user.click(document.body);
    await user.keyboard('{Control>}c{/Control}');
    expect(port.start).toHaveBeenCalledOnce();
    await user.keyboard('{Escape}');
    platform.apple = false;
    await user.keyboard('{Control>}c{/Control}');
    expect(port.start).toHaveBeenCalledOnce();
  });

  it('an open property picker owns macOS Control+C from its color input', async () => {
    const anchor = document.createElement('button');
    document.body.append(anchor);
    const onChange = vi.fn();
    const { doc, user } = await renderWithDoc(
      <>
        <ShortcutHost />
        <EditorColorPickerPopover
          anchorElement={anchor}
          paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.4 } }}
          opacity={0.6}
          capabilities={RGBA_COLOR_PICKER}
          onChange={onChange}
          onClose={() => {}}
        />
      </>,
      { setup: seed },
    );
    const port = sampler();
    await user.click(screen.getByRole('textbox', { name: 'Hex color' }));
    await user.keyboard('{Control>}c{/Control}');
    expect(port.start).toHaveBeenCalledOnce();
    port.pick(sample());
    expect(onChange).toHaveBeenCalledWith(
      { type: 'solid', color: { ...green, a: 0.4 } },
      0.6,
    );
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('selected')!.components.fills
        ?.fills[0]?.paint,
    ).toEqual({ type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.4 } });
  });

  it('reads destination alpha and opacity at the sample click, preserving intervening edits', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup: seed,
    });
    const port = sampler();
    await user.keyboard('i');
    const graph = doc.getPages()[0]!.sceneGraph;
    act(() =>
      graph.updateCollectionItem(
        'selected',
        'fills',
        graph.getNode('selected')!.components.fills!.fills[0]!.referenceId!,
        {
          paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.8 } },
          opacity: 0.2,
        },
      ),
    );
    port.pick(sample());
    await awaitWorkspaceActionsIdle(doc);
    expect(graph.getNode('selected')!.components.fills?.fills[0]).toMatchObject(
      {
        paint: { color: { ...green, a: 0.8 } },
        opacity: 0.2,
      },
    );
  });

  it('modifier sampling creates a prefilled token and binds it to the current destinations', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup: seed,
    });
    const port = sampler();
    await user.keyboard('i');
    const picked = sample({ shiftKey: true, createToken: true });
    port.pick(picked);
    const name = await screen.findByRole('combobox', { name: 'Name' });
    const graph = doc.getPages()[0]!.sceneGraph;
    act(() =>
      graph.updateCollectionItem(
        'selected',
        'fills',
        graph.getNode('selected')!.components.fills!.fills[0]!.referenceId!,
        { opacity: 0.25 },
      ),
    );
    await user.clear(name);
    await user.type(name, 'brand.sampled');
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await awaitWorkspaceActionsIdle(doc);
    await waitFor(() =>
      expect(
        graph.getNode('selected')!.components.valueSources?.sources,
      ).toEqual({
        'fill:primary:paint': { source: '{brand.sampled}' },
      }),
    );
    expect(doc.tokenStore.resolve('brand.sampled')).toMatchObject({
      kind: 'Resolved',
      value: green,
    });
    expect(graph.getNode('selected')!.components.fills?.fills[0]?.opacity).toBe(
      0.25,
    );
  });

  it('cancels token creation without applying the sample and closes when target authority changes', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup: seed,
    });
    const port = sampler();
    const before = doc.undo.undoStackLength;
    await user.keyboard('i');
    const picked = sample({ shiftKey: true, createToken: true });
    port.pick(picked);
    await screen.findByRole('combobox', { name: 'Name' });
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('combobox', { name: 'Name' })).toBeNull(),
    );
    expect(doc.undo.undoStackLength).toBe(before);
    await user.click(document.body);
    await user.keyboard('i');
    port.pick(picked);
    await screen.findByRole('combobox', { name: 'Name' });
    act(() => useSelectionStore.getState().select(nodeSceneTarget('source')));
    await waitFor(() =>
      expect(screen.queryByRole('combobox', { name: 'Name' })).toBeNull(),
    );
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('selected')!.components.fills
        ?.fills[0]?.paint,
    ).toEqual({ type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.4 } });
  });
  it.each(['page', 'graph', 'document'] as const)(
    'closes the sampled token dialog when its %s changes',
    async (change) => {
      const { doc, user } = await renderWithDoc(<ShortcutHost />, {
        setup: seed,
      });
      const port = sampler();
      const before = doc.undo.undoStackLength;
      await user.keyboard('i');
      port.pick(sample({ shiftKey: true, createToken: true }));
      await screen.findByRole('dialog', { name: 'New Token' });
      act(() => {
        if (change === 'page')
          useActivePageStore.getState().setActivePageId('another-page');
        if (change === 'graph') useSceneStore.setState({ graph: null });
        if (change === 'document') setCurrentDoc(null);
      });
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'New Token' })).toBeNull(),
      );
      expect(doc.undo.undoStackLength).toBe(before);
    },
  );
});
