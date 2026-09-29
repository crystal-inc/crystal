import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import { bindingTargetKey } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { attachLiveTestScene, clearLiveTestScene } from '@test/_sceneTargetTestUtils';
import { useCompositeTokenBinding } from '@/features/editor/ui/values/binding/useCompositeTokenBinding';
import { renderWithDoc } from '../../../../_test-utils';
import { addTestSet } from '../../../../_tokenTestUtils';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

function Probe() {
  const style = useCompositeTokenBinding({
    nodeId: 'text',
    property: 'text.typography',
    currentValue: null,
  });
  return (
    <div>
      <output aria-label='Bound style'>{style.boundPath ?? 'none'}</output>
      <output aria-label='Defined parts'>{[...style.definedParts].sort().join(',')}</output>
      <button onClick={() => style.pick({ name: 'type.heading', type: 'typography' })}>
        Bind heading
      </button>
      <button onClick={() => style.pick({ name: 'type.alias', type: 'typography' })}>
        Bind alias
      </button>
      <button onClick={style.detach}>Detach style</button>
      <button onClick={style.reset}>Reset style</button>
    </div>
  );
}

function seed(doc: WorkspaceDoc) {
  const graph = attachLiveTestScene(doc).sceneGraph;
  const text = createTestNode('text');
  text.id = 'text';
  graph.addNode(text);
  addTestSet(doc.tokenStore, {
    id: 'type',
    name: 'Type',
    tokens: {
      'type.heading': {
        name: 'type.heading',
        type: 'typography',
        value: {
          type: 'typography',
          parts: {
            fontFamily: 'Inter',
            fontSize: '32',
            fontWeight: '700',
            lineHeight: '40',
            letterSpacing: '0',
          },
        },
      },
      'type.alias': {
        name: 'type.alias',
        type: 'typography',
        value: { type: 'typography', source: '{type.heading}' },
      },
    },
  });
}

function partEntries(doc: WorkspaceDoc) {
  const sources =
    doc.getPages()[0]!.sceneGraph.getNode('text')?.components.valueSources?.sources ?? {};
  return Object.values(sources).filter((entry) => entry.subField !== undefined);
}

describe('useCompositeTokenBinding', () => {
  it('binds a Typography Token as one style and reads it back from its parts', async () => {
    const { doc, user } = await renderWithDoc(<Probe />, { setup: seed });

    await user.click(screen.getByRole('button', { name: 'Bind heading' }));

    await waitFor(() =>
      expect(screen.getByLabelText('Bound style').textContent).toBe('type.heading'),
    );
    expect(partEntries(doc).every((entry) => entry.source === '{type.heading}')).toBe(true);
    expect(partEntries(doc).length).toBeGreaterThanOrEqual(5);
    expect(screen.getByLabelText('Defined parts').textContent).toBe(
      'fontFamily,fontSize,fontWeight,letterSpacing,lineHeight',
    );
  });

  it('reports the parts an aliased style resolves to', async () => {
    const { user } = await renderWithDoc(<Probe />, { setup: seed });
    await user.click(screen.getByRole('button', { name: 'Bind alias' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Bound style').textContent).toBe('type.alias'),
    );
    expect(screen.getByLabelText('Defined parts').textContent).toBe(
      'fontFamily,fontSize,fontWeight,letterSpacing,lineHeight',
    );
  });

  it('detaches every part of the style at once', async () => {
    const { doc, user } = await renderWithDoc(<Probe />, { setup: seed });
    await user.click(screen.getByRole('button', { name: 'Bind heading' }));
    await waitFor(() => expect(partEntries(doc).length).toBeGreaterThan(0));

    await user.click(screen.getByRole('button', { name: 'Detach style' }));

    await waitFor(() => expect(partEntries(doc)).toEqual([]));
    expect(screen.getByLabelText('Bound style').textContent).toBe('none');
  });

  it('reset restores a part an edit took away', async () => {
    const { doc, user } = await renderWithDoc(<Probe />, { setup: seed });
    await user.click(screen.getByRole('button', { name: 'Bind heading' }));
    await waitFor(() => expect(partEntries(doc).length).toBeGreaterThan(0));
    const graph = doc.getPages()[0]!.sceneGraph;
    const before = partEntries(doc).length;
    const fontSizeKey = bindingTargetKey({ kind: 'text', field: 'fontSize' });
    await doc.atomic('Override font size', () => {
      const sources = { ...graph.getNode('text')!.components.valueSources!.sources };
      delete sources[fontSizeKey];
      graph.updateComponent('text', 'valueSources', { sources });
    });
    expect(partEntries(doc).length).toBe(before - 1);

    await user.click(screen.getByRole('button', { name: 'Reset style' }));

    await waitFor(() => expect(partEntries(doc).length).toBe(before));
  });
});
