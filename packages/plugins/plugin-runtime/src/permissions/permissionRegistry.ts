import {
  PERMISSION_NAMES,
  type PermissionDescriptor,
  type PermissionName,
  type PermissionPrompt,
  type PermissionScope,
  type RpcAuthorizationInput,
  type RpcAuthorizationResult,
} from './types';

function descriptor<const TMethods extends readonly string[]>(
  name: PermissionName,
  scope: PermissionScope,
  prompt: PermissionPrompt,
  rpcMethods: TMethods,
): PermissionDescriptor & { readonly rpcMethods: TMethods } {
  return Object.freeze({
    name,
    scope,
    prompt,
    revocable: true,
    denial: 'PermissionDenied',
    rpcMethods: Object.freeze([...rpcMethods]) as unknown as TMethods,
  });
}

export const PERMISSION_REGISTRY = Object.freeze({
  'document.read': descriptor('document.read', 'document', 'install', ['document.query', 'document.read']),
  'document.write': descriptor('document.write', 'document', 'install', ['document.applyOperations']),
  'variables.read': descriptor('variables.read', 'document', 'install', ['variables.read']),
  'variables.write': descriptor('variables.write', 'document', 'install', ['variables.applyOperations']),
  'pluginData.private': descriptor('pluginData.private', 'plugin-document', 'install', [
    'pluginData.private.delete',
    'pluginData.private.list',
    'pluginData.private.read',
    'pluginData.private.write',
  ]),
  'pluginData.shared': descriptor('pluginData.shared', 'validated-namespace', 'install-prominent', [
    'pluginData.shared.delete',
    'pluginData.shared.list',
    'pluginData.shared.read',
    'pluginData.shared.write',
  ]),
  clientStorage: descriptor('clientStorage', 'plugin-installation', 'install', [
    'clientStorage.delete',
    'clientStorage.list',
    'clientStorage.read',
    'clientStorage.write',
  ]),
  ui: descriptor('ui', 'session', 'install', ['ui.close', 'ui.message', 'ui.open']),
  network: descriptor('network', 'exact-origin', 'install-prominent', ['network.request']),
  export: descriptor('export', 'document', 'runtime', ['export.render', 'export.save']),
  viewport: descriptor('viewport', 'session', 'install', ['viewport.read', 'viewport.write']),
  fonts: descriptor('fonts', 'session', 'install', ['fonts.list', 'fonts.load']),
  images: descriptor('images', 'document', 'install', ['images.create']),
  notifications: descriptor('notifications', 'session', 'install', ['notifications.show']),
  events: descriptor('events', 'session', 'install', ['events.subscribe', 'events.unsubscribe']),
}) satisfies Readonly<Record<PermissionName, PermissionDescriptor>>;

const rpcPermissions = new Map<string, PermissionName>();
for (const permission of PERMISSION_NAMES) {
  for (const method of PERMISSION_REGISTRY[permission].rpcMethods) {
    if (rpcPermissions.has(method)) throw new Error(`duplicate RPC permission owner: ${method}`);
    rpcPermissions.set(method, permission);
  }
}

export function isPermissionName(value: string): value is PermissionName {
  return Object.hasOwn(PERMISSION_REGISTRY, value);
}

export function permissionForRpcMethod(method: string): PermissionName | undefined {
  return rpcPermissions.get(method);
}

function exactCanonicalOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (
      (url.protocol !== 'https:' && url.protocol !== 'http:' && url.protocol !== 'wss:' && url.protocol !== 'ws:') ||
      url.username !== '' ||
      url.password !== '' ||
      url.pathname !== '/' ||
      url.search !== '' ||
      url.hash !== '' ||
      url.origin !== value
    ) {
      return undefined;
    }
    return url.origin;
  } catch {
    return undefined;
  }
}

export function authorizeRpcMethod(input: RpcAuthorizationInput): RpcAuthorizationResult {
  const permission = permissionForRpcMethod(input.method);
  if (!permission) return { ok: false, error: { kind: 'UnknownRpcMethod', method: input.method } };
  if (!input.declaredPermissions.includes(permission)) {
    return {
      ok: false,
      error: { kind: 'PermissionDenied', permission, method: input.method, reason: 'NotDeclared' },
    };
  }
  if (!input.grantedPermissions.includes(permission)) {
    return {
      ok: false,
      error: { kind: 'PermissionDenied', permission, method: input.method, reason: 'NotGranted' },
    };
  }
  if (permission === 'network') {
    const origin = exactCanonicalOrigin(input.targetOrigin);
    if (
      origin === undefined ||
      !input.declaredNetworkOrigins?.includes(origin) ||
      !input.grantedNetworkOrigins?.includes(origin)
    ) {
      return {
        ok: false,
        error: { kind: 'PermissionDenied', permission, method: input.method, reason: 'OriginNotAllowed' },
      };
    }
  }
  return { ok: true, permission };
}

export function validatePermissionRegistry():
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string } {
  const names = Object.keys(PERMISSION_REGISTRY);
  if (names.length !== PERMISSION_NAMES.length || PERMISSION_NAMES.some((name) => !names.includes(name))) {
    return { ok: false, error: 'permission names are not total' };
  }
  const methods = new Set<string>();
  for (const permission of PERMISSION_NAMES) {
    const current = PERMISSION_REGISTRY[permission];
    if (current.name !== permission) {
      return { ok: false, error: `invalid descriptor for ${permission}` };
    }
    for (const method of current.rpcMethods) {
      if (methods.has(method)) return { ok: false, error: `duplicate method ${method}` };
      methods.add(method);
    }
  }
  return { ok: true };
}
