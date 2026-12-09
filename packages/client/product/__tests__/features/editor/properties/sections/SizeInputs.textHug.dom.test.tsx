import {
  PropertyPanelSelectionHarness,
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { act, screen, waitFor, cleanup } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { SizeInputs } from '@/features/editor/ui/properties/sections/SizeInputs';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import type { TextComponent } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';

type AutoResize = TextComponent['autoResize'];

async function renderText(
  autoResize: AutoResize,
  { insideAutoLayout = false }: { insideAutoLayout?: boolean } = {},
) {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={['text']} component={SizeInputs} />,
    {
      setup: (doc) => {
        const graph = attachLiveTestScene(doc).sceneGraph;
        if (insideAutoLayout)
          graph.addNode({
            ...createTestNode('frame', {
              children: {
                clipContent: true,
                flexLayout: {
                  ...DEFAULT_FLEX_LAYOUT,
                  sizing: { horizontal: 'fixed', vertical: 'fixed' },
                },
              },
            }),
            id: 'parent',
          });
        graph.addNode(
          { ...createTestNode('text'), id: 'text' },
          insideAutoLayout ? 'parent' : undefined,
        );
        graph.updateComponent('text', 'text', { autoResize });
      },
    },
  );
  const graph = utils.doc.getPages()[0]!.sceneGraph;
  utils.doc.undo.stopCapturing();
  return {
    ...utils,
    readResize: () => graph.getNode('text')?.components.text?.autoResize,
    readItem: () => graph.getNode('text')?.components.layoutChild?.sizing,
  };
}

async function choose(
  user: Awaited<ReturnType<typeof renderText>>['user'],
  axis: 'Width' | 'Height',
  option: 'Fixed' | 'Hug' | 'Fill',
) {
  await user.click(screen.getByRole('combobox', { name: `${axis} sizing` }));
  await user.click(screen.getByRole('option', { name: option }));
}

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

describe('SizeInputs — Hug for text', () => {
  it('offers Fixed and Hug outside Auto Layout and preserves every resize transition through Undo', async () => {
    const { user, readResize, doc } = await renderText('fixed');
    const graph = doc.getPages()[0]!.sceneGraph;

    for (const [initial, axis, option, expected] of [
      ['fixed', 'Width', 'Hug', 'auto-width'],
      ['fixed', 'Height', 'Hug', 'auto-height'],
      ['auto-width', 'Height', 'Hug', 'auto-both'],
      ['auto-height', 'Width', 'Hug', 'auto-both'],
      ['auto-both', 'Width', 'Fixed', 'auto-height'],
      ['auto-both', 'Height', 'Fixed', 'auto-width'],
      ['auto-width', 'Width', 'Fixed', 'fixed'],
    ] as const) {
      if (readResize() !== initial) {
        await act(async () => {
          graph.updateComponent('text', 'text', { autoResize: initial });
        });
      }
      expect(readResize()).toBe(initial);
      doc.undo.stopCapturing();
      const before = doc.undo.undoStackLength;
      await user.click(
        screen.getByRole('combobox', { name: `${axis} sizing` }),
      );
      if (initial === 'fixed' && axis === 'Width') {
        expect(
          screen.getAllByRole('option').map((item) => item.textContent?.trim()),
        ).toEqual(['Fixed', 'Hug']);
      }
      await user.click(screen.getByRole('option', { name: option }));
      await waitFor(() =>
        expect(readResize(), `${initial} + ${axis} ${option}`).toBe(expected),
      );
      expect(doc.undo.undoStackLength).toBe(before + 1);
      act(() => doc.undo.undo());
      await waitFor(() => expect(readResize()).toBe(initial));
    }
  });

  it('shows Hug on each axis the text auto-sizes', async () => {
    await renderText('auto-width');
    expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
      'Hug',
    );
    expect(
      (screen.getByLabelText('Height') as HTMLInputElement).value,
    ).not.toBe('Hug');
  });

  it('Fill on an auto-sized text child also stops it hugging that axis, in one undo step', async () => {
    const { user, readResize, readItem, doc } = await renderText('auto-both', {
      insideAutoLayout: true,
    });
    const before = doc.undo.undoStackLength;

    await choose(user, 'Width', 'Fill');

    await waitFor(() => {
      expect(readItem()?.horizontal).toBe('fill');
      expect(readResize()).toBe('auto-height');
    });
    expect(doc.undo.undoStackLength).toBe(before + 1);
    expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
      'Fill',
    );
    act(() => doc.undo.undo());
    await waitFor(() => {
      expect(readItem()?.horizontal ?? 'fixed').toBe('fixed');
      expect(readResize()).toBe('auto-both');
    });
  });

  it('Hug on a Fill text child returns the item to hugging its text', async () => {
    const { user, readResize, readItem } = await renderText('auto-height', {
      insideAutoLayout: true,
    });
    await choose(user, 'Width', 'Fill');
    await waitFor(() => expect(readItem()?.horizontal).toBe('fill'));

    await choose(user, 'Width', 'Hug');

    await waitFor(() => {
      expect(readItem()?.horizontal).toBe('hug');
      expect(readResize()).toBe('auto-both');
    });
  });

  it('keeps a non-text leaf on Fixed only', async () => {
    await renderWithDoc(
      <PropertyPanelSelectionHarness ids={['rect']} component={SizeInputs} />,
      {
        setup: (doc) => {
          attachLiveTestScene(doc).sceneGraph.addNode({
            ...createTestNode('rect'),
            id: 'rect',
          });
        },
      },
    );
    expect(screen.queryByRole('combobox', { name: 'Width sizing' })).toBeNull();
  });
});
