import { z } from 'zod/v4';
import type { CanonicalJsonValue, CacheSlot } from '@repo/shared';
import {
  CREATE_FILE_TOOL,
  CreateFileInputSchema,
  EXPORT_TOOL,
  FILE_ID_PARAMETER,
  FILE_TOOL_LIMITS,
  FILE_TOOLS_INSTRUCTIONS,
  FileIdSchema,
  LIST_FILES_TOOL,
  ListFilesInputSchema,
  type CreateFileResult,
  type ListFilesResult,
} from '@repo/api-contracts/mcp-host/editor-tools';
import {
  buildMcpToolResult,
  isJsonObject,
  toolError,
  type JsonObject,
  type McpCallContext,
  type McpExecutionPort,
  type McpToolResult,
} from '@repo/api-contracts/mcp-host/relay';
import type { BackgroundMcpFiles } from './backgroundMcpFiles';
import { parseToolInput } from './editorMcpTools';
import { DEV_AGENT_TURN_TOOL_NAME } from './devAgentTurnMcpTool';

/** The user's files, as the file tools see them: metadata only. */
export interface McpFileLibrary {
  list(): Promise<
    readonly {
      readonly id: string;
      readonly name: string;
      readonly updatedAt: number;
    }[]
  >;
  /** A new empty file, never opened for the user. */
  create(name: string | undefined): Promise<{ id: string; name: string }>;
  /**
   * An agent changed the file's content in the background: its modified time moves and the
   * file joins the user's Recents.
   */
  markEdited?(fileId: string): Promise<void>;
  /**
   * Show the file in the editor, as the file list opens it; false when the library holds no
   * such file. Only what a tool must run in the open editor asks for it.
   */
  open?(fileId: string): Promise<boolean>;
}

/** The document tools' catalog as their executor last described it. */
export interface DescribedTools {
  readonly tools: readonly JsonObject[];
  readonly instructions: string;
}

export interface McpFilesDeps {
  /** The file open in Crystal, which a call without `fileId` works on; absent with none open. */
  readonly openFileId?: string;
  readonly library: McpFileLibrary;
  readonly background: BackgroundMcpFiles;
  /**
   * The document tools' last description, kept by the caller beyond this host session so a
   * host with no file open can list them without opening a file each time. Valid for the
   * signed-in account it was described for; the caller drops it with that account.
   */
  readonly described: CacheSlot<DescribedTools | null>;
  /** The document tools' catalog from their executor, without opening any of the user's files. */
  describeWithoutFile(context: McpCallContext): Promise<McpToolResult>;
  /** Runs one of `DOCUMENT_FREE_TOOLS` without opening any of the user's files. */
  callWithoutFile(
    name: string,
    input: JsonObject,
    context: McpCallContext,
  ): Promise<McpToolResult>;
}

/**
 * Tools that work only on the file open in Crystal: they drive its canvas, its comments under
 * the open editor, its code projects or the editor's browser. Every other document tool also
 * takes `fileId`.
 */
const OPEN_FILE_ONLY: ReadonlySet<string> = new Set([
  'navigate',
  'comments',
  'code_project',
  'browser',
]);
/**
 * Tools that read only reference text, never a document: with no file open and no `fileId`
 * they still answer, so an agent can read the format before it has a file.
 */
const DOCUMENT_FREE_TOOLS: ReadonlySet<string> = new Set(['guide']);
/**
 * Tools that run only in the open editor yet take `fileId`: a call naming another file opens it
 * in the editor and asks the agent to call again once it shows. Development builds only.
 */
const EDITOR_OPENS_FILE: ReadonlySet<string> = new Set(
  import.meta.env.DEV ? [DEV_AGENT_TURN_TOOL_NAME] : [],
);
const FILE_TOOLS = [LIST_FILES_TOOL, CREATE_FILE_TOOL];
const FILE_ID_JSON_SCHEMA = (() => {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(FileIdSchema, {
    target: 'draft-7',
  });
  return schema as Record<string, CanonicalJsonValue>;
})();
const NO_OPEN_FILE =
  'no-open-file: no file is open in Crystal. Pass fileId: list_files answers the user’s files, create_file makes a new one.';

/**
 * An object input schema that also takes an optional `fileId`: a plain object (with or without
 * listed properties) gains the property, and a union of objects gains it on every branch, so a
 * schema-following agent can name a file on every document tool the executor accepts it on.
 */
function objectSchemaWithFileId(
  schema: JsonObject,
  depth = 0,
): JsonObject | undefined {
  for (const key of ['anyOf', 'oneOf'] as const) {
    const branches = schema[key];
    if (depth === 0 && Array.isArray(branches) && branches.length) {
      const extended = branches.map((branch) =>
        isJsonObject(branch)
          ? objectSchemaWithFileId(branch, depth + 1)
          : undefined,
      );
      if (extended.every((branch) => branch !== undefined))
        return { ...schema, [key]: extended };
      return undefined;
    }
  }
  if (schema.type !== 'object' && !isJsonObject(schema.properties))
    return undefined;
  const properties = isJsonObject(schema.properties) ? schema.properties : {};
  if (FILE_ID_PARAMETER in properties) return schema;
  return {
    ...schema,
    properties: { ...properties, [FILE_ID_PARAMETER]: FILE_ID_JSON_SCHEMA },
  };
}

/** `descriptor` with an optional `fileId`, when its input is an object it can extend. */
function withFileId(descriptor: JsonObject): JsonObject {
  const schema = descriptor.inputJsonSchema;
  const extended = isJsonObject(schema)
    ? objectSchemaWithFileId(schema)
    : undefined;
  return extended ? { ...descriptor, inputJsonSchema: extended } : descriptor;
}

function catalogResult(
  described: DescribedTools,
  openFile: boolean,
): McpToolResult {
  const tools = described.tools.filter(
    (tool) => openFile || !OPEN_FILE_ONLY.has(String(tool.name)),
  );
  // A host with no file open still exports, from the file's own page.
  if (!tools.some((tool) => tool.name === 'export'))
    tools.push(EXPORT_TOOL as unknown as JsonObject);
  const output = {
    tools: [
      ...tools.map((tool) =>
        OPEN_FILE_ONLY.has(String(tool.name)) ? tool : withFileId(tool),
      ),
      ...(FILE_TOOLS as unknown as JsonObject[]),
    ],
    instructions: described.instructions
      ? `${described.instructions}\n\n${FILE_TOOLS_INSTRUCTIONS}`
      : FILE_TOOLS_INSTRUCTIONS,
  };
  return {
    content: [{ type: 'text', text: JSON.stringify(output) }],
    structuredContent: output as unknown as JsonObject,
  };
}

function describedOf(result: McpToolResult): DescribedTools | null {
  const value = result.structuredContent;
  if (result.isError || !value || !Array.isArray(value.tools)) return null;
  return {
    tools: value.tools.filter(isJsonObject),
    instructions:
      typeof value.instructions === 'string' ? value.instructions : '',
  };
}

/**
 * Lets an agent work on any of the user's files, with or without one open: `list_files`,
 * `create_file`, and `fileId` on every document tool. A call without `fileId` keeps meaning
 * the file open in Crystal and goes to `base` unchanged; a call naming another file runs in
 * the background (`BackgroundMcpFiles`), never opening it for the user. Nothing here deletes
 * a file.
 */
export function withMcpFiles(
  base: McpExecutionPort | undefined,
  deps: McpFilesDeps,
): McpExecutionPort {
  const { openFileId, library, background } = deps;
  // A tool whose description says it only reads leaves the file's modified time alone; one
  // not described yet counts as a write.
  const writes = (name: string) =>
    name !== EXPORT_TOOL.name &&
    deps.described.current?.tools.find((tool) => tool.name === name)
      ?.readOnly !== true;
  const markEdited = (fileId: string) => {
    void library.markEdited?.(fileId).catch(() => undefined);
  };
  const listFiles = async (): Promise<McpToolResult> => {
    const files = [...(await library.list())].sort(
      (a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name),
    );
    const result: ListFilesResult = {
      files: files.slice(0, FILE_TOOL_LIMITS.maxFiles).map((file) => ({
        id: file.id,
        name: file.name,
        updatedAt: new Date(file.updatedAt).toISOString(),
        open: file.id === openFileId,
      })),
      truncated: files.length > FILE_TOOL_LIMITS.maxFiles,
    };
    return buildMcpToolResult(result);
  };
  const createFile = async (input: JsonObject): Promise<McpToolResult> => {
    const { name } = parseToolInput(CreateFileInputSchema, input);
    const created = await library.create(name || undefined);
    const result: CreateFileResult = { fileId: created.id, name: created.name };
    return buildMcpToolResult(result);
  };
  const describe = async (context: McpCallContext): Promise<McpToolResult> => {
    if (base) {
      const result = await base.execute('__describe', {}, context);
      const described = describedOf(result);
      if (!described) return result;
      deps.described.current = described;
      return catalogResult(described, true);
    }
    if (deps.described.current)
      return catalogResult(deps.described.current, false);
    // Nothing described yet: ask the executor, opening none of the user's files.
    const result = await deps.describeWithoutFile(context);
    const described = describedOf(result);
    if (!described) return result;
    deps.described.current = described;
    return catalogResult(described, false);
  };
  return {
    async execute(name, input, context) {
      try {
        if (name === '__describe') return await describe(context);
        if (name === LIST_FILES_TOOL.name) {
          parseToolInput(ListFilesInputSchema, input);
          return await listFiles();
        }
        if (name === CREATE_FILE_TOOL.name) return await createFile(input);
        const { [FILE_ID_PARAMETER]: requested, ...rest } = input;
        if (requested === undefined) {
          if (!base)
            return DOCUMENT_FREE_TOOLS.has(name)
              ? await deps.callWithoutFile(name, input, context)
              : toolError(NO_OPEN_FILE);
          return await base.execute(name, input, context);
        }
        const parsed = FileIdSchema.safeParse(requested);
        if (!parsed.success)
          return toolError(
            'invalid-input: fileId must be a file id from list_files or create_file.',
          );
        const fileId = parsed.data;
        if (fileId === openFileId && base)
          return await base.execute(name, rest, context);
        if (EDITOR_OPENS_FILE.has(name)) {
          if (!library.open)
            return toolError(
              `open-file-only: ${name} works on the file open in Crystal, and this host cannot open another.`,
            );
          return (await library.open(fileId))
            ? toolError(
                `file-opening: Crystal is opening ${fileId}; call ${name} again once list_files shows it open.`,
              )
            : toolError(
                `no-file: there is no file ${fileId} in the user’s library. list_files answers the ids.`,
              );
        }
        if (OPEN_FILE_ONLY.has(name))
          return toolError(
            `open-file-only: ${name} works on the file open in Crystal; call it without fileId.`,
          );
        const result = await background.execute(fileId, name, rest, context);
        if (!result.isError && writes(name)) markEdited(fileId);
        return result;
      } catch (error) {
        return toolError(
          error instanceof Error && error.message
            ? error.message
            : `${name}-failed: the ${name} request failed`,
        );
      }
    },
    async releaseConnection(connectionId) {
      await Promise.allSettled([
        base?.releaseConnection?.(connectionId),
        background.releaseConnection(connectionId),
      ]);
    },
  };
}
