import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { createTestNode } from '@repo/engine/testing';
import { createBehaviorEntry, type BehaviorEntry } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import {
  PropertyPanelSelectionHarness,
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';
import { seedBehaviorScene } from '@test/_behaviorScene';
import { createFakeAgentSessionService } from '@test/features/agent/_fakeAgentSessionService';
import { renderWithProductData } from '../../../../_test-utils';
import { BehaviorSection } from '@/features/editor/ui/properties/sections/BehaviorSection';
import { useBehaviorRewriteStore } from '@/features/editor/core/stores/behaviorRewrite';
import { useFocusTwinReportStore } from '@/features/focus-mode/core/stores/focusTwinReport';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';

const LIFT = createBehaviorEntry({
  kind: 'hover',
  title: 'Lift',
  description: 'Lifts the card on hover.',
  css: 'transition: transform var(--duration); &:hover { transform: translateY(calc(var(--lift) * -1)) }',
  params: [
    { key: 'lift', label: 'Lift', type: 'number', value: 4, unit: 'px', min: 0, max: 24, step: 1 },
    { key: 'tint', label: 'Tint', type: 'color', value: '#FF0000' },
    { key: 'easing', label: 'Easing', type: 'select', value: 'ease-out', options: ['ease-out', 'linear'] },
    { key: 'shadow', label: 'Shadow', type: 'toggle', value: false },
  ],
});
const PRESS = createBehaviorEntry({ kind: 'press', title: 'Squish' });

async function renderEntries(
  entries: readonly BehaviorEntry[] = [LIFT, PRESS],
  ids: readonly string[] = ['r'],
) {
  const fake = createFakeAgentSessionService();
  const utils = await renderWithProductData(
    <PropertyPanelSelectionHarness ids={ids} component={BehaviorSection} />,
    {
      agentService: fake.service,
      setup: (doc) => {
        const graph: SceneGraph = attachLiveTestScene(doc).sceneGraph;
        seedBehaviorScene(graph);
        graph.addNode({
          ...createTestNode('rect', { behavior: { entries: [...entries] } }),
          id: 'r',
          name: 'r',
        });
      },
    },
  );
  const graph = utils.doc.getPages()[0]!.sceneGraph;
  utils.doc.undo.stopCapturing();
  const read = () => graph.getNode('r')?.components.behavior?.entries ?? [];
  const param = (key: string) =>
    read()[0]!.params!.find((candidate) => candidate.key === key)!.value;
  return { ...utils, fake, graph, read, param };
}

function row(n: number) {
  return within(screen.getByRole('group', { name: `Behavior ${n}` }));
}

async function open(user: UserEvent, n: number) {
  await user.click(row(n).getByRole('button', { expanded: false }));
}

afterEach(() => {
  cleanup();
  clearLiveTestScene();
  useFocusTwinReportStore.getState().resetSession();
  useBehaviorRewriteStore.setState({ byEntry: {} });
});

describe('BehaviorSection — entry row', () => {
  it('shows a collapsed row as trigger · title · eye · minus, with no details', async () => {
    await renderEntries();
    const lift = row(1);
    const disclosure = lift.getByRole('button', {
      expanded: false,
      description: 'Hover',
    });
    expect(disclosure.textContent).toBe('Lift');
    expect(lift.getByRole('button', { name: 'Disable behavior 1' })).toBeTruthy();
    expect(lift.getByRole('button', { name: 'Remove behavior 1' })).toBeTruthy();
    expect(screen.queryByLabelText('Behavior 1 description')).toBeNull();
    expect(screen.queryByLabelText('Behavior 1 CSS')).toBeNull();
    expect(row(2).getByRole('button', { description: 'Press' })).toBeTruthy();
  });

  it('expands one entry at a time and collapses on a second click', async () => {
    const { user } = await renderEntries();
    await open(user, 1);
    expect(row(1).getByRole('button', { expanded: true })).toBeTruthy();
    expect(screen.getByLabelText('Behavior 1 description')).toHaveProperty(
      'value',
      'Lifts the card on hover.',
    );

    await open(user, 2);
    expect(screen.queryByLabelText('Behavior 1 description')).toBeNull();
    expect(screen.getByLabelText('Behavior 2 description')).toBeTruthy();

    await user.click(row(2).getByRole('button', { expanded: true }));
    expect(screen.queryByLabelText('Behavior 2 description')).toBeNull();
  });

  it('keeps the code editor behind a quiet Code disclosure', async () => {
    const { user, read } = await renderEntries();
    await open(user, 1);
    expect(screen.queryByLabelText('Behavior 1 CSS')).toBeNull();
    await user.click(row(1).getByRole('button', { name: 'Code' }));
    const css = screen.getByLabelText('Behavior 1 CSS') as HTMLTextAreaElement;
    expect(css.value).toBe(LIFT.css);
    await user.clear(css);
    await user.type(css, 'opacity: 1');
    await user.tab();
    await waitFor(() => expect(read()[0]!.css).toBe('opacity: 1'));
  });

  it('commits a typed number param clamped to its range as one undo entry', async () => {
    const { user, doc, param } = await renderEntries();
    await open(user, 1);
    const before = doc.undo.undoStackLength;
    const lift = screen.getByLabelText('Behavior 1 Lift') as HTMLInputElement;
    await user.click(lift);
    // The field turns editable a frame after its click.
    await act(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    await user.clear(lift);
    await user.type(lift, '50{Enter}');
    await waitFor(() => expect(param('lift')).toBe(24));
    await awaitWorkspaceActionsIdle(doc);
    expect(doc.undo.undoStackLength).toBe(before + 1);
    expect(doc.undo.peekUndoLabel()).toBe('Edit behavior');
    expect(lift.value).toBe('24');
  });

  it('previews a scrubbed number param and commits it once on release', async () => {
    const { user, doc, localScene, param } = await renderEntries();
    await open(user, 1);
    const before = doc.undo.undoStackLength;
    const proto = HTMLElement.prototype as { requestPointerLock?: () => void };
    const original = proto.requestPointerLock;
    proto.requestPointerLock = function (this: HTMLElement) {
      Object.defineProperty(document, 'pointerLockElement', {
        configurable: true,
        value: this,
      });
    };
    try {
      const label = row(1).getByText('Lift', { ignore: 'button span' });
      fireEvent.pointerDown(label);
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: 6 }));
      });
      const previewed =
        localScene.getEffectiveNode('r')?.components.behavior?.entries[0]
          ?.params?.[0]?.value;
      expect(previewed).toBeGreaterThan(4);
      expect(param('lift')).toBe(4);

      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: 5000 }));
      });
      act(() => window.dispatchEvent(new MouseEvent('mouseup')));
      await awaitWorkspaceActionsIdle(doc);
      await waitFor(() => expect(param('lift')).toBe(24));
      expect(doc.undo.undoStackLength).toBe(before + 1);
    } finally {
      proto.requestPointerLock = original;
      Object.defineProperty(document, 'pointerLockElement', {
        configurable: true,
        value: null,
      });
    }
  });

  it('commits colour, select and toggle params', async () => {
    const { user, param } = await renderEntries();
    await open(user, 1);

    await user.click(screen.getByRole('button', { name: 'Behavior 1 Tint' }));
    const hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '0000FF{Enter}');
    await waitFor(() => expect(String(param('tint')).toLowerCase()).toBe('#0000ff'));

    await user.click(screen.getByRole('combobox', { name: 'Behavior 1 Easing' }));
    await user.click(screen.getByRole('option', { name: 'linear' }));
    await waitFor(() => expect(param('easing')).toBe('linear'));

    await user.click(screen.getByRole('checkbox', { name: 'Behavior 1 Shadow' }));
    await waitFor(() => expect(param('shadow')).toBe(true));
  });

  it('hands an Entered description to a new agent task naming the node and entry', async () => {
    const { user, fake, read } = await renderEntries();
    await open(user, 1);
    const description = screen.getByLabelText('Behavior 1 description');
    await user.clear(description);
    await user.type(description, 'Lift higher{Shift>}{Enter}{/Shift}and faster{Enter}');

    await waitFor(() => expect(fake.service.sendMessage).toHaveBeenCalledTimes(1));
    expect(fake.service.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ model: expect.objectContaining({ id: 'crystal:e2e:scripted' }) }),
    );
    const sent = vi.mocked(fake.service.sendMessage).mock.calls[0]![0];
    expect(sent.editorContext.selectedIds).toEqual(['r']);
    expect(sent.text).toContain('node "r"');
    expect(sent.text).toContain(`Entry id: "${LIFT.id}"`);
    expect(sent.text).toContain(JSON.stringify('Lift higher\nand faster'));
    // Nothing is written by the panel itself.
    expect(read()[0]!.description).toBe('Lifts the card on hover.');

    // Working while the turn runs: spinner status, read-only description.
    expect(await screen.findByRole('status')).toHaveProperty(
      'textContent',
      expect.stringContaining('rewriting'),
    );
    expect(description).toHaveProperty('readOnly', true);
    expect(row(1).getByRole('button', { expanded: true }).getAttribute('aria-busy')).toBe('true');

    const { sessionId, turnId } = await sessionOf(fake);
    act(() => fake.emit(sessionId, turnId, { kind: 'turn.completed' }));
    await waitFor(() => expect(description).toHaveProperty('readOnly', false));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('starts the rewrite from Apply, and shows a failed turn inline', async () => {
    const { user, fake } = await renderEntries();
    await open(user, 1);
    const description = screen.getByLabelText('Behavior 1 description');
    await user.clear(description);
    await user.type(description, 'Bounce instead');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(fake.service.sendMessage).toHaveBeenCalledTimes(1));
    expect(vi.mocked(fake.service.sendMessage).mock.calls[0]![0].text).toContain(
      JSON.stringify('Bounce instead'),
    );

    const { sessionId, turnId } = await sessionOf(fake);
    act(() => fake.emit(sessionId, turnId, { kind: 'turn.failed', code: 'model-overloaded' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(description).toHaveProperty('readOnly', false);
  });

  it('keeps focus in the description when Apply is pressed, as WebKit does not focus a clicked button', async () => {
    const { user } = await renderEntries();
    await open(user, 1);
    const description = screen.getByLabelText('Behavior 1 description');
    await user.clear(description);
    await user.type(description, 'Bounce instead');
    // A pointerdown that is not prevented would move focus off the field in
    // WebKit with no relatedTarget, dropping the draft before the click lands.
    expect(fireEvent.pointerDown(screen.getByRole('button', { name: 'Apply' }))).toBe(false);
  });

  it('restores the stored description on blur and on Escape, starting nothing', async () => {
    const { user, fake } = await renderEntries();
    await open(user, 1);
    const description = screen.getByLabelText('Behavior 1 description') as HTMLTextAreaElement;

    await user.clear(description);
    await user.type(description, 'Something else');
    await user.click(screen.getByLabelText('Behavior 1 Lift'));
    expect(description.value).toBe('Lifts the card on hover.');

    await user.clear(description);
    await user.type(description, 'Other{Escape}');
    expect(description.value).toBe('Lifts the card on hover.');
    expect(fake.service.sendMessage).not.toHaveBeenCalled();
  });

  it('keeps aggregate rows read-only in the same row style', async () => {
    await renderEntries([LIFT], ['page']);
    const aggregate = within(
      screen.getByRole('group', { name: 'Lift ×3', description: 'Hover' }),
    );
    expect(aggregate.queryByRole('button', { expanded: false })).toBeNull();
    expect(aggregate.queryByRole('textbox')).toBeNull();
    expect(aggregate.getByRole('button', { name: 'Select Lift owners' })).toBeTruthy();
  });
});

async function sessionOf(fake: ReturnType<typeof createFakeAgentSessionService>) {
  const sessionId = (await vi.mocked(fake.service.createSession).mock.results[0]!.value)
    .sessionId as string;
  const { turnId } = await vi.mocked(fake.service.sendMessage).mock.results[0]!.value;
  return { sessionId, turnId: turnId as string };
}
