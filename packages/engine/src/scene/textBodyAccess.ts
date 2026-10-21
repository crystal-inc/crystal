import type * as Y from 'yjs';
import { nodeMapTextBody } from './textBodyStore';
import type { BaseNode } from '../nodes/types';
import {
  editDetachedTextBody,
  textBodyRevision,
  type TextBodyHandle,
} from '../nodes/text/textBody';
import {
  textFragmentToPmJson,
  type TextDocJson,
} from '../nodes/text/textDocFragment';

/**
 * The text-body capability of a scene graph: the ONE way to reach a text
 * node's rich-text body. See `SceneGraphLike` for the contract of each verb.
 *
 * Implementations differ only in where a node's body lives. `textBodyAccess`
 * builds the four verbs from that single lookup, so a graph — or a projection
 * of one — states the lookup and nothing else.
 */
export interface SceneTextBodyAccess {
  editTextBody(nodeId: string, edit: (body: TextBodyHandle) => void): boolean;
  readTextBody(nodeId: string): TextDocJson | undefined;
  getTextBodyRevision(nodeId: string): number | undefined;
  textBodyFragment(nodeId: string): Y.XmlFragment | undefined;
}

/** Build the capability over `bodyOf`, the lookup of a node's current body. */
export function textBodyAccess(
  bodyOf: (nodeId: string) => Y.XmlFragment | undefined,
): SceneTextBodyAccess {
  return {
    editTextBody(nodeId, edit) {
      const body = bodyOf(nodeId);
      if (body === undefined) return false;
      editDetachedTextBody(body, edit);
      return true;
    },
    readTextBody(nodeId) {
      const body = bodyOf(nodeId);
      return body === undefined ? undefined : textFragmentToPmJson(body);
    },
    getTextBodyRevision(nodeId) {
      const body = bodyOf(nodeId);
      return body === undefined ? undefined : textBodyRevision(body);
    },
    textBodyFragment: bodyOf,
  };
}

/** The body a node VALUE carries — the lookup for graphs built over nodes. */
export function nodeTextBody(
  node: BaseNode | undefined,
): Y.XmlFragment | undefined {
  return node?.components.text?.doc;
}

/** The body stored for a node — the canonical graph's lookup: the node's own
 * body document (`textBodyStore.ts`), or a legacy body nested in its Y.Map.
 * Reads the CRDT directly, so it is current mid-transaction as well. */
export function storedTextBody(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
): Y.XmlFragment | undefined {
  return nodeMapTextBody(yNodes.get(nodeId));
}
