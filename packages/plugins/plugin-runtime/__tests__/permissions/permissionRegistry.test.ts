import { describe, expect, it } from 'vitest';

import {
  PERMISSION_REGISTRY,
  authorizeRpcMethod,
  permissionForRpcMethod,
  validatePermissionRegistry,
} from '../../src/permissions/permissionRegistry';
import type { PermissionName } from '../../src/permissions/types';
import { parsePluginManifest } from '../../src/package/manifest';
import { DEFAULT_PLUGIN_PACKAGE_LIMITS } from '../../src/package/types';

const expected: Readonly<Record<PermissionName, { scope: string; prompt: string; methods: readonly string[] }>> = {
  'document.read': { scope: 'document', prompt: 'install', methods: ['document.query', 'document.read'] },
  'document.write': { scope: 'document', prompt: 'install', methods: ['document.applyOperations'] },
  'variables.read': { scope: 'document', prompt: 'install', methods: ['variables.read'] },
  'variables.write': { scope: 'document', prompt: 'install', methods: ['variables.applyOperations'] },
  'pluginData.private': {
    scope: 'plugin-document',
    prompt: 'install',
    methods: ['pluginData.private.delete', 'pluginData.private.list', 'pluginData.private.read', 'pluginData.private.write'],
  },
  'pluginData.shared': {
    scope: 'validated-namespace',
    prompt: 'install-prominent',
    methods: ['pluginData.shared.delete', 'pluginData.shared.list', 'pluginData.shared.read', 'pluginData.shared.write'],
  },
  clientStorage: {
    scope: 'plugin-installation',
    prompt: 'install',
    methods: ['clientStorage.delete', 'clientStorage.list', 'clientStorage.read', 'clientStorage.write'],
  },
  ui: { scope: 'session', prompt: 'install', methods: ['ui.close', 'ui.message', 'ui.open'] },
  network: { scope: 'exact-origin', prompt: 'install-prominent', methods: ['network.request'] },
  export: { scope: 'document', prompt: 'runtime', methods: ['export.render', 'export.save'] },
  viewport: { scope: 'session', prompt: 'install', methods: ['viewport.read', 'viewport.write'] },
  fonts: { scope: 'session', prompt: 'install', methods: ['fonts.list', 'fonts.load'] },
  images: { scope: 'document', prompt: 'install', methods: ['images.create'] },
  notifications: { scope: 'session', prompt: 'install', methods: ['notifications.show'] },
  events: { scope: 'session', prompt: 'install', methods: ['events.subscribe', 'events.unsubscribe'] },
};

describe('permission registry', () => {
  it('is a total immutable registry with one owner for every RPC method', () => {
    expect(validatePermissionRegistry()).toEqual({ ok: true });
    expect(Object.keys(PERMISSION_REGISTRY).sort()).toEqual(Object.keys(expected).sort());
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
      for (const method of descriptor.rpcMethods) expect(permissionForRpcMethod(method)).toBe(permission);
    }
    expect(permissionForRpcMethod('unknown.method')).toBeUndefined();
  });

  it('requires both manifest declaration and a user grant', () => {
    expect(
      authorizeRpcMethod({
        method: 'document.read',
        declaredPermissions: ['document.read'],
        grantedPermissions: ['document.read'],
      }),
    ).toEqual({ ok: true, permission: 'document.read' });
    expect(
      authorizeRpcMethod({ method: 'document.read', declaredPermissions: [], grantedPermissions: ['document.read'] }),
    ).toMatchObject({ ok: false, error: { kind: 'PermissionDenied', reason: 'NotDeclared' } });
    expect(
      authorizeRpcMethod({ method: 'document.read', declaredPermissions: ['document.read'], grantedPermissions: [] }),
    ).toMatchObject({ ok: false, error: { kind: 'PermissionDenied', reason: 'NotGranted' } });
    expect(
      authorizeRpcMethod({ method: 'future.method', declaredPermissions: [], grantedPermissions: [] }),
    ).toEqual({ ok: false, error: { kind: 'UnknownRpcMethod', method: 'future.method' } });
  });

  it('matches network authority by exact canonical origin', () => {
    const base = {
      method: 'network.request',
      declaredPermissions: ['network'] as PermissionName[],
      grantedPermissions: ['network'] as PermissionName[],
      declaredNetworkOrigins: ['https://api.example'],
      grantedNetworkOrigins: ['https://api.example'],
    };
    expect(authorizeRpcMethod({ ...base, targetOrigin: 'https://api.example' })).toEqual({
      ok: true,
      permission: 'network',
    });
    for (const targetOrigin of [
      'https://sub.api.example',
      'https://api.example.evil.test',
      'http://api.example',
      'https://api.example:444',
      'https://api.example/path',
    ]) {
      expect(authorizeRpcMethod({ ...base, targetOrigin })).toMatchObject({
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
            id: 'dev.glaze.example',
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
    expect(parse(['future.permission'])).toMatchObject({ ok: false, error: { kind: 'InvalidManifest' } });
    expect(parse([], { allowedOrigins: ['https://api.example'] })).toMatchObject({
      ok: false,
      error: { kind: 'InvalidManifest' },
    });
    expect(parse(['network'])).toMatchObject({ ok: false, error: { kind: 'InvalidManifest' } });
    expect(parse(['network'], { allowedOrigins: ['https://api.example'] }).ok).toBe(true);
  });
});

type RegistryKeysArePermissionName = keyof typeof PERMISSION_REGISTRY extends PermissionName ? true : never;
const registryKeysArePermissionName: RegistryKeysArePermissionName = true;
void registryKeysArePermissionName;
