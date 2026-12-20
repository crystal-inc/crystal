import type { CacheSlot } from '@repo/shared';
import {
  WorkspaceDoc,
  type LocalIdentity,
  type WorkspaceCatalog,
  type WorkspaceId,
  type WorkspaceOrigin,
} from '@repo/workspace';
import type { DesignToolRequest } from '@repo/api-contracts/mcp-host/design-tools';
import {
  McpToolError,
  type JsonObject,
  type McpCallContext,
  type McpExecutionPort,
  type McpToolResult,
} from '@repo/api-contracts/mcp-host/relay';
import type { LocalAgentHost } from '@/platform';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import type { LocalAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import type { HelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import { bindWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import {
  collectCatalogWorkspaces,
  createWorkspace,
} from '@/features/workspace-catalog';
import { createLocalMcpExecution } from './localMcpExecution';
import {
  createBackgroundMcpFiles,
  type BackgroundFile,
  type BackgroundMcpFiles,
  type BackgroundMcpFilesDeps,
} from './backgroundMcpFiles';
import { sendDesignToolRequest } from './designToolRequest';
import {
  withMcpFiles,
  type DescribedTools,
  type McpFileLibrary,
} from './withMcpFiles';
import type {
  McpHostContribution,
  McpHostRun,
  McpHostSessionOptions,
  McpHostState,
} from './mcpHostOwner';
import { startHostSession } from './startHostSession';

/** The signed-in account's local library, as the app captured it. */
export interface McpLibrarySource {
  readonly origin: Extract<WorkspaceOrigin, { kind: 'local' }>;
  readonly catalog: WorkspaceCatalog;
  readonly identity: LocalIdentity;
  /** The signed-in session the library was captured under. */
  readonly sessionId: string;
  readonly documents: WorkspaceDocumentService;
  readonly agent: LocalAgentHost;
  readonly principals: HelperPrincipalLease;
  readonly agentDocuments: LocalAgentDocuments;
  /** The library's admission: the host runs under it with or without a file open. */
  readonly session: Omit<McpHostSessionOptions, 'execution'>;
  readonly described: CacheSlot<DescribedTools | null>;
  /** Show a file of this library in the editor, as the file list opens it; absent without a router. */
  readonly showFile?: (fileId: string) => void;
  /** Throws once the account or session this library was captured for has changed. */
  assertActive(): void;
}

/**
 * The library as the MCP host works on it. Its background files belong to the library, not
 * to a host session: a file opening or closing never gives them back or cuts a call short.
 */
export interface McpLibrary extends McpLibrarySource {
  readonly files: McpFileLibrary;
  readonly background: BackgroundMcpFiles;
  describeTools(context: McpCallContext): Promise<McpToolResult>;
  /** Runs a tool that reads no document (`DOCUMENT_FREE_TOOLS`) without any of the user's files. */
  callWithoutFile(
    name: string,
    input: JsonObject,
    context: McpCallContext,
  ): Promise<McpToolResult>;
  /** Gives every background file back; the library is done (sign-out, account change). */
  dispose(): Promise<void>;
}

export function createMcpLibrary(
  source: McpLibrarySource,
  options: Pick<BackgroundMcpFilesDeps, 'exportTool' | 'maxOpen'> = {},
): McpLibrary {
  const background = createBackgroundMcpFiles({
    ...options,
    open: openLibraryFile(source),
  });
  return {
    ...source,
    files: catalogFileLibrary(source),
    background,
    describeTools: (context) =>
      withoutFile(source, context, (documentId) => ({
        action: 'describe',
        connectionId: crypto.randomUUID(),
        documentId,
      })),
    callWithoutFile: (name, args, context) =>
      withoutFile(source, context, (documentId) => ({
        action: 'call',
        connectionId: crypto.randomUUID(),
        documentId,
        name,
        args,
        callId: crypto.randomUUID(),
      })),
    dispose: () => background.dispose(),
  };
}

/**
 * The library's files as metadata, and new ones made in its drafts. A file the user's agent
 * creates or writes is work the user did on it, so it counts as their visit and joins their
 * Recents (newest first) as a file they opened would, though nothing opens it.
 */
function catalogFileLibrary(library: McpLibrarySource): McpFileLibrary {
  const userId = library.identity.userId;
  const worked = (fileId: string, at: number) =>
    library.catalog.recordVisit(fileId as WorkspaceId, userId, at);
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
      // The file exists either way: a visit that could not be kept costs it only its place
      // in Recents.
      await worked(workspace.id, Date.now()).catch(() => undefined);
      return { id: workspace.id, name: workspace.name };
    },
    ...(library.showFile
      ? {
          async open(fileId: string) {
            library.assertActive();
            const summary = await library.catalog.getWorkspace(
              fileId as WorkspaceId,
            );
            if (!summary || summary.trashedAt !== null) return false;
            library.assertActive();
            library.showFile!(fileId);
            return true;
          },
        }
      : {}),
    async markEdited(fileId) {
      library.assertActive();
      const at = Date.now();
      await Promise.all([
        library.catalog.markEdited?.(fileId as WorkspaceId, userId, at),
        worked(fileId, at),
      ]);
    },
  };
}

/** The helper's tools for one document of the library, on its endpoint for that document. */
function documentTools(library: McpLibrarySource, documentId: string) {
  const tools = createLocalMcpExecution({
    host: library.agent,
    principals: library.principals,
    scope: {
      userId: library.origin.accountId,
      sessionId: library.sessionId,
      libraryId: library.origin.libraryId,
      documentId,
    },
    documents: library.agentDocuments,
    assertActive: library.assertActive,
  });
  return {
    origin: 'http://local-agent',
    fetch: (input: RequestInfo | URL, init?: RequestInit) =>
      tools.fetch(new Request(input, init)),
    dispose: () => tools.dispose(),
  };
}

/**
 * Borrow a library file unseen: the same pooled document an editor of it would hold (so a
 * file the user has open shows the agent's edits live), mirrored into the on-device helper
 * for as long as it is borrowed, with its tools on the helper's endpoint for that file.
 */
function openLibraryFile(library: McpLibrarySource) {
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
    return {
      doc: opened.doc,
      tools: documentTools(library, fileId),
      close: () => opened.close(),
    };
  };
}

/**
 * Ask the helper something that needs none of the user's files (the tools' catalog, a guide
 * topic): it answers through a blank document of this library that exists only for that
 * question, is never stored and is gone once answered.
 */
async function withoutFile(
  library: McpLibrarySource,
  context: McpCallContext,
  request: (documentId: string) => Omit<DesignToolRequest, 'editorContext'>,
): Promise<McpToolResult> {
  library.assertActive();
  const documentId = `mcp-describe-${crypto.randomUUID()}`;
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: documentId,
    backend: 'yjs',
  });
  bindWorkspaceDocumentRef(doc, {
    workspaceId: documentId,
    origin: library.origin,
  });
  // Offered on the host the library's files are offered on: the host has one editor-request
  // handler, so a document on another host would take the agent's looks at those files over.
  const unregister = library.agentDocuments.register(
    doc,
    library.documents.localAgent ?? library.agent,
  );
  const lifetime = new AbortController();
  library.agentDocuments.retainEditor(doc, lifetime.signal);
  const tools = documentTools(library, documentId);
  try {
    return await sendDesignToolRequest(
      tools.fetch,
      tools.origin,
      {
        ...request(documentId),
        editorContext: { pageId: null, selectedIds: [] },
      } as DesignToolRequest,
      context.signal,
    );
  } finally {
    await tools.dispose().catch(() => undefined);
    lifetime.abort();
    await unregister().catch(() => undefined);
    doc.destroy();
  }
}

/** Whether `options` is admitted as `library`'s host is: the same account, session and library. */
function admittedAs(
  options: Omit<McpHostSessionOptions, 'execution'>,
  library: McpLibrarySource,
): boolean {
  const own = library.session.authorization;
  const other = options.authorization;
  return (
    own.kind === 'local' &&
    other.kind === 'local' &&
    other.scope.userId === own.scope.userId &&
    other.scope.sessionId === own.scope.sessionId &&
    other.scope.libraryId === own.scope.libraryId &&
    options.relayOrigin === library.session.relayOrigin
  );
}

function libraryPort(
  library: McpLibrary,
  contribution: McpHostContribution | null,
): McpExecutionPort {
  return withMcpFiles(contribution?.session.execution, {
    ...(contribution ? { openFileId: contribution.openFileId } : {}),
    library: library.files,
    background: library.background,
    described: library.described,
    describeWithoutFile: library.describeTools,
    callWithoutFile: library.callWithoutFile,
  });
}

/**
 * Start the app's host session for the current state. With a local library the host runs
 * under the library's admission whether or not a file is open, and a file opening or closing
 * only changes where a call without `fileId` goes: the relay connection, the agents' sessions
 * and calls in flight carry on. A file admitted otherwise (hosted) gets a host of its own, with
 * the library's file tools added. Without a library, an open file's session runs exactly as
 * before and no file open means no host.
 */
export function startMcpAppHostSession(
  state: McpHostState<McpLibrary>,
): McpHostRun<McpLibrary> | undefined {
  const { contribution, library } = state;
  if (!library) {
    if (!contribution) return undefined;
    return { close: startHostSession(contribution.session) };
  }
  if (contribution && !admittedAs(contribution.session, library))
    return {
      close: startHostSession({
        ...contribution.session,
        execution: libraryPort(library, contribution),
      }),
    };
  let port = libraryPort(library, contribution);
  const session = startHostSession({
    ...library.session,
    execution: {
      // A call keeps the port it started on, whatever opens or closes meanwhile.
      execute: (name, input, context) => port.execute(name, input, context),
      releaseConnection: async (connectionId) => {
        await port.releaseConnection?.(connectionId);
      },
    },
  });
  return {
    adopt(next) {
      if (
        next.library !== library ||
        (next.contribution && !admittedAs(next.contribution.session, library))
      )
        return false;
      port = libraryPort(library, next.contribution);
      session.toolsChanged();
      return true;
    },
    close: session,
  };
}
