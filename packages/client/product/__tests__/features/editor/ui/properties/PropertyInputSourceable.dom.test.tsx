/**
 * PropertyInput → SourceablePropertyInput delegation.
 *
 * When a property field carries both a `nodeId` and a binding `target`, it's
 * "sourceable": `PropertyInput` delegates the value cell + scrub to
 * `SourceablePropertyInput`, so advanced values (math `25+3`, units `1rem`,
 * `{refs}`) work in EVERY numeric/dimension field. The token picker pill is
 * still owned by `PropertyInput` (rendered into the shared input row via the
 * `affordance` slot) — never double-rendered against the `=` glyph.
 *
 * Without a `target` (some inputs are used target-less — auto-layout
 * padding/gap, path-edit, preferences) the field keeps the plain-number path.
 *
 * Integration-style: render `PropertyInput` against a real `WorkspaceDoc`, drive
 * it like a user, assert against the node in `page.sceneGraph`.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createNode } from '@repo/engine/nodes';
import { componentLayerId, LocalScene } from '@repo/engine/scene';
import { parseTokenId } from '@repo/engine/tokens';
import {
  setPropertySource,
  WorkspaceActionRunner,
  type WorkspaceDoc,
} from '@repo/workspace';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { attachSceneGraph, useSceneNode } from '@/features/editor/core/stores/scene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { PropertyInput } from '@/features/editor/ui/properties/inputs';
import { renderWithDoc } from '../../../../_test-utils';

const WIDTH_TARGET = { kind: 'transform', field: 'width' } as const;

/** Seed a rect on the active page + wire the imperative pointers the ops read. */
function seedRect(doc: WorkspaceDoc, width = 100) {
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);
  setCurrentLocalScene(new LocalScene(page.sceneGraph));
  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width, height: 70 , rotation: 0 },
  });
  page.sceneGraph.addNode(rect);
  return { page, rect };
}

/**
 * Mirrors how the property panel drives `PropertyInput`: subscribe to the node
 * and feed its current width as `value`, write through the plain `onChange`
 * (the section's setter). `useSceneNode` keeps `value` live across commits.
 */
function WidthField({ nodeId, onChange }: { nodeId: string; onChange: (n: number) => void }) {
  const node = useSceneNode(nodeId);
  const width = node?.components.transform.width ?? 0;
  return (
    <PropertyInput
      nodeId={nodeId}
      target={WIDTH_TARGET}
      label="W"
      value={width}
      onChange={onChange}
      ariaLabel="Width"
    />
  );
}

function Harness({
  doc,
  nodeId,
  onChange,
}: {
  doc: WorkspaceDoc;
  nodeId: string;
  onChange?: (n: number) => void;
}) {
  return (
    <WorkspaceDocProvider value={doc}>
      <WidthField
        nodeId={nodeId}
        onChange={
          onChange ??
          ((width) =>
            doc
              .getPages()[0]!
              .sceneGraph.updateComponent(nodeId, 'transform', { width }))
        }
      />
    </WorkspaceDocProvider>
  );
}

describe('PropertyInput — sourceable delegation', () => {
  afterEach(() => cleanup());

  it('uses one native label relationship in plain, mixed, and read-only branches', async () => {
    await renderWithDoc(
      <div>
        <PropertyInput label="Plain" value={8} onChange={() => {}} />
        <PropertyInput label="Mixed field" value={8} onChange={() => {}} mixed />
        <PropertyInput label="Read only field" value={8} onChange={() => {}} readOnly />
      </div>,
    );

    for (const name of ['Plain', 'Mixed field', 'Read only field']) {
      const input = screen.getByRole('textbox', { name }) as HTMLInputElement;
      const label = screen.getByText(name);
      expect(label.tagName).toBe('LABEL');
      expect(label.getAttribute('for')).toBe(input.id);
      expect(input.hasAttribute('aria-label')).toBe(false);
      expect(screen.getAllByRole('textbox', { name })).toHaveLength(1);

      const activated = vi.fn();
      input.addEventListener('click', activated);
      label.click();
      expect(activated).toHaveBeenCalledOnce();
    }
  });

  it('a bindable field keeps its native label and adds a separate binding trigger', async () => {
    const { doc } = await renderWithDoc(<div />);
    const { rect } = seedRect(doc, 200);
    cleanup();
    render(
      <WorkspaceDocProvider value={doc}>
        <PropertyInput
          nodeId={rect.id}
          target={WIDTH_TARGET}
          label="X"
          value={200}
          onChange={() => {}}
        />
      </WorkspaceDocProvider>,
    );

    const input = screen.getByRole('textbox', { name: 'X' }) as HTMLInputElement;
    const label = screen.getByText('X');
    expect(label.tagName).toBe('LABEL');
    expect(label.getAttribute('for')).toBe(input.id);
    expect(input.hasAttribute('aria-label')).toBe(false);
    expect(screen.getAllByRole('textbox', { name: 'X' })).toHaveLength(1);
    const trigger = screen.getByRole('button', { name: 'Token binding: X' });
    expect(trigger.textContent).not.toContain('X');
    expect(trigger.getAttribute('value')).toBe('unbound');
  });

  it('routes a sourceable field through SourceablePropertyInput: `25+3` → 28 + stored entry', async () => {
    const user = userEvent.setup();
    const { doc } = await renderWithDoc(<div />);
    const { page, rect } = seedRect(doc, 100);
    cleanup();
    render(<Harness doc={doc} nodeId={rect.id} />);

    const input = screen.getByLabelText('Width') as HTMLInputElement;
    expect(screen.getByRole('button', { name: 'Token binding: Width' }).textContent).not.toContain('W');
    expect(input.getAttribute('aria-label')).toBe('Width');
    expect(input.value).toBe('100');

    await user.click(input);
    await user.clear(input);
    await user.type(input, '25+3');
    await user.tab(); // blur → commit

    // Field collapses to the resolved px.
    await waitFor(() => {
      expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe('28');
    });

    // Node carries the resolved px AND a valueSources entry holding the source.
    const stored = page.sceneGraph.getNode(rect.id);
    expect(stored?.components.transform.width).toBe(28);
    expect(stored?.components.valueSources?.sources).toMatchObject({
      'transform:width': { source: '25+3' },
    });
  });

  it('a plain number leaves no valueSources entry', async () => {
    const user = userEvent.setup();
    const { doc } = await renderWithDoc(<div />);
    const { page, rect } = seedRect(doc, 100);
    cleanup();
    render(<Harness doc={doc} nodeId={rect.id} />);

    const input = screen.getByLabelText('Width') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.type(input, '50');
    await user.tab();

    await waitFor(() => {
      const stored = page.sceneGraph.getNode(rect.id);
      expect(stored?.components.transform.width).toBe(50);
      expect(stored?.components.valueSources?.sources['transform:width']).toBeUndefined();
    });
    expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe('50');
  });

  it('a pure-reference binding still shows the token pill (owned by PropertyInput), no `=` glyph', async () => {
    const tokenId = parseTokenId('var_base');
    const { doc } = await renderWithDoc(<div />, {
      setup: (doc) => {
        doc.tokenStore.addSet({
          id: 's',
          name: 'Sizing',
          tokens: {
            [tokenId]: {
              id: tokenId,
              setId: 's',
              path: 'base',
              name: 'base',
              type: 'sizing',
              value: { type: 'sizing', source: '40px' },
            },
          },
        });
      },
    });
    const { page, rect } = seedRect(doc, 40);
    await doc.atomic('seed', () => {
      page.sceneGraph.updateComponent(rect.id, 'valueSources', {
        sources: { 'transform:width': { source: '{base}' } },
      });
    });
    cleanup();
    render(<Harness doc={doc} nodeId={rect.id} />);

    // Pill is present (rendered by PropertyInput over the idle value).
    await waitFor(() => {
      expect(
        screen.getByRole('button', {
          name: 'Token binding: Width',
          description: /base/,
        }),
      ).toBeTruthy();
    });
    // No `=` glyph alongside the pill — pure reference belongs to the pill only.
    expect(screen.queryByText('=')).toBeNull();
  });

  it('shows the exact binding owned by an instance descendant', async () => {
    const tokenId = parseTokenId('instance_opacity');
    const { doc } = await renderWithDoc(<div />, {
      setup: (workspace) => {
        workspace.tokenStore.addSet({
          id: 's',
          name: 'Opacity',
          tokens: {
            [tokenId]: {
              id: tokenId,
              setId: 's',
              path: 'card.opacity',
              name: 'card.opacity',
              type: 'opacity',
              value: { type: 'opacity', source: '0.4' },
            },
          },
        });
      },
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    setCurrentLocalScene(new LocalScene(page.sceneGraph));
    const layerId = componentLayerId('card-layer');
    const componentSet = createNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    componentSet.id = 'set';
    const variant = createNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    const child = createNode('rect', {
      componentLayer: { id: layerId },
    });
    child.id = 'component-child';
    const instance = createNode('frame', {
      instance: { componentSetId: componentSet.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    instance.id = 'instance';
    await doc.atomic('Seed component instance', () => {
      page.sceneGraph.addNode(componentSet);
      page.sceneGraph.addNode(variant, componentSet.id);
      page.sceneGraph.addNode(child, variant.id);
      page.sceneGraph.addNode(instance);
    });
    const sceneTarget = {
      kind: 'instance-layer',
      instanceId: instance.id,
      layerPath: [layerId],
    } as const;
    const runner = new WorkspaceActionRunner(doc);
    const result = await runner.run('Bind instance opacity', (mutation) =>
      setPropertySource(doc, mutation, {
        pageId: page.id,
        sceneTarget,
        bindingTarget: { kind: 'appearance', field: 'opacity' },
        authoredSource: '{card.opacity}',
      }),
    );
    expect(result.ok && result.value).toMatchObject({ ok: true });

    cleanup();
    render(
      <WorkspaceDocProvider value={doc}>
        <PropertyInput
          nodeId={instance.id}
          sceneTarget={sceneTarget}
          target={{ kind: 'appearance', field: 'opacity' }}
          label='Opacity'
          value={40}
          onChange={() => {}}
        />
      </WorkspaceDocProvider>,
    );

    const binding = await screen.findByRole('button', {
      name: 'Token binding: Opacity',
    });
    // Bound, the pill is the field's one binding control and readout.
    expect(screen.getAllByRole('button', { name: 'Token binding: Opacity' })).toHaveLength(1);
    expect(binding.getAttribute('value')).toBe('card.opacity');
    expect(
      screen.getByRole('button', {
        name: 'Token binding: Opacity',
        description: /card\.opacity/,
      }),
    ).toBe(binding);
    expect(child.components.valueSources).toBeUndefined();
  });

  it('a target-less field keeps the plain-number path (no source entry, no pill)', async () => {
    // Sanity: PropertyInput used without nodeId/target is the plain numeric
    // field (auto-layout padding/gap, path-edit, preferences use it this way).
    let committed = -1;
    const { doc } = await renderWithDoc(
      <PropertyInput
        label="Gap"
        value={8}
        onChange={(n) => {
          committed = n;
        }}
        ariaLabel="Gap"
        min={0}
      />,
    );

    const input = screen.getByLabelText('Gap') as HTMLInputElement;
    expect(input.hasAttribute('aria-label')).toBe(false);
    expect(input.value).toBe('8');

    const user = userEvent.setup();
    // Entering edit mode swaps the read-only input for an editing input that
    // `Input.Value` focuses + selects on a deferred requestAnimationFrame. If we
    // start typing before that rAF fires, its mid-type `select()` clobbers the
    // caret and drops the leading char (`12` → `2`) — the source of the flake.
    // Click to enter edit mode, then await the focus+select rAF to settle (the
    // input becomes the active element and its full value is selected) BEFORE
    // typing. This makes the keystroke sequence deterministic without weakening
    // what the test proves (target-less → plain-number commit).
    await user.click(input);
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(input.value.length);
    });
    await user.clear(input);
    await user.type(input, '12');
    expect(input.value).toBe('12');
    await user.tab();

    await waitFor(() => expect(committed).toBe(12));
    // No token pill / binding control surfaces without a target.
    expect(screen.queryByRole('button', { name: /^Token binding:/ })).toBeNull();
    void doc;
  });

  it('delegates scrub lifecycle and values to an explicit edit binding', async () => {
    const requestPointerLock = HTMLElement.prototype.requestPointerLock;
    const exitPointerLock = document.exitPointerLock;
    HTMLElement.prototype.requestPointerLock = vi.fn(async function (this: HTMLElement) {
      Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: this });
    });
    document.exitPointerLock = vi.fn(() => {
      Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: null });
    });
    const begin = vi.fn();
    const write = vi.fn();
    const end = vi.fn();
    const cancel = vi.fn();
    try {
      await renderWithDoc(
        <PropertyInput label="Size" value={16} onChange={() => {}} editBinding={{ begin, write, end, cancel }} />,
      );
      const label = screen.getByText('Size');
      fireEvent.pointerDown(label);
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: 3 }));
        window.dispatchEvent(new MouseEvent('mouseup'));
      });

      expect(begin).toHaveBeenCalledTimes(1);
      expect(write).toHaveBeenCalledWith(19);
      expect(end).toHaveBeenCalledTimes(1);
      expect(cancel).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.requestPointerLock = requestPointerLock;
      document.exitPointerLock = exitPointerLock;
    }
  });

  it('delegates a direct numeric keyboard commit to a sourceable edit binding', async () => {
    const { doc } = await renderWithDoc(<div />);
    const { rect } = seedRect(doc, 100);
    cleanup();
    const begin = vi.fn();
    const write = vi.fn();
    const end = vi.fn();
    const cancel = vi.fn();
    render(
      <WorkspaceDocProvider value={doc}>
        <PropertyInput
          nodeId={rect.id}
          target={WIDTH_TARGET}
          label="W"
          value={100}
          onChange={() => {}}
          editBinding={{ begin, write, end, cancel }}
        />
      </WorkspaceDocProvider>,
    );

    const input = screen.getByRole('textbox', { name: 'W' });
    const user = userEvent.setup();
    await user.click(input);
    await user.clear(input);
    await user.type(input, '30{Enter}');

    expect(begin).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledWith(30);
    expect(end).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
  });
});
