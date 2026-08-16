import type { BaseNode } from '@repo/engine/nodes';
import type { Bounds } from '@repo/engine/geometry';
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
 *
 * `committing` is the one thing `drafting` says beyond the slots, and it is here rather than in a
 * fifth state because it changes what ONE affordance can do, not what phase the run is in — every
 * consumer asking "is a draft running" would otherwise have to learn two answers. Without it the
 * surface renders an enabled Cancel during exactly the window in which `cancel()` refuses, which is
 * an affordance lying about itself.
 */
export type LiveDraftStateV1 =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{
      kind: 'drafting';
      slots: readonly DraftSlotSpecV1[];
      committing: boolean;
    }>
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
  /**
   * Where the slot column goes. Read exactly ONCE per run and frozen on the session, because the
   * same value has to reach both the projection and the committed candidate — computed twice, the
   * design would land where the placeholders were not, and the preview would have been a lie about
   * location. `slotPlacement.ts` holds the rule the composer wires in.
   */
  readonly getSlotPlacement: () => DraftSlotPlacementV1;
  readonly applyCandidate: (input: {
    readonly doc: WorkspaceDoc;
    readonly candidate: LiveDraftCandidateV1;
    readonly placement: DraftSlotPlacementV1;
  }) => Promise<readonly string[]>;
  readonly select: (rootIds: readonly string[]) => void;
  readonly focus: (rootIds: readonly string[]) => void;
  /**
   * Bring a world-space rectangle into view. Separate from `focus` because slots are GHOSTS: they
   * exist only on the overlay, and the product's `focusNodes` resolves its bounds through the
   * committed graph, where a ghost id finds nothing and the call silently does nothing.
   */
  readonly focusBounds: (bounds: Bounds) => void;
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
  placement: DraftSlotPlacementV1 | null;
}

/** The union of the projected slot frames, which are the only top-level nodes `buildSlotNodes` emits. */
function slotColumnBounds(nodes: readonly BaseNode[]): Bounds | null {
  const boxes = nodes
    .filter((node) => node.parentId === null)
    .map((node) => node.components.transform);
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  return {
    x: left,
    y: top,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - left,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - top,
  };
}

export function createLiveDraftRun(
  dependencies: LiveDraftDependenciesV1,
): LiveDraftRunV1 {
  let state: LiveDraftStateV1 = IDLE;
  const listeners = new Set<() => void>();
  let active: Session | null = null;

  let owned: OwnedLocalScene | null = null;
  let ownedScene: LocalSceneView | null = null;
  let projectedIds: readonly string[] = [];

  const setState = (next: LiveDraftStateV1): void => {
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const publishDrafting = (
    session: Session,
    slots: readonly DraftSlotSpecV1[],
  ): void => {
    setState(
      Object.freeze({
        kind: 'drafting' as const,
        slots,
        committing: session.committing,
      }),
    );
  };

  const clearProjection = (): void => {
    owned?.clear();
    owned = null;
    ownedScene = null;
    projectedIds = [];
  };

  const placementFor = (session: Session): DraftSlotPlacementV1 =>
    (session.placement ??= dependencies.getSlotPlacement());

  const project = (
    session: Session,
    slots: readonly DraftSlotSpecV1[],
  ): readonly BaseNode[] => {
    const scene = dependencies.getLocalScene();
    if (scene === null) return [];
    // A different overlay instance means the old one still holds this projection; release it there
    // before building a new one.
    if (ownedScene !== null && ownedScene !== scene) clearProjection();
    // Re-acquired unconditionally, and NOT guarded by an instance comparison. `LocalScene.rebind`
    // clears every owner token on the SAME instance — which is what a page switch does, through
    // `RenderCoreGraphBinding.ensureGraph` — so an identity check is false in exactly the case the
    // guard would exist for, and the held capability's `assertActive` would throw. `forOwner` reuses
    // a live token and mints a fresh one after a release, so calling it every time is idempotent.
    const capability = scene.forOwner(LIVE_DRAFT_OVERLAY_OWNER);
    owned = capability;
    ownedScene = scene;
    // `buildSlotNodes` allocates per label, so it is called here — once per plan or state change —
    // and never on a render or a frame.
    const nodes = buildSlotNodes(slots, placementFor(session));
    const stale = projectedIds;
    capability.batch(() => {
      for (const id of stale) capability.remove(id);
      for (const node of nodes) capability.addGhost(node, node.parentId);
    });
    projectedIds = nodes.map((node) => node.id);
    return nodes;
  };

  const fail = (session: Session): void => {
    if (active !== session) return;
    clearProjection();
    active = null;
    setState(FAILED);
  };

  const keep = async (
    session: Session,
    slots: readonly DraftSlotSpecV1[],
    candidate: LiveDraftCandidateV1,
  ): Promise<void> => {
    const doc = dependencies.getDoc();
    // The projection comes off FIRST. Applying underneath live slots would show the design and its
    // placeholders at the same time, and a clear that ran afterwards would leave the canvas holding
    // both for the length of the write.
    clearProjection();
    session.committing = true;
    publishDrafting(session, slots);
    if (doc === null) {
      fail(session);
      return;
    }
    let rootIds: readonly string[];
    try {
      rootIds = await dependencies.applyCandidate({
        doc,
        candidate,
        placement: placementFor(session),
      });
    } catch (error) {
      // The applier refuses a candidate for reasons only it can name — an unplaceable instance
      // root, a bundle carrying bytes that are not a font, a diagnostic from the executor. The user
      // is told the draft could not be produced, which is all they can act on; the reason has to
      // reach the console or it exists nowhere.
      if (!session.controller.signal.aborted) {
        console.warn('Draft candidate could not be applied', error);
      }
      fail(session);
      return;
    }
    // Only a `dispose` can have replaced the session by now — `cancel` is refused while committing.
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
            const nodes = project(session, slots);
            publishDrafting(session, slots);
            // The column sits clear of everything already on the page, so a panned user would
            // otherwise watch a draft they cannot see.
            const bounds = slotColumnBounds(nodes);
            if (bounds !== null) dependencies.focusBounds(bounds);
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
            project(session, slots);
            publishDrafting(session, slots);
            break;
          }
          case 'candidate':
            await keep(session, slots, event);
            return;
          case 'failed':
            fail(session);
            return;
        }
      }
    } catch (error) {
      // The gateway's contract is to end a broken stream with `failed`; a throw that escapes it is
      // still a run that produced nothing, and is reported as one — but it is also a contract
      // violation nobody would otherwise hear about. A cancelled run is not one of these: `cancel`
      // aborts the signal and the generator's own teardown can surface as a throw here.
      if (!session.controller.signal.aborted) {
        console.warn('Live draft stream threw past its gateway', error);
      }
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
      // Refused, not queued: a second run would project a second plan over the first, and the user
      // asked for one draft.
      if (active !== null) return;
      const session: Session = {
        controller: new AbortController(),
        committing: false,
        placement: null,
      };
      active = session;
      publishDrafting(session, []);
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
    /**
     * Release everything the run holds and leave it STARTABLE.
     *
     * There is deliberately no disposed latch. React 19 StrictMode runs mount → cleanup → mount
     * while `useState` preserves the same run, so a latch set in the cleanup would leave `start()`
     * inert for the lifetime of the surface — silently, and only in development, which is the worst
     * possible place to find it. Deferring teardown instead (the `createRefCountedPool` shape) buys
     * nothing here: an `AbortController` and an overlay capability are both cheap to re-acquire, so
     * there is no expensive resource whose rebuild the defer would be avoiding.
     */
    dispose: () => {
      active?.controller.abort();
      active = null;
      clearProjection();
      listeners.clear();
      state = IDLE;
    },
  };
}
