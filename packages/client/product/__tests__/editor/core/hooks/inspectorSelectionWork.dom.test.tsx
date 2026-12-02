import { act, screen } from '@testing-library/react';
import { createBehaviorEntry, createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { expect, it, vi } from 'vitest';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { createInspectorWork } from '@/features/editor/core/hooks/inspectorWork';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';
import { renderEditorFixture } from './_editorFixture';

it('shows the frame fields before walking its descendants, then shows descendant colors', async () => {
  const childCount = 1_000;
  const fixture = await renderEditorFixture(<PrimaryPropertiesPanel />, {
    ids: [],
    nodes: [
      { ...createNode('frame', { transform: { x: 23 } }), id: 'frame' },
      { ...createNode('frame'), id: 'inner-frame', parentId: 'frame' },
      ...Array.from({ length: childCount }, (_, index) => ({
        ...createNode(
          'rect',
          index === childCount - 1
            ? {
                fills: {
                  fills: [
                    {
                      visible: true,
                      opacity: 1,
                      paint: {
                        type: 'solid',
                        color: { r: 0, g: 1, b: 0, a: 1 },
                      },
                    },
                  ],
                },
                behavior: {
                  entries: [
                    createBehaviorEntry({
                      kind: 'hover',
                      title: 'Lift last layer',
                    }),
                  ],
                },
              }
            : undefined,
        ),
        id: `layer-${index}`,
        parentId: 'inner-frame',
      })),
    ],
  });
  const childReads = vi.spyOn(fixture.graph, 'getChildIds');
  const tasks: (() => void)[] = [];
  const schedule = vi
    .spyOn(MAIN_THREAD_WRITE_SLICES, 'yield')
    .mockImplementation(() => new Promise((resolve) => tasks.push(resolve)));
  // Charge one millisecond per work check to make the first budget reproducible.
  let time = performance.now();
  let measureFirstSlice = true;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() =>
    (measureFirstSlice ? time++ : time),
  );
  try {
    act(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget('frame')]),
    );
    expect(screen.getByLabelText<HTMLInputElement>('X').value).toBe('23');
    const readLayers = new Set(
      childReads.mock.calls.flatMap(([id]) =>
        id?.startsWith('layer-') ? [id] : [],
      ),
    );
    expect(readLayers.size).toBeLessThan(childCount);
    measureFirstSlice = false;
    while (tasks.length) {
      await act(async () => { tasks.shift()!(); });
    }
    expect(
      screen.getByRole('button', {
        name: 'Edit selection color 00FF00',
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole('group', { name: 'Lift last layer' }),
    ).toBeTruthy();
  } finally {
    clock.mockRestore();
    schedule.mockRestore();
    childReads.mockRestore();
    await fixture.close();
  }
});

it('restarts an in-progress read after a document change and stops work after unsubscription', async () => {
  const tasks: (() => void)[] = [];
  const schedule = vi
    .spyOn(MAIN_THREAD_WRITE_SLICES, 'yield')
    .mockImplementation(() => new Promise((resolve) => tasks.push(resolve)));
  let time = performance.now();
  const clock = vi
    .spyOn(performance, 'now')
    .mockImplementation(() => (time += 2));
  let revision = 'first';
  const readPart = vi.fn(() => revision);
  const store = createInspectorWork(
    function* () {
      const first = readPart();
      yield;
      return [first, readPart()];
    },
    () => revision,
  );
  const notify = vi.fn();
  const unsubscribe = store.subscribe(notify);
  try {
    expect(store.getSnapshot()).toBeUndefined();
    revision = 'second';
    tasks.shift()!();
    await Promise.resolve();
    tasks.shift()!();
    await Promise.resolve();
    expect(store.getSnapshot()).toEqual({
      request: undefined,
      value: ['second', 'second'],
    });
    expect(notify).toHaveBeenCalledTimes(1);

    unsubscribe();
    revision = 'third';
    const cancelNext = store.subscribe(notify);
    cancelNext();
    tasks.shift()!();
    await Promise.resolve();
    expect(readPart.mock.results.map(({ value }) => value)).toEqual([
      'first',
      'second',
      'second',
      'third',
    ]);
    expect(notify).toHaveBeenCalledTimes(1);
  } finally {
    unsubscribe();
    clock.mockRestore();
    schedule.mockRestore();
  }
});
