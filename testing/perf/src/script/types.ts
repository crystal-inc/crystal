/**
 * A scenario script, as data. Every step carries a `phase` label: the axis a caller groups
 * counters by. It is NOT an id: nothing requires it unique within a script.
 */
export type Step = (
  | {
      kind: 'pointer';
      phase: string;
      from: [number, number];
      to: [number, number];
      steps: number;
      /** Additional work-count window from pointerup through the next settle.
       * It overlaps the gesture/settle phases, which retain their existing meaning. */
      releasePhase?: string;
      buttons?: number;
      shift?: boolean;
      /**
       * When true, dispatches ONLY the interpolated `pointermove`s: no bracketing down/up,
       * matching how a real hover never fires either. `buttons` is ignored; `from` itself is
       * visited by a real `pointermove` since there is no `pointerdown` to carry it.
       */
      hover?: boolean;
    }
  | {
      kind: 'key';
      phase: string;
      key: string;
      ctrl?: boolean;
      shift?: boolean;
      repeat?: number;
    }
  | {
      kind: 'camera';
      phase: string;
      x: number;
      y: number;
      scale: number;
      frames: number;
    }
  | {
      kind: 'tool';
      phase: string;
      /** Delegates through the injected `CanvasStateProvider`, the same seam `camera` uses:
       *  `useToolShortcuts` is a React hook `bootEditor` never mounts, so this reaches the
       *  same store one layer lower instead. */
      tool: string;
      subTool?: string;
    }
  | { kind: 'resize-node'; phase: string; nodeId: string; width: number }
  | {
      kind: 'depart-remove';
      phase: string;
      /** Removed with its whole subtree inside one departure, as a parted remote write does. */
      rootId: string;
      /** Nodes each part removes, children before parents; a frame runs after each part. */
      nodesPerPart: number;
    }
  | {
      kind: 'history';
      phase: string;
      /** The editor's own undo/redo operation, preview of a large move included. */
      action: 'undo' | 'redo';
    }
  | { kind: 'idle'; phase: string; frames: number }
  | { kind: 'settle'; phase: string; maxFrames: number }
) & {
  /** Fail the script on its declared scene if it stopped exercising the intended selection. */
  expectSelectionCount?: number;
};

export interface Script {
  id: string;
  /** A `SCENE_MANIFEST` id: the runner loads it, and the interpreter uses it
   *  only to scope `expectSelectionCount` to this script's declared scene. */
  scene: string;
  /** Seed the same source and consumers before opening the measured window. */
  fixture?: 'variant' | 'flex-page' | 'token-bindings';
  /**
   * Measure opening the scene as a stored file, from the first frame until the loop sleeps,
   * under this phase. Omitted, the scene is loaded and settled before anything is counted.
   */
  openPhase?: string;
  steps: Step[];
}

export interface StepOutcome {
  phase: string;
  executed: boolean;
  /** Why an unexecuted step was skipped instead of run. */
  skipReason?: string;
  /** Kind-specific fact about HOW a step completed. Today only `settle` emits one: quiesced
   *  vs. hit `maxFrames`, so a capped run can't be misread as a fast one. */
  note?: string;
}
