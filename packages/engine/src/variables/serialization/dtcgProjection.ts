/**
 * Read-only DTCG projection of a Token Set's records.
 *
 * This is a WRITER, not a reader: it turns the dotted Token paths of one Set
 * into the nested `{ group: { token: { $value, $type } } }` shape DTCG tooling
 * expects, so a surface can show a Set as JSON. Nothing imports through it —
 * the canonical import/export lane is `tokens/tokenStoreCodec` (native) and
 * `tokens/standardTokenStoreCodec` (standard), and this module deliberately
 * does not grow a counterpart parse function.
 */

import type { ColorModifier, Variable } from '../types';
import { VariableDataValidationError, isWellFormedUtf16 } from '../validation';
import {
  COLOR_MODIFY_EXTENSION_KEY,
  colorModifierToModify,
  internalToDtcgType,
  serializeVariableValue,
} from './valueCodec';

export type TokenPathProjectionConflictKind =
  | 'ExactPathConflict'
  | 'TokenGroupConflict';

/**
 * A dotted Token path set cannot be projected onto a JSON tree — two Tokens
 * claim the same path, or one Token's path is a strict prefix of another's, so
 * a single key would have to be both a group and a token.
 */
export class TokenPathProjectionConflictError extends Error {
  readonly code = 'TokenPathProjectionConflict' as const;
  readonly kind: TokenPathProjectionConflictKind;

  constructor(kind: TokenPathProjectionConflictKind) {
    super(`Token path projection conflict: ${kind}`, {
      cause: Object.freeze({ kind }),
    });
    this.name = 'TokenPathProjectionConflictError';
    this.kind = kind;
  }
}

interface ProjectionPathNode {
  token: boolean;
  readonly children: Map<string, ProjectionPathNode>;
}

function assertProjectablePaths(paths: readonly string[]): void {
  const root: ProjectionPathNode = { token: false, children: new Map() };
  for (const path of paths) {
    let node = root;
    for (const segment of path.split('.')) {
      if (!isWellFormedUtf16(segment)) {
        throw new VariableDataValidationError({
          reason: 'MalformedUtf16',
          field: 'DTCG path segment',
          value: segment,
        });
      }
      if (node.token) throw new TokenPathProjectionConflictError('TokenGroupConflict');
      let child = node.children.get(segment);
      if (!child) {
        child = { token: false, children: new Map() };
        node.children.set(segment, child);
      }
      node = child;
    }
    if (node.token) throw new TokenPathProjectionConflictError('ExactPathConflict');
    if (node.children.size > 0) {
      throw new TokenPathProjectionConflictError('TokenGroupConflict');
    }
    node.token = true;
  }
}

/** Project path-keyed Tokens onto the nested DTCG JSON tree they describe. */
export function tokensToDtcgJson(tokens: Record<string, Variable>): object {
  const entries = Object.entries(tokens).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  assertProjectablePaths(entries.map(([path]) => path));

  const root: Record<string, unknown> = Object.create(null);
  for (const [path, token] of entries) {
    const parts = path.split('.');
    let current = root;
    for (let index = 0; index < parts.length - 1; index += 1) {
      const part = parts[index]!;
      if (!Object.prototype.hasOwnProperty.call(current, part)) {
        current[part] = Object.create(null);
      }
      current = current[part] as Record<string, unknown>;
    }

    const entry: Record<string, unknown> = Object.create(null);
    entry.$value = serializeVariableValue(token.value, token.type);
    entry.$type = internalToDtcgType(token.type);
    if (token.description) entry.$description = token.description;

    const value = token.value as Record<string, unknown>;
    if (token.type === 'color' && value.modifier) {
      entry.$extensions = {
        [COLOR_MODIFY_EXTENSION_KEY]: {
          modify: colorModifierToModify(value.modifier as ColorModifier),
        },
      };
    }

    current[parts[parts.length - 1]!] = entry;
  }

  return root;
}
