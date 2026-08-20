/// <reference types="@figma/plugin-typings" />

/**
 * A whole pairing, with nothing faked between Crystal's session and figma's
 * document except figma itself.
 *
 * Every other test of this feature stops at a fake client: it asserts that
 * Crystal ASKED for something, never that anything happened. That is exactly the
 * shape of hole the outbound direction fell through — the Figma client and the
 * SDK's figma adapter had never once executed a write, and three hundred green
 * tests said nothing about it.
 *
 * So this harness wires the real pieces end to end:
 *
 * - the real Figma client (`figma-client/source/main.ts`), through its real
 *   `figma.ui` message protocol, with no shortcut into its internals;
 * - the real `@crystal/universal-plugin` figma adapter, through `createUniversal`,
 *   exactly as the built artifact composes it;
 * - the real `@crystal/universal-plugin/testing/figma` host, which is the same fake
 *   the adapter's own tests are written against;
 * - the real session, protocol encoder and bounded parser, in both directions.
 *
 * Only two things are stand-ins, and neither is on the path under test: the
 * Crystal document (a `SyncDocumentPort`, covered against a real `WorkspaceDoc`
 * in the product package) and the socket (a function call, because the bridge is
 * a dumb pipe by design).
 */

import { vi } from 'vitest';
import { CAPABILITIES, createUniversal } from '@crystal/universal-plugin';
import { createFigmaBackend } from '@crystal/universal-plugin/figma';
import { createFakeFigma, type FakeFigma, type FakeNode, type FakePage } from '@crystal/universal-plugin/testing/figma';
import { PRIVATE_PLUGIN_API_FLAG } from '../../figma-client/artifact';
import { run } from '../../figma-client/source/main';
import { encodeFrame, type HostMessage, type PageAdoption } from '../../src/protocol';
import { createMemorySyncRecordStore } from '../../src/record';
import {
  createCanvasSyncSession,
  type CanvasSyncPairingStatus,
  type CanvasSyncSession,
  type SyncDocumentNode,
} from '../../src/session';
import { fakeDocument, type FakeDocument } from '../session/_fakeDocument';

const CONNECTION = 'connection-1';
const SESSION_TOKEN = 'token-1';
/** Long enough to clear the client's change debounce, whatever it is set to. */
const QUIET_MS = 500;
/**
 * One frame of a held pointer, in milliseconds.
 *
 * Comfortably inside `FOREIGN_GESTURE_QUIET_MS`, so a run of these reads as one
 * continuous gesture rather than as a series of separate edits — which is the
 * distinction every case about a drag turns on.
 */
const DRAG_FRAME_MS = 60;

/** What the main thread posts down to its iframe. */
type MainMessage =
  | { readonly type: 'main.resume'; readonly sessionToken: string | null }
  | { readonly type: 'main.frame'; readonly frame: string }
  | { readonly type: 'main.status'; readonly text: string }
  | { readonly type: 'main.unpaired' }
  | { readonly type: 'main.choose' };

export interface PairedFigma {
  readonly figma: FakeFigma;
  readonly document: FakeDocument;
  /** Every node on figma's FIRST page, top-level first. */
  nodes(): readonly FakeNode[];
  /** Every page of figma's file, in order. */
  pages(): readonly FakePage[];
  /** One figma node by name, or `undefined`. Names are what a designer reads. */
  named(name: string): FakeNode | undefined;
  /** The pairing as the panel shows it. */
  pairing(): CanvasSyncPairingStatus | undefined;
  /**
   * A person drawing something in Crystal, on the page the pairing built.
   *
   * The page matters and is easy to get wrong: adoption REMOVES the document's
   * own page and builds figma's in its place, so a node seeded against the page
   * a fresh document started with would land on a page nobody holds and be
   * dropped from the read — a silent pass on a test that meant to draw
   * something. So the page is taken from the document as it is NOW, and the
   * one the node arrived carrying is deliberately overridden. A test that
   * genuinely means a particular page says so through `document.add`.
   */
  draw(node: SyncDocumentNode): void;
  /** Status lines the client put in its own panel, oldest first. */
  statuses(): readonly string[];
  /** Run both sides until neither has anything left to say. */
  settle(): Promise<void>;
  /** Tell figma its page changed, exactly as figma would. */
  announce(changes: readonly DocumentChange[]): void;
  /**
   * A person in figma moving a node with the pointer still DOWN.
   *
   * Each call is one frame of a drag: the node moves and figma announces it,
   * and the clock advances by less than the quiet window — so the gesture is
   * still, correctly, a gesture. `dropInFigma` is the pointer coming up.
   */
  dragInFigma(node: FakeNode, x: number, y: number): Promise<void>;
  /** The pointer comes up: wait out the quiet window and let both sides settle. */
  dropInFigma(): Promise<void>;
  /**
   * Advance the shared clock and carry whatever either side says, WITHOUT
   * waiting out the quiet window.
   *
   * What `settle` cannot do: it advances far enough to end every gesture, so a
   * test about what happens DURING one has to step the clock itself.
   */
  pump(ms: number): Promise<void>;
  /** How many times the client has committed to figma's undo history. */
  undoCommits(): number;
  /**
   * Crystal's own session, so a case about a DECISION taken there can take it.
   *
   * Exposed rather than wrapped, because the interesting cases are the ones the
   * harness deliberately does not perform: a proposal left standing, one
   * declined, one confirmed as a different mode from the one that was asked for.
   */
  readonly session: CanvasSyncSession;
  /** Frames Crystal sent the client, decoded. */
  readonly sent: readonly HostMessage[];
  /** The KINDS the client put on the wire, in order. */
  readonly clientKinds: readonly string[];
  /**
   * The client's frames themselves, decoded, in order.
   *
   * Beside `clientKinds` rather than replacing it, because most cases only ask
   * WHETHER the client spoke. A case that asks what it SAID needs the body — and
   * the one that does is the write report's correlation, whose absence the host
   * covers with a fallback, so nothing else in the suite would notice it going
   * missing.
   */
  readonly clientFrames: readonly { readonly kind: string; readonly body: Record<string, unknown> }[];
  /**
   * The person closed the plugin and opened it again.
   *
   * The panel reports itself ready — which is when the stored token comes back —
   * and then Connect is pressed. Everything after that is the client's own
   * decision, which is the point: what it sends next is what this exercises.
   *
   * `adopt` is what the person would have chosen if they had been asked. On a
   * return they are not asked, and passing one here is how a test proves that
   * choosing it changes nothing.
   *
   * `chose` is whether the adoption question was ON SCREEN. The panel hides it
   * the moment there is a token to return with, so `false` is what the shipped
   * plugin sends on a return — and a test that always sent `true` could never
   * see the case where Crystal then says the return is off.
   *
   * `answer` is what the person in CRYSTAL does with the question a return now
   * raises. A `session.reconnect` binds nothing on its own: Crystal names the
   * pairing to somebody there and waits. `'allow'` — the default — presses yes,
   * which is what every case written before the press existed meant. `'hold'`
   * leaves the question standing, which is what a case ABOUT the press wants:
   * nothing is bound and `returnRequests()` says so.
   */
  reopen(adopt?: PageAdoption, chose?: boolean, answer?: 'allow' | 'decline' | 'hold'): Promise<void>;
  /** Did the main thread ask the panel to put the adoption question back? */
  askedToChoose(): boolean;
  /** Crystal lets the pairing go, as a person pressing Unpair does. */
  unpair(): void;
  /**
   * Hold every client frame of these kinds while something else happens, then
   * let them through in the order the client sent them.
   *
   * The honest way to open the window between Crystal asking for a write and
   * hearing the answer. The frame is genuinely produced by the real client and
   * genuinely not yet delivered, which is exactly what "in flight" means —
   * whereas reaching into the session to clear its state would prove that the
   * internal does what its name says and nothing at all about whether the
   * situation can arise.
   *
   * Nothing else is suspended: Crystal's own document can be edited inside
   * `during`, its observer fires, and its pass runs against a pairing that is
   * still waiting. That is the whole scenario.
   */
  holding(kinds: readonly string[], during: () => Promise<void>): Promise<void>;
  dispose(): void;
}

export interface PairFigmaOptions {
  /** Which side's content survives the first pass. */
  readonly adopt?: PageAdoption;
  /**
   * What `figma.fileKey` answers, or `null` for a build that cannot ask.
   *
   * Figma hands a plugin this only under `enablePrivatePluginApi`, and it is the
   * ONLY thing that tells two of a plugin's files apart — `figma.root.id` is
   * `0:0` in all of them. So it decides whether a pairing can be returned to
   * without a code, and both answers need a case.
   */
  readonly fileKey?: string | null;
  /**
   * Whether the artifact under test was GRANTED the private plugin API.
   *
   * Defaults to `true` — the development profile, which is the build every suite
   * here was written against. `false` is the public Community artifact, and it
   * changes two things together, because in reality they are one thing: the
   * compile-time constant the build folds in goes false, AND `figma.fileKey`
   * becomes a property that THROWS when touched.
   *
   * The throw is the point. Figma types `fileKey` as `string | undefined` and
   * forum reports agree an ungranted plugin reads `undefined`, but Figma
   * documents nothing about the runtime behaviour — and code that merely coped
   * with `undefined` would pass a fake that answered `undefined` while still
   * crashing the real Community build. So the fake models the branch nobody can
   * rule out, and a suite that pairs successfully under it has proven the
   * property was never touched rather than that its value was tolerated.
   *
   * It is a claim about our code's exposure, not a claim about Figma.
   */
  readonly privatePluginApi?: boolean;
  /** What figma's page already holds — each entry is materialized on it. */
  readonly figmaSeed?: (fake: FakeFigma) => void;
  /** What Crystal's page already holds. */
  readonly documentSeed?: readonly SyncDocumentNode[];
  /**
   * What the person in CRYSTAL does when a first pairing has to be confirmed.
   *
   * A mode that would remove content from the open Crystal document is not
   * applied because a client asked for it — Crystal answers `file.proposed` and
   * waits. So a suite seeding `documentSeed` and adopting `client` now has a
   * decision in the middle of its setup, and this is where that decision is
   * made.
   *
   * `'requested'` — the default — presses yes, which is what every suite
   * written before the gate existed meant. `'hold'` leaves the question on
   * screen, which is what a suite ABOUT the gate wants: the pairing does not
   * exist yet and `proposals()` says so.
   */
  readonly confirm?: PageAdoption | 'requested' | 'decline' | 'hold';
}

/**
 * Bring a Crystal page and a figma page into a live pairing.
 *
 * Fake timers, because the client debounces a drag's flood of change events and
 * a test that waited them out in real time would be a test nobody runs. The
 * caller is expected to have installed them; {@link dispose} does not remove
 * them, so a suite decides its own lifecycle.
 */
export async function pairFigma(options: PairFigmaOptions = {}): Promise<PairedFigma> {
  const fake = createFakeFigma();
  // The fake has no `fileKey` of its own, because the SDK adapter never asks for
  // one — the canvas-sync client does, and only under the private plugin API.
  // Assigned here rather than added to the shared fake so that a case wanting a
  // build WITHOUT it says so, which is the ordinary artifact today.
  const privatePluginApi = options.privatePluginApi ?? true;
  if (privatePluginApi) {
    const fileKey = options.fileKey === undefined ? 'aBcD1234efGH' : options.fileKey;
    (fake.figma as { fileKey?: string | undefined }).fileKey = fileKey ?? undefined;
  } else {
    // An ungranted build, modelled as the worst thing it could be: a property
    // that throws on ACCESS. Reading it at all is then observable, which is what
    // makes "never touched" a testable claim rather than a hopeful one.
    Object.defineProperty(fake.figma, 'fileKey', {
      configurable: true,
      get() {
        throw new Error('figma.fileKey is not available without enablePrivatePluginApi');
      },
    });
  }
  options.figmaSeed?.(fake);

  // The client reaches for `figma`, `__html__` and the build's own
  // private-plugin-API constant as BARE identifiers, because a figma plugin
  // sandbox has no `globalThis` to reach through. In this environment there is
  // one, and assigning onto it is what makes the bare name resolve — the first
  // two are what the built artifact's entry point supplies, and the third is
  // what esbuild folds in from `canvasSyncFigmaDefines`. Here it is a variable,
  // which is what lets one suite drive both artifacts.
  const globals = globalThis as unknown as { figma?: unknown; __html__?: unknown } & Record<string, unknown>;
  const priorFigma = globals.figma;
  const priorHtml = globals.__html__;
  const priorPrivateApi = globals[PRIVATE_PLUGIN_API_FLAG];
  globals.figma = fake.figma;
  globals.__html__ = '<html><body>consent</body></html>';
  globals[PRIVATE_PLUGIN_API_FLAG] = privatePluginApi;

  const document = fakeDocument(options.documentSeed ?? []);
  /** Frames Crystal pushed with nothing to answer — the reverse direction. */
  const pushed: string[] = [];
  const sent: HostMessage[] = [];

  const session = createCanvasSyncSession({
    document: document.port,
    host: { name: 'Crystal', version: '0.0.0' },
    registry: CAPABILITIES,
    capabilityHost: 'crystal',
    records: createMemorySyncRecordStore(),
    send: (_connectionId, message) => {
      sent.push(message);
      pushed.push(encodeFrame(message));
    },
  });
  session.open(CONNECTION, SESSION_TOKEN);

  // The plugin's main thread starts here, exactly as the artifact's entry point
  // starts it: one `Universal` over the real figma adapter, and nothing else.
  const running = run(createUniversal(createFigmaBackend(fake.figma)));

  let read = 0;
  /**
   * Everything the main thread has posted since this was last asked.
   *
   * The cast is safe by construction rather than by check: `MainMessage` is the
   * client's OWN closed union of what it posts, and the only thing posting into
   * this array is the client under test. A shape outside the union would be the
   * client breaking its own contract, which is a thing to find out about through
   * a failing assertion rather than to defend against here.
   */
  const drainPosted = (): MainMessage[] => {
    const taken = fake.ui.posted.slice(read) as MainMessage[];
    read = fake.ui.posted.length;
    return taken;
  };
  const statuses: string[] = [];
  /** What the CLIENT said, by kind — the half `sent` cannot show. */
  const clientKinds: string[] = [];
  /** Client frame kinds currently in flight rather than delivered — see `holding`. */
  const inFlightKinds = new Set<string>();
  /** Those frames, in the order the client sent them. */
  const heldFrames: string[] = [];
  const clientFrames: { kind: string; body: Record<string, unknown> }[] = [];
  /** Did the main thread ask the panel to put the adoption question back? */
  let chosen = false;

  const deliver = (frame: string): void => fake.ui.send({ type: 'ui.frame', frame });

  /**
   * Note what the client said, and answer whether it reaches Crystal now.
   *
   * `false` means the frame is IN FLIGHT — sent by the client, not yet received
   * by the session — which is a real state of an ordered socket rather than a
   * hole punched in the harness. It is replayed, in order, by `holding`.
   */
  const carry = (frame: string): boolean => {
    const decoded = JSON.parse(frame) as { kind: unknown; body?: Record<string, unknown> };
    const kind = String(decoded.kind);
    clientKinds.push(kind);
    clientFrames.push({ kind, body: decoded.body ?? {} });
    if (!inFlightKinds.has(kind)) return true;
    heldFrames.push(frame);
    return false;
  };

  /**
   * One turn of the crank: let both sides finish whatever they started, then
   * carry everything either of them said to the other.
   */
  const turn = async (): Promise<boolean> => {
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    let moved = false;
    for (const message of drainPosted()) {
      if (message.type === 'main.status') statuses.push(message.text);
      if (message.type === 'main.choose') chosen = true;
      if (message.type !== 'main.frame') continue;
      moved = true;
      if (!carry(message.frame)) continue;
      const replies = await session.receive(CONNECTION, message.frame);
      for (const reply of replies) {
        sent.push(reply);
        deliver(encodeFrame(reply));
      }
      await vi.advanceTimersByTimeAsync(QUIET_MS);
    }
    while (pushed.length > 0) {
      moved = true;
      deliver(pushed.shift()!);
      await vi.advanceTimersByTimeAsync(QUIET_MS);
    }
    return moved;
  };

  const settle = async (): Promise<void> => {
    for (let crank = 0; crank < 40; crank += 1) {
      if (!(await turn())) return;
    }
    throw new Error('canvas sync never went quiet');
  };

  /**
   * Carry everything either side has to say, advancing the clock only enough to
   * flush microtasks.
   *
   * The difference from `turn` is the whole reason it exists: `turn` advances
   * half a second, which is longer than the quiet window and therefore ENDS any
   * gesture in progress. A test about what crosses while a pointer is still down
   * needs the messages carried without the clock being pushed past the gesture.
   */
  const relay = async (): Promise<void> => {
    for (let pass = 0; pass < 40; pass += 1) {
      let moved = false;
      for (const message of drainPosted()) {
        if (message.type === 'main.status') statuses.push(message.text);
        if (message.type === 'main.choose') chosen = true;
        if (message.type !== 'main.frame') continue;
        moved = true;
        if (!carry(message.frame)) continue;
        const replies = await session.receive(CONNECTION, message.frame);
        for (const reply of replies) {
          sent.push(reply);
          deliver(encodeFrame(reply));
        }
      }
      while (pushed.length > 0) {
        moved = true;
        deliver(pushed.shift()!);
      }
      await vi.advanceTimersByTimeAsync(0);
      if (!moved) return;
    }
    throw new Error('canvas sync never stopped relaying');
  };

  const pump = async (ms: number): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
    await relay();
  };

  await running;
  // The consent screen reports itself ready, then the person presses Connect.
  fake.ui.send({ type: 'ui.ready' });
  await settle();
  fake.ui.send({ type: 'ui.connected', adopt: options.adopt ?? 'client', chose: true });
  await settle();
  // Crystal held the pairing back, because what was asked for would have taken
  // content away from its document. Somebody there answers, through the same
  // call the panel makes — and then everything either side has to say is
  // carried, exactly as it is after any other frame.
  const confirm = options.confirm ?? 'requested';
  const held = session.proposals()[0];
  if (held !== undefined && confirm !== 'hold') {
    await session.decideAdoption(held.proposalId, confirm === 'decline' ? null : confirm === 'requested' ? held.requested : confirm);
    await settle();
  }

  return {
    session,
    figma: fake,
    document,
    nodes: () => fake.page.children,
    pages: () => fake.root.children,
    named: (name) => {
      const walk = (nodes: readonly FakeNode[]): FakeNode | undefined => {
        for (const node of nodes) {
          if (node.name === name) return node;
          const found = walk(node.children ?? []);
          if (found !== undefined) return found;
        }
        return undefined;
      };
      // Every page, because a pairing binds the FILE: a search that stopped at
      // the first page would silently pass a test whose element landed on the
      // wrong one.
      for (const candidate of fake.root.children) {
        const found = walk(candidate.children);
        if (found !== undefined) return found;
      }
      return undefined;
    },
    pairing: () => session.pairings()[0],
    draw: (node) => {
      const pageId = document.pages()[0]?.id;
      if (pageId === undefined) throw new Error('the Crystal document has no page to draw on');
      document.add({ ...node, pageId });
    },
    statuses: () => statuses,
    settle,
    announce: (changes) => fake.announce(changes),
    pump,
    undoCommits: () => fake.undoCommits.count,
    dragInFigma: async (node, x, y) => {
      node.x = x;
      node.y = y;
      fake.announce([propertyChange(node, ['x', 'y'])]);
      // One frame of a drag. Short of the quiet window on purpose: a step that
      // waited it out would be a test writing a series of separate edits and
      // calling them a gesture.
      await pump(DRAG_FRAME_MS);
    },
    dropInFigma: async () => {
      await settle();
    },
    sent,
    clientKinds,
    clientFrames,
    reopen: async (adopt = 'client', chose = false, answer = 'allow') => {
      fake.ui.send({ type: 'ui.ready' });
      await settle();
      fake.ui.send({ type: 'ui.connected', adopt, chose });
      await settle();
      // Crystal put the return to a person here, exactly as it does for a first
      // pairing that would remove content, and nothing is bound until they
      // press. Answered through the same call the panel makes — and then
      // everything either side has to say is carried, as after any other frame.
      const asked = session.returnRequests()[0];
      if (asked !== undefined && answer !== 'hold') {
        await session.decideReturn(asked.requestId, answer === 'allow');
        await settle();
      }
    },
    askedToChoose: () => chosen,
    unpair: () => {
      for (const pairing of session.pairings()) session.unpair(pairing.pairingId);
      chosen = false;
    },
    holding: async (kinds, during) => {
      for (const kind of kinds) inFlightKinds.add(kind);
      try {
        await during();
      } finally {
        for (const kind of kinds) inFlightKinds.delete(kind);
      }
      // In the order the client sent them, which is the order an ordered socket
      // would have delivered them in had nothing been holding.
      while (heldFrames.length > 0) {
        const frame = heldFrames.shift()!;
        const replies = await session.receive(CONNECTION, frame);
        for (const reply of replies) {
          sent.push(reply);
          deliver(encodeFrame(reply));
        }
      }
      await settle();
    },
    dispose: () => {
      session.dispose();
      globals.figma = priorFigma;
      globals.__html__ = priorHtml;
      globals[PRIVATE_PLUGIN_API_FLAG] = priorPrivateApi;
    },
  };
}

/**
 * The `PROPERTY_CHANGE` figma raises for one node, in figma's own vocabulary.
 *
 * Written out rather than derived from what a test just did, because that is the
 * platform's actual behaviour and the reason echo suppression exists at all:
 * figma announces a plugin's own writes indistinguishably from the user's hand.
 */
export const propertyChange = (node: FakeNode, properties: readonly string[]): DocumentChange =>
  ({
    type: 'PROPERTY_CHANGE',
    id: node.id,
    node,
    properties,
    origin: 'LOCAL',
  }) as unknown as DocumentChange;
