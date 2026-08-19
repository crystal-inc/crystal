/// <reference types="@figma/plugin-typings" />

/**
 * The Figma client of Crystal's local document API — the main-thread half.
 *
 * The split is forced by the platform and it happens to be the right one: the
 * main thread can read the document but cannot hold a socket, and the UI iframe
 * can hold a socket but cannot see the document. So this file owns everything
 * that means anything — reading the page through the neutral SDK, building
 * protocol frames, understanding replies — and the iframe stays a pipe that
 * moves strings.
 *
 * NOTHING is read before the user consents. The iframe opens on a consent
 * screen; the page load, the change subscription and the first read all happen
 * inside `startReading`, which only runs once the iframe reports that the person
 * pressed Connect.
 */

import {
  clientMessage,
  encodeFrame,
  isHostMessage,
  parseHostFrame,
  type ObservedNode,
} from '../../src/protocol';
import type { Universal } from '@glaze/universal-plugin';

/** Figma injects the built `ui.html` here. */
declare const __html__: string;

const CLIENT = { name: 'figma-canvas-sync', version: '1.0.0' } as const;
const SESSION_TOKEN_KEY = 'crystal.canvas-sync.sessionToken';
/** Coalesce a drag's flood of document changes into one page read. */
const CHANGE_DEBOUNCE_MS = 120;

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

  const toUi = (message: MainMessage): void => figma.ui.postMessage(message);

  const observePage = async (): Promise<{ pageKey: string; pageName: string; nodes: ObservedNode[] }> => {
    const page = await universal.readPage();
    const nodes: ObservedNode[] = page.nodes.map((node) => ({
      nodeKey: String(node.id),
      kind: FIGMA_KIND_TO_NEUTRAL[node.kind] ?? node.kind,
      name: node.name,
      x: node.x,
      y: node.y,
    }));
    // A node the neutral model has no kind for still travels, under the host's
    // own word, so Crystal reports it as cut instead of never hearing about it.
    for (const dropped of page.dropped) {
      nodes.push({ nodeKey: String(dropped.id), kind: dropped.hostKind, name: dropped.name, x: 0, y: 0 });
    }
    return { pageKey: page.pageId, pageName: page.name, nodes };
  };

  const sendPair = async (): Promise<void> => {
    const { pageKey, pageName, nodes } = await observePage();
    toUi({ type: 'main.frame', frame: encodeFrame(clientMessage('page.pair', nextFrameId(), { pageKey, pageName, nodes })) });
  };

  const sendState = async (): Promise<void> => {
    if (!paired) return;
    const { pageKey, nodes } = await observePage();
    toUi({
      type: 'main.frame',
      frame: encodeFrame(clientMessage('page.state', nextFrameId(), { pageKey, observedAt: Date.now(), nodes })),
    });
  };

  const scheduleState = (): void => {
    if (pending !== undefined) clearTimeout(pending);
    pending = setTimeout(() => {
      pending = undefined;
      void sendState();
    }, CHANGE_DEBOUNCE_MS);
  };

  /**
   * The first thing that touches the file, and the reason it is a function
   * rather than top-level work: consent has to have happened first.
   *
   * TODO: the parent spec asks for the snapshot to be PATCHED incrementally —
   * `documentchange` names exactly which nodes and properties moved, so a page
   * read should be bounded by pairing rather than by editing speed. This tracer
   * re-reads the whole page on every debounced change and ignores the event
   * payload; carrying it is later ticket work.
   */
  const startReading = async (): Promise<void> => {
    if (reading) return;
    reading = true;
    // `documentchange` is unavailable under dynamic-page access until every page
    // is loaded, and an edit on another page is still an edit we have to hear.
    await figma.loadAllPagesAsync();
    figma.on('documentchange', scheduleState);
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
    if (isHostMessage(message, 'session.error')) {
      toUi({ type: 'main.status', text: `Crystal refused: ${message.body.message}` });
    }
  };

  figma.showUI(__html__, { width: 320, height: 300, title: 'Crystal canvas sync' });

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
