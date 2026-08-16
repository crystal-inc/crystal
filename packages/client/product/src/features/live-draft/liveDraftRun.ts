import type {
  LocalSceneView,
  OverlayOwner,
  OwnedLocalScene,
} from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import type { DraftGatewayV1, DraftViewEventV1 } from './contract';
import {
  buildSlotNodes,
  type DraftSlotPlacementV1,
  type DraftSlotSpecV1,
} from './draftSlots';

/**
 * ONE draft run: project while the model works, commit only if it produces something.
 *
 * The load-bearing promise is that the committed `SceneGraph` is not written at all until the
 * candidate arrives. Slots are drawn onto the editor's `LocalScene`, whose enforced invariant is
 * that it never mutates the scene it overlays — so "nothing was committed" is a property of where
 * the drawing goes, not of a rule this file remembers to follow.
 *
 * This module holds no React. The hook in `useLiveDraft.ts` is a binding over it, which is what
 * lets the run's whole state machine — including the ordering around the commit — be driven in a
 * plain unit test with no renderer and no server.
 */

export type LiveDraftCandidateV1 = Extract<
  DraftViewEventV1,
  { kind: 'candidate' }
>;

/**
 * What the surface may say about a run.
 *
 * There is no `percent`, no stage, and no estimate: a slot states a planned goal and whether that
 * section completed, and those are the only two facts the stream actually carries.
 */
export type LiveDraftStateV1 =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'drafting'; slots: readonly DraftSlotSpecV1[] }>
  | Readonly<{ kind: 'kept'; rootIds: readonly string[] }>
  | Readonly<{ kind: 'failed' }>;

export interface LiveDraftDependenciesV1 {
  readonly gateway: DraftGatewayV1;
  /**
   * The live overlay, or `null` before the engine mounts. Injected rather than read from
   * `currentLocalScene` so this run is testable without an engine; the composer wires the module
   * accessor at the mount point.
   */
  readonly getLocalScene: () => LocalSceneView | null;
  readonly getDoc: () => WorkspaceDoc | null;
  /** Where the slot column sits in world space. Never derived from the plan. */
  readonly getSlotPlacement: () => DraftSlotPlacementV1;
  readonly applyCandidate: (input: {
    readonly doc: WorkspaceDoc;
    readonly candidate: LiveDraftCandidateV1;
  }) => Promise<readonly string[]>;
  readonly select: (rootIds: readonly string[]) => void;
  readonly focus: (rootIds: readonly string[]) => void;
}

export interface LiveDraftRunV1 {
  getState(): LiveDraftStateV1;
  subscribe(listener: () => void): () => void;
  start(prompt: string): void;
  cancel(): void;
  dispose(): void;
}

/**
 * The overlay owner for draft slots. A symbol rather than a string because `LocalScene` keys owners
 * by identity, and a symbol cannot be collided with by another feature choosing the same name.
 */
const LIVE_DRAFT_OVERLAY_OWNER: OverlayOwner = Symbol('live-draft-slots');

const IDLE: LiveDraftStateV1 = Object.freeze({ kind: 'idle' });
const FAILED: LiveDraftStateV1 = Object.freeze({ kind: 'failed' });

interface Session {
  readonly controller: AbortController;
  /**
   * Set once the candidate has started landing in the document. A cancel after that point is
   * refused rather than honoured: the write is already under way and cannot be un-asked for, so
   * accepting the cancel would leave the surface saying `idle` about a document that changed.
   */
  committing: boolean;
}

export function createLiveDraftRun(
  dependencies: LiveDraftDependenciesV1,
): LiveDraftRunV1 {
  let state: LiveDraftStateV1 = IDLE;
  const listeners = new Set<() => void>();
  let active: Session | null = null;
  let disposed = false;

  let owned: OwnedLocalScene | null = null;
  let ownedScene: LocalSceneView | null = null;
  let projectedIds: readonly string[] = [];

  const setState = (next: LiveDraftStateV1): void => {
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const clearProjection = (): void => {
    owned?.clear();
    owned = null;
    ownedScene = null;
    projectedIds = [];
  };

  const project = (slots: readonly DraftSlotSpecV1[]): void => {
    const scene = dependencies.getLocalScene();
    if (scene === null) return;
    // A rebound engine invalidates every outstanding capability, so re-acquire whenever the overlay
    // instance is not the one this projection was built against.
    if (owned === null || ownedScene !== scene) {
      clearProjection();
      owned = scene.forOwner(LIVE_DRAFT_OVERLAY_OWNER);
      ownedScene = scene;
    }
    const capability = owned;
    // `buildSlotNodes` allocates per label, so it is called here — once per plan or state change —
    // and never on a render or a frame.
    const nodes = buildSlotNodes(slots, dependencies.getSlotPlacement());
    const stale = projectedIds;
    capability.batch(() => {
      for (const id of stale) capability.remove(id);
      for (const node of nodes) capability.addGhost(node, node.parentId);
    });
    projectedIds = nodes.map((node) => node.id);
  };

  const fail = (session: Session): void => {
    if (active !== session) return;
    clearProjection();
    active = null;
    setState(FAILED);
  };

  const keep = async (
    session: Session,
    candidate: LiveDraftCandidateV1,
  ): Promise<void> => {
    session.committing = true;
    const doc = dependencies.getDoc();
    // The projection comes off FIRST. Applying underneath live slots would show the design and its
    // placeholders at the same time, and a clear that ran afterwards would leave the canvas holding
    // both for the length of the write.
    clearProjection();
    if (doc === null) {
      fail(session);
      return;
    }
    let rootIds: readonly string[];
    try {
      rootIds = await dependencies.applyCandidate({ doc, candidate });
    } catch {
      fail(session);
      return;
    }
    if (active !== session) return;
    active = null;
    setState(Object.freeze({ kind: 'kept' as const, rootIds }));
    try {
      dependencies.select(rootIds);
      dependencies.focus(rootIds);
    } catch (error) {
      console.warn('Draft was kept but could not be focused', error);
    }
  };

  const consume = async (session: Session, prompt: string): Promise<void> => {
    let slots: readonly DraftSlotSpecV1[] = [];
    try {
      for await (const event of dependencies.gateway.generate(
        prompt,
        session.controller.signal,
      )) {
        if (active !== session) return;
        switch (event.kind) {
          case 'planned': {
            slots = event.sections.map((section) => ({
              sectionId: section.id,
              intent: section.intent,
              complete: false,
            }));
            project(slots);
            setState(Object.freeze({ kind: 'drafting' as const, slots }));
            break;
          }
          case 'section-complete': {
            const next = slots.map((slot) =>
              slot.sectionId === event.sectionId
                ? { ...slot, complete: true }
                : slot,
            );
            // A completion for a section nobody planned changes nothing, and rebuilding the
            // projection for it would allocate a document per label for no reason.
            if (next.every((slot, index) => slot === slots[index])) break;
            slots = next;
            project(slots);
            setState(Object.freeze({ kind: 'drafting' as const, slots }));
            break;
          }
          case 'candidate':
            await keep(session, event);
            return;
          case 'failed':
            fail(session);
            return;
        }
      }
    } catch {
      // The gateway's contract is to end a broken stream with `failed`; a throw that escapes it is
      // still a run that produced nothing, and is reported as one.
    }
    // The stream ended without a candidate and without saying why. Nothing was produced, so the
    // only honest report is that the draft failed.
    fail(session);
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: (prompt) => {
      if (disposed) return;
      // Refused, not queued: a second run would project a second plan over the first, and the user
      // asked for one draft.
      if (active !== null) return;
      const session: Session = {
        controller: new AbortController(),
        committing: false,
      };
      active = session;
      setState(Object.freeze({ kind: 'drafting' as const, slots: [] }));
      void consume(session, prompt);
    },
    cancel: () => {
      const session = active;
      if (session === null || session.committing) return;
      session.controller.abort();
      active = null;
      clearProjection();
      setState(IDLE);
    },
    dispose: () => {
      disposed = true;
      active?.controller.abort();
      active = null;
      clearProjection();
      listeners.clear();
    },
  };
}
