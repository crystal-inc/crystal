/**
 * What the session needs from Crystal's document, and nothing more.
 *
 * The session is the trust boundary's inner half: it turns validated protocol
 * messages into a bounded set of document intents. Keeping that contract this
 * small is what lets the whole chain be driven by a fake client in a test while
 * the real adapter speaks to a live `WorkspaceDoc`.
 */

import type { SyncPropertyBag } from '../properties';
import type { SyncWritePhase } from '../protocol';

export interface SyncDocumentPage {
  readonly id: string;
  readonly name: string;
  /** Position among ALL the document's pages, first to last. */
  readonly index: number;
}

/** The Crystal document a pairing binds — the whole file, not one page of it. */
export interface SyncDocumentFile {
  readonly id: string;
  readonly name: string;
}

/**
 * One element of a Crystal page, in the neutral vocabulary a client reports.
 *
 * `properties` is partial: a property absent from the bag is one this node does
 * not have, never one whose value happens to be empty. The reconciler treats the
 * two differently, and collapsing them here would lose the distinction before it
 * got there.
 */
export interface SyncDocumentNode {
  readonly id: string;
  /** The document page this node is on. */
  readonly pageId: string;
  readonly kind: string;
  /** The document id of this node's parent, or `null` for a direct child of its page. */
  readonly parentId: string | null;
  /** Position among ALL its siblings, back-to-front. */
  readonly index: number;
  readonly properties: SyncPropertyBag;
  /**
   * Values of THIS node the read could not carry, each with the reason.
   *
   * ABSENT when nothing was refused. Every entry names a property that is
   * therefore missing from {@link properties}, which is what makes an absence
   * unambiguous: absent with no entry here means "this node does not have that
   * property", absent WITH one means "it has one and this reader could not
   * describe it". Without the second the stripped value would say the first,
   * which is false and silent at the same time.
   *
   * The mirror of the client's own per-value channel, and here for the same
   * reason it is there: a refusal must cost the VALUE and not the element.
   */
  readonly unreadable?: readonly SyncDocumentUnreadableValue[];
  /**
   * The document id of the component this node is an INSTANCE of.
   *
   * Absent on every other kind; `null` when it is an instance of nothing. The
   * two are different facts and only the second describes a broken node.
   */
  readonly componentId?: string | null;
}

/**
 * One change to make to the document.
 *
 * `create` names itself by `ref` because the node does not exist yet and only
 * the document can say what its id will be. Any LATER operation in the same
 * batch may name that `ref` where it would name a node id — that is how a whole
 * subtree arrives as one action — and the port reports each `ref`'s real id
 * back so the session can bind the correspondence.
 */
export type SyncDocumentOperation =
  | {
      readonly kind: 'create';
      readonly ref: string;
      readonly nodeKind: string;
      /**
       * The page to create it on — an existing page id, or a page `ref` this
       * same action created in its page phase.
       */
      readonly pageId: string;
      /** An existing node id, a `ref` created earlier in this batch, or `null`. */
      readonly parentId: string | null;
      /**
       * The sibling to sit immediately after, or `null` for first among the
       * nodes this pairing carries.
       *
       * A neighbour rather than an index: the two pages do not have the same
       * children, because content the boundary cut exists on one side only, and
       * an absolute index would shove everything behind it along. Resolve it
       * locally — find the sibling, insert after it — and nothing else moves.
       */
      readonly after: string | null;
      /**
       * The component to make this an instance OF — an existing node id, or a
       * `ref` created earlier in this batch, exactly like `parentId`. `null` on
       * every other kind.
       */
      readonly componentId: string | null;
      readonly properties: SyncPropertyBag;
    }
  | { readonly kind: 'delete'; readonly nodeId: string }
  | {
      readonly kind: 'place';
      readonly nodeId: string;
      /** The page it ends up on — moving between pages is an ordinary placement. */
      readonly pageId: string;
      readonly parentId: string | null;
      /** The sibling to sit immediately after, or `null` for first. */
      readonly after: string | null;
    }
  | { readonly kind: 'update'; readonly nodeId: string; readonly properties: SyncPropertyBag };

/**
 * One change to make to the document's PAGES.
 *
 * Its own vocabulary beside {@link SyncDocumentOperation}, applied in three
 * phases around it — see {@link SyncDocumentPort.applyOperations}.
 */
export type SyncDocumentPageOperation =
  | {
      readonly kind: 'create-page';
      /** Correlation id for the page about to exist; only the document can name it. */
      readonly ref: string;
      readonly name: string;
      /** The page to sit immediately after, or `null` for first. */
      readonly after: string | null;
    }
  | { readonly kind: 'delete-page'; readonly pageId: string }
  | { readonly kind: 'rename-page'; readonly pageId: string; readonly name: string }
  | {
      readonly kind: 'move-page';
      readonly pageId: string;
      /** The page to sit immediately after, or `null` for first. */
      readonly after: string | null;
    };

/** One node the document brought into existence for a `ref`. */
export interface SyncDocumentCreated {
  readonly ref: string;
  readonly nodeId: string;
}

/** One page the document brought into existence for a `ref`. */
export interface SyncDocumentCreatedPage {
  readonly ref: string;
  readonly pageId: string;
}

/**
 * Why a node the document holds is not among the ones it reported.
 *
 * The same two facts the SDK's own page read distinguishes (`DropReason`), and
 * for the same reason: a designer acts differently on each.
 */
export type SyncDocumentDropReason =
  /** Its kind maps, but one of its own values has no neutral reading. */
  | 'UnreadableProperty'
  /** Its container could not be read, so there is nothing here to hold it. */
  | 'UnsupportedAncestor';

/**
 * One node the document holds but this port could not read.
 *
 * A page read must not THROW on the first node it cannot describe — one angular
 * gradient anywhere on the page would otherwise stop the pairing in both
 * directions — and it must not omit it silently either, because a node missing
 * from a page read is indistinguishable from a node somebody deleted, and the
 * reconciler would remove the other side's copy of it.
 *
 * So the node is named here, with the reason its read gave, and the session
 * feeds it to the reconciler's cut channel. This is the mirror image of the
 * client's own `dropped` list, which already worked this way.
 */
export interface SyncDocumentDrop {
  readonly nodeId: string;
  /** The neutral kind word, or the document's own word when there is none. */
  readonly kind: string;
  readonly name: string;
  readonly reason: SyncDocumentDropReason;
  /** What refused, in the reader's own words. */
  readonly detail: string;
}

/**
 * One value of one node the document's own read could not carry.
 *
 * Kept apart from {@link SyncDocumentDrop} because the two are different facts
 * and a designer acts on them differently: a drop is an element that did not
 * cross, and this is an element that DID cross with one detail missing. Saying
 * the second as the first would send somebody looking for a missing frame that
 * is right there.
 */
export interface SyncDocumentUnreadableValue {
  /** The carried property that is therefore absent, in the neutral vocabulary. */
  readonly property: string;
  /** What refused, in the reader's own words. */
  readonly detail: string;
}

/** What a document read returns: what it could carry, and what it could not. */
export interface SyncDocumentRead {
  /** Every page, in order. */
  readonly pages: readonly SyncDocumentPage[];
  /** Every node on every page, parents before children. */
  readonly nodes: readonly SyncDocumentNode[];
  /** Nodes this read could not carry — never silently absent. */
  readonly dropped: readonly SyncDocumentDrop[];
}

export interface SyncDocumentPort {
  /**
   * The document a pairing binds to, or `null` when none is open.
   *
   * Crystal's own port never answers `null` — the sync entry point only exists
   * inside an editor that already holds a `WorkspaceDoc` — but the contract
   * keeps it, because "there is nothing to pair with" is a state a second local
   * client could genuinely be in, and the session's answer to it (`NoDocument`)
   * is a sentence rather than a crash.
   */
  file(): SyncDocumentFile | null;
  /**
   * The whole document's tree right now, parents before children within each
   * page — together with everything this port could not read.
   *
   * "Right now" includes a gesture this document's own user is in the middle of.
   * The element under a moving pointer is somewhere, a person can see where, and
   * a read that answered with the position it will return to if they let go
   * would be describing a document nobody is looking at. What that costs is
   * stated where it is paid ({@link applyOperations}): a preview is never an
   * agreement, so the reconciler must not bank one.
   *
   * Every page, because a pairing binds a FILE: a read scoped to one page would
   * report every other page as empty, and a reconciler told a page is empty
   * deletes what is on it.
   *
   * It must not throw. A read is performed on every pass in both directions, so
   * one node it cannot describe would take the whole pairing down silently; the
   * node belongs in {@link SyncDocumentRead.dropped} instead, where it becomes
   * an element and a reason a designer can see.
   */
  read(): SyncDocumentRead;
  /**
   * Apply every operation as EXACTLY ONE labeled undo entry, or — while the
   * other side's hand is still moving — as a PREVIEW that costs no entry at all.
   *
   * One incoming frame is one user action on the other side, so it has to be one
   * step back on this one. An implementation that loops and writes per node is
   * wrong even though it produces the same document.
   *
   * ## The two phases
   *
   * `'live'` is a tick inside a gesture somebody on the other side is still
   * making. The port applies enough of it that the element MOVES here — the
   * point of the whole exercise — through the document's untracked channel, so
   * a two-second drag does not become thirty entries a designer has to press
   * undo thirty times to get past. A live application is therefore reversible by
   * construction: whatever it wrote, it remembers what was there before.
   *
   * `'settle'` is the end of that gesture, or an ordinary edit, which is a
   * gesture of length one. The port first puts back everything its live
   * applications overwrote — in the untracked channel, so the restore leaves no
   * entry either — and THEN applies these operations as one tracked action. That
   * order is what makes the resulting entry span the whole gesture: undo has to
   * land on the state the document was in before the first tick, not on the
   * state the last tick left.
   *
   * A settle may arrive with NO operations and still have work to do — a foreign
   * gesture that was undone or cancelled ends exactly there — so the port must
   * put its previews back whether or not it is given anything to apply.
   *
   * The three phases are the port's obligation and are not negotiable: every
   * page operation that is not a `delete-page`, then every node operation, then
   * every `delete-page`. A page must exist before a node is created on it, and
   * must not be removed until a node leaving it has been moved off — otherwise a
   * node that exists on both sides ends up on neither. `splitPageOperations` in
   * `../reconcile` performs the split so no port implements the rule twice.
   *
   * A node the port cannot build — a kind it has no constructor for, a property
   * it cannot set — is a THROW, not a quiet skip. The boundary above has already
   * removed everything the capability registry refuses, so anything reaching
   * here that cannot be applied is a disagreement between this adapter and the
   * registry, and a sync that looked correct while dropping it would hide that.
   */
  applyOperations(
    label: string,
    pageOperations: readonly SyncDocumentPageOperation[],
    operations: readonly SyncDocumentOperation[],
    phase: SyncWritePhase,
  ): Promise<{
    readonly nodes: readonly SyncDocumentCreated[];
    readonly pages: readonly SyncDocumentCreatedPage[];
  }>;
  /**
   * Throw away every preview a live application left behind, without committing
   * any of it.
   *
   * The answer to a gesture that will never settle: the connection dropped, the
   * pairing was paused, the pairing was unpaired. The far side's hand may still
   * be moving and nobody here will ever hear where it stopped, so the honest
   * document is the one from before the gesture started — and it is the only one
   * a person can act on, because a preview is not on the undo stack and there is
   * no gesture in this application to finish it.
   *
   * Idempotent, and a no-op when no preview is outstanding: it is called on
   * every disconnection, not only the interesting ones.
   */
  abandonLive(): void;
  /**
   * Call `onChanged` whenever anything in this document changes — any page's
   * content, and the page list itself — including the changes this port just
   * applied.
   *
   * It also fires while THIS document's user is mid-gesture, because a gesture
   * in Crystal does not touch the document at all until the pointer comes up:
   * the preview lives outside it, so a port that only watched the document would
   * have nothing to report until the drag was over, which is precisely the
   * "jump instead of follow" this exists to fix. Such a notification carries
   * `'live'`; a real document change always carries `'settle'`, because a
   * committed change is settled by definition.
   *
   * The end of a gesture is reported as `'settle'` whether it was committed or
   * abandoned. A cancelled drag leaves the document exactly as it was and still
   * has to be told, or the far side keeps the last preview for ever.
   *
   * It deliberately carries no payload. The session re-reads the document and
   * compares it against the baseline, which is the same decision it makes for
   * the other side; a listener that described WHAT changed would be a second
   * description of the document, able to disagree with the first.
   *
   * Telling the truth about our own writes matters: they are what moves the
   * baseline, and a listener that filtered them out would make the session's own
   * edits invisible to it.
   *
   * A page ADDED after the pairing started has to be watched too. A port that
   * subscribed once per page at pairing time would go deaf to every page made
   * afterwards, which is precisely the case this ticket exists to carry.
   */
  observe(onChanged: (phase: SyncWritePhase) => void): () => void;
}
