import {
  CanvasTraceRecorder,
  type TraceCommitContextInput,
} from './CanvasTraceRecorder';
import type { TraceRef } from './traceTypes';
import type { InputVisualIdentity } from '../latency';

declare const causalContextTokenBrand: unique symbol;

export interface CausalFrameContextInput {
  readonly causeRef?: TraceRef;
  readonly sceneRevision?: number;
  readonly viewportRevision?: number;
  readonly inputSeq?: number;
  readonly gestureSeq?: number;
  readonly scenarioStepSeq?: number;
}

export interface CommittedFrameContext extends CausalFrameContextInput {
  readonly commitRef: TraceRef;
}

export interface CausalContextToken {
  readonly [causalContextTokenBrand]: true;
}

interface StackEntry {
  readonly token: CausalContextToken;
  readonly context: CausalFrameContextInput;
}

function mergeContext(
  parent: CausalFrameContextInput,
  child: CausalFrameContextInput,
): CausalFrameContextInput {
  return {
    ...((child.causeRef ?? parent.causeRef) === undefined
      ? {}
      : { causeRef: child.causeRef ?? parent.causeRef }),
    ...((child.sceneRevision ?? parent.sceneRevision) === undefined
      ? {}
      : { sceneRevision: child.sceneRevision ?? parent.sceneRevision }),
    ...((child.viewportRevision ?? parent.viewportRevision) === undefined
      ? {}
      : {
          viewportRevision: child.viewportRevision ?? parent.viewportRevision,
        }),
    ...((child.inputSeq ?? parent.inputSeq) === undefined
      ? {}
      : { inputSeq: child.inputSeq ?? parent.inputSeq }),
    ...((child.gestureSeq ?? parent.gestureSeq) === undefined
      ? {}
      : { gestureSeq: child.gestureSeq ?? parent.gestureSeq }),
    ...((child.scenarioStepSeq ?? parent.scenarioStepSeq) === undefined
      ? {}
      : { scenarioStepSeq: child.scenarioStepSeq ?? parent.scenarioStepSeq }),
  };
}

export class CausalContextStore {
  readonly #stack: StackEntry[] = [];

  enter(input: CausalFrameContextInput): CausalContextToken {
    const token = Object.freeze({}) as CausalContextToken;
    const context = Object.freeze(mergeContext(this.current(), input));
    this.#stack.push({ token, context });
    return token;
  }

  leave(token: CausalContextToken): void {
    const top = this.#stack.at(-1);
    if (top?.token !== token) {
      throw new Error('causal context token released out of order');
    }
    this.#stack.pop();
  }

  current(): CausalFrameContextInput {
    return { ...(this.#stack.at(-1)?.context ?? {}) };
  }

  commit(
    recorder: CanvasTraceRecorder,
    input: TraceCommitContextInput = {},
  ): CommittedFrameContext | null {
    const context = mergeContext(this.current(), input);
    const commitRef = recorder.recordCommitContext({
      ...context,
      ...(input.siteId === undefined ? {} : { siteId: input.siteId }),
      ...(input.facts === undefined ? {} : { facts: input.facts }),
    });
    if (commitRef === null) return null;
    return { commitRef, ...context };
  }

  /** Commit an indivisible input/scene/viewport identity into the frame wire. */
  commitVisual(
    recorder: CanvasTraceRecorder,
    identity: InputVisualIdentity,
    input: TraceCommitContextInput = {},
  ): CommittedFrameContext | null {
    return this.commit(recorder, { ...input, ...identity });
  }
}
