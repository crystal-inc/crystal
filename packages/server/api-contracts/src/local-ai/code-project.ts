import { z } from 'zod/v4';
import type { CanonicalJsonValue } from '@repo/shared';
import {
  CodeProjectPreviewConfigSchema,
  CodeProjectPreviewStateSchema,
  CodeProjectPreviewProcessSchema,
} from './code-project-preview';
export * from './code-project-preview';

const name = z.string().trim().min(1).max(200);
const directory = z.string().min(1).max(4096);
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
    action: z.literal('update_preview'),
    projectId: z.string().min(1).max(200),
    ...CodeProjectPreviewProcessSchema.shape,
    url: z.string().url().max(8192),
  }),
  z.strictObject({
    action: z.literal('configure_preview'),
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
      CodeProjectSchema.pick({ id: true, name: true, workspaceId: true }),
    ),
  }),
]);
export type CodeProjectResult = z.infer<typeof CodeProjectResultSchema>;
export const CODE_PROJECT_DESCRIPTION =
  'Create or attach a local code project in this workspace, list projects, or get a project\'s directory and preparation status. Create defaults to React + TypeScript + Vite with npm; template="empty" creates an empty directory for another stack. Attach preserves existing files. Returns absolute paths. Save the preview startup command, open the preview, or report its current process and URL.';
const { $schema: _dialect, ...inputJsonSchema } = z.toJSONSchema(
  CodeProjectInputSchema,
  { target: 'draft-7' },
);
export const CODE_PROJECT_TOOL = {
  name: 'code_project',
  description: CODE_PROJECT_DESCRIPTION,
  inputJsonSchema: inputJsonSchema as Readonly<
    Record<string, CanonicalJsonValue>
  >,
  readOnly: false,
};
