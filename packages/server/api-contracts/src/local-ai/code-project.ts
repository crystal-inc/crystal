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
const noControlOrWhitespace = (value: string) =>
  [...value].every((character) => {
    const code = character.charCodeAt(0);
    return code > 32 && code !== 127;
  });
const attachProject = z.strictObject({
  action: z.literal('attach'),
  directory: directory.describe(
    'Absolute path to a project folder already on this computer.',
  ),
  name: name.optional(),
});
const openPreview = z.strictObject({
  action: z.literal('open_preview'),
  projectId: z.string().min(1).max(200),
});
const projectActions = [
  z.strictObject({
    action: z.literal('create'),
    name,
    directory: directory.optional().describe('Absolute destination path.'),
    template: z.enum(['react-ts', 'empty']).optional(),
    secondary: z
      .literal(true)
      .optional()
      .describe(
        'Use only when the user explicitly asks to create an additional project. It stays in the catalogue without changing the main project.',
      ),
  }),
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({
    action: z.literal('get'),
    projectId: z.string().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal('refresh_repository'),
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
] as const;
export const CodeProjectInputSchema = z.discriminatedUnion('action', [
  attachProject,
  openPreview.extend({ show: z.literal(false).optional() }),
  ...projectActions,
]);
export const AgentCodeProjectInputSchema = z.discriminatedUnion('action', [
  openPreview,
  ...projectActions,
]);
export type CodeProjectInput = z.infer<typeof CodeProjectInputSchema>;
/** Native app/helper controls; these are not exposed as agent tools. */
export const CodeProjectLocalInputSchema = z.union([
  z.strictObject({ action: z.literal('list'), allWorkspaces: z.literal(true) }),
  CodeProjectInputSchema,
  z.strictObject({
    action: z.literal('connect_folder'),
    directory,
    add: z.literal(true).optional(),
  }),
  z.strictObject({ action: z.literal('reserve'), leaseId: z.string().uuid() }),
  z.strictObject({
    action: z.literal('release'),
    leaseId: z.string().uuid(),
    projectId: z.string().min(1).max(200).optional(),
  }),
  z.strictObject({
    action: z.literal('set_main'),
    projectId: z.string().min(1).max(200),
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
  repositoryUrl: z
    .string()
    .min(1)
    .max(4096)
    .refine(noControlOrWhitespace)
    .optional(),
  connected: z.literal(true).optional(),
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
        repositoryUrl: true,
        connected: true,
        workspaceId: true,
      }).extend({ status: z.literal('preparing').optional() }),
    ),
    importingProjects: z.array(name).min(1).optional(),
  }),
]);
export type CodeProjectResult = z.infer<typeof CodeProjectResultSchema>;
/** Reservation controls stay local; agent tool results retain their public schema. */
export const CodeProjectLocalResultSchema = z.union([
  CodeProjectResultSchema,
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
const { $schema: _dialect, ...inputJsonSchema } = z.toJSONSchema(
  AgentCodeProjectInputSchema,
  { target: 'draft-7' },
);
export function codeProjectDescription(codeModeAvailable: boolean) {
  return [
    'List projects for this workspace. The row marked connected: true is its explicit connection. Use get to check a project’s status and work in its returned absolute directory.',
    'Create a project when the workspace has none. It becomes the connected main project when ready. Use get to check preparation. If the user explicitly asks for an additional project, use secondary=true to keep the current main project.',
    'The default template is React + TypeScript + Vite with npm. Use template="empty" for an empty directory.',
    'Use refresh_repository when the Git origin changes in the existing folder. It updates the recorded repository URL. If the folder moved or is inaccessible, use a connect-project card via show_in_chat for a known replacement or ask the user for the location.',
    'set_preview_command saves the startup command.',
    ...(codeModeAvailable
      ? [
          'In Code mode, MUST use open_preview to start and display the project preview. In Design mode, save the preview command and offer the open-code-mode card when the user wants to see the project. Use open_preview in Design only to verify startup or recover an existing preview. It never opens or focuses a tab in Design.',
        ]
      : [
          'Use open_preview to start the project preview. It never opens or focuses a tab in Design.',
        ]),
    'After open_preview, if runtime.phase is starting or waiting, MUST check readiness with get. Use runtime.url only when runtime.phase is ready.',
    ...(codeModeAvailable
      ? [
          'The main project uses the Project tab. Each additional project uses its own Code tab, reused on subsequent opens.',
        ]
      : []),
    'Use browser list and the preview’s viewId for screenshots or reloads. After restarting it yourself, register the new process and URL with register_preview_process.',
  ].join(' ');
}

export const AGENT_CODE_PROJECT_TOOL = {
  name: 'code_project',
  description: codeProjectDescription(true),
  inputJsonSchema: inputJsonSchema as Readonly<
    Record<string, CanonicalJsonValue>
  >,
  readOnly: false,
};
