import { describe, expect, it } from 'vitest';

import {
  PERMISSION_REGISTRY,
  authorizeRpcRequest,
  permissionsForRpcMethod,
  validatePermissionRegistry,
} from '../../src/permissions/permissionRegistry';
import type { PermissionName } from '../../src/permissions/types';
import { parsePluginManifest } from '../../src/package/manifest';
import { DEFAULT_PLUGIN_PACKAGE_LIMITS } from '../../src/package/types';

const expected: Readonly<
  Record<
    PermissionName,
    { scope: string; prompt: string; methods: readonly string[] }
  >
> = {
  'document.read': {
    scope: 'document',
    prompt: 'install',
    methods: [
      'document.hydrate',
      'document.query',
      'document.read',
      'document.selection',
    ],
  },
  'document.write': {
    scope: 'document',
    prompt: 'install',
    methods: ['workspace.applyOperations'],
  },
  'tokens.read': {
    scope: 'document',
    prompt: 'install',
    methods: ['tokens.read'],
  },
  'tokens.write': {
    scope: 'document',
    prompt: 'install',
    methods: ['workspace.applyOperations'],
  },
  'pluginData.private': {
    scope: 'plugin-document',
    prompt: 'install',
    methods: [
      'pluginData.private.delete',
      'pluginData.private.list',
      'pluginData.private.read',
      'pluginData.private.write',
      'workspace.applyOperations',
    ],
  },
  'pluginData.shared': {
    scope: 'validated-namespace',
    prompt: 'install-prominent',
    methods: [
      'pluginData.shared.delete',
      'pluginData.shared.list',
      'pluginData.shared.read',
      'pluginData.shared.write',
      'workspace.applyOperations',
    ],
  },
  clientStorage: {
    scope: 'plugin-installation',
    prompt: 'install',
    methods: [
      'clientStorage.delete',
      'clientStorage.list',
      'clientStorage.read',
      'clientStorage.write',
    ],
  },
  ui: {
    scope: 'session',
    prompt: 'install',
    methods: ['ui.close', 'ui.message', 'ui.open'],
  },
  network: {
    scope: 'exact-origin',
    prompt: 'install-prominent',
    methods: ['network.request'],
  },
  export: {
    scope: 'document',
    prompt: 'runtime',
    methods: ['export.render', 'export.save'],
  },
  viewport: {
    scope: 'session',
    prompt: 'install',
    methods: ['viewport.read', 'viewport.write'],
  },
  fonts: {
    scope: 'session',
    prompt: 'install',
    methods: ['fonts.list', 'fonts.load'],
  },
  images: { scope: 'document', prompt: 'install', methods: ['images.create'] },
  notifications: {
    scope: 'session',
    prompt: 'install',
    methods: ['notifications.show'],
  },
  events: {
    scope: 'session',
    prompt: 'install',
    methods: ['events.subscribe', 'events.unsubscribe'],
  },
};

describe('permission registry', () => {
  it('is a total immutable registry with explicit owners for every RPC method', () => {
    expect(validatePermissionRegistry()).toEqual({ ok: true });
    expect(Object.keys(PERMISSION_REGISTRY).sort()).toEqual(
      Object.keys(expected).sort(),
    );
    for (const permission of Object.keys(expected) as PermissionName[]) {
      const descriptor = PERMISSION_REGISTRY[permission];
      expect(descriptor).toMatchObject({
        name: permission,
        scope: expected[permission].scope,
        prompt: expected[permission].prompt,
        revocable: true,
        denial: 'PermissionDenied',
      });
      expect(descriptor.rpcMethods).toEqual(expected[permission].methods);
      expect(Object.isFrozen(descriptor)).toBe(true);
      expect(Object.isFrozen(descriptor.rpcMethods)).toBe(true);
      for (const method of descriptor.rpcMethods)
        expect(permissionsForRpcMethod(method)).toContain(permission);
    }
    expect(permissionsForRpcMethod('workspace.applyOperations')).toEqual([
      'document.write',
      'tokens.write',
      'pluginData.private',
      'pluginData.shared',
    ]);
    expect(permissionsForRpcMethod('unknown.method')).toBeUndefined();
  });

  it('requires both manifest declaration and a user grant', () => {
    expect(
      authorizeRpcRequest({
        method: 'document.read',
        declaredPermissions: ['document.read'],
        grantedPermissions: ['document.read'],
      }),
    ).toEqual({ ok: true, permissions: ['document.read'] });
    expect(
      authorizeRpcRequest({
        method: 'document.read',
        declaredPermissions: [],
        grantedPermissions: ['document.read'],
      }),
    ).toMatchObject({
      ok: false,
      error: { kind: 'PermissionDenied', reason: 'NotDeclared' },
    });
    expect(
      authorizeRpcRequest({
        method: 'document.read',
        declaredPermissions: ['document.read'],
        grantedPermissions: [],
      }),
    ).toMatchObject({
      ok: false,
      error: { kind: 'PermissionDenied', reason: 'NotGranted' },
    });
    expect(
      authorizeRpcRequest({
        method: 'future.method',
        declaredPermissions: [],
        grantedPermissions: [],
      }),
    ).toEqual({
      ok: false,
      error: { kind: 'UnknownRpcMethod', method: 'future.method' },
    });
    expect(
      authorizeRpcRequest({
        method: 'document.selection',
        declaredPermissions: ['document.write'],
        grantedPermissions: ['document.write'],
      }),
    ).toEqual({ ok: true, permissions: ['document.write'] });
  });

  it('derives every required permission from one atomic mixed operation batch', () => {
    const params = {
      label: 'Mixed edit',
      operations: [
        { kind: 'set-scalar' },
        { kind: 'create-variable' },
        { kind: 'set-private-plugin-data' },
        { kind: 'set-shared-plugin-data' },
      ],
    };
    const all = [
      'document.write',
      'tokens.write',
      'pluginData.private',
      'pluginData.shared',
    ] as PermissionName[];
    expect(
      authorizeRpcRequest({
        method: 'workspace.applyOperations',
        params,
        declaredPermissions: all,
        grantedPermissions: all,
      }),
    ).toEqual({ ok: true, permissions: all });
    expect(
      authorizeRpcRequest({
        method: 'workspace.applyOperations',
        params,
        declaredPermissions: all,
        grantedPermissions: [
          'document.write',
          'tokens.write',
          'pluginData.private',
        ],
      }),
    ).toMatchObject({
      ok: false,
      error: {
        kind: 'PermissionDenied',
        permission: 'pluginData.shared',
        reason: 'NotGranted',
      },
    });
    expect(
      authorizeRpcRequest({
        method: 'workspace.applyOperations',
        params: { label: 'Bad', operations: [{ kind: 'future-operation' }] },
        declaredPermissions: all,
        grantedPermissions: all,
      }),
    ).toMatchObject({
      ok: false,
      error: { kind: 'InvalidRpcAuthorizationContext' },
    });
  });

  it('matches network authority by exact canonical origin', () => {
    const base = {
      method: 'network.request',
      declaredPermissions: ['network'] as PermissionName[],
      grantedPermissions: ['network'] as PermissionName[],
      declaredNetworkOrigins: ['https://api.example'],
      grantedNetworkOrigins: ['https://api.example'],
    };
    expect(
      authorizeRpcRequest({ ...base, targetOrigin: 'https://api.example' }),
    ).toEqual({
      ok: true,
      permissions: ['network'],
    });
    for (const targetOrigin of [
      'https://sub.api.example',
      'https://api.example.evil.test',
      'http://api.example',
      'https://api.example:444',
      'https://api.example/path',
    ]) {
      expect(authorizeRpcRequest({ ...base, targetOrigin })).toMatchObject({
        ok: false,
        error: { kind: 'PermissionDenied', reason: 'OriginNotAllowed' },
      });
    }
  });

  it('makes unknown permissions and inconsistent network declarations invalid manifests', () => {
    const parse = (permissions: string[], network?: unknown) =>
      parsePluginManifest(
        new TextEncoder().encode(
          JSON.stringify({
            manifestVersion: 1,
            id: 'dev.crystal.example',
            name: 'Example',
            version: '1.0.0',
            dialect: 'universal',
            main: { path: 'main.js' },
            permissions,
            ...(network ? { network } : {}),
          }),
        ),
        DEFAULT_PLUGIN_PACKAGE_LIMITS,
      );
    expect(parse(['future.permission'])).toMatchObject({
      ok: false,
      error: { kind: 'InvalidManifest' },
    });
    expect(
      parse([], { allowedOrigins: ['https://api.example'] }),
    ).toMatchObject({
      ok: false,
      error: { kind: 'InvalidManifest' },
    });
    expect(parse(['network'])).toMatchObject({
      ok: false,
      error: { kind: 'InvalidManifest' },
    });
    expect(
      parse(['network'], { allowedOrigins: ['https://api.example'] }).ok,
    ).toBe(true);
  });
});

type RegistryKeysArePermissionName =
  keyof typeof PERMISSION_REGISTRY extends PermissionName ? true : never;
const registryKeysArePermissionName: RegistryKeysArePermissionName = true;
void registryKeysArePermissionName;
