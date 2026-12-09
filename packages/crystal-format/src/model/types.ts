import type { NodeType, TextDocJson } from '@repo/engine/nodes';
import type {
  TokenSetStatus,
  TokenType,
  TokenValue,
} from '@repo/engine/tokens';
import type { ProgramDefinition } from '@repo/paint';

/** JSON-shaped attribute value. `undefined` never appears: an absent attribute is the type default. */
export type CrystalAttrValue =
  | string
  | number
  | boolean
  | null
  | readonly CrystalAttrValue[]
  | { readonly [key: string]: CrystalAttrValue };

export type CrystalAttrs = Readonly<Record<string, CrystalAttrValue>>;

/** ProseMirror JSON of a text node's document, canonical JSON (no `undefined`). */
export type CrystalTextDoc = TextDocJson;

export interface CrystalNode {
  readonly id: string;
  readonly type: NodeType;
  readonly pageId: string;
  /** `null` = page root. */
  readonly parentId: string | null;
  /** Short attribute names (see `model/attrs.ts`); `name` is an attribute. */
  readonly attrs: CrystalAttrs;
  /** Only for `type === 'text'`. */
  readonly text: CrystalTextDoc | null;
}

/** What a page is for; absent on an ordinary page (see `@repo/workspace` `PageRole`). */
export type CrystalPageRole = 'library';

export interface CrystalPage {
  readonly id: string;
  readonly name: string;
  readonly role?: CrystalPageRole;
}

/** `{ type, source, modifier? }` or `{ type, parts }` — the engine's TokenValue minus nothing. */
export type CrystalTokenValue = TokenValue;

export interface CrystalToken {
  readonly path: string;
  readonly type: TokenType;
  readonly value: CrystalTokenValue;
  readonly description?: string;
}

export interface CrystalTokenSet {
  readonly id: string;
  readonly name: string;
  /** The manual (persisted) status, not the theme-derived one. */
  readonly status: TokenSetStatus;
  /** Sorted by `path`. */
  readonly tokens: readonly CrystalToken[];
}

export interface CrystalTheme {
  readonly id: string;
  readonly name: string;
  readonly sets: Readonly<Record<string, TokenSetStatus>>;
}

export interface CrystalThemeGroup {
  readonly id: string;
  readonly name: string;
  readonly activeThemeId: string | null;
  readonly themes: readonly CrystalTheme[];
}

/** A sibling list key: `page:<pageId>` for page roots, `node:<id>` for children. */
export type ParentKey = string;

export interface CrystalDocument {
  readonly version: 1;
  readonly baseFontSize: number;
  /** In token-set order. */
  readonly tokenSets: readonly CrystalTokenSet[];
  readonly themeGroups: readonly CrystalThemeGroup[];
  /**
   * The file's program definitions (agent-authored shaders that program fills and
   * effects name by id), in id order, each canonical (`canonicalProgramDefinition`).
   * Optional so a document built before programs existed (or by a caller that has
   * none) is still a document; every producer in this package sets it, and every
   * reader goes through `documentPrograms`.
   */
  readonly programs?: ReadonlyMap<string, ProgramDefinition>;
  /** In visible page order. */
  readonly pages: readonly CrystalPage[];
  readonly nodes: ReadonlyMap<string, CrystalNode>;
  /** Sibling order per parent key. Every node id appears in exactly one list. */
  readonly childOrder: ReadonlyMap<ParentKey, readonly string[]>;
}
