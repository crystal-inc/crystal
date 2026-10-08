import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import { bindingTargetKey } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';
import { useCompositeTokenBinding } from '@/features/editor/ui/values/binding/useCompositeTokenBinding';
import { CompositeTokenSlot } from '@/features/editor/ui/values/binding/CompositeTokenSlot';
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
      <output aria-label='Defined parts'>
        {[...style.definedParts].sort().join(',')}
      </output>
      <button
        onClick={() => style.pick({ name: 'type.heading', type: 'typography' })}
      >
        Bind heading
      </button>
      <button
        onClick={() => style.pick({ name: 'type.alias', type: 'typography' })}
      >
        Bind alias
      </button>
      <button onClick={style.detach}>Detach style</button>
      <button onClick={style.reset}>Reset style</button>
      <button onClick={() => style.openPicker(new DOMRect(0, 0, 20, 20))}>
        Open style picker
      </button>
      <CompositeTokenSlot binding={style} name='Text style' />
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
    doc.getPages()[0]!.sceneGraph.getNode('text')?.components.valueSources
      ?.sources ?? {};
  return Object.values(sources).filter((entry) => entry.subField !== undefined);
}

describe('useCompositeTokenBinding', () => {
  it('uses inherited themes for picker choices and defined parts, reacting to scene changes', async () => {
    const { doc, user } = await renderWithDoc(<Probe />, {
      setup: (doc) => {
        seed(doc);
        const graph = doc.getPages()[0]!.sceneGraph;
        const frame = createTestNode('frame', {
          themeOverrides: { overrides: { scheme: 'local' } },
        });
        frame.id = 'parent';
        graph.addNode(frame);
        graph.moveNode('text', 'parent');
        addTestSet(doc.tokenStore, {
          id: 'local',
          name: 'Local',
          tokens: {
            'type.local-alias': {
              name: 'type.local-alias',
              type: 'typography',
              value: { type: 'typography', source: '{type.local}' },
            },
            'type.local': {
              name: 'type.local',
              type: 'typography',
              value: {
                type: 'typography',
                parts: {
                  fontFamily: 'Inter',
                  fontSize: '24',
                  fontWeight: '400',
                  lineHeight: '32',
                  letterSpacing: '0',
                  paragraphSpacing: '8',
                },
              },
            },
          },
        });
        doc.tokenStore.addTokenTheme({
          id: 'global',
          name: 'Global',
          groupId: 'scheme',
          sets: [
            { setId: 'type', status: 'enabled' },
            { setId: 'local', status: 'disabled' },
          ],
        });
        doc.tokenStore.addTokenTheme({
          id: 'local',
          name: 'Local',
          groupId: 'scheme',
          sets: [
            { setId: 'type', status: 'disabled' },
            { setId: 'local', status: 'enabled' },
          ],
        });
        doc.tokenStore.addTokenThemeGroup({
          id: 'scheme',
          name: 'Scheme',
          themeIds: ['global', 'local'],
        });
        doc.tokenStore.setActiveTokenTheme('scheme', 'global');
      },
    });
    await user.click(
      screen.getByRole('button', { name: 'Token binding: Text style' }),
    );
    const picker = await screen.findByRole('dialog', { name: 'Token picker' });
    expect(
      within(picker).queryByRole('button', { name: 'type.heading' }),
    ).toBeNull();
    const localAlias = within(picker).getByRole('button', {
      name: 'type.local-alias',
    });
    expect(within(localAlias).getByText('24 / 400')).toBeTruthy();
    await user.click(localAlias);
    await waitFor(() =>
      expect(screen.getByLabelText('Bound style').textContent).toBe(
        'type.local-alias',
      ),
    );
    expect(screen.getByLabelText('Defined parts').textContent).toBe(
      'fontFamily,fontSize,fontWeight,letterSpacing,lineHeight,paragraphSpacing',
    );
    await act(async () => {
      await doc.atomic('Remove inherited theme', () => {
        doc
          .getPages()[0]!
          .sceneGraph.removeComponent('parent', 'themeOverrides');
      });
    });
    await waitFor(() =>
      expect(screen.getByLabelText('Defined parts').textContent).toBe(''),
    );
    expect(
      within(picker).queryByRole('button', { name: 'type.local' }),
    ).toBeNull();
    expect(
      within(picker).getByRole('button', { name: 'type.heading' }),
    ).toBeTruthy();
  });

  it('keeps the picker open while trying styles and closes on Escape', async () => {
    const { doc, user } = await renderWithDoc(<Probe />, { setup: seed });
    await user.click(screen.getByRole('button', { name: 'Open style picker' }));
    const picker = await screen.findByRole('dialog', { name: 'Token picker' });
    await user.click(
      within(picker).getByRole('button', { name: 'type.heading' }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Bound style').textContent).toBe(
        'type.heading',
      ),
    );
    expect(screen.getByRole('dialog', { name: 'Token picker' })).toBe(picker);
    await user.click(
      within(picker).getByRole('button', { name: 'type.alias' }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Bound style').textContent).toBe(
        'type.alias',
      ),
    );
    expect(
      partEntries(doc).every((entry) => entry.source === '{type.alias}'),
    ).toBe(true);
    expect(
      within(picker)
        .getByRole('button', { name: 'type.alias' })
        .getAttribute('aria-current'),
    ).toBe('true');
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Token picker' })).toBeNull(),
    );
    expect(screen.getByLabelText('Bound style').textContent).toBe('type.alias');
  });

  it('binds a Typography Token as one style and reads it back from its parts', async () => {
    const { doc, user } = await renderWithDoc(<Probe />, { setup: seed });

    await user.click(screen.getByRole('button', { name: 'Bind heading' }));

    await waitFor(() =>
      expect(screen.getByLabelText('Bound style').textContent).toBe(
        'type.heading',
      ),
    );
    expect(
      partEntries(doc).every((entry) => entry.source === '{type.heading}'),
    ).toBe(true);
    expect(partEntries(doc).length).toBeGreaterThanOrEqual(5);
    expect(screen.getByLabelText('Defined parts').textContent).toBe(
      'fontFamily,fontSize,fontWeight,letterSpacing,lineHeight',
    );
  });

  it('reports the parts an aliased style resolves to', async () => {
    const { user } = await renderWithDoc(<Probe />, { setup: seed });
    await user.click(screen.getByRole('button', { name: 'Bind alias' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Bound style').textContent).toBe(
        'type.alias',
      ),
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
      const sources = {
        ...graph.getNode('text')!.components.valueSources!.sources,
      };
      delete sources[fontSizeKey];
      graph.updateComponent('text', 'valueSources', { sources });
    });
    expect(partEntries(doc).length).toBe(before - 1);

    await user.click(screen.getByRole('button', { name: 'Reset style' }));

    await waitFor(() => expect(partEntries(doc).length).toBe(before));
  });
});
