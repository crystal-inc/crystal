/**
 * Test-only helpers for `@repo/engine`. Import via:
 *
 *   import { createStandaloneSceneGraph } from '@repo/engine/testing';
 *
 * NEVER import this module from production code — the subpath export exists
 * specifically so test-only usage stays visible in imports and lintable
 * out of application code.
 */

import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { SceneGraph } from './scene/SceneGraph';
import { VariableStore } from './variables/VariableStore';
import { textSchema } from './nodes/text/schema';

/**
 * Build a standalone `SceneGraph` backed by a throwaway Y.Doc. Suited for
 * unit tests that need the production Yjs-backed graph without spinning up
 * a `WorkspaceDoc`. Writes flow through the observer pipeline exactly like
 * production, so subscriptions fire identically.
 */
export function createStandaloneSceneGraph(): SceneGraph {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  return new SceneGraph(ydoc, yNodes, { kind: 'test' });
}

/**
 * Build a standalone `VariableStore` backed by a throwaway Y.Doc. Suited for
 * unit tests that exercise variable semantics without spinning up a
 * `WorkspaceDoc`.
 */
export function createStandaloneVariableStore(): VariableStore {
  const ydoc = new Y.Doc();
  return new VariableStore(
    ydoc,
    ydoc.getMap<Y.Map<unknown>>('sets'),
    ydoc.getMap<Y.Map<unknown>>('modes'),
    ydoc.getMap<Y.Map<unknown>>('collections'),
    ydoc.getMap<string>('activeModes'),
    ydoc.getMap<string>('setStatuses'),
    { kind: 'test' },
  );
}

/**
 * Write a MULTI-paragraph PM doc into a text node's `Y.XmlFragment` — one
 * `<paragraph>` block per input string. The production `setPlainTextOnYFragment`
 * only ever emits a SINGLE paragraph, so this is the test-only way to reproduce
 * the shape a live, user-authored text node carries after the in-canvas PM
 * editor splits paragraphs on Enter. Consumers (e.g. `@repo/ai`) can't import
 * `y-prosemirror` themselves, so the PM-doc construction stays here in the
 * engine.
 */
export function setMultiParagraphPlainText(
  yFragment: Y.XmlFragment,
  paragraphs: readonly string[],
): void {
  const blocks = paragraphs.map((text) =>
    text.length > 0
      ? textSchema.nodes.paragraph!.create(null, textSchema.text(text))
      : textSchema.nodes.paragraph!.create(null),
  );
  const doc = textSchema.nodes.doc!.create(null, blocks);
  prosemirrorJSONToYXmlFragment(textSchema, doc.toJSON(), yFragment);
}
