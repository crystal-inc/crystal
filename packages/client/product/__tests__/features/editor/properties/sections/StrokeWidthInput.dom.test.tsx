import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
/**
 * Regression: typing a new stroke WIDTH and pressing Enter/blur used to revert
 * to 1. Stroke width is a collection target (`{ kind:'stroke', strokeKey,
 * field:'width' }`); the typed commit routes through `setValueSource` →
 * `writeResolvedValue`, which locates the stroke inside `strokes[]` by its
 * `referenceId`. A freshly-added stroke has none, so the trivial plain-number
 * write silently missed the item and the field snapped back to 1. These tests
 * drive the REAL `StrokeInputs` (the Stroke section) the way a user does and
 * assert the width persists to the scene node.
 *
 * The scrub test proves the plain `onChange` path (index-based, never broken)
 * still lands after the fix.
 */
import { uniformValue } from '@repo/shared';
import { describe, expect, it, afterEach } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import { StrokeInputs } from '@/features/editor/ui/properties/sections/StrokeInputs';
import { SourceablePropertyInput } from '@/features/editor/ui/values/SourceablePropertyInput';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { createNode } from '@repo/engine/nodes';
import { createDefaultStroke, strokeScalarWidth } from '@repo/paint';
import type { WorkspaceDoc } from '@repo/workspace';

async function setupStroke() {
  const rendered = await renderWithDoc(<div />);
  const { doc, user } = rendered;
  setCurrentDoc(doc);
  const page = attachLiveTestScene(doc);

  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    strokes: { strokes: [createDefaultStroke()] }, // width 1, NO referenceId
  });
  page.sceneGraph.addNode(rect);

  rendered.rerender(
    <PropertyPanelSelectionHarness ids={[rect.id]} component={StrokeInputs} />,
  );
  return { doc, user, nodeId: rect.id };
}

function strokeWidth(doc: WorkspaceDoc, id: string): number | undefined {
  const s = doc.getPages()[0]!.sceneGraph.getNode(id)?.components.strokes
    ?.strokes[0];
  return s ? strokeScalarWidth(s.weight) : undefined;
}

function strokeWidthAt(
  doc: WorkspaceDoc,
  id: string,
  i: number,
): number | undefined {
  const s = doc.getPages()[0]!.sceneGraph.getNode(id)?.components.strokes
    ?.strokes[i];
  return s ? strokeScalarWidth(s.weight) : undefined;
}

function strokeRefAt(
  doc: WorkspaceDoc,
  id: string,
  i: number,
): string | undefined {
  return doc.getPages()[0]!.sceneGraph.getNode(id)?.components.strokes?.strokes[
    i
  ]?.referenceId;
}

/** A rect with TWO fresh strokes, both UNSTAMPED (no referenceId), distinct
 * widths — the exact shape that triggered the mis-target bug. */
async function setupTwoStrokes() {
  const rendered = await renderWithDoc(<div />);
  const { doc, user } = rendered;
  setCurrentDoc(doc);
  const page = attachLiveTestScene(doc);

  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    strokes: {
      strokes: [
        { ...createDefaultStroke(), weight: uniformValue(1) },
        { ...createDefaultStroke(), weight: uniformValue(3) },
      ],
    },
  });
  page.sceneGraph.addNode(rect);

  rendered.rerender(
    <PropertyPanelSelectionHarness ids={[rect.id]} component={StrokeInputs} />,
  );
  return { doc, user, nodeId: rect.id };
}

describe('StrokeInputs — width commit', () => {
  afterEach(() => {
    cleanup();
    clearLiveTestScene();
  });

  it('uses the same color and opacity surfaces as Fill', async () => {
    await setupStroke();

    const visibility = screen.getByRole('button', { name: 'Hide stroke 1' });
    const remove = screen.getByRole('button', { name: 'Remove stroke 1' });
    const opacity = screen.getByLabelText('Stroke 1 opacity');
    const hex = screen.getByDisplayValue('#000000');
    const colorSurface = hex.closest('[style*="--panel-input-bg"]');
    const opacitySurface = opacity.closest('[style*="--panel-input-bg"]');

    expect(visibility.parentElement).toBe(remove.parentElement);
    expect(visibility.querySelector('svg')?.getAttribute('width')).toBe('13');
    // As Fill: colour and opacity are two surfaces side by side.
    expect(colorSurface).toBeTruthy();
    expect(opacitySurface).toBeTruthy();
    expect(opacitySurface).not.toBe(colorSurface);
    expect(
      opacitySurface && colorSurface?.parentElement?.contains(opacitySurface),
    ).toBe(true);
  });

  it('shows the disclosure when strokes exist', async () => {
    await setupStroke();

    const toggle = screen.getByRole('button', { name: 'Stroke' });
    const add = screen.getByRole('button', { name: 'Add stroke' });

    expect(toggle.querySelector('svg')).toBeTruthy();
    // The header action beside the toggle holds the `+` (next to the Stroke style slot).
    expect(toggle.nextElementSibling?.contains(add)).toBe(true);
  });

  it("shows the chosen stroke's position and weight, with more options behind the gutter toggle", async () => {
    const { user } = await setupStroke();

    const position = screen.getByRole('combobox', {
      name: 'Stroke 1 position',
    });
    const width = screen.getByLabelText('Stroke 1 width');
    const perSide = screen.getByRole('button', {
      name: 'Per-side stroke width',
    });
    const more = screen.getByRole('button', { name: 'More stroke options' });
    const primaryGutter = more.closest('[style*="--panel-gutter"]');
    const primaryControls = primaryGutter?.previousElementSibling;
    const paintGutter = screen
      .getByRole('button', {
        name: 'Hide stroke 1',
      })
      .closest('[style*="--panel-gutter"]');

    expect(primaryControls?.contains(position)).toBe(true);
    expect(primaryControls?.contains(width)).toBe(true);
    expect(primaryGutter?.contains(perSide)).toBe(true);
    expect(primaryGutter?.className).toBe(paintGutter?.className);
    expect(
      screen.queryByRole('combobox', { name: 'Stroke 1 style' }),
    ).toBeNull();

    await user.click(more);

    expect(
      screen.getByRole('combobox', { name: 'Stroke 1 style' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('combobox', { name: 'Stroke 1 blend mode' }),
    ).toBeTruthy();
  });

  it('switches the settings to the stroke chosen in the list', async () => {
    const { user } = await setupTwoStrokes();
    expect(screen.getByLabelText('Stroke 1 width')).toBeTruthy();
    expect(screen.queryByLabelText('Stroke 2 width')).toBeNull();

    await user.click(screen.getByRole('group', { name: 'Stroke 2' }));

    expect(screen.queryByLabelText('Stroke 1 width')).toBeNull();
    expect(
      (screen.getByLabelText('Stroke 2 width') as HTMLInputElement).value,
    ).toBe('3');
    expect(
      screen
        .getByRole('group', { name: 'Stroke 2' })
        .getAttribute('aria-current'),
    ).toBe('true');
  });

  it('typing "8" then Enter persists strokes[0].width = 8 (was reverting to 1)', async () => {
    const { doc, user, nodeId } = await setupStroke();

    expect(strokeWidth(doc, nodeId)).toBe(1);

    const input = screen.getByLabelText('Stroke 1 width') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.type(input, '8');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(strokeWidth(doc, nodeId)).toBe(8));
    // Plain number leaves no source metadata behind.
    expect(
      doc.getPages()[0]!.sceneGraph.getNode(nodeId)?.components.valueSources,
    ).toBeUndefined();
  });

  it('typing "12" then blur persists strokes[0].width = 12', async () => {
    const { doc, user, nodeId } = await setupStroke();

    const input = screen.getByLabelText('Stroke 1 width') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.type(input, '12');
    await user.tab(); // blur → commit

    await waitFor(() => expect(strokeWidth(doc, nodeId)).toBe(12));
  });

  it('typing into the SECOND stroke targets strokes[1], leaving strokes[0] untouched', async () => {
    const { doc, user, nodeId } = await setupTwoStrokes();
    expect(strokeWidthAt(doc, nodeId, 0)).toBe(1);
    expect(strokeWidthAt(doc, nodeId, 1)).toBe(3);

    await user.click(screen.getByRole('group', { name: 'Stroke 2' }));
    const input = screen.getByLabelText('Stroke 2 width') as HTMLInputElement;

    await user.click(input);
    await user.clear(input);
    await user.type(input, '9');
    await user.keyboard('{Enter}');

    // The SECOND stroke got the value; the first (where the mis-target bug
    // used to write) is unchanged.
    await waitFor(() => expect(strokeWidthAt(doc, nodeId, 1)).toBe(9));
    expect(strokeWidthAt(doc, nodeId, 0)).toBe(1);
    // Each stroke keeps its own identity.
    expect(strokeRefAt(doc, nodeId, 0)).toEqual(expect.any(String));
    expect(strokeRefAt(doc, nodeId, 0)).not.toBe(strokeRefAt(doc, nodeId, 1));
  });

  it('typing into strokes[0] then strokes[1] lands each value on its own stroke', async () => {
    const { doc, user, nodeId } = await setupTwoStrokes();
    const firstInput = screen.getByLabelText(
      'Stroke 1 width',
    ) as HTMLInputElement;

    await user.click(firstInput);
    await user.clear(firstInput);
    await user.type(firstInput, '5');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(strokeWidthAt(doc, nodeId, 0)).toBe(5));

    await user.click(screen.getByRole('group', { name: 'Stroke 2' }));
    const secondInput = screen.getByLabelText(
      'Stroke 2 width',
    ) as HTMLInputElement;
    await user.click(secondInput);
    await user.clear(secondInput);
    await user.type(secondInput, '7');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(strokeWidthAt(doc, nodeId, 1)).toBe(7));

    // Both persisted independently.
    expect(strokeWidthAt(doc, nodeId, 0)).toBe(5);
  });
});

describe('SourceablePropertyInput — stroke width scrub (onChange path)', () => {
  afterEach(() => {
    cleanup();
    clearLiveTestScene();
  });

  it('scrubbing the label writes width through onChange (index-based, still works)', async () => {
    const origRPL = (
      HTMLElement.prototype as { requestPointerLock?: () => void }
    ).requestPointerLock;
    const origEPL = (Document.prototype as { exitPointerLock?: () => void })
      .exitPointerLock;
    (
      HTMLElement.prototype as { requestPointerLock?: () => void }
    ).requestPointerLock = function (this: HTMLElement) {
      Object.defineProperty(document, 'pointerLockElement', {
        configurable: true,
        value: this,
      });
    };
    (Document.prototype as { exitPointerLock?: () => void }).exitPointerLock =
      () => {
        Object.defineProperty(document, 'pointerLockElement', {
          configurable: true,
          value: null,
        });
      };

    try {
      const { doc } = await renderWithDoc(<div />);
      setCurrentDoc(doc);
      const page = attachLiveTestScene(doc);
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        strokes: { strokes: [createDefaultStroke()] },
      });
      page.sceneGraph.addNode(rect);
      cleanup();

      const STROKE_WIDTH = {
        kind: 'stroke',
        strokeKey: 'sk-scrub',
        field: 'width',
      } as const;
      function ScrubInner({ nodeId }: { nodeId: string }) {
        const node = useSceneNode(nodeId);
        const s = node?.components.strokes?.strokes[0];
        const width = s ? strokeScalarWidth(s.weight) : 0;
        return (
          <SourceablePropertyInput
            nodeId={nodeId}
            target={STROKE_WIDTH}
            value={width}
            onChange={(n) =>
              page.sceneGraph.updateCollectionItem(
                nodeId,
                'strokes',
                page.sceneGraph.getNode(nodeId)!.components.strokes!.strokes[0]!
                  .referenceId!,
                {
                  weight: uniformValue(n),
                },
              )
            }
            label='SW'
            ariaLabel='Stroke width'
          />
        );
      }
      render(
        <WorkspaceDocProvider value={doc}>
          <ScrubInner nodeId={rect.id} />
        </WorkspaceDocProvider>,
      );

      const label = screen.getByText('SW');
      fireEvent.pointerDown(label);
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: 3 }));
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: 4 }));
        window.dispatchEvent(new MouseEvent('mouseup'));
      });

      await waitFor(() => expect(strokeWidth(doc, rect.id)).toBe(8)); // 1 + 3 + 4
    } finally {
      (
        HTMLElement.prototype as { requestPointerLock?: () => void }
      ).requestPointerLock = origRPL;
      (Document.prototype as { exitPointerLock?: () => void }).exitPointerLock =
        origEPL;
    }
  });
});
