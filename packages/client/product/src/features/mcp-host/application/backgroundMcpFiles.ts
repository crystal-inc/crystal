import { sha256 } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  McpToolError,
  toolError,
  type JsonObject,
  type McpCallContext,
  type McpToolResult,
} from '@repo/api-contracts/mcp-host/relay';
import type { DesignToolRequest } from '@repo/api-contracts/mcp-host/design-tools';
import {
  sendDesignToolRequest,
  type DesignToolFetch,
} from './designToolRequest';
import type { EditorMcpTool } from './editorMcpTools';
import { createExportMcpTool } from './exportMcpTool';

/** A file the agent works on while it is not open for the user. */
export interface BackgroundFile {
  readonly doc: WorkspaceDoc;
  /** Where this file's design tools run (the on-device helper's endpoint for it). */
  readonly tools: {
    readonly origin: string;
    fetch: DesignToolFetch;
    /** Ends the file's tool sessions; the document itself stays until `close`. */
    dispose(): Promise<void>;
  };
  /** Gives the borrowed document back; a file the user has open stays open. */
  close(): Promise<void>;
}

export interface BackgroundMcpFilesDeps {
  /**
   * Borrow a file of the user's library without showing it. `lifetime` ends when the file is
   * given back; a file that is not in the library (or is in the trash) is refused.
   */
  open(fileId: string, lifetime: AbortSignal): Promise<BackgroundFile>;
  /** The export tool over a file no canvas shows; Crystal's own export by default. */
  exportTool?(doc: WorkspaceDoc): EditorMcpTool;
  /** How many files stay open between calls; the least recently used idle one goes first. */
  maxOpen?: number;
}

export interface BackgroundMcpFiles {
  /** Run a document tool on `fileId`. */
  execute(
    fileId: string,
    name: string,
    input: JsonObject,
    context: McpCallContext,
  ): Promise<McpToolResult>;
  /** The document tools' catalog, as the executor describes it for `fileId`. */
  describe(fileId: string, context: McpCallContext): Promise<McpToolResult>;
  /** The MCP connection ended: end its tool sessions in every file it worked on. */
  releaseConnection(connectionId: string): Promise<void>;
  /** Give every file back. */
  dispose(): Promise<void>;
}

/** No page is shown and nothing is selected: a background call never reads the user's view. */
const NO_VIEW = (): DesignToolRequest['editorContext'] => ({
  pageId: null,
  selectedIds: [],
});

/**
 * One tool session per (connection, file): an agent working on two files keeps both, and the
 * file open in Crystal, which uses the connection's own id, is never displaced by them.
 */
export function backgroundConnectionId(
  connectionId: string,
  fileId: string,
): string {
  const hex = sha256(`crystal-mcp-file\n${connectionId}\n${fileId}`);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '4' + hex.slice(13, 16),
    ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16) + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
}

function toolFailure(error: unknown): McpToolResult {
  if (error instanceof McpToolError) return toolError(error.message);
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'TOO_LARGE')
    return toolError(
      'file-too-large: this file is too large for the agent on this device.',
    );
  if (code === 'UNAVAILABLE')
    return toolError(
      'local-ai-unavailable: Local AI is currently unavailable. Try again shortly.',
    );
  return toolError(
    'The tool could not complete. Inspect the document before repeating a write.',
  );
}

type Entry = {
  readonly fileId: string;
  readonly lifetime: AbortController;
  readonly opening: Promise<BackgroundFile>;
  /** Calls in flight; a file is never given back under one. */
  calls: number;
  /** MCP connections with a tool session in this file. */
  readonly connections: Set<string>;
  exportTool?: EditorMcpTool;
};

/**
 * The files an MCP agent works on by id, in the background: each is borrowed from the
 * library on its first call and kept for the next ones (up to `maxOpen`), and its tools run
 * where an open file's do, with no page or selection. Nothing here opens a file for the user,
 * shows a page, moves a camera or changes a selection.
 */
export function createBackgroundMcpFiles(
  deps: BackgroundMcpFilesDeps,
): BackgroundMcpFiles {
  const maxOpen = deps.maxOpen ?? 4;
  // Insertion order is recency: a used file is moved to the end.
  const entries = new Map<string, Entry>();
  let disposed = false;

  const giveBack = async (entry: Entry) => {
    if (entries.get(entry.fileId) === entry) entries.delete(entry.fileId);
    entry.lifetime.abort();
    const file = await entry.opening.catch(() => undefined);
    if (!file) return;
    await file.tools.dispose().catch(() => undefined);
    await file.close().catch(() => undefined);
  };
  const trim = () => {
    let excess = entries.size - maxOpen;
    for (const entry of [...entries.values()]) {
      if (excess <= 0) return;
      if (entry.calls > 0) continue;
      excess--;
      void giveBack(entry);
    }
  };
  const acquire = (fileId: string): Entry => {
    if (disposed) throw new McpToolError('Crystal MCP host closed.');
    let entry = entries.get(fileId);
    if (entry) entries.delete(fileId);
    else {
      const lifetime = new AbortController();
      const created: Entry = {
        fileId,
        lifetime,
        opening: deps.open(fileId, lifetime.signal),
        calls: 0,
        connections: new Set(),
      };
      // A file that could not be opened is asked for again next time.
      created.opening.catch(() => {
        if (entries.get(fileId) === created) entries.delete(fileId);
      });
      entry = created;
    }
    entries.set(fileId, entry);
    entry.calls++;
    trim();
    return entry;
  };
  const run = async (
    fileId: string,
    context: McpCallContext,
    work: (file: BackgroundFile, entry: Entry) => Promise<McpToolResult>,
  ): Promise<McpToolResult> => {
    let entry: Entry | undefined;
    try {
      entry = acquire(fileId);
      const file = await entry.opening;
      context.signal.throwIfAborted();
      return await work(file, entry);
    } catch (error) {
      return toolFailure(error);
    } finally {
      if (entry) entry.calls--;
      trim();
    }
  };
  const request = (
    file: BackgroundFile,
    body: Omit<DesignToolRequest, 'editorContext'>,
    signal: AbortSignal,
  ) =>
    sendDesignToolRequest(
      file.tools.fetch,
      file.tools.origin,
      { ...body, editorContext: NO_VIEW() },
      signal,
    );

  return {
    execute(fileId, name, input, context) {
      return run(fileId, context, async (file, entry) => {
        if (name === 'export') {
          entry.exportTool ??= (deps.exportTool ?? defaultExportTool)(file.doc);
          return entry.exportTool.execute(input, context);
        }
        entry.connections.add(context.connectionId);
        return request(
          file,
          {
            action: 'call',
            connectionId: backgroundConnectionId(context.connectionId, fileId),
            documentId: fileId,
            name,
            args: input,
            callId: crypto.randomUUID(),
          },
          context.signal,
        );
      });
    },
    describe(fileId, context) {
      return run(fileId, context, (file) =>
        request(
          file,
          {
            action: 'describe',
            connectionId: backgroundConnectionId(context.connectionId, fileId),
            documentId: fileId,
          },
          context.signal,
        ),
      );
    },
    async releaseConnection(connectionId) {
      await Promise.allSettled(
        [...entries.values()]
          .filter((entry) => entry.connections.delete(connectionId))
          .map(async (entry) => {
            const file = await entry.opening;
            await request(
              file,
              {
                action: 'release',
                connectionId: backgroundConnectionId(
                  connectionId,
                  entry.fileId,
                ),
                documentId: entry.fileId,
              },
              entry.lifetime.signal,
            );
          }),
      );
    },
    async dispose() {
      disposed = true;
      await Promise.allSettled([...entries.values()].map(giveBack));
    },
  };
}

function defaultExportTool(doc: WorkspaceDoc): EditorMcpTool {
  // No canvas shows a background file: export draws it from its own page.
  return createExportMcpTool({ document: doc, session: null });
}
