import { z } from 'zod';

/**
 * The MCP clients on a Mac that Crystal can add itself to, in the order the setup lists them.
 * Each is an app or CLI with a user-level MCP configuration file Crystal knows how to edit.
 */
export const MCP_SETUP_CLIENTS = [
  'claude-code',
  'codex',
  'cursor',
  'claude-desktop',
  'vscode',
  'gemini',
  'windsurf',
  'antigravity',
  'kiro',
  'copilot',
  'cline',
  'opencode',
  'vibe',
  'muse',
  'grok',
  'qwen',
  'zed',
  'amp',
  'bob',
  'codebuddy',
  'codewhale',
  'commandcode',
  'continue',
  'cortex',
  'crush',
  'deepagents',
  'deepcode',
  'devin',
  'factory',
  'firebender',
  'gajae',
  'gitlab-duo',
  'jcode',
  'kilo',
  'kimi',
  'mimo',
  'omp',
  'openhands',
  'pi',
  'rovodev',
  'tabnine',
  'xum',
  'zcode',
  'zero',
  'maki',
  'reasonix',
  'goose',
  'hermes',
] as const;

export const mcpSetupClientSchema = z.enum(MCP_SETUP_CLIENTS);
export type McpSetupClient = z.infer<typeof mcpSetupClientSchema>;

/**
 * What the user chose for this device. `automatic` names the clients Crystal keeps itself added
 * to; `manual` and `later` add nothing. Any choice ends the setup on this device.
 */
export const mcpSetupChoiceSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('automatic'),
      clients: z.array(mcpSetupClientSchema).max(MCP_SETUP_CLIENTS.length),
    })
    .strict(),
  z.object({ mode: z.literal('manual') }).strict(),
  z.object({ mode: z.literal('later') }).strict(),
]);
export type McpSetupChoice = z.infer<typeof mcpSetupChoiceSchema>;

/** The device's setup: whether it is offered at all, and what was chosen (null: not yet). */
export const mcpSetupStateSchema = z
  .object({
    offered: z.boolean(),
    choice: mcpSetupChoiceSchema.nullable(),
  })
  .strict();
export type McpSetupState = z.infer<typeof mcpSetupStateSchema>;

/**
 * One client as found on this Mac. `configured`: Crystal's entry is there; `outdated`: it is ours
 * but reaches Crystal some other way; `absent`: no entry yet; `conflict`: an entry of that name
 * that is not Crystal's, which is never overwritten; `failed`: the configuration could not be
 * read. `via` names the apps found on this Mac that run on this client's configuration
 * (Conductor and T3 Code on Claude Code's, for example), so adding Crystal here reaches them too.
 */
export const mcpClientStatusSchema = z
  .object({
    client: mcpSetupClientSchema,
    installed: z.boolean(),
    status: z.enum(['configured', 'outdated', 'absent', 'conflict', 'failed']),
    via: z.array(z.string().max(64)).max(8),
  })
  .strict();
export type McpClientStatus = z.infer<typeof mcpClientStatusSchema>;

/**
 * How an agent reaches this installation's Crystal: its address (Streamable HTTP on loopback,
 * what every client but Claude's desktop app is given), and the local command the desktop app
 * needs instead, since its settings file takes nothing else.
 */
export const mcpServerEntrySchema = z
  .object({
    name: z.string().regex(/^crystal(?:-[a-z0-9-]+)?$/),
    url: z
      .string()
      .max(256)
      .regex(/^http:\/\/127\.0\.0\.1:\d{1,5}\/mcp$/),
    command: z.string().min(1).max(4096),
    args: z.array(z.string().max(4096)).max(8),
  })
  .strict();
export type McpServerEntry = z.infer<typeof mcpServerEntrySchema>;

export const mcpClientInspectionSchema = z
  .object({
    entry: mcpServerEntrySchema,
    clients: z.array(mcpClientStatusSchema).max(MCP_SETUP_CLIENTS.length),
  })
  .strict();
export type McpClientInspection = z.infer<typeof mcpClientInspectionSchema>;

/** What adding Crystal to one client did. */
export const mcpClientConfigurationSchema = z
  .object({
    client: mcpSetupClientSchema,
    status: z.enum(['configured', 'not-installed', 'conflict', 'failed']),
  })
  .strict();
export type McpClientConfiguration = z.infer<
  typeof mcpClientConfigurationSchema
>;
