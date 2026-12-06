import {
  LocalScene,
  type SceneChangeSourceKind,
  type SceneGraph,
} from '@repo/engine/scene';
import type { NodeComponents } from '@repo/engine/nodes';
import {
  ArrivalStaging,
  type ArrivalAdmission,
  type ArrivalStagingHost,
} from '../../../src/core/arrivalStaging/ArrivalStaging';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import type { DirtyFlags } from '../../../src/types';
import {
  DecodedPoolV2,
  applyDeltaV2ToPool,
} from '../../render-core/delta/_deltaDecodeV2';

export interface StagingHarness {
  readonly graph: SceneGraph;
  readonly staging: ArrivalStaging;
  readonly serializer: DeltaSerializerV2;
  readonly pool: DecodedPoolV2;
  /** Ids each frame handed to the systems (what they would project/index). */
  readonly systemsSaw: Set<string>[];
  /** One live frame: flush, admit, serialize, apply to the mirror. */
  frame(admission?: ArrivalAdmission): void;
  /** Frames until no landing is in flight (or the cap). */
  settle(maxFrames?: number): number;
  dispose(): void;
}

/**
 * The engine's frame order around staging, without the engine: an independent
 * change reader stands in for the `DirtyTracker`, the decoded pool for
 * render-core's mirror.
 */
export function createStagingHarness(
  graph: SceneGraph,
  options: {
    threshold?: number;
    sliceNodes?: number;
    host?: Partial<ArrivalStagingHost>;
    /** The systems pass, between admission and the push (engine order). */
    onSystems?: (flags: DirtyFlags) => void;
    /** Hand the serializer the engine's position witness (POSITION records). */
    positionWitness?: boolean;
    /** Who every change comes from (a peer's arrival may stage in Flex). */
    arrivalSource?: SceneChangeSourceKind;
  } = {},
): StagingHarness {
  const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
  const reader = graph.createChangeReader();
  const marked: string[] = [];
  const staging = new ArrivalStaging(
    {
      getGraph: () => graph,
      getActivePageId: () => 'page',
      isEmitted: (id) => serializer.isEmitted(id),
      canAdmit: () => true,
      getEditingNodeId: () => null,
      isGestureActive: () => false,
      isGeometrySettled: () => true,
      requestFrame: () => {},
      markNodesDirty: (ids) => marked.push(...ids),
      ...options.host,
    },
    {
      threshold: options.threshold ?? 4,
      ...(options.sliceNodes !== undefined
        ? { sliceNodes: options.sliceNodes }
        : {}),
    },
  );
  // The graph binding's causal subscription.
  const stopSources = graph.subscribeAll(
    (_ids, batch) =>
      staging.noteChanges(
        batch.facts,
        options.arrivalSource ? { kind: options.arrivalSource } : batch.source,
      ),
    { causal: true },
  );
  serializer.setStagedArrivals(staging);
  const pool = new DecodedPoolV2();
  applyDeltaV2ToPool(pool, serializer.serializeBulk());
  reader.read();
  const systemsSaw: Set<string>[] = [];
  const frame = (admission: ArrivalAdmission = 'all'): void => {
    const nodes = new Set<string>();
    const nodeTouches = new Map<string, Set<keyof NodeComponents>>();
    const transformPositionOnly = new Map<string, boolean>();
    for (const [id, row] of reader.read()) {
      nodes.add(id);
      if (row.positionOnly !== undefined)
        transformPositionOnly.set(id, row.positionOnly);
      if (row.touched && row.touched.size > 0)
        nodeTouches.set(id, new Set(row.touched));
    }
    for (const id of marked.splice(0)) {
      nodes.add(id);
      nodeTouches.delete(id);
    }
    const flags: DirtyFlags = {
      isEmpty: nodes.size === 0,
      nodes,
      nodeTouches,
      transformPositionOnly,
      viewport: false,
      selection: false,
      background: false,
      cursor: false,
      editing: false,
      tokens: false,
      presence: false,
    };
    const admitted = staging.admit(flags, admission);
    systemsSaw.push(new Set(admitted.nodes));
    if (!admitted.isEmpty) options.onSystems?.(admitted);
    applyDeltaV2ToPool(
      pool,
      serializer.serializeIncremental(
        admitted.nodes,
        options.positionWitness ? admitted : undefined,
      ),
    );
  };
  return {
    graph,
    staging,
    serializer,
    pool,
    systemsSaw,
    frame,
    settle(maxFrames = 2000) {
      let frames = 0;
      while (staging.hasLandings() && frames < maxFrames) {
        frame();
        frames += 1;
      }
      // One more: what the last reveal handed the systems reaches the wire.
      frame();
      return frames;
    },
    dispose() {
      stopSources();
      staging.dispose();
      reader.dispose();
      serializer.dispose();
    },
  };
}
