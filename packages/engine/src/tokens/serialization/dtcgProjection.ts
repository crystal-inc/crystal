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

import type { ColorModifier, Token } from '../types';
import { TokenDataValidationError, isWellFormedUtf16 } from '../validation';
import {
  COLOR_MODIFY_EXTENSION_KEY,
  colorModifierToModify,
  internalToDtcgType,
  serializeTokenValue,
} from './valueCodec';

export type TokenPathProjectionConflictKind =
  | 'ExactPathConflict'
  | 'TokenGroupConflict';

/**
 * A dotted Token path set cannot be projected onto a JSON tree — two Tokens
 * claim the same path, or one Token's path is a strict prefix of another's, so
 * a single key would have to be both a group and a token.
 *
 * The pair of paths that collided rides on the error. A surface that shows the
 * projection has to tell the user WHICH two Tokens to go fix; a bare kind would
 * leave it saying only that something, somewhere, does not fit.
 */
export class TokenPathProjectionConflictError extends Error {
  readonly code = 'TokenPathProjectionConflict' as const;
  readonly kind: TokenPathProjectionConflictKind;
  /** The Token path being placed when the collision was found. */
  readonly path: string;
  /** The already-placed Token path it collided with. */
  readonly conflictingPath: string;

  constructor(
    kind: TokenPathProjectionConflictKind,
    path: string,
    conflictingPath: string,
  ) {
    super(
      `Token path projection conflict: ${kind} between "${path}" and "${conflictingPath}"`,
      { cause: Object.freeze({ kind, path, conflictingPath }) },
    );
    this.name = 'TokenPathProjectionConflictError';
    this.kind = kind;
    this.path = path;
    this.conflictingPath = conflictingPath;
  }
}

interface ProjectionPathNode {
  /** The full path of the Token claiming this node, or null for a group. */
  tokenPath: string | null;
  readonly children: Map<string, ProjectionPathNode>;
}

/** Any one Token path already placed below this node, for error reporting. */
function firstDescendantTokenPath(node: ProjectionPathNode): string {
  for (const child of node.children.values()) {
    if (child.tokenPath !== null) return child.tokenPath;
    const nested = firstDescendantTokenPath(child);
    if (nested !== '') return nested;
  }
  return '';
}

function assertProjectablePaths(paths: readonly string[]): void {
  const root: ProjectionPathNode = { tokenPath: null, children: new Map() };
  for (const path of paths) {
    let node = root;
    for (const segment of path.split('.')) {
      if (!isWellFormedUtf16(segment)) {
        throw new TokenDataValidationError({
          reason: 'MalformedUtf16',
          field: 'DTCG path segment',
          value: segment,
        });
      }
      if (node.tokenPath !== null) {
        throw new TokenPathProjectionConflictError(
          'TokenGroupConflict',
          path,
          node.tokenPath,
        );
      }
      let child = node.children.get(segment);
      if (!child) {
        child = { tokenPath: null, children: new Map() };
        node.children.set(segment, child);
      }
      node = child;
    }
    if (node.tokenPath !== null) {
      throw new TokenPathProjectionConflictError(
        'ExactPathConflict',
        path,
        node.tokenPath,
      );
    }
    if (node.children.size > 0) {
      throw new TokenPathProjectionConflictError(
        'TokenGroupConflict',
        path,
        firstDescendantTokenPath(node),
      );
    }
    node.tokenPath = path;
  }
}

/** Project path-keyed Tokens onto the nested DTCG JSON tree they describe. */
export function tokensToDtcgJson(tokens: Record<string, Token>): object {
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
    entry.$value = serializeTokenValue(token.value, token.type);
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
