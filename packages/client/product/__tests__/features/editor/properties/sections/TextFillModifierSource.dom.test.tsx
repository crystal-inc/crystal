import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { buildTextDocFragment, captureTextRange } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import { bindingTargetKey } from '@repo/engine/tokens';
import { textFills } from '@test/_textFills';
import {
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';
import { ColorAdvancedSection } from '@/features/editor/ui/values/color/ColorAdvancedSection';
import { renderWithDoc } from '../../../../_test-utils';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

describe('text Fill modifier readout', () => {
  it('shows an existing modifier after the same range is addressed again', async () => {
    const fills = textFills('#ff000066');
    const { user } = await renderWithDoc(
      <ColorAdvancedSection
        nodeId='text'
        target={{
          kind: 'fill',
          fillKey: 'text-fill',
          field: 'paint',
          itemIndex: 0,
          range: { from: 1, to: 6 },
        }}
        paint={fills[0]!.paint}
      />,
      {
        setup: (doc) => {
          const graph = attachLiveTestScene(doc).sceneGraph;
          const node = createTestNode('text');
          node.id = 'text';
          node.components.text!.doc = buildTextDocFragment([
            {
              runs: [
                {
                  text: 'hello',
                  marks: [{ type: 'fills', attrs: { value: fills } }],
                },
              ],
            },
          ]);
          graph.addNode(node);
          const body = graph.getNode('text')!.components.text!.doc;
          graph.updateComponent('text', 'valueSources', {
            sources: {
              [bindingTargetKey({
                kind: 'fill',
                fillKey: 'text-fill',
                field: 'paint',
                range: {
                  ...captureTextRange(body, { from: 1, to: 6 }),
                  id: 'persisted-modifier-scope',
                },
              })]: {
                source: '#ff0000',
                modifier: { type: 'alpha', value: '0.4', space: 'srgb' },
              },
            },
          });
        },
      },
    );
    await user.click(
      screen.getByRole('button', { name: 'Show advanced color options' }),
    );
    expect(
      screen
        .getByRole('button', { name: 'Alpha' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      screen.getByRole('button', { name: 'Remove' }),
    ).toBeTruthy();
  });
});
