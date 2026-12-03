import { act, screen } from '@testing-library/react';
import { createBehaviorEntry, createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { expect, it, vi } from 'vitest';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { createInspectorWork } from '@/features/editor/core/hooks/inspectorWork';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';
import { renderEditorFixture } from './_editorFixture';

const GREEN = { r: 0, g: 1, b: 0, a: 1 };
const BLUE = { r: 0, g: 0, b: 1, a: 1 };
const solidFill = (color: typeof GREEN) => ({
  fills: [{ visible: true, opacity: 1, paint: { type: 'solid' as const, color } }],
});

/** A selected frame whose last descendant carries a colour and a behavior. */
function largeSelection(childCount: number) {
  return [
    { ...createNode('frame'), id: 'frame' },
    { ...createNode('frame'), id: 'inner-frame', parentId: 'frame' },
    ...Array.from({ length: childCount }, (_, index) => ({
      ...createNode(
        'rect',
        index === childCount - 1
          ? {
              fills: solidFill(GREEN),
              behavior: {
                entries: [
                  createBehaviorEntry({ kind: 'hover', title: 'Lift last layer' }),
                ],
              },
            }
          : undefined,
      ),
      id: `layer-${index}`,
      parentId: 'inner-frame',
    })),
    { ...createNode('rect'), id: 'outside' },
  ];
}

/** Queue every yield, and charge each budget check so a slice does a few steps. */
function sliceByHand() {
  const tasks: (() => void)[] = [];
  const schedule = vi
    .spyOn(MAIN_THREAD_WRITE_SLICES, 'yield')
    .mockImplementation(() => new Promise((resolve) => tasks.push(resolve)));
  let time = performance.now();
  const clock = vi
    .spyOn(performance, 'now')
    .mockImplementation(() => (time += 0.1));
  return {
    tasks,
    restore() {
      clock.mockRestore();
      schedule.mockRestore();
    },
  };
}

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

it('finishes aggregating a selection while unrelated layers keep changing', async () => {
  const fixture = await renderEditorFixture(<PrimaryPropertiesPanel />, {
    ids: [],
    nodes: largeSelection(400),
  });
  const slices = sliceByHand();
  try {
    act(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget('frame')]),
    );
    // An agent streaming elsewhere on the page writes between every slice.
    for (let step = 0; slices.tasks.length && step < 2_000; step++) {
      await act(async () => {
        slices.tasks.shift()!();
      });
      act(() => fixture.graph.updateNode('outside', { name: `outside ${step}` }));
    }
    expect(
      screen.getByRole('button', { name: 'Edit selection color 00FF00' }),
    ).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Lift last layer' })).toBeTruthy();
  } finally {
    slices.restore();
    await fixture.close();
  }
});

it('keeps the last aggregate on screen while a change inside the selection recomputes it', async () => {
  const fixture = await renderEditorFixture(<PrimaryPropertiesPanel />, {
    ids: ['frame'],
    nodes: largeSelection(400),
  });
  expect(
    await screen.findByRole('group', { name: 'Lift last layer' }),
  ).toBeTruthy();
  expect(
    await screen.findByRole('button', { name: 'Edit selection color 00FF00' }),
  ).toBeTruthy();
  const slices = sliceByHand();
  try {
    act(() => {
      fixture.graph.updateComponent('layer-0', 'behavior', {
        entries: [createBehaviorEntry({ kind: 'press', title: 'Press first' })],
      });
    });
    expect(slices.tasks.length).toBeGreaterThan(0);
    expect(screen.getByRole('group', { name: 'Lift last layer' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Edit selection color 00FF00' }),
    ).toBeTruthy();
    for (let step = 0; slices.tasks.length && step < 2_000; step++) {
      await act(async () => {
        slices.tasks.shift()!();
      });
    }
    expect(screen.getByRole('group', { name: 'Press first' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Lift last layer' })).toBeTruthy();
  } finally {
    slices.restore();
    await fixture.close();
  }
});

it('refreshes selection colors when a descendant of the selection is recolored', async () => {
  const fixture = await renderEditorFixture(<PrimaryPropertiesPanel />, {
    ids: ['frame'],
    nodes: largeSelection(3),
  });
  try {
    expect(
      await screen.findByRole('button', { name: 'Edit selection color 00FF00' }),
    ).toBeTruthy();
    act(() =>
      fixture.graph.updateCollectionItem('layer-2', 'fills', 'fill-0', {
        paint: { type: 'solid', color: BLUE },
      }),
    );
    expect(
      await screen.findByRole('button', { name: 'Edit selection color 0000FF' }),
    ).toBeTruthy();
  } finally {
    await fixture.close();
  }
});

it('completes a walk whose request moves meanwhile, then reruns it, and stops after unsubscription', async () => {
  const tasks: (() => void)[] = [];
  const schedule = vi
    .spyOn(MAIN_THREAD_WRITE_SLICES, 'yield')
    .mockImplementation(() => new Promise((resolve) => tasks.push(resolve)));
  let time = performance.now();
  const clock = vi
    .spyOn(performance, 'now')
    .mockImplementation(() => (time += 2));
  let state = 'first';
  const readPart = vi.fn(() => state);
  const store = createInspectorWork(function* () {
    const first = readPart();
    yield;
    return [first, readPart()];
  });
  const notify = vi.fn();
  const unsubscribeFirst = store.subscribe(notify, 1);
  try {
    expect(store.getSnapshot()).toBeUndefined();
    // A relevant change moves the request mid-walk: React resubscribes.
    state = 'second';
    unsubscribeFirst();
    const unsubscribe = store.subscribe(notify, 2);
    tasks.shift()!();
    await Promise.resolve();
    // The running walk still lands, marked with the request it started from.
    expect(store.getSnapshot()).toEqual({
      request: 1,
      value: ['first', 'second'],
    });
    tasks.shift()!();
    await Promise.resolve();
    tasks.shift()!();
    await Promise.resolve();
    expect(store.getSnapshot()).toEqual({
      request: 2,
      value: ['second', 'second'],
    });
    expect(notify).toHaveBeenCalledTimes(2);

    unsubscribe();
    state = 'third';
    const cancelNext = store.subscribe(notify, 3);
    cancelNext();
    while (tasks.length) {
      tasks.shift()!();
      await Promise.resolve();
    }
    expect(readPart.mock.results.map(({ value }) => value)).toEqual([
      'first',
      'second',
      'second',
      'second',
      'third',
    ]);
    expect(notify).toHaveBeenCalledTimes(2);
  } finally {
    clock.mockRestore();
    schedule.mockRestore();
  }
});

it('reserves Selection colors for a selection across layers while its first walk runs', async () => {
  const fixture = await renderEditorFixture(<PrimaryPropertiesPanel />, {
    ids: [],
    nodes: largeSelection(400),
  });
  const section = () =>
    screen.queryByRole('button', { name: 'Selection colors' });
  const slices = sliceByHand();
  try {
    act(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget('outside')]),
    );
    // One plain layer has nothing to gather across layers: nothing reserved.
    expect(section()).toBeNull();
    act(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget('frame')]),
    );
    expect(slices.tasks.length).toBeGreaterThan(0);
    const reserved = section();
    expect(reserved).toBeTruthy();
    for (let step = 0; slices.tasks.length && step < 2_000; step++) {
      await act(async () => {
        slices.tasks.shift()!();
      });
    }
    expect(section()).toBe(reserved);
    expect(
      screen.getByRole('button', { name: 'Edit selection color 00FF00' }),
    ).toBeTruthy();
  } finally {
    slices.restore();
    await fixture.close();
  }
});

it('keeps selection colors editable while writes inside the selection keep them recomputing', async () => {
  const fixture = await renderEditorFixture(<PrimaryPropertiesPanel />, {
    ids: ['frame'],
    nodes: largeSelection(400),
  });
  const { user } = fixture;
  const opacity = () =>
    screen.getByRole<HTMLInputElement>('textbox', {
      name: 'Selection color 00FF00 opacity',
    });
  const lastOpacity = () =>
    fixture.graph.getNode('layer-399')?.components.fills?.fills[0]?.opacity;
  expect(
    await screen.findByRole('button', { name: 'Edit selection color 00FF00' }),
  ).toBeTruthy();
  const slices = sliceByHand();
  try {
    // An agent streaming inside the selection keeps the aggregate pending.
    act(() => fixture.graph.updateNode('layer-0', { name: 'streamed 0' }));
    expect(slices.tasks.length).toBeGreaterThan(0);
    await user.click(opacity());
    await user.clear(opacity());
    await user.type(opacity(), '50{Enter}');
    await vi.waitFor(() => expect(lastOpacity()).toBe(0.5));
    // A second edit right after one's own commit lands as well, while other
    // layers inside the selection are recolored.
    act(() => {
      fixture.graph.updateNode('layer-0', { name: 'streamed 1' });
      const slot = fixture.graph.ensureCollectionItemId('layer-1', 'fills', 0);
      if (slot)
        fixture.graph.updateCollectionItem('layer-1', 'fills', slot, {
          paint: { type: 'solid', color: BLUE },
        });
      else fixture.graph.updateComponent('layer-1', 'fills', solidFill(BLUE));
    });
    await user.click(opacity());
    await user.clear(opacity());
    await user.type(opacity(), '25{Enter}');
    await vi.waitFor(() => expect(lastOpacity()).toBe(0.25));
    expect(
      fixture.graph.getNode('layer-0')?.components.fills?.fills[0]?.opacity,
    ).not.toBe(0.25);
    // A peer recolors the edited layer: the stale row no longer edits it.
    const slot = fixture.graph.ensureCollectionItemId('layer-399', 'fills', 0)!;
    act(() =>
      fixture.graph.updateCollectionItem('layer-399', 'fills', slot, {
        paint: { type: 'solid', color: BLUE },
      }),
    );
    await user.click(opacity());
    await user.clear(opacity());
    await user.type(opacity(), '75{Enter}');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(
      fixture.graph.getNode('layer-399')?.components.fills?.fills[0],
    ).toMatchObject({ paint: { type: 'solid', color: BLUE }, opacity: 0.25 });
    await user.click(
      screen.getByRole('button', { name: 'Edit selection color 00FF00' }),
    );
    expect(await screen.findByRole('dialog')).toBeTruthy();
  } finally {
    slices.restore();
    await fixture.close();
  }
});
