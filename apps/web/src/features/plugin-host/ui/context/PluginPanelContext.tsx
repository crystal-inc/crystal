/* eslint-disable react-refresh/only-export-components */
import { createContext, use, useCallback, useMemo, useRef, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { QuickJsWorkerVm, type PluginInstallConfirmation } from '@glaze/plugin-runtime';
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
  if (!context) throw new Error('PluginPanel.* components must be used within <PluginPanel.Provider>');
  return context;
}

function registryIssue(kind: PluginHostIssue['kind'], error: PluginRegistryError): PluginHostIssue {
  return { kind, message: `Plugin ${kind} failed (${error.kind}).` };
}

export function PluginPanelProvider({
  children,
  registry: providedRegistry,
}: {
  readonly children: ReactNode;
  readonly registry?: PluginRegistry;
}) {
  const registryRef = useRef<PluginRegistry | null>(null);
  registryRef.current ??= providedRegistry ?? new PluginRegistry();
  const registry = registryRef.current;
  const doc = useWorkspaceDoc();
  const surface = useWorkspaceSurface();
  const vmRef = useRef<QuickJsWorkerVm | null>(null);
  vmRef.current ??= new QuickJsWorkerVm();
  const vm = vmRef.current;
  const runtimeHandleRef = useRef<{ close: () => Promise<void> } | null>(null);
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
    async (kind: 'install' | 'remove', result: PluginRegistryResult<unknown>): Promise<void> => {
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
        .then((buffer) => registry.installLocal(file.name, new Uint8Array(buffer), confirm))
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
      void registry.installHttps(sourceUrl, confirm).then((result) => finishMutation('install', result));
    },
    [confirm, finishMutation, registry, setIssue],
  );

  const remove = useCallback(
    (entry: InstalledPluginEntry): void => {
      setIssue(null);
      void registry.remove(entry).then((result) => finishMutation('remove', result));
    },
    [finishMutation, registry, setIssue],
  );

  const close = useCallback((): void => {
    const handle = runtimeHandleRef.current;
    runtimeHandleRef.current = null;
    if (handle) {
      const closeToken = Symbol('plugin-close');
      activeLaunchRef.current = closeToken;
      setRuntime(runtime ? { pluginId: runtime.pluginId, state: 'stopping' } : null);
      void handle.close().finally(() => {
        if (activeLaunchRef.current === closeToken) {
          activeLaunchRef.current = null;
          setRuntime(null);
        }
      });
    } else {
      activeLaunchRef.current = null;
      setRuntime(null);
    }
    clearUi();
  }, [clearUi, runtime, setRuntime]);

  const run = useCallback(
    (entry: InstalledPluginEntry): void => {
      close();
      const launch = Symbol(entry.id);
      activeLaunchRef.current = launch;
      setIssue(null);
      setRuntime({ pluginId: entry.id, state: 'starting' });
      void openPlugin(entry.id, registry, {
        vm,
        resolveGrants: (artifact) => ({
          permissions: artifact.manifest.permissions,
          networkOrigins: artifact.manifest.network?.allowedOrigins,
        }),
        createDispatch: (artifact, signal) =>
          createPluginRpcDispatcher(
            createPluginBackend(surface, {
              pluginId: artifact.pluginId,
              doc,
              signal,
            }),
          ),
      }).then((result) => {
        if (activeLaunchRef.current !== launch) {
          if (result.ok) void result.close();
          return;
        }
        if (result.ok) {
          runtimeHandleRef.current = result;
          setRuntime({ pluginId: entry.id, state: 'running' });
          void result.closed.then((exit) => {
            if (activeLaunchRef.current !== launch || runtimeHandleRef.current !== result) return;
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
          kind: 'runtime',
          message:
            result.error.kind === 'RuntimeUnavailable'
              ? 'Plugin runtime is unavailable in this environment.'
              : `Plugin runtime failed (${result.error.kind}).`,
        });
      });
    },
    [close, doc, registry, setIssue, setRuntime, surface, vm],
  );

  useMountEffect(() => {
    void refresh();
    return () => {
      runtimeHandleRef.current?.close();
      runtimeHandleRef.current = null;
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
        installLocal,
        installHttps,
        answerInstallConfirmation,
        clearIssue: () => setIssue(null),
      },
      meta: {
        isRunning: (id) => runtime?.pluginId === id && ['starting', 'running', 'stopping'].includes(runtime.state),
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
      run,
      runtime,
      setIssue,
      ui,
    ],
  );

  return <PluginPanelContext value={value}>{children}</PluginPanelContext>;
}
