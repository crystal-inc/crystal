import { textFragmentToPmJson, type BaseNode } from '@repo/engine/nodes';
import { attrsFromComponents, componentsFromAttrs, type AttrDiagnostic } from '../model/attrs';
import type { CrystalNode } from '../model/types';
import { canonicalizeNodeText } from '../text/richText';

export function crystalNodeFromBaseNode(node: BaseNode, pageId: string, onPrecisionLoss?: () => void): CrystalNode {
  const text =
    node.type === 'text' && node.components.text
      ? canonicalizeNodeText(textFragmentToPmJson(node.components.text.doc), onPrecisionLoss)
      : null;
  return {
    id: node.id,
    type: node.type,
    pageId,
    parentId: node.parentId,
    attrs: attrsFromComponents(node.type, node.name, node.components, onPrecisionLoss),
    text,
  };
}

export function baseNodeFromCrystalNode(node: CrystalNode): { node: BaseNode; diagnostics: AttrDiagnostic[] } {
  const { components, name, diagnostics } = componentsFromAttrs(node.type, node.attrs, node.text);
  return { node: { id: node.id, type: node.type, name, parentId: node.parentId, components }, diagnostics };
}
