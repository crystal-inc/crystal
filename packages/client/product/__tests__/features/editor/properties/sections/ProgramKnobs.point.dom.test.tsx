import { afterEach, describe, expect, it } from 'vitest';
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
  { name: 'center', label: 'Center', type: 'point', default: [0.5, 0.5] },
];
const source = 'half4 main(float2 p) { return half4(1); }';
const NOISE: ProgramDefinition = {
  id: 'noise',
  name: 'Noise',
  role: 'fill',
  source,
  inputs: knobs,
};
const GLOW: ProgramDefinition = {
  ...NOISE,
  id: 'glow',
  name: 'Glow',
  role: 'effect',
};

const programFill = (inputs: Inputs): Fill => ({
  paint: { type: 'program', programId: 'noise', inputs },
  opacity: 1,
  visible: true,
});
const programEffect = (inputs: Inputs): Effect => ({
  type: 'program',
  programId: 'glow',
  inputs,
  visible: true,
});

function seed(layers: Record<string, { fills?: Fill[]; effects?: Effect[] }>) {
  return (doc: WorkspaceDoc) => {
    doc.programs.upsert(NOISE);
    doc.programs.upsert(GLOW);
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
const fillCenter = (doc: WorkspaceDoc, id: string) => {
  const paint = node(doc, id).components.fills!.fills[0]!.paint;
  return paint.type === 'program' ? paint.inputs.center : null;
};
const effectCenter = (doc: WorkspaceDoc, id: string) => {
  const effect = node(doc, id).components.effects!.effects[0]!;
  return effect.type === 'program' ? effect.inputs.center : null;
};

const type = async (
  user: Awaited<ReturnType<typeof renderFills>>['user'],
  label: string,
  text: string,
) => {
  const input = screen.getByLabelText(label);
  await user.click(input);
  await user.clear(input);
  await user.type(input, `${text}{Enter}`);
};

describe('a mixed point knob across a selection', () => {
  it('is Mixed only on the axis that differs', async () => {
    const { user } = await renderFills({
      a: programFill({ center: [0.2, 0.7] }),
      b: programFill({ center: [0.8, 0.7] }),
    });
    await user.click(screen.getByRole('button', { name: 'Noise knobs' }));
    const x = screen.getByLabelText('X') as HTMLInputElement;
    const y = screen.getByLabelText('Y') as HTMLInputElement;
    expect(x.placeholder).toBe('Mixed');
    expect(y.value).toBe('70');
    expect(y.placeholder).not.toBe('Mixed');
  });

  it('editing X keeps each layer its own Y (shared Y), one undo entry', async () => {
    const { user, doc } = await renderFills({
      a: programFill({ center: [0.2, 0.7] }),
      b: programFill({ center: [0.8, 0.7] }),
    });
    await user.click(screen.getByRole('button', { name: 'Noise knobs' }));
    doc.undo.stopCapturing();
    const depth = doc.undo.undoStackLength;
    await type(user, 'X', '50');
    await waitFor(() => {
      expect(fillCenter(doc, 'a')).toEqual([0.5, 0.7]);
      expect(fillCenter(doc, 'b')).toEqual([0.5, 0.7]);
    });
    expect(doc.undo.undoStackLength).toBe(depth + 1);
    act(() => doc.undo.undo());
    await waitFor(() => {
      expect(fillCenter(doc, 'a')).toEqual([0.2, 0.7]);
      expect(fillCenter(doc, 'b')).toEqual([0.8, 0.7]);
    });
  });

  it('editing X keeps each layer its own Y (differing Y)', async () => {
    const { user, doc } = await renderFills({
      a: programFill({ center: [0.2, 0.3] }),
      b: programFill({ center: [0.8, 0.9] }),
    });
    await user.click(screen.getByRole('button', { name: 'Noise knobs' }));
    await type(user, 'X', '50');
    await waitFor(() => {
      expect(fillCenter(doc, 'a')).toEqual([0.5, 0.3]);
      expect(fillCenter(doc, 'b')).toEqual([0.5, 0.9]);
    });
  });

  it('works the same on effects', async () => {
    const { user, doc } = await renderEffects({
      a: programEffect({ center: [0.2, 0.7] }),
      b: programEffect({ center: [0.8, 0.1] }),
    });
    await user.click(screen.getByRole('button', { name: 'Glow knobs' }));
    await type(user, 'X', '50');
    await waitFor(() => {
      expect(effectCenter(doc, 'a')).toEqual([0.5, 0.7]);
      expect(effectCenter(doc, 'b')).toEqual([0.5, 0.1]);
    });
  });

  it('a single selection edits one axis of its own stored point', async () => {
    const { user, doc } = await renderFills({
      a: programFill({ center: [0.2, 0.7] }),
    });
    await user.click(screen.getByRole('button', { name: 'Noise knobs' }));
    await type(user, 'Y', '10');
    await waitFor(() => expect(fillCenter(doc, 'a')).toEqual([0.2, 0.1]));
  });
});
