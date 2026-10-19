/**
 * SourceablePropertyInput — a property-panel number field that ALSO accepts
 * advanced values (math `25+3`, units `1rem`/`50%`, `{refs}`).
 *
 * UX under test:
 * - Blurred: shows the resolved px number (from `value`).
 * - Focused: shows the source string (from the node's stored `valueSources`
 *   entry, or the formatted px when there's no entry).
 * - Commit (Enter/blur): routes through `setValueSource`. On `{ ok:false }` it
 *   fails closed — reverts the field + shows a brief inline error.
 * - A quiet `=` glyph indicates a non-trivial source (unit/expression) exists;
 *   it's absent for a plain number.
 *
 * These are integration-style tests: render the component against a real
 * `WorkspaceDoc`, drive it like a user, assert against the node in
 * `page.sceneGraph`.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createNode } from '@repo/engine/nodes';
import { componentLayerId, LocalScene } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { parseTokenId } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import {
  attachSceneGraph,
  requireGraph,
  useSceneNode,
} from '@/features/editor/core/stores/scene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { SourceablePropertyInput } from '@/features/editor/ui/values/SourceablePropertyInput';
import { renderWithDoc } from '../../../../_test-utils';

const WIDTH_TARGET = { kind: 'transform', field: 'width' } as const;

/**
 * Seed a rect on the active page and wire the imperative pointers the ops read
 * (`setCurrentDoc` for the atomic boundary + resolution context, the scene
 * store for `requireGraph` / `useSceneNode`).
 */
function seedRect(doc: WorkspaceDoc, width = 100) {
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);
  // Publish a LocalScene so a scrub's `begin()` builds a live-edit session whose
  // previews land here (the same handle production publishes at engine boot).
  setCurrentLocalScene(new LocalScene(page.sceneGraph));
  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width, height: 70, rotation: 0 },
  });
  page.sceneGraph.addNode(rect);
  return { page, rect };
}

/**
 * A small harness that subscribes to the node and feeds its current width as
 * `value` — mirrors how the property panel passes the resolved px down. Using
 * `useSceneNode` keeps `value` live across commits/scrubs.
 */
function Inner({ nodeId }: { nodeId: string }) {
  const node = useSceneNode(nodeId);
  const width = node?.components.transform.width ?? 0;
  const { write } = useLiveEditSession();
  return (
    <SourceablePropertyInput
      nodeId={nodeId}
      sceneTarget={{ kind: 'node', nodeId }}
      target={WIDTH_TARGET}
      value={width}
      onChange={(value) => {
        write('Width', [
          {
            kind: 'set-property',
            target: { kind: 'node', nodeId },
            property: {
              kind: 'component-field',
              component: 'transform',
              path: ['width'],
            },
            value,
          },
        ]);
      }}
      label='W'
      ariaLabel='Width'
    />
  );
}

function Harness({ doc, nodeId }: { doc: WorkspaceDoc; nodeId: string }) {
  return (
    <WorkspaceDocProvider value={doc}>
      <Inner nodeId={nodeId} />
    </WorkspaceDocProvider>
  );
}

/**
 * A percent field: it DISPLAYS a 0..1 model value scaled by 100 and its
 * `onChange` scales back. `appearance.opacity` is the real one in the panel.
 */
function PercentInner({ nodeId }: { nodeId: string }) {
  const node = useSceneNode(nodeId);
  const opacity = node?.components.appearance.opacity ?? 1;
  return (
    <SourceablePropertyInput
      nodeId={nodeId}
      sceneTarget={{ kind: 'node', nodeId }}
      target={{ kind: 'appearance', field: 'opacity' }}
      value={Math.round(opacity * 100)}
      onChange={(v) => {
        requireGraph().updateComponent(nodeId, 'appearance', {
          opacity: v / 100,
        });
      }}
      suffix='%'
      ariaLabel='Opacity'
    />
  );
}

function PercentHarness({
  doc,
  nodeId,
}: {
  doc: WorkspaceDoc;
  nodeId: string;
}) {
  return (
    <WorkspaceDocProvider value={doc}>
      <PercentInner nodeId={nodeId} />
    </WorkspaceDocProvider>
  );
}

describe('SourceablePropertyInput — percent fields', () => {
  afterEach(() => cleanup());

  it('commits a bare number as a percent, not as the raw fraction', async () => {
    // The field shows `40` beside a `%` suffix. Committing that back must mean
    // 40 PERCENT — handing it to the generic value writer would store 40 in a
    // 0..1 field and the row would read back 4000%.
    const { doc, user } = await renderWithDoc(<div />, {});
    const { page, rect } = seedRect(doc);
    cleanup();
    render(<PercentHarness doc={doc} nodeId={rect.id} />);

    const input = screen.getByLabelText('Opacity');
    await user.click(input);
    await user.clear(input);
    await user.type(input, '40');
    await user.tab();
    await act(async () => awaitWorkspaceActionsIdle(doc));

    await waitFor(() => {
      expect(
        page.sceneGraph.getNode(rect.id)?.components.appearance.opacity,
      ).toBeCloseTo(0.4, 5);
    });
    expect(
      page.sceneGraph.getNode(rect.id)?.components.valueSources,
    ).toBeUndefined();
  });

  it('a token-bound percent field collapses to a number in ONE undo entry', async () => {
    // Committing a bare number over a source has two effects — drop the entry,
    // write the value — and the workspace runner rejects a nested action, so
    // doing them as two calls would split one user edit into two undo entries:
    // the first Cmd+Z would restore the token without restoring the value.
    const { doc, user } = await renderWithDoc(<div />, {});
    const { page, rect } = seedRect(doc);
    cleanup();
    render(<PercentHarness doc={doc} nodeId={rect.id} />);

    const input = screen.getByLabelText('Opacity');
    await user.click(input);
    await user.clear(input);
    await user.type(input, '40%'); // an opacity-compatible source entry
    await user.tab();
    await waitFor(() => {
      expect(
        page.sceneGraph.getNode(rect.id)?.components.valueSources,
      ).toBeDefined();
    });

    doc.undo.stopCapturing();
    doc.undo.clear();

    await user.click(input);
    await user.clear(input);
    await user.type(input, '40');
    await user.tab();
    await act(async () => awaitWorkspaceActionsIdle(doc));
    await waitFor(() => {
      expect(
        page.sceneGraph.getNode(rect.id)?.components.appearance.opacity,
      ).toBeCloseTo(0.4, 5);
      expect(
        page.sceneGraph.getNode(rect.id)?.components.valueSources,
      ).toBeUndefined();
    });
    expect(doc.undo.undoStackLength).toBe(1);
  });

  it('an explicit percent literal still goes the generic route', async () => {
    // Typing the unit out is the advanced path: the value writer converts it
    // itself. Guards the obvious wrong fix — stripping a `%` and treating it as
    // a bare number would halve the value here.
    const { doc, user } = await renderWithDoc(<div />, {});
    const { page, rect } = seedRect(doc);
    cleanup();
    render(<PercentHarness doc={doc} nodeId={rect.id} />);

    const input = screen.getByLabelText('Opacity');
    await user.click(input);
    await user.clear(input);
    await user.type(input, '25%');
    await user.tab();

    await waitFor(() => {
      expect(
        page.sceneGraph.getNode(rect.id)?.components.appearance.opacity,
      ).toBeCloseTo(0.25, 5);
    });
  });
});

describe('SourceablePropertyInput', () => {
  afterEach(() => cleanup());

  it('routes an instance descendant through the canonical Property source operation', async () => {
    const { doc, user } = await renderWithDoc(<div />);
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    setCurrentLocalScene(new LocalScene(page.sceneGraph));
    const layerId = componentLayerId('content');
    const componentSet = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    componentSet.id = 'set';
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    const child = createTestNode('rect', {
      componentLayer: { id: layerId },
      transform: { x: 0, y: 0, width: 100, height: 70, rotation: 0 },
    });
    child.id = 'component-child';
    const instance = createTestNode('frame', {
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
    const onChange = vi.fn();
    cleanup();
    render(
      <WorkspaceDocProvider value={doc}>
        <SourceablePropertyInput
          nodeId={instance.id}
          sceneTarget={{
            kind: 'instance-layer',
            instanceId: instance.id,
            layerPath: [layerId],
          }}
          target={{ kind: 'appearance', field: 'opacity' }}
          value={1}
          onChange={onChange}
          label='Opacity'
          ariaLabel='Instance opacity'
        />
      </WorkspaceDocProvider>,
    );

    const input = screen.getByLabelText('Instance opacity');
    await user.click(input);
    await user.clear(input);
    await user.type(input, '200%');
    await user.tab();
    await act(async () => awaitWorkspaceActionsIdle(doc));

    await waitFor(() => {
      expect(
        doc.propertySourceDiagnostics.get({
          pageId: page.id,
          sceneTarget: {
            kind: 'instance-layer',
            instanceId: instance.id,
            layerPath: [layerId],
          },
          bindingTarget: { kind: 'appearance', field: 'opacity' },
        }),
      ).toMatchObject({ code: 'out-of-range' });
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('blurred shows resolved px', async () => {
    const { doc } = await renderWithDoc(<div />);
    const { rect } = seedRect(doc, 100);
    cleanup();
    render(<Harness doc={doc} nodeId={rect.id} />);

    const input = screen.getByLabelText('Width') as HTMLInputElement;
    expect(input.value).toBe('100');
  });

  it('precision preserves meaningful decimals without trailing zeroes', async () => {
    const { doc } = await renderWithDoc(<div />);
    const { rect } = seedRect(doc, 16.5);
    cleanup();
    render(
      <WorkspaceDocProvider value={doc}>
        <SourceablePropertyInput
          nodeId={rect.id}
          target={WIDTH_TARGET}
          value={16.5}
          onChange={() => {}}
          label='W'
          ariaLabel='Width'
          precision={2}
        />
      </WorkspaceDocProvider>,
    );

    expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
      '16.5',
    );
  });

  it('typing `25+3` then blur → shows 28, retains source on refocus, node width is 28', async () => {
    const user = userEvent.setup();
    const { doc } = await renderWithDoc(<div />);
    const { page, rect } = seedRect(doc, 100);
    cleanup();
    render(<Harness doc={doc} nodeId={rect.id} />);

    const input = screen.getByLabelText('Width') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.type(input, '25+3');
    await user.tab(); // blur → commit

    // Field collapses to the resolved px.
    await waitFor(() => {
      expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
        '28',
      );
    });

    // Node updated with a valueSources entry holding the raw source.
    const stored = page.sceneGraph.getNode(rect.id);
    expect(stored?.components.transform.width).toBe(28);
    expect(stored?.components.valueSources?.sources).toMatchObject({
      'transform:width': { source: '25+3' },
    });

    // Refocusing shows the SOURCE string, not the px.
    await user.click(screen.getByLabelText('Width'));
    await waitFor(() => {
      expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
        '25+3',
      );
    });
  });

  it('typing `25+3` then ENTER keeps the source entry (no debounced blur double-commit)', async () => {
    // Regression: Enter commits `25+3` (entry stored), then `inputRef.blur()`
    // fires the 150ms-debounced blur-commit with the now-resolved `28` text →
    // a SECOND setValueSource('28') silently wipes the expression. The Enter
    // commit must cancel the pending blur-commit so the entry survives.
    const user = userEvent.setup();
    const { doc } = await renderWithDoc(<div />);
    const { page, rect } = seedRect(doc, 100);
    cleanup();
    render(<Harness doc={doc} nodeId={rect.id} />);

    const input = screen.getByLabelText('Width') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.type(input, '25+3');
    await user.keyboard('{Enter}');

    // Field collapses to the resolved px.
    await waitFor(() => {
      expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
        '28',
      );
    });

    // Wait past the 150ms debounced-blur window so any stray second commit
    // would have landed and wiped the entry.
    await new Promise((r) => setTimeout(r, 250));

    // The expression entry SURVIVES + the resolved px is intact.
    const stored = page.sceneGraph.getNode(rect.id);
    expect(stored?.components.transform.width).toBe(28);
    expect(
      stored?.components.valueSources?.sources['transform:width']?.source,
    ).toBe('25+3');

    // Refocusing still shows the SOURCE string (source retained).
    await user.click(screen.getByLabelText('Width'));
    await waitFor(() => {
      expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
        '25+3',
      );
    });
  });

  it('typing `1rem` then ENTER keeps the source entry (no debounced blur double-commit)', async () => {
    const user = userEvent.setup();
    const { doc } = await renderWithDoc(<div />);
    const { page, rect } = seedRect(doc, 100);
    cleanup();
    render(<Harness doc={doc} nodeId={rect.id} />);

    const input = screen.getByLabelText('Width') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.type(input, '1rem');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
        '16',
      );
    });

    await new Promise((r) => setTimeout(r, 250));

    const stored = page.sceneGraph.getNode(rect.id);
    expect(stored?.components.transform.width).toBe(16);
    expect(
      stored?.components.valueSources?.sources['transform:width']?.source,
    ).toBe('1rem');
  });

  it('typing `1rem` then blur → shows 16, entry stored', async () => {
    const user = userEvent.setup();
    const { doc } = await renderWithDoc(<div />);
    const { page, rect } = seedRect(doc, 100);
    cleanup();
    render(<Harness doc={doc} nodeId={rect.id} />);

    const input = screen.getByLabelText('Width') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.type(input, '1rem');
    await user.tab();

    await waitFor(() => {
      expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
        '16',
      );
    });
    const stored = page.sceneGraph.getNode(rect.id);
    expect(stored?.components.transform.width).toBe(16);
    expect(stored?.components.valueSources?.sources).toMatchObject({
      'transform:width': { source: '1rem' },
    });
  });

  it('typing a plain `120` clears a prior entry, shows 120, no valueSources entry', async () => {
    const user = userEvent.setup();
    const { doc } = await renderWithDoc(<div />);
    const { page, rect } = seedRect(doc, 100);

    // Prime a prior unit-source entry.
    await doc.atomic('seed', () => {
      page.sceneGraph.updateComponent(rect.id, 'valueSources', {
        sources: { 'transform:width': { source: '1rem' } },
      });
    });

    cleanup();
    render(<Harness doc={doc} nodeId={rect.id} />);

    const input = screen.getByLabelText('Width') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.type(input, '120');
    await user.tab();

    // Wait for the (debounced) commit to land on the node — the plain-number
    // path clears the entry and writes the bare number.
    await waitFor(() => {
      const stored = page.sceneGraph.getNode(rect.id);
      expect(stored?.components.transform.width).toBe(120);
      expect(
        stored?.components.valueSources?.sources['transform:width'],
      ).toBeUndefined();
    });
    expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
      '120',
    );
  });

  it('typing invalid `abc` retains the source and last valid value with a diagnostic', async () => {
    const user = userEvent.setup();
    const { doc } = await renderWithDoc(<div />);
    const { page, rect } = seedRect(doc, 100);
    cleanup();
    render(<Harness doc={doc} nodeId={rect.id} />);

    const input = screen.getByLabelText('Width') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.type(input, 'abc');
    await user.tab();

    // Field reverts to the prior px (no bad text left behind).
    await waitFor(() => {
      expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
        '100',
      );
    });
    // Inline error surfaced.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      screen
        .getByRole('textbox', { name: 'Width', description: 'Invalid value' })
        .getAttribute('aria-invalid'),
    ).toBe('true');
    expect(
      document
        .getElementById(input.getAttribute('aria-describedby')!)
        ?.getAttribute('aria-live'),
    ).toBe('off');
    // Materialized value stays last-good while the authored source and its
    // recoverable diagnostic remain queryable.
    const stored = page.sceneGraph.getNode(rect.id);
    expect(stored?.components.transform.width).toBe(100);
    expect(stored?.components.valueSources?.sources['transform:width']).toEqual(
      { source: 'abc' },
    );
    expect(
      doc.propertySourceDiagnostics.get({
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: rect.id },
        bindingTarget: WIDTH_TARGET,
      }),
    ).toMatchObject({ code: 'invalid-source' });
  });

  it('typing raw `50%` for Width retains a recoverable invalid binding', async () => {
    const user = userEvent.setup();
    const { doc } = await renderWithDoc(<div />);
    const { page, rect } = seedRect(doc, 100);
    cleanup();
    render(<Harness doc={doc} nodeId={rect.id} />);
    const undoDepth = doc.undo.undoStackLength;

    const input = screen.getByLabelText('Width') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.type(input, '50%');
    await user.tab();

    await waitFor(() => {
      expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
        '100',
      );
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      screen
        .getByRole('textbox', { name: 'Width', description: 'Invalid value' })
        .getAttribute('aria-invalid'),
    ).toBe('true');
    expect(
      document
        .getElementById(input.getAttribute('aria-describedby')!)
        ?.getAttribute('aria-live'),
    ).toBe('off');
    expect(page.sceneGraph.getNode(rect.id)?.components.transform.width).toBe(
      100,
    );
    expect(
      page.sceneGraph.getNode(rect.id)?.components.valueSources?.sources[
        'transform:width'
      ],
    ).toEqual({ source: '50%' });
    expect(
      doc.propertySourceDiagnostics.get({
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: rect.id },
        bindingTarget: WIDTH_TARGET,
      }),
    ).toMatchObject({ code: 'missing-basis' });
    expect(doc.undo.undoStackLength).toBe(undoDepth + 1);
  });

  it('keeps an existing Number reference on the legacy Width path', async () => {
    const tokenId = parseTokenId('number-width');
    const user = userEvent.setup();
    const { doc } = await renderWithDoc(<div />, {
      setup: (doc) => {
        doc.tokenStore.addSet({
          id: 'numbers',
          name: 'Numbers',
          tokens: {
            [tokenId]: {
              id: tokenId,
              setId: 'numbers',
              path: 'legacy.width',
              name: 'legacy.width',
              type: 'number',
              value: { type: 'number', source: '72' },
            },
          },
        });
      },
    });
    const { page, rect } = seedRect(doc, 100);
    cleanup();
    render(<Harness doc={doc} nodeId={rect.id} />);

    const input = screen.getByLabelText('Width') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.type(input, '{{legacy.width}');
    await user.tab();

    await waitFor(() => {
      expect(page.sceneGraph.getNode(rect.id)?.components.transform.width).toBe(
        72,
      );
    });
    expect(
      page.sceneGraph.getNode(rect.id)?.components.valueSources?.sources[
        'transform:width'
      ],
    ).toEqual({ source: '{legacy.width}' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('quiet `=` glyph is present for a unit/expression source, absent for a plain number', async () => {
    const { doc } = await renderWithDoc(<div />);
    const { page, rect } = seedRect(doc, 16);

    // Plain number → no glyph.
    cleanup();
    const { unmount } = render(<Harness doc={doc} nodeId={rect.id} />);
    expect(screen.queryByText('=')).toBeNull();
    unmount();

    // Unit source → glyph present.
    await doc.atomic('seed', () => {
      page.sceneGraph.updateComponent(rect.id, 'valueSources', {
        sources: { 'transform:width': { source: '1rem' } },
      });
    });
    render(<Harness doc={doc} nodeId={rect.id} />);
    await waitFor(() => {
      expect(screen.getByText('=')).toBeTruthy();
    });
  });

  it('quiet `=` glyph is absent for a pure-reference source (handled by the binding pill)', async () => {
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
    expect(screen.queryByText('=')).toBeNull();
  });

  // jsdom lacks the Pointer Lock API `useScrub` relies on, so stub it and drive
  // the real pointerdown → mousemove → (mouseup | Escape) sequence through the
  // actual DragLabel scrub wiring. The `onChange` mirrors `useTransform`: it
  // builds a full-transform patch and routes it through the live-edit session's
  // `write`, so the drag PREVIEWS on the overlay (committed graph untouched) and
  // lands as ONE atomic on release — the source-entry detach riding the same
  // gesture. This exercises the end-to-end batch-on-release collapse path.
  function withPointerLockStubbed(fn: () => Promise<void>): Promise<void> {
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
    return fn().finally(() => {
      (
        HTMLElement.prototype as { requestPointerLock?: () => void }
      ).requestPointerLock = origRPL;
      (Document.prototype as { exitPointerLock?: () => void }).exitPointerLock =
        origEPL;
    });
  }

  /** A harness whose `onChange` routes the dragged px through the live-edit session
   *  (full-transform patch), exactly as `useTransform().setWidth` does. */
  function ScrubInner({ nodeId }: { nodeId: string }) {
    const node = useSceneNode(nodeId);
    const width = node?.components.transform.width ?? 0;
    const { write } = useLiveEditSession();
    return (
      <SourceablePropertyInput
        nodeId={nodeId}
        target={WIDTH_TARGET}
        value={width}
        onChange={(n) => {
          write('Width', [
            {
              kind: 'set-property',
              target: { kind: 'node', nodeId },
              property: {
                kind: 'component-field',
                component: 'transform',
                path: ['width'],
              },
              value: n,
            },
          ]);
        }}
        label='W'
        ariaLabel='Width'
      />
    );
  }

  it('scrubbing a `1rem` field lands ONE undo entry that sets px AND drops the source', async () => {
    await withPointerLockStubbed(async () => {
      const { doc } = await renderWithDoc(<div />);
      const { page, rect } = seedRect(doc, 16);
      await doc.atomic('seed', () => {
        page.sceneGraph.updateComponent(rect.id, 'valueSources', {
          sources: { 'transform:width': { source: '1rem' } },
        });
      });
      cleanup();
      render(
        <WorkspaceDocProvider value={doc}>
          <ScrubInner nodeId={rect.id} />
        </WorkspaceDocProvider>,
      );

      const undoBefore = doc.undo.undoStackLength;
      const label = screen.getByText('W');
      const input = screen.getByLabelText('Width') as HTMLInputElement;
      fireEvent.focus(input);
      expect(input.value).toBe('1rem');
      fireEvent.pointerDown(label);
      // A single drag → +10 total from 16. The field must show the local
      // preview while the committed graph is still unchanged.
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: 3 }));
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: 3 }));
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: 4 }));
      });
      expect(input.value).toBe('26');
      expect(page.sceneGraph.getNode(rect.id)?.components.transform.width).toBe(
        16,
      );

      act(() => {
        window.dispatchEvent(new MouseEvent('mouseup'));
      });

      await waitFor(() => {
        const stored = page.sceneGraph.getNode(rect.id);
        expect(stored?.components.transform.width).toBe(26); // final px landed
        // Source entry dropped (detach-on-edit rode the same gesture).
        expect(
          stored?.components.valueSources?.sources['transform:width'],
        ).toBeUndefined();
      });

      // The whole multi-tick gesture = exactly ONE undo entry (batch-on-release),
      // and undoing it restores BOTH the width AND the source.
      expect(doc.undo.undoStackLength - undoBefore).toBe(1);
      act(() => doc.undo.undo());
      const reverted = page.sceneGraph.getNode(rect.id);
      expect(reverted?.components.transform.width).toBe(16);
      expect(
        reverted?.components.valueSources?.sources['transform:width']?.source,
      ).toBe('1rem');
    });
  });

  it('Escape mid-scrub reverts the px AND restores the source (nothing committed)', async () => {
    await withPointerLockStubbed(async () => {
      const { doc } = await renderWithDoc(<div />);
      const { page, rect } = seedRect(doc, 16);
      await doc.atomic('seed', () => {
        page.sceneGraph.updateComponent(rect.id, 'valueSources', {
          sources: { 'transform:width': { source: '1rem' } },
        });
      });
      cleanup();
      render(
        <WorkspaceDocProvider value={doc}>
          <ScrubInner nodeId={rect.id} />
        </WorkspaceDocProvider>,
      );

      const undoBefore = doc.undo.undoStackLength;
      const label = screen.getByText('W');
      const input = screen.getByLabelText('Width') as HTMLInputElement;
      fireEvent.focus(input);
      expect(input.value).toBe('1rem');
      fireEvent.pointerDown(label);
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: 5 }));
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: 5 }));
        // Abandon the gesture — useScrub fires onScrubCancel on Escape.
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });
      expect(input.value).toBe('16');

      // The input intentionally keeps DOM focus during pointer lock. Its first
      // later blur must not debounce-commit the scrub presentation as source.
      fireEvent.blur(input);
      await new Promise((resolve) => setTimeout(resolve, 250));

      // Nothing committed — width and source are untouched, no undo entry.
      const stored = page.sceneGraph.getNode(rect.id);
      expect(stored?.components.transform.width).toBe(16);
      expect(
        stored?.components.valueSources?.sources['transform:width']?.source,
      ).toBe('1rem');
      expect(doc.undo.undoStackLength).toBe(undoBefore);
    });
  });
});
