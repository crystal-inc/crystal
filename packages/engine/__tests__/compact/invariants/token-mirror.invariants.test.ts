/**
 * Differential property test: the `TokenStore` over a `CompactTokenMirror`
 * (compact entities as its state) against the same `TokenStore` over a plain
 * Y.Doc. Random Set / Token / Theme / Theme Group / status / active-theme
 * operations run in both; a second compact client receives every batch
 * through an in-memory server. All three stores must answer every read alike.
 */
import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import * as Y from 'yjs';
import {
  applyOps,
  CompactDocumentState,
  encodeSnapshot,
  decodeSnapshot,
  type ClientBatch,
} from '@repo/document-ops';
import { CompactDocument, CompactTokenMirror } from '../../../src/compact';
import { TokenStore } from '../../../src/tokens/TokenStore';
import { parseTokenId } from '../../../src/tokens/identity';
import { setIdGenerator } from '@repo/shared';

const ORIGIN = Symbol('tokens');

type Op =
  | { kind: 'addSet'; set: number }
  | { kind: 'renameSet'; set: number; name: string }
  | { kind: 'removeSet'; set: number }
  | {
      kind: 'setToken';
      set: number;
      token: number;
      path: string;
      value: string;
    }
  | { kind: 'removeToken'; token: number }
  | { kind: 'renameToken'; token: number; path: string }
  | {
      kind: 'status';
      set: number;
      status: 'enabled' | 'reference-only' | 'disabled';
    }
  | { kind: 'addTheme'; theme: number; set: number }
  | { kind: 'addGroup'; group: number; theme: number }
  | { kind: 'activate'; group: number; theme: number }
  | { kind: 'clearActive' }
  | { kind: 'removeTheme'; theme: number };

const small = fc.nat({ max: 3 });
const op: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant('addSet' as const), set: small }),
  fc.record({
    kind: fc.constant('renameSet' as const),
    set: small,
    name: fc.constantFrom('A', 'B'),
  }),
  fc.record({ kind: fc.constant('removeSet' as const), set: small }),
  fc.record({
    kind: fc.constant('setToken' as const),
    set: small,
    token: fc.nat({ max: 5 }),
    path: fc.constantFrom('a', 'b', 'c.d'),
    value: fc.constantFrom('1px', '2px', '{a}'),
  }),
  fc.record({
    kind: fc.constant('removeToken' as const),
    token: fc.nat({ max: 5 }),
  }),
  fc.record({
    kind: fc.constant('renameToken' as const),
    token: fc.nat({ max: 5 }),
    path: fc.constantFrom('x', 'y'),
  }),
  fc.record({
    kind: fc.constant('status' as const),
    set: small,
    status: fc.constantFrom(
      'enabled' as const,
      'reference-only' as const,
      'disabled' as const,
    ),
  }),
  fc.record({
    kind: fc.constant('addTheme' as const),
    theme: small,
    set: small,
  }),
  fc.record({
    kind: fc.constant('addGroup' as const),
    group: small,
    theme: small,
  }),
  fc.record({
    kind: fc.constant('activate' as const),
    group: small,
    theme: small,
  }),
  fc.constant({ kind: 'clearActive' as const }),
  fc.record({ kind: fc.constant('removeTheme' as const), theme: small }),
);

function run(store: TokenStore, step: Op): void {
  const tokenId = (n: number) => parseTokenId(`t${n}`);
  switch (step.kind) {
    case 'addSet':
      store.addSet({ id: `s${step.set}`, name: `Set ${step.set}`, tokens: {} });
      return;
    case 'renameSet':
      if (store.getSet(`s${step.set}`))
        store.updateSet(`s${step.set}`, { name: step.name });
      return;
    case 'removeSet':
      store.removeSet(`s${step.set}`);
      return;
    case 'setToken':
      if (!store.getSet(`s${step.set}`)) return;
      store.setToken(`s${step.set}`, tokenId(step.token), {
        id: tokenId(step.token),
        setId: `s${step.set}`,
        path: step.path,
        name: step.path,
        type: 'dimension',
        value: { type: 'dimension', source: step.value },
      } as never);
      return;
    case 'removeToken':
      store.removeToken(tokenId(step.token));
      return;
    case 'renameToken': {
      const token = store.getToken(tokenId(step.token));
      if (token) store.renameToken(tokenId(step.token), token.path, step.path);
      return;
    }
    case 'status':
      if (store.getSet(`s${step.set}`))
        store.setTokenSetStatus(`s${step.set}`, step.status);
      return;
    case 'addTheme':
      if (store.getTokenTheme(`m${step.theme}`)) return;
      store.addTokenTheme({
        id: `m${step.theme}`,
        name: `M${step.theme}`,
        groupId: 'G',
        sets: [{ setId: `s${step.set}`, status: 'enabled' }],
      });
      return;
    case 'addGroup':
      if (store.getTokenThemeGroup(`g${step.group}`)) return;
      store.addTokenThemeGroup({
        id: `g${step.group}`,
        name: `G${step.group}`,
        themeIds: [`m${step.theme}`],
      });
      return;
    case 'activate':
      if (
        store.getTokenThemeGroup(`g${step.group}`) &&
        store.getTokenTheme(`m${step.theme}`)
      )
        store.setActiveTokenTheme(`g${step.group}`, `m${step.theme}`);
      return;
    case 'clearActive':
      store.clearAllActiveTokenThemes();
      return;
    case 'removeTheme':
      store.removeTokenTheme(`m${step.theme}`);
      return;
  }
}

function reads(store: TokenStore): unknown {
  const sets = [...store.getSets().values()].map((set) => ({
    ...set,
    tokens: undefined,
  }));
  return {
    order: store.getSetOrder(),
    sets,
    statuses: store.getSetOrder().map((id) => store.getTokenSetStatus(id)),
    context: [...store.getFlatContext()].map(([path, token]) => [
      path,
      token.id,
      token.setId,
      token.value,
    ]),
    themes: [...store.getTokenThemes()],
    groups: [...store.getTokenThemeGroups()],
    active: [...store.getActiveTokenThemes()],
  };
}

function yjsStore(): TokenStore {
  const ydoc = new Y.Doc();
  return new TokenStore(
    ydoc,
    ydoc.getMap('tokenSets'),
    ydoc.getMap('themes'),
    ydoc.getMap('themeGroups'),
    ydoc.getMap('activeThemes'),
    ydoc.getMap('tokenSetStatuses'),
    ORIGIN,
  );
}

describe('CompactTokenMirror', () => {
  it.prop([fc.array(op, { minLength: 1, maxLength: 40 })], { numRuns: 200 })(
    'serves the TokenStore exactly as a Y.Doc does, and peers converge through the server',
    (ops) => {
      const server = new CompactDocumentState();
      let seq = 0;
      const queue: { from: CompactDocument; batch: ClientBatch }[] = [];
      const peer = (clientID: number) => {
        const doc: CompactDocument = new CompactDocument(
          decodeSnapshot(encodeSnapshot(server, { clocks: true })),
          {
            clientID,
            outbox: { send: (batch) => queue.push({ from: doc, batch }) },
          },
        );
        return doc;
      };
      const local = peer(1);
      const remote = peer(2);
      const deliver = () => {
        for (const { from, batch } of queue.splice(0)) {
          const result = applyOps(server, batch, seq + 1);
          expect(
            result.status === 'rejected' ? result.rejection : 'accepted',
          ).toBe('accepted');
          seq += 1;
          from.acknowledge(batch.opId, seq);
          for (const doc of [local, remote])
            if (doc !== from)
              doc.applyRemote({
                seq,
                opId: batch.opId,
                actorId: 'x',
                ops: batch.ops,
              });
        }
      };
      const mirror = new CompactTokenMirror(local, { origin: ORIGIN });
      const remoteMirror = new CompactTokenMirror(remote, { origin: ORIGIN });
      const oracle = yjsStore();
      try {
        ops.forEach((step, index) => {
          let n = 0;
          setIdGenerator(() => `i${index}.${++n}`);
          const random = Math.random;
          let state = index + 1;
          const seeded = () => {
            state = (state * 1103515245 + 12345) % 2147483648;
            return state / 2147483648;
          };
          const errors = [oracle, mirror.tokenStore].map((store) => {
            state = index + 1;
            n = 0;
            Math.random = seeded;
            try {
              run(store, step);
              return null;
            } catch (error) {
              return String(error);
            } finally {
              Math.random = random;
            }
          });
          expect(errors[1]).toEqual(errors[0]);
          expect(reads(mirror.tokenStore), JSON.stringify(step)).toEqual(
            reads(oracle),
          );
          if (index % 3 === 0) {
            deliver();
            expect(reads(remoteMirror.tokenStore)).toEqual(
              reads(mirror.tokenStore),
            );
          }
        });
        deliver();
        expect(reads(remoteMirror.tokenStore)).toEqual(reads(oracle));
      } finally {
        mirror.destroy();
        remoteMirror.destroy();
        oracle.destroy();
      }
    },
  );
});
