export const PERMISSION_NAMES = [
  'document.read',
  'document.write',
  'tokens.read',
  'tokens.write',
  'pluginData.private',
  'pluginData.shared',
  'clientStorage',
  'ui',
  'network',
  'export',
  'viewport',
  'fonts',
  'images',
  'notifications',
  'events',
] as const;

export type PermissionName = (typeof PERMISSION_NAMES)[number];

export type PermissionScope =
  | 'document'
  | 'plugin-document'
  | 'validated-namespace'
  | 'plugin-installation'
  | 'session'
  | 'exact-origin';

export type PermissionPrompt = 'install' | 'install-prominent' | 'runtime';

export interface PermissionDescriptor {
  readonly name: PermissionName;
  readonly scope: PermissionScope;
  readonly prompt: PermissionPrompt;
  readonly revocable: true;
  readonly denial: 'PermissionDenied';
  readonly rpcMethods: readonly string[];
}

export type PermissionDenialReason =
  | 'NotDeclared'
  | 'NotGranted'
  | 'OriginNotAllowed';

export type RpcAuthorizationResult =
  | { readonly ok: true; readonly permissions: readonly PermissionName[] }
  | {
      readonly ok: false;
      readonly error:
        | { readonly kind: 'UnknownRpcMethod'; readonly method: string }
        | {
            readonly kind: 'InvalidRpcAuthorizationContext';
            readonly method: string;
          }
        | {
            readonly kind: 'PermissionDenied';
            readonly permission: PermissionName;
            readonly method: string;
            readonly reason: PermissionDenialReason;
          };
    };

export interface RpcAuthorizationInput {
  readonly method: string;
  readonly params?: unknown;
  readonly declaredPermissions: readonly string[];
  readonly grantedPermissions: readonly string[];
  readonly targetOrigin?: string;
  readonly declaredNetworkOrigins?: readonly string[];
  readonly grantedNetworkOrigins?: readonly string[];
}
