import { asPureReference, preparePropertySource } from '@repo/engine/tokens';
import {
  getNodeAwareResolutionSnapshot,
  type WorkspaceDoc,
  type WorkspacePage,
} from '@repo/workspace';
import { IDENTITY_AFFINE, nodeWorldAffine } from '@repo/engine/geometry';
import { continuationNode, type CanvasContinuation } from './continuation';
import { continuationIntent, type ContinuationProperty } from './properties';
import type { ContextElement } from './contextIndex';
import type { CanvasWorkflowContext } from './activityMemory';
import {
  rankContextReferences,
  withSuggestionContext,
} from './contextEvidence';

export interface CanvasActivity {
  readonly kind: 'created' | 'edited';
  readonly nodeId: string;
  readonly name: string;
  readonly changes: Readonly<
    Record<string, { before: unknown; after: unknown }>
  >;
}

export interface ContextualCandidateInput {
  readonly doc: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly entries: ReadonlyMap<string, ContextElement>;
  readonly selectedId: string;
  readonly selectedIds?: readonly string[];
  readonly history: readonly CanvasActivity[];
  readonly workflow?: CanvasWorkflowContext;
  readonly protectedProperties: ReadonlySet<string>;
  readonly dismissed: ReadonlySet<string>;
  readonly invoked?: boolean;
}

export function contextualCandidateKey(
  nodeId: string,
  property: ContinuationProperty,
  after: number,
) {
  return `${nodeId}:${property}:${after}`;
}

/** Recall is intentionally broader than equality. Jev decides which reference role fits. */
export function proposeContextualCandidates(
  input: ContextualCandidateInput,
): readonly CanvasContinuation[] {
  const { doc, page, entries, selectedId, history } = input;
  const graph = page.sceneGraph;
  const selected = graph.getNode(selectedId);
  const focus = entries.get(selectedId);
  const target = selected && continuationNode(graph, selected);
  if (!selected || !focus || !target || (!history.length && !input.invoked))
    return [];
  const references = rankContextReferences(entries, focus).slice(0, 12);
  const candidates: CanvasContinuation[] = [];
  const append = (
    property: ContinuationProperty,
    after: number,
    evidence: readonly ContextElement[],
    label: string,
    explanation: string,
    intents?: CanvasContinuation['intents'],
  ) => {
    const before = target.values[property];
    if (
      before === null ||
      !Number.isFinite(after) ||
      Math.abs(before - after) <
        (property === 'opacity' || property === 'cornerSmoothing'
          ? 0.005
          : 0.5) ||
      !target.eligible.includes(property)
    )
      return;
    if (
      input.protectedProperties.has(`${selectedId}:${property}`) ||
      input.dismissed.has(contextualCandidateKey(selectedId, property, after))
    )
      return;
    if (candidates.some((c) => c.property === property && c.after === after))
      return;
    const parentWorld = selected.parentId
      ? nodeWorldAffine(graph, selected.parentId)
      : IDENTITY_AFFINE;
    const delta = after - before;
    const previewWorld =
      property === 'x' || property === 'y'
        ? {
            ...target.world,
            tx:
              target.world.tx +
              delta * (property === 'x' ? parentWorld.a : parentWorld.c),
            ty:
              target.world.ty +
              delta * (property === 'x' ? parentWorld.b : parentWorld.d),
          }
        : target.world;
    candidates.push({
      id: `context_${candidates.length}`,
      pageId: page.id,
      revision: doc.getRevision(),
      property,
      before,
      after,
      targetIds: [selectedId],
      targets: [target],
      evidenceIds: evidence.map((n) => n.id),
      label,
      explanation,
      description: `${label}. ${explanation}. Evidence: ${evidence.map((n) => n.id).join(', ')}.`,
      context: '',
      selectionMode: 'contextual',
      previewWorld,
      intents: intents ?? [continuationIntent(selectedId, property, after)],
    });
  };
  // Token references are prepared for the TARGET's theme, never copied as a literal.
  for (const reference of references) {
    if (candidates.length >= 6) break;
    if (reference.radius === null || reference.radius < 0) continue;
    const source = reference.radiusSource;
    const pure = source ? asPureReference(source) : null;
    let radius = reference.circular
      ? Math.min(focus.width, focus.height) / 2
      : reference.radius;
    let intents: CanvasContinuation['intents'];
    if (source && !pure) continue;
    if (pure && source) {
      const sceneTarget = { kind: 'node', nodeId: selectedId } as const;
      const snapshot = getNodeAwareResolutionSnapshot(
        doc,
        page.id,
        sceneTarget,
      );
      const prepared = preparePropertySource({
        sceneTarget,
        bindingTarget: { kind: 'cornerRadius', field: 'all' },
        authoredSource: source,
        tokenSnapshot: {
          values: new Map(
            [...snapshot.flatContext].map(([path, token]) => [
              path,
              token.value,
            ]),
          ),
          enabledPaths: snapshot.enabledPaths,
        },
        environment: { baseFontSize: doc.tokenStore.getBaseFontSize() },
        currentNode: selected,
      });
      if (!prepared.ok || typeof prepared.value.resolvedValue !== 'number')
        continue;
      radius = prepared.value.resolvedValue;
      intents = prepared.value.intents;
    }
    const label =
      reference.circular && !pure
        ? 'Use circular corners'
        : `Set corner radius to ${radius}${pure ? ` · ${source}` : ''}`;
    append(
      'cornerRadius',
      radius,
      [reference],
      label,
      `Match “${reference.name}” in ${reference.path.join(' / ') || 'this page'}`,
      intents,
    );
  }
  for (const reference of references) {
    append(
      'opacity',
      reference.opacity,
      [reference],
      `Set opacity to ${Math.round(reference.opacity * 100)}%`,
      `Match “${reference.name}”`,
    );
    if (reference.smoothing !== null)
      append(
        'cornerSmoothing',
        reference.smoothing,
        [reference],
        `Set corner smoothing to ${reference.smoothing}`,
        `Match “${reference.name}”`,
      );
  }
  // Existing local gaps and alignment, not arbitrary coordinates guessed by a model.
  const parent = graph.getParent(selectedId);
  if (
    !parent?.components.children?.flexLayout &&
    target.eligible.includes('x') &&
    target.eligible.includes('y')
  ) {
    const siblings = references.filter(
      (n) =>
        n.parentId === focus.parentId &&
        graph.getNode(n.id)?.components.transform.rotation === 0,
    );
    if (selected.components.transform.rotation === 0) {
      for (const axis of ['x', 'y'] as const) {
        const cross = axis === 'x' ? 'y' : 'x';
        const size = axis === 'x' ? 'width' : 'height';
        const crossSize = axis === 'x' ? 'height' : 'width';
        const ordered = siblings
          .filter(
            (n) =>
              Math.abs(n[cross] - focus[cross]) <=
              Math.max(12, Math.min(n[crossSize], focus[crossSize]) / 3),
          )
          .sort((a, b) => a[axis] - b[axis]);
        for (let i = Math.max(1, ordered.length - 1); i < ordered.length; i++) {
          const a = ordered[i - 1]!;
          const b = ordered[i]!;
          const gap = b[axis] - a[axis] - a[size];
          if (
            gap < 0 ||
            gap > Math.max(a[size], b[size]) ||
            focus[axis] < b[axis] + b[size]
          )
            continue;
          const after = Math.round(b[axis] + b[size] + gap);
          if (Math.abs(after - focus[axis]) > Math.max(48, focus[size] / 2))
            continue;
          append(
            axis,
            after,
            [a, b],
            `Continue ${gap}px ${axis === 'x' ? 'horizontal' : 'vertical'} spacing`,
            `Use the gap between “${a.name}” and “${b.name}”`,
          );
          if (
            Math.abs(a[cross] - b[cross]) < 1 &&
            Math.abs(focus[cross] - b[cross]) <= 24
          )
            append(
              cross,
              b[cross],
              [a, b],
              `Align with ${axis === 'x' ? 'row' : 'column'}`,
              `Align with “${a.name}” and “${b.name}”`,
            );
          break;
        }
      }
    }
  }
  return withSuggestionContext(input, candidates.slice(0, 10)).filter(
    (candidate): candidate is CanvasContinuation => candidate.kind !== 'insert',
  );
}
