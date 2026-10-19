import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { LocalScene, nodeSceneTargets } from '@repo/engine/scene';
import { uniformValue } from '@repo/shared';
import type { CanvasAutocompleteCompleteResponse } from '@repo/api-contracts';
import insertFixture from './__fixtures__/inception/insert-sibling.json';
import { renderWithDoc } from '../../_test-utils';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { CanvasAutocomplete } from '@/features/canvas-autocomplete/CanvasAutocomplete';
import { EditorDevtools } from '@/features/editor/devtools/EditorDevtools';
import { useSelectionShortcuts } from '@/features/editor/core/hooks/useSelectionShortcuts';
import {
  setAutocompleteTransport,
  type AutocompleteTransport,
} from '@/features/canvas-autocomplete/runtime/transport';
import { CURSOR_MARKER } from '@/features/canvas-autocomplete/window/buildEditRequest';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import {
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { RouterProvider } from '@/navigation/RouterProvider';

afterEach(() => {
  cleanup();
  setAutocompleteTransport(null);
  setCurrentLocalScene(null);
  useCanvasPreferencesStore.getState().setAutocomplete('off');
  useCanvasPreferencesStore.getState().setAutocompletePropagation(false);
  useSelectionStore.setState({ selection: createSceneSelection() });
});

type Complete = AutocompleteTransport['complete'];

function SelectionShortcuts() {
  useSelectionShortcuts();
  return null;
}

async function setup(
  options: {
    complete?: Complete;
    propagation?: boolean;
    focus?: string;
    awaitCaption?: boolean;
    devtools?: boolean;
    blockingOverlay?: 'dialog' | 'menu' | 'listbox';
    frameWidth?: number;
  } = {},
) {
  const complete = vi.fn<Complete>(
    options.complete ??
      (async () => insertFixture as CanvasAutocompleteCompleteResponse),
  );
  const report = vi.fn(async () => undefined);
  setAutocompleteTransport({ complete, report });
  useCanvasPreferencesStore.getState().setAutocomplete('on');
  useCanvasPreferencesStore
    .getState()
    .setAutocompletePropagation(options.propagation ?? false);
  let local: LocalScene | null = null;
  const auth = signedInProductAuth();
  const result = await renderWithDoc(
    <>
      <CanvasAutocomplete />
      {options.devtools && (
        <>
          <RouterProvider>
            <AuthServicesProvider session={auth.session} api={auth.api}>
              <EditorDevtools />
            </AuthServicesProvider>
          </RouterProvider>
          <SelectionShortcuts />
        </>
      )}
      {options.blockingOverlay && (
        <div
          role={options.blockingOverlay}
          aria-modal={options.blockingOverlay === 'dialog' ? true : undefined}
        >
          Overlay
        </div>
      )}
      <input aria-label='Inspector value' />
    </>,
    {
      setup(doc) {
        const page = doc.getPages()[0]!;
        useActivePageStore.getState().setActivePageId(page.id);
        attachSceneGraph(page.sceneGraph);
        useCanvasViewportSizeStore.getState().setSize(1000, 800);
        page.sceneGraph.addNode(
          {
            ...createNode('frame', {
              transform: {
                x: 0,
                y: 0,
                width: options.frameWidth ?? 400,
                height: 100,
                rotation: 0,
              },
            }),
            id: 'f1',
          },
          null,
        );
        for (const [i, id] of ['a', 'b'].entries())
          page.sceneGraph.addNode(
            {
              ...createNode('rect', {
                transform: {
                  x: i * 120,
                  y: 0,
                  width: 100,
                  height: 80,
                  rotation: 0,
                },
                cornerRadius: { cornerRadius: uniformValue(0) },
              }),
              id,
            },
            'f1',
          );
        local = new LocalScene(page.sceneGraph);
        setCurrentLocalScene(local);
      },
    },
  );
  const page = result.doc.getPages()[0]!;
  await act(async () => {
    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets([options.focus ?? 'b']));
  });
  if (options.awaitCaption ?? true) await screen.findByText('Tab · Esc');
  return { ...result, page, local: local!, complete, report };
}

/** A reply that never comes: the request stays in flight until it is aborted. */
const pending: Complete = (_input, signal) =>
  new Promise((_resolve, reject) =>
    signal.addEventListener('abort', () =>
      reject(new DOMException('aborted', 'AbortError')),
    ),
  );

const EMPTY_REPLY: CanvasAutocompleteCompleteResponse = {
  completions: [],
  timings: { totalMs: 1, providerMs: 1 },
};

describe('CanvasAutocomplete', () => {
  it('shows a caption for the ghost and Tab applies it as one undo entry', async () => {
    const { user, doc, page, local } = await setup();
    expect(local.size().ghosts).toBe(1);
    expect(screen.getByText('Add 1 layer')).toBeTruthy();
    await user.keyboard('{Tab}');
    await waitFor(() => expect(page.sceneGraph.getNode('m1')).toBeDefined());
    expect(doc.undo.peekUndoLabel()).toBe('Autocomplete');
    expect(local.isEmpty()).toBe(true);
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['m1']);
  });

  it('previews and accepts a multi-card completion together', async () => {
    const response: CanvasAutocompleteCompleteResponse = {
      completions: [0, 1, 2].map(() => ({
        text:
          '      <Rect id="m1" name="Card 3" x={240} y={0} w={100} h={80} />\n' +
          '      <Rect id="m2" name="Card 4" x={360} y={0} w={100} h={80} />\n',
        finishReason: 'stop' as const,
        latencyMs: 200,
      })),
      timings: { totalMs: 200, providerMs: 200 },
    };
    const { user, doc, page, local } = await setup({
      complete: async () => response,
      frameWidth: 500,
    });
    expect(local.size().ghosts).toBe(2);
    expect(screen.getByText('Add 2 layers')).toBeTruthy();
    await user.keyboard('{Tab}');
    await waitFor(() => {
      expect(page.sceneGraph.getNode('m1')).toBeDefined();
      expect(page.sceneGraph.getNode('m2')).toBeDefined();
    });
    expect(doc.undo.peekUndoLabel()).toBe('Autocomplete');
    expect(local.isEmpty()).toBe(true);
  });

  it('Tab accepts from the canvas while the nonmodal editor devtools is open', async () => {
    const { user, doc, page, local, report } = await setup({ devtools: true });
    await user.keyboard('{Meta>}{Shift>}P{/Shift}{/Meta}');
    expect(
      screen.getByRole('dialog', { name: 'Editor devtools' }),
    ).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
    await user.keyboard('{Tab}');
    await waitFor(() => expect(page.sceneGraph.getNode('m1')).toBeDefined());
    expect(doc.undo.peekUndoLabel()).toBe('Autocomplete');
    expect(local.isEmpty()).toBe(true);
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['m1']);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'accepted' }),
    );
  });

  it('Escape dismisses from the canvas while the nonmodal editor devtools is open', async () => {
    const { user, local, report } = await setup({ devtools: true });
    await user.keyboard('{Meta>}{Shift>}P{/Shift}{/Meta}');
    expect(
      screen.getByRole('dialog', { name: 'Editor devtools' }),
    ).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(local.isEmpty()).toBe(true);
    expect(screen.queryByText('Tab · Esc')).toBeNull();
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'dismissed' }),
    );
  });

  it('Tab with focus inside editor devtools does not accept the suggestion', async () => {
    const { user, page, report } = await setup({ devtools: true });
    await user.keyboard('{Meta>}{Shift>}P{/Shift}{/Meta}');
    screen.getByRole('button', { name: 'Close editor devtools' }).focus();
    await user.keyboard('{Tab}');
    expect(page.sceneGraph.getNode('m1')).toBeUndefined();
    expect(report).not.toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'accepted' }),
    );
  });

  it.each(['dialog', 'menu', 'listbox'] as const)(
    'Tab does not accept while a blocking %s is open',
    async (blockingOverlay) => {
      const { user, page, local } = await setup({ blockingOverlay });
      await user.keyboard('{Tab}');
      expect(local.size().ghosts).toBe(1);
      expect(page.sceneGraph.getNode('m1')).toBeUndefined();
    },
  );

  it('Escape dismisses and the caption disappears', async () => {
    const { user, local, report } = await setup();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByText('Tab · Esc')).toBeNull());
    expect(local.isEmpty()).toBe(true);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'dismissed' }),
    );
  });

  it('Tab inside an input is left to the input', async () => {
    const { user, page, local } = await setup();
    screen.getByLabelText('Inspector value').focus();
    await user.keyboard('{Tab}');
    // Accepting clears the ghost synchronously, before the write lands.
    expect(local.size().ghosts).toBe(1);
    expect(page.sceneGraph.getNode('m1')).toBeUndefined();
  });

  it('Escape while a request is in flight drops the request and still reaches the canvas', async () => {
    const { user, complete, report } = await setup({
      complete: pending,
      awaitCaption: false,
    });
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
    // The renderer's KeyboardEmitter listens in the bubble phase on window.
    const canvasKeys: KeyboardEvent[] = [];
    const listener = (event: KeyboardEvent) => canvasKeys.push(event);
    window.addEventListener('keydown', listener);
    try {
      await user.keyboard('{Escape}');
    } finally {
      window.removeEventListener('keydown', listener);
    }
    expect(
      canvasKeys.map((event) => [event.key, event.defaultPrevented]),
    ).toEqual([['Escape', false]]);
    const [, signal] = complete.mock.calls[0]!;
    expect(signal.aborted).toBe(true);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'superseded' }),
    );
    expect(report).not.toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'dismissed' }),
    );
  });

  it('a window blur keeps what the user authored: a later suggestion still may not overwrite it', async () => {
    // With propagation on, the model answers every edit request by moving `a` somewhere else.
    const complete: Complete = async (input) =>
      input.shape === 'edit'
        ? {
            completions: [
              {
                text: input
                  .region!.replace(CURSOR_MARKER, '')
                  .replace('x={7}', 'x={3}'),
                finishReason: 'stop',
                latencyMs: 1,
              },
            ],
            timings: { totalMs: 1, providerMs: 1 },
          }
        : EMPTY_REPLY;
    const {
      doc,
      page,
      report,
      complete: completeMock,
    } = await setup({
      complete,
      propagation: true,
      focus: 'a',
      awaitCaption: false,
    });
    await waitFor(() => expect(completeMock).toHaveBeenCalledTimes(1));
    await act(async () => {
      await runWorkspaceAction(doc, 'Move', () =>
        page.sceneGraph.updateComponent('a', 'transform', { x: 7 }),
      );
    });
    await waitFor(() => expect(completeMock).toHaveBeenCalledTimes(2));
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
      // Any new trigger: the edit request's focus comes from the recorded edit, not the selection.
      useSelectionStore.getState().setSelection(nodeSceneTargets(['b']));
    });
    await waitFor(() => expect(completeMock).toHaveBeenCalledTimes(3));
    // The edit history survived the blur, so the request is still an edit…
    expect(completeMock.mock.calls[2]![0].shape).toBe('edit');
    // …and the authored `a:x` still cuts the model's move, leaving nothing to suggest.
    await waitFor(() =>
      expect(report).toHaveBeenLastCalledWith(
        expect.objectContaining({
          decision: 'rejected',
          rejection: 'nothing-left',
        }),
      ),
    );
    expect(screen.queryByText('Tab · Esc')).toBeNull();
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(7);
  });

  it('a document change no action announced (undo) takes the ghost down', async () => {
    const { doc, page, local, complete, report } = await setup();
    await act(async () => {
      await runWorkspaceAction(doc, 'Move', () =>
        page.sceneGraph.updateComponent('a', 'transform', { x: 9 }),
      );
    });
    // The action is a trigger of its own: the ghost comes back for the moved document.
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(2));
    await screen.findByText('Tab · Esc');
    expect(local.size().ghosts).toBe(1);
    report.mockClear();
    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(0);
    await waitFor(() => expect(screen.queryByText('Tab · Esc')).toBeNull());
    expect(local.isEmpty()).toBe(true);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'superseded' }),
    );
  });

  it('turning the preference off removes the suggestion', async () => {
    const { local } = await setup();
    await act(async () => {
      useCanvasPreferencesStore.getState().setAutocomplete('off');
    });
    expect(screen.queryByText('Tab · Esc')).toBeNull();
    expect(local.isEmpty()).toBe(true);
  });
});
