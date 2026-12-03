import { useMemo, useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { sceneTargetKey } from '@repo/engine/scene';
import type { Paint } from '@repo/paint';
import type { ValueSource } from '@repo/engine/nodes';
import { notify } from '@repo/ui-kit/feedback/notify';
import {
  useSceneGraph,
  useSelectedScene,
  useScenePageId,
} from '@/features/editor/core/hooks';
import { useSceneDependencyRevision } from '@/features/editor/core/hooks/sceneDependencies';
import { collectSelectionSubtreeDependencies } from '@/features/editor/core/engine/sceneDependencies';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { getCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import {
  collectSelectionColorSteps,
  type SelectionColor,
} from '@/features/editor/core/operations/selection-colors/collectSelectionColors';
import {
  SelectionColorEditSession,
  bindSelectionColor,
  createSelectionColorWrites,
} from '@/features/editor/core/operations/selection-colors/SelectionColorEditSession';
import { useTokenEditor } from '@/features/tokens/panel/editor/useTokenEditor';
import { colorTokenValue } from '@/features/editor/core/values/binding';
import { remainingSelectionColors } from '@/features/editor/core/operations/selection-colors/remainingSelectionColors';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useWorkspacePresence } from '@/features/editor/core/workspace/collaboration/useWorkspacePresence';
import {
  offersSelectionColors,
  reachesAcrossLayers,
} from '@/features/editor/core/operations/selection-colors/offersSelectionColors';
import {
  createInspectorWork,
  useInspectorWork,
} from '@/features/editor/core/hooks/inspectorWork';

const NO_COLORS: readonly SelectionColor[] = [];

/** What one write record answers for: a document, the graph read and a selection on one page. */
interface SelectionColorScope {
  readonly doc: Parameters<typeof createSelectionColorWrites>[0]['doc'];
  readonly graph: object;
  readonly pageId: string;
  readonly selectionKey: string;
}

const sameScope = (left: SelectionColorScope, right: SelectionColorScope) =>
  left.doc === right.doc &&
  left.graph === right.graph &&
  left.pageId === right.pageId &&
  left.selectionKey === right.selectionKey;

/** Derived color rows; the active edit owns a snapshot of their exact slots. */
export function useSelectionColors() {
  const doc = useWorkspaceDoc();
  const canvas = useOptionalCanvasSession();
  const presence = useWorkspacePresence();
  const { targets, addresses, graph } = useSelectedScene('except-position');
  const pageId = useScenePageId();
  const selectionKey = `${pageId}:${addresses.map(sceneTargetKey).join('|')}`;
  const session = useRef<SelectionColorEditSession | null>(null);
  const tokenEditor = useTokenEditor();
  // Moves only for a change inside the selected subtrees or a component
  // source they render: what the color walk reads.
  const committedGraph = useSceneGraph();
  const revision = useSceneDependencyRevision(
    doc,
    committedGraph,
    selectionKey,
    (dependencies, current) =>
      collectSelectionSubtreeDependencies(current, addresses, dependencies),
    true,
  );
  // This view's own record for one document, page and selection: its last
  // writes, and whether only this document's own edits reached the colours
  // since a row was read — such a row may still edit. The view holds one
  // record at a time: the walk and the edits take the one for their scope,
  // and taking another disposes the one held, so none is left listening.
  const ownWrites = useRef<{
    readonly scope: SelectionColorScope;
    readonly writes: ReturnType<typeof createSelectionColorWrites>;
  } | null>(null);
  const writesOf = (scope: SelectionColorScope) => {
    const held = ownWrites.current;
    if (held && sameScope(held.scope, scope)) return held.writes;
    held?.writes.dispose();
    const writes = createSelectionColorWrites({ doc: scope.doc, pageId: scope.pageId });
    ownWrites.current = { scope, writes };
    return writes;
  };
  // A StrictMode remount stops and resumes the record a walk already started.
  useMountEffect(() => {
    ownWrites.current?.writes.revive();
    return () => ownWrites.current?.writes.dispose();
  });
  const colorWork = useMemo(
    () =>
      createInspectorWork(function* () {
        if (!graph || !pageId) return NO_COLORS;
        const read = writesOf({ doc, graph, pageId, selectionKey }).observe();
        const colors = yield* collectSelectionColorSteps({
          pageId,
          graph,
          components: doc.componentIndex,
          targets: addresses,
        });
        read(colors);
        return colors;
      }),
    // The address values are identical for this key, and `revision` restarts
    // the same work, so the mounted rows keep their last result meanwhile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, graph, pageId, selectionKey],
  );
  const { value, pending } = useInspectorWork(colorWork, revision);
  const colors = value ?? NO_COLORS;
  useMountEffect(() => () => session.current?.cancel());
  const report = (error: unknown) =>
    notify(
      error instanceof Error
        ? error.message
        : 'Unable to change selection colors',
      { severity: 'error' },
    );
  const writesFor = () =>
    graph && pageId ? writesOf({ doc, graph, pageId, selectionKey }) : undefined;
  const createSession = (entry: SelectionColor) => {
    if (!pageId) throw new Error('The selection is no longer available');
    return new SelectionColorEditSession({
      doc,
      pageId,
      entry,
      writes: writesFor(),
      localScene: canvas
        ? canvas.getLocalScene()
        : getCurrentLocalScene(presence),
    });
  };
  return {
    colors,
    pending,
    colorsForPinned(entry: SelectionColor) {
      return graph && pageId
        ? remainingSelectionColors({
            scope: { pageId, graph, components: doc.componentIndex },
            colors,
            pinned: entry,
          })
        : [];
    },
    tokenEditor,
    // Not for one layer whose colours are all its own Fill / Stroke rows.
    // Held while a selection across layers has its first walk running, so
    // the section does not drop out and pop back in.
    visible:
      graph !== null &&
      (offersSelectionColors(targets, graph, colors) ||
        (value === undefined && reachesAcrossLayers(targets, graph))),
    selectionKey,
    begin(entry: SelectionColor) {
      session.current?.cancel();
      session.current = createSession(entry);
    },
    change(entry: SelectionColor, paint: Paint, opacity: number) {
      try {
        if (session.current) session.current.preview(paint, opacity);
        else {
          const edit = createSession(entry);
          edit.preview(paint, opacity);
          void edit.commit().catch(report);
        }
      } catch (error) {
        report(error);
      }
    },
    end() {
      const edit = session.current;
      session.current = null;
      if (edit) void edit.commit().catch(report);
    },
    cancel() {
      session.current?.cancel();
      session.current = null;
    },
    bind(
      entry: SelectionColor,
      path: string | null,
      sample?: { stopId?: string; source?: ValueSource },
    ) {
      if (pageId)
        void bindSelectionColor({
          doc,
          pageId,
          entry,
          path,
          writes: writesFor(),
          ...sample,
        }).catch(report);
    },
    createToken(
      entry: SelectionColor,
      paint: Paint,
      anchor: HTMLElement,
      stopId?: string,
    ) {
      const value = colorTokenValue(paint);
      if (!value || !pageId) return;
      void tokenEditor.openCreate({
        type: 'color',
        prefix: null,
        value,
        anchor: anchor.getBoundingClientRect(),
        trigger: anchor,
        returnFocus: null,
        onCreated: (token) => {
          void bindSelectionColor({
            doc,
            pageId,
            entry,
            path: token.name,
            writes: writesFor(),
            ...(stopId === undefined ? {} : { stopId }),
          }).catch(report);
        },
      });
    },
  };
}
