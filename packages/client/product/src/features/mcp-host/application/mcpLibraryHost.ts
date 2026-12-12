import type { CacheSlot } from '@repo/shared';
import type {
  LocalIdentity,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceOrigin,
} from '@repo/workspace';
import {
  McpToolError,
  type McpExecutionPort,
} from '@repo/api-contracts/mcp-host/relay';
import type { LocalAgentHost } from '@/platform';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import type { LocalAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import type { HelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import { collectCatalogWorkspaces } from '@/features/workspace-catalog/application/collectCatalogWorkspaces';
import { createWorkspace } from '@/features/workspace-catalog/application/createWorkspace';
import { createLocalMcpExecution } from './localMcpExecution';
import {
  createBackgroundMcpFiles,
  type BackgroundFile,
} from './backgroundMcpFiles';
import {
  withMcpFiles,
  type DescribedTools,
  type McpFileLibrary,
} from './withMcpFiles';
import type { McpHostSessionOptions, McpHostState } from './mcpHostOwner';
import { startHostSession } from './startHostSession';

/** The signed-in account's local library, as the MCP host works on it with no file open. */
export interface McpLibrary {
  readonly origin: Extract<WorkspaceOrigin, { kind: 'local' }>;
  readonly catalog: WorkspaceCatalog;
  readonly identity: LocalIdentity;
  /** The signed-in session the library was captured under. */
  readonly sessionId: string;
  readonly documents: WorkspaceDocumentService;
  readonly agent: LocalAgentHost;
  readonly principals: HelperPrincipalLease;
  readonly agentDocuments: LocalAgentDocuments;
  /** The session the host runs while no file is open: library-wide admission. */
  readonly session: Omit<McpHostSessionOptions, 'execution'>;
  readonly described: CacheSlot<DescribedTools | null>;
  /** Throws once the account or session this library was captured for has changed. */
  assertActive(): void;
}

/** The library's files as metadata, and new ones made in its drafts. */
export function catalogFileLibrary(library: McpLibrary): McpFileLibrary {
  const userId = library.identity.userId;
  return {
    async list() {
      library.assertActive();
      return collectCatalogWorkspaces(library.catalog, userId);
    },
    async create(name) {
      library.assertActive();
      const workspace = await createWorkspace({
        catalog: library.catalog,
        location: { kind: 'draft', userId },
        ...(name ? { name } : {}),
      });
      return { id: workspace.id, name: workspace.name };
    },
  };
}

/**
 * Borrow a library file unseen: the same pooled document an editor of it would hold (so a
 * file the user has open shows the agent's edits live), mirrored into the on-device helper
 * for as long as it is borrowed, with its tools on the helper's endpoint for that file.
 */
export function openLibraryFile(library: McpLibrary) {
  return async (
    fileId: string,
    lifetime: AbortSignal,
  ): Promise<BackgroundFile> => {
    library.assertActive();
    const summary = await library.catalog.getWorkspace(fileId as WorkspaceId);
    if (!summary || summary.trashedAt !== null)
      throw new McpToolError(
        `no-file: there is no file ${fileId} in the user’s library. list_files answers the ids.`,
      );
    lifetime.throwIfAborted();
    const opened = await library.documents.open(
      library.documents.reference(fileId, library.origin),
      lifetime,
    );
    // Held like an open editor holds it: its replica is kept and the agent's looks answered.
    library.agentDocuments.retainEditor(opened.doc, lifetime);
    const tools = createLocalMcpExecution({
      host: library.agent,
      principals: library.principals,
      scope: {
        userId: library.origin.accountId,
        sessionId: library.sessionId,
        libraryId: library.origin.libraryId,
        documentId: fileId,
      },
      documents: library.agentDocuments,
      assertActive: library.assertActive,
    });
    return {
      doc: opened.doc,
      tools: {
        origin: 'http://local-agent',
        fetch: (input, init) => tools.fetch(new Request(input, init)),
        dispose: () => tools.dispose(),
      },
      close: () => opened.close(),
    };
  };
}

/**
 * Start the app's host session for the current state: the open file's own session, with the
 * library's file tools and background files added when the account has a local library, or
 * the library alone when no file is open. Without a library, an open file's session runs
 * exactly as before and no file open means no host.
 */
export function startMcpAppHostSession(
  state: McpHostState<McpLibrary>,
): (() => void) | undefined {
  const { contribution, library } = state;
  if (!library)
    return contribution ? startHostSession(contribution.session) : undefined;
  const background = createBackgroundMcpFiles({
    open: openLibraryFile(library),
  });
  const execution: McpExecutionPort = withMcpFiles(
    contribution?.session.execution,
    {
      ...(contribution ? { openFileId: contribution.openFileId } : {}),
      library: catalogFileLibrary(library),
      background,
      described: library.described,
    },
  );
  const close = startHostSession({
    ...(contribution?.session ?? library.session),
    execution,
  });
  return () => {
    close();
    void background.dispose();
  };
}
