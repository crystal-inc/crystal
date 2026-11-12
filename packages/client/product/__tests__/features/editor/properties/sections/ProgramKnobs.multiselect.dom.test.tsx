import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type {
  Effect,
  Fill,
  ProgramDefinition,
  ProgramInputValue,
} from '@repo/paint';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';
import { renderWithDoc } from '../../../../_test-utils';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

type Inputs = Record<string, ProgramInputValue>;

const knobs: ProgramDefinition['inputs'] = [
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
];

const source = 'half4 main(float2 p) { return half4(1); }';
const NOISE: ProgramDefinition = {
  id: 'noise',
  name: 'Noise',
  role: 'fill',
  source,
  inputs: knobs,
};
const GRAIN: ProgramDefinition = { ...NOISE, id: 'grain', name: 'Grain' };
const GLOW: ProgramDefinition = {
  id: 'glow',
  name: 'Glow',
  role: 'effect',
  source,
  inputs: knobs,
};
const HAZE: ProgramDefinition = { ...GLOW, id: 'haze', name: 'Haze' };

const programFill = (programId: string, inputs: Inputs): Fill => ({
  paint: { type: 'program', programId, inputs },
  opacity: 1,
  visible: true,
});

const programEffect = (programId: string, inputs: Inputs): Effect => ({
  type: 'program',
  programId,
  inputs,
  visible: true,
});

function seed(layers: Record<string, { fills?: Fill[]; effects?: Effect[] }>) {
  return (doc: WorkspaceDoc) => {
    for (const definition of [NOISE, GRAIN, GLOW, HAZE])
      doc.programs.upsert(definition);
    const graph = attachLiveTestScene(doc).sceneGraph;
    for (const [id, layer] of Object.entries(layers)) {
      const node = createTestNode('rect', {
        fills: { fills: layer.fills ?? [] },
        ...(layer.effects ? { effects: { effects: layer.effects } } : {}),
      });
      node.id = id;
      graph.addNode(node);
    }
  };
}

const renderFills = (layers: Record<string, Fill>) =>
  renderWithDoc(
    <PropertyPanelSelectionHarness
      ids={Object.keys(layers)}
      component={FillInputs}
    />,
    {
      setup: seed(
        Object.fromEntries(
          Object.entries(layers).map(([id, fill]) => [id, { fills: [fill] }]),
        ),
      ),
    },
  );

const renderEffects = (layers: Record<string, Effect>) =>
  renderWithDoc(
    <PropertyPanelSelectionHarness
      ids={Object.keys(layers)}
      component={EffectsInputs}
    />,
    {
      setup: seed(
        Object.fromEntries(
          Object.entries(layers).map(([id, effect]) => [
            id,
            { effects: [effect] },
          ]),
        ),
      ),
    },
  );

const node = (doc: WorkspaceDoc, id: string) =>
  doc.getPages()[0]!.sceneGraph.getNode(id)!;

const fillInputs = (doc: WorkspaceDoc, id: string) => {
  const paint = node(doc, id).components.fills!.fills[0]!.paint;
  return paint.type === 'program' ? paint.inputs : null;
};

const effectInputs = (doc: WorkspaceDoc, id: string) => {
  const effect = node(doc, id).components.effects!.effects[0]!;
  return effect.type === 'program' ? effect.inputs : null;
};

describe('program knobs across a selection — fills', () => {
  it('shows Mixed for a differing knob and the value for a common one', async () => {
    const { user } = await renderFills({
      a: programFill('noise', { amount: 30, on: true }),
      b: programFill('noise', { amount: 60, on: true }),
    });
    expect(screen.queryByRole('button', { name: 'Replace mixed fills' })).toBe(
      null,
    );
    await user.click(screen.getByRole('button', { name: 'Noise knobs' }));
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    expect(amount.value).toBe('');
    expect(amount.placeholder).toBe('Mixed');
    expect(
      (screen.getByRole('checkbox', { name: 'Enabled' }) as HTMLInputElement)
        .checked,
    ).toBe(true);
  });

  it('compares values after clamping to the spec', async () => {
    const { user } = await renderFills({
      a: programFill('noise', { amount: 100 }),
      b: programFill('noise', { amount: 250 }),
    });
    await user.click(screen.getByRole('button', { name: 'Noise knobs' }));
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe(
      '100',
    );
  });

  it('editing the Mixed knob writes the value to every layer', async () => {
    const { user, doc } = await renderFills({
      a: programFill('noise', { amount: 30, on: true }),
      b: programFill('noise', { amount: 60, on: false }),
    });
    await user.click(screen.getByRole('button', { name: 'Noise knobs' }));
    const amount = screen.getByLabelText('Amount');
    await user.click(amount);
    await user.type(amount, '50{Enter}');
    await waitFor(() => {
      expect(fillInputs(doc, 'a')).toEqual({ amount: 50, on: true });
      expect(fillInputs(doc, 'b')).toEqual({ amount: 50, on: false });
    });
  });

  it('editing a common knob writes every target (one undo entry)', async () => {
    const { user, doc } = await renderFills({
      a: programFill('noise', { amount: 30, on: true }),
      b: programFill('noise', { amount: 60, on: true }),
    });
    await user.click(screen.getByRole('button', { name: 'Noise knobs' }));
    doc.undo.stopCapturing();
    const depth = doc.undo.undoStackLength;
    await user.click(screen.getByRole('checkbox', { name: 'Enabled' }));
    await waitFor(() => {
      expect(fillInputs(doc, 'a')).toEqual({ amount: 30, on: false });
      expect(fillInputs(doc, 'b')).toEqual({ amount: 60, on: false });
    });
    expect(doc.undo.undoStackLength).toBe(depth + 1);
    act(() => doc.undo.undo());
    await waitFor(() => {
      expect(fillInputs(doc, 'a')).toEqual({ amount: 30, on: true });
      expect(fillInputs(doc, 'b')).toEqual({ amount: 60, on: true });
    });
  });

  it('scrubbing a common knob previews and commits one undo entry for every layer', async () => {
    const requestPointerLock = HTMLElement.prototype.requestPointerLock;
    HTMLElement.prototype.requestPointerLock = vi.fn();
    try {
      const { user, doc } = await renderFills({
        a: programFill('noise', { amount: 30, on: true }),
        b: programFill('noise', { amount: 30, on: false }),
      });
      await user.click(screen.getByRole('button', { name: 'Noise knobs' }));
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
      expect(fillInputs(doc, 'a')).toEqual({ amount: 30, on: true });
      await user.pointer('[/MouseLeft]');
      await waitFor(() => {
        expect(fillInputs(doc, 'a')).toEqual({ amount: 70, on: true });
        expect(fillInputs(doc, 'b')).toEqual({ amount: 70, on: false });
      });
      expect(doc.undo.undoStackLength).toBe(depth + 1);
      act(() => doc.undo.undo());
      await waitFor(() => {
        expect(fillInputs(doc, 'a')).toEqual({ amount: 30, on: true });
        expect(fillInputs(doc, 'b')).toEqual({ amount: 30, on: false });
      });
    } finally {
      HTMLElement.prototype.requestPointerLock = requestPointerLock;
    }
  });

  it('layers using different programs at a row show Mixed and no knobs', async () => {
    await renderFills({
      a: programFill('noise', { amount: 30 }),
      b: programFill('grain', { amount: 30 }),
    });
    expect(screen.getByText('Mixed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /knobs$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Replace mixed fills' })).toBe(
      null,
    );
    expect(screen.queryByLabelText('Amount')).toBeNull();
  });
});

describe('program knobs across a selection — effects', () => {
  it('shows Mixed for a differing knob and the value for a common one', async () => {
    const { user } = await renderEffects({
      a: programEffect('glow', { amount: 30, on: true }),
      b: programEffect('glow', { amount: 60, on: true }),
    });
    await user.click(screen.getByRole('button', { name: 'Glow knobs' }));
    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    expect(amount.value).toBe('');
    expect(amount.placeholder).toBe('Mixed');
    expect(
      (screen.getByRole('checkbox', { name: 'Enabled' }) as HTMLInputElement)
        .checked,
    ).toBe(true);
  });

  it('editing the Mixed knob writes the value to every layer', async () => {
    const { user, doc } = await renderEffects({
      a: programEffect('glow', { amount: 30, on: true }),
      b: programEffect('glow', { amount: 60, on: false }),
    });
    await user.click(screen.getByRole('button', { name: 'Glow knobs' }));
    const amount = screen.getByLabelText('Amount');
    await user.click(amount);
    await user.type(amount, '50{Enter}');
    await waitFor(() => {
      expect(effectInputs(doc, 'a')).toEqual({ amount: 50, on: true });
      expect(effectInputs(doc, 'b')).toEqual({ amount: 50, on: false });
    });
  });

  it('editing a common knob writes every target (one undo entry)', async () => {
    const { user, doc } = await renderEffects({
      a: programEffect('glow', { amount: 30, on: true }),
      b: programEffect('glow', { amount: 60, on: true }),
    });
    await user.click(screen.getByRole('button', { name: 'Glow knobs' }));
    doc.undo.stopCapturing();
    const depth = doc.undo.undoStackLength;
    await user.click(screen.getByRole('checkbox', { name: 'Enabled' }));
    await waitFor(() => {
      expect(effectInputs(doc, 'a')).toEqual({ amount: 30, on: false });
      expect(effectInputs(doc, 'b')).toEqual({ amount: 60, on: false });
    });
    expect(doc.undo.undoStackLength).toBe(depth + 1);
    act(() => doc.undo.undo());
    await waitFor(() => {
      expect(effectInputs(doc, 'a')).toEqual({ amount: 30, on: true });
      expect(effectInputs(doc, 'b')).toEqual({ amount: 60, on: true });
    });
  });

  it('layers using different programs at a row show Mixed and no knobs', async () => {
    await renderEffects({
      a: programEffect('glow', { amount: 30 }),
      b: programEffect('haze', { amount: 30 }),
    });
    expect(screen.getByText('Mixed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /knobs$/ })).toBeNull();
    expect(screen.queryByLabelText('Amount')).toBeNull();
  });
});
