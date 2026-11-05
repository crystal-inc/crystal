import { z } from 'zod/v4';
import { RepositorySourceSchema } from './repositories';
import type { CanonicalJsonValue } from '@repo/shared';
import {
  CodeProjectPreviewConfigSchema,
  CodeProjectPreviewStateSchema,
  CodeProjectPreviewProcessSchema,
} from './code-project-preview';
export * from './code-project-preview';

const name = z.string().trim().min(1).max(200);
const directory = z.string().min(1).max(4096);
const noControlOrWhitespace = (value: string) =>
  [...value].every((character) => {
    const code = character.charCodeAt(0);
    return code > 32 && code !== 127;
  });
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
  z.strictObject({
    action: z.literal('clone_source'),
    source: RepositorySourceSchema,
  }),
  CodeProjectInputSchema,
  z.strictObject({
    action: z.literal('clone_repository'),
    repository: z.strictObject({
      id: z.number().int().positive(),
      owner: z
        .string()
        .min(1)
        .max(39)
        .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/),
      name: z
        .string()
        .min(1)
        .max(100)
        .regex(/^[A-Za-z0-9_.-]+$/)
        .refine((value) => value !== '.' && value !== '..'),
      defaultBranch: z.string().min(1).max(1024).refine(noControlOrWhitespace),
    }),
    accessToken: z.string().min(1).max(8192).refine(noControlOrWhitespace),
  }),
  z.strictObject({
    action: z.literal('cancel_operation'),
    operationId: z.string().min(1).max(512),
  }),
  z.strictObject({ action: z.literal('reserve'), leaseId: z.string().uuid() }),
  z.strictObject({
    action: z.literal('release'),
    leaseId: z.string().uuid(),
    projectId: z.string().min(1).max(200).optional(),
  }),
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
/** Reservation controls stay local; agent tool results retain their public schema. */
export const CodeProjectLocalResultSchema = z.union([
  CodeProjectResultSchema,
  z.strictObject({ cancelled: z.boolean() }),
  z.strictObject({
    reservation: z.strictObject({
      project: CodeProjectSchema.nullable(),
      leaseId: z.string().uuid().nullable(),
    }),
  }),
  z.strictObject({ released: z.boolean(), retained: z.boolean() }),
]);
export type CodeProjectLocalResult = z.infer<
  typeof CodeProjectLocalResultSchema
>;
export const CODE_PROJECT_DESCRIPTION =
  'Create, attach, list or inspect local projects. Create defaults to React + TypeScript + Vite with npm; template="empty" creates an empty directory. Attach preserves existing files. Work in the returned absolute directory. set_preview_command saves the startup command; open_preview starts the preview when needed and returns its process and URL. After restarting it yourself, register the new process and URL with register_preview_process.';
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
