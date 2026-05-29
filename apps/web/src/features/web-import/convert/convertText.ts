import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { rgbaToHex } from '@repo/paint';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { textSchema, type TextComponent } from '@repo/engine/nodes';

type WebTextNode = Extract<WebImportLayerNode, { kind: 'text' }>;

/**
 * Build the engine text component for a captured text node.
 *
 * Mirrors the existing import converters' ProseMirror construction: assemble a
 * PM JSON doc with one paragraph carrying the character run + typography marks,
 * then hydrate a fresh `Y.XmlFragment` from it. The web-import format carries a
 * narrow set of typography fields (characters / fontSize / fontFamily / color),
 * so only those marks are emitted; everything else falls back to the engine's
 * schema defaults. Color is captured as normalized RGBA but the engine stores
 * it as a hex `color` mark.
 */
export function convertText(node: WebTextNode): TextComponent {
  const { characters, fontSize, fontFamily, color } = node.text;
  const colorHex = rgbaToHex({ r: color.r, g: color.g, b: color.b, a: color.a });

  const marks = [
    { type: 'fontSize', attrs: { value: fontSize, variableRef: null } },
    { type: 'fontFamily', attrs: { value: fontFamily, variableRef: null } },
    { type: 'color', attrs: { value: colorHex, variableRef: null } },
  ];

  const docJson = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        attrs: { textAlign: 'left', paragraphSpacing: 0, paragraphIndent: 0 },
        content: characters.length > 0 ? [{ type: 'text', marks, text: characters }] : [],
      },
    ],
  };

  // y-prosemirror requires a real Y.Doc; SceneGraph round-trips the fragment
  // content into the workspace's Y.Doc on addNode.
  const tempDoc = new Y.Doc();
  const fragment = tempDoc.get('text-doc', Y.XmlFragment);
  prosemirrorJSONToYXmlFragment(textSchema, docJson, fragment);

  return {
    autoResize: 'fixed',
    verticalAlign: 'top',
    textTruncation: 'none',
    maxLines: null,
    leadingTrim: 'none',
    hangingPunctuation: false,
    hangingList: false,
    doc: fragment,
  };
}
