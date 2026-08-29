import { useState } from 'react';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { sceneTargetKey } from '@repo/engine/scene';
import { layerRowIndent } from '@/features/editor/ui/layers/layerRowMetrics';
import { renderWithDoc } from '../../../_test-utils';
import { SidebarHomeView } from '@/features/editor/templates/primary/SidebarHomeView';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useCanvasTokensStore } from '@/features/editor/core/stores/canvasTokens';
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  WorkSpaceContext,
  useWorkSpaceValue,
} from '@/features/editor/templates/primary/WorkSpaceContext';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useSelectionStore.getState().clearSelection();
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  // The ask outlives a render — it is the reader's, and it is persisted — so
  // each case states its own starting point, in memory and on disk.
  useCanvasTokensStore.setState({ requested: false });
  window.localStorage.removeItem('editor:canvasTokensRequested');
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

function SidebarHarness({
  availableModels = [
    { id: 'claude-sonnet', displayName: 'Claude Sonnet' },
  ],
  agentAvailabilityDiagnostics = [],
}: Readonly<{
  availableModels?: readonly { id: string; displayName: string }[];
  agentAvailabilityDiagnostics?: readonly {
    code: 'agent.executable-missing';
    message: string;
  }[];
}>) {
  const [open, setOpen] = useState(false);
  const value = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
    availableModels,
    agentAvailabilityDiagnostics,
  });

  return (
    <WorkSpaceContext value={value}>
      <SidebarHomeView />
    </WorkSpaceContext>
  );
}

/** Renders the view over a page holding a few layers, so the tree has content. */
function renderView(
  availableModels?: readonly { id: string; displayName: string }[],
  agentAvailabilityDiagnostics?: readonly {
    code: 'agent.executable-missing';
    message: string;
  }[],
) {
  return renderWithDoc(
    <SidebarHarness
      availableModels={availableModels}
      agentAvailabilityDiagnostics={agentAvailabilityDiagnostics}
    />,
    {
    setup: (doc) => {
      const page = doc.getPages()[0];
      attachSceneGraph(page.sceneGraph);
      for (const name of ['Rect A', 'Rect B', 'Rect C']) {
        page.sceneGraph.addNode({ ...createTestNode('rect'), name });
      }
    },
    },
  );
}

function renderEmptyView() {
  return renderWithDoc(<SidebarHarness />, {
    setup: (doc) => {
      const page = doc.getPages()[0];
      attachSceneGraph(page.sceneGraph);
    },
  });
}

describe('SidebarHomeView', () => {
  it('aligns the left canvas modules to the right-side edge rhythm', async () => {
    await renderView();

    const actions = screen.getByRole('group', {
      name: 'Workspace actions',
    });
    const stack = actions.parentElement as HTMLElement;

    expect(stack.style.left).toBe('6px');
    expect(stack.style.top).toBe('6px');
    expect(stack.style.gap).toBe('6px');
  });

  it('uses the Colors icon for the Tokens action', async () => {
    await renderView();

    const tokens = screen.getByRole('button', { name: 'Tokens' });
    const paths = tokens.querySelectorAll('svg path');

    expect(paths).toHaveLength(1);
    expect(paths[0]?.getAttribute('d')).toContain('M17.5798 9.71016');
  });

  it('matches the New task label tone to the zoom percentage', async () => {
    await renderView();

    const label = screen
      .getByRole('button', { name: 'New task' })
      .querySelector('span');

    expect(label?.classList.contains('text-foreground-subtle')).toBe(true);
    expect(label?.classList.contains('font-medium')).toBe(true);
  });

  it('hides the Layers module when the scene has no layers', async () => {
    await renderEmptyView();

    expect(screen.queryByRole('region', { name: 'Layers' })).toBeNull();
    expect(
      screen.getByRole('group', { name: 'Workspace actions' }),
    ).toBeTruthy();
  });

  it('shows the Layers module when the first layer is added', async () => {
    const { doc } = await renderEmptyView();

    expect(screen.queryByRole('region', { name: 'Layers' })).toBeNull();

    act(() => {
      doc.getPages()[0]!.sceneGraph.addNode({
        ...createTestNode('rect'),
        name: 'First layer',
      });
    });

    expect(screen.getByRole('region', { name: 'Layers' })).toBeTruthy();
  });

  it('exposes workspace actions, task selection, and section headings semantically', async () => {
    const { user } = await renderView();

    expect(
      screen.getByRole('heading', { level: 2, name: 'Layers' }),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'New task' }));

    expect(
      screen.getByRole('heading', { level: 2, name: 'Tasks' }),
    ).toBeTruthy();

    expect(
      screen
        .getByRole('button', { name: 'Untitled task' })
        .getAttribute('aria-pressed'),
    ).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(
      screen
        .getByRole('button', { name: 'Tokens' })
        .getAttribute('aria-pressed'),
    ).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(
      screen
        .getByRole('button', { name: 'Tokens' })
        .getAttribute('aria-pressed'),
    ).toBe('false');

    // Marketplace, Assets and Plugins are gone — nothing ships behind them.
    for (const name of ['Marketplace', 'Assets', 'Plugins']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  /**
   * The module stands IN FOR the panel, so the two are never up together: the
   * view computes its own visibility from where the panel is. Opening the panel
   * from the module therefore reads as a hand-off — the card gives way to the
   * surface it was standing in for — and closing the panel brings it straight
   * back, because the ASK it was shown for is untouched by either.
   */
  it('hands the reader over to the Tokens panel, and takes them back', async () => {
    act(() => {
      useCanvasTokensStore.getState().reveal();
    });
    const { user } = await renderView();

    const tokensAction = screen.getByRole('button', { name: 'Tokens' });
    expect(tokensAction.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();

    await user.click(
      screen.getByRole('button', { name: 'Open the Tokens panel' }),
    );

    // The panel is up — the same state the workspace-actions button reports,
    // because it is the same act.
    expect(
      screen
        .getByRole('button', { name: 'Tokens' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    // …and the stand-in has given way rather than doubling it.
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Open the Tokens panel' }),
    ).toBeNull();

    // Closing the panel again returns the module: dismissing is a separate act
    // and nothing here performed it.
    await user.click(screen.getByRole('button', { name: 'Tokens' }));

    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();
    expect(useCanvasTokensStore.getState().requested).toBe(true);
  });

  it('offers the empty Tasks section a `+` instead of a placeholder sentence', async () => {
    const { user } = await renderView();

    expect(screen.queryByText('No tasks yet')).toBeNull();

    const add = screen.getByRole('button', { name: 'New task' });
    await user.click(add);

    expect(screen.getByRole('button', { name: 'Untitled task' })).toBeTruthy();
    // The `+` stays put once the section has content — it is the section's
    // create affordance, not an empty state that disappears.
    expect(screen.getByRole('button', { name: 'New task' })).toBeTruthy();
  });

  it('disables New task while no model is available', async () => {
    const { user } = await renderView([], [{
      code: 'agent.executable-missing',
      message: 'Install a supported agent provider CLI, then reopen Crystal.',
    }]);
    const add = screen.getByRole<HTMLButtonElement>('button', {
      name: 'New task',
    });

    expect(add.disabled).toBe(true);
    expect(
      screen.getByRole('status', { name: 'Agent availability' }).textContent,
    ).toBe('Install a supported agent provider CLI, then reopen Crystal.');
    await user.click(add);
    expect(screen.queryByRole('button', { name: 'Untitled task' })).toBeNull();
  });

  it('does not render an empty Tasks section', async () => {
    const { user } = await renderView();

    expect(
      screen.queryByRole('heading', { level: 2, name: 'Tasks' }),
    ).toBeNull();

    await user.click(screen.getByRole('button', { name: 'New task' }));

    const row = screen.getByRole('heading', {
      level: 2,
      name: 'Tasks',
    }).parentElement as HTMLElement;
    expect(row.classList.contains('py-2')).toBe(true);
  });

  it('deletes a task through its context menu', async () => {
    const { user } = await renderView();

    await user.click(screen.getByRole('button', { name: 'New task' }));
    const task = screen.getByRole('button', { name: 'Untitled task' });

    fireEvent.contextMenu(task);
    await user.click(await screen.findByText('Delete'));

    expect(screen.queryByRole('button', { name: 'Untitled task' })).toBeNull();
  });

  it('renames a task through its context menu', async () => {
    const { user } = await renderView();

    await user.click(screen.getByRole('button', { name: 'New task' }));

    fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Untitled task' }),
    );
    await user.click(await screen.findByText('Rename'));

    const input = screen.getByRole('textbox', { name: 'Task name' });
    await user.clear(input);
    await user.type(input, 'Refine hero{Enter}');

    expect(screen.getByRole('button', { name: 'Refine hero' })).toBeTruthy();
  });

  it('runs actions, tasks and layer rows at one type scale and ink', async () => {
    const { user } = await renderView();

    await user.click(screen.getByRole('button', { name: 'New task' }));

    const rows = [
      screen.getByRole('button', { name: 'New task' }),
      screen.getByRole('button', { name: 'Untitled task' }),
      screen.getByRole('treeitem', { name: 'Rect A' }),
    ];

    for (const row of rows) {
      expect(row.classList.contains('text-section-label')).toBe(true);
      expect(row.classList.contains('text-menu-item')).toBe(false);
      expect(row.classList.contains('text-app-menu')).toBe(false);
    }
  });

  it('uses the layer selection surface for selected content rows', async () => {
    const { user } = await renderView();

    await user.click(screen.getByRole('button', { name: 'New task' }));

    const rows = [screen.getByRole('button', { name: 'Untitled task' })];

    for (const row of rows) {
      expect(
        row.classList.contains(
          'aria-[pressed=true]:bg-[var(--panel-input-bg)]',
        ),
      ).toBe(true);
      expect(
        row.classList.contains('aria-[pressed=true]:bg-app-menu-selected'),
      ).toBe(false);
    }
  });

  it('aligns root layer content with the Layers heading', async () => {
    await renderView();

    const heading = screen.getByRole('heading', {
      level: 2,
      name: 'Layers',
    });
    const rootRows = screen.getByRole('tree').firstElementChild;
    const firstRoot = screen.getByRole('treeitem', { name: 'Rect A' });

    expect(heading.classList.contains('px-2')).toBe(true);
    expect(rootRows?.classList.contains('px-2')).toBe(true);
    // A root row starts where the dashboard's and the Tokens panel's rows do,
    // less the air its own disclosure column already carries — see
    // `layerRowMetrics`. It used to sit flush against the panel edge.
    expect(firstRoot.style.paddingLeft).toBe(`${layerRowIndent(0)}px`);
    // The row LEADS with its disclosure column, rendered whether or not this
    // row has an arrow to put in it — that reservation is what keeps a leaf's
    // icon in the same column as a frame's. So the icon is no longer the first
    // child; it is the one after the slot.
    expect(firstRoot.firstElementChild).not.toBeNull();
    expect(firstRoot.querySelector('svg')).not.toBeNull();
  });

  it('scrolls the layer tree only — the actions and tasks stay put', async () => {
    const { user } = await renderView();

    await user.click(screen.getByRole('button', { name: 'New task' }));

    const layersRegion = screen.getByRole('region', { name: 'Layers' });
    const newChat = screen.getByRole('button', { name: 'New task' });
    const tasksHeading = screen.getByRole('heading', {
      level: 2,
      name: 'Tasks',
    });
    const layersHeading = screen.getByRole('heading', {
      level: 2,
      name: 'Layers',
    });

    // A deep tree must never push the workspace actions or the task list out of
    // reach, so they sit ABOVE the scroll container, not inside it.
    expect(layersRegion.contains(newChat)).toBe(false);
    expect(layersRegion.contains(tasksHeading)).toBe(false);

    // …and the "Layers" heading labels its floating region while staying
    // outside the inner scroll container.
    expect(layersRegion.contains(layersHeading)).toBe(true);
    expect(
      layersRegion.contains(screen.getByRole('treeitem', { name: 'Rect A' })),
    ).toBe(true);
  });

  it('reveals a canvas selection by scrolling the Layers region', async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(performance.now());
      return 1;
    });

    const { doc } = await renderView();
    const selectedId = doc.getPages()[0]?.sceneGraph.getRootIds()[0];
    expect(selectedId).toBeDefined();
    const layersRegion = screen.getByRole('region', { name: 'Layers' });
    const scrollArea =
      layersRegion.querySelector<HTMLElement>('.overflow-y-auto');
    const selectedRow = screen
      .getAllByRole('treeitem')
      .find(
        (row) =>
          row.dataset.layerKey === sceneTargetKey(nodeSceneTarget(selectedId!)),
      );
    expect(scrollArea).not.toBeNull();
    expect(selectedRow).toBeDefined();

    Object.defineProperty(scrollArea!, 'clientHeight', {
      configurable: true,
      value: 100,
    });
    scrollArea!.scrollTop = 40;
    vi.spyOn(scrollArea!, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 200,
      top: 200,
      right: 200,
      bottom: 300,
      left: 0,
      width: 200,
      height: 100,
      toJSON: () => ({}),
    });
    vi.spyOn(selectedRow!, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 420,
      top: 420,
      right: 200,
      bottom: 450,
      left: 0,
      width: 200,
      height: 30,
      toJSON: () => ({}),
    });

    act(() => {
      useSelectionStore.getState().select(nodeSceneTarget(selectedId!));
    });

    expect(scrollArea!.scrollTop).toBe(225);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
