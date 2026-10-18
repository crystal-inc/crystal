import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { createTestNode } from '@repo/engine/testing';
import {
  createBehaviorEntry,
  MAX_BEHAVIOR_CODE_BYTES,
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
} from '@repo/engine/nodes';
import {
  PropertyPanelSelectionHarness,
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';
import { seedBehaviorScene } from '@test/_behaviorScene';
import { renderWithDoc } from '../../../../_test-utils';
import { BehaviorSection } from '@/features/editor/ui/properties/sections/BehaviorSection';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { useFocusTwinReportStore } from '@/features/focus-mode/core/stores/focusTwinReport';

async function renderSection(
  ids: readonly string[],
  seed?: (graph: import('@repo/engine/scene').SceneGraph) => void,
) {
  let seeded!: ReturnType<typeof seedBehaviorScene>;
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={ids} component={BehaviorSection} />,
    {
      setup: (doc) => {
        const graph = attachLiveTestScene(doc).sceneGraph;
        seeded = seedBehaviorScene(graph);
        graph.addNode({ ...createTestNode('rect'), id: 'r', name: 'r' });
        graph.addNode({ ...createTestNode('slice'), id: 'slice' });
        graph.addNode({
          ...createTestNode('frame'),
          id: 'landing',
          name: 'Landing',
        });
        seed?.(graph);
      },
    },
  );
  const graph = utils.doc.getPages()[0]!.sceneGraph;
  utils.doc.undo.stopCapturing();
  return {
    ...utils,
    graph,
    ...seeded,
    readEntries: (id = 'r') =>
      graph.getNode(id)?.components.behavior?.entries ?? [],
  };
}

/** Open entry `n`'s row disclosure, then (optionally) its quiet "Code" one. */
async function openEntry(user: UserEvent, n: number, { code = false } = {}) {
  const group = await screen.findByRole('group', { name: `Behavior ${n}` });
  await user.click(within(group).getByRole('button', { expanded: false }));
  if (code) await user.click(within(group).getByRole('button', { name: 'Code' }));
}

afterEach(() => {
  cleanup();
  clearLiveTestScene();
  useFocusTwinReportStore.getState().resetSession();
});

describe('BehaviorSection', () => {
  it('shows an empty section with an add action on an element', async () => {
    await renderSection(['r']);
    expect(screen.getByRole('button', { name: 'Add behavior' })).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
  });

  it('adds, expands and edits an entry; each change is one undo entry', async () => {
    const { user, doc, readEntries } = await renderSection(['r']);
    await user.click(screen.getByRole('button', { name: 'Add behavior' }));
    await waitFor(() => expect(readEntries()).toHaveLength(1));
    const afterAdd = doc.undo.undoStackLength;

    await openEntry(user, 1, { code: true });
    await user.type(screen.getByLabelText('Behavior 1 title'), 'Lift{Enter}');
    await waitFor(() => expect(readEntries()[0]!.title).toBe('Lift'));
    await user.click(screen.getByRole('combobox', { name: 'Behavior 1 kind' }));
    await user.click(screen.getByRole('option', { name: 'Hover' }));
    await waitFor(() => expect(readEntries()[0]!.kind).toBe('hover'));
    await user.click(screen.getByLabelText('Behavior 1 CSS'));
    await user.keyboard('&:hover {{ scale: 1.08 }');
    await user.tab();

    await waitFor(() =>
      expect(readEntries()).toMatchObject([
        { kind: 'hover', title: 'Lift', css: '&:hover { scale: 1.08 }' },
      ]),
    );
    expect(doc.undo.undoStackLength).toBe(afterAdd + 3);
    expect(doc.undo.peekUndoLabel()).toBe('Edit behavior');
  });

  it('shows a frame picker only for navigate', async () => {
    const { user, readEntries } = await renderSection(['r']);
    await user.click(screen.getByRole('button', { name: 'Add behavior' }));
    await openEntry(user, 1, { code: true });
    expect(
      screen.queryByRole('combobox', { name: 'Behavior 1 target frame' }),
    ).toBeNull();

    await user.click(screen.getByRole('combobox', { name: 'Behavior 1 kind' }));
    await user.click(screen.getByRole('option', { name: 'Navigate' }));
    await user.click(
      await screen.findByRole('combobox', { name: 'Behavior 1 target frame' }),
    );
    const options = screen
      .getAllByRole('option')
      .map((option) => option.textContent?.trim());
    expect(options).toContain('Landing');
    expect(options).toContain('page');
    expect(options).not.toContain('r');
    await user.click(screen.getByRole('option', { name: 'Landing' }));
    await waitFor(() =>
      expect(readEntries()).toMatchObject([
        { kind: 'navigate', navigate: { frameId: 'landing' } },
      ]),
    );
  });

  it('toggles enabled from the eye and deletes from the row', async () => {
    const { user, readEntries } = await renderSection(['r']);
    await user.click(screen.getByRole('button', { name: 'Add behavior' }));
    await user.click(
      await screen.findByRole('button', { name: 'Disable behavior 1' }),
    );
    await waitFor(() => expect(readEntries()[0]!.enabled).toBe(false));
    await user.click(
      await screen.findByRole('button', { name: 'Enable behavior 1' }),
    );
    await waitFor(() => expect(readEntries()[0]!.enabled).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Remove behavior 1' }));
    await waitFor(() => expect(readEntries()).toEqual([]));
    expect(screen.getByText('—')).toBeTruthy();
  });

  it('on a frame lists own entries, then descendants with owner name, ×n and a jump control', async () => {
    const { user } = await renderSection(['page']);
    await user.click(screen.getByRole('button', { name: 'Add behavior' }));
    await screen.findByRole('group', { name: 'Behavior 1' });

    const lift = screen.getByRole('group', { name: 'Lift ×3' });
    expect(lift.textContent).toContain('c1');
    expect(lift.textContent).toContain('+2');
    expect(screen.getByRole('group', { name: 'Bounce' }).textContent).toContain(
      'Surface',
    );
    const groups = screen
      .getAllByRole('group')
      .map((group) => group.getAttribute('aria-label'));
    expect(groups.indexOf('Behavior 1')).toBeLessThan(groups.indexOf('Lift ×3'));

    await user.click(screen.getByRole('button', { name: 'Select Lift owners' }));
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['c1', 'c2', 'c3']);
  });

  it('a warning row removes the dangling entry', async () => {
    const { user, readEntries } = await renderSection(['page']);
    expect(screen.getByText('Navigate target missing')).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'Remove broken behavior on cta' }),
    );
    await waitFor(() => expect(readEntries('cta')).toEqual([]));
  });

  it('splits an entry the live twin reported into its own warning row', async () => {
    const { liftEntryIds } = await renderSection(['page']);
    act(() =>
      useFocusTwinReportStore.getState().addDiagnostic({
        entryId: liftEntryIds[1]!,
        nodeId: 'c2',
        message: 'el is null',
      }),
    );
    expect(await screen.findByText('el is null')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Lift ×2' })).toBeTruthy();
  });

  it('aggregates a multi-selection like a container', async () => {
    await renderSection(['c1', 'cta']);
    expect(screen.queryByRole('button', { name: 'Add behavior' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Behavior 1' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Lift' }).textContent).toContain(
      'c1',
    );
    expect(
      screen.getByRole('button', { name: 'Remove broken behavior on cta' }),
    ).toBeTruthy();
  });

  it('shows an instance read-only with the component hint', async () => {
    await renderSection(['i']);
    expect(screen.getByText('Behavior is edited on the component.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add behavior' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Bounce' })).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /Remove broken behavior/ }),
    ).toBeNull();
  });

  it('is absent for a slice', async () => {
    await renderSection(['slice']);
    expect(screen.queryByText('Behavior')).toBeNull();
  });

  it('counts code bytes and keeps an over-limit draft on screen without writing it', async () => {
    const { user, readEntries } = await renderSection(['r'], (graph) =>
      graph.updateComponent('r', 'behavior', {
        entries: [createBehaviorEntry({ kind: 'custom', css: 'a{}' })],
      }),
    );
    await openEntry(user, 1, { code: true });
    expect(screen.getByText('3 / 16,384 bytes')).toBeTruthy();

    const css = screen.getByLabelText('Behavior 1 CSS') as HTMLTextAreaElement;
    await user.clear(css);
    await user.click(css);
    await user.paste('é'.repeat(MAX_BEHAVIOR_CODE_BYTES / 2 + 1));
    await user.tab();

    expect(
      screen.getByText('16,386 / 16,384 bytes — over the limit, not saved'),
    ).toBeTruthy();
    expect(css.getAttribute('aria-invalid')).toBe('true');
    expect(css.value).toHaveLength(MAX_BEHAVIOR_CODE_BYTES / 2 + 1);
    expect(readEntries()[0]!.css).toBe('a{}');
  });

  it('disables Add behavior at the per-node maximum', async () => {
    await renderSection(['r'], (graph) =>
      graph.updateComponent('r', 'behavior', {
        entries: Array.from({ length: MAX_BEHAVIOR_ENTRIES_PER_NODE }, () =>
          createBehaviorEntry({ kind: 'custom' }),
        ),
      }),
    );
    expect(
      (screen.getByRole('button', { name: 'Add behavior' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('shows a refused write inline instead of failing silently', async () => {
    const { user, readEntries } = await renderSection(['page'], (graph) =>
      graph.updateComponent('cta', 'appearance', { locked: true }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Remove broken behavior on cta' }),
    );
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      expect.stringContaining("can't be edited (locked)"),
    );
    expect(readEntries('cta')).toHaveLength(1);
  });

  it('drops a shown failure when the selection changes', async () => {
    const { user, rerender } = await renderSection(['page'], (graph) =>
      graph.updateComponent('cta', 'appearance', { locked: true }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Remove broken behavior on cta' }),
    );
    expect(await screen.findByRole('alert')).toBeTruthy();

    rerender(
      <PropertyPanelSelectionHarness ids={['r']} component={BehaviorSection} />,
    );
    expect(await screen.findByRole('button', { name: 'Add behavior' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

