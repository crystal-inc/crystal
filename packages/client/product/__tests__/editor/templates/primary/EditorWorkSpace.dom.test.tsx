import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesignRunWorkspacePanelV2 } from '@/features/design-agent/DesignRunWorkspaceProvider';
import type { DesignRunCanvasGenerationSourceV2 } from '@/features/design-agent/canvas-work/designRunCanvasGeneration';
import { publishCurrentDesignRunPanel } from '@/features/design-agent/currentDesignRunPanel';
import { PrimaryLayout } from '@/features/editor/templates/primary/Layout';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { resetE2EEditorTransientState } from '@/features/e2e-fixtures/editorTransientStateReset';
import { renderWithProductData } from '../../../_test-utils';

const bootstrap = vi.hoisted(() => ({
  current: {
    state: 'ready',
    doc: {},
    surface: {},
  } as
    | { state: 'ready'; doc: object; surface: object }
    | { state: 'error'; error: string },
}));
const navigation = vi.hoisted(() => ({
  navigate: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
}));
const useNavigation = vi.hoisted(() =>
  vi.fn(() => ({
    route: { screen: 'editor', workspaceId: 'workspace-1' },
    ...navigation,
  })),
);
const pageView = vi.hoisted(() => ({
  current: {
    pages: [
      {
        id: 'page-1',
        name: 'Page 1',
        emptyCanvasIntroPending: false,
      },
    ],
    activePageId: 'page-1',
  },
}));
const sceneRootIds = vi.hoisted(() => ({ current: [] as string[] }));
const designRun = vi.hoisted(() => ({
  panel: null as DesignRunWorkspacePanelV2 | null,
  create: vi.fn((_source: DesignRunCanvasGenerationSourceV2) => ({})),
}));
const canvasWork = vi.hoisted(() => {
  const value = {
    connectScope: vi.fn(
      async (
        _opened: { scope: { conversationId: string } },
        _signal: AbortSignal,
      ) => undefined,
    ),
    cancelOwnedBy: vi.fn((_conversationId: string) => true),
    reset: vi.fn(async (): Promise<void> => undefined),
  };
  return {
    ...value,
    useCanvasWorkExecutor: vi.fn((_dependencies: unknown, _create?: () => unknown) => value),
  };
});
const aiFlowCanvasSetup = vi.hoisted(() => ({ fail: false }));
vi.mock('@/features/design-agent/DesignRunWorkspaceProvider', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/features/design-agent/DesignRunWorkspaceProvider')>(),
  useDesignRunWorkspacePanel: () => designRun.panel,
}));
vi.mock('@/features/design-agent/canvas-work/designRunCanvasGeneration', () => ({
  createDesignRunCanvasGeneration: designRun.create,
}));
vi.mock('@/features/design-agent/ui/DesignRunCanvasReview', () => ({
  DesignRunCanvasReview: () => null,
}));
const conversationPersistence = vi.hoisted(() => ({
  initialTasks: [],
  selectedConversationId: undefined,
  sendMessage: vi.fn(
    async (
      task: {
        id: string;
        title: string;
        selectedModel: string;
        messages: readonly object[];
      },
      text: string,
      onAccepted?: (task: object) => void,
      _onEvent?: (event: never) => void,
      onCanvasWorkScope?: (opened: {
        kind: 'specialized-work.scope-opened';
        capability: never;
        scope: {
          conversationId: string;
          workspaceId: string;
          rootRunId: string;
          target: { kind: 'canvas'; canvasTargetId: string };
        };
      }) => void,
    ) => {
      const accepted = {
        ...task,
        messages: [
          ...task.messages,
          {
            id: 'accepted-user-message',
            turnId: 'accepted-turn',
            role: 'user' as const,
            content: text,
          },
        ],
      };
      onAccepted?.(accepted);
      onCanvasWorkScope?.({
        kind: 'specialized-work.scope-opened',
        capability: 'executor-capability-12345678901234567890' as never,
        scope: {
          conversationId: task.id,
          workspaceId: 'workspace-1',
          rootRunId: 'run-1',
          target: { kind: 'canvas', canvasTargetId: 'page-1' },
        },
      });
      return accepted;
    },
  ),
  rename: vi.fn(async () => undefined),
  delete: vi.fn(async (_taskId: string, onDeleted: () => void) => {
    onDeleted();
  }),
}));

vi.mock('@/features/editor/ai-chat/aiFlowDemoCanvas', () => ({
  createAiFlowDemoCanvasSession: () => {
    if (aiFlowCanvasSetup.fail) throw new Error('setup failed');
    return {
      play: () => new Promise<void>(() => undefined),
      dispose: () => undefined,
    };
  },
}));

vi.mock('@/features/editor/core/workspace/useBootstrapWorkspace', () => ({
  useBootstrapWorkspace: () => bootstrap.current,
}));

vi.mock('@/features/ai-agent/queries/useAvailableAgentModels', () => ({
  useAvailableAgentModels: () => ({
    data: {
      models: [{ id: 'claude-sonnet', displayName: 'Claude Sonnet' }],
      diagnostics: [],
    },
  }),
}));

vi.mock('@/features/conversations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/conversations')>()),
  WorkspaceConversationBoundary: ({
    workspaceId,
    children,
  }: {
    workspaceId: string;
    children(seed: {
      workspaceId: string;
      initialTasks: readonly never[];
    }): React.ReactNode;
  }) =>
    children({
      workspaceId,
      initialTasks: conversationPersistence.initialTasks,
    }),
  useEditorConversationPersistence: () => conversationPersistence,
}));

vi.mock('@/features/tokens/canvas/components/CanvasTokensModule', () => ({
  // This file is about where the shell puts its chrome. The Tokens module reads
  // the Token store, which these tests deliberately do not stand up.
  CanvasTokensModule: () => null,
}));
vi.mock('@/features/tokens/shared/hooks', async (importOriginal) => ({
  // The canvas column reads the same store for itself now: a module with
  // nothing to scale offers no rule, and only the Token store knows whether
  // there is anything in it. An empty answer is the honest one for a shell
  // with no document — everything else in the barrel stays real.
  ...(await importOriginal<typeof import('@/features/tokens/shared/hooks')>()),
  useActiveSetApplicableTokens: () => ({
    setName: null,
    tokens: [],
    applicable: false,
    emptyReason: 'no-sets' as const,
  }),
}));
vi.mock('@/features/editor/core/workspace/WorkspaceDocContext', () => ({
  // The layout asks for the realtime document the route may have opened; a
  // test shell opens none.
  useOptionalWorkspaceDoc: () => null,
  WorkspaceDocProvider: ({ children }: { children: React.ReactNode }) =>
    children,
  // The shell holds no document here, but chrome inside it reads the open
  // workspace's identity to scope per-document preferences (the canvas
  // column's module heights). Its id is all any of them needs.
  useWorkspaceDoc: () => ({ id: 'workspace-1' }),
}));

vi.mock('@/features/editor/core/workspace/WorkspaceSurfaceProvider', () => ({
  WorkspaceSurfaceProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

const inspectorVisibility = vi.hoisted(() => ({ current: true }));

vi.mock('@/features/editor/core/hooks', () => ({
  useDisableBrowserZoom: () => undefined,
  useZoomKeyboard: () => undefined,
  useInspectorVisible: () => inspectorVisibility.current,
  useInspectorContent: () => 'selection',
  usePages: () => pageView.current,
  useSceneRootIds: () => sceneRootIds.current,
  useCanvasTokensRequested: () => false,
  useCanvasTokensActions: () => ({ reveal: vi.fn(), dismiss: vi.fn() }),
}));

vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation,
}));

vi.mock('@/features/canvas-work', () => ({
  canvasGenerationDependencies: () => ({}),
  useCanvasWorkExecutor: canvasWork.useCanvasWorkExecutor,
}));

vi.mock('@/features/editor/ui/editor', async () => {
  const { EditorContent } =
    await import('@/features/editor/ui/editor/components/Content');
  return {
    Editor: {
      Provider: ({ children }: { children: React.ReactNode }) => children,
      Content: EditorContent,
      Canvas: () => <div data-testid='editor-canvas' />,
    },
  };
});

// The real `SidebarHomeView` renders on purpose: it owns the work-space
// controls this suite clicks. Its layer tree is the one piece that cannot come
// along — it reads a real `WorkspaceDoc` off a provider this file stubs out —
// so the tree is mocked instead of the whole view, which would take the
// controls with it.
vi.mock('@/features/editor/ui/layers', () => ({
  Layers: {
    Provider: ({ children }: { children: React.ReactNode }) => children,
    Tree: () => null,
  },
}));

vi.mock('@/features/editor/templates/primary/Toolbar', async () => {
  const { useState } = await import('react');

  function PrimaryToolbarMock({
    forceAiOpen = false,
    onSubmitAiPrompt,
  }: {
    forceAiOpen?: boolean;
    onSubmitAiPrompt?(content: string): boolean;
  }) {
    const [submitted, setSubmitted] = useState(false);

    return (
      <div
        data-force-ai-open={String(forceAiOpen)}
        style={{ pointerEvents: 'auto' }}
      >
        Editor toolbar
        {forceAiOpen && !submitted ? (
          <button
            type='button'
            onClick={() => {
              if (onSubmitAiPrompt?.('Build a pricing page')) {
                setSubmitted(true);
              }
            }}
          >
            Send canvas prompt
          </button>
        ) : null}
      </div>
    );
  }

  return { PrimaryToolbar: PrimaryToolbarMock };
});

vi.mock('@/features/editor/templates/primary/PropertiesPanel', () => ({
  PrimaryPropertiesPanel: () => <div>Inspector content</div>,
}));

vi.mock('@/features/editor/templates/primary/TopBarPages', () => ({
  TopBarPages: () => <div data-testid='topbar-pages'>Pages</div>,
}));

vi.mock('@/features/editor/templates/primary/TopBarResources', () => ({
  TopBarResources: () => null,
}));

vi.mock('@/features/editor/templates/primary/TopBarWorkspace', () => ({
  TopBarWorkspace: () => <div data-testid='topbar-workspace'>Workspace</div>,
}));

// This suite tests the work row's structure and switching behavior. The Tokens
// panel reads a `WorkspaceDoc` off the provider this file stubs out, so only
// that content is mocked; the real chat surface stays integrated.
vi.mock('@/features/tokens/panel', () => ({
  TokensView: () => <div>Tokens panel</div>,
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  useViewportStore.getState().resetViewport();
  inspectorVisibility.current = true;
  bootstrap.current = {
    state: 'ready',
    doc: {},
    surface: {},
  };
  pageView.current = {
    pages: [
      {
        id: 'page-1',
        name: 'Page 1',
        emptyCanvasIntroPending: false,
      },
    ],
    activePageId: 'page-1',
  };
  sceneRootIds.current = [];
  aiFlowCanvasSetup.fail = false;
  designRun.panel = null;
  publishCurrentDesignRunPanel(null);
});

describe('editor work space', () => {
  it('keeps a generation source bound to its document after navigation while following local panel updates', () => {
    let snapshot: DesignRunWorkspacePanelV2;
    const first = {
      session: {}, onStart: vi.fn(() => true),
      getSnapshot: () => snapshot,
    } as unknown as DesignRunWorkspacePanelV2;
    snapshot = first;
    designRun.panel = first;
    const mounted = render(<PrimaryLayout workspaceId='workspace-1' />);
    canvasWork.useCanvasWorkExecutor.mock.calls.at(-1)?.[1]?.();
    const source = designRun.create.mock.calls.at(-1)![0];
    const updated = { ...first };
    snapshot = updated;
    designRun.panel = updated;
    mounted.rerender(<PrimaryLayout workspaceId='workspace-1' />);
    publishCurrentDesignRunPanel(updated);
    expect(source.getSnapshot()).toBe(updated);

    const other = {
      session: {}, onStart: vi.fn(() => true),
    } as unknown as DesignRunWorkspacePanelV2;
    designRun.panel = other;
    mounted.rerender(<PrimaryLayout workspaceId='workspace-2' />);
    publishCurrentDesignRunPanel(other);
    const input = { prompt: 'Original document' } as Parameters<typeof source.start>[0];
    source.start(input);
    expect(source.getSnapshot()).toBe(updated);
    expect(updated.onStart).toHaveBeenCalledWith(input);
    expect(other.onStart).not.toHaveBeenCalled();
  });

  it('connects, cancels, and resets canvas work through the editor lifetime owner', async () => {
    const user = userEvent.setup();
    let releaseReset!: () => void;
    canvasWork.reset.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseReset = resolve;
        }),
    );
    render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(canvasWork.useCanvasWorkExecutor).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'New task' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Build native canvas work{Enter}',
    );
    expect(canvasWork.connectScope).toHaveBeenCalled();

    await user.click(
      screen.getByRole('button', { name: 'Actions for Untitled task' }),
    );
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(canvasWork.cancelOwnedBy).toHaveBeenCalledWith(
      canvasWork.connectScope.mock.calls[0]?.[0].scope.conversationId,
    );

    const reset = resetE2EEditorTransientState();
    await Promise.resolve();
    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();
    releaseReset();
    await act(async () => reset);
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
  });

  it('runs /ai-flow locally and exposes its live UI without starting a real draft', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);
    await user.click(screen.getByRole('button', { name: 'New task' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      '/ai-flow{Enter}',
    );

    expect(canvasWork.connectScope).not.toHaveBeenCalled();
    expect(conversationPersistence.sendMessage).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Stop generation' }),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Stop generation' }));
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
    expect(
      screen.getByText(
        'Stopped. Changes already added to the canvas were kept.',
      ),
    ).toBeTruthy();
  });

  it('saves a fresh /ai-flow task before reporting a canvas setup failure', async () => {
    const user = userEvent.setup();
    aiFlowCanvasSetup.fail = true;
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      '/ai-flow{Enter}',
    );

    const transcript =
      screen.getByRole('log', { name: 'Conversation' }).textContent ?? '';
    const failureCopy =
      'The test flow stopped because the canvas could not be updated.';
    expect(transcript).toContain('/ai-flow');
    expect(transcript).toContain(failureCopy);
    expect(transcript.indexOf('/ai-flow')).toBeLessThan(
      transcript.indexOf(failureCopy),
    );
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
        .value,
    ).toBe('');
  });

  it('shows only a contextual close control while Tokens or AI is open', async () => {
    const user = userEvent.setup();
    await renderWithProductData(<PrimaryLayout workspaceId='workspace-1' />);

    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forward' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close Tokens' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Tokens' }));

    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forward' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Close Tokens' }));

    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close Tokens' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'New task' }));

    expect(screen.getByRole('region', { name: 'AI chat' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close AI chat' })).toBeTruthy();
  });

  it('layers the first-use mark over a pristine page and forces its AI input open', async () => {
    pageView.current = {
      pages: [
        {
          id: 'page-1',
          name: 'Page 1',
          emptyCanvasIntroPending: true,
        },
      ],
      activePageId: 'page-1',
    };

    const view = await renderWithProductData(
      <PrimaryLayout workspaceId='workspace-1' />,
    );

    expect(document.querySelector('[data-empty-canvas-intro]')).toBeTruthy();
    expect(
      screen.getByText('Editor toolbar').getAttribute('data-force-ai-open'),
    ).toBe('true');

    pageView.current = {
      pages: [
        {
          id: 'page-1',
          name: 'Page 1',
          emptyCanvasIntroPending: false,
        },
      ],
      activePageId: 'page-1',
    };
    sceneRootIds.current = ['first-node'];
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);

    expect(document.querySelector('[data-empty-canvas-intro]')).toBeNull();
    expect(
      screen.getByText('Editor toolbar').getAttribute('data-force-ai-open'),
    ).toBe('false');
  });

  it('sends the canvas prompt into a focused new task in the left AI panel', async () => {
    const user = userEvent.setup();
    pageView.current = {
      pages: [
        {
          id: 'page-1',
          name: 'Page 1',
          emptyCanvasIntroPending: true,
        },
      ],
      activePageId: 'page-1',
    };
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(
      screen.getByRole('button', { name: 'Send canvas prompt' }),
    );

    expect(conversationPersistence.sendMessage).toHaveBeenCalledOnce();
    expect(conversationPersistence.sendMessage.mock.calls[0]?.[1]).toBe(
      'Build a pricing page',
    );
    expect(
      conversationPersistence.sendMessage.mock.calls[0]?.[0].messages,
    ).toEqual([]);
    expect(canvasWork.connectScope).toHaveBeenCalledOnce();
    const chat = screen.getByRole('region', { name: 'AI chat' });
    expect(
      within(chat).getByRole('log', { name: 'Conversation' }).textContent,
    ).toContain('Build a pricing page');
    expect(within(chat).getAllByText('Build a pricing page')).toHaveLength(1);
    const composer = within(chat).getByRole('textbox', { name: 'Ask AI' });
    expect(document.activeElement).toBe(composer);
  });

  it('restores a canvas prompt in its new chat when persistence rejects it', async () => {
    const user = userEvent.setup();
    conversationPersistence.sendMessage.mockRejectedValueOnce(
      new Error('Conversation could not be saved'),
    );
    pageView.current = {
      pages: [
        {
          id: 'page-1',
          name: 'Page 1',
          emptyCanvasIntroPending: true,
        },
      ],
      activePageId: 'page-1',
    };
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(
      screen.getByRole('button', { name: 'Send canvas prompt' }),
    );

    const chat = screen.getByRole('region', { name: 'AI chat' });
    await waitFor(() => {
      expect(
        within(chat).getByRole<HTMLTextAreaElement>('textbox', {
          name: 'Ask AI',
        }).value,
      ).toBe('Build a pricing page');
    });
    expect(
      within(chat).getByText('Conversation could not be saved'),
    ).toBeTruthy();
    expect(conversationPersistence.sendMessage).toHaveBeenCalledOnce();
    expect(canvasWork.connectScope).not.toHaveBeenCalled();
    expect(
      within(chat).getByRole('log', { name: 'Conversation' }).textContent,
    ).not.toContain('Build a pricing page');
  });

  it('opens tokens beside the canvas and below the shared top bar', async () => {
    const user = userEvent.setup();
    await renderWithProductData(<PrimaryLayout workspaceId='workspace-1' />);

    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Tokens' }));

    const space = screen.getByRole('region', { name: 'Tokens' });
    const titlebar = screen.getByRole('banner', { name: 'Editor titlebar' });
    const canvasFrame = document.querySelector<HTMLElement>(
      '[data-work-surface-frame]',
    );
    const workRow = canvasFrame?.parentElement;
    const contentColumn = workRow?.parentElement;

    expect(canvasFrame).toBeTruthy();
    expect(workRow).not.toBeNull();
    expect(space.parentElement).toBe(workRow);
    expect(titlebar.parentElement).toBe(contentColumn);
    expect(
      titlebar.compareDocumentPosition(space) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  /**
   * The work-space titlebar slot names whichever surface the space holds. AI
   * chat puts its task title there; Tokens now puts its own name in the same
   * place, at the same level, so the two surfaces read as siblings rather than
   * one having a name and the other a header of its own.
   */
  it('names the Tokens surface in the work-space titlebar, beside the close control', async () => {
    const user = userEvent.setup();
    await renderWithProductData(<PrimaryLayout workspaceId='workspace-1' />);

    // Closed: the titlebar slot is not rendered at all, so no name is claimed.
    expect(
      screen.queryByRole('heading', { level: 2, name: 'Tokens' }),
    ).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Tokens' }));

    const heading = screen.getByRole('heading', { level: 2, name: 'Tokens' });
    const workSpaceTitlebar = document.querySelector<HTMLElement>(
      '[data-editor-work-space-titlebar]',
    );
    const closeButton = screen.getByRole('button', { name: 'Close Tokens' });

    expect(workSpaceTitlebar?.contains(heading)).toBe(true);
    expect(closeButton.parentElement?.contains(heading)).toBe(true);
    expect(closeButton.parentElement?.lastElementChild).toBe(closeButton);
    // The name belongs to the shell, not to the panel below it.
    expect(
      screen.getByRole('region', { name: 'Tokens' }).contains(heading),
    ).toBe(false);
  });

  /** The slot is shared, so the Tokens name must not survive the switch. */
  it('shows the new local task title before and after its first prompt', async () => {
    const user = userEvent.setup();
    await renderWithProductData(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(
      screen.getByRole('heading', { level: 2, name: 'Tokens' }),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'New task' }));

    expect(
      screen.queryByRole('heading', { level: 2, name: 'Tokens' }),
    ).toBeNull();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Untitled task' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Untitled task' })).toBeTruthy();

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Build a settings screen{Enter}',
    );

    expect(
      screen.queryByRole('heading', { level: 2, name: 'New task' }),
    ).toBeNull();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Untitled task' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Untitled task' })).toBeTruthy();
  });

  it('closes the space again from the same control', async () => {
    const user = userEvent.setup();
    await renderWithProductData(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    await user.click(screen.getByRole('button', { name: 'Tokens' }));

    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
  });

  it('opens a new task as AI chat in the existing work-space slot', async () => {
    const user = userEvent.setup();
    await renderWithProductData(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'New task' }));

    const chat = screen.getByRole('region', { name: 'AI chat' });
    const canvasFrame = document.querySelector<HTMLElement>(
      '[data-work-surface-frame]',
    );
    expect(chat.parentElement).toBe(canvasFrame?.parentElement);
    expect(chat.querySelector('[data-app-shell-work-space-border]')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
    const workSpaceTitlebar = document.querySelector<HTMLElement>(
      '[data-editor-work-space-titlebar]',
    );
    const canvasTitlebar = document.querySelector<HTMLElement>(
      '[data-editor-canvas-titlebar]',
    );
    const taskHeading = screen.getByRole('heading', {
      level: 2,
      name: 'Untitled task',
    });
    const closeButton = screen.getByRole('button', { name: 'Close AI chat' });
    const transcript = within(chat).getByRole('log', {
      name: 'Conversation',
    });
    const resizeHandle = within(chat).getByRole('separator', {
      name: 'Resize panel',
    });

    expect(workSpaceTitlebar).toBeTruthy();
    expect(workSpaceTitlebar?.style.width).toBe(chat.style.width);
    expect(workSpaceTitlebar?.contains(taskHeading)).toBe(true);
    expect(
      screen.getByRole('button', { name: 'Actions for Untitled task' }),
    ).toBeTruthy();
    expect(closeButton.parentElement?.contains(taskHeading)).toBe(true);
    expect(closeButton.parentElement?.lastElementChild).toBe(closeButton);
    expect(chat.contains(taskHeading)).toBe(false);
    expect(
      canvasTitlebar?.contains(screen.getByTestId('topbar-workspace')),
    ).toBe(true);
    expect(canvasTitlebar?.contains(screen.getByTestId('topbar-pages'))).toBe(
      true,
    );
    expect(transcript.classList.contains('relative')).toBe(true);
    expect(transcript.classList.contains('z-[60]')).toBe(true);
    expect(resizeHandle.classList.contains('z-50')).toBe(true);

    fireEvent.keyDown(resizeHandle, { key: 'ArrowRight' });

    expect(chat.style.width).toBe('428px');
    expect(workSpaceTitlebar?.style.width).toBe(chat.style.width);
  });

  it('keeps an unsent local task and its composer draft when reopening the space', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Do not save this',
    );

    await user.click(screen.getByRole('button', { name: 'Tokens' }));

    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Untitled task' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Untitled task' }));

    expect(
      (screen.getByRole('textbox', { name: 'Ask AI' }) as HTMLTextAreaElement)
        .value,
    ).toBe('Do not save this');
    expect(screen.getByRole('button', { name: 'Untitled task' })).toBeTruthy();
  });

  it('reveals the work-space titlebar in sync with the opening panel', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'New task' }));

    const workSpaceTitlebar = document.querySelector<HTMLElement>(
      '[data-editor-work-space-titlebar]',
    );
    expect(workSpaceTitlebar?.classList.contains('app-shell-panel-enter')).toBe(
      true,
    );
    expect(
      workSpaceTitlebar?.style.getPropertyValue(
        '--app-shell-panel-entry-width',
      ),
    ).toBe('0px');
  });

  it('switches the same slot to Tokens and preserves the task transcript', async () => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    });
    const user = userEvent.setup();
    await renderWithProductData(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Keep this message{Enter}',
    );

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    const tokens = screen.getByRole('region', { name: 'Tokens' });
    // The Tokens surface is flush like the chat: no framing border, no corner
    // radius. Both spaces fill their slot, so switching between them cannot
    // change the shape of the slot itself.
    expect(
      tokens.querySelector('[data-app-shell-work-space-border]'),
    ).toBeNull();
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Untitled task' }));
    const restoredChat = screen.getByRole('region', { name: 'AI chat' });
    expect(restoredChat).toBeTruthy();
    expect(
      within(restoredChat).getByText('Keep this message', {
        selector: '[data-message-role="user"]',
      }),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
  });

  it.each([
    ['Tokens', 'Tokens'],
    ['AI chat', 'New task'],
  ] as const)(
    'resets an open %s workspace in the mounted editor',
    async (_surface, openControl) => {
      const user = userEvent.setup();
      await renderWithProductData(<PrimaryLayout workspaceId='workspace-1' />);

      await user.click(screen.getByRole('button', { name: openControl }));
      const region = screen.getByRole('region', { name: _surface });
      within(region).getByRole('separator', { name: 'Resize panel' }).focus();
      await user.keyboard('{ArrowRight}');
      expect(region.style.width).toBe('428px');

      await act(async () => {
        await resetE2EEditorTransientState();
      });

      expect(screen.queryByRole('region', { name: _surface })).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Untitled task' }),
      ).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Tokens' }));
      expect(screen.getByRole('region', { name: 'Tokens' }).style.width).toBe(
        '420px',
      );
    },
  );
});
