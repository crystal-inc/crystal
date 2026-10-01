/**
 * Shared test harness for product DOM tests.
 *
 * `renderWithDoc(ui)` opens an in-memory `WorkspaceDoc`, wraps `ui` in
 * `WorkspaceDocProvider`, and returns the standard RTL handles plus a
 * pre-configured `userEvent` instance and the underlying `doc` so tests
 * can read/write the token store directly when asserting persistence.
 *
 * Tests should query through accessible roles/labels — never `getByTestId`,
 * which is reserved for elements with no semantic alternative.
 */

import { type ReactElement, type ReactNode } from 'react';
import { render, type RenderOptions } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import { createWorkspaceSurface } from '@/features/workspace-surface';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import {
  ConversationProvider,
  conversationQueryKeys,
  createConversationApplication,
  InMemoryConversationRepository,
  type ConversationService,
} from '@/features/conversations';
import type { WorkspaceCatalogService } from '@/composition';
import { WorkspaceCatalogProvider } from '@/features/workspace-catalog';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { createFakeAgentSessionService } from './features/agent/_fakeAgentSessionService';

export interface RenderWithDocResult {
  doc: WorkspaceDoc;
  user: ReturnType<typeof userEvent.setup>;
  rerender: ReturnType<typeof render>['rerender'];
  unmount: ReturnType<typeof render>['unmount'];
  container: HTMLElement;
}

export interface RenderWithDocOptions extends Omit<RenderOptions, 'wrapper'> {
  /** Hook to mutate the doc before the UI renders (seed sets, modes, …). */
  setup?: (doc: WorkspaceDoc) => void | Promise<void>;
  /**
   * The workspace to open, when the test cares WHICH one it is.
   *
   * Every render otherwise gets a fresh random id, which is what keeps
   * unrelated tests out of each other's per-workspace state. Name one to
   * RE-OPEN a workspace an earlier render in the same test left something
   * behind for — a preference stored per document, say. The in-memory doc is
   * still built from scratch each time; only the identity is shared.
   */
  workspaceId?: string;
  /**
   * Options for this render's `userEvent` instance.
   *
   * Reach for `{ delay: null }` in a TYPING-HEAVY suite: `userEvent` awaits a
   * macrotask between keystrokes by default, which a test filling a dozen
   * fields pays for once per character. Dropping the wait keeps the full key
   * sequence — the reason we use `userEvent` at all — and only stops the test
   * yielding between them, which is what pushes such a file past the dom
   * project's 5s default under parallel load.
   */
  userEventOptions?: Parameters<typeof userEvent.setup>[0];
}

export interface RenderWithProductDataOptions extends RenderWithDocOptions {
  queryClient?: QueryClient;
  conversationService?: ConversationService;
  agentService?: AgentSessionService;
  workspaceCatalogService?: WorkspaceCatalogService;
}

export interface RenderWithProductDataResult extends RenderWithDocResult {
  queryClient: QueryClient;
}

export async function renderWithDoc(ui: ReactElement, options?: RenderWithDocOptions): Promise<RenderWithDocResult> {
  const doc = await WorkspaceTesting.open({
    workspaceId: options?.workspaceId ?? `test-${crypto.randomUUID()}`,
  });
  setCurrentDoc(doc);
  if (options?.setup) await options.setup(doc);
  const workspace = new AbortController();
  const surface = createWorkspaceSurface(doc, presenceProvider, workspace.signal);

  const Wrapper = ({ children }: { children: ReactNode }) => {
    useMountEffect(() => () => workspace.abort());
    return (
      <WorkspaceDocProvider value={doc}>
        <WorkspaceSurfaceProvider value={surface}>{children}</WorkspaceSurfaceProvider>
      </WorkspaceDocProvider>
    );
  };

  const renderOptions: RenderWithDocOptions = { ...options };
  delete renderOptions.setup;
  delete renderOptions.userEventOptions;
  delete renderOptions.workspaceId;
  const utils = render(ui, { wrapper: Wrapper, ...renderOptions });
  const user = userEvent.setup(options?.userEventOptions);

  return { doc, user, ...utils };
}

/** Product-level query/conversation composition layered on the canonical document harness. */
export async function renderWithProductData(
  ui: ReactElement,
  options?: RenderWithProductDataOptions,
): Promise<RenderWithProductDataResult> {
  const queryClient =
    options?.queryClient ??
    new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
  const conversationService =
    options?.conversationService ??
    ({
      application: createConversationApplication(
        new InMemoryConversationRepository(),
        {
          runtime: {
            async completeTurn() {
              return { kind: 'interrupted', continuationReference: null };
            },
          },
        },
      ),
      queryOptions: {
        networkMode: 'always',
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        retry: false,
      },
    } satisfies ConversationService);
  const agentService = options?.agentService ?? createFakeAgentSessionService().service;
  if (queryClient.getQueryState(conversationQueryKeys.all) === undefined) {
    queryClient.setQueryData(conversationQueryKeys.all, []);
  }
  const wrap = (content: ReactNode) => {
    const withWorkspaceCatalog = options?.workspaceCatalogService ? (
      <WorkspaceCatalogProvider service={options.workspaceCatalogService}>
        {content}
      </WorkspaceCatalogProvider>
    ) : (
      content
    );
    return (
      <QueryClientProvider client={queryClient}>
        <AgentSessionProvider service={agentService}>
          <ConversationProvider service={conversationService}>
            {withWorkspaceCatalog}
          </ConversationProvider>
        </AgentSessionProvider>
      </QueryClientProvider>
    );
  };
  const docOptions = options ? { ...options } : undefined;
  if (docOptions) {
    delete docOptions.queryClient;
    delete docOptions.conversationService;
    delete docOptions.agentService;
    delete docOptions.workspaceCatalogService;
  }
  const view = await renderWithDoc(wrap(ui), docOptions);

  return {
    ...view,
    queryClient,
    rerender: (nextUi) => view.rerender(wrap(nextUi)),
  };
}
