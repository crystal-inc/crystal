import {
  createContext,
  use,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import type {
  PluginInstallConfirmation,
  PluginVm,
} from '@crystal/plugin-runtime';
import { createPluginVm } from '../../core/createPluginVm';
import { openPlugin } from '../../core/openPlugin';
import { createPluginBackend } from '../../core/pluginBackend';
import { createPluginRpcDispatcher } from '../../core/rpcDispatcher';
import { usePluginHost } from '../../core/hooks/usePluginHost';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWorkspaceSurface } from '@/features/editor/core/workspace/useWorkspaceSurface';
import type { PluginHostIssue } from '../../core/pluginHostStore';
import {
  PluginRegistry,
  type InstalledPluginEntry,
  type PluginRegistryError,
  type PluginRegistryResult,
} from '../../plugins/registry';

interface State {
  readonly catalogStatus: 'loading' | 'ready' | 'error';
  readonly plugins: readonly InstalledPluginEntry[];
  readonly runtime: ReturnType<typeof usePluginHost>['runtime'];
  readonly pendingInstall: PluginInstallConfirmation | null;
  readonly issue: PluginHostIssue | null;
  readonly ui: ReturnType<typeof usePluginHost>['ui'];
}

interface Actions {
  readonly run: (entry: InstalledPluginEntry) => void;
  readonly close: () => void;
  readonly remove: (entry: InstalledPluginEntry) => void;
  readonly revokeAll: (entry: InstalledPluginEntry) => void;
  readonly installLocal: (file: File) => void;
  readonly installHttps: (sourceUrl: string) => void;
  readonly answerInstallConfirmation: (accepted: boolean) => void;
  readonly clearIssue: () => void;
}

interface Meta {
  readonly isRunning: (id: string) => boolean;
}

interface PluginPanelValue {
  readonly state: State;
  readonly actions: Actions;
  readonly meta: Meta;
}

const PluginPanelContext = createContext<PluginPanelValue | null>(null);

export function usePluginPanel(): PluginPanelValue {
  const context = use(PluginPanelContext);
  if (!context)
    throw new Error(
      'PluginPanel.* components must be used within <PluginPanel.Provider>',
    );
  return context;
}

function registryIssue(
  kind: PluginHostIssue['kind'],
  error: PluginRegistryError,
): PluginHostIssue {
  return { kind, message: `Plugin ${kind} failed (${error.kind}).` };
}

export function PluginPanelProvider({
  children,
  registry: providedRegistry,
  vm: providedVm,
}: {
  readonly children: ReactNode;
  readonly registry?: PluginRegistry;
  readonly vm?: PluginVm;
}) {
  const registryRef = useRef<PluginRegistry | null>(null);
  registryRef.current ??= providedRegistry ?? new PluginRegistry();
  const registry = registryRef.current;
  const doc = useWorkspaceDoc();
  const surface = useWorkspaceSurface();
  const vmRef = useRef<PluginVm | null>(null);
  vmRef.current ??= providedVm ?? createPluginVm();
  const vm = vmRef.current;
  const runtimeHandleRef = useRef<{ close: () => Promise<void> } | null>(null);
  const pendingLaunchRef = useRef<Promise<void> | null>(null);
  const activeLaunchRef = useRef<symbol | null>(null);
  const confirmationRef = useRef<((accepted: boolean) => void) | null>(null);
  const {
    catalogStatus,
    installedPlugins,
    runtime,
    pendingInstall,
    issue,
    ui,
    setCatalog,
    setCatalogError,
    setRuntime,
    setPendingInstall,
    setIssue,
    clearUi,
  } = usePluginHost();

  const refresh = useCallback(async (): Promise<void> => {
    const result = await registry.list();
    if (result.ok) setCatalog(result.value);
    else setCatalogError(registryIssue('catalog', result.error));
  }, [registry, setCatalog, setCatalogError]);

  const confirm = useCallback(
    (request: PluginInstallConfirmation): Promise<boolean> =>
      new Promise((resolve) => {
        confirmationRef.current?.(false);
        confirmationRef.current = resolve;
        setPendingInstall(request);
      }),
    [setPendingInstall],
  );

  const answerInstallConfirmation = useCallback(
    (accepted: boolean): void => {
      const resolve = confirmationRef.current;
      confirmationRef.current = null;
      setPendingInstall(null);
      resolve?.(accepted);
    },
    [setPendingInstall],
  );

  const finishMutation = useCallback(
    async (
      kind: 'install' | 'remove' | 'permissions',
      result: PluginRegistryResult<unknown>,
    ): Promise<void> => {
      if (!result.ok) {
        setIssue(registryIssue(kind, result.error));
        return;
      }
      setIssue(null);
      await refresh();
    },
    [refresh, setIssue],
  );

  const installLocal = useCallback(
    (file: File): void => {
      setIssue(null);
      void file
        .arrayBuffer()
        .then((buffer) =>
          registry.installLocal(file.name, new Uint8Array(buffer), confirm),
        )
        .then((result) => finishMutation('install', result))
        .catch(() =>
          setIssue({
            kind: 'install',
            message: 'Plugin install failed (FileReadFailed).',
          }),
        );
    },
    [confirm, finishMutation, registry, setIssue],
  );

  const installHttps = useCallback(
    (sourceUrl: string): void => {
      setIssue(null);
      void registry
        .installHttps(sourceUrl, confirm)
        .then((result) => finishMutation('install', result));
    },
    [confirm, finishMutation, registry, setIssue],
  );

  const remove = useCallback(
    (entry: InstalledPluginEntry): void => {
      setIssue(null);
      void registry
        .remove(entry)
        .then((result) => finishMutation('remove', result));
    },
    [finishMutation, registry, setIssue],
  );

  const stopRuntime = useCallback(async (): Promise<void> => {
    const handle = runtimeHandleRef.current;
    const pendingLaunch = pendingLaunchRef.current;
    runtimeHandleRef.current = null;
    if (handle) {
      const closeToken = Symbol('plugin-close');
      activeLaunchRef.current = closeToken;
      setRuntime(
        runtime ? { pluginId: runtime.pluginId, state: 'stopping' } : null,
      );
      await handle.close().finally(() => {
        if (activeLaunchRef.current === closeToken) {
          activeLaunchRef.current = null;
          setRuntime(null);
        }
      });
    } else {
      activeLaunchRef.current = null;
      setRuntime(null);
    }
    await pendingLaunch;
    clearUi();
  }, [clearUi, runtime, setRuntime]);

  const close = useCallback((): void => {
    void stopRuntime().catch(() => {
      setIssue({
        kind: 'runtime',
        message: 'Plugin runtime could not be stopped safely.',
      });
    });
  }, [setIssue, stopRuntime]);

  const revokeAll = useCallback(
    (entry: InstalledPluginEntry): void => {
      setIssue(null);
      void stopRuntime()
        .then(() =>
          registry.updateGrants(entry, { permissions: [], networkOrigins: [] }),
        )
        .then((result) => finishMutation('permissions', result))
        .catch(() => {
          setIssue({
            kind: 'runtime',
            message:
              'Plugin access was not revoked because its runtime did not stop.',
          });
        });
    },
    [finishMutation, registry, setIssue, stopRuntime],
  );

  const run = useCallback(
    (entry: InstalledPluginEntry): void => {
      const launch = Symbol(entry.id);
      const stopped = stopRuntime();
      activeLaunchRef.current = launch;
      setIssue(null);
      void stopped
        .then(() => {
          if (activeLaunchRef.current !== launch) return;
          setRuntime({ pluginId: entry.id, state: 'starting' });
          const pendingLaunch = openPlugin(entry.id, registry, {
            vm,
            createDispatch: (artifact, signal) =>
              createPluginRpcDispatcher({
                backend: createPluginBackend(surface, {
                  pluginId: artifact.pluginId,
                  doc,
                  signal,
                }),
                artifact,
                signal,
              }),
          })
            .then(async (result) => {
              if (activeLaunchRef.current !== launch) {
                if (result.ok) await result.close();
                return;
              }
              if (result.ok) {
                runtimeHandleRef.current = result;
                setRuntime({ pluginId: entry.id, state: 'running' });
                void result.closed.then((exit) => {
                  if (
                    activeLaunchRef.current !== launch ||
                    runtimeHandleRef.current !== result
                  )
                    return;
                  runtimeHandleRef.current = null;
                  activeLaunchRef.current = null;
                  if (exit.kind === 'crashed') {
                    setRuntime({ pluginId: entry.id, state: 'crashed' });
                    setIssue({
                      kind: 'runtime',
                      message: 'Plugin runtime crashed inside the sandbox.',
                    });
                  } else {
                    setRuntime(null);
                  }
                });
                return;
              }
              setRuntime({ pluginId: entry.id, state: 'failed' });
              setIssue({
                kind:
                  result.error.kind === 'RuntimeUnavailable'
                    ? 'unavailable'
                    : 'runtime',
                message:
                  result.error.kind === 'RuntimeUnavailable'
                    ? 'Plugin runtime is unavailable in this environment.'
                    : `Plugin runtime failed (${result.error.kind}).`,
              });
            })
            .finally(() => {
              if (pendingLaunchRef.current === pendingLaunch)
                pendingLaunchRef.current = null;
            });
          pendingLaunchRef.current = pendingLaunch;
        })
        .catch(() => {
          if (activeLaunchRef.current !== launch) return;
          activeLaunchRef.current = null;
          setRuntime({ pluginId: entry.id, state: 'failed' });
          setIssue({
            kind: 'runtime',
            message: 'Plugin runtime could not be replaced safely.',
          });
        });
    },
    [doc, registry, setIssue, setRuntime, stopRuntime, surface, vm],
  );

  useMountEffect(() => {
    void refresh();
    return () => {
      runtimeHandleRef.current?.close();
      runtimeHandleRef.current = null;
      pendingLaunchRef.current = null;
      activeLaunchRef.current = null;
      confirmationRef.current?.(false);
      confirmationRef.current = null;
    };
  });

  const value = useMemo<PluginPanelValue>(
    () => ({
      state: {
        catalogStatus,
        plugins: installedPlugins,
        runtime,
        pendingInstall,
        issue,
        ui,
      },
      actions: {
        run,
        close,
        remove,
        revokeAll,
        installLocal,
        installHttps,
        answerInstallConfirmation,
        clearIssue: () => setIssue(null),
      },
      meta: {
        isRunning: (id) =>
          runtime?.pluginId === id &&
          ['starting', 'running', 'stopping'].includes(runtime.state),
      },
    }),
    [
      answerInstallConfirmation,
      catalogStatus,
      close,
      installHttps,
      installLocal,
      installedPlugins,
      issue,
      pendingInstall,
      remove,
      revokeAll,
      run,
      runtime,
      setIssue,
      ui,
    ],
  );

  return <PluginPanelContext value={value}>{children}</PluginPanelContext>;
}
