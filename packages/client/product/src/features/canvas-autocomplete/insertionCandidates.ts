import type { BaseNode } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import type { CanvasInsertion, CanvasSuggestion } from './continuation';
import {
  rankContextReferences,
  withSuggestionContext,
} from './contextEvidence';
import { proposeRecentEditCandidates } from './recentEditCandidates';
import { proposeStyleCandidates } from './styleCandidates';
import {
  proposeContextualCandidates,
  type ContextualCandidateInput,
} from './contextualCandidates';

const MAX_NODES = 128;
const geometry = (node: BaseNode) => node.components.transform;
const words = (name: string) => name.toLowerCase().replace(/\d+/g, '').trim();
const overlaps = (a: BaseNode, b: BaseNode) => {
  const x = geometry(a),
    y = geometry(b);
  return (
    x.x < y.x + y.width - 1 &&
    x.x + x.width > y.x + 1 &&
    x.y < y.y + y.height - 1 &&
    x.y + x.height > y.y + 1
  );
};
const ordinary = (node: BaseNode) => {
  const c = node.components;
  return (
    node.type !== 'slice' &&
    c.appearance.visible &&
    !c.appearance.locked &&
    !c.instance &&
    !c.componentSet &&
    !c.componentVariant &&
    !c.componentLayer
  );
};

/** Bounded, concrete additions; Jev decides whether the demonstrated structure fits. */
export function proposeInsertionCandidates(
  input: ContextualCandidateInput,
): readonly CanvasInsertion[] {
  const { page, doc, selectedId } = input;
  const graph = page.sceneGraph;
  const selected = graph.getNode(selectedId);
  if (
    !selected ||
    !ordinary(selected) ||
    [selected, ...graph.getAncestors(selectedId)].some(
      (node) =>
        node.components.transform.rotation ||
        node.components.transform.skew ||
        node.components.transform.flipHorizontal,
    ) ||
    graph.getAncestors(selectedId).some((n) => !ordinary(n))
  )
    return [];
  const proposals: CanvasInsertion[] = [];
  const children = (parentId: string | null) =>
    graph.getChildIds(parentId).flatMap((id) => {
      const node = graph.getNode(id);
      return node ? [node] : [];
    });
  const offer = (
    source: BaseNode,
    parentId: string | null,
    x: number,
    y: number,
    width: number,
    label: string,
    explanation: string,
    evidenceIds: string[],
    key: string,
    seriesAxis?: 'x' | 'y',
  ) => {
    if (
      source.components.transform.rotation ||
      source.components.transform.skew ||
      source.components.transform.flipHorizontal
    )
      return;
    if (proposals.length >= 6 || input.dismissed.has(key)) return;
    if (seriesAxis && proposals.filter((p) => p.seriesAxis).length >= 3) return;
    const destination = parentId ? graph.getNode(parentId) : null;
    if (destination?.components.children?.flexLayout) return;
    // Collect before cloning: a single large frame cannot allocate an unbounded preview.
    const originals: BaseNode[] = [];
    const visit = (node: BaseNode): boolean => {
      if (originals.length >= MAX_NODES || !ordinary(node)) return false;
      // Cross-parent token resolution is deliberately left to the property completion path.
      if (parentId !== source.parentId && node.components.valueSources)
        return false;
      originals.push(node);
      return children(node.id).every(visit);
    };
    if (!visit(source)) return;
    const nodes = deepCloneSubtree(
      {
        getNode: (id) => graph.getNode(id),
        getDescendants: () => originals.slice(1),
      },
      source.id,
      'independent',
    );
    const root = nodes[0]!;
    root.parentId = parentId;
    Object.assign(root.components.transform, { x, y, width });
    const parent = parentId ? graph.getNode(parentId) : null;
    const t = geometry(root);
    if (
      ![t.x, t.y, t.width, t.height].every(Number.isFinite) ||
      t.width <= 0 ||
      t.height <= 0
    )
      return;
    if (
      parent &&
      parent.type !== 'group' &&
      (t.x < 0 ||
        t.y < 0 ||
        t.x + t.width > geometry(parent).width ||
        t.y + t.height > geometry(parent).height)
    )
      return;
    if (
      children(parentId).some(
        (node) => node.components.appearance.visible && overlaps(root, node),
      )
    )
      return;
    if (
      proposals.some(
        (p) =>
          p.nodes[0]?.parentId === parentId &&
          p.nodes[0]?.name === source.name &&
          geometry(p.nodes[0]!).x === x &&
          geometry(p.nodes[0]!).y === y &&
          geometry(p.nodes[0]!).width === width,
      )
    )
      return;
    proposals.push({
      kind: 'insert',
      seriesAxis,
      id: `insert_${proposals.length}`,
      dismissKey: key,
      pageId: page.id,
      revision: doc.getRevision(),
      targetIds: [selectedId],
      evidenceIds,
      nodes,
      label,
      explanation,
      selectionMode: 'contextual',
      context: '',
      description: `${label}. ${explanation}. Adds ${nodes.length} nodes, preserving the example's content and style. Does not invent new text.`,
    });
  };

  // Continue a demonstrated row/column. Widths and styles need not be identical.
  {
    for (const axis of ['x', 'y'] as const) {
      const cross = axis === 'x' ? 'y' : 'x';
      const size = axis === 'x' ? 'width' : 'height';
      const t = geometry(selected);
      const previous = children(selected.parentId)
        .filter((node) => {
          const p = geometry(node);
          return (
            node.id !== selectedId &&
            ordinary(node) &&
            node.type === selected.type &&
            Math.abs(p[cross] - t[cross]) <= 4 &&
            p[axis] < t[axis]
          );
        })
        .sort((a, b) => geometry(b)[axis] - geometry(a)[axis])[0];
      if (!previous) {
        // A single new item can continue a convention demonstrated elsewhere on the page.
        const focus = input.entries.get(selectedId);
        const examples = focus
          ? rankContextReferences(input.entries, focus)
              .filter((n) => n.type === selected.type)
              .slice(0, 24)
          : [];
        const gaps = new Set<number>();
        for (const a of examples) {
          const b = examples.find(
            (other) =>
              other.parentId === a.parentId &&
              other.id !== a.id &&
              Math.abs(other[cross] - a[cross]) <= 4 &&
              other[axis] >= a[axis] + a[size],
          );
          if (!b) continue;
          const gap = Math.round(b[axis] - a[axis] - a[size]);
          if (gap > Math.max(a[size], b[size]) || gaps.has(gap)) continue;
          gaps.add(gap);
          const next = t[axis] + t[size] + gap;
          offer(
            selected,
            selected.parentId,
            axis === 'x' ? next : t.x,
            axis === 'y' ? next : t.y,
            t.width,
            `Add next ${axis === 'x' ? 'column' : 'row'} item`,
            `Use ${gap}px spacing from “${a.name}” and “${b.name}”`,
            [a.id, b.id, selectedId],
            `${selectedId}:insert:series:${axis}:${gap}`,
            axis,
          );
          if (gaps.size >= 2) break;
        }
        continue;
      }
      const p = geometry(previous);
      const gap = t[axis] - p[axis] - p[size];
      if (gap < 0 || gap > Math.max(t[size], p[size])) continue;
      const next = t[axis] + t[size] + gap;
      offer(
        selected,
        selected.parentId,
        axis === 'x' ? next : t.x,
        axis === 'y' ? next : t.y,
        t.width,
        `Add next ${axis === 'x' ? 'column' : 'row'} item`,
        `Based on “${selected.name}” · ${Math.round(gap)}px gap`,
        [previous.id, selectedId],
        `${selectedId}:insert:series:${axis}`,
        axis,
      );
    }
  }

  // Match a partial card/section to an existing one using shared child positions.
  const frame =
    selected.type === 'frame' ? selected : graph.getParent(selectedId);
  if (
    frame?.type === 'frame' &&
    ordinary(frame) &&
    !frame.components.children?.flexLayout
  ) {
    const own = children(frame.id);
    const f = geometry(frame);
    const focus = input.entries.get(frame.id);
    const ancestors = new Set(graph.getAncestors(frame.id).map((n) => n.id));
    const references = (
      focus ? rankContextReferences(input.entries, focus) : []
    )
      .filter(
        (n) =>
          n.type === 'frame' && !ancestors.has(n.id) && n.parentId !== frame.id,
      )
      .slice(0, 12);
    for (const entry of references) {
      const reference = graph.getNode(entry.id);
      if (!reference || !ordinary(reference)) continue;
      const r = geometry(reference),
        example = children(reference.id);
      if (
        !example.length ||
        example.length > 12 ||
        f.width <= 0 ||
        r.width <= 0 ||
        f.height <= 0 ||
        r.height <= 0
      )
        continue;
      const matched = new Set<string>();
      for (const node of own) {
        const t = geometry(node);
        const peer = example.find((other) => {
          const p = geometry(other);
          return (
            !matched.has(other.id) &&
            node.type === other.type &&
            Math.abs(t.x / f.width - p.x / r.width) < 0.15 &&
            Math.abs(t.y / f.height - p.y / r.height) < 0.15
          );
        });
        if (peer) matched.add(peer.id);
      }
      for (const missing of example.filter((n) => !matched.has(n.id))) {
        const t = geometry(missing);
        const x = t.x > r.width / 2 ? t.x + f.width - r.width : t.x;
        const y = t.y > r.height / 2 ? t.y + f.height - r.height : t.y;
        const width =
          !children(missing.id).length && t.width > r.width * 0.7
            ? t.width + f.width - r.width
            : t.width;
        offer(
          missing,
          frame.id,
          x,
          y,
          width,
          `Add “${missing.name}”`,
          `Complete “${frame.name}” using “${reference.name}”`,
          [reference.id, missing.id],
          `${frame.id}:insert:child:${words(missing.name)}:${missing.type}`,
        );
      }
    }
  }
  return proposals;
}

/** Both generators share one bounded decision, so insertion competes with property edits. */
export function proposeCanvasSuggestions(
  input: ContextualCandidateInput,
): readonly CanvasSuggestion[] {
  const properties = proposeContextualCandidates(input);
  const recent = proposeRecentEditCandidates(input);
  const additions = proposeInsertionCandidates(input);
  const styles = proposeStyleCandidates(input);
  const candidates: CanvasSuggestion[] = [...recent];
  // Interleave operation families so appearance is not starved by radius alternatives.
  for (let index = 0; index < 6; index++)
    for (const family of [styles, properties, additions]) {
      const candidate = family[index];
      if (candidate) candidates.push(candidate);
    }
  const keys = new Set<string>();
  const unique = candidates.filter((candidate) => {
    const key =
      candidate.kind === 'insert'
        ? candidate.dismissKey
        : `${candidate.targetIds.join(',')}:${candidate.property}:${candidate.after}`;
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
  return withSuggestionContext(input, unique.slice(0, 12));
}
