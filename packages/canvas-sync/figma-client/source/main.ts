/// <reference types="@figma/plugin-typings" />

/**
 * The Figma client of Crystal's local document API — the main-thread half.
 *
 * The split is forced by the platform and it happens to be the right one: the
 * main thread can read and write the document but cannot hold a socket, and the
 * UI iframe can hold a socket but cannot see the document. So this file owns
 * everything that means anything — reading the page through the neutral SDK,
 * applying what Crystal asks for, building protocol frames, understanding
 * replies — and the iframe stays a pipe that moves strings.
 *
 * NOTHING is read before the user consents. The iframe opens on a consent
 * screen; the page load, the change subscription and the first read all happen
 * inside `startReading`, which only runs once the iframe reports that the person
 * pressed Connect.
 *
 * The one hard problem lives here: this plugin acts as this user, so Figma's
 * change event cannot tell our own writes from the user's hand. The filter is
 * `@repo/canvas-sync/observe` — a mirror of the page as we last knew it, updated
 * when we report a value AND when we write one, compared per property type.
 * This file's only job in that is to perform the reads it asks for.
 */

import {
  clientMessage,
  encodeFrame,
  isHostMessage,
  parseHostFrame,
  type ObservedNode,
  type PageOperation,
  type RejectedNode,
} from '../../src/protocol';
import {
  materializePage,
  noteWrite,
  patchMirror,
  planPageRead,
  replaceMirror,
  type ObservedChange,
  type PageMirror,
} from '../../src/observe';
import { nodeId, type Universal } from '@glaze/universal-plugin';

/** Figma injects the built `ui.html` here. */
declare const __html__: string;

const CLIENT = { name: 'figma-canvas-sync', version: '1.0.0' } as const;
const SESSION_TOKEN_KEY = 'crystal.canvas-sync.sessionToken';
/** Coalesce a drag's flood of document changes into one read. */
const CHANGE_DEBOUNCE_MS = 120;
/** The undo entry a frame from Crystal produces on this side. */
const WRITE_LABEL = 'Sync from Crystal';

/** What the iframe sends up. Closed, like the wire protocol it feeds. */
type UiMessage =
  | { readonly type: 'ui.ready' }
  | { readonly type: 'ui.connected' }
  | { readonly type: 'ui.disconnected'; readonly reason: 'closed' | 'refused' }
  | { readonly type: 'ui.frame'; readonly frame: string };

/** What this thread sends down. */
type MainMessage =
  | { readonly type: 'main.resume'; readonly sessionToken: string | null }
  | { readonly type: 'main.frame'; readonly frame: string }
  | { readonly type: 'main.status'; readonly text: string };

/**
 * Figma's own type words, kept out of the protocol and mapped here.
 *
 * This is the client's job precisely because the protocol must not know which
 * design tool is calling. A type with no neutral word travels verbatim, so
 * Crystal can name what it dropped.
 */
const FIGMA_KIND_TO_NEUTRAL: Record<string, string | undefined> = {
  rect: 'rectangle',
  ellipse: 'ellipse',
  frame: 'frame',
  text: 'text',
  line: 'line',
  polygon: 'polygon',
  star: 'star',
};

let frameCounter = 0;
const nextFrameId = (): string => `figma-${++frameCounter}`;

export async function run(universal: Universal): Promise<void> {
  // One source builds an artifact per host, and only Figma has the document,
  // iframe and storage this client is written against.
  if (universal.host !== 'figma') return;

  let connected = false;
  let paired = false;
  let reading = false;
  let pending: ReturnType<typeof setTimeout> | undefined;
  /** The page as we last knew it. The echo filter's whole memory. */
  let mirror: PageMirror = materializePage('', []);
  /** Changes Figma announced and we have not yet decided about. */
  let announced: ObservedChange[] = [];

  const toUi = (message: MainMessage): void => figma.ui.postMessage(message);

  const observed = (node: { id: string; kind: string; name: string; x: number; y: number }): ObservedNode => ({
    nodeKey: String(node.id),
    kind: FIGMA_KIND_TO_NEUTRAL[node.kind] ?? node.kind,
    name: node.name,
    x: node.x,
    y: node.y,
  });

  const readWholePage = async (): Promise<{ pageKey: string; pageName: string; nodes: ObservedNode[] }> => {
    const page = await universal.readPage();
    const nodes: ObservedNode[] = page.nodes.map(observed);
    // A node the neutral model has no kind for still travels, under the host's
    // own word, so Crystal reports it as cut instead of never hearing about it.
    for (const dropped of page.dropped) {
      nodes.push({ nodeKey: String(dropped.id), kind: dropped.hostKind, name: dropped.name, x: 0, y: 0 });
    }
    return { pageKey: page.pageId, pageName: page.name, nodes };
  };

  const sendPair = async (): Promise<void> => {
    const { pageKey, pageName, nodes } = await readWholePage();
    mirror = materializePage(pageKey, nodes);
    toUi({ type: 'main.frame', frame: encodeFrame(clientMessage('page.pair', nextFrameId(), { pageKey, pageName, nodes })) });
  };

  const sendState = (): void => {
    toUi({
      type: 'main.frame',
      frame: encodeFrame(clientMessage('page.state', nextFrameId(), {
        pageKey: mirror.pageKey,
        observedAt: Date.now(),
        nodes: mirror.nodes,
      })),
    });
  };

  /**
   * Decide what a batch of announcements means, and speak only if it means
   * something.
   *
   * The plan comes first because most announcements are about properties sync
   * does not carry, and those cost no read at all. What IS read is then compared
   * against the mirror: within the property type's tolerance it is Crystal's own
   * write coming back, and the batch ends here.
   */
  const digest = async (): Promise<void> => {
    if (!paired) return;
    const changes = announced;
    announced = [];
    if (changes.length === 0) return;

    const plan = planPageRead(changes, mirror);
    if (plan.kind === 'none') return;

    if (plan.kind === 'page') {
      const { pageKey, nodes } = await readWholePage();
      const update = replaceMirror(mirror, pageKey, nodes);
      mirror = update.mirror;
      if (update.changed) sendState();
      return;
    }

    const read = await universal.readNodes(plan.nodeKeys.map((key) => nodeId(key)));
    const update = patchMirror(mirror, read.map(observed));
    mirror = update.mirror;
    if (update.changed) sendState();
  };

  const scheduleDigest = (): void => {
    if (pending !== undefined) clearTimeout(pending);
    pending = setTimeout(() => {
      pending = undefined;
      void digest();
    }, CHANGE_DEBOUNCE_MS);
  };

  /**
   * Figma's change events, translated into the neutral vocabulary the filter
   * reads. Property NAMES travel verbatim — the filter owns which words mean a
   * property sync carries, so that decision stays in one testable place.
   */
  const onDocumentChange = (event: DocumentChangeEvent): void => {
    for (const change of event.documentChanges) {
      if (change.type === 'CREATE') announced.push({ kind: 'created', nodeKey: String(change.id) });
      else if (change.type === 'DELETE') announced.push({ kind: 'removed', nodeKey: String(change.id) });
      else if (change.type === 'PROPERTY_CHANGE') {
        announced.push({ kind: 'properties', nodeKey: String(change.id), properties: change.properties });
      }
    }
    scheduleDigest();
  };

  /**
   * Apply what Crystal asked for, and say where the page ended up.
   *
   * The mirror is told about the write BEFORE Figma announces it, which is what
   * makes the announcement recognisable as our own. A genuine edit made in the
   * same moment still reads back different, and still travels.
   */
  const applyWrite = async (pageKey: string, operations: readonly PageOperation[]): Promise<void> => {
    if (!paired || pageKey !== mirror.pageKey) return;

    const known = new Set(mirror.nodes.map((node) => node.nodeKey));
    const rejected: RejectedNode[] = [];
    const applicable = operations.filter((operation) => {
      if (known.has(operation.nodeKey)) return true;
      rejected.push({ nodeKey: operation.nodeKey, name: '', kind: '', reason: 'UnmappedNode' });
      return false;
    });

    if (applicable.length > 0) {
      // ONE labeled edit for the whole frame: Crystal's user made one action, so
      // this side grows one step back, exactly as the reverse direction does.
      await universal.edit(
        WRITE_LABEL,
        { hydrate: applicable.map((operation) => nodeId(operation.nodeKey)) },
        (tx) => {
          for (const operation of applicable) {
            const node = tx.node(nodeId(operation.nodeKey));
            node.x = operation.x;
            node.y = operation.y;
          }
        },
      );
      mirror = noteWrite(mirror, applicable);
    }

    toUi({
      type: 'main.frame',
      frame: encodeFrame(clientMessage('page.written', nextFrameId(), {
        pageKey: mirror.pageKey,
        observedAt: Date.now(),
        applied: applicable.length,
        rejected,
        nodes: mirror.nodes,
      })),
    });
  };

  /**
   * The first thing that touches the file, and the reason it is a function
   * rather than top-level work: consent has to have happened first.
   */
  const startReading = async (): Promise<void> => {
    if (reading) return;
    reading = true;
    // `documentchange` is unavailable under dynamic-page access until every page
    // is loaded, and an edit on another page is still an edit we have to hear.
    await figma.loadAllPagesAsync();
    figma.on('documentchange', onDocumentChange);
  };

  const onHostFrame = async (raw: string): Promise<void> => {
    const message = parseHostFrame(raw);
    if (message === null) return;

    if (isHostMessage(message, 'session.welcome')) {
      // Storing the token is what lets the plugin reopen into the same pairing.
      await figma.clientStorage.setAsync(SESSION_TOKEN_KEY, message.body.sessionToken);
      await startReading();
      await sendPair();
      return;
    }
    if (isHostMessage(message, 'page.paired')) {
      paired = true;
      const cut = message.body.rejected.length;
      toUi({
        type: 'main.status',
        text: cut === 0
          ? `Paired with ${message.body.documentPage.name} — ${message.body.mapped} in sync.`
          : `Paired with ${message.body.documentPage.name} — ${message.body.mapped} in sync, ${cut} not carried.`,
      });
      return;
    }
    if (isHostMessage(message, 'page.write')) {
      await applyWrite(message.body.pageKey, message.body.operations);
      return;
    }
    if (isHostMessage(message, 'session.error')) {
      toUi({ type: 'main.status', text: `Crystal refused: ${message.body.message}` });
    }
  };

  figma.showUI(__html__, { width: 320, height: 320, title: 'Crystal canvas sync' });

  figma.ui.onmessage = (raw: unknown): void => {
    const message = raw as UiMessage;
    switch (message?.type) {
      case 'ui.ready':
        void figma.clientStorage
          .getAsync(SESSION_TOKEN_KEY)
          .then((token) => toUi({ type: 'main.resume', sessionToken: typeof token === 'string' ? token : null }));
        return;
      case 'ui.connected':
        connected = true;
        toUi({
          type: 'main.frame',
          frame: encodeFrame(clientMessage('session.hello', nextFrameId(), { client: CLIENT })),
        });
        return;
      case 'ui.disconnected':
        connected = false;
        paired = false;
        // A refused handshake means the stored token is dead — Crystal forgets
        // every pairing when its bridge stops. Dropping it here is what stops
        // the plugin re-dialling a token that will never be accepted again.
        if (message.reason === 'refused') void figma.clientStorage.deleteAsync(SESSION_TOKEN_KEY);
        return;
      case 'ui.frame':
        if (connected) void onHostFrame(message.frame);
        return;
      default:
        return;
    }
  };
}
