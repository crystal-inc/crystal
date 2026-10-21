/**
 * The engine's vocabulary for "what changed, and who changed it" — published
 * on `SceneGraph.subscribeAll(cb, { causal: true })`.
 *
 * Consumers (Scene Geometry's input ledger, constraint baselines, private
 * geometry retirement) read these facts instead of the storage that produced
 * them. Nothing outside `@repo/engine/scene` and the document layer
 * (`@repo/workspace`) interprets a Yjs key, an event path or a transaction
 * origin: the scene translates writes into named facts here, and the document
 * classifies a transaction into a `SceneChangeSource`. The same vocabulary is
 * what a non-Yjs property store publishes later, so a consumer written against
 * it does not change when the storage does.
 *
 * Facts are DIRECT writes, in write order, copied synchronously before any
 * shadow rebuild or subscriber runs. They carry no values and no content —
 * only which named property moved — and are safe to retain after the batch.
 * Projected hierarchy consequences (a child re-rooted because its parent was
 * deleted) are not facts; the dirty-id set reports those.
 */

import type { NodeComponents } from '../nodes/types';

/** Which collection component a collection fact names. */
export type SceneCollectionKey = 'fills' | 'strokes' | 'effects';

export type SceneChangeFact =
  /** The node's record was created, replaced wholesale, or deleted. */
  | {
      readonly kind: 'node';
      readonly nodeId: string;
      readonly change: 'added' | 'replaced' | 'removed';
    }
  /**
   * The node's hierarchy placement was written. `parent` — its parent link;
   * `order` — its position among its siblings. A placement write that states
   * both as one value reports both, whatever actually differs.
   */
  | {
      readonly kind: 'placement';
      readonly nodeId: string;
      readonly parent: boolean;
      readonly order: boolean;
    }
  /**
   * A component property. `field` names the property inside the component
   * (`transform` / `width`), or is `null` when the component is stored as one
   * value (`layoutChild`, `cornerRadius`, …). `replaced` — the stored value was
   * set or removed as a whole; otherwise its contents were edited in place.
   */
  | {
      readonly kind: 'field';
      readonly nodeId: string;
      readonly component: keyof NodeComponents;
      readonly field: string | null;
      readonly replaced: boolean;
    }
  /**
   * A fill / stroke / effect collection. `replaced` — the collection itself
   * was set or removed; otherwise items were inserted, removed or edited.
   */
  | {
      readonly kind: 'collection';
      readonly nodeId: string;
      readonly collection: SceneCollectionKey;
      readonly replaced: boolean;
    }
  /**
   * A text node's rich-text body. `replaced` — a new body was attached.
   * Otherwise it was edited in place: `content` — characters or blocks were
   * inserted or removed; `formats` — the mark / block attribute names whose
   * effective values changed on retained or inserted content.
   */
  | {
      readonly kind: 'textBody';
      readonly nodeId: string;
      readonly replaced: boolean;
      readonly content: boolean;
      readonly formats: readonly string[];
    }
  /** Node identity / metadata outside any component (name, type, …). */
  | {
      readonly kind: 'meta';
      readonly nodeId: string;
      readonly field: 'name' | 'type' | 'other';
    };

/**
 * Who a change came from, classified by the document layer when the change is
 * applied. `local-authored` — a user or product action on this client;
 * `local-undo` — this client's undo/redo; `local-derived` — this client's
 * automatic or preview writes (gesture ticks, derived geometry, repairs);
 * `remote` — received from another participant; `agent` — written on behalf
 * of an agent; `bootstrap` — document seeding.
 *
 * The object's identity is meaningful to the document that produced it (it
 * may re-check a classification it issued, e.g. to grant a publication
 * permit); consumers read `kind` and hand the object back, never inspect it.
 */
export type SceneChangeSourceKind =
  | 'local-authored'
  | 'local-undo'
  | 'local-derived'
  | 'remote'
  | 'agent'
  | 'bootstrap';

export interface SceneChangeSource {
  readonly kind: SceneChangeSourceKind;
}

/**
 * What a storage transaction reports about its own provenance. Only a
 * classifier — installed by the document layer that owns the origins — reads
 * it; it never reaches a causal subscriber.
 */
export interface SceneTransactionProvenance {
  readonly local: boolean;
  readonly origin: unknown;
}

export type SceneChangeSourceClassifier = (
  transaction: SceneTransactionProvenance,
) => SceneChangeSource;
