import * as Y from 'yjs';
import { keepRepeatedFormats } from '../crdt/yjsTransactions';
import {
  revertTextBodyChange,
  textBodyChangeIsLive,
  TEXT_BODY_FRAGMENT,
  type TextBodyChange,
} from '../scene/textBodyStore';
import {
  addTextBodyEvent,
  createTextBodyEventEffect,
  type TextBodyEventEffect,
} from '../scene/textBodyEvents';

/** What the bodies need from the document that owns them. */
export interface CompactTextBodyHost {
  /** The writing peer's client id; every body document writes under it. */
  readonly clientID: number;
  /** Every update the node's body has, committed and pending, in order. */
  bodyUpdates(nodeId: string): readonly Uint8Array[];
  /** A local change to a body document: one `text` op for the node. */
  recordBodyUpdate(nodeId: string, update: Uint8Array, origin: unknown): void;
}

interface Body {
  readonly doc: Y.Doc;
  readonly fragment: Y.XmlFragment;
  /** What changed since the document last published this body. */
  effect: TextBodyEventEffect | null;
}

/** Updates integrated into a body by the store itself (never forwarded). */
const APPLIED = Symbol('compact-text-body.applied');

/** Never a writing client: body documents only integrate under it. */
const INTEGRATING_CLIENT = 0;

/**
 * The compact store's text bodies: one Y.Doc per text node, whose updates ARE
 * the node's `text` ops (the same semantics as the workspace `TextBodyStore`,
 * minus the carrier: the compact document is the transport).
 *
 * - LAZY: a body document is built from the node's updates (committed, then
 *   pending) the first time anyone reads or edits it, then follows remote
 *   updates as they arrive.
 * - FORWARDING: every local change to a body document (an edit, the text
 *   editor's binding, a history revert) becomes one `text` op in the open
 *   document transaction (or one opened with the body transaction's origin).
 * - FACTS: what each change did is kept per body until the document publishes
 *   it, so a body edit reports the same `textBody` fact the Yjs graph does.
 *
 * A body whose pending updates were rejected cannot un-apply them, so it is
 * dropped and rebuilt from what remains ({@link invalidate}); a consumer
 * holding the old fragment must re-read it (its revision changes).
 */
export class CompactTextBodies {
  /** Owner: the document. One per body anybody read; dropped on reject and
   * on dispose. */
  private readonly bodies = new Map<string, Body>();
  private readonly host: CompactTextBodyHost;
  private disposed = false;

  constructor(host: CompactTextBodyHost) {
    this.host = host;
  }

  isMaterialized(nodeId: string): boolean {
    return this.bodies.has(nodeId);
  }

  fragment(nodeId: string): Y.XmlFragment {
    return this.body(nodeId).fragment;
  }

  bodyDoc(nodeId: string): Y.Doc {
    return this.body(nodeId).doc;
  }

  /** Edit a body in one body transaction (its update becomes a `text` op). */
  edit(
    nodeId: string,
    fn: (fragment: Y.XmlFragment) => void,
    origin: unknown,
  ): void {
    const body = this.body(nodeId);
    body.doc.transact(() => fn(body.fragment), origin);
  }

  /** A body update that arrived from the server (another client, or an
   * acknowledged echo); a body nobody has read picks it up when it is built. */
  integrate(nodeId: string, update: Uint8Array): void {
    const body = this.bodies.get(nodeId);
    if (body) integrate(body.doc, update);
  }

  /** Drop a body so it is rebuilt from the updates that remain. */
  invalidate(nodeId: string): void {
    const body = this.bodies.get(nodeId);
    if (!body) return;
    this.bodies.delete(nodeId);
    body.doc.destroy();
  }

  /** What changed since the last call; `null` when nothing is known. */
  takeEffect(nodeId: string): TextBodyEventEffect | null {
    const body = this.bodies.get(nodeId);
    if (!body) return null;
    const effect = body.effect;
    body.effect = null;
    return effect;
  }

  revert(nodeId: string, change: TextBodyChange): boolean {
    return revertTextBodyChange(this.body(nodeId).fragment, change);
  }

  changeIsLive(nodeId: string, change: TextBodyChange): boolean {
    return textBodyChangeIsLive(this.body(nodeId).doc, change);
  }

  dispose(): void {
    this.disposed = true;
    for (const body of this.bodies.values()) body.doc.destroy();
    this.bodies.clear();
  }

  private body(nodeId: string): Body {
    const known = this.bodies.get(nodeId);
    if (known) return known;
    // A named guid: without one Yjs mints a uuidv4, ~30 crypto.getRandomValues
    // calls per document; measured at 1.2 s of a 100k-node file's open, which
    // builds every text body for the font scan. The guid only names a
    // subdocument; a body document is never one.
    const doc = new Y.Doc({ gc: false, guid: `compact-text-body-${nodeId}` });
    keepRepeatedFormats(doc);
    doc.clientID = this.host.clientID;
    const fragment = doc.getXmlFragment(TEXT_BODY_FRAGMENT);
    const body: Body = { doc, fragment, effect: null };
    const updates = this.host.bodyUpdates(nodeId);
    if (updates.length > 0)
      integrate(
        doc,
        updates.length === 1 ? updates[0]! : Y.mergeUpdates([...updates]),
      );
    fragment.observeDeep((events) => {
      const effect = (body.effect ??= createTextBodyEventEffect());
      for (const event of events)
        addTextBodyEvent(effect, event as Y.YEvent<Y.AbstractType<unknown>>);
    });
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === APPLIED || this.disposed) return;
      if (this.bodies.get(nodeId) !== body) return;
      this.host.recordBodyUpdate(nodeId, update, origin);
    });
    this.bodies.set(nodeId, body);
    return body;
  }
}

/** Integrate an update without the body taking its own logged writes for a
 * client-id collision (see `textBodyStore.ts`). */
function integrate(doc: Y.Doc, update: Uint8Array): void {
  const own = doc.clientID;
  doc.clientID = INTEGRATING_CLIENT;
  try {
    Y.applyUpdate(doc, update, APPLIED);
  } finally {
    doc.clientID = own;
  }
}
