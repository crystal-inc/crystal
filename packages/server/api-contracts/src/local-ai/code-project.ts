import { z } from 'zod/v4';
import { mcpToolDescriptor } from '../mcp-host/toolDescriptor';
import {
  CodeProjectPreviewConfigSchema,
  CodeProjectPreviewStateSchema,
  CodeProjectPreviewProcessSchema,
} from './code-project-preview';
export * from './code-project-preview';

const name = z.string().trim().min(1).max(200);
const directory = z.string().min(1).max(4096);

/** Bounds of what one code-link request may carry. */
export const CODE_LINK_LIMITS = {
  /** source files in one read, write or private copy */
  files: 2000,
  /** bytes of one source file */
  fileBytes: 1024 * 1024,
  /** bytes of all source files of one read or copy */
  totalBytes: 8 * 1024 * 1024,
} as const;

/** A path relative to the project directory: no absolute paths, no `..` segments. */
const sourcePath = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (p) =>
      !p.startsWith('/') &&
      !p.includes('\\') &&
      !p.split('/').some((s) => s === '..' || s === '' || s === '.'),
    'a relative path inside the project',
  );

export const CodeProjectSourceFileSchema = z.strictObject({
  path: sourcePath,
  text: z.string().max(CODE_LINK_LIMITS.fileBytes),
});
export type CodeProjectSourceFile = z.infer<typeof CodeProjectSourceFileSchema>;

/**
 * An edit of one source file. `expected` is the text the edit was planned
 * against; a file that no longer has it (a developer edited it meanwhile) is
 * refused rather than overwritten. A new file (`.crystal/…`) expects `null`.
 */
export const CodeProjectSourceEditSchema = z.strictObject({
  path: sourcePath,
  text: z.string().max(CODE_LINK_LIMITS.fileBytes),
  expected: z.string().max(CODE_LINK_LIMITS.fileBytes).nullable(),
});
export type CodeProjectSourceEdit = z.infer<typeof CodeProjectSourceEditSchema>;
export const CodeProjectInputSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('create'),
    name,
    directory: directory.optional().describe('Absolute destination path.'),
    template: z.enum(['react-ts', 'empty']).optional(),
  }),
  z.strictObject({
    action: z.literal('attach'),
    directory: directory.describe(
      'Absolute path to the existing project directory.',
    ),
    name: name.optional(),
  }),
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({
    action: z.literal('get'),
    projectId: z.string().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal('open_preview'),
    projectId: z.string().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal('register_preview_process'),
    projectId: z.string().min(1).max(200),
    ...CodeProjectPreviewProcessSchema.shape,
    url: z.string().url().max(8192),
  }),
  z.strictObject({
    action: z.literal('set_preview_command'),
    projectId: z.string().min(1).max(200),
    preview: CodeProjectPreviewConfigSchema,
  }),
]);
export type CodeProjectInput = z.infer<typeof CodeProjectInputSchema>;
/** Native app/helper controls; these are not exposed as agent tools. */
export const CodeProjectLocalInputSchema = z.union([
  z.strictObject({ action: z.literal('list'), allWorkspaces: z.literal(true) }),
  CodeProjectInputSchema,
  z.strictObject({
    action: z.literal('detach'),
    projectId: z.string().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal('start_preview'),
    projectId: z.string().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal('preview_status'),
    projectId: z.string().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal('stop_preview'),
    projectId: z.string().min(1).max(200),
  }),
  // Code link: the design ⇄ code contract reads and edits a project's sources
  // and runs a private copy of it. None of these is an agent tool.
  z.strictObject({
    action: z.literal('read_sources'),
    projectId: z.string().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal('write_sources'),
    projectId: z.string().min(1).max(200),
    files: z
      .array(CodeProjectSourceEditSchema)
      .min(1)
      .max(CODE_LINK_LIMITS.files),
  }),
  z.strictObject({
    action: z.literal('start_link_preview'),
    projectId: z.string().min(1).max(200),
    files: z.array(CodeProjectSourceFileSchema).max(CODE_LINK_LIMITS.files),
  }),
  z.strictObject({
    action: z.literal('link_preview_status'),
    projectId: z.string().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal('stop_link_preview'),
    projectId: z.string().min(1).max(200),
  }),
]);
export type CodeProjectLocalInput = z.infer<typeof CodeProjectLocalInputSchema>;

export const CodeProjectSchema = z.strictObject({
  id: z.string().min(1).max(200),
  name,
  directory,
  status: z.enum(['preparing', 'ready', 'failed']),
  error: z.string().optional(),
  workspaceId: z.string().min(1).optional(),
  preview: CodeProjectPreviewConfigSchema.optional(),
  runtime: CodeProjectPreviewStateSchema.optional(),
});
export type CodeProject = z.infer<typeof CodeProjectSchema>;
export const CodeProjectResultSchema = z.union([
  z.strictObject({ project: CodeProjectSchema }),
  z.strictObject({
    projects: z.array(
      CodeProjectSchema.pick({
        id: true,
        name: true,
        directory: true,
        workspaceId: true,
      }),
    ),
  }),
]);
export type CodeProjectResult = z.infer<typeof CodeProjectResultSchema>;

/** Results of the code-link controls; the native app's own, never an agent tool's. */
export const CodeLinkResultSchema = z.union([
  z.strictObject({
    /** source texts, relative paths; `truncated` when the bounds cut the read short */
    sources: z.array(CodeProjectSourceFileSchema),
    truncated: z.boolean(),
  }),
  z.strictObject({
    written: z.array(sourcePath),
    /** files refused because they no longer hold the expected text */
    stale: z.array(sourcePath),
  }),
  z.strictObject({ link: CodeProjectPreviewStateSchema }),
]);
export type CodeLinkResult = z.infer<typeof CodeLinkResultSchema>;
export const CodeProjectLocalResultSchema = z.union([
  CodeProjectResultSchema,
  CodeLinkResultSchema,
]);
export type CodeProjectLocalResult = z.infer<
  typeof CodeProjectLocalResultSchema
>;
export const CODE_PROJECT_DESCRIPTION =
  'Create, attach, list or inspect local projects. Create defaults to React + TypeScript + Vite with npm; template="empty" creates an empty directory. Attach preserves existing files. Work in the returned absolute directory. set_preview_command saves the startup command; open_preview starts the preview when needed and returns its process and URL. After restarting it yourself, register the new process and URL with register_preview_process.';
export const CODE_PROJECT_TOOL = mcpToolDescriptor(
  'code_project',
  CODE_PROJECT_DESCRIPTION,
  CodeProjectInputSchema,
  false,
);
