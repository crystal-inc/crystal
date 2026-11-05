import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { LocalScene, nodeSceneTarget } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { ColorInput } from '@/features/editor/ui/properties/inputs/ColorInput';
import { FULL_PAINT_PICKER } from '@/features/editor/ui/values/color/EditorColorPickerPopover';
import { useFill } from '@/features/editor/ui/properties/hooks/useFill';
import { useResolvedSceneTargets } from '@/features/editor/core/hooks/useSelectedScene';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { renderWithDoc } from '../../../../_test-utils';
import { addTestSet } from '../../../../_tokenTestUtils';

const documents: WorkspaceDoc[] = [];
let localScene: LocalScene;
let releaseGraph = () => {};
beforeEach(() => {
  // jsdom has no layout; sliders need a measured host rectangle for pointer input.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      return new DOMRect(
        0,
        0,
        this.getAttribute('role') === 'slider' ? 100 : 264,
        30,
      );
    },
  );
});
afterEach(async () => {
  cleanup();
  setCurrentLocalScene(null);
  setCurrentDoc(null);
  releaseGraph();
  vi.restoreAllMocks();
  for (const doc of documents.splice(0)) await doc.destroy();
});

function ColorField({ nodeId }: { nodeId: string }) {
  const { targets } = useResolvedSceneTargets([nodeSceneTarget(nodeId)]);
  const fill = useFill(targets);
  const item = fill.fills[0];
  if (!item?.referenceId) return null;
  return (
    <ColorInput
      paint={item.paint}
      opacity={item.opacity}
      nodeId={nodeId}
      target={{ kind: 'fill', fillKey: item.referenceId, field: 'paint' }}
      capabilities={FULL_PAINT_PICKER}
      ariaLabel={`Edit ${nodeId} color`}
      onPaintChange={(paint, opacity) => fill.updateFill(0, { paint, opacity })}
    />
  );
}
async function setup({ image = false, bound = false, second = false } = {}) {
  const result = await renderWithDoc(<ColorFields showA second={second} />, {
    setup(doc) {
      const page = doc.getPages()[0]!;
      for (const id of second ? ['a', 'b'] : ['a']) {
        const node = createNode('rect');
        node.id = id;
        const fill = node.components.fills!.fills[0]!;
        fill.referenceId = `${id}-fill`;
        fill.paint = { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } };
        if (image) {
          doc.addImage('image-hash', new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
          fill.paint = {
            type: 'image',
            imageHash: 'image-hash',
            scaleMode: 'fill',
          };
        }
        if (bound) {
          addTestSet(doc.tokenStore, {
            id: 'core',
            name: 'Core',
            tokens: {
              'theme.primary': {
                name: 'theme.primary',
                type: 'color',
                value: { type: 'color', source: '#ff0000ff' },
              },
            },
          });
          node.components.valueSources = {
            sources: {
              [`fill:${fill.referenceId}:paint`]: { source: '{theme.primary}' },
              'transform:width': { source: '100' },
            },
          };
        }
        page.sceneGraph.addNode(node);
      }
      releaseGraph = attachSceneGraph(page.sceneGraph);
      useActivePageStore.getState().setActivePageId(page.id);
      localScene = new LocalScene(page.sceneGraph);
      setCurrentLocalScene(localScene);
      doc.undo.stopCapturing();
    },
  });
  documents.push(result.doc);
  return result;
}
function ColorFields({ showA, second }: { showA: boolean; second: boolean }) {
  return (
    <aside data-app-shell-right-panel-surface=''>
      {showA ? <ColorField key='a' nodeId='a' /> : null}
      {second ? <ColorField key='b' nodeId='b' /> : null}
    </aside>
  );
}
function paint(doc: WorkspaceDoc, id = 'a') {
  return doc.getPages()[0]!.sceneGraph.getNode(id)!.components.fills!.fills[0]!
    .paint;
}
async function startHue(
  user: Awaited<ReturnType<typeof setup>>['user'],
  picker = screen.getByRole('dialog', { name: 'Color picker' }),
) {
  const hue = within(picker).getByRole('slider', { name: 'Hue' });
  await user.pointer({
    keys: '[MouseLeft>]',
    target: hue,
    coords: { clientX: 40, clientY: 10 },
  });
  return hue;
}

describe('ColorInput with its real document and controls', () => {
  it('preserves the mounted gradient picker and selected stop when its trigger is pressed again', async () => {
    const { user, doc } = await setup();
    const opener = screen.getByRole('button', { name: 'Edit a color' });
    await user.click(opener);
    await user.click(screen.getByRole('button', { name: 'Gradient' }));
    await awaitWorkspaceActionsIdle(doc);
    const picker = screen.getByRole('dialog', { name: 'Color picker' });
    const gradientOpener = screen.getByRole('button', { name: 'Edit a color' });
    const stop = screen.getByRole('slider', { name: 'Gradient stop 2' });
    await user.click(stop);
    expect(
      within(picker).getByRole('textbox', { name: 'Hex color' }),
    ).toHaveProperty('value', '#000000');
    await user.click(gradientOpener);
    expect(screen.getByRole('dialog', { name: 'Color picker' })).toBe(picker);
    expect(screen.getByRole('slider', { name: 'Gradient stop 2' })).toBe(stop);
    expect(
      within(picker).getByRole('textbox', { name: 'Hex color' }),
    ).toHaveProperty('value', '#000000');
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByRole('dialog', { name: 'Color picker' })).toBe(picker);
    await user.click(gradientOpener);
    expect(
      within(picker).getByRole('textbox', { name: 'Hex color' }),
    ).toHaveProperty('value', '#000000');
  });

  it('keeps the picker beside its field when switching between solid and gradient', async () => {
    let fieldY = 240;
    const measure = (element: HTMLElement): DOMRect => {
      if (!element.isConnected) return new DOMRect();
      if (element === document.body || element === document.documentElement)
        return new DOMRect(0, 0, 1024, 768);
      if (element.hasAttribute('data-app-shell-right-panel-surface'))
        return new DOMRect(590, 84, 264, 600);
      if (element.getAttribute('aria-label') === 'Color picker')
        return new DOMRect(
          0,
          0,
          264,
          element.querySelector('[aria-label="Gradient type"]') ? 440 : 340,
        );
      return new DOMRect(700, fieldY, 18, 18);
    };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        return measure(this);
      },
    );
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
      function (this: HTMLElement) {
        return measure(this).width;
      },
    );
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
      function (this: HTMLElement) {
        return measure(this).height;
      },
    );
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
      1024,
    );
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(
      768,
    );
    const { user, doc } = await setup();
    const anchor = screen.getByRole('button', { name: 'Edit a color' });
    await user.click(anchor);
    const picker = screen.getByRole('dialog', { name: 'Color picker' });
    await waitFor(() => expect(picker.style.transform).toMatch(/, 240px\)$/));
    const initialPosition = picker.style.transform;
    for (const [category, type] of [
      ['Gradient', 'linear-gradient'],
      ['Solid', 'solid'],
      ['Gradient', 'linear-gradient'],
    ] as const) {
      await user.click(screen.getByRole('button', { name: category }));
      await awaitWorkspaceActionsIdle(doc);
      await waitFor(() => expect(paint(doc).type).toBe(type));
      // jsdom's ResizeObserver is inert; request the same live remeasurement.
      await act(async () => {
        fireEvent.resize(window);
      });
      await waitFor(() => expect(picker.style.transform).toBe(initialPosition));
    }
    fieldY = 600;
    await act(async () => {
      fireEvent.resize(window);
    });
    await waitFor(() => {
      const top = Number(picker.style.transform.match(/, ([\d.-]+)px\)/)?.[1]);
      expect(top).toBeGreaterThanOrEqual(12);
      expect(top + measure(picker).height).toBeLessThanOrEqual(756);
    });
    fieldY = 240;
    await act(async () => {
      fireEvent.resize(window);
    });
    await waitFor(() => expect(picker.style.transform).toBe(initialPosition));
  });

  it('passes workspace image bytes to the swatch and the open image editor', async () => {
    const { user } = await setup({ image: true });
    expect(screen.getByAltText('Image fill preview').getAttribute('src')).toBe(
      'data:image/png;base64,iVBORw==',
    );
    await user.click(screen.getByRole('button', { name: 'Edit a color' }));
    const picker = screen.getByRole('dialog', { name: 'Color picker' });
    expect(
      within(picker).getByAltText('Image fill preview').getAttribute('src'),
    ).toBe('data:image/png;base64,iVBORw==');
  });

  it('opens the existing color surface with the shared shell width and real controls', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Edit a color' }));
    const picker = screen.getByRole('dialog', { name: 'Color picker' });
    expect(picker.style.width).toBe('264px');
    expect(within(picker).getByRole('slider', { name: 'Hue' })).toBeTruthy();
    expect(
      within(picker).getByRole('application', {
        name: 'Color saturation and brightness',
      }),
    ).toBeTruthy();
  });

  it('cancels an in-flight preview when the popover closes', async () => {
    const { user, doc } = await setup();
    const original = paint(doc);
    await user.click(screen.getByRole('button', { name: 'Edit a color' }));
    const hue = await startHue(user);
    expect(
      localScene.getEffectiveNode('a')!.components.fills!.fills[0]!.paint,
    ).not.toEqual(original);
    await user.keyboard('{Escape}');
    await user.pointer({ keys: '[/MouseLeft]', target: hue });
    expect(localScene.isEmpty()).toBe(true);
    expect(paint(doc)).toEqual(original);
  });

  it('cancels an in-flight preview when its input unmounts', async () => {
    const { user, doc, unmount } = await setup();
    const original = paint(doc);
    await user.click(screen.getByRole('button', { name: 'Edit a color' }));
    await startHue(user);
    unmount();
    expect(localScene.isEmpty()).toBe(true);
    expect(paint(doc)).toEqual(original);
  });

  it('keeps the active picker preview when an earlier completed input unmounts', async () => {
    const { user, doc, rerender } = await setup({ second: true });
    const originalA = paint(doc);
    const originalB = paint(doc, 'b');
    await user.click(screen.getByRole('button', { name: 'Edit a color' }));
    const a = await startHue(user);
    await user.pointer({ keys: '[/MouseLeft]', target: a });
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Edit b color' }));
    const hue = await startHue(user);
    rerender(<ColorFields showA={false} second />);
    expect(
      localScene.getEffectiveNode('b')!.components.fills!.fills[0]!.paint,
    ).not.toEqual(originalB);
    await user.pointer({ keys: '[/MouseLeft]', target: hue });
    await awaitWorkspaceActionsIdle(doc);
    await waitFor(() => expect(paint(doc, 'b')).not.toEqual(originalB));
    expect(paint(doc)).not.toEqual(originalA);
  });

  it('cancels without committing when the color surface loses pointer ownership', async () => {
    const { user, doc } = await setup();
    const original = paint(doc);
    const undo = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'Edit a color' }));
    const hue = await startHue(user);
    // Lost native pointer capture is a host event userEvent cannot model.
    fireEvent(
      hue,
      new PointerEvent('lostpointercapture', { bubbles: true, pointerId: 1 }),
    );
    await user.pointer({ keys: '[/MouseLeft]', target: hue });
    expect(localScene.isEmpty()).toBe(true);
    expect(paint(doc)).toEqual(original);
    expect(doc.undo.undoStackLength).toBe(undo);
  });

  it('previews binding removal and paint together and commits one undoable edit', async () => {
    const { user, doc } = await setup({ bound: true });
    const original = paint(doc);
    const source = doc.getPages()[0]!.sceneGraph.getNode('a')!.components
      .valueSources!.sources;
    const colorKey = Object.keys(source).find((key) =>
      key.startsWith('fill:'),
    )!;
    const undo = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'Edit a color' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Color picker' })).getByRole(
        'button',
        { name: 'Solid' },
      ),
    );
    const hue = await startHue(user);
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('a')!.components.valueSources!
        .sources[colorKey],
    ).toBeDefined();
    expect(
      localScene.getEffectiveNode('a')!.components.valueSources?.sources[
        colorKey
      ],
    ).toBeUndefined();
    await user.pointer({ keys: '[/MouseLeft]', target: hue });
    await waitFor(() => expect(paint(doc)).not.toEqual(original));
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('a')!.components.valueSources!
        .sources[colorKey],
    ).toBeUndefined();
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('a')!.components.valueSources!
        .sources['transform:width'],
    ).toBeDefined();
    expect(doc.undo.undoStackLength).toBe(undo + 1);
  });
});
