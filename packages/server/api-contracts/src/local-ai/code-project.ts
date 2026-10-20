import { z } from 'zod/v4';
import type { CanonicalJsonValue } from '@repo/shared';

const name = z.string().trim().min(1).max(200);
const directory = z.string().min(1).max(4096);
export const CodeProjectInputSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('create'),
    name,
    directory: directory.optional(),
    template: z.enum(['react-ts', 'empty']).optional(),
  }),
  z.strictObject({
    action: z.literal('attach'),
    directory,
    name: name.optional(),
  }),
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({
    action: z.literal('get'),
    projectId: z.string().min(1).max(200),
  }),
]);
export type CodeProjectInput = z.infer<typeof CodeProjectInputSchema>;
export const CodeProjectSchema = z.strictObject({
  id: z.string().min(1).max(200),
  name,
  directory,
  status: z.enum(['preparing', 'ready', 'failed']),
  error: z.string().optional(),
});
export type CodeProject = z.infer<typeof CodeProjectSchema>;
export const CodeProjectResultSchema = z.union([
  z.strictObject({ project: CodeProjectSchema }),
  z.strictObject({
    projects: z.array(CodeProjectSchema.pick({ id: true, name: true })),
  }),
]);
export type CodeProjectResult = z.infer<typeof CodeProjectResultSchema>;
export const CODE_PROJECT_DESCRIPTION =
  'Create or attach a local code project in this workspace, list projects, or get a project\'s directory and preparation status. Create defaults to React + TypeScript + Vite with npm; template="empty" creates an empty directory for another stack. Attach preserves existing files. Returns absolute paths. Does not start a preview server.';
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
