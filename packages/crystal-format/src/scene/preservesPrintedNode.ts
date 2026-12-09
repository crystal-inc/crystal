import { textBodyRevision, type BaseNode } from '@repo/engine/nodes';
import { sameDocumentJson } from '../model/canonical';
import type { ProjectionPrecision } from '../model/precision';
import { parseRichText, printRichText } from '../text/richText';
import { crystalNodeFromBaseNode } from './nodeConversion';

interface PrecisionCheck {
  bodyRevision: number | undefined;
  preserved: boolean;
}

// Only a boolean per immutable node snapshot and requested precision. Text bodies can
// change in place, so an edit invalidates the check even when the node identity survives.
const precisionChecks = {
  exact: new WeakMap<BaseNode, PrecisionCheck>(),
  geometry: new WeakMap<BaseNode, PrecisionCheck>(),
};

/** Whether this live node preserves the precision of its printed attributes and text. */
export function preservesPrintedNode(
  node: BaseNode,
  pageId: string,
  precision: ProjectionPrecision,
): boolean {
  const cache = precisionChecks[precision];
  const body = node.components.text?.doc;
  const bodyRevision = body && textBodyRevision(body);
  const cached = cache.get(node);
  if (cached && cached.bodyRevision === bodyRevision) return cached.preserved;

  let preserved = true;
  const projected = crystalNodeFromBaseNode(
    node,
    pageId,
    () => {
      preserved = false;
    },
    precision,
  );
  if (preserved && projected.text) {
    // Reading a printed span can introduce a binding (e.g. family="{brand.font}")
    // or change text whitespace. Neither can be borrowed from the live text body.
    const imported = parseRichText(printRichText(projected.text), true);
    preserved =
      !imported.errors.length &&
      !Object.keys(imported.bindings ?? {}).length &&
      sameDocumentJson(imported.doc, projected.text);
  }
  cache.set(node, { bodyRevision, preserved });
  return preserved;
}
