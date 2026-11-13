import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { Effect, ProgramDefinition } from '@repo/paint';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';
import { renderWithDoc } from '../../../../_test-utils';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

const GLOW: ProgramDefinition = {
  id: 'glow',
  name: 'Glow',
  role: 'effect',
  source: 'half4 main(float2 p) { return half4(1); }',
  inputs: [
    {
      name: 'amount',
      label: 'Amount',
      type: 'number',
      min: 0,
      max: 100,
      step: 1,
      default: 10,
    },
    { name: 'on', label: 'Enabled', type: 'toggle', default: false },
  ],
};

function programEffect(
  inputs: Record<string, number | boolean> = {},
  visible = true,
): Effect {
  return { type: 'program', programId: 'glow', inputs, visible };
}

function seed(effect: Effect, definition: ProgramDefinition | null = GLOW) {
  return (doc: WorkspaceDoc) => {
    if (definition) doc.programs.upsert(definition);
    const graph = attachLiveTestScene(doc).sceneGraph;
    const node = createTestNode('rect', { effects: { effects: [effect] } });
    node.id = 'a';
    graph.addNode(node);
  };
}

const render = (effect: Effect, definition: ProgramDefinition | null = GLOW) =>
  renderWithDoc(
    <PropertyPanelSelectionHarness ids={['a']} component={EffectsInputs} />,
    { setup: seed(effect, definition) },
  );

const stored = (doc: WorkspaceDoc) =>
  doc.getPages()[0]!.sceneGraph.getNode('a')!.components.effects!.effects;

const storedInputs = (doc: WorkspaceDoc) => {
  const effect = stored(doc)[0];
  return effect?.type === 'program' ? effect.inputs : null;
};

const expand = (user: Awaited<ReturnType<typeof render>>['user']) =>
  user.click(screen.getByRole('button', { name: 'Glow knobs' }));

describe('ProgramEffectRow', () => {
  it('shows the program name in the row', async () => {
    await render(programEffect());
    expect(screen.getByText('Glow')).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: 'Glow knobs' })
        .getAttribute('aria-expanded'),
    ).toBe('false');
  });

  it('expanding shows one control per input', async () => {
    const { user } = await render(programEffect({ amount: 30 }));
    expect(screen.queryByLabelText('Amount')).toBeNull();
    await expand(user);
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe(
      '30',
    );
    expect(screen.getByRole('checkbox', { name: 'Enabled' })).toBeTruthy();
  });

  it('toggle knob commits immediately (undo restores)', async () => {
    const { user, doc } = await render(programEffect({ amount: 30 }));
    await expand(user);
    doc.undo.stopCapturing();
    const depth = doc.undo.undoStackLength;
    await user.click(screen.getByRole('checkbox', { name: 'Enabled' }));
    await waitFor(() =>
      expect(storedInputs(doc)).toEqual({ amount: 30, on: true }),
    );
    expect(doc.undo.undoStackLength).toBe(depth + 1);
    act(() => doc.undo.undo());
    await waitFor(() => expect(storedInputs(doc)).toEqual({ amount: 30 }));
  });

  it('scrubbing a knob previews and commits one undo entry', async () => {
    const requestPointerLock = HTMLElement.prototype.requestPointerLock;
    HTMLElement.prototype.requestPointerLock = vi.fn();
    try {
      const { user, doc } = await render(
        programEffect({ amount: 30, on: true }),
      );
      await expand(user);
      doc.undo.stopCapturing();
      const depth = doc.undo.undoStackLength;
      const handle = screen.getByText('Amount');
      await user.pointer({
        target: handle,
        keys: '[MouseLeft>]',
        coords: { clientX: 100 },
      });
      for (const x of [105, 110, 120, 140]) {
        await user.pointer({ target: handle, coords: { clientX: x } });
      }
      expect(storedInputs(doc)).toEqual({ amount: 30, on: true });
      await user.pointer('[/MouseLeft]');
      await waitFor(() =>
        expect(storedInputs(doc)).toEqual({ amount: 70, on: true }),
      );
      expect(doc.undo.undoStackLength).toBe(depth + 1);
      act(() => doc.undo.undo());
      await waitFor(() =>
        expect(storedInputs(doc)).toEqual({ amount: 30, on: true }),
      );
    } finally {
      HTMLElement.prototype.requestPointerLock = requestPointerLock;
    }
  });

  it('missing definition shows a placeholder and knobs appear when it arrives', async () => {
    const { user, doc } = await render(programEffect({ amount: 30 }), null);
    expect(screen.getByText('Missing program')).toBeTruthy();
    expect(screen.queryByLabelText('Amount')).toBeNull();
    act(() => doc.programs.upsert(GLOW));
    await expand(user);
    expect(screen.getByLabelText('Amount')).toBeTruthy();
    expect(screen.queryByText('Missing program')).toBeNull();
  });

  it('a redefined program shows its new inputs and keeps unknown stored values', async () => {
    const { user, doc } = await render(programEffect({ amount: 30, on: true }));
    await expand(user);
    act(() =>
      doc.programs.upsert({
        ...GLOW,
        name: 'Glow 2',
        inputs: [
          GLOW.inputs[0]!,
          {
            name: 'scale',
            label: 'Scale',
            type: 'number',
            min: 1,
            max: 9,
            step: 1,
            default: 4,
          },
        ],
      }),
    );
    expect(await screen.findByLabelText('Scale')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Enabled' })).toBeNull();
    const amount = screen.getByLabelText('Amount');
    await user.click(amount);
    await user.clear(amount);
    await user.type(amount, '55{Enter}');
    await waitFor(() =>
      expect(storedInputs(doc)).toEqual({ amount: 55, on: true }),
    );
  });

  it('eye toggles visibility', async () => {
    const { user, doc } = await render(programEffect({ amount: 30 }));
    await user.click(screen.getByRole('button', { name: 'Hide effect 1' }));
    await waitFor(() => expect(stored(doc)[0]!.visible).toBe(false));
    await user.click(screen.getByRole('button', { name: 'Show effect 1' }));
    await waitFor(() => expect(stored(doc)[0]!.visible).toBe(true));
  });

  it('minus removes the effect', async () => {
    const { user, doc } = await render(programEffect({ amount: 30 }));
    await user.click(screen.getByRole('button', { name: 'Remove effect 1' }));
    await waitFor(() => expect(stored(doc)).toHaveLength(0));
  });
});
