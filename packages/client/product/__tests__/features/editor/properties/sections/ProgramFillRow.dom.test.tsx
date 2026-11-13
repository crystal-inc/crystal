import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { Fill, ProgramDefinition } from '@repo/paint';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { renderWithDoc } from '../../../../_test-utils';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

const NOISE: ProgramDefinition = {
  id: 'noise',
  name: 'Noise',
  role: 'fill',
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

function programFill(inputs: Record<string, number | boolean> = {}): Fill {
  return {
    paint: { type: 'program', programId: 'noise', inputs },
    opacity: 1,
    visible: true,
  };
}

function seed(fill: Fill, definition: ProgramDefinition | null = NOISE) {
  return (doc: WorkspaceDoc) => {
    if (definition) doc.programs.upsert(definition);
    const graph = attachLiveTestScene(doc).sceneGraph;
    const node = createTestNode('rect', { fills: { fills: [fill] } });
    node.id = 'a';
    graph.addNode(node);
  };
}

const render = (fill: Fill, definition: ProgramDefinition | null = NOISE) =>
  renderWithDoc(
    <PropertyPanelSelectionHarness ids={['a']} component={FillInputs} />,
    { setup: seed(fill, definition) },
  );

const storedInputs = (doc: WorkspaceDoc) => {
  const fills = doc.getPages()[0]!.sceneGraph.getNode('a')!.components.fills!
    .fills;
  const paint = fills[0]!.paint;
  return paint.type === 'program' ? paint.inputs : null;
};

const expand = (user: Awaited<ReturnType<typeof render>>['user']) =>
  user.click(screen.getByRole('button', { name: 'Noise knobs' }));

describe('ProgramFillRow', () => {
  it('shows the program name in the row', async () => {
    await render(programFill());
    expect(screen.getByText('Noise')).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: 'Noise knobs' })
        .getAttribute('aria-expanded'),
    ).toBe('false');
  });

  it('expanding shows one control per input in order', async () => {
    const { user } = await render(programFill({ amount: 30 }));
    expect(screen.queryByLabelText('Amount')).toBeNull();
    await expand(user);
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe(
      '30',
    );
    const labels = [
      screen.getByLabelText('Amount'),
      screen.getByRole('checkbox', { name: 'Enabled' }),
    ];
    expect(
      labels[0]!.compareDocumentPosition(labels[1]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('toggle knob commits immediately (undo restores)', async () => {
    const { user, doc } = await render(programFill({ amount: 30 }));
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
      const { user, doc } = await render(programFill({ amount: 30, on: true }));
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
      // Mid-gesture nothing is committed.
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
    const { user, doc } = await render(programFill({ amount: 30 }), null);
    expect(screen.getByText('Missing program')).toBeTruthy();
    expect(screen.queryByLabelText('Amount')).toBeNull();
    act(() => doc.programs.upsert(NOISE));
    await expand(user);
    expect(screen.getByLabelText('Amount')).toBeTruthy();
    expect(screen.queryByText('Missing program')).toBeNull();
  });

  it('a redefined program shows its new inputs and keeps unknown stored values', async () => {
    const { user, doc } = await render(programFill({ amount: 30, on: true }));
    await expand(user);
    act(() =>
      doc.programs.upsert({
        ...NOISE,
        name: 'Noise 2',
        inputs: [
          NOISE.inputs[0]!,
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
    expect((screen.getByLabelText('Scale') as HTMLInputElement).value).toBe(
      '4',
    );
    expect(screen.queryByRole('checkbox', { name: 'Enabled' })).toBeNull();
    // Editing a shown knob keeps the removed input's stored value.
    const amount = screen.getByLabelText('Amount');
    await user.click(amount);
    await user.clear(amount);
    await user.type(amount, '55{Enter}');
    await waitFor(() =>
      expect(storedInputs(doc)).toEqual({ amount: 55, on: true }),
    );
  });
});
