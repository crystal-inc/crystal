import { useState } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  within,
} from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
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
import { AiFlowDemoPresenceProvider } from '@/features/editor/ai-chat/AiFlowDemoPresenceContext';
import type { AiFlowDemoState } from '@/features/editor/ai-chat/aiFlowDemoRun';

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
  availableModels = [{ id: 'claude-sonnet', displayName: 'Claude Sonnet' }],
  showAiCursor = false,
  showProviderRun = false,
}: Readonly<{
  availableModels?: readonly { id: string; displayName: string }[];
  showAiCursor?: boolean;
  showProviderRun?: boolean;
}>) {
  const [open, setOpen] = useState(false);
  const [aiTaskRunning, setAiTaskRunning] = useState(showAiCursor);
  const value = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
    availableModels,
  });
  const cursorTaskId = showAiCursor ? value.tasks[0]?.id : undefined;
  const providerTaskId = showProviderRun ? value.tasks[0]?.id : undefined;
  const workspaceValue = providerTaskId
    ? {
        ...value,
        agentRun: (taskId: string) =>
          taskId === providerTaskId
            ? {
                state: {
                  kind: 'running' as const,
                  timing: { startedAt: Date.now() },
                  projection: {
                    runId: 'provider-run',
                    rootNodeId: 'provider-root',
                    diagnostics: [],
                    nodes: {
                      'provider-root': {
                        id: 'provider-root',
                        parentId: null,
                        label: 'Root',
                        status: 'running' as const,
                        capabilities: {
                          directInput: false,
                          targetedStop: false,
                        },
                        transcript: [],
                        transcriptTurnIdByItemId: {},
                      },
                      'provider-layout': {
                        id: 'provider-layout',
                        parentId: 'provider-root',
                        label: 'Layout agent',
                        status: 'running' as const,
                        capabilities: {
                          directInput: false,
                          targetedStop: true,
                        },
                        transcript: [],
                        transcriptTurnIdByItemId: {},
                      },
                      'provider-content': {
                        id: 'provider-content',
                        parentId: 'provider-root',
                        label: 'Content agent',
                        status: 'completed' as const,
                        capabilities: {
                          directInput: false,
                          targetedStop: false,
                        },
                        transcript: [],
                        transcriptTurnIdByItemId: {},
                      },
                    },
                  },
                },
                stop: vi.fn(async () => false),
                cancel: vi.fn(() => true),
                reset: vi.fn(),
              }
            : value.agentRun(taskId),
      }
    : value;
  const aiFlowState: AiFlowDemoState = {
    runningTaskIds: cursorTaskId && aiTaskRunning ? [cursorTaskId] : [],
    presences: cursorTaskId
      ? [
          {
            taskId: cursorTaskId,
            subagentId: 'layout',
            label: 'Layout agent',
            color: '#2F6BFF',
            status: 'working',
            cursor: null,
          },
          {
            taskId: cursorTaskId,
            subagentId: 'content',
            label: 'Content agent',
            color: '#8B5CF6',
            status: 'working',
            cursor: null,
          },
          {
            taskId: cursorTaskId,
            subagentId: 'visual',
            label: 'Visual agent',
            color: '#F97316',
            status: 'stopped',
            cursor: null,
          },
        ]
      : [],
  };

  return (
    <WorkSpaceContext value={workspaceValue}>
      <AiFlowDemoPresenceProvider state={aiFlowState}>
        <SidebarHomeView />
        <button type='button' onClick={value.createTask}>
          Seed saved task
        </button>
        <button type='button' onClick={() => setAiTaskRunning(false)}>
          Stop AI run
        </button>
      </AiFlowDemoPresenceProvider>
    </WorkSpaceContext>
  );
}

/** Renders the view over a page holding a few layers, so the tree has content. */
function renderView(
  availableModels?: readonly { id: string; displayName: string }[],
  showAiCursor = false,
  showProviderRun = false,
) {
  return renderWithDoc(
    <SidebarHarness
      availableModels={availableModels}
      showAiCursor={showAiCursor}
      showProviderRun={showProviderRun}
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

async function seedSavedTask(
  user: ReturnType<typeof userEvent.setup>,
): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Seed saved task' }));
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

    expect(paths).toHaveLength(6);
    expect(paths[0]?.getAttribute('d')).toContain('M20.5096 9.54');
  });

  it('matches the New task label tone to the zoom percentage', async () => {
    await renderView();

    const label = screen
      .getByRole('button', { name: 'New task' })
      .querySelector('span');

    expect(label?.classList.contains('text-foreground-subtle')).toBe(true);
    expect(label?.classList.contains('font-medium')).toBe(true);
  });

  it('uses the same 12px radius for both workspace action surfaces', async () => {
    await renderView();

    const tokens = screen.getByRole('button', { name: 'Tokens' });
    const newTask = screen.getByRole('button', { name: 'New task' });

    expect(tokens.classList.contains('rounded-[12px]')).toBe(true);
    expect(newTask.classList.contains('rounded-[12px]')).toBe(true);
    expect(tokens.classList.contains('rounded-[10px]')).toBe(false);
    expect(newTask.classList.contains('rounded-[10px]')).toBe(false);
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

    await seedSavedTask(user);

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

  it('shows a new local task immediately in the Tasks section', async () => {
    const { user } = await renderView();

    expect(screen.queryByText('No tasks yet')).toBeNull();

    const add = screen.getByRole('button', { name: 'New task' });
    await user.click(add);

    expect(screen.getByRole('button', { name: 'Untitled task' })).toBeTruthy();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Tasks' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New task' })).toBeTruthy();
  });

  it('disables New task while no model is available', async () => {
    const { user } = await renderView([]);
    const add = screen.getByRole<HTMLButtonElement>('button', {
      name: 'New task',
    });

    expect(add.disabled).toBe(true);
    await user.click(add);
    expect(screen.queryByRole('button', { name: 'Untitled task' })).toBeNull();
  });

  it('renders the Tasks section after the first prompt is saved', async () => {
    const { user } = await renderView();

    expect(
      screen.queryByRole('heading', { level: 2, name: 'Tasks' }),
    ).toBeNull();

    await seedSavedTask(user);

    const row = screen.getByRole('heading', {
      level: 2,
      name: 'Tasks',
    }).parentElement as HTMLElement;
    expect(row.classList.contains('py-2')).toBe(true);
  });

  it('does not render subagent cursors beside tasks', async () => {
    const { user } = await renderView(undefined, true);

    await seedSavedTask(user);
    await seedSavedTask(user);

    const taskRows = screen.getAllByRole('button', { name: 'Untitled task' });

    for (const taskRow of taskRows) {
      expect(
        taskRow.querySelector('[data-ai-flow-task-cursor-stack]'),
      ).toBeNull();
      expect(taskRow.querySelector('[data-ai-flow-task-cursor]')).toBeNull();
    }
  });

  it('shows loading at the running task row edge and removes it when the run stops', async () => {
    const { user } = await renderView(undefined, true);

    await seedSavedTask(user);
    await seedSavedTask(user);

    const taskRows = screen.getAllByRole('button', { name: 'Untitled task' });
    const activeStatus = taskRows[0]?.querySelector<HTMLElement>(
      '[data-ai-flow-task-status]',
    );
    const loading = activeStatus?.querySelector<HTMLElement>(
      '[data-ai-flow-task-loading]',
    );

    expect(activeStatus?.classList.contains('ml-auto')).toBe(true);
    expect(taskRows[0]?.lastElementChild).toBe(activeStatus);
    expect(activeStatus?.firstElementChild).toBe(loading);
    expect(activeStatus?.lastElementChild).toBe(loading);
    expect(loading?.getAttribute('aria-hidden')).toBe('true');
    expect(loading?.tagName).toBe('SPAN');
    expect(loading?.querySelector('svg, path')).toBeNull();
    expect(loading?.classList.contains('h-[13px]')).toBe(true);
    expect(loading?.classList.contains('w-[13px]')).toBe(true);
    expect(loading?.classList.contains('rounded-full')).toBe(true);
    expect(loading?.classList.contains('animate-spin')).toBe(true);
    expect(loading?.classList.contains('text-foreground-subtle')).toBe(true);
    expect(
      taskRows[1]?.querySelector('[data-ai-flow-task-loading]'),
    ).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Stop AI run' }));

    expect(
      taskRows[0]?.querySelector('[data-ai-flow-task-loading]'),
    ).toBeNull();
    expect(
      taskRows[0]?.querySelector('[data-ai-flow-task-cursor-stack]'),
    ).toBeNull();
    expect(taskRows[0]?.querySelector('[data-ai-flow-task-status]')).toBeNull();
  });

  it('shows provider loading without provider cursors in the task row', async () => {
    const { user } = await renderView(undefined, false, true);

    await seedSavedTask(user);

    const taskRow = screen.getByRole('button', { name: 'Untitled task' });
    const status = taskRow.querySelector<HTMLElement>(
      '[data-ai-flow-task-status]',
    );
    expect(status?.querySelector('[data-ai-flow-task-loading]')).toBeTruthy();
    expect(status?.querySelector('[data-ai-flow-task-cursor]')).toBeNull();
  });

  it('deletes a task through its context menu', async () => {
    const { user } = await renderView();

    await seedSavedTask(user);
    const task = screen.getByRole('button', { name: 'Untitled task' });

    fireEvent.contextMenu(task);
    await user.click(await screen.findByText('Delete'));

    expect(screen.queryByRole('button', { name: 'Untitled task' })).toBeNull();
  });

  it('renames a task through its context menu', async () => {
    const { user } = await renderView();

    await seedSavedTask(user);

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

    await seedSavedTask(user);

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

    await seedSavedTask(user);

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

  it('gives root layer rows the same panel inset as task rows', async () => {
    await renderView();

    const heading = screen.getByRole('heading', {
      level: 2,
      name: 'Layers',
    });
    const rootRows = screen.getByRole('tree').firstElementChild;
    const firstRoot = screen.getByRole('treeitem', { name: 'Rect A' });

    expect(heading.classList.contains('px-2')).toBe(true);
    expect(rootRows?.classList.contains('px-1')).toBe(true);
    expect(rootRows?.classList.contains('px-2')).toBe(false);
    // The list wrapper matches Tasks' `px-1`, while the disclosure column and
    // depth-specific padding remain the tree's own concern.
    expect(firstRoot.style.paddingLeft).toBe(`${layerRowIndent(0)}px`);
    // This fixture's root is a leaf, so its trailing group contains only the
    // visibility action — no disclosure control or reserved disclosure space.
    expect(firstRoot.ariaExpanded).toBeNull();
    expect(firstRoot.children).toHaveLength(2);
    expect(firstRoot.firstElementChild?.children).toHaveLength(2);
    expect(firstRoot.firstElementChild?.querySelector('svg')).not.toBeNull();
    expect(
      within(firstRoot).getByRole('button', { name: 'Hide layer Rect A' }),
    ).toBeTruthy();
  });

  it('scrolls the layer tree only — the actions and tasks stay put', async () => {
    const { user } = await renderView();

    await seedSavedTask(user);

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
