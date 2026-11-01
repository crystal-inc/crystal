import { generateId } from '@repo/shared';
import type { SceneGraph } from '@repo/engine/scene';
import { findScenePage } from '../engine/scenePage';
import { captureSelectionSnapshot } from './captureSelection';
import { SceneGeometryProjection, SceneLiveEditSession } from '@repo/renderer';
import type { CanvasSession } from './canvasSession';
import type {
  LiveEditOwner,
  LiveEditSessionBinding,
} from './useLiveEditSession';
import { commitEditIntents } from './semanticEdits';

/** One mounted Properties panel owns one gesture controller and its captured Page. */
export function createCanvasLiveEditBinding(
  canvas: CanvasSession,
  graph: SceneGraph,
): LiveEditSessionBinding & { dispose(): void } {
  const page = findScenePage(canvas.document, graph);
  if (!page) throw new Error('Properties scene is not owned by its document');
  const state = {
    isEditable: canvas.state.isEditable,
    getGraph: () => graph,
    getActivePageId: () => page.id,
    getComponentIndex: () => canvas.document.componentIndex,
    commitEditIntents: (
      label: string,
      intents: readonly import('@repo/engine/operations').EditIntent[],
    ) =>
      commitEditIntents(
        label,
        intents,
        graph,
        canvas.document,
        () =>
          captureSelectionSnapshot(canvas.binding.state.selection.getState()),
        true,
      ),
  };
  let current: SceneLiveEditSession | null = null;
  let owner: LiveEditOwner | null = null;
  let label = 'Edit';
  const owns = (token?: LiveEditOwner) =>
    token === undefined || token === owner;
  const cancel = (token?: LiveEditOwner) => {
    if (!owns(token)) return;
    current?.cancel();
    current = null;
    owner = null;
  };
  const commit = async (nextLabel?: string, token?: LiveEditOwner) => {
    if (!owns(token)) return;
    const edit = current;
    current = null;
    owner = null;
    if (edit) await edit.commit(nextLabel ?? label);
  };
  const unsubscribeInvalidation =
    canvas.presence.subscribeLocalEditInvalidation?.(() => cancel());
  const binding: LiveEditSessionBinding & { dispose(): void } = {
    begin() {
      cancel();
      owner = Symbol('canvas-property-edit');
      if (canvas.binding.isCurrent()) {
        const scene = canvas.getLocalScene();
        current = new SceneLiveEditSession({
          state,
          geometry: new SceneGeometryProjection({
            getTextLayoutMetrics: canvas.getTextLayoutMetricsProvider,
          }),
          preview: scene
            ? {
                kind: 'local-scene',
                scene: scene.forOwner(owner),
                presence: canvas.presence,
                publishAuthoredEdit: true,
                gestureId: generateId(),
              }
            : { kind: 'none' },
        });
        current.begin();
      }
      return owner;
    },
    preview(intents, token) {
      if (owns(token)) current?.preview(intents);
    },
    write(nextLabel, intents, token) {
      if (!owns(token) || !canvas.binding.isCurrent()) return;
      if (current) {
        label = nextLabel;
        current.preview(intents);
      } else
        void commitEditIntents(
          nextLabel,
          intents,
          graph,
          canvas.document,
          () =>
            captureSelectionSnapshot(canvas.binding.state.selection.getState()),
          true,
        );
    },
    commit,
    cancel,
    dispose() {
      unsubscribeInvalidation?.();
      cancel();
    },
    end(token) {
      void commit(undefined, token).catch((error) =>
        console.error('[canvas-property-edit]', error),
      );
    },
  };
  return binding;
}
