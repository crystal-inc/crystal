import { z } from 'zod/v4';
import { mcpToolDescriptor } from '../toolDescriptor';

export const FILE_TOOL_LIMITS = {
  /** The most files one `list_files` call answers, newest first. */
  maxFiles: 500,
  maxNameChars: 200,
} as const;

/**
 * The optional argument every document tool takes: which file it works on.
 * Omitted, a tool works on the file open in Crystal, as it always has.
 */
export const FILE_ID_PARAMETER = 'fileId';
export const FileIdSchema = z
  .string()
  .min(1)
  .max(512)
  .describe(
    'The file to work on, as list_files or create_file answers it. Omit it to work on the file open in Crystal; it is required when no file is open. A file named here is worked on in the background: it is not opened for the user and their view does not change. Nothing is shown or selected there, so a tool that would default to the page the user is on uses the file’s first page (read without ids reads it; an insert without a page lands on it); pass pageId to work on another.',
  );

export const ListFilesInputSchema = z.strictObject({});
export type ListFilesInput = z.infer<typeof ListFilesInputSchema>;

export const ListedFileSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  /** ISO 8601. */
  updatedAt: z.string(),
  /** True for the file open in Crystal, which tools use when `fileId` is omitted. */
  open: z.boolean(),
});
export type ListedFile = z.infer<typeof ListedFileSchema>;
export const ListFilesResultSchema = z.strictObject({
  files: z.array(ListedFileSchema),
  /** True when the library holds more files than one call answers. */
  truncated: z.boolean(),
});
export type ListFilesResult = z.infer<typeof ListFilesResultSchema>;

export const CreateFileInputSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .max(FILE_TOOL_LIMITS.maxNameChars)
    .optional()
    .describe('The file’s name. Blank or omitted takes the default name.'),
});
export type CreateFileInput = z.infer<typeof CreateFileInputSchema>;
export const CreateFileResultSchema = z.strictObject({
  fileId: z.string(),
  name: z.string(),
});
export type CreateFileResult = z.infer<typeof CreateFileResultSchema>;

export const LIST_FILES_DESCRIPTION =
  'List the user’s local Crystal files, newest first: each file’s id, name, last update and whether it is the file open in Crystal. Pass an id as `fileId` to the document tools to work on that file in the background.';
export const LIST_FILES_TOOL = mcpToolDescriptor(
  'list_files',
  LIST_FILES_DESCRIPTION,
  ListFilesInputSchema,
  true,
);

export const CREATE_FILE_DESCRIPTION =
  'Create a new empty local Crystal file in the user’s drafts and answer its id. The file appears in the user’s file list but is not opened for them; pass the id as `fileId` to edit, read and look to design in it in the background.';
export const CREATE_FILE_TOOL = mcpToolDescriptor(
  'create_file',
  CREATE_FILE_DESCRIPTION,
  CreateFileInputSchema,
  false,
);

/** What an agent is told about working on files, beside the document tools' own guide. */
export const FILE_TOOLS_INSTRUCTIONS = [
  '# Files',
  '',
  'Crystal can work while no file is open. `list_files` lists the user’s local',
  'files and `create_file` makes a new one; both answer file ids. Pass `fileId`',
  'to read, edit, look, export and the other document tools to work on that file',
  'in the background: it is never opened for the user, and their page, camera',
  'and selection stay as they are. Without `fileId` a tool works on the file',
  'open in Crystal. In the background nothing is shown or selected: where a',
  'tool would use the page the user is on, it uses the file’s first page unless',
  'you pass `pageId`. Files cannot be deleted through these tools.',
].join('\n');
