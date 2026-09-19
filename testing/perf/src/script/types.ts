/**
 * A scenario script, as data.
 *
 * Every step carries a `phase` label — the name a `StepOutcome` reports back
 * under, and the axis a caller groups counters by (e.g. "how many bytes did
 * the `drag` phase alone cost"). It is NOT an id: nothing requires it unique
 * within a script, and a caller that wants per-occurrence attribution reads
 * `StepOutcome[]` positionally instead.
 */
export type Step =
  | {
      kind: 'pointer';
      phase: string;
      from: [number, number];
      to: [number, number];
      steps: number;
      buttons?: number;
      shift?: boolean;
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
  | { kind: 'idle'; phase: string; frames: number }
  | { kind: 'settle'; phase: string; maxFrames: number };

export interface Script {
  id: string;
  /** A `SCENE_MANIFEST` id — inert to the interpreter; the runner that loads
   *  a scene before executing a script's steps reads this, `runScript` does
   *  not. */
  scene: string;
  steps: Step[];
}

export interface StepOutcome {
  phase: string;
  executed: boolean;
  /** Why an unexecuted step was skipped instead of run. */
  skipReason?: string;
  /**
   * An executed step's own kind-specific fact about HOW it completed, beyond
   * plain success. Today only `settle` emits one — whether it reached
   * quiescence (`pending() === 0`) or exhausted `maxFrames` with queued work
   * still pending are two different facts, and a caller measuring "time to
   * quiescence" must be able to tell which one it got rather than read a
   * capped run as a fast one.
   */
  note?: string;
}
