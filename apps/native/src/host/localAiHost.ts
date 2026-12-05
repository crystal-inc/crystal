import { traceAgentTransport } from '@repo/shared';
import {
  LocalAiHelperEnvelopeSchema,
  ProviderConnectionRequestSchema,
  ProviderConnectionResultSchema,
} from '@repo/api-contracts/local-ai/helper';
import {
  LocalFilePreviewSchema,
  LocalFileRequestSchema,
  AgentModelDiscoverySchema,
  BROWSER_PLACE_ON_CANVAS_TIMEOUT_MS,
  BrowserExecutionSchema,
  BrowserWorkspaceInputSchema,
  type BrowserExecute,
  type BrowserExecution,
  type BrowserWorkspaceInspect,
  type BrowserWorkspaceInput,
  type CodeProject,
  type CodeProjectResult,
  type LocalAiAssignmentFence,
  CodeProjectLocalInputSchema,
  CodeProjectResultSchema,
  CodeProjectLocalResultSchema,
  LocalAiAssignmentSchema,
  LocalAiAssignmentStatusSchema,
  LocalAiIdSchema,
} from '@repo/api-contracts';
import type {
  LocalAiHost,
  LocalAiSetupState,
  ProviderPreparationProgress,
} from '@repo/product/platform';
import { z } from 'zod';

import { convertFileSrc } from '@tauri-apps/api/core';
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

/** IPC serialization may reorder fields; compare the validated command values. */
function sameBrowserInput(
  left: BrowserWorkspaceInput,
  right: BrowserWorkspaceInput,
): boolean {
  if (left.action !== right.action) return false;
  if (left.action === 'inspect' && right.action === 'inspect')
    return left.url === right.url;
  if (left.action === 'screenshot_url' && right.action === 'screenshot_url')
    return (
      left.url === right.url &&
      left.viewport?.width === right.viewport?.width &&
      left.viewport?.height === right.viewport?.height
    );
  if (left.action === 'open' && right.action === 'open')
    return (
      left.url === right.url &&
      left.viewId === right.viewId &&
      left.placement === right.placement
    );
  if (left.action === 'list') return true;
  if (left.action === 'screenshot' && right.action === 'screenshot') {
    const sameViewport =
      left.viewport === right.viewport ||
      (typeof left.viewport === 'object' &&
        typeof right.viewport === 'object' &&
        left.viewport.width === right.viewport.width &&
        left.viewport.height === right.viewport.height);
    const sameTarget =
      left.target === right.target ||
      (typeof left.target === 'object' &&
        typeof right.target === 'object' &&
        left.target.selector === right.target.selector);
    return left.viewId === right.viewId && sameViewport && sameTarget;
  }
  return 'viewId' in left && 'viewId' in right && left.viewId === right.viewId;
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
): LocalAiHost {
  let disposed = false;
  let principal: string | null = null;
  let principalBinding = Promise.resolve();
  let projectScopeBindings = Promise.resolve();
  let identityLifetime = new AbortController();
  const browsers = new Map<
    string,
    {
      principalId: string;
      execute: BrowserExecute;
      inspect?: BrowserWorkspaceInspect;
      lifetime: AbortController;
    }
  >();
  const projectWorkspaces = new Map<string, CodeProjectWorkspace>();
  const projectListeners = new Set<(ownerId: string) => void>();
  const projectChanged = (ownerId: string | null) => {
    if (disposed || ownerId === null || principal !== ownerId) return;
    for (const listener of projectListeners) listener(ownerId);
  };
  const available = () => {
    if (disposed) throw nativeError('DISPOSED');
  };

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
    input: BrowserWorkspaceInput,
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
    const checked = BrowserWorkspaceInputSchema.parse(input);
    if (checked.action === 'import_views')
      throw new Error(
        'workspace-unavailable: import views in the design editor',
      );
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
    const work =
      checked.action === 'inspect'
        ? entry.inspect?.(checked.url, operationId, active)
        : entry.execute(checked, operationId, active);
    if (!work)
      throw new Error(
        'capture-unavailable: the workspace cannot inspect previews',
      );
    const result = await untilAborted(work, active);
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

  const host: LocalAiHost = {
    executeBrowserWorkspace,
    async bindCodeProjectScope(documentId, ownerId, binding, signal) {
      available();
      const identitySignal = identityLifetime.signal;
      if (ownerId !== principal) throw nativeError('UNAUTHORIZED');
      const registration = projectScopeBindings.then(async () => {
        await principalBinding;
        signal.throwIfAborted();
        identitySignal.throwIfAborted();
        const result = await host.codeProject!(
          documentId,
          { action: 'bind_scope', ownerId, ...binding },
          crypto.randomUUID(),
          signal,
        );
        if (!('scopeBound' in result))
          throw nativeError('INVALID_PROJECT_RESULT');
      });
      projectScopeBindings = registration.catch(() => undefined);
      return registration;
    },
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
      if (!preview) return null;
      if (preview.file.mediaType === 'inode/directory') return preview.file;
      if (!preview.token) throw nativeError('INVALID_FILE');
      return preview
        ? {
            ...preview.file,
            canOpenExternally: preview.canOpenExternally,
            previewUrl: `${convertFileSrc(preview.token, 'crystal-file')}?mtime=${preview.file.modifiedAt}`,
            ...(preview.file.mediaType.startsWith('video/')
              ? {
                  posterUrl: `${convertFileSrc(preview.token, 'crystal-file')}/poster?mtime=${preview.file.modifiedAt}`,
                }
              : {}),
          }
        : null;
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
    registerBrowserWorkspace(workspaceId, principalId, execute, inspect) {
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
        inspect,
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
        const deadline = Date.now() + 5 * 60_000;
        while (result.phase === 'pending') {
          await new Promise<void>((resolve, reject) => {
            const stop = () => {
              clearTimeout(timer);
              signal.removeEventListener('abort', stop);
              reject(nativeError('AUTH_CANCELLED'));
            };
            const timer = setTimeout(() => {
              signal.removeEventListener('abort', stop);
              resolve();
            }, 1000);
            signal.addEventListener('abort', stop, { once: true });
            if (signal.aborted) stop();
          });
          signal.throwIfAborted();
          available();
          if (Date.now() >= deadline) throw nativeError('AUTH_TIMEOUT');
          result = await command({
            action: 'status',
            attemptId: result.attemptId,
          });
        }
        signal.throwIfAborted();
        return result;
      } finally {
        signal.removeEventListener('abort', cancel);
        cancel();
      }
    },
    async prepareProvider(provider, onProgress) {
      available();
      const events = channel((value) => {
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
          progress.phase !== 'verifying' &&
          progress.phase !== 'ready'
        ) {
          throw nativeError('INVALID_PROGRESS');
        }
        if (!disposed) onProgress(progress);
      });
      await invoke('local_ai_prepare_provider', { provider, channel: events });
    },
    onCodeProjectsChanged(listener) {
      available();
      projectListeners.add(listener);
      return () => {
        projectListeners.delete(listener);
      };
    },
    async codeProject(workspaceId, input, operationId, signal, expectedScope) {
      available();
      signal?.throwIfAborted();
      const ownerId = principal;
      const identitySignal = identityLifetime.signal;
      const entry = projectWorkspaces.get(workspaceId);
      const request = CodeProjectLocalInputSchema.parse(input);
      const result = CodeProjectLocalResultSchema.parse(
        await invoke('local_code_project', {
          workspaceId,
          input: request,
          operationId,
          ...(expectedScope && { expectedScope }),
        }).catch((error: unknown) => {
          throw error instanceof Error
            ? error
            : new Error(
                typeof error === 'string'
                  ? error
                  : 'storage-failed: local project request failed',
              );
        }),
      );
      identitySignal.throwIfAborted();
      available();
      // A successful mutation may have committed even if its caller stopped waiting.
      // Retire the catalogue before rejecting that caller's cancelled result.
      if (
        ((request.action === 'create' ||
          request.action === 'attach' ||
          request.action === 'connect_folder' ||
          request.action === 'set_main' ||
          request.action === 'refresh_repository') &&
          'project' in result) ||
        (request.action === 'detach' && 'projects' in result) ||
        (request.action === 'reserve' &&
          'reservation' in result &&
          result.reservation.project !== null) ||
        (request.action === 'release' &&
          'released' in result &&
          result.released)
      )
        projectChanged(ownerId);
      signal?.throwIfAborted();
      if (request.action === 'open_preview' && request.show !== false)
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
      principalBinding = invoke('local_ai_bind_principal', {
        principalId,
      }).then(() => undefined);
      await principalBinding;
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
              assignment.command.input.show !== false &&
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
            if (
              !signal.aborted &&
              !identitySignal.aborted &&
              assignment.command.kind === 'project.execute' &&
              (assignment.command.input.action === 'create' ||
                assignment.command.input.action === 'attach' ||
                assignment.command.input.action === 'refresh_repository') &&
              publication.event.kind === 'project-result' &&
              'project' in publication.event.result
            )
              projectChanged(assignment.principalId);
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
      for (const entry of browsers.values()) entry.lifetime.abort();
      browsers.clear();
      for (const entry of projectWorkspaces.values()) entry.lifetime.abort();
      projectWorkspaces.clear();
      projectListeners.clear();
      await invoke('local_ai_dispose');
    },
  };
  return host;
}
