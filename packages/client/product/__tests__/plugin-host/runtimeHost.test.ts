import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  bindWorkspaceEditAuthority,
  createWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import { describe, expect, it, vi } from 'vitest';
import {
  PLUGIN_CATALOG_VERSION,
  RPC_PROTOCOL,
  RPC_PROTOCOL_VERSION,
  decodeRpcEnvelope,
  encodeRpcEnvelope,
  type InstalledPluginArtifact,
  type JsonValue,
  type PluginArtifactStore,
  type PluginInstallation,
  type PluginVm,
} from '@crystal/plugin-runtime';
import { createPluginRpcBridge } from '@/features/plugin-host/core/bridge';
import { openPlugin } from '@/features/plugin-host/core/openPlugin';

const artifact = (
  permissions: readonly string[] = ['document.read'],
): InstalledPluginArtifact => ({
  catalogVersion: PLUGIN_CATALOG_VERSION,
  pluginId: 'plugin.test',
  version: '1.0.0',
  digest: 'a'.repeat(64),
  manifest: {
    manifestVersion: 1,
    id: 'plugin.test',
    name: 'Test',
    version: '1.0.0',
    dialect: 'universal',
    main: { path: 'main.js' },
    permissions: permissions as never,
  },
  packageBytes: Uint8Array.of(1),
  provenance: { kind: 'local-file', fileName: 'test.crystal-plugin' },
  trust: { status: 'Unverified' },
});

function storeWith(
  value: InstalledPluginArtifact | undefined,
): PluginArtifactStore {
  const installation: PluginInstallation | undefined = value
    ? {
        artifact: value,
        grants: {
          pluginId: value.pluginId,
          artifactDigest: value.digest,
          permissions: value.manifest.permissions,
          networkOrigins: value.manifest.network?.allowedOrigins ?? [],
        },
      }
    : undefined;
  return {
    getActive: vi.fn<PluginArtifactStore['getActive']>(async () => ({
      ok: true,
      value: installation,
    })),
    listActive: vi.fn<PluginArtifactStore['listActive']>(async () => ({
      ok: true,
      value: installation ? [installation] : [],
    })),
    activate: vi.fn<PluginArtifactStore['activate']>(async () => ({
      ok: true,
      value: undefined,
    })),
    updateGrants: vi.fn<PluginArtifactStore['updateGrants']>(async () => ({
      ok: true,
      value: undefined,
    })),
    remove: vi.fn<PluginArtifactStore['remove']>(async () => ({
      ok: true,
      value: undefined,
    })),
  };
}

describe('web plugin runtime contract', () => {
  it('starts only the injected sandbox VM over an active immutable artifact and closes exactly once', async () => {
    const stop = vi.fn(async () => undefined);
    const vm: PluginVm = {
      start: vi.fn<PluginVm['start']>(async (input) => ({
        sessionId: input.sessionId,
        closed: new Promise(() => {}),
        post: vi.fn(async () => undefined),
        stop,
      })),
    };
    const opened = await openPlugin('plugin.test', storeWith(artifact()), {
      vm,
      createDispatch: () => vi.fn(async () => null),
    });
    expect(opened.ok).toBe(true);
    if (opened.ok) {
      await opened.close();
      await opened.close();
    }
    expect(vm.start).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();

    await expect(openPlugin('missing', storeWith(undefined))).resolves.toEqual({
      ok: false,
      error: { kind: 'PluginNotInstalled', pluginId: 'missing' },
    });
  });

  it('decodes, authorizes, dispatches, and emits one versioned terminal envelope', async () => {
    const sent: Uint8Array[] = [];
    const dispatch = vi.fn(async (_method: string, params: JsonValue) => ({
      echoed: params,
    }));
    const bridge = createPluginRpcBridge({
      sessionId: 'session_1',
      artifact: artifact(),
      grantedPermissions: ['document.read'],
      dispatch,
      send: async (bytes) => {
        sent.push(bytes);
      },
    });
    const encoded = encodeRpcEnvelope({
      protocol: RPC_PROTOCOL,
      version: RPC_PROTOCOL_VERSION,
      kind: 'request',
      sessionId: 'session_1',
      requestId: 'request_1',
      method: 'document.read',
      params: { handle: 'node_1' },
    });
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;

    expect(await bridge.receive(encoded.bytes)).toEqual({
      ok: true,
      effect: 'terminal-sent',
    });
    expect(dispatch).toHaveBeenCalledWith('document.read', {
      handle: 'node_1',
    });
    expect(sent).toHaveLength(1);
    expect(decodeRpcEnvelope(sent[0]!)).toMatchObject({
      ok: true,
      envelope: {
        kind: 'terminal',
        requestId: 'request_1',
        terminal: { status: 'success' },
      },
    });
    expect(await bridge.receive(encoded.bytes)).toMatchObject({
      ok: false,
      error: { kind: 'DuplicateRequestId' },
    });
    expect(sent).toHaveLength(1);
  });

  it('fails closed before dispatch when permission was not granted', async () => {
    const sent: Uint8Array[] = [];
    const dispatch = vi.fn();
    const bridge = createPluginRpcBridge({
      sessionId: 'session_1',
      artifact: artifact(),
      grantedPermissions: [],
      dispatch,
      send: async (bytes) => {
        sent.push(bytes);
      },
    });
    const encoded = encodeRpcEnvelope({
      protocol: RPC_PROTOCOL,
      version: RPC_PROTOCOL_VERSION,
      kind: 'request',
      sessionId: 'session_1',
      requestId: 'request_1',
      method: 'document.read',
      params: null,
    });
    if (!encoded.ok) throw new Error('fixture failed');

    expect(await bridge.receive(encoded.bytes)).toEqual({
      ok: true,
      effect: 'terminal-sent',
    });
    expect(dispatch).not.toHaveBeenCalled();
    expect(decodeRpcEnvelope(sent[0]!)).toMatchObject({
      ok: true,
      envelope: {
        terminal: { status: 'error', error: { kind: 'PermissionDenied' } },
      },
    });
  });
});

it('refuses a granted plugin write after resource edit is revoked without rebinding to the next editor', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'plugin-authority' });
  const authority = createWorkspaceEditAuthority({
    capabilities: { canView: true, canEdit: true },
    authorizationVersion: 'original',
  });
  bindWorkspaceEditAuthority(doc, authority);
  setCurrentDoc(doc);
  const dispatch = vi.fn(async () => null);
  const sent: Uint8Array[] = [];
  const bridge = createPluginRpcBridge({
    sessionId: 'plugin-session',
    artifact: artifact(['document.write']),
    grantedPermissions: ['document.write'],
    dispatch,
    send: async (bytes) => {
      sent.push(bytes);
    },
  });
  authority.update({
    capabilities: { canView: true, canEdit: false },
    authorizationVersion: 'changed',
  });
  setCurrentDoc(null);
  const request = encodeRpcEnvelope({
    protocol: RPC_PROTOCOL,
    version: RPC_PROTOCOL_VERSION,
    kind: 'request',
    sessionId: 'plugin-session',
    requestId: 'write',
    method: 'workspace.applyOperations',
    params: { operations: [{ kind: 'remove', id: 'node' }] },
  });
  try {
    if (!request.ok) throw new Error('Invalid fixture request');
    await bridge.receive(request.bytes);
    expect(dispatch).not.toHaveBeenCalled();
    expect(decodeRpcEnvelope(sent[0]!)).toMatchObject({
      ok: true,
      envelope: {
        terminal: { status: 'error', error: { kind: 'PermissionDenied' } },
      },
    });
  } finally {
    await doc.destroy();
  }
});
