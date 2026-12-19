import { act, screen, waitFor } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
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
  fills: [
    { visible: true, opacity: 1, paint: { type: 'solid' as const, color } },
  ],
});

/** A selected frame whose last descendant carries a colour. */
function largeSelection(childCount: number) {
  return [
    { ...createNode('frame', { transform: { x: 23 } }), id: 'frame' },
    { ...createNode('frame'), id: 'inner-frame', parentId: 'frame' },
    ...Array.from({ length: childCount }, (_, index) => ({
      ...createNode(
        'rect',
        index === childCount - 1 ? { fills: solidFill(GREEN) } : undefined,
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
    nodes: largeSelection(childCount),
  });
  const childReads = vi.spyOn(fixture.graph, 'getChildIds');
  const tasks: (() => void)[] = [];
  const schedule = vi
    .spyOn(MAIN_THREAD_WRITE_SLICES, 'yield')
    .mockImplementation(() => new Promise((resolve) => tasks.push(resolve)));
  // Charge one millisecond per work check to make the first budget reproducible.
  let time = performance.now();
  let measureFirstSlice = true;
  const clock = vi
    .spyOn(performance, 'now')
    .mockImplementation(() => (measureFirstSlice ? time++ : time));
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
      await act(async () => {
        tasks.shift()!();
      });
    }
    expect(
      screen.getByRole('button', {
        name: 'Edit selection color 00FF00',
      }),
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
      act(() =>
        fixture.graph.updateNode('outside', { name: `outside ${step}` }),
      );
    }
    expect(
      screen.getByRole('button', { name: 'Edit selection color 00FF00' }),
    ).toBeTruthy();
  } finally {
    slices.restore();
    await fixture.close();
  }
});

it('shows the previous selection colors until a recolor finishes aggregating', async () => {
  const childCount = 400;
  const fixture = await renderEditorFixture(<PrimaryPropertiesPanel />, {
    ids: ['frame'],
    nodes: largeSelection(childCount),
  });
  expect(
    await screen.findByRole('button', { name: 'Edit selection color 00FF00' }),
  ).toBeTruthy();
  const slices = sliceByHand();
  try {
    act(() => {
      fixture.graph.updateCollectionItem(
        `layer-${childCount - 1}`,
        'fills',
        'fill-0',
        {
          paint: { type: 'solid', color: BLUE },
        },
      );
    });
    expect(slices.tasks.length).toBeGreaterThan(0);
    expect(
      screen.getByRole('button', { name: 'Edit selection color 00FF00' }),
    ).toBeTruthy();
    for (let step = 0; slices.tasks.length && step < 2_000; step++) {
      await act(async () => {
        slices.tasks.shift()!();
      });
    }
    expect(
      screen.getByRole('button', { name: 'Edit selection color 0000FF' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Edit selection color 00FF00' }),
    ).toBeNull();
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
      await screen.findByRole('button', {
        name: 'Edit selection color 00FF00',
      }),
    ).toBeTruthy();
    act(() =>
      fixture.graph.updateCollectionItem('layer-2', 'fills', 'fill-0', {
        paint: { type: 'solid', color: BLUE },
      }),
    );
    expect(
      await screen.findByRole('button', {
        name: 'Edit selection color 0000FF',
      }),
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

it('preserves legacy behavior when editing a layer without offering behavior controls', async () => {
  const behavior = {
    entries: [
      {
        id: 'legacy',
        kind: 'hover',
        title: 'Lift',
        enabled: true,
        css: '&:hover{scale:1.02}',
      },
    ],
  } as const;
  const fixture = await renderEditorFixture(<PrimaryPropertiesPanel />, {
    nodes: [{ ...createNode('rect', { behavior }), id: 'card' }],
  });
  try {
    expect(screen.queryByRole('button', { name: 'Add behavior' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Behavior 1' })).toBeNull();
    const x = screen.getByLabelText('X');
    await fixture.user.click(x);
    await fixture.user.clear(x);
    await fixture.user.type(x, '42{Enter}');
    await waitFor(() =>
      expect(fixture.graph.getNode('card')?.components.transform.x).toBe(42),
    );
    expect(fixture.graph.getNode('card')?.components.behavior).toEqual(
      behavior,
    );
  } finally {
    await fixture.close();
  }
});

it('keeps Selection colors present while a new selection across layers is first walked', async () => {
  const fixture = await renderEditorFixture(<PrimaryPropertiesPanel />, {
    ids: [],
    nodes: largeSelection(400),
  });
  const section = () =>
    screen.queryByRole('button', { name: 'Selection colors' });
  const slices = sliceByHand();
  try {
    act(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget('frame')]),
    );
    expect(slices.tasks.length).toBeGreaterThan(0);
    const present = section();
    expect(present).toBeTruthy();
    for (let step = 0; slices.tasks.length && step < 2_000; step++) {
      await act(async () => {
        slices.tasks.shift()!();
      });
      expect(section()).toBe(present);
    }
    expect(
      screen.getByRole('button', { name: 'Edit selection color 00FF00' }),
    ).toBeTruthy();
  } finally {
    slices.restore();
    await fixture.close();
  }
});
