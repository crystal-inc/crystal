import * as Y from 'yjs';

type XmlChild = ReturnType<Y.XmlFragment['toArray']>[number];

/**
 * True if the Y.XmlFragment contains no non-whitespace text content. Walks
 * the Yjs tree directly — no `y-prosemirror` dependency. Treats Y.XmlText
 * nodes as inline text leaves and Y.XmlElement nodes as containers to
 * descend into; opaque Y.XmlHook nodes carry no editable text and are
 * counted as empty.
 */
export function isFragmentEmpty(fragment: Y.XmlFragment): boolean {
  for (const child of fragment.toArray()) {
    if (hasMeaningfulText(child)) return false;
  }
  return true;
}

function hasMeaningfulText(node: XmlChild): boolean {
  if (node instanceof Y.XmlText) {
    return node.toString().trim() !== '';
  }
  if (node instanceof Y.XmlElement) {
    for (const child of node.toArray()) {
      if (hasMeaningfulText(child)) return true;
    }
  }
  return false;
}
