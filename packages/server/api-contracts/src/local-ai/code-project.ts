import { z } from 'zod/v4';
import { mcpToolDescriptor } from '../mcp-host/toolDescriptor';
import {
  CodeProjectPreviewConfigSchema,
  CodeProjectPreviewStateSchema,
  CodeProjectPreviewProcessSchema,
} from './code-project-preview';
import {
  agentCodeSyncActions,
  codeSyncActions,
  CodeSyncListInputSchema,
  CodeSyncListResultSchema,
  CodeSyncObserveInputSchema,
  CodeSyncResultSchema,
} from './code-project-sync';
export * from './code-project-preview';
export * from './code-project-sync';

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
  ...codeSyncActions,
]);
export const LegacyAgentCodeProjectInputSchema = z.discriminatedUnion(
  'action',
  [openPreview, ...projectActions],
);
export const AgentCodeProjectInputSchema = z.discriminatedUnion('action', [
  openPreview,
  ...projectActions,
  ...agentCodeSyncActions,
]);
export type CodeProjectInput = z.infer<typeof CodeProjectInputSchema>;
const previewRecipe = z.string().regex(/^[a-f0-9]{64}$/);

/** Native app/helper controls; these are not exposed as agent tools. */
export const CodeProjectScopeSchema = z.strictObject({
  origin: z.string().min(1).max(4096),
  teamId: z.string().min(1).max(512),
  projectId: z.string().min(1).max(512),
});
export type CodeProjectScope = z.infer<typeof CodeProjectScopeSchema>;
export const CodeProjectScopeBindingSchema = z.strictObject({
  origin: z.string().min(1).max(4096),
  scope: z.union([CodeProjectScopeSchema, z.null(), z.literal('unavailable')]),
});
export type CodeProjectScopeBinding = z.infer<
  typeof CodeProjectScopeBindingSchema
>;

export const CodeProjectLocalInputSchema = z.union([
  CodeProjectScopeBindingSchema.extend({
    action: z.literal('bind_scope'),
    ownerId: z.string().min(1).max(512),
  }),
  z.strictObject({ action: z.literal('list_workspace') }),
  z.strictObject({ action: z.literal('list'), allWorkspaces: z.literal(true) }),
  CodeProjectInputSchema,
  CodeSyncListInputSchema,
  CodeSyncObserveInputSchema,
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
    expectedRecipe: previewRecipe.optional(),
  }),
  z.strictObject({
    action: z.literal('preview_status'),
    projectId: z.string().min(1).max(200),
    includeRecipe: z.literal(true).optional(),
  }),
  z.strictObject({
    action: z.literal('stop_preview'),
    projectId: z.string().min(1).max(200),
    expectedRecipe: previewRecipe.optional(),
    expectedAttemptId: z.string().min(1).max(200).optional(),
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
const codeProjectSummary = CodeProjectSchema.pick({
  id: true,
  name: true,
  directory: true,
  repositoryUrl: true,
  connected: true,
  workspaceId: true,
}).extend({ status: z.literal('preparing').optional() });
export const CodeProjectResultSchema = z.union([
  CodeSyncResultSchema,
  z.strictObject({ project: CodeProjectSchema }),
  z.strictObject({
    projects: z.array(codeProjectSummary),
    importingProjects: z.array(name).min(1).optional(),
  }),
]);
export type CodeProjectResult = z.infer<typeof CodeProjectResultSchema>;
/** Reservation controls stay local; agent tool results retain their public schema. */
export const CodeProjectLocalResultSchema = z.union([
  CodeProjectResultSchema,
  CodeSyncListResultSchema,
  z.strictObject({ scopeBound: z.literal(true) }),
  z.strictObject({
    workspaceProjects: z.array(
      codeProjectSummary.extend({
        unavailable: z.literal(true).optional(),
        legacyConnection: z.literal(true).optional(),
      }),
    ),
  }),
  z.strictObject({
    project: CodeProjectSchema,
    activePreviewRecipe: previewRecipe.nullable(),
    restartPreviewRecipe: previewRecipe.optional(),
  }),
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
const projectDescription = [
  'List projects for this workspace. The row marked connected: true is its explicit connection. Use get to check a project’s status and work in its returned absolute directory.',
  'Create a project when the workspace has none. It becomes the connected main project when ready. Use get to check preparation. If the user explicitly asks for an additional project, use secondary=true to keep the current main project.',
  'The default template is React + TypeScript + Vite with npm. Use template="empty" for an empty directory.',
  'When building a project with a live preview, MUST build the first usable screen or section and start its preview before implementing the rest.',
  'Keep the same preview running as you work. If changes do not appear automatically, rebuild if needed and reload the existing visible preview after each usable update.',
  'Use refresh_repository when the Git origin changes in the existing folder. It updates the recorded repository URL.',
  'Choose the target application for the task. A saved startup command is only a recipe. For native work, do not start a web preview just because the repo also contains a web app. For a relevant web target, set_preview_command saves its startup command and open_preview starts or reuses its preview without changing the active tab. If runtime.phase is starting or waiting, MUST check readiness with get. Use runtime.url only when ready and verify it serves the intended target. If the current preview serves a different app, start the intended target and register its process and URL with register_preview_process. Use browser list and the preview’s viewId for screenshots or reloads.',
];
const syncDescription = [
  'Use get_sync to inspect saved code targets for an existing design object in this document. Use the current connected projectId and a node ID with its page ID, or address a token by tokenId or by its token set ID and path.',
  'Use save_sync when you identify a specific implementation. Choose a stable targetId within the object, describe its location (symbol, route or view), and list its existing project-relative files. Use separate target IDs for distinct implementations. Include verification matches or differs only after comparing the design and implementation. You may include the comparison method and a short reason the user can understand. A newly found or corrected target without verification needs checking. Use remove_sync to remove a target that no longer belongs to the design object.',
  'For Bring to code, inspect existing mappings for the selected frames, component definitions, or variants before implementing them. Reuse the established target when it corresponds to the request. Choose the application and a verification method appropriate to the implementation. A successful build or lint run alone does not establish design fidelity.',
  'When importing a view from the attached code project into the canvas, save its source with save_sync as soon as the recreated node exists. Record what was actually recreated in location, such as the app, component or route, and its state or viewport when relevant. Track the project files that implement that scope. For a URL import, save a mapping only after checking that the attached checkout implements the captured application, route and scope. An external URL without a connected project, or a merely similar view without a reliable source match, remains a reference with no mapping. Import requests change the canvas and leave the source code untouched.',
];

function projectTool(
  input:
    | typeof AgentCodeProjectInputSchema
    | typeof LegacyAgentCodeProjectInputSchema,
  description: readonly string[],
) {
  return mcpToolDescriptor('code_project', description.join(' '), input, false);
}
export const LEGACY_AGENT_CODE_PROJECT_TOOL = projectTool(
  LegacyAgentCodeProjectInputSchema,
  projectDescription,
);
export const AGENT_CODE_PROJECT_TOOL = projectTool(
  AgentCodeProjectInputSchema,
  [...projectDescription, ...syncDescription],
);
export const CODE_PROJECT_DESCRIPTION =
  'Create, attach, list or inspect local projects. Create defaults to React + TypeScript + Vite with npm; template="empty" creates an empty directory. Attach preserves existing files. Work in the returned absolute directory. set_preview_command saves the startup command; open_preview starts the preview when needed and returns its process and URL. After restarting it yourself, register the new process and URL with register_preview_process.';
export const CODE_PROJECT_TOOL = mcpToolDescriptor(
  'code_project',
  CODE_PROJECT_DESCRIPTION,
  CodeProjectInputSchema,
  false,
);
