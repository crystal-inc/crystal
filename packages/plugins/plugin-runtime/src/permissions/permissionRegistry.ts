import {
  PERMISSION_NAMES,
  type PermissionDescriptor,
  type PermissionName,
  type PermissionPrompt,
  type PermissionScope,
  type RpcAuthorizationInput,
  type RpcAuthorizationResult,
} from './types';
import { parseExactNetworkOrigin } from '../network/originPolicy';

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
  'document.read': descriptor('document.read', 'document', 'install', [
    'document.hydrate',
    'document.query',
    'document.read',
    'document.selection',
  ]),
  'document.write': descriptor('document.write', 'document', 'install', [
    'workspace.applyOperations',
  ]),
  'tokens.read': descriptor('tokens.read', 'document', 'install', [
    'tokens.read',
  ]),
  'tokens.write': descriptor('tokens.write', 'document', 'install', [
    'workspace.applyOperations',
  ]),
  'pluginData.private': descriptor(
    'pluginData.private',
    'plugin-document',
    'install',
    [
      'pluginData.private.delete',
      'pluginData.private.list',
      'pluginData.private.read',
      'pluginData.private.write',
      'workspace.applyOperations',
    ],
  ),
  'pluginData.shared': descriptor(
    'pluginData.shared',
    'validated-namespace',
    'install-prominent',
    [
      'pluginData.shared.delete',
      'pluginData.shared.list',
      'pluginData.shared.read',
      'pluginData.shared.write',
      'workspace.applyOperations',
    ],
  ),
  clientStorage: descriptor('clientStorage', 'plugin-installation', 'install', [
    'clientStorage.delete',
    'clientStorage.list',
    'clientStorage.read',
    'clientStorage.write',
  ]),
  ui: descriptor('ui', 'session', 'install', [
    'ui.close',
    'ui.message',
    'ui.open',
  ]),
  network: descriptor('network', 'exact-origin', 'install-prominent', [
    'network.request',
  ]),
  export: descriptor('export', 'document', 'runtime', [
    'export.render',
    'export.save',
  ]),
  viewport: descriptor('viewport', 'session', 'install', [
    'viewport.read',
    'viewport.write',
  ]),
  fonts: descriptor('fonts', 'session', 'install', [
    'fonts.list',
    'fonts.load',
  ]),
  images: descriptor('images', 'document', 'install', ['images.create']),
  notifications: descriptor('notifications', 'session', 'install', [
    'notifications.show',
  ]),
  events: descriptor('events', 'session', 'install', [
    'events.subscribe',
    'events.unsubscribe',
  ]),
}) satisfies Readonly<Record<PermissionName, PermissionDescriptor>>;

const rpcPermissions = new Map<string, PermissionName[]>();
for (const permission of PERMISSION_NAMES) {
  for (const method of PERMISSION_REGISTRY[permission].rpcMethods) {
    const owners = rpcPermissions.get(method) ?? [];
    owners.push(permission);
    rpcPermissions.set(method, owners);
  }
}

export const PLUGIN_OPERATION_PERMISSION = Object.freeze({
  create: 'document.write',
  'place-node': 'document.write',
  group: 'document.write',
  ungroup: 'document.write',
  'set-scalar': 'document.write',
  'set-fills': 'document.write',
  'set-strokes': 'document.write',
  'set-effects': 'document.write',
  'set-text': 'document.write',
  'set-image-properties': 'document.write',
  'set-flex-layout': 'document.write',
  'set-flex-child': 'document.write',
  'create-variable-set': 'tokens.write',
  'create-variable': 'tokens.write',
  'set-private-plugin-data': 'pluginData.private',
  'set-shared-plugin-data': 'pluginData.shared',
  'set-corner': 'document.write',
  'set-constraints': 'document.write',
  'set-layout-grids': 'document.write',
  'set-component-property': 'document.write',
  remove: 'document.write',
} satisfies Readonly<Record<string, PermissionName>>);

export type PluginOperationKind = keyof typeof PLUGIN_OPERATION_PERMISSION;

const PERMISSION_AUTHORITIES = Object.freeze({
  'document.read': ['document.read', 'document.write'],
  'tokens.read': ['tokens.read', 'tokens.write'],
} satisfies Partial<Record<PermissionName, readonly PermissionName[]>>);

export function isPermissionName(value: string): value is PermissionName {
  return Object.hasOwn(PERMISSION_REGISTRY, value);
}

export function permissionsForRpcMethod(
  method: string,
): readonly PermissionName[] | undefined {
  const permissions = rpcPermissions.get(method);
  return permissions ? Object.freeze([...permissions]) : undefined;
}

function exactCanonicalOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const parsed = parseExactNetworkOrigin(value);
  return parsed.ok ? parsed.origin : undefined;
}

function permissionsForRequest(
  input: RpcAuthorizationInput,
): readonly PermissionName[] | undefined {
  const owners = permissionsForRpcMethod(input.method);
  if (!owners) return undefined;
  if (input.method !== 'workspace.applyOperations') return owners;
  if (
    typeof input.params !== 'object' ||
    input.params === null ||
    !('operations' in input.params)
  )
    return [];
  const operations = (input.params as { readonly operations?: unknown })
    .operations;
  if (!Array.isArray(operations) || operations.length === 0) return [];
  const required = new Set<PermissionName>();
  for (const operation of operations) {
    if (
      typeof operation !== 'object' ||
      operation === null ||
      !('kind' in operation)
    )
      return [];
    const kind = (operation as { readonly kind?: unknown }).kind;
    if (
      typeof kind !== 'string' ||
      !Object.hasOwn(PLUGIN_OPERATION_PERMISSION, kind)
    )
      return [];
    required.add(PLUGIN_OPERATION_PERMISSION[kind as PluginOperationKind]);
  }
  return Object.freeze(owners.filter((permission) => required.has(permission)));
}

export function authorizeRpcRequest(
  input: RpcAuthorizationInput,
): RpcAuthorizationResult {
  const permissions = permissionsForRequest(input);
  if (!permissions)
    return {
      ok: false,
      error: { kind: 'UnknownRpcMethod', method: input.method },
    };
  if (permissions.length === 0) {
    return {
      ok: false,
      error: { kind: 'InvalidRpcAuthorizationContext', method: input.method },
    };
  }
  const authorizedPermissions: PermissionName[] = [];
  for (const permission of permissions) {
    const authorities: readonly PermissionName[] = PERMISSION_AUTHORITIES[
      permission as keyof typeof PERMISSION_AUTHORITIES
    ] ?? [permission];
    const declaredAuthority = authorities.find((authority) =>
      input.declaredPermissions.includes(authority),
    );
    if (!declaredAuthority) {
      return {
        ok: false,
        error: {
          kind: 'PermissionDenied',
          permission,
          method: input.method,
          reason: 'NotDeclared',
        },
      };
    }
    if (!input.grantedPermissions.includes(declaredAuthority)) {
      return {
        ok: false,
        error: {
          kind: 'PermissionDenied',
          permission,
          method: input.method,
          reason: 'NotGranted',
        },
      };
    }
    authorizedPermissions.push(declaredAuthority);
  }
  if (permissions.includes('network')) {
    const origin = exactCanonicalOrigin(input.targetOrigin);
    if (
      origin === undefined ||
      !input.declaredNetworkOrigins?.includes(origin) ||
      !input.grantedNetworkOrigins?.includes(origin)
    ) {
      return {
        ok: false,
        error: {
          kind: 'PermissionDenied',
          permission: 'network',
          method: input.method,
          reason: 'OriginNotAllowed',
        },
      };
    }
  }
  return { ok: true, permissions: Object.freeze(authorizedPermissions) };
}

export function validatePermissionRegistry():
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string } {
  const names = Object.keys(PERMISSION_REGISTRY);
  if (
    names.length !== PERMISSION_NAMES.length ||
    PERMISSION_NAMES.some((name) => !names.includes(name))
  ) {
    return { ok: false, error: 'permission names are not total' };
  }
  const methods = new Map<string, number>();
  for (const permission of PERMISSION_NAMES) {
    const current = PERMISSION_REGISTRY[permission];
    if (current.name !== permission) {
      return { ok: false, error: `invalid descriptor for ${permission}` };
    }
    for (const method of current.rpcMethods) {
      methods.set(method, (methods.get(method) ?? 0) + 1);
    }
  }
  for (const [method, owners] of methods) {
    if (owners > 1 && method !== 'workspace.applyOperations') {
      return {
        ok: false,
        error: `RPC method ${method} has multiple permission policies`,
      };
    }
  }
  return { ok: true };
}
