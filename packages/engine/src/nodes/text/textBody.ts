import type * as Y from 'yjs';
import {
  applyListKindToYFragment,
  applyMarkToYFragment,
  applyParagraphAttrToYFragment,
  type ListKind,
} from './markOps';
import {
  materializeTextOverrideOnYFragment,
  setPlainTextOnYFragment,
} from './plainText';
import { hydrateTextFragment, type TextDocJson } from './textDocFragment';

/**
 * A text node's rich-text BODY, as an edit sees it.
 *
 * Every write into a body goes through one of these verbs, and every body
 * write a scene graph owns goes through `SceneGraphLike.editTextBody`. That is
 * what lets the storage behind a body move — today a `Y.XmlFragment` nested in
 * the node's Y.Map, later one Y.Doc per text node — by changing the one
 * implementation that hands a handle out, rather than every site that edits.
 *
 * `fragment` is the body's current content for READ helpers that resolve a
 * position or a range against it (`resolveTextColorRange`,
 * `resolveTextRelativeRange`, …). Edits never go through it directly.
 */
export interface TextBodyHandle {
  readonly fragment: Y.XmlFragment;
  /** Apply an inline mark over `range` (the whole body when omitted). */
  applyMark(
    markName: string,
    value: unknown,
    options?: {
      readonly tokenRef?: string | null;
      readonly range?: { readonly from: number; readonly to: number };
    },
  ): void;
  /** Set a paragraph attribute on every paragraph `range` touches. */
  applyParagraphAttr(
    attrName: string,
    value: unknown,
    options?: {
      readonly range?: { readonly from: number; readonly to: number };
    },
  ): void;
  /** Wrap or unwrap the paragraphs `range` touches as list items. */
  applyListKind(
    kind: ListKind,
    options?: {
      readonly range?: { readonly from: number; readonly to: number };
    },
  ): void;
  /** Replace the whole body with one paragraph of plain text. */
  setPlainText(text: string): void;
  /** Replace the first text run, keeping its marks (a component TEXT value). */
  materializeTextOverride(text: string): boolean;
  /**
   * Diff `json` into the body in place. Items whose content survives keep
   * their identity, so range bindings and an open editor stay anchored.
   */
  replaceContent(json: TextDocJson): void;
}

/** Edits one body; `false` when there is no body to edit. */
export type TextBodyEditor = (edit: (body: TextBodyHandle) => void) => boolean;

function createTextBodyHandle(fragment: Y.XmlFragment): TextBodyHandle {
  return {
    fragment,
    applyMark: (markName, value, options) =>
      applyMarkToYFragment(fragment, markName, value, {
        ...(options?.tokenRef !== undefined
          ? { tokenRef: options.tokenRef }
          : {}),
        ...(options?.range ? { range: { ...options.range } } : {}),
      }),
    applyParagraphAttr: (attrName, value, options) =>
      applyParagraphAttrToYFragment(
        fragment,
        attrName,
        value,
        options?.range ? { range: { ...options.range } } : {},
      ),
    applyListKind: (kind, options) =>
      applyListKindToYFragment(
        fragment,
        kind,
        options?.range ? { range: { ...options.range } } : {},
      ),
    setPlainText: (text) => setPlainTextOnYFragment(fragment, text),
    materializeTextOverride: (text) =>
      materializeTextOverrideOnYFragment(fragment, text),
    replaceContent: (json) => hydrateTextFragment(fragment, json),
  };
}

/**
 * Edit `fragment` through the body vocabulary and advance its revision.
 *
 * Writes run inside whatever Yjs transaction the caller has open — no
 * `transact()` of their own — so a body owned by a scene graph reports its
 * change through the graph's ordinary observer, exactly as a nested write
 * always has.
 *
 * Scene-owned bodies are edited through `SceneGraphLike.editTextBody`, never
 * through this function with a fragment read off a node. This entry point is
 * for body VALUES nobody's graph owns: a clone being materialized, an overlay
 * patch, an import draft. (And for the graph implementations themselves.)
 */
export function editDetachedTextBody(
  fragment: Y.XmlFragment,
  edit: (body: TextBodyHandle) => void,
): void {
  try {
    edit(createTextBodyHandle(fragment));
  } finally {
    advanceTextBodyRevision(fragment);
  }
}

// ── Body revisions ──────────────────────────────────────────────────────────

/** One counter for every body, so a revision is never reused — not across
 * nodes, not when a node's body is replaced, not across graphs. */
let lastRevision = 0;
/** Owner: the fragment itself (weak). Valid while observed; capacity is the
 * set of live, revision-queried bodies. */
const revisions = new WeakMap<Y.XmlFragment, number>();

function advanceTextBodyRevision(fragment: Y.XmlFragment): void {
  if (revisions.has(fragment)) revisions.set(fragment, ++lastRevision);
}

/**
 * The current REVISION of a body: a number that changes whenever its content
 * changes, from any writer — an edit, the text editor's sync, undo, a remote
 * update — and that no other body or earlier state of this one ever had.
 *
 * Caches over a body key on `(nodeId, revision)` rather than on the fragment's
 * identity: identity says nothing about an edit made in place, and will not
 * survive the body moving to its own document.
 *
 * Tracking starts at the first query, so nothing is paid for a body nobody
 * caches. A fragment not yet attached to a document cannot be observed and
 * answers a fresh revision on every call (never a stale hit).
 */
export function textBodyRevision(fragment: Y.XmlFragment): number {
  const known = revisions.get(fragment);
  if (known !== undefined) return known;
  const revision = ++lastRevision;
  if (fragment.doc === null) return revision;
  revisions.set(fragment, revision);
  fragment.observeDeep(() => advanceTextBodyRevision(fragment));
  return revision;
}
