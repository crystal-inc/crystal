import {
  CodeProjectLocalResultSchema,
  RepositoryAuthorizationSchema,
  RepositoryConnectionRequestSchema,
  RepositoryConnectionResultSchema,
  RepositoryErrorCodeSchema,
  RepositorySourceSchema,
  RepositoryToolProgressSchema,
  RepositoryToolsStatusSchema,
  type CodeProjectLocalInput,
  type RepositoryConnectionRequest,
  type RepositoryTool,
  type RepositoryToolProgress,
} from '@repo/api-contracts';
import type { RepositoryHost } from '@repo/product/platform';

type Dependencies = {
  invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
  channel(receive: (value: unknown) => void): unknown;
  openAuthUrl(url: string): Promise<void>;
  lifetime(): AbortSignal;
  codeProject(
    workspaceId: string,
    input: CodeProjectLocalInput,
    operationId: string,
    signal: AbortSignal,
  ): Promise<unknown>;
};

function failure(error: unknown): Error {
  const code = RepositoryErrorCodeSchema.safeParse(
    error instanceof Error ? error.message : error,
  );
  return new Error(code.success ? code.data : 'REPOSITORY_TOOL_FAILED');
}

function delay(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      reject(new Error('REPOSITORY_CANCELLED'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, 1000);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
  });
}

/** Native owns all tool paths and credentials; only validated public results cross IPC. */
export function createNativeRepositoryHost(
  dependencies: Dependencies,
): RepositoryHost {
  const { invoke } = dependencies;
  const connection = async (request: RepositoryConnectionRequest) => {
    try {
      return RepositoryConnectionResultSchema.parse(
        await invoke('local_repository_connection', {
          request: RepositoryConnectionRequestSchema.parse(request),
        }),
      );
    } catch (error) {
      throw failure(error);
    }
  };
  const scope = (signal: AbortSignal) => {
    const active = AbortSignal.any([signal, dependencies.lifetime()]);
    active.throwIfAborted();
    return active;
  };
  const prepare = async (
    tool: RepositoryTool,
    onProgress: (progress: RepositoryToolProgress) => void,
    signal: AbortSignal,
  ) => {
    signal.throwIfAborted();
    const operationId = crypto.randomUUID();
    const cancel = () => {
      void invoke('repository_tools_cancel', { operationId }).catch(
        () => undefined,
      );
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      await invoke('repository_tools_prepare', {
        tool,
        operationId,
        channel: dependencies.channel((value) => {
          const progress = RepositoryToolProgressSchema.parse(value);
          if (
            progress.tool !== tool ||
            (progress.phase === 'downloading' &&
              progress.receivedBytes > progress.totalBytes)
          )
            throw new Error('REPOSITORY_TOOL_FAILED');
          if (!signal.aborted) onProgress(progress);
        }),
      });
      signal.throwIfAborted();
    } catch (error) {
      if (signal.aborted) throw new Error('REPOSITORY_CANCELLED');
      throw failure(error);
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  };
  return {
    async status(signal) {
      const active = scope(signal);
      const tools = RepositoryToolsStatusSchema.parse(
        await invoke('repository_tools_status').catch((error: unknown) => {
          throw failure(error);
        }),
      );
      active.throwIfAborted();
      if (!tools.github.available) return { tools, account: null };
      const result = await connection({ action: 'status' });
      active.throwIfAborted();
      return {
        tools,
        account: result.status === 'connected' ? result.account : null,
      };
    },
    async connect(callbacks, signal) {
      const active = scope(signal);
      await prepare('github', callbacks.onProgress, active);
      const operationId = crypto.randomUUID();
      const cancel = () => {
        void connection({ action: 'cancel', operationId }).catch(
          () => undefined,
        );
      };
      active.addEventListener('abort', cancel, { once: true });
      try {
        active.throwIfAborted();
        let result = await connection({ action: 'start', operationId });
        active.throwIfAborted();
        const deadline = Date.now() + 15 * 60_000;
        let authorizationShown = false;
        while (result.status === 'pending') {
          const authorization = RepositoryAuthorizationSchema.parse(
            result.authorization,
          );
          if (authorization.id !== operationId)
            throw new Error('REPOSITORY_AUTH_FAILED');
          if (!authorizationShown) {
            callbacks.onAuthorization(authorization);
            active.throwIfAborted();
            await dependencies.openAuthUrl(authorization.verificationUri);
            active.throwIfAborted();
            authorizationShown = true;
          }
          if (Date.now() >= deadline)
            throw new Error('REPOSITORY_AUTH_TIMEOUT');
          await delay(active);
          result = await connection({ action: 'poll', operationId });
          active.throwIfAborted();
        }
        if (result.status !== 'connected')
          throw new Error('REPOSITORY_AUTH_REQUIRED');
        return result.account;
      } catch (error) {
        if (active.aborted) throw new Error('REPOSITORY_CANCELLED');
        throw failure(error);
      } finally {
        active.removeEventListener('abort', cancel);
        cancel();
      }
    },
    async repositories(signal) {
      const active = scope(signal);
      const operationId = crypto.randomUUID();
      const cancel = () => {
        void connection({ action: 'cancel', operationId }).catch(
          () => undefined,
        );
      };
      active.addEventListener('abort', cancel, { once: true });
      try {
        const result = await connection({
          action: 'repositories',
          operationId,
        });
        active.throwIfAborted();
        if (result.status !== 'repositories')
          throw new Error('REPOSITORY_AUTH_REQUIRED');
        return { account: result.account, repositories: result.repositories };
      } catch (error) {
        if (active.aborted) throw new Error('REPOSITORY_CANCELLED');
        throw failure(error);
      } finally {
        active.removeEventListener('abort', cancel);
        if (active.aborted) cancel();
      }
    },
    async clone(workspaceId, input, onProgress, signal, add) {
      const active = scope(signal);
      const source = RepositorySourceSchema.parse(input);
      await prepare('git', onProgress, active);
      const result = CodeProjectLocalResultSchema.parse(
        await dependencies
          .codeProject(
            workspaceId,
            { action: 'clone_source', source, ...(add && { add }) },
            crypto.randomUUID(),
            active,
          )
          .catch((error: unknown) => {
            throw failure(error);
          }),
      );
      active.throwIfAborted();
      if (!('project' in result)) throw new Error('REPOSITORY_CLONE_FAILED');
      return result.project;
    },
  };
}
