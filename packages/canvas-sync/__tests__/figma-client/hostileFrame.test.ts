/// <reference types="@figma/plugin-typings" />

/**
 * A frame the client did not get from Crystal.
 *
 * The bridge binds a loopback socket, and a WebSocket is not subject to
 * same-origin policy — so any page the user is visiting can knock on the port,
 * and a local process that squats it first can impersonate Crystal. The bridge's
 * own gate (a live pairing code or a session token) is what normally stops that,
 * and this suite is about the layer BUILT TO ASSUME that gate was beaten. A
 * refusal here is defence in depth, which is exactly the kind that is never
 * exercised unless a test exercises it.
 *
 * `nodeKind` is the field to aim at. It is the one part of a write's body
 * checked against nothing, deliberately, so that host-specific kinds can travel
 * under their own word — which means the client's own dispatch table is the only
 * thing standing between an arbitrary wire string and a call.
 *
 * The frames are injected through `figma.ui`, the real channel the panel
 * receives socket traffic on, rather than through Crystal's session — because a
 * frame Crystal produced is not the thing being modelled.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pairFigma, type PairedFigma } from './_pairedFigma';
import {
  encodeFrame,
  hostMessage,
  type FilePageOperation,
  type PageOperation,
} from '../../src/protocol';

let paired: PairedFigma | undefined;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  paired?.dispose();
  paired = undefined;
  vi.useRealTimers();
});

/**
 * Every name that lives on `Object.prototype` and is therefore reachable through
 * ANY plain-object table, whatever that table was declared to hold.
 *
 * They are not equivalent to each other and that is the point of listing all of
 * them rather than one. `constructor` resolves to `Object`, and `Object(tx)`
 * returns its argument — so the dispatch hands back the TRANSACTION as the new
 * node's handle, and every property write, registration and placement that
 * follows lands on it. `toString` and `valueOf` resolve to functions that return
 * a string or the receiver. `__proto__` resolves to an OBJECT rather than a
 * function, so calling it throws and takes the rest of the batch with it. One
 * wrong answer per name, none of them the refusal the client owes.
 */
const PROTOTYPE_NAMES = [
  'constructor',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  '__proto__',
] as const;

const writeFrame = (fileKey: string, operations: readonly PageOperation[]): string =>
  encodeFrame(
    hostMessage('file.write', 'hostile-1', {
      fileKey,
      phase: 'settle',
      pages: [] as readonly FilePageOperation[],
      operations,
    }),
  );

const createOf = (nodeKind: string, pageKey: string): PageOperation =>
  ({
    kind: 'create',
    ref: `hostile-${nodeKind}`,
    nodeKind,
    pageKey,
    parentKey: null,
    after: null,
    componentKey: null,
    properties: { name: 'Hostile', x: 0, y: 0, width: 10, height: 10 },
  }) as PageOperation;

describe('a create naming a kind that is not a kind', () => {
  it('refuses every `Object.prototype` name instead of dispatching to it', async () => {
    paired = await pairFigma();
    const before = paired.nodes().length;
    const fileKey = paired.pairing()?.fileKey;
    expect(fileKey).toBeTypeOf('string');
    const pageKey = paired.pages()[0]?.id;
    expect(pageKey).toBeTypeOf('string');

    for (const nodeKind of PROTOTYPE_NAMES) {
      paired.figma.ui.send({
        type: 'ui.frame',
        frame: writeFrame(fileKey!, [createOf(nodeKind, pageKey!)]),
      });
      await paired.pump(50);

      const written = paired.clientFrames.filter((frame) => frame.kind === 'file.written');
      const latest = written[written.length - 1];
      expect(latest, `no reply for nodeKind "${nodeKind}"`).toBeDefined();

      // The refusal the client owes: the node is NAMED, the reason is named, and
      // nothing was applied. A silent skip would look like a successful sync,
      // and a throw would take the rest of the batch with it.
      const rejected = latest!.body.rejected as readonly { nodeKey: string; reason: string }[];
      expect(rejected.map((entry) => entry.reason), `nodeKind "${nodeKind}" was not refused`).toEqual([
        'UnsupportedNodeKind',
      ]);
      expect(rejected[0]?.nodeKey).toBe(`hostile-${nodeKind}`);
      expect(latest!.body.applied).toBe(0);
    }

    // Nothing reached the user's document under any of those names. Asserted
    // once at the end rather than per name, because the failure that matters is
    // cumulative: a node created under one name and left behind is still in the
    // file when the next name is tried.
    expect(paired.nodes().length).toBe(before);
  });

  it('still refuses an ordinary unknown kind, so the fix did not open one', async () => {
    paired = await pairFigma();
    const fileKey = paired.pairing()?.fileKey;
    const pageKey = paired.pages()[0]?.id;

    paired.figma.ui.send({
      type: 'ui.frame',
      frame: writeFrame(fileKey!, [createOf('sparkline', pageKey!)]),
    });
    await paired.pump(50);

    const written = paired.clientFrames.filter((frame) => frame.kind === 'file.written');
    const rejected = written[written.length - 1]!.body.rejected as readonly { reason: string }[];
    expect(rejected.map((entry) => entry.reason)).toEqual(['UnsupportedNodeKind']);
  });
});
