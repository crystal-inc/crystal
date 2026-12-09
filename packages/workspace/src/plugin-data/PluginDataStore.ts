import * as Y from 'yjs';
import {
  validatePrivatePluginDataEntry,
  validateSharedPluginDataEntry,
  type PluginDataContractError,
} from '@crystal/plugin-runtime';

const SCHEMA_VERSION = 'schemaVersion';
const TARGETS = 'targets';
const PRIVATE = 'private';
const SHARED = 'shared';
export const CURRENT_PLUGIN_DATA_SCHEMA_VERSION = 1 as const;

export class PluginDataSchemaError extends Error {
  readonly code = 'InvalidPluginDataSchema' as const;
  readonly detail: string;
  constructor(detail: string) {
    super(`Invalid plugin-data schema: ${detail}`);
    this.name = 'PluginDataSchemaError';
    this.detail = detail;
  }
}

export type PluginDataWriteResult =
  | { readonly ok: true; readonly effect: 'set' | 'delete' | 'unchanged' }
  | { readonly ok: false; readonly error: PluginDataContractError };

type Scope = typeof PRIVATE | typeof SHARED;
type IdentityInput = {
  readonly targetId: string;
  readonly key: string;
  readonly value: string;
};

export function initializeFreshPluginDataRoot(root: Y.Map<unknown>): void {
  if (root.size !== 0)
    throw new PluginDataSchemaError('fresh root must be empty');
  root.set(SCHEMA_VERSION, CURRENT_PLUGIN_DATA_SCHEMA_VERSION);
  root.set(TARGETS, new Y.Map<Y.Map<unknown>>());
}

export function assertPluginDataRoot(root: Y.Map<unknown>): void {
  if (root.get(SCHEMA_VERSION) !== CURRENT_PLUGIN_DATA_SCHEMA_VERSION) {
    throw new PluginDataSchemaError(
      `unsupported version ${String(root.get(SCHEMA_VERSION))}`,
    );
  }
  const targets = root.get(TARGETS);
  if (!(targets instanceof Y.Map))
    throw new PluginDataSchemaError('missing targets map');
  if (
    [...root.keys()].some((key) => key !== SCHEMA_VERSION && key !== TARGETS)
  ) {
    throw new PluginDataSchemaError('unknown root field');
  }
  targets.forEach((storedTarget, targetId) => {
    if (!(storedTarget instanceof Y.Map))
      throw new PluginDataSchemaError(`target ${targetId} must be a map`);
    if (storedTarget.size === 0)
      throw new PluginDataSchemaError(`target ${targetId} must not be empty`);
    if (
      [...storedTarget.keys()].some((key) => key !== PRIVATE && key !== SHARED)
    ) {
      throw new PluginDataSchemaError(
        `target ${targetId} has an unknown scope`,
      );
    }
    assertScopeMap(storedTarget.get(PRIVATE), PRIVATE, targetId);
    assertScopeMap(storedTarget.get(SHARED), SHARED, targetId);
  });
}

function assertScopeMap(
  storedScope: unknown,
  scope: Scope,
  targetId: string,
): void {
  if (storedScope === undefined) return;
  if (!(storedScope instanceof Y.Map))
    throw new PluginDataSchemaError(
      `${scope} scope for ${targetId} must be a map`,
    );
  if (storedScope.size === 0)
    throw new PluginDataSchemaError(
      `${scope} scope for ${targetId} must not be empty`,
    );
  storedScope.forEach((storedEntries, identity) => {
    if (!(storedEntries instanceof Y.Map)) {
      throw new PluginDataSchemaError(
        `${scope} identity ${identity} for ${targetId} must be a map`,
      );
    }
    if (storedEntries.size === 0) {
      throw new PluginDataSchemaError(
        `${scope} identity ${identity} for ${targetId} must not be empty`,
      );
    }
    storedEntries.forEach((value, key) => {
      if (typeof value !== 'string' || value === '') {
        throw new PluginDataSchemaError(
          `${scope} entry ${identity}/${key} for ${targetId} must be a non-empty string`,
        );
      }
      const result =
        scope === PRIVATE
          ? validatePrivatePluginDataEntry({ pluginId: identity, key, value })
          : validateSharedPluginDataEntry({ namespace: identity, key, value });
      if (!result.ok) {
        throw new PluginDataSchemaError(
          `${scope} entry ${identity}/${key} for ${targetId}: ${result.error.kind}`,
        );
      }
    });
  });
}

/**
 * Runs one plugin-data write as a document mutation. The owning document
 * supplies it, so writes take the same guarded, tracked path as every other
 * local edit (a read-only document refuses them).
 */
export type PluginDataWrite = (fn: () => void) => void;

export class PluginDataStore {
  private readonly root: Y.Map<unknown>;
  private readonly transact: PluginDataWrite;
  private readonly targets: Y.Map<Y.Map<unknown>>;

  constructor(root: Y.Map<unknown>, transact: PluginDataWrite) {
    assertPluginDataRoot(root);
    this.root = root;
    this.transact = transact;
    this.targets = root.get(TARGETS) as Y.Map<Y.Map<unknown>>;
  }

  readPrivate(targetId: string, pluginId: string, key: string): string {
    return this.read(targetId, PRIVATE, pluginId, key);
  }

  readShared(targetId: string, namespace: string, key: string): string {
    return this.read(targetId, SHARED, namespace, key);
  }

  writePrivate(
    input: IdentityInput & { readonly pluginId: string },
  ): PluginDataWriteResult {
    const validated = validatePrivatePluginDataEntry(input);
    if (!validated.ok) return validated;
    return this.write(
      input.targetId,
      PRIVATE,
      input.pluginId,
      input.key,
      input.value,
    );
  }

  writeShared(
    input: IdentityInput & { readonly namespace: string },
  ): PluginDataWriteResult {
    const validated = validateSharedPluginDataEntry(input);
    if (!validated.ok) return validated;
    return this.write(
      input.targetId,
      SHARED,
      input.namespace,
      input.key,
      input.value,
    );
  }

  removeTarget(targetId: string): void {
    // Called for every removed node, from the scene graph's removal hook —
    // that is, while Yjs is still publishing the removing transaction. A
    // transaction opened there is queued and published recursively, so one
    // empty write per node overflowed the stack on a ~3k-node delete. Most
    // nodes carry no plugin data: write only when there is something to drop.
    if (!this.targets.has(targetId)) return;
    this.transact(() => this.targets.delete(targetId));
  }

  subscribe(listener: () => void): () => void {
    const observer = (): void => listener();
    this.root.observeDeep(observer);
    return () => this.root.unobserveDeep(observer);
  }

  private read(
    targetId: string,
    scope: Scope,
    identity: string,
    key: string,
  ): string {
    const target = this.targets.get(targetId);
    const identities = target?.get(scope);
    if (!(identities instanceof Y.Map)) return '';
    const entries = identities.get(identity);
    if (!(entries instanceof Y.Map)) return '';
    const value = entries.get(key);
    return typeof value === 'string' ? value : '';
  }

  private write(
    targetId: string,
    scope: Scope,
    identity: string,
    key: string,
    value: string,
  ): PluginDataWriteResult {
    if (value === '') return this.delete(targetId, scope, identity, key);
    let effect: PluginDataWriteResult = { ok: true, effect: 'unchanged' };
    this.transact(() => {
      let target = this.targets.get(targetId);
      if (!target) {
        target = new Y.Map<unknown>();
        this.targets.set(targetId, target);
      }
      const storedIdentities = target.get(scope);
      let identities: Y.Map<Y.Map<string>>;
      if (storedIdentities instanceof Y.Map) {
        identities = storedIdentities as Y.Map<Y.Map<string>>;
      } else {
        identities = new Y.Map<Y.Map<string>>();
        target.set(scope, identities);
      }
      let entries = identities.get(identity) as Y.Map<string> | undefined;
      if (!(entries instanceof Y.Map)) {
        entries = new Y.Map<string>();
        identities.set(identity, entries);
      }
      if (entries.get(key) === value) return;
      entries.set(key, value);
      effect = { ok: true, effect: 'set' };
    });
    return effect;
  }

  private delete(
    targetId: string,
    scope: Scope,
    identity: string,
    key: string,
  ): PluginDataWriteResult {
    const target = this.targets.get(targetId);
    const identities = target?.get(scope);
    if (!(identities instanceof Y.Map))
      return { ok: true, effect: 'unchanged' };
    const entries = identities.get(identity);
    if (!(entries instanceof Y.Map) || !entries.has(key))
      return { ok: true, effect: 'unchanged' };
    this.transact(() => {
      entries.delete(key);
      if (entries.size === 0) identities.delete(identity);
      if (identities.size === 0) target!.delete(scope);
      if (target!.size === 0) this.targets.delete(targetId);
    });
    return { ok: true, effect: 'delete' };
  }
}
