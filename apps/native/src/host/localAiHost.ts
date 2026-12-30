import { traceAgentTransport } from '@repo/shared';
import {
  LocalAiHelperEnvelopeSchema,
  ProviderConnectionRequestSchema,
  ProviderConnectionResultSchema,
} from '@repo/api-contracts/local-ai/helper';
import {
  AcpAgentIdSchema,
  AgentConnectionRequestSchema,
  AgentConnectionResultSchema,
  type AgentConnectionRequest,
  LocalFilePreviewSchema,
  LocalFileRequestSchema,
  AgentCatalogSchema,
  AgentModelDiscoverySchema,
  BROWSER_PLACE_ON_CANVAS_TIMEOUT_MS,
  BrowserExecutionSchema,
  admitBrowserInput,
  type BrowserExecute,
  type BrowserExecution,
  type BrowserWireInput,
  type CodeProject,
  type CodeProjectResult,
  type LocalAiAssignmentFence,
  CodeProjectLocalInputSchema,
  CodeProjectLocalResultSchema,
  CodeProjectResultSchema,
  LocalAiAssignmentSchema,
  LocalAiAssignmentStatusSchema,
  LocalAiIdSchema,
  UserMcpConnectionRequestSchema,
  UserMcpConnectionResultSchema,
  UserMcpPreferenceChangeSchema,
  UserMcpPreferencesSchema,
  UserMcpServerIdSchema,
  UserMcpServerStatusListSchema,
  type UserMcpConnectionRequest,
} from '@repo/api-contracts';
import type {
  LocalAiHost,
  LocalAiSetupState,
  ProviderPreparationProgress,
} from '@repo/product/platform';
import { z } from 'zod';

import { convertFileSrc } from '@tauri-apps/api/core';
import { createLocalVideoPosters } from './localVideoPoster';
import { isProviderAuthUrl } from './connectors/browser/isProviderAuthUrl';

/** The native setup state (`local_ai::setup::SetupState`). */
const LocalAiSetupStateSchema = z.object({
  issues: z.array(
    z.object({
      component: z.enum(['node', 'codex', 'claude']),
      kind: z.string(),
      shortfallBytes: z.number().int().nonnegative(),
    }),
  ),
  spaceShortfallBytes: z.number().int().nonnegative(),
  installingPercent: z.number().int().min(0).max(100).nullable(),
}) satisfies z.ZodType<LocalAiSetupState>;

type NativeInvoke = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;
type NativeChannel = { onmessage: (value: unknown) => void };
type ChannelFactory = (onmessage: (value: unknown) => void) => NativeChannel;
type CodeProjectWorkspace = {
  principalId: string;
  open(project: CodeProject, signal: AbortSignal): void | Promise<void>;
  lifetime: AbortController;
};

function nativeError(code: string): Error {
  return new Error(`LOCAL_AI_${code}`);
}

/** How long a provider sign-in is polled. */
const PROVIDER_CONNECTION_DEADLINE_MS = 5 * 60_000;
/**
 * How long an ACP agent sign-in is polled: the helper's own bound on the agent's browser sign-in
 * (`AUTHENTICATE_TIMEOUT_MS`, 10 minutes) and a minute for the check after it.
 */
const AGENT_CONNECTION_DEADLINE_MS = 10 * 60_000 + 60_000;
const USER_MCP_CONNECTION_DEADLINE_MS = 5 * 60_000 + 1000;
const CONNECTION_POLL_MS = 1000;

type ConnectionCommand<Result> = (
  request:
    | { action: 'status'; attemptId: string }
    | { action: 'cancel'; attemptId: string },
) => Promise<Result>;

/**
 * Polls a pending sign-in attempt by `status` once a second until it settles. The deadline counts
 * from the call. Abort rejects with `AUTH_CANCELLED` and a missed deadline with `AUTH_TIMEOUT`; in
 * both cases the caller cancels the attempt.
 */
async function pollConnection<
  Result extends { phase: string; attemptId?: string },
>(
  first: Result,
  command: ConnectionCommand<Result>,
  signal: AbortSignal,
  options: { deadlineMs: number; available: () => void },
): Promise<Result> {
  const deadline = Date.now() + options.deadlineMs;
  let result = first;
  while (result.phase === 'pending' && result.attemptId !== undefined) {
    await new Promise<void>((resolve, reject) => {
      const stop = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        reject(nativeError('AUTH_CANCELLED'));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', stop);
        resolve();
      }, CONNECTION_POLL_MS);
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
    });
    signal.throwIfAborted();
    options.available();
    if (Date.now() >= deadline) throw nativeError('AUTH_TIMEOUT');
    result = await command({ action: 'status', attemptId: result.attemptId });
  }
  return result;
}

/** IPC serialization may reorder fields; compare the received values, keys sorted. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
        )
      : entry,
  );
}
function sameBrowserInput(
  left: BrowserWireInput,
  right: BrowserWireInput,
): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

function sameFence(
  left: LocalAiAssignmentFence,
  right: LocalAiAssignmentFence,
): boolean {
  return (
    left.assignmentId === right.assignmentId &&
    left.connectionId === right.connectionId &&
    left.generation === right.generation
  );
}

/** The webview owns only neutral frames; Rust owns the process and its subtree. */
export function createNativeLocalAiHost(
  invoke: NativeInvoke,
  channel: ChannelFactory,
  openAuthUrl: (url: string) => Promise<void> = async () => {
    throw nativeError('AUTH_BROWSER_UNAVAILABLE');
  },
  subscribeProviderToolsReady?: (listener: () => void) => Promise<() => void>,
  subscribeSetupIssues?: (
    listener: (issues: unknown) => void,
  ) => Promise<() => void>,
  capabilities = { videoPosters: true },
): LocalAiHost {
  let disposed = false;
  let principal: string | null = null;
  let identityLifetime = new AbortController();
  const webviewPosters = capabilities.videoPosters
    ? undefined
    : createLocalVideoPosters();
  const browsers = new Map<
    string,
    {
      principalId: string;
      execute: BrowserExecute;
      lifetime: AbortController;
    }
  >();
  const projectWorkspaces = new Map<string, CodeProjectWorkspace>();
  const available = () => {
    if (disposed) throw nativeError('DISPOSED');
  };

  /** The progress channel both prepare commands share; Rust is validated like any other frame. */
  const preparationChannel = (
    onProgress: (progress: ProviderPreparationProgress) => void,
  ) =>
    channel((value) => {
      if (!value || typeof value !== 'object')
        throw nativeError('INVALID_PROGRESS');
      const progress = value as ProviderPreparationProgress;
      if (progress.phase === 'downloading') {
        if (
          !Number.isSafeInteger(progress.receivedBytes) ||
          !Number.isSafeInteger(progress.totalBytes) ||
          progress.receivedBytes < 0 ||
          progress.totalBytes <= 0 ||
          progress.receivedBytes > progress.totalBytes
        )
          throw nativeError('INVALID_PROGRESS');
      } else if (
        progress.phase !== 'installing' &&
        progress.phase !== 'verifying' &&
        progress.phase !== 'ready'
      ) {
        throw nativeError('INVALID_PROGRESS');
      }
      if (!disposed) onProgress(progress);
    });

  const untilAborted = <T>(work: Promise<T>, signal: AbortSignal): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      work
        .then(resolve, reject)
        .finally(() => signal.removeEventListener('abort', abort));
    });
  const executeBrowserWorkspace = async (
    workspaceId: string,
    ownerId: string,
    input: BrowserWireInput,
    operationId: string,
    signal?: AbortSignal,
  ) => {
    available();
    const entry = browsers.get(workspaceId);
    if (!entry || principal !== ownerId || entry.principalId !== ownerId)
      throw new Error(
        'workspace-unavailable: open this workspace in Crystal with this account',
      );
    LocalAiIdSchema.parse(operationId);
    // A server may still send a request for a browser view; it is admitted here.
    const admitted = admitBrowserInput(input);
    if (!admitted) throw nativeError('INVALID_BROWSER_REQUEST');
    if (admitted.kind === 'refused') throw new Error(admitted.message);
    if (admitted.kind === 'answered') return admitted.execution;
    const checked = admitted.input;
    const active = AbortSignal.any([
      identityLifetime.signal,
      entry.lifetime.signal,
      AbortSignal.timeout(
        checked.action === 'place_on_canvas'
          ? BROWSER_PLACE_ON_CANVAS_TIMEOUT_MS
          : 30_000,
      ),
      ...(signal ? [signal] : []),
    ]);
    active.throwIfAborted();
    const result = await untilAborted(
      entry.execute(checked, operationId, active),
      active,
    );
    active.throwIfAborted();
    available();
    return BrowserExecutionSchema.parse(result);
  };
  const openProjectPreview = async (
    workspaceId: string,
    projectId: string,
    result: CodeProjectResult,
    ownerId: string | null,
    identitySignal: AbortSignal,
    entry: CodeProjectWorkspace | undefined,
    signal?: AbortSignal,
  ) => {
    available();
    if (
      ownerId === null ||
      principal !== ownerId ||
      !entry ||
      entry.principalId !== ownerId ||
      projectWorkspaces.get(workspaceId) !== entry
    )
      throw new Error(
        'workspace-unavailable: open this workspace in Crystal with this account',
      );
    if (
      !('project' in result) ||
      result.project.id !== projectId ||
      result.project.workspaceId !== workspaceId
    )
      throw nativeError('INVALID_PROJECT_RESULT');
    const active = AbortSignal.any([
      identitySignal,
      entry.lifetime.signal,
      ...(signal ? [signal] : []),
    ]);
    active.throwIfAborted();
    await untilAborted(
      Promise.resolve(entry.open(result.project, active)),
      active,
    );
    active.throwIfAborted();
    available();
  };

  return {
    executeBrowserWorkspace,
    async openCodeProjectPreview(workspaceId, principalId, project, signal) {
      await openProjectPreview(
        workspaceId,
        project.id,
        { project },
        principalId,
        identityLifetime.signal,
        projectWorkspaces.get(workspaceId),
        signal,
      );
    },
    async localFile(input) {
      available();
      const identitySignal = identityLifetime.signal;
      const preview = LocalFilePreviewSchema.nullable().parse(
        await invoke('local_ai_file', {
          request: LocalFileRequestSchema.parse(input),
        }),
      );
      identitySignal.throwIfAborted();
      if (!preview) {
        webviewPosters?.revoke(input.path);
        return null;
      }
      if (preview.file.mediaType === 'inode/directory') return preview.file;
      if (!preview.token) throw nativeError('INVALID_FILE');
      const source = convertFileSrc(preview.token, 'crystal-file');
      const version = `?mtime=${preview.file.modifiedAt}`;
      const previewUrl = source + version;
      let posterUrl: string | undefined;
      if (preview.file.mediaType.startsWith('video/')) {
        if (capabilities.videoPosters) posterUrl = `${source}/poster${version}`;
        // Picking and externally opening a file never wait for a decoder.
        else if (input.action === 'resolve')
          posterUrl = await webviewPosters?.get(input.path, previewUrl);
      }
      identitySignal.throwIfAborted();
      return {
        ...preview.file,
        canOpenExternally: preview.canOpenExternally,
        previewUrl,
        ...(posterUrl ? { posterUrl } : {}),
      };
    },
    registerCodeProjectWorkspace(workspaceId, principalId, open) {
      available();
      LocalAiIdSchema.parse(workspaceId);
      const ownerId = LocalAiIdSchema.parse(principalId);
      const previous = projectWorkspaces.get(workspaceId);
      if (previous?.principalId === ownerId)
        throw nativeError('PROJECT_WORKSPACE_ALREADY_REGISTERED');
      previous?.lifetime.abort();
      const entry = {
        principalId: ownerId,
        open,
        lifetime: new AbortController(),
      };
      projectWorkspaces.set(workspaceId, entry);
      return () => {
        entry.lifetime.abort();
        if (projectWorkspaces.get(workspaceId) === entry)
          projectWorkspaces.delete(workspaceId);
      };
    },
    registerBrowserWorkspace(workspaceId, principalId, execute) {
      available();
      LocalAiIdSchema.parse(workspaceId);
      const ownerId = LocalAiIdSchema.parse(principalId);
      const previous = browsers.get(workspaceId);
      if (previous?.principalId === ownerId)
        throw nativeError('BROWSER_WORKSPACE_ALREADY_REGISTERED');
      previous?.lifetime.abort();
      const entry = {
        principalId: ownerId,
        execute,
        lifetime: new AbortController(),
      };
      browsers.set(workspaceId, entry);
      return () => {
        entry.lifetime.abort();
        if (browsers.get(workspaceId) === entry) browsers.delete(workspaceId);
      };
    },
    ...(subscribeProviderToolsReady
      ? {
          async onProviderToolsReady(listener: () => void) {
            available();
            const stop = await subscribeProviderToolsReady(() => {
              if (!disposed) listener();
            });
            if (disposed) {
              stop();
              throw nativeError('DISPOSED');
            }
            return stop;
          },
        }
      : {}),
    ...(subscribeSetupIssues
      ? {
          async onSetupIssues(listener: (state: LocalAiSetupState) => void) {
            available();
            let latest: LocalAiSetupState | null = null;
            const deliver = (issues: unknown) => {
              if (disposed) return;
              latest = LocalAiSetupStateSchema.parse(issues);
              listener(latest);
            };
            // Listen before reading, so a change between the two is not lost.
            const stop = await subscribeSetupIssues(deliver);
            if (disposed) {
              stop();
              throw nativeError('DISPOSED');
            }
            const current = await invoke('local_ai_setup_issues', {});
            if (latest === null) deliver(current);
            return stop;
          },
          async retrySetup() {
            if (disposed) return null;
            try {
              const state = await invoke('local_ai_retry_setup', {});
              return disposed ? null : LocalAiSetupStateSchema.parse(state);
            } catch (error: unknown) {
              console.warn('[local-ai] setup retry unavailable', error);
              return null;
            }
          },
          resumeSetup(cause) {
            if (disposed) return;
            invoke('local_ai_resume_setup', { cause }).catch(
              (error: unknown) => {
                console.warn('[local-ai] setup resume unavailable', error);
              },
            );
          },
        }
      : {}),
    async connectProvider(provider, request, signal, onBrowserOpened) {
      available();
      signal.throwIfAborted();
      let attemptId: string | null = null;
      const command = async (
        request: import('@repo/api-contracts').ProviderConnectionRequest,
      ) =>
        ProviderConnectionResultSchema.parse(
          await invoke('local_ai_connect_provider', {
            provider,
            request: ProviderConnectionRequestSchema.parse(request),
          }),
        );
      const cancel = () => {
        if (!disposed && attemptId)
          void command({ action: 'cancel', attemptId }).catch(() => undefined);
      };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        let result = await command(request);
        if (result.phase === 'pending') attemptId = result.attemptId;
        signal.throwIfAborted();
        available();
        if (result.phase === 'pending' && result.authUrl) {
          const url = new URL(result.authUrl);
          if (!isProviderAuthUrl(provider, url))
            throw nativeError('AUTH_INVALID_URL');
          try {
            await openAuthUrl(result.authUrl);
          } catch {
            throw nativeError('AUTH_BROWSER_UNAVAILABLE');
          }
          signal.throwIfAborted();
          available();
          onBrowserOpened?.();
        }
        result = await pollConnection(result, command, signal, {
          deadlineMs: PROVIDER_CONNECTION_DEADLINE_MS,
          available,
        });
        signal.throwIfAborted();
        return result;
      } finally {
        signal.removeEventListener('abort', cancel);
        cancel();
      }
    },
    async connectAgent(agentId, methodId, signal, apiKey) {
      available();
      if (!AcpAgentIdSchema.safeParse(agentId).success)
        throw nativeError('INVALID_AGENT');
      signal.throwIfAborted();
      let attemptId: string | null = null;
      const command = async (request: AgentConnectionRequest) =>
        AgentConnectionResultSchema.parse(
          await invoke('local_ai_connect_agent', {
            agentId,
            request: AgentConnectionRequestSchema.parse(request),
          }),
        );
      const cancel = () => {
        if (!disposed && attemptId)
          void command({ action: 'cancel', attemptId }).catch(() => undefined);
        attemptId = null;
      };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        // The key goes into this one request and nowhere else: it is not traced, logged or kept.
        let result = await command(
          methodId === undefined
            ? { action: 'start' }
            : apiKey === undefined
              ? { action: 'start', methodId }
              : { action: 'start', methodId, apiKey },
        );
        if (result.phase === 'pending') attemptId = result.attemptId;
        signal.throwIfAborted();
        available();
        result = await pollConnection(result, command, signal, {
          deadlineMs: AGENT_CONNECTION_DEADLINE_MS,
          available,
        });
        // Settled: the helper has already forgotten the attempt.
        attemptId = null;
        signal.throwIfAborted();
        return result;
      } finally {
        signal.removeEventListener('abort', cancel);
        cancel();
      }
    },
    async connectUserMcp(serverId, signal) {
      available();
      const id = UserMcpServerIdSchema.parse(serverId);
      if (signal.aborted) return 'cancelled';
      const command = async (request: UserMcpConnectionRequest) =>
        UserMcpConnectionResultSchema.parse(
          await invoke('local_ai_connect_user_mcp', {
            serverId: id,
            request: UserMcpConnectionRequestSchema.parse(request),
          }),
        );
      let attemptId: string | null = null;
      const cancel = () => {
        if (!attemptId) return;
        void command({ action: 'cancel', attemptId }).catch(() => undefined);
        attemptId = null;
      };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        let result = await command({ action: 'start' });
        if (result.phase === 'pending') attemptId = result.attemptId;
        signal.throwIfAborted();
        available();
        if (result.phase === 'pending') {
          await openAuthUrl(result.authorizationUrl);
          signal.throwIfAborted();
          available();
          result = await pollConnection(result, command, signal, {
            deadlineMs: USER_MCP_CONNECTION_DEADLINE_MS,
            available,
          });
        }
        signal.throwIfAborted();
        if (result.phase === 'pending') return 'failed';
        attemptId = null;
        return result.phase;
      } catch {
        return signal.aborted ? 'cancelled' : 'failed';
      } finally {
        signal.removeEventListener('abort', cancel);
        cancel();
      }
    },
    async prepareProvider(provider, onProgress) {
      available();
      await invoke('local_ai_prepare_provider', {
        provider,
        channel: preparationChannel(onProgress),
      });
    },
    async prepareAgent(agentId, onProgress) {
      available();
      if (!AcpAgentIdSchema.safeParse(agentId).success)
        throw nativeError('INVALID_AGENT');
      await invoke('local_ai_prepare_agent', {
        agentId,
        channel: preparationChannel(onProgress),
      });
    },
    async codeProject(workspaceId, input, operationId, signal) {
      available();
      signal?.throwIfAborted();
      const ownerId = principal;
      const identitySignal = identityLifetime.signal;
      const entry = projectWorkspaces.get(workspaceId);
      const request = CodeProjectLocalInputSchema.parse(input);
      // a project request, or a code-link control (sources, a private copy)
      const work = invoke('local_code_project', {
        workspaceId,
        input: request,
        operationId,
      }).catch((error: unknown) => {
        throw error instanceof Error
          ? error
          : new Error(
              typeof error === 'string'
                ? error
                : 'storage-failed: local project request failed',
            );
      });
      // the device has no way to call a request off, so its caller stops waiting
      const result = CodeProjectLocalResultSchema.parse(
        await (signal ? untilAborted(work, signal) : work),
      );
      signal?.throwIfAborted();
      available();
      if (request.action === 'open_preview')
        await openProjectPreview(
          workspaceId,
          request.projectId,
          CodeProjectResultSchema.parse(result),
          ownerId,
          identitySignal,
          entry,
          signal,
        );
      return result;
    },
    async bindPrincipal(principalId) {
      available();
      if (principalId !== principal) {
        identityLifetime.abort();
        webviewPosters?.clear();
        identityLifetime = new AbortController();
        // Retain only explicitly same-owner registrations across reconnects.
        // A detached connection cannot execute any browser request (checked below).
        if (principalId !== null)
          for (const [workspaceId, entry] of browsers) {
            if (entry.principalId !== principalId) {
              entry.lifetime.abort();
              browsers.delete(workspaceId);
            }
          }
        if (principalId !== null)
          for (const [workspaceId, entry] of projectWorkspaces) {
            if (entry.principalId !== principalId) {
              entry.lifetime.abort();
              projectWorkspaces.delete(workspaceId);
            }
          }
        principal = principalId;
      }
      await invoke('local_ai_bind_principal', { principalId });
    },
    async deviceId() {
      available();
      return LocalAiIdSchema.parse(await invoke('local_ai_device_id'));
    },
    async publicKey() {
      available();
      const value = await invoke('local_ai_public_key');
      if (
        typeof value !== 'string' ||
        value.length > 1024 ||
        value.length === 0
      )
        throw nativeError('INVALID_IDENTITY');
      return value;
    },
    async signDeviceChallenge(bytes) {
      available();
      if (bytes.length === 0 || bytes.length > 8192)
        throw nativeError('INVALID_CHALLENGE');
      const value = await invoke('local_ai_sign_challenge', { bytes });
      if (
        typeof value !== 'string' ||
        value.length > 1024 ||
        value.length === 0
      )
        throw nativeError('INVALID_SIGNATURE');
      return value;
    },
    async discover(signal, provider) {
      available();
      signal?.throwIfAborted();
      return AgentModelDiscoverySchema.parse(
        await invoke(
          'local_ai_discover',
          provider === undefined ? undefined : { provider },
        ),
      );
    },
    async agentCatalog(signal) {
      available();
      signal?.throwIfAborted();
      return AgentCatalogSchema.parse(await invoke('local_ai_agent_catalog'));
    },
    async userMcpServers(signal, refresh = false, refreshId) {
      available();
      signal?.throwIfAborted();
      const list = await invoke('local_ai_user_mcp_servers', {
        status: true,
        providerDetails: true,
        refresh,
        ...(refresh && refreshId ? { refreshId } : {}),
      });
      signal?.throwIfAborted();
      return UserMcpServerStatusListSchema.parse(list);
    },
    async userMcpPreferences(change) {
      available();
      return UserMcpPreferencesSchema.parse(
        await invoke(
          'local_ai_user_mcp_preferences',
          change
            ? { change: UserMcpPreferenceChangeSchema.parse(change) }
            : undefined,
        ),
      );
    },
    async *execute(rawAssignment, signal) {
      available();
      signal.throwIfAborted();
      const assignment = LocalAiAssignmentSchema.parse(rawAssignment);
      const trace = {
        assignmentId: assignment.fence.assignmentId,
        operationId:
          assignment.command.kind === 'session.run-turn'
            ? assignment.command.turn.requestId
            : assignment.command.kind === 'agent-turn'
              ? assignment.command.inputId
              : undefined,
      };
      const requestId = crypto.randomUUID();
      const browserTokens = new Set<string>();
      const identitySignal = identityLifetime.signal;
      const projectEntry =
        assignment.command.kind === 'project.execute'
          ? projectWorkspaces.get(assignment.command.workspaceId)
          : undefined;
      // Durable receipts omit publications already acknowledged before a
      // reconnect. The first replayed publication may therefore start after 1.
      let expectedSequence: number | null = null;
      let error: Error | null = null;
      let ended = false;
      let terminalAccepted = false;
      const queue: import('@repo/api-contracts').LocalAiPublication[] = [];
      let wake: (() => void) | null = null;
      const notify = () => {
        wake?.();
        wake = null;
      };
      const receive = (value: unknown) => {
        if (ended) return;
        try {
          const frame = LocalAiHelperEnvelopeSchema.parse(value);
          if (frame.payload.kind === 'browser-request') {
            const request = frame.payload;
            const command = assignment.command;
            if (
              principal === null ||
              assignment.principalId !== principal ||
              frame.requestId !== requestId ||
              frame.sequence !== 0 ||
              command.kind !== 'browser.execute' ||
              !sameFence(request.fence, assignment.fence) ||
              request.workspaceId !== command.workspaceId ||
              request.operationId !== command.operationId ||
              !sameBrowserInput(request.input, command.input) ||
              browserTokens.has(request.requestToken)
            )
              throw nativeError('INVALID_BROWSER_REQUEST');
            browserTokens.add(request.requestToken);
            void (async () => {
              let result: BrowserExecution | null = null;
              let failure: string | null = null;
              try {
                result = await executeBrowserWorkspace(
                  request.workspaceId,
                  assignment.principalId,
                  request.input,
                  request.operationId,
                  AbortSignal.any([signal, identitySignal]),
                );
              } catch (cause) {
                failure =
                  cause instanceof Error
                    ? cause.message.slice(0, 2000)
                    : 'browser-failed: browser request failed';
              }
              if (!ended && !disposed && !identitySignal.aborted)
                await invoke('local_ai_browser_response', {
                  requestToken: request.requestToken,
                  result: failure ? null : result,
                  error: failure,
                });
            })().catch((cause) => {
              error =
                cause instanceof Error
                  ? cause
                  : nativeError('BROWSER_RESPONSE_FAILED');
              ended = true;
              notify();
            });
            return;
          }
          if (frame.requestId !== requestId) throw nativeError('FRAME_ORDER');
          if (frame.payload.kind === 'error') {
            if (frame.sequence !== 0) throw nativeError('FRAME_ORDER');
            throw nativeError(frame.payload.code);
          }
          if (
            !Number.isSafeInteger(frame.sequence) ||
            frame.sequence < 1 ||
            (expectedSequence !== null && frame.sequence !== expectedSequence)
          )
            throw nativeError('FRAME_ORDER');
          if (
            frame.payload.kind !== 'publication' ||
            frame.payload.publication.sequence !== frame.sequence ||
            !sameFence(frame.payload.publication.fence, assignment.fence)
          )
            throw nativeError('INVALID_PUBLICATION');
          expectedSequence = frame.sequence + 1;
          traceAgentTransport('webview.publication-received', {
            ...trace,
            sequence: frame.sequence,
            queueDepth: queue.length,
          });
          queue.push(frame.payload.publication);
          if (frame.payload.publication.event.kind === 'completed')
            ended = true;
        } catch (cause) {
          error = cause instanceof Error ? cause : nativeError('INVALID_FRAME');
          ended = true;
        }
        notify();
      };
      const nativeChannel = channel(receive);
      const cancel = () => {
        // Retiring a connection must release its local reader even when the
        // helper cannot answer the cancellation request or send a terminal frame.
        notify();
        void invoke('local_ai_cancel', { fence: assignment.fence }).catch(
          () => undefined,
        );
      };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        traceAgentTransport('webview.native-execute-dispatched', trace);
        await invoke('local_ai_execute', {
          assignment,
          requestId,
          channel: nativeChannel,
        });
        while (true) {
          signal.throwIfAborted();
          while (queue.length) {
            signal.throwIfAborted();
            const publication = queue.shift()!;
            if (
              assignment.command.kind === 'project.execute' &&
              assignment.command.input.action === 'open_preview' &&
              publication.event.kind === 'project-result'
            )
              await openProjectPreview(
                assignment.command.workspaceId,
                assignment.command.input.projectId,
                publication.event.result,
                assignment.principalId,
                identitySignal,
                projectEntry,
                signal,
              ).catch(() => {
                // Local navigation cannot suppress the helper's durable receipt.
                signal.throwIfAborted();
              });
            yield publication;
            // Resuming the reader confirms the consumer finished publication/ACK.
            // Merely receiving a terminal frame cannot release the helper's waiter.
            if (publication.event.kind === 'completed') terminalAccepted = true;
          }
          signal.throwIfAborted();
          if (error) throw error;
          if (ended) return;
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      } finally {
        signal.removeEventListener('abort', cancel);
        if (!terminalAccepted || error !== null) cancel();
      }
    },
    async acknowledge(fence, sequence) {
      available();
      if (!Number.isSafeInteger(sequence) || sequence < 0)
        throw nativeError('INVALID_SEQUENCE');
      await invoke('local_ai_acknowledge', { fence, sequence });
    },
    async status(fence) {
      available();
      const value = await invoke('local_ai_status', { fence });
      return LocalAiAssignmentStatusSchema.nullable().parse(value);
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      identityLifetime.abort();
      webviewPosters?.dispose();
      for (const entry of browsers.values()) entry.lifetime.abort();
      browsers.clear();
      for (const entry of projectWorkspaces.values()) entry.lifetime.abort();
      projectWorkspaces.clear();
      await invoke('local_ai_dispose');
    },
  };
}
