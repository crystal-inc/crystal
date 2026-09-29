import {
  childrenOf,
  parentKey,
  print,
  withNode,
  type CrystalAttrValue,
  type CrystalNode,
} from '@repo/crystal-format';
import type { ValidCompletion } from '../types';
import type { EditRequest } from '../window/buildEditRequest';
import { validateCompletion } from './validateCompletion';

const PROPAGATED_STYLE_ATTRS = new Set([
  'opacity',
  'blend',
  'fill',
  'stroke',
  'strokeWidth',
  'strokeAlign',
  'effects',
  'radius',
  'smoothing',
]);

function canonical(value: CrystalAttrValue | undefined): string {
  return JSON.stringify(value) ?? 'undefined';
}

function cohortStyle(node: CrystalNode, changedAttr: string): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(node.attrs)
        .filter(([key]) => !['name', 'x', 'y', changedAttr].includes(key))
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  );
}

/**
 * The provider may rewrite only the first peer, or only peers inside its bounded edit region.
 * Once it has demonstrated the exact user-authored style change on an equivalent sibling,
 * extend that one change to the rest of the equivalent group and revalidate the whole patch.
 */
export function propagateEdit(
  request: EditRequest,
  completion: ValidCompletion,
  authored: ReadonlySet<string>,
): ValidCompletion {
  const intent = request.intent;
  if (
    !intent ||
    !PROPAGATED_STYLE_ATTRS.has(intent.attr) ||
    intent.after === undefined ||
    canonical(intent.before) === canonical(intent.after)
  )
    return completion;
  const source = request.window.doc.nodes.get(intent.nodeId);
  if (
    !source ||
    source.attrs.locked === true ||
    source.attrs.visible === false ||
    source.attrs.bind !== undefined
  )
    return completion;
  const siblings = childrenOf(
    request.window.doc,
    parentKey(source.pageId, source.parentId),
  )
    .map((id) => request.window.doc.nodes.get(id))
    .filter((node): node is CrystalNode => node !== undefined);
  const equivalent = (node: CrystalNode): boolean =>
    node.id !== source.id &&
    node.type === source.type &&
    node.attrs.name === source.attrs.name &&
    node.attrs.locked !== true &&
    node.attrs.visible !== false &&
    node.attrs.bind === undefined &&
    cohortStyle(node, intent.attr) === cohortStyle(source, intent.attr) &&
    canonical(node.attrs[intent.attr]) === canonical(intent.before);
  const peers = siblings.filter(equivalent);
  if (peers.length < 2) return completion;
  const supported = completion.patch.some(
    (op) =>
      op.op === 'set' &&
      peers.some((peer) => peer.id === op.id) &&
      canonical(op.attrs[intent.attr]) === canonical(intent.after),
  );
  if (!supported) return completion;

  let expanded = completion.candidateDoc;
  let added = 0;
  for (const peer of peers) {
    if (authored.has(`${peer.id}:${intent.attr}`)) continue;
    const current = expanded.nodes.get(peer.id);
    if (
      !current ||
      canonical(current.attrs[intent.attr]) === canonical(intent.after)
    )
      continue;
    expanded = withNode(expanded, {
      ...current,
      attrs: { ...current.attrs, [intent.attr]: intent.after },
    });
    added += 1;
  }
  if (added === 0) return completion;
  const checked = validateCompletion({
    shape: 'edit',
    window: request.window,
    candidateText: print(expanded),
    authored,
  });
  return checked.kind === 'patch' ? checked : completion;
}
