import { textFills, textFillColor } from '@test/_textFills';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  createStandaloneTextFragment,
  textFragmentToPmJson,
  textSchema,
} from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { bindingTargetKey, parseTokenId } from '@repo/engine/tokens';
import { rgbaToHex, type Fill, type Paint, type Stroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import {
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '../../../../_test-utils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { SelectionColorsSection } from '@/features/editor/ui/properties/sections/SelectionColorsSection';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';
import { notify } from '@repo/ui-kit/feedback/notify';
import { observeWorkspaceActions } from '@/features/editor/core/workspace/workspaceActionEvents';
import * as Y from 'yjs';
import { peerUpdate } from '@test/_helpers/peerUpdate';

vi.mock('@repo/ui-kit/feedback/notify', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@repo/ui-kit/feedback/notify')>();
  return { ...actual, notify: vi.fn(actual.notify) };
});

const red: Paint = { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } };
const blue: Paint = { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } };
const fill = (paint: Paint): Fill => ({ paint, opacity: 1, visible: true });
const stroke = (paint: Paint): Stroke => ({
  ...fill(paint),
  weight: uniformValue(2),
  position: 'center',
});

afterEach(() => {
  cleanup();
  clearLiveTestScene();
  useActivePageStore.setState({ activePageId: null });
  useSelectionStore.setState({ selection: createSceneSelection() });
});

async function setup({ gradient = false } = {}) {
  const rendered = await renderWithDoc(<SelectionColorsSection />, {
    setup: (doc) => {
      const page = attachLiveTestScene(doc);
      const graph = page.sceneGraph;
      graph.addNode({
        ...createTestNode('frame', { fills: { fills: [] } }),
        id: 'frame',
      });
      graph.addNode(
        {
          ...createTestNode('rect', {
            fills: { fills: [fill(red), fill(blue)] },
            strokes: { strokes: [stroke(red)] },
          }),
          id: 'first',
        },
        'frame',
      );
      graph.addNode(
        {
          ...createTestNode('rect', { fills: { fills: [fill(red)] } }),
          id: 'second',
        },
        'frame',
      );
      graph.addNode({
        ...createTestNode('rect', { fills: { fills: [fill(red)] } }),
        id: 'outside',
      });
      const id = parseTokenId('green');
      doc.tokenStore.addSet({
        id: 'colors',
        name: 'Colors',
        tokens: {
          [id]: {
            id,
            setId: 'colors',
            path: 'brand.green',
            name: 'brand.green',
            type: 'color',
            value: { type: 'color', source: '#00FF00' },
          },
        },
      });
      if (gradient) {
        for (const nodeId of ['first', 'second']) {
          const fillKey = graph.ensureCollectionItemId(nodeId, 'fills', 0)!;
          const stopId = `${nodeId}-green`;
          graph.updateCollectionItem(nodeId, 'fills', fillKey, {
            paint: {
              type: 'linear-gradient',
              angle: 30,
              stops: [
                {
                  id: `${nodeId}-red`,
                  position: 0,
                  color: { r: 1, g: 0, b: 0, a: 1 },
                },
                { id: stopId, position: 1, color: { r: 0, g: 1, b: 0, a: 1 } },
              ],
            },
          });
          graph.updateComponent(nodeId, 'valueSources', {
            sources: {
              [bindingTargetKey({
                kind: 'fill',
                fillKey,
                field: 'paint',
                stopId,
              })]: { source: '{brand.green}' },
            },
          });
        }
      }
      useActivePageStore.setState({ activePageId: page.id });
      useSelectionStore.getState().setSelection([nodeSceneTarget('frame')]);
    },
  });
  await screen.findByRole('button', {
    name: `Edit selection color ${gradient ? 'Gradient' : 'FF0000'}`,
  });
  return rendered;
}

describe('Selection colors inspector', () => {
  it('keeps the rows mounted while refreshing colors for the same selection', async () => {
    const { doc } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    let slot: string | undefined;
    act(() => { slot = graph.ensureCollectionItemId('first', 'fills', 1); });
    const redSwatch = { name: 'Edit selection color FF0000' };
    const blueSwatch = { name: 'Edit selection color 0000FF' };
    const greenSwatch = { name: 'Edit selection color 00FF00' };
    const redRow = await screen.findByRole('button', redSwatch);
    const blueRow = screen.getByRole('button', blueSwatch);
    act(() => blueRow.focus());

    const tasks: (() => void)[] = [];
    const schedule = vi
      .spyOn(MAIN_THREAD_WRITE_SLICES, 'yield')
      .mockImplementation(() => new Promise((resolve) => tasks.push(resolve)));
    let time = performance.now();
    const clock = vi
      .spyOn(performance, 'now')
      .mockImplementation(() => (time += 2));
    const drain = async () => {
      for (let step = 0; tasks.length && step < 100; step++) {
        await act(async () => { tasks.shift()!(); });
      }
      expect(tasks).toHaveLength(0);
    };
    try {
      act(() =>
        graph.updateCollectionItem('first', 'fills', slot!, {
          paint: { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
        }),
      );
      expect(tasks.length).toBeGreaterThan(0);
      expect(screen.getByRole('button', redSwatch)).toBe(redRow);
      expect(screen.getByRole('button', blueSwatch)).toBe(blueRow);
      expect(document.activeElement).toBe(blueRow);
      await drain();
      expect(screen.queryByRole('button', blueSwatch)).toBeNull();
      expect(screen.getByRole('button', greenSwatch)).toBeTruthy();

      act(() =>
        useSelectionStore.getState().setSelection([nodeSceneTarget('outside')]),
      );
      expect(screen.queryByRole('button', greenSwatch)).toBeNull();
      await drain();
    } finally {
      clock.mockRestore();
      schedule.mockRestore();
    }
  });

  it('leaves no write record listening after selection changes with edits in between', async () => {
    const { doc, user } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    const live = new Set<object>();
    const subscribeAll = graph.subscribeAll.bind(graph);
    const spy = vi
      .spyOn(graph, 'subscribeAll')
      .mockImplementation((...args: Parameters<typeof graph.subscribeAll>) => {
        const token = {};
        live.add(token);
        const stop = subscribeAll(...args);
        return () => {
          live.delete(token);
          stop();
        };
      });
    try {
      const opacity = { name: 'Selection color FF0000 opacity' };
      for (const [index, selection] of [['frame'], ['first', 'second'], ['frame'], ['second', 'first']].entries()) {
        act(() =>
          useSelectionStore
            .getState()
            .setSelection(selection.map((id) => nodeSceneTarget(id))),
        );
        // Each walk adopts the record its edits then write through.
        const input = await screen.findByRole('textbox', opacity);
        await user.click(input);
        await user.clear(input);
        await user.type(input, `${90 - index * 10}{Enter}`);
        await waitFor(() =>
          expect(graph.getNode('second')?.components.fills?.fills[0]?.opacity).toBeCloseTo((90 - index * 10) / 100),
        );
      }
      expect(live.size).toBeGreaterThan(0);
      cleanup();
      expect(live.size).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('refuses an edit from a stale row whose slot was recolored meanwhile', async () => {
    const { doc, user } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    let slot: string | undefined;
    act(() => { slot = graph.ensureCollectionItemId('first', 'fills', 1); });
    const green = { r: 0, g: 1, b: 0, a: 1 };
    const blueRow = { name: 'Selection color 0000FF opacity' };
    await screen.findByRole('textbox', blueRow);
    vi.mocked(notify).mockClear();
    const recolor = await peerUpdate(doc, doc.getPages()[0]!.id, (peer) =>
      peer.updateCollectionItem('first', 'fills', slot!, {
        paint: { type: 'solid', color: green },
      }),
    );
    const tasks: (() => void)[] = [];
    const schedule = vi
      .spyOn(MAIN_THREAD_WRITE_SLICES, 'yield')
      .mockImplementation(() => new Promise((resolve) => tasks.push(resolve)));
    let time = performance.now();
    const clock = vi
      .spyOn(performance, 'now')
      .mockImplementation(() => (time += 2));
    try {
      // A peer recolors the slot; the blue row stays mounted while pending.
      act(() => Y.applyUpdate(doc.ydoc, recolor));
      expect(tasks.length).toBeGreaterThan(0);
      const input = screen.getByRole('textbox', blueRow);
      await user.click(input);
      await user.clear(input);
      await user.type(input, '50{Enter}');
      await waitFor(() =>
        expect(notify).toHaveBeenCalledWith(
          'The selection color paint slot has changed',
          { severity: 'error' },
        ),
      );
      const item = graph.getCollectionItem('first', 'fills', slot!);
      expect(item?.paint).toEqual({ type: 'solid', color: green });
      expect(item?.opacity).toBe(1);
      // A token bound to the stale row is refused as well.
      await user.click(
        screen.getByRole('button', {
          name: 'Apply token to selection color 0000FF',
        }),
      );
      await user.click(screen.getByRole('button', { name: /brand.green/ }));
      await waitFor(() => expect(notify).toHaveBeenCalledTimes(2));
      expect(
        graph.getNode('first')?.components.valueSources?.sources ?? {},
      ).toEqual({});
    } finally {
      clock.mockRestore();
      schedule.mockRestore();
    }
  });

  it('edits from a stale row after the user recolored its slot elsewhere', async () => {
    const { doc, user } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    let slot: string | undefined;
    act(() => { slot = graph.ensureCollectionItemId('first', 'fills', 1); });
    const green = { r: 0, g: 1, b: 0, a: 1 };
    const blueRow = { name: 'Selection color 0000FF opacity' };
    await screen.findByRole('textbox', blueRow);
    vi.mocked(notify).mockClear();
    const tasks: (() => void)[] = [];
    const schedule = vi
      .spyOn(MAIN_THREAD_WRITE_SLICES, 'yield')
      .mockImplementation(() => new Promise((resolve) => tasks.push(resolve)));
    let time = performance.now();
    const clock = vi
      .spyOn(performance, 'now')
      .mockImplementation(() => (time += 2));
    try {
      // The user recolors the layer in the Fill section; the blue row is
      // still showing while its walk runs.
      await act(() =>
        doc.atomic('Change fill', () =>
          graph.updateCollectionItem('first', 'fills', slot!, {
            paint: { type: 'solid', color: green },
          }),
        ),
      );
      expect(tasks.length).toBeGreaterThan(0);
      const input = screen.getByRole('textbox', blueRow);
      await user.click(input);
      await user.clear(input);
      await user.type(input, '50{Enter}');
      await waitFor(() =>
        expect(graph.getCollectionItem('first', 'fills', slot!)?.opacity).toBe(
          0.5,
        ),
      );
      expect(graph.getCollectionItem('first', 'fills', slot!)?.paint).toEqual({
        type: 'solid',
        color: green,
      });
      expect(notify).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
      schedule.mockRestore();
    }
  });

  it('reports a refusal found once a queued edit runs with the same text as an early one', async () => {
    const { doc, user } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    let slot: string | undefined;
    act(() => { slot = graph.ensureCollectionItemId('first', 'fills', 1); });
    const input = await screen.findByRole('textbox', {
      name: 'Selection color 0000FF opacity',
    });
    vi.mocked(notify).mockClear();
    const recolor = await peerUpdate(doc, doc.getPages()[0]!.id, (peer) =>
      peer.updateCollectionItem('first', 'fills', slot!, {
        paint: { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
      }),
    );
    // A peer's recolor lands once the early check passed, as the queued
    // commit starts.
    const recolorFirst = observeWorkspaceActions(doc, (event) => {
      if (event.label === 'Change selection colors' && event.phase === 'started')
        Y.applyUpdate(doc.ydoc, recolor);
    });
    await user.click(input);
    await user.clear(input);
    await user.type(input, '50{Enter}');
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        'The selection color paint slot has changed',
        { severity: 'error' },
      ),
    );
    expect(notify).toHaveBeenCalledTimes(1);
    expect(graph.getCollectionItem('first', 'fills', slot!)?.opacity).toBe(1);
    recolorFirst();
  });

  it('keeps the selected stop token after deleting an earlier stop with occurrence-local IDs', async () => {
    const { doc, user } = await setup({ gradient: true });
    await user.click(
      screen.getByRole('button', { name: 'Edit selection color Gradient' }),
    );
    await user.click(screen.getByRole('slider', { name: 'Gradient stop 1' }));
    await user.keyboard('{Backspace}');
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(
      screen
        .getByRole('button', { name: 'brand.green' })
        .getAttribute('aria-current'),
    ).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Detach' }));
    await waitFor(() => {
      for (const nodeId of ['first', 'second']) {
        const node = doc.getPages()[0]!.sceneGraph.getNode(nodeId)!;
        const key = bindingTargetKey({
          kind: 'fill',
          fillKey: node.components.fills!.fills[0]!.referenceId!,
          field: 'paint',
          stopId: `${nodeId}-green`,
        });
        expect(node.components.valueSources?.sources[key]).toBeUndefined();
        expect(node.components.fills!.fills[0]!.paint).toMatchObject({
          type: 'linear-gradient',
          stops: [
            {
              id: `${nodeId}-green`,
              position: 1,
              color: { r: 0, g: 1, b: 0, a: 1 },
            },
          ],
        });
      }
    });
  });

  it('offers Tokens for the selected gradient stop across matching fill and stroke slots', async () => {
    const { doc, user } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    await user.click(
      screen.getByRole('button', { name: 'Edit selection color FF0000' }),
    );
    await user.click(screen.getByRole('button', { name: 'Gradient' }));
    await waitFor(() =>
      expect(
        graph.getNode('second')!.components.fills!.fills[0]!.paint.type,
      ).toBe('linear-gradient'),
    );
    const original = graph.getNode('second')!.components.fills!.fills[0]!.paint;
    if (
      original.type === 'solid' ||
      original.type === 'image' ||
      original.type === 'program'
    )
      throw new Error('Expected gradient');
    await user.click(screen.getByRole('slider', { name: 'Gradient stop 2' }));
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    await user.click(screen.getByRole('button', { name: 'brand.green' }));
    await waitFor(() => {
      for (const paint of [
        graph.getNode('first')!.components.fills!.fills[0]!.paint,
        graph.getNode('first')!.components.strokes!.strokes[0]!.paint,
        graph.getNode('second')!.components.fills!.fills[0]!.paint,
      ])
        expect(paint).toEqual({
          ...original,
          stops: [
            original.stops[0],
            { ...original.stops[1], color: { r: 0, g: 1, b: 0, a: 1 } },
          ],
        });
    });
    expect(graph.getNode('first')!.components.fills!.fills[1]!.paint).toEqual(
      blue,
    );
    expect(graph.getNode('outside')!.components.fills!.fills[0]!.paint).toEqual(
      red,
    );
  });

  it('is offered across layers, not for one layer whose colours are its own Fill / Stroke', async () => {
    const { doc } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    const section = () =>
      screen.queryByRole('button', { name: 'Selection colors' });

    // The frame holds layers using two colours.
    expect(section()).toBeTruthy();

    // A lone rectangle: red and blue fills plus a red border are all rows of
    // its own Fill and Stroke — nothing here to add.
    act(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget('first')]),
    );
    await waitFor(() => expect(section()).toBeNull());

    // A frame with nothing inside is one layer too, whatever it paints.
    act(() => {
      graph.addNode({
        ...createTestNode('frame', {
          fills: { fills: [fill(red)] },
          strokes: { strokes: [stroke(blue)] },
        }),
        id: 'empty-frame',
      });
      useSelectionStore
        .getState()
        .setSelection([nodeSceneTarget('empty-frame')]);
    });
    await waitFor(() => expect(section()).toBeNull());

    // Two layers selected side by side span layers again.
    act(() =>
      useSelectionStore
        .getState()
        .setSelection([nodeSceneTarget('first'), nodeSceneTarget('outside')]),
    );
    await waitFor(() => expect(section()).toBeTruthy());
  });

  it('is offered across layers that share a single colour', async () => {
    const { doc } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    const section = () =>
      screen.queryByRole('button', { name: 'Selection colors' });

    // A frame whose layers all paint red: the frame's own Fill row shows
    // none of them, so this is the only place to change them together.
    act(() => {
      graph.addNode({
        ...createTestNode('frame', { fills: { fills: [] } }),
        id: 'mono',
      });
      for (const id of ['mono-a', 'mono-b'])
        graph.addNode(
          {
            ...createTestNode('rect', { fills: { fills: [fill(red)] } }),
            id,
          },
          'mono',
        );
      useSelectionStore.getState().setSelection([nodeSceneTarget('mono')]);
    });
    await waitFor(() => expect(section()).toBeTruthy());

    // Two separate layers in the same colour span layers as well.
    act(() =>
      useSelectionStore
        .getState()
        .setSelection([nodeSceneTarget('second'), nodeSceneTarget('outside')]),
    );
    await waitFor(() => expect(section()).toBeTruthy());

    // One lone layer in one colour still has nothing to add to its Fill row.
    act(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget('second')]),
    );
    await waitFor(() => expect(section()).toBeNull());
  });

  it('keeps merged text outside an open color row editable as a separate remaining range', async () => {
    const { doc, user } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    act(() => {
      graph.addNode({
        ...createTestNode('text', {
          fills: { fills: [] },
          text: {
            ...createTestNode('text').components.text!,
            doc: createStandaloneTextFragment({
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [
                    {
                      type: 'text',
                      text: 'red',
                      marks: [
                        {
                          type: 'fills',
                          attrs: { value: textFills('#ff0000ff') },
                        },
                      ],
                    },
                    {
                      type: 'text',
                      text: 'blue',
                      marks: [
                        {
                          type: 'fills',
                          attrs: { value: textFills('#0000ffff') },
                        },
                      ],
                    },
                    {
                      type: 'text',
                      text: 'yellow',
                      marks: [
                        {
                          type: 'fills',
                          attrs: { value: textFills('#ffff00ff') },
                        },
                      ],
                    },
                  ],
                },
              ],
            }),
          },
        }),
        id: 'merged-text',
      });
      useSelectionStore
        .getState()
        .setSelection([nodeSceneTarget('merged-text')]);
    });
    await user.click(
      await screen.findByRole('button', {
        name: 'Edit selection color FF0000',
      }),
    );
    let hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '0000FF{Enter}');
    await waitFor(() =>
      expect(
        screen.getAllByRole('button', { name: 'Edit selection color 0000FF' }),
      ).toHaveLength(2),
    );
    await user.click(
      screen.getAllByRole('button', {
        name: 'Edit selection color 0000FF',
      })[1]!,
    );
    hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '00FF00{Enter}');
    const runColors = () => {
      const result = new Map<string, unknown>();
      textSchema
        .nodeFromJSON(
          textFragmentToPmJson(
            graph.getNode('merged-text')!.components.text!.doc,
          ),
        )
        .descendants((run) => {
          if (run.isText)
            result.set(
              run.text ?? '',
              textFillColor(
                run.marks.map((mark) => ({
                  type: mark.type.name,
                  attrs: mark.attrs,
                })),
              ),
            );
        });
      return result;
    };
    await waitFor(() => expect(runColors().get('blue')).toBe('#00ff00ff'));
    expect(runColors().get('red')).toBe('#0000ffff');
    expect(runColors().get('yellow')).toBe('#ffff00ff');
  });
  it('changes matching descendant fill/stroke slots and keeps the picker anchored through color merges', async () => {
    const { doc, user } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    doc.undo.stopCapturing();
    const before = doc.undo.undoStackLength;
    const swatch = screen.getByRole('button', {
      name: 'Edit selection color FF0000',
    });
    await user.click(swatch);
    const hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '0000FF{Enter}');
    await waitFor(() =>
      expect(
        graph.getNode('second')?.components.fills?.fills[0]?.paint,
      ).toEqual(blue),
    );
    expect(
      graph.getNode('first')?.components.strokes?.strokes[0]?.paint,
    ).toEqual(blue);
    expect(graph.getNode('outside')?.components.fills?.fills[0]?.paint).toEqual(
      red,
    );
    expect(swatch.isConnected).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Color picker' })).toBeTruthy();
    expect(doc.undo.undoStackLength).toBe(before + 1);
    await user.clear(hex);
    await user.type(hex, '00FF00{Enter}');
    await waitFor(() => {
      const paint = graph.getNode('first')?.components.fills?.fills[0]?.paint;
      expect(paint?.type === 'solid' ? rgbaToHex(paint.color) : null).toBe(
        '#00ff00',
      );
    });
    expect(graph.getNode('first')?.components.fills?.fills[1]?.paint).toEqual(
      blue,
    );
    await user.keyboard('{Escape}');
    act(() => doc.undo.undo());
    await waitFor(() =>
      expect(
        graph.getNode('second')?.components.fills?.fills[0]?.paint,
      ).toEqual(blue),
    );
  });

  it('cancels a later drag back to its committed baseline while the picker stays open', async () => {
    const { doc, user } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    await user.click(
      screen.getByRole('button', { name: 'Edit selection color FF0000' }),
    );
    const hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '0000FF{Enter}');
    await waitFor(() =>
      expect(
        graph.getNode('second')?.components.fills?.fills[0]?.paint,
      ).toEqual(blue),
    );
    const hue = screen.getByRole('slider', { name: 'Hue' });
    hue.getBoundingClientRect = () => new DOMRect(0, 0, 100, 12);
    await user.pointer([
      {
        target: hue,
        keys: '[MouseLeft>]',
        coords: { clientX: 35, clientY: 6 },
      },
    ]);
    // userEvent has no pointer-cancellation gesture (lost OS capture).
    fireEvent.pointerCancel(hue, { pointerId: 1 });
    await user.pointer([{ keys: '[/MouseLeft]' }]);
    expect(graph.getNode('second')?.components.fills?.fills[0]?.paint).toEqual(
      blue,
    );
    expect(
      (screen.getByRole('textbox', { name: 'Hex color' }) as HTMLInputElement)
        .value,
    ).toBe('#0000FF');
  });

  it('applies and detaches a color token to all matching slots as one action', async () => {
    const { doc, user } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    doc.undo.stopCapturing();
    const before = doc.undo.undoStackLength;
    await user.click(
      screen.getByRole('button', {
        name: 'Apply token to selection color FF0000',
      }),
    );
    await user.click(screen.getByRole('button', { name: /brand.green/ }));
    await waitFor(() =>
      expect(
        graph.getNode('second')?.components.valueSources?.sources,
      ).toBeTruthy(),
    );
    expect(doc.undo.undoStackLength).toBe(before + 1);
    const secondPaint =
      graph.getNode('second')?.components.fills?.fills[0]?.paint;
    expect(
      secondPaint?.type === 'solid' ? rgbaToHex(secondPaint.color) : null,
    ).toBe('#00ff00');
    expect(graph.getNode('first')?.components.fills?.fills[1]?.paint).toEqual(
      blue,
    );
    await user.click(
      screen.getByRole('button', { name: 'Edit selection color brand.green' }),
    );
    await user.click(screen.getByRole('button', { name: 'Detach' }));
    await waitFor(() =>
      expect(
        Object.keys(
          graph.getNode('second')?.components.valueSources?.sources ?? {},
        ),
      ).toHaveLength(0),
    );
    expect(graph.getNode('second')?.components.fills?.fills[0]?.paint).toEqual(
      secondPaint,
    );
  });

  it('keeps an alpha color token bound when only fill opacity changes', async () => {
    const { doc, user } = await setup();
    const id = parseTokenId('alpha');
    act(() =>
      doc.tokenStore.addSet({
        id: 'alpha-colors',
        name: 'Alpha colors',
        tokens: {
          [id]: {
            id,
            setId: 'alpha-colors',
            path: 'brand.alpha',
            name: 'brand.alpha',
            type: 'color',
            value: { type: 'color', source: '#00FF0080' },
          },
        },
      }),
    );
    await user.click(
      screen.getByRole('button', {
        name: 'Apply token to selection color FF0000',
      }),
    );
    await user.click(screen.getByRole('button', { name: /brand.alpha/ }));
    const graph = doc.getPages()[0]!.sceneGraph;
    await waitFor(() =>
      expect(
        screen.getByRole('button', {
          name: 'Edit selection color brand.alpha',
        }),
      ).toBeTruthy(),
    );
    const input = screen.getByRole('textbox', {
      name: 'Selection color brand.alpha opacity',
    });
    await user.click(input);
    await user.clear(input);
    await user.type(input, '50{Enter}');
    await waitFor(() =>
      expect(graph.getNode('second')?.components.fills?.fills[0]?.opacity).toBe(
        0.5,
      ),
    );
    const item = graph.getNode('second')?.components.fills?.fills[0];
    expect(
      item?.paint.type === 'solid' ? item.paint.color.a : null,
    ).toBeCloseTo(128 / 255);
    expect(
      Object.values(
        graph.getNode('second')?.components.valueSources?.sources ?? {},
      ).map((source) => source.source),
    ).toContain('{brand.alpha}');
  });

  it('opens the shared token editor with the current selection color', async () => {
    const { user } = await setup();
    await user.click(
      screen.getByRole('button', {
        name: 'Apply token to selection color FF0000',
      }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Create token from this value' }),
    );
    expect(
      await screen.findByRole('dialog', { name: 'New Token' }),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Color picker' })).toBeNull();
  });
});
